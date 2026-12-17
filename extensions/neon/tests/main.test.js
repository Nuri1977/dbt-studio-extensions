// The main half against a stand-in for node-postgres and a stand-in Neon
// API server: what Studio is given, the hosts, TLS and options, the dbt
// profile, the JDBC URL, cold starts, results, Stop, errors, the Data tree
// and the branch picker.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');

const extension = require('../main.js');
const {
  descriptor,
  dbtSupport,
  rosettaSupport,
  toConfig,
  validate,
  test: testConnection,
  query,
  extractSchema,
  listSchemas,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  typeLabel,
  uniqueNames,
  toCell,
  withEmptyDefault,
  studioPaging,
  closeAllClients,
  clients,
  isNeonHost,
  endpointIdOf,
  isPooledHost,
  pooledHostOf,
  directHostOf,
  optionsOf,
  isWakeError,
  cancelPacket,
  sendCancelRequest,
  listBranches,
  NEON_API_BASE,
  setDriver,
  setRetryDelay,
  setCancelSender,
  setApiBase,
  setLog,
} = extension.internals;

const DIRECT = 'ep-cool-darkness-123456.us-east-2.aws.neon.tech';
const POOLED = 'ep-cool-darkness-123456-pooler.us-east-2.aws.neon.tech';

// ------------------------------------------------- a stand-in driver

// `answer(sql, values, client, options)` gives a pg result or throws. 'WAIT'
// runs until cancelled: by pg_cancel_backend(<backend pid>) or by the
// protocol cancel request (driver.cancelByKey). Hosts: 'unreachable'
// refuses, 'sleepy' times out once (a waking compute), 'asleep' always
// times out, 'badpass' fails authentication.
const makeDriver = (answer = () => ({ rows: [], fields: [] })) => {
  const created = [];
  const running = new Map();
  const attempts = new Map();
  let next = 100;
  const stop = (key) => {
    const fn = running.get(key);
    running.delete(key);
    if (fn) fn();
  };
  class Client {
    constructor(config) {
      this.config = config;
      this.processID = (next += 1);
      this.secretKey = 7000 + this.processID;
      this.backendPid = 9000 + this.processID;
      this.ended = false;
      this.statements = [];
      this.listeners = {};
      created.push(this);
    }
    on(event, fn) {
      this.listeners[event] = fn;
      return this;
    }
    async connect() {
      const host = this.config.host;
      const count = (attempts.get(host) || 0) + 1;
      attempts.set(host, count);
      if (host === 'unreachable') {
        throw Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:5432'), { code: 'ECONNREFUSED', address: '10.0.0.1', port: 5432 });
      }
      if ((host === 'sleepy' && count === 1) || host === 'asleep') {
        throw new Error('Connection terminated due to connection timeout');
      }
      if (host === 'badpass') {
        throw Object.assign(new Error('password authentication failed for user "neondb_owner"'), { code: '28P01' });
      }
    }
    query(textOrOptions, values) {
      const sql = typeof textOrOptions === 'string' ? textOrOptions : textOrOptions.text;
      this.statements.push(textOrOptions);
      if (sql === 'SELECT pg_backend_pid() AS pid') return Promise.resolve({ rows: [{ pid: this.backendPid }], fields: [] });
      if (sql === 'WAIT') {
        return new Promise((_resolve, reject) => {
          const cancel = () => reject(Object.assign(new Error('canceling statement due to user request'), { code: '57014' }));
          running.set(`pid:${this.backendPid}`, cancel);
          running.set(`key:${this.processID}:${this.secretKey}`, cancel);
        });
      }
      if (/pg_cancel_backend/.test(sql)) {
        stop(`pid:${values[0]}`);
        return Promise.resolve({ rows: [], fields: [] });
      }
      return new Promise((resolve, reject) =>
        setImmediate(() => {
          try {
            resolve(answer(sql, values, this, textOrOptions));
          } catch (error) {
            reject(error);
          }
        }),
      );
    }
    async end() {
      this.ended = true;
    }
  }
  const types = { getTypeParser: () => (value) => `parsed:${value}` };
  return { Client, types, created, attempts, cancelByKey: (pid, key) => stop(`key:${pid}:${key}`) };
};

const conn = (extra) => ({
  type: 'neon',
  name: 'shop',
  host: DIRECT,
  port: 5432,
  username: 'neondb_owner',
  password: 'npg_secret',
  database: 'neondb',
  schema: 'marts',
  sslmode: 'require',
  ...extra,
});

const refs = {
  env: (name) => `{{ env_var("db-${name}-shop") }}`,
  envInt: (name) => `{{ env_var("db-${name}-shop") | int }}`,
};

test.beforeEach(() => {
  setRetryDelay(1);
  setCancelSender(null);
  setLog(null);
});

test.afterEach(async () => {
  await closeAllClients();
  setApiBase(null);
});

// ------------------------------------------------------- descriptor

test('describes Neon to Studio, with the API key as a keystore secret', () => {
  assert.equal(descriptor.type, 'neon');
  assert.equal(descriptor.displayName, 'Neon');
  assert.deepEqual(descriptor.sql.rules, { quote: 'double', folding: 'lower', limit: 'limit' });
  assert.equal(descriptor.lineageDialect, 'postgres');
  assert.equal(descriptor.capabilities.dbt, true);
  assert.deepEqual(descriptor.secrets[2], { field: 'neonApiKey', key: 'neon-api-key', exportable: false });
  assert.deepEqual(descriptor.storedKeys, ['neon-api-key']);
  assert.equal(NEON_API_BASE, 'https://console.neon.tech/api/v2');
});

test('activate registers the connection, the schema picker and the Neon API pickers', async () => {
  const registered = [];
  const handlers = {};
  extension.activate({
    connections: { register: (item) => registered.push(item) },
    ipc: { handle: (name, fn) => (handlers[name] = fn) },
    log: { info() {} },
  });
  assert.equal(registered.length, 1);
  const item = registered[0];
  ['validate', 'test', 'query', 'extractSchema', 'sameTarget', 'nameHint', 'agentHint', 'dispose'].forEach((key) =>
    assert.equal(typeof item[key], 'function', key),
  );
  assert.equal(item.integrations['rosetta.dbt'].adapterType, 'postgres');
  assert.equal(item.integrations['rosetta.dbt'].adapterPackage, 'dbt-postgres');
  assert.deepEqual(Object.keys(handlers).sort(), ['neon:list-branches', 'neon:list-databases', 'neon:list-projects', 'neon:list-schemas']);
  setDriver(makeDriver(() => ({ rows: [{ schema_name: 'marts' }, { schema_name: 'public' }] })));
  assert.deepEqual(await handlers['neon:list-schemas']({}, conn()), { ok: true, items: ['marts', 'public'] });
  assert.deepEqual(await handlers['neon:list-schemas']({}, undefined), { ok: false, error: 'Host is required' });
  assert.deepEqual(await handlers['neon:list-branches']({}, { apiKey: 'k' }), {
    ok: false,
    error: 'The Neon project id is required (Project settings > General, e.g. cool-rain-12345678)',
  });
  setLog(null);
});

test('the bundled driver loads and takes SNI and channel binding settings', () => {
  const pg = require(path.join(__dirname, '..', 'vendor', 'pg.js'));
  assert.equal(typeof pg.Client, 'function');
  assert.equal(typeof pg.types.getTypeParser, 'function');
  const client = new pg.Client(toConfig(conn({ host: '127.0.0.1', port: 1 })));
  ['connect', 'query', 'end', 'on'].forEach((name) => assert.equal(typeof client[name], 'function', name));
  assert.equal(client.enableChannelBinding, true);
});

// ------------------------------------------------------------ hosts

test('reads Neon hosts: endpoint id, direct and pooled host', () => {
  assert.equal(isNeonHost(DIRECT), true);
  assert.equal(isNeonHost('localhost'), false);
  assert.equal(endpointIdOf(DIRECT), 'ep-cool-darkness-123456');
  assert.equal(endpointIdOf(POOLED), 'ep-cool-darkness-123456');
  assert.equal(endpointIdOf('ep-a-b-1.c-2.eu-central-1.aws.neon.tech'), 'ep-a-b-1');
  assert.equal(endpointIdOf('ep-x-9.eastus2.azure.neon.tech'), 'ep-x-9');
  assert.equal(endpointIdOf('db.example.com'), null);
  assert.equal(endpointIdOf('console.neon.tech'), null);
  assert.equal(isPooledHost(POOLED), true);
  assert.equal(isPooledHost(DIRECT), false);
  assert.equal(pooledHostOf(DIRECT), POOLED);
  assert.equal(pooledHostOf(POOLED), POOLED);
  assert.equal(directHostOf(POOLED), DIRECT);
  assert.equal(directHostOf(` ${DIRECT} `), DIRECT);
  assert.equal(pooledHostOf('localhost'), 'localhost');
  assert.equal(directHostOf('localhost'), 'localhost');
});

// ------------------------------------------------------------- dbt

test('the dbt-postgres profile always uses the direct host, TLS and a wake-up timeout', () => {
  const expected = {
    type: 'postgres',
    host: DIRECT,
    port: 5432,
    user: '{{ env_var("db-user-shop") }}',
    pass: '{{ env_var("db-password-shop", "") }}',
    dbname: 'neondb',
    schema: 'marts',
    sslmode: 'require',
    connect_timeout: 30,
    retries: 1,
    threads: 4,
  };
  assert.deepEqual(dbtSupport.toProfileOutput(conn(), refs), expected);
  // A pooled Studio connection still gives dbt the direct host.
  assert.deepEqual(dbtSupport.toProfileOutput(conn({ host: POOLED, pooled: true }), refs), expected);
  // Neon never runs without TLS, whatever was saved.
  assert.equal(dbtSupport.toProfileOutput(conn({ sslmode: 'disable' }), refs).sslmode, 'require');
  const local = dbtSupport.toProfileOutput({ host: ' localhost ', sslmode: 'nonsense', database: ' ', schema: '', connectTimeout: '45' }, refs);
  assert.equal(local.host, 'localhost');
  assert.equal(local.dbname, 'neondb');
  assert.equal(local.schema, 'public');
  assert.equal(local.sslmode, 'require');
  assert.equal(local.connect_timeout, 45);
  assert.equal(dbtSupport.toProfileOutput({ host: 'localhost', sslmode: 'disable' }, refs).sslmode, 'disable');
  assert.doesNotMatch(JSON.stringify(dbtSupport.toProfileOutput(conn(), refs)), /npg_secret|neondb_owner/);
});

test('withEmptyDefault only touches a plain env_var reference', () => {
  assert.equal(withEmptyDefault('{{ env_var("db-password-a") }}'), '{{ env_var("db-password-a", "") }}');
  assert.equal(withEmptyDefault('plain'), 'plain');
  assert.equal(withEmptyDefault(undefined), undefined);
});

test('reads an imported profiles.yml output as a direct Neon connection', () => {
  assert.deepEqual(
    dbtSupport.fromProfileOutput({ host: POOLED, port: '5432', user: '{{ env_var("U") }}', dbname: 'app', schema: 'marts', sslmode: 'verify-full', connect_timeout: 20 }),
    { host: POOLED, port: 5432, database: 'app', schema: 'marts', sslmode: 'verify-full', pooled: false, connectTimeout: 20 },
  );
  const plain = dbtSupport.fromProfileOutput({ host: DIRECT, username: 'dbt' });
  assert.equal(plain.username, 'dbt');
  assert.equal(plain.database, 'neondb');
  assert.equal(plain.sslmode, 'require');
});

test('gives the Rosetta CLI a PostgreSQL JDBC URL on the direct host', () => {
  assert.equal(
    rosettaSupport.toJdbcUrl(conn({ host: POOLED, pooled: true })),
    `jdbc:postgresql://${DIRECT}:5432/neondb?sslmode=require&currentSchema=marts`,
  );
  assert.doesNotMatch(rosettaSupport.toJdbcUrl(conn()), /npg_secret|neondb_owner/);
});

// --------------------------------------------------------- settings

test('client settings: TLS with the SNI name, channel binding, long connect timeout', () => {
  const config = toConfig(conn());
  assert.equal(config.host, DIRECT);
  assert.deepEqual(config.ssl, { rejectUnauthorized: false, servername: DIRECT });
  assert.equal(config.enableChannelBinding, true);
  assert.equal(config.connectionTimeoutMillis, 30000);
  assert.equal(config.application_name, 'Rosetta DBT Studio');
  assert.equal(config.options, '-c search_path=marts,public');
  // A pooled connection goes to the -pooler host, with that SNI name.
  const pooled = toConfig(conn({ pooled: true }));
  assert.equal(pooled.host, POOLED);
  assert.equal(pooled.ssl.servername, POOLED);
  // disable is never used for Neon; an IP address gets no SNI name.
  assert.deepEqual(toConfig(conn({ sslmode: 'disable' })).ssl, { rejectUnauthorized: false, servername: DIRECT });
  assert.deepEqual(toConfig(conn({ host: '127.0.0.1', sslmode: 'require' })).ssl, { rejectUnauthorized: false });
  assert.equal(toConfig(conn({ host: 'localhost', sslmode: 'disable' })).ssl, false);
  assert.equal(toConfig(conn({ host: 'localhost', sslmode: 'disable' })).enableChannelBinding, false);
  assert.deepEqual(toConfig(conn({ sslmode: 'verify-full' })).ssl, { rejectUnauthorized: true, servername: DIRECT });
  assert.equal(toConfig(conn({ sslmode: 'verify-ca' })).ssl.checkServerIdentity(), undefined);
  assert.equal(toConfig(conn({ channelBinding: false })).enableChannelBinding, false);
  assert.equal(toConfig(conn({ connectTimeout: '5' })).connectionTimeoutMillis, 5000);
});

test('startup options: endpoint id fallback for Neon hosts only, no search path when pooled', () => {
  assert.equal(optionsOf(conn({ endpointOption: true })), 'endpoint=ep-cool-darkness-123456 -c search_path=marts,public');
  assert.equal(optionsOf(conn({ endpointOption: true, host: POOLED, pooled: true })), 'endpoint=ep-cool-darkness-123456');
  assert.equal(optionsOf(conn({ pooled: true })), undefined);
  assert.equal(optionsOf(conn({ host: 'localhost', endpointOption: true, schema: '' })), '-c search_path=public');
  assert.equal(optionsOf(conn({ endpointOption: true }), { searchPath: false }), 'endpoint=ep-cool-darkness-123456');
});

test('validate names the field that is wrong', async () => {
  await validate(conn());
  await validate(conn({ port: '', schema: '', pooled: true, endpointOption: true }));
  await validate(conn({ host: 'localhost', sslmode: 'disable', pooled: true }));
  await assert.rejects(validate(conn({ host: ' ' })), /Host is required/);
  await assert.rejects(validate(conn({ port: 70000 })), /Port must be/);
  await assert.rejects(validate(conn({ username: '' })), /User is required/);
  await assert.rejects(validate(conn({ sslmode: 'prefer' })), /Unknown SSL mode/);
  await assert.rejects(validate(conn({ sslmode: 'disable' })), /Neon takes only TLS/);
  await assert.rejects(validate(conn({ host: 'localhost', endpointOption: true })), /only with a Neon host/);
  await assert.rejects(validate(conn({ host: 'x.neon.tech', pooled: true })), /pooled endpoint needs/);
  await assert.rejects(validate(conn({ connectTimeout: 'soon' })), /Connect timeout/);
  await assert.rejects(validate(conn({ schema: 'a,b' })), /schema name/);
});

// ------------------------------------------------------------- test

test('the connection test opens its own client and closes it', async () => {
  const driver = makeDriver((sql) => {
    assert.equal(sql, 'SELECT 1 AS ok');
    return { rows: [{ ok: 1 }], fields: [{ name: 'ok' }] };
  });
  setDriver(driver);
  assert.equal(await testConnection(conn()), true);
  assert.equal(driver.created.length, 1);
  assert.equal(driver.created[0].ended, true);
  assert.equal(clients.size, 0);
});

test('cold start: a first connect that times out is tried once more, with a log line', async () => {
  const lines = [];
  setLog({ info: (line) => lines.push(line), warn() {} });
  const driver = makeDriver(() => ({ rows: [{ ok: 1 }], fields: [{ name: 'ok' }] }));
  setDriver(driver);
  assert.equal(await testConnection(conn({ host: 'sleepy', sslmode: 'disable' })), true);
  assert.equal(driver.attempts.get('sleepy'), 2);
  assert.equal(driver.created[0].ended, true);
  assert.match(lines.join('\n'), /Waking the Neon compute at sleepy/);
  // A compute that never wakes: two tries, then a clear message.
  await assert.rejects(
    testConnection(conn({ host: 'asleep', sslmode: 'disable' })),
    /The Neon compute did not answer, also after one more try[\s\S]*connection timeout/,
  );
  assert.equal(driver.attempts.get('asleep'), 2);
  // A wrong password is not retried.
  await assert.rejects(testConnection(conn({ host: 'badpass', sslmode: 'disable' })), /password authentication failed/);
  assert.equal(driver.attempts.get('badpass'), 1);
});

test('isWakeError tells a waking compute from a wrong login', () => {
  assert.equal(isWakeError(Object.assign(new Error('x'), { code: 'ETIMEDOUT' })), true);
  assert.equal(isWakeError(Object.assign(new Error('x'), { code: 'ECONNRESET' })), true);
  assert.equal(isWakeError(Object.assign(new Error('the database system is starting up'), { code: '57P03' })), true);
  assert.equal(isWakeError(new Error("Couldn't connect to compute node")), true);
  assert.equal(isWakeError(new Error('Connection terminated unexpectedly')), true);
  assert.equal(isWakeError(Object.assign(new Error('password authentication failed'), { code: '28P01' })), false);
  assert.equal(isWakeError(Object.assign(new Error('database "x" does not exist'), { code: '3D000' })), false);
  assert.equal(isWakeError(Object.assign(new Error('refused'), { code: 'ECONNREFUSED' })), false);
  assert.equal(isWakeError(null), false);
});

test('a failed connection test says why, in words a user can act on', async () => {
  setDriver(makeDriver());
  await assert.rejects(testConnection(conn({ host: 'unreachable', sslmode: 'disable' })), /Nothing answers at 10\.0\.0\.1:5432/);
  assert.match(messageOf(Object.assign(new Error('x'), { code: 'ENOTFOUND', hostname: 'ep-x.neon.tech' })), /ep-x\.neon\.tech was not found\. Copy the host/);
  assert.match(messageOf(new Error('Endpoint ID is not specified. Either please upgrade the postgres client library')), /Send the endpoint id in options/);
  assert.match(messageOf(new Error('unsupported startup parameter: options')), /use the direct endpoint/);
  assert.equal(messageOf(Object.assign(new Error('bad'), { detail: 'd', hint: 'h' })), 'bad\nDETAIL: d\nHINT: h');
  assert.equal(messageOf(null), 'Unknown error');
});

// ------------------------------------------------------------ query

test('a query returns rows by column name, with text for dates and numbers', async () => {
  setDriver(
    makeDriver((sql, _values, _client, options) => {
      assert.equal(options.rowMode, 'array');
      [1082, 1114, 1184, 20, 1700].forEach((oid) => assert.equal(options.types.getTypeParser(oid)('v'), 'v'));
      assert.equal(options.types.getTypeParser(23)('7'), 'parsed:7');
      return {
        rowCount: 2,
        fields: [
          { name: 'id', dataTypeID: 20 },
          { name: '?column?', dataTypeID: 25 },
          { name: '?column?', dataTypeID: 25 },
          { name: 'raw', dataTypeID: 17 },
        ],
        rows: [
          ['9007199254740993', 'a', 'b', Buffer.from([1, 255])],
          ['2', null, { k: 1 }, null],
        ],
      };
    }),
  );
  const result = await query(conn(), 'SELECT 1');
  assert.equal(result.success, true);
  assert.deepEqual(result.fields.map((f) => f.name), ['id', '?column?', '?column?_2', 'raw']);
  assert.deepEqual(result.data[0], { id: '9007199254740993', '?column?': 'a', '?column?_2': 'b', raw: '\\x01ff' });
  assert.deepEqual(result.data[1], { id: '2', '?column?': null, '?column?_2': '{"k":1}', raw: null });
});

test('queries reuse one client per settings; direct and pooled are separate clients', async () => {
  const driver = makeDriver(() => ({ rows: [], fields: [], rowCount: 0 }));
  setDriver(driver);
  await query(conn(), 'SELECT 1');
  await query(conn({ name: 'renamed' }), 'SELECT 2');
  assert.equal(driver.created.length, 1);
  // A direct client reads its backend process id once, for Stop.
  assert.equal(driver.created[0].statements[0], 'SELECT pg_backend_pid() AS pid');
  await query(conn({ pooled: true }), 'SELECT 3');
  assert.equal(driver.created.length, 2);
  assert.equal(driver.created[1].config.host, POOLED);
  // The pooled client does not ask: a pooler backend changes per transaction.
  assert.ok(!driver.created[1].statements.includes('SELECT pg_backend_pid() AS pid'));
  assert.equal(clients.size, 2);
  await closeAllClients();
  assert.equal(clients.size, 0);
  assert.equal(driver.created[0].ended, true);
});

test('a client the server drops is not reused; several statements show the last result', async () => {
  const driver = makeDriver(() => [
    { rows: [], fields: [], rowCount: 1 },
    { rows: [[5]], fields: [{ name: 'n', dataTypeID: 23 }], rowCount: 1 },
  ]);
  setDriver(driver);
  assert.deepEqual((await query(conn(), 'INSERT ...; SELECT n')).data, [{ n: 5 }]);
  driver.created[0].listeners.end();
  assert.equal(clients.size, 0);
  await query(conn(), 'SELECT 1');
  assert.equal(driver.created.length, 2);
  setDriver(makeDriver(() => ({ rows: [], fields: [], rowCount: 3 })));
  assert.deepEqual(await query(conn({ schema: 'x' }), 'INSERT INTO t VALUES (1),(2),(3)'), { success: true, data: [], fields: [], rowCount: 3 });
});

test('Stop on a direct connection: pg_cancel_backend with the real backend pid', async () => {
  const driver = makeDriver(() => ({ rows: [[1]], fields: [{ name: 'one', dataTypeID: 23 }] }));
  setDriver(driver);
  setCancelSender(async () => assert.fail('the protocol cancel is for pooled connections'));
  let cancel = null;
  const running = query(conn(), 'WAIT', { onCancelable: (fn) => (cancel = fn) });
  await new Promise((resolve) => setTimeout(resolve, 10));
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  const [first, other] = driver.created;
  const stop = other.statements.find((s) => typeof s === 'string' && /pg_cancel_backend/.test(s));
  assert.match(stop, /pg_cancel_backend\(\$1::integer\)/);
  assert.equal(other.ended, true);
  assert.deepEqual((await query(conn(), 'SELECT 1')).data, [{ one: 1 }]);
  assert.equal(first.ended, false);
});

test('Stop on a pooled connection: the protocol cancel request with the pooler key', async () => {
  const driver = makeDriver(() => ({ rows: [[1]], fields: [{ name: 'one', dataTypeID: 23 }] }));
  setDriver(driver);
  const sent = [];
  setCancelSender(async (config, pid, key) => {
    sent.push({ host: config.host, ssl: config.ssl, pid, key });
    driver.cancelByKey(pid, key);
  });
  let cancel = null;
  const running = query(conn({ pooled: true }), 'WAIT', { onCancelable: (fn) => (cancel = fn) });
  await new Promise((resolve) => setTimeout(resolve, 10));
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].host, POOLED);
  assert.equal(sent[0].ssl.servername, POOLED);
  assert.equal(sent[0].pid, driver.created[0].processID);
  assert.equal(sent[0].key, driver.created[0].secretKey);
  // No second SQL connection was opened.
  assert.equal(driver.created.length, 1);
});

test('a statement the server cancels reads as cancelled; a failed query gives its detail', async () => {
  setDriver(
    makeDriver((sql) => {
      if (sql === 'SLOW') throw Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' });
      throw Object.assign(new Error('relation "nope" does not exist'), { detail: 'searched marts' });
    }),
  );
  assert.deepEqual(await query(conn(), 'SLOW'), { success: false, error: 'Query cancelled' });
  assert.deepEqual(await query(conn(), 'SELECT * FROM nope'), { success: false, error: 'relation "nope" does not exist\nDETAIL: searched marts' });
});

test("Studio's notebook row cap goes on the query itself", async () => {
  const seen = [];
  setDriver(
    makeDriver((sql) => {
      seen.push(sql);
      return { rows: [], fields: [] };
    }),
  );
  await query(conn(), 'SELECT * FROM (\nSELECT * FROM t ORDER BY id\n) AS rs_result LIMIT 100');
  assert.equal(seen[0], 'SELECT * FROM t ORDER BY id\nLIMIT 100');
  const wrapped = 'SELECT * FROM (\nSELECT * FROM t LIMIT 5\n) AS rs_result LIMIT 100';
  assert.equal(studioPaging(wrapped), wrapped);
  assert.equal(studioPaging('SELECT 1'), 'SELECT 1');
  assert.equal(studioPaging(undefined), undefined);
});

// ------------------------------------------------- the cancel request

test('the cancel request is PostgreSQL\'s 16-byte CancelRequest', () => {
  assert.equal(cancelPacket(1234, 0xfffffffe).toString('hex'), '0000001004d2162e000004d2fffffffe');
  assert.equal(cancelPacket(5, -2).readUInt32BE(12), 0xfffffffe);
});

test('sendCancelRequest sends it plain, or after SSLRequest when the server says N', async () => {
  const received = [];
  const server = net.createServer((socket) => {
    const chunks = [];
    socket.on('data', (data) => {
      chunks.push(data);
      const all = Buffer.concat(chunks);
      if (all.length === 8 && all.readInt32BE(4) === 80877103) {
        // SSLRequest: this server takes no TLS.
        chunks.length = 0;
        socket.write('N');
        return;
      }
      if (all.length >= 16) {
        received.push(all.toString('hex'));
        socket.end();
      }
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    assert.equal(await sendCancelRequest({ host: '127.0.0.1', port, ssl: false }, 77, 99), true);
    assert.equal(await sendCancelRequest({ host: '127.0.0.1', port, ssl: { rejectUnauthorized: false } }, 78, 100), true);
    assert.deepEqual(received, [cancelPacket(77, 99).toString('hex'), cancelPacket(78, 100).toString('hex')]);
    await assert.rejects(sendCancelRequest({ host: '127.0.0.1', port: 1, ssl: false }, 1, 1), /ECONNREFUSED/);
  } finally {
    server.close();
  }
});

// ----------------------------------------------------------- schema

const col = (schema, table, name, position, extra) => ({
  table_schema: schema,
  table_name: table,
  table_type: 'BASE TABLE',
  column_name: name,
  ordinal_position: position,
  data_type: 'integer',
  udt_name: 'int4',
  is_nullable: 'YES',
  column_default: null,
  is_identity: 'NO',
  character_maximum_length: null,
  numeric_precision: null,
  numeric_scale: null,
  ...extra,
});

test('the Data tree gets tables, views, primary keys and foreign keys', async () => {
  const seen = [];
  setDriver(
    makeDriver((sql) => {
      seen.push(sql);
      if (/table_constraints/.test(sql)) {
        return {
          rows: [
            { table_schema: 'demo', table_name: 'flights', column_name: 'flight_id', ordinal_position: 1, constraint_type: 'PRIMARY KEY', constraint_name: 'flights_pkey' },
            {
              table_schema: 'demo', table_name: 'legs', column_name: 'flight_id', ordinal_position: 1, constraint_type: 'FOREIGN KEY',
              constraint_name: 'legs_fk', ref_schema: 'demo', ref_table: 'flights', ref_column: 'flight_id',
            },
          ],
        };
      }
      return {
        rows: [
          col('demo', 'flights', 'flight_id', 1, { is_nullable: 'NO', column_default: "nextval('s'::regclass)" }),
          col('demo', 'flights', 'fare', 2, { data_type: 'numeric', numeric_precision: 8, numeric_scale: 2 }),
          col('demo', 'flights', 'embedding', 3, { data_type: 'USER-DEFINED', udt_name: 'vector' }),
          col('demo', 'legs', 'flight_id', 1),
          col('demo', 'by_carrier', 'carrier', 1, { table_type: 'VIEW', data_type: 'text' }),
        ],
      };
    }),
  );
  const { tables } = await extractSchema(conn());
  assert.deepEqual(
    tables.map((t) => [t.schema, t.name, t.type, t.columns.map((c) => c.typeName)]),
    [
      ['demo', 'flights', 'TABLE', ['integer', 'numeric(8,2)', 'vector']],
      ['demo', 'legs', 'TABLE', ['integer']],
      ['demo', 'by_carrier', 'VIEW', ['text']],
    ],
  );
  const [id, fare] = tables[0].columns;
  assert.equal(id.primaryKey, true);
  assert.equal(id.autoincrement, true);
  assert.equal(fare.scale, 2);
  assert.deepEqual(tables[1].columns[0].foreignKeys, [{ name: 'legs_fk', schema: 'demo', tableName: 'flights', columnName: 'flight_id', keySeq: 1 }]);
  // seen[0] is the backend pid read.
  assert.match(seen[0], /information_schema\.columns/);
  assert.match(seen[0], /deptype = 'e'/);
  assert.match(seen[1], /PRIMARY KEY', 'FOREIGN KEY'/);
});

test('the schema picker lists user schemas without the search path but with the endpoint option', async () => {
  const driver = makeDriver((sql) => {
    assert.match(sql, /information_schema\.schemata/);
    return { rows: [{ schema_name: 'demo' }, { schema_name: 'public' }] };
  });
  setDriver(driver);
  assert.deepEqual(await listSchemas(conn({ endpointOption: true })), ['demo', 'public']);
  assert.equal(driver.created[0].config.options, 'endpoint=ep-cool-darkness-123456');
  assert.equal(driver.created[0].ended, true);
  await assert.rejects(listSchemas(conn({ host: '' })), /Host is required/);
});

// --------------------------------------------------------- Neon API

// A stand-in for console.neon.tech/api/v2 on a local port: the extension
// is pointed at it; the real API is never called by these tests.
const withNeonApi = async (fn) => {
  const requests = [];
  const server = http.createServer((req, res) => {
    requests.push({ url: req.url, auth: req.headers.authorization });
    const send = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.headers.authorization !== 'Bearer napi_good') return send(401, { message: 'authentication failed' });
    if (req.url === '/api/v2/projects?limit=100') {
      return send(200, { projects: [{ id: 'cool-rain-12345678', name: 'shop', region_id: 'aws-us-east-2' }] });
    }
    if (req.url === '/api/v2/projects/cool-rain-12345678/branches') {
      return send(200, {
        branches: [
          { id: 'br-main-1', name: 'main', default: true },
          { id: 'br-dev-2', name: 'dev', default: false },
          { id: 'br-empty-3', name: 'archive' },
        ],
      });
    }
    if (req.url === '/api/v2/projects/cool-rain-12345678/endpoints') {
      return send(200, {
        endpoints: [
          { id: 'ep-read-1', branch_id: 'br-main-1', type: 'read_only', host: 'ep-read-1.us-east-2.aws.neon.tech', current_state: 'idle' },
          { id: 'ep-cool-darkness-123456', branch_id: 'br-main-1', type: 'read_write', host: DIRECT, current_state: 'active' },
          { id: 'ep-dev-9', branch_id: 'br-dev-2', type: 'read_write', host: 'ep-dev-9.us-east-2.aws.neon.tech', current_state: 'idle' },
        ],
      });
    }
    if (req.url === '/api/v2/projects/cool-rain-12345678/branches/br-dev-2/databases') {
      return send(200, { databases: [{ name: 'neondb', owner_name: 'neondb_owner' }, { name: 'analytics', owner_name: 'dbt' }] });
    }
    return send(404, { message: 'not found' });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  setApiBase(`http://127.0.0.1:${server.address().port}/api/v2`);
  try {
    await fn(requests);
  } finally {
    server.close();
  }
};

test('the Neon API pickers list projects, branches with their endpoint host, and databases', async () => {
  const handlers = {};
  extension.activate({ connections: { register() {} }, ipc: { handle: (name, fn) => (handlers[name] = fn) }, log: { info() {} } });
  await withNeonApi(async (requests) => {
    assert.deepEqual(await handlers['neon:list-projects']({}, { apiKey: 'napi_good' }), {
      ok: true,
      items: [{ id: 'cool-rain-12345678', name: 'shop', region: 'aws-us-east-2' }],
    });
    const branches = await handlers['neon:list-branches']({}, { apiKey: ' napi_good ', projectId: 'cool-rain-12345678' });
    assert.deepEqual(branches.items, [
      { id: 'br-main-1', name: 'main', default: true, host: DIRECT, endpointId: 'ep-cool-darkness-123456', endpointState: 'active' },
      { id: 'br-dev-2', name: 'dev', default: false, host: 'ep-dev-9.us-east-2.aws.neon.tech', endpointId: 'ep-dev-9', endpointState: 'idle' },
      { id: 'br-empty-3', name: 'archive', default: false, host: null, endpointId: null, endpointState: null },
    ]);
    assert.deepEqual((await handlers['neon:list-databases']({}, { apiKey: 'napi_good', projectId: 'cool-rain-12345678', branchId: 'br-dev-2' })).items, [
      { name: 'neondb', owner: 'neondb_owner' },
      { name: 'analytics', owner: 'dbt' },
    ]);
    assert.ok(requests.every((r) => r.auth === 'Bearer napi_good'));
  });
});

test('the Neon API pickers say what is wrong: no key, a refused key, an unknown project', async () => {
  await withNeonApi(async (requests) => {
    await assert.rejects(listBranches({ apiKey: '', projectId: 'p' }), /A Neon API key is needed/);
    assert.equal(requests.length, 0);
    await assert.rejects(listBranches({ apiKey: 'napi_bad', projectId: 'cool-rain-12345678' }), /refused the API key \(401\)/);
    await assert.rejects(listBranches({ apiKey: 'napi_good', projectId: 'no-such' }), /404/);
    await assert.rejects(extension.internals.listDatabases({ apiKey: 'napi_good', projectId: 'p' }), /Pick a project and a branch/);
  });
});

// ------------------------------------------------------------ hints

test('sameTarget, nameHint, agentHint, type labels and cells', () => {
  assert.equal(sameTarget(conn(), conn({ host: POOLED, pooled: true, schema: 'other' })), true);
  assert.equal(sameTarget(conn(), conn({ database: 'other' })), false);
  assert.equal(nameHint(conn()), 'ep-cool-darkness-123456');
  assert.equal(nameHint(conn({ database: 'analytics' })), 'analytics');
  assert.equal(nameHint(conn({ host: 'localhost' })), 'localhost');
  assert.match(agentHint(), /Neon/);
  assert.match(agentHint(), /transaction mode/);
  assert.match(agentHint(), /branches/);
  assert.equal(typeLabel({ data_type: 'ARRAY', udt_name: '_int4' }), 'int4[]');
  assert.equal(typeLabel({ data_type: 'bit', character_maximum_length: 4 }), 'bit(4)');
  assert.equal(toCell(new Date('2026-01-02T03:04:05Z')), '2026-01-02T03:04:05.000Z');
  assert.deepEqual(uniqueNames([{ name: 'a' }, { name: 'a' }, {}]), ['a', 'a_2', 'column3']);
});
