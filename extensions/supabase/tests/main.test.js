// The main half against a stand-in for node-postgres: what Studio is given,
// connection strings, the three connection modes, the dbt profile, the JDBC
// URL, results, Stop, errors and the Data tree with its RLS marks.
const test = require('node:test');
const assert = require('node:assert/strict');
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
  securityProperties,
  parseConnectionString,
  forTransactionPooler,
  sendCancelRequest,
  modeOf,
  projectRefOf,
  sslModeOf,
  clients,
  SUPABASE_SCHEMAS,
  setDriver,
  setCancelTransport,
  setTransactionStopGrace,
} = extension.internals;

// ------------------------------------------------- a stand-in driver

// `answer(sql, values, client, options)` gives a pg result or throws. The
// statement 'WAIT' (alone or after a SET LOCAL) runs until it is cancelled
// (pg_cancel_backend by process id) or the socket is destroyed.
const makeDriver = (answer) => {
  const created = [];
  const running = new Map();
  let next = 100;
  class Client {
    constructor(config) {
      this.config = config;
      this.processID = (next += 1);
      this.secretKey = 4242;
      this.ended = false;
      this.statements = [];
      this.listeners = {};
      const self = this;
      this.connection = {
        stream: {
          destroy: () => {
            self.destroyed = true;
            const stop = running.get(self.processID);
            if (stop) stop(new Error('Connection terminated unexpectedly'));
          },
        },
      };
      created.push(this);
    }
    on(event, fn) {
      this.listeners[event] = fn;
      return this;
    }
    async connect() {
      if (this.config.host === 'unreachable') {
        throw Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:5432'), { code: 'ECONNREFUSED', address: '10.0.0.1', port: 5432 });
      }
    }
    query(textOrOptions, values) {
      const sql = typeof textOrOptions === 'string' ? textOrOptions : textOrOptions.text;
      this.statements.push(sql);
      if (/(^|\n)WAIT$/.test(sql)) {
        return new Promise((_resolve, reject) => {
          running.set(this.processID, (error) =>
            reject(error || Object.assign(new Error('canceling statement due to user request'), { code: '57014' })),
          );
        });
      }
      const cancel = /pg_cancel_backend\((\d+)\)/.exec(sql);
      if (cancel) {
        const stop = running.get(Number(cancel[1]));
        running.delete(Number(cancel[1]));
        if (stop) stop();
        return Promise.resolve({ rows: [], fields: [] });
      }
      if (/pg_backend_pid/.test(sql)) return Promise.resolve({ rows: [{ pid: 7000 + this.processID }] });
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
  return { Client, types, created, running };
};

const REF = 'abcdefghijklmnopqrst';
const conn = (extra) => ({
  type: 'supabase',
  name: 'shop',
  host: `db.${REF}.supabase.co`,
  port: 5432,
  username: 'postgres',
  password: 'secret',
  database: 'postgres',
  schema: 'marts',
  sslmode: 'require',
  mode: 'direct',
  ...extra,
});
const pooler = (extra) =>
  conn({ host: 'aws-0-eu-central-1.pooler.supabase.com', username: `postgres.${REF}`, port: 6543, mode: 'transaction', ...extra });

const refs = {
  env: (name) => `{{ env_var("db-${name}-shop") }}`,
  envInt: (name) => `{{ env_var("db-${name}-shop") | int }}`,
};

test.afterEach(async () => {
  setCancelTransport(null);
  await closeAllClients();
});

// ------------------------------------------------------- descriptor

test('describes Supabase to Studio and registers the form helpers', async () => {
  assert.equal(descriptor.type, 'supabase');
  assert.equal(descriptor.displayName, 'Supabase');
  assert.deepEqual(descriptor.sql.rules, { quote: 'double', folding: 'lower', limit: 'limit' });
  assert.equal(descriptor.lineageDialect, 'postgres');
  assert.equal(descriptor.capabilities.dbt, true);
  const registered = [];
  const handlers = {};
  extension.activate({
    connections: { register: (item) => registered.push(item) },
    ipc: { handle: (name, fn) => (handlers[name] = fn) },
    log: { info() {} },
  });
  assert.equal(registered.length, 1);
  ['validate', 'test', 'query', 'extractSchema', 'sameTarget', 'nameHint', 'agentHint', 'dispose'].forEach((key) =>
    assert.equal(typeof registered[0][key], 'function', key),
  );
  assert.equal(registered[0].integrations['rosetta.dbt'].adapterPackage, 'dbt-postgres');
  setDriver(makeDriver(() => ({ rows: [{ schema_name: 'marts' }, { schema_name: 'public' }] })));
  assert.deepEqual(await handlers['supabase:list-schemas']({}, conn()), { ok: true, items: ['marts', 'public'] });
  assert.deepEqual(await handlers['supabase:list-schemas']({}, undefined), { ok: false, error: 'Host is required' });
  const parsed = await handlers['supabase:parse-connection-string']({}, `postgresql://postgres.${REF}:[YOUR-PASSWORD]@aws-0-us-east-1.pooler.supabase.com:6543/postgres`);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.fields.mode, 'transaction');
  assert.deepEqual(await handlers['supabase:parse-connection-string']({}, 'hello'), { ok: false, error: 'Not a PostgreSQL connection string' });
});

test('the bundled driver loads and has what the extension uses', () => {
  const pg = require(path.join(__dirname, '..', 'vendor', 'pg.js'));
  assert.equal(typeof pg.Client, 'function');
  assert.equal(typeof pg.types.getTypeParser, 'function');
  const client = new pg.Client(toConfig(conn({ host: '127.0.0.1', port: 1 })));
  ['connect', 'query', 'end', 'on'].forEach((name) => assert.equal(typeof client[name], 'function', name));
});

// ------------------------------------------------ connection strings

test('reads the transaction pooler URI of the Connect dialog (placeholder password left out)', () => {
  assert.deepEqual(
    parseConnectionString(`postgresql://postgres.${REF}:[YOUR-PASSWORD]@aws-0-eu-central-1.pooler.supabase.com:6543/postgres`),
    {
      host: 'aws-0-eu-central-1.pooler.supabase.com',
      port: 6543,
      username: `postgres.${REF}`,
      database: 'postgres',
      mode: 'transaction',
      sslmode: 'require',
      projectRef: REF,
    },
  );
});

test('reads the session pooler and direct URIs, with real passwords and query settings', () => {
  const session = parseConnectionString(`postgres://postgres.${REF}:p%40ss:w@rd@aws-1-ap-south-1.pooler.supabase.com:5432/postgres?sslmode=verify-full`);
  assert.equal(session.mode, 'session');
  assert.equal(session.port, 5432);
  assert.equal(session.password, 'p@ss:w@rd');
  assert.equal(session.sslmode, 'verify-full');
  assert.equal(session.username, `postgres.${REF}`);
  const direct = parseConnectionString(`postgresql://postgres:[YOUR-PASSWORD]@db.${REF}.supabase.co:5432/postgres`);
  assert.deepEqual(direct, {
    host: `db.${REF}.supabase.co`,
    port: 5432,
    username: 'postgres',
    database: 'postgres',
    mode: 'direct',
    sslmode: 'require',
    projectRef: REF,
  });
  const local = parseConnectionString('postgresql://postgres:postgres@127.0.0.1:54322/postgres');
  assert.equal(local.mode, 'direct');
  assert.equal(local.sslmode, 'disable');
  assert.equal(local.password, 'postgres');
  assert.equal(local.projectRef, undefined);
  assert.equal(parseConnectionString('postgresql://db.example.com').port, 5432);
  assert.equal(parseConnectionString('postgresql://u@db.example.com/app?options=-c%20search_path%3Dmarts').schema, 'marts');
});

test('reads psql command lines and keyword=value strings', () => {
  assert.deepEqual(parseConnectionString(`psql -h aws-0-eu-west-2.pooler.supabase.com -p 6543 -d postgres -U postgres.${REF}`), {
    host: 'aws-0-eu-west-2.pooler.supabase.com',
    port: 6543,
    username: `postgres.${REF}`,
    database: 'postgres',
    mode: 'transaction',
    sslmode: 'require',
    projectRef: REF,
  });
  const kv = parseConnectionString(`user=postgres password='a b' host=db.${REF}.supabase.co port=5432 dbname=postgres`);
  assert.equal(kv.password, 'a b');
  assert.equal(kv.mode, 'direct');
  assert.equal(kv.projectRef, REF);
  assert.equal(parseConnectionString(''), null);
  assert.equal(parseConnectionString('mysql://x@y/z'), null);
  assert.equal(parseConnectionString('psql -d postgres'), null);
});

// ------------------------------------------------------- modes

test('the mode follows the setting, else the host and port; SSL defaults by host', () => {
  assert.equal(modeOf({ host: 'aws-0-x.pooler.supabase.com', port: 5432 }), 'session');
  assert.equal(modeOf({ host: 'aws-0-x.pooler.supabase.com', port: 6543 }), 'transaction');
  assert.equal(modeOf({ host: `db.${REF}.supabase.co`, port: 6543 }), 'transaction');
  assert.equal(modeOf({ host: 'localhost' }), 'direct');
  assert.equal(modeOf({ host: 'localhost', mode: 'session' }), 'session');
  assert.equal(sslModeOf({ host: `db.${REF}.supabase.co` }), 'require');
  assert.equal(sslModeOf({ host: 'aws-0-x.pooler.supabase.com' }), 'require');
  assert.equal(sslModeOf({ host: 'localhost' }), 'disable');
  assert.equal(sslModeOf({ host: 'localhost', sslmode: 'require' }), 'require');
  assert.equal(projectRefOf({ username: `postgres.${REF}` }), REF);
  assert.equal(projectRefOf({ username: 'postgres', host: `db.${REF}.supabase.co` }), REF);
  assert.equal(projectRefOf({ username: 'postgres', host: 'localhost' }), null);
});

test('only a direct connection sets the search path as a startup option (with extensions)', () => {
  const direct = toConfig(conn());
  assert.equal(direct.options, '-c search_path=marts,public,extensions');
  assert.equal(direct.application_name, 'Rosetta DBT Studio');
  assert.deepEqual(direct.ssl, { rejectUnauthorized: false });
  assert.equal(toConfig(conn({ schema: '' })).options, '-c search_path=public,extensions');
  assert.equal(toConfig(pooler()).options, undefined);
  assert.equal(toConfig(pooler({ mode: 'session', port: 5432 })).options, undefined);
  assert.equal(toConfig(pooler({ port: '' })).port, 6543);
  assert.equal(toConfig(conn({ host: 'localhost', sslmode: undefined })).ssl, false);
  assert.deepEqual(toConfig(conn({ sslmode: 'verify-full' })).ssl, { rejectUnauthorized: true });
  assert.equal(toConfig(conn({ sslmode: 'verify-ca' })).ssl.checkServerIdentity(), undefined);
});

test('transaction mode puts SET LOCAL search_path in the statement itself, except where a transaction is refused', () => {
  assert.equal(forTransactionPooler(pooler(), 'SELECT * FROM flights'), 'SET LOCAL search_path TO "marts", "public", "extensions";\nSELECT * FROM flights');
  assert.equal(forTransactionPooler(pooler({ schema: 'public' }), 'SELECT 1'), 'SELECT 1');
  assert.equal(forTransactionPooler(pooler({ schema: 'we"ird' }), 'SELECT 1'), 'SET LOCAL search_path TO "we""ird", "public", "extensions";\nSELECT 1');
  ['VACUUM flights', 'create index concurrently i on t (a)', 'CREATE DATABASE x', 'ALTER SYSTEM SET a = 1', 'reindex table concurrently t', "ALTER TYPE mood ADD VALUE 'ok'", '-- c\nvacuum'].forEach(
    (sql) => assert.equal(forTransactionPooler(pooler(), sql), sql, sql),
  );
});

test('session mode sets the search path once and reads the server process id', async () => {
  const driver = makeDriver(() => ({ rows: [], fields: [], rowCount: 0 }));
  setDriver(driver);
  const session = pooler({ mode: 'session', port: 5432 });
  await query(session, 'SELECT 1');
  await query(session, 'SELECT 2');
  assert.equal(driver.created.length, 1);
  assert.deepEqual(driver.created[0].statements, [
    'SET search_path TO "marts", "public", "extensions"',
    'SELECT pg_backend_pid() AS pid',
    'SELECT 1',
    'SELECT 2',
  ]);
});

test('transaction mode keeps nothing on the session and sends no parameters', async () => {
  const driver = makeDriver(() => ({ rows: [], fields: [], rowCount: 0 }));
  setDriver(driver);
  await query(pooler(), 'SELECT 1');
  await query(pooler(), 'SELECT 2');
  assert.deepEqual(driver.created[0].statements, [
    'SET LOCAL search_path TO "marts", "public", "extensions";\nSELECT 1',
    'SET LOCAL search_path TO "marts", "public", "extensions";\nSELECT 2',
  ]);
  assert.equal(driver.created[0].config.options, undefined);
});

// ------------------------------------------------------------- dbt

test('writes a dbt-postgres profile; transaction mode gives dbt the session port', () => {
  assert.deepEqual(dbtSupport.toProfileOutput(conn(), refs), {
    type: 'postgres',
    host: `db.${REF}.supabase.co`,
    port: 5432,
    user: '{{ env_var("db-user-shop") }}',
    pass: '{{ env_var("db-password-shop", "") }}',
    dbname: 'postgres',
    schema: 'marts',
    sslmode: 'require',
    threads: 4,
  });
  const fromPooler = dbtSupport.toProfileOutput(pooler(), refs);
  assert.equal(fromPooler.port, 5432);
  assert.equal(fromPooler.host, 'aws-0-eu-central-1.pooler.supabase.com');
  assert.equal(dbtSupport.toProfileOutput({ host: 'localhost', port: 25435 }, refs).sslmode, 'disable');
  assert.equal(dbtSupport.toProfileOutput({ host: 'localhost', port: 25435 }, refs).port, 25435);
  assert.equal(dbtSupport.toProfileOutput({ host: 'localhost', port: 25435, mode: 'transaction' }, refs).port, 25435);
  assert.equal(dbtSupport.toProfileOutput(conn({ port: 6543, mode: 'transaction' }), refs).port, 5432);
  assert.doesNotMatch(JSON.stringify(dbtSupport.toProfileOutput(conn(), refs)), /secret/);
  assert.equal(withEmptyDefault('{{ env_var("db-password-a") }}'), '{{ env_var("db-password-a", "") }}');
  assert.equal(withEmptyDefault('plain'), 'plain');
});

test('reads an imported profiles.yml output into a Supabase connection', () => {
  assert.deepEqual(
    dbtSupport.fromProfileOutput({ host: 'aws-0-x.pooler.supabase.com', port: 5432, user: `postgres.${REF}`, pass: 'x', dbname: 'postgres', schema: 'analytics' }),
    { host: 'aws-0-x.pooler.supabase.com', port: 5432, database: 'postgres', schema: 'analytics', username: `postgres.${REF}`, mode: 'session', sslmode: 'require' },
  );
  const local = dbtSupport.fromProfileOutput({ host: 'localhost', user: '{{ env_var("U") }}', sslmode: 'prefer' });
  assert.equal(local.username, undefined);
  assert.equal(local.sslmode, 'disable');
  assert.equal(local.mode, 'direct');
});

test('gives the Rosetta CLI a JDBC URL; transaction mode turns off server-side prepares', () => {
  assert.equal(rosettaSupport.toJdbcUrl(conn()), `jdbc:postgresql://db.${REF}.supabase.co:5432/postgres?sslmode=require&currentSchema=marts`);
  assert.equal(
    rosettaSupport.toJdbcUrl(pooler()),
    'jdbc:postgresql://aws-0-eu-central-1.pooler.supabase.com:6543/postgres?sslmode=require&currentSchema=marts&prepareThreshold=0',
  );
  assert.equal(rosettaSupport.toJdbcUrl({ host: 'localhost' }), 'jdbc:postgresql://localhost:5432/postgres?sslmode=disable');
});

// ------------------------------------------------------ validation

test('validate names what is wrong, including Supabase rules', async () => {
  await validate(conn());
  await validate(pooler());
  await validate(conn({ host: 'localhost', sslmode: 'disable', port: '', schema: '' }));
  await assert.rejects(validate(conn({ host: ' ' })), /Host is required/);
  await assert.rejects(validate(conn({ port: 'abc' })), /Port must be/);
  await assert.rejects(validate(conn({ username: '' })), /User is required/);
  await assert.rejects(validate(conn({ sslmode: 'prefer' })), /Unknown SSL mode/);
  await assert.rejects(validate(conn({ mode: 'statement' })), /Unknown connection mode/);
  await assert.rejects(validate(conn({ sslmode: 'disable' })), /only TLS/);
  await assert.rejects(validate(pooler({ username: 'postgres' })), /postgres\.abcdefghijklmnopqrst/);
  await assert.rejects(validate(pooler({ mode: 'direct' })), /is a Supabase pooler/);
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

test('errors say what to do: IPv6-only direct host, pooler user, prepared statements', async () => {
  setDriver(makeDriver(() => ({ rows: [] })));
  await assert.rejects(testConnection(conn({ host: 'unreachable', sslmode: 'disable' })), /Nothing answers at 10\.0\.0\.1:5432/);
  assert.match(messageOf(Object.assign(new Error('x'), { code: 'ENETUNREACH' }), conn()), /IPv6 only.*Session pooler/s);
  assert.match(messageOf(Object.assign(new Error('x'), { code: 'ENOTFOUND' }), conn()), /IPv4 add-on/);
  assert.equal(messageOf(Object.assign(new Error('x'), { code: 'ENOTFOUND', hostname: 'nohost' })), 'The host nohost was not found');
  assert.match(messageOf(new Error('Tenant or user not found'), pooler()), /<role>\.<project-ref>/);
  assert.match(messageOf(new Error('prepared statement "s1" does not exist'), pooler()), /does not keep prepared statements/);
  assert.doesNotMatch(messageOf(new Error('prepared statement "s1" does not exist'), conn()), /does not keep/);
  assert.equal(messageOf(Object.assign(new Error('bad'), { detail: 'd', hint: 'h' })), 'bad\nDETAIL: d\nHINT: h');
  assert.equal(messageOf(null), 'Unknown error');
});

// ------------------------------------------------------------ query

test('a query returns rows by column name, with text for dates and numbers', async () => {
  setDriver(
    makeDriver((sql, _values, _client, options) => {
      assert.equal(options.rowMode, 'array');
      [1082, 1114, 1184, 20, 1700].forEach((oid) => assert.equal(options.types.getTypeParser(oid)('v'), 'v'));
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
  assert.deepEqual(result.data[0], { id: '9007199254740993', '?column?': 'a', '?column?_2': 'b', raw: '\\x01ff' });
  assert.deepEqual(result.data[1], { id: '2', '?column?': null, '?column?_2': '{"k":1}', raw: null });
});

test('several statements show the last result; a client the server drops is not reused', async () => {
  setDriver(makeDriver(() => [{ rows: [], fields: [], rowCount: 1 }, { rows: [[5]], fields: [{ name: 'n', dataTypeID: 23 }], rowCount: 1 }]));
  assert.deepEqual((await query(conn(), 'INSERT ...; SELECT n')).data, [{ n: 5 }]);
  const driver = makeDriver(() => ({ rows: [], fields: [], rowCount: 3 }));
  setDriver(driver);
  assert.deepEqual(await query(conn({ schema: 'x' }), 'DELETE FROM t'), { success: true, data: [], fields: [], rowCount: 3 });
  driver.created[0].listeners.end();
  await query(conn({ schema: 'x' }), 'SELECT 1');
  assert.equal(driver.created.length, 2);
});

test("Studio's notebook row cap goes on the query itself, before the SET LOCAL", async () => {
  const seen = [];
  setDriver(makeDriver((sql) => (seen.push(sql), { rows: [], fields: [] })));
  await query(conn(), 'SELECT * FROM (\nSELECT * FROM t ORDER BY id\n) AS rs_result LIMIT 100');
  await query(pooler(), 'SELECT * FROM (\nSELECT * FROM t ORDER BY id\n) AS rs_result LIMIT 100');
  assert.equal(seen[0], 'SELECT * FROM t ORDER BY id\nLIMIT 100');
  assert.equal(seen[1], 'SET LOCAL search_path TO "marts", "public", "extensions";\nSELECT * FROM t ORDER BY id\nLIMIT 100');
  const wrapped = 'SELECT * FROM (\nSELECT * FROM t LIMIT 5\n) AS rs_result LIMIT 100';
  assert.equal(studioPaging(wrapped), wrapped);
  assert.equal(studioPaging('SELECT 1'), 'SELECT 1');
});

// ------------------------------------------------------------- Stop

test('Stop on a direct connection cancels the server process from a second connection', async () => {
  const driver = makeDriver(() => ({ rows: [[1]], fields: [{ name: 'one', dataTypeID: 23 }] }));
  setDriver(driver);
  let cancel = null;
  const running = query(conn(), 'WAIT', { onCancelable: (fn) => (cancel = fn) });
  await new Promise((resolve) => setTimeout(resolve, 10));
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  const [first, other] = driver.created;
  assert.ok(other.statements.includes(`SELECT pg_cancel_backend(${first.processID})`), other.statements.join('|'));
  assert.equal(other.config.options, undefined);
  assert.equal(other.ended, true);
  assert.deepEqual((await query(conn(), 'SELECT 1')).data, [{ one: 1 }]);
  assert.equal(first.ended, false);
});

test('Stop in session mode cancels the process read with pg_backend_pid, not the pooler key', async () => {
  const driver = makeDriver(() => ({ rows: [], fields: [] }));
  setDriver(driver);
  let cancel = null;
  const session = pooler({ mode: 'session', port: 5432 });
  const running = query(session, 'WAIT', { onCancelable: (fn) => (cancel = fn) });
  await new Promise((resolve) => setTimeout(resolve, 10));
  const first = driver.created[0];
  // The stand-in answers pg_backend_pid with 7000 + its key; make the
  // running statement answer to that id.
  driver.running.set(7000 + first.processID, driver.running.get(first.processID));
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  assert.ok(driver.created[1].statements.includes(`SELECT pg_cancel_backend(${7000 + first.processID})`));
});

test('Stop in transaction mode sends a CancelRequest with the pooler key, then closes the connection', async () => {
  const driver = makeDriver(() => ({ rows: [], fields: [] }));
  setDriver(driver);
  const sent = [];
  setCancelTransport(async (config, pid, key) => sent.push([config.host, config.port, pid, key]));
  setTransactionStopGrace(30);
  let cancel = null;
  const running = query(pooler(), 'WAIT', { onCancelable: (fn) => (cancel = fn) });
  await new Promise((resolve) => setTimeout(resolve, 10));
  const first = driver.created[0];
  await cancel();
  assert.deepEqual(sent, [['aws-0-eu-central-1.pooler.supabase.com', 6543, first.processID, 4242]]);
  // The stand-in pooler ignores the request: the grace period closes it.
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  assert.equal(first.destroyed, true);
  assert.equal(clients.size, 0);
  assert.equal(driver.created.length, 1, 'no second connection through the pooler');
  setTransactionStopGrace(5000);
});

test('sendCancelRequest writes the protocol CancelRequest (16 bytes) to the server', async () => {
  const received = await new Promise((resolve, reject) => {
    const server = net.createServer((socket) => {
      socket.once('data', (data) => {
        server.close();
        resolve(data);
      });
    });
    server.listen(0, '127.0.0.1', () => {
      sendCancelRequest({ host: '127.0.0.1', port: server.address().port, ssl: false }, 1234, -5).catch(reject);
    });
  });
  assert.equal(received.length, 16);
  assert.equal(received.readInt32BE(0), 16);
  assert.equal(received.readInt32BE(4), 80877102);
  assert.equal(received.readInt32BE(8), 1234);
  assert.equal(received.readInt32BE(12), -5);
  await assert.rejects(sendCancelRequest({ host: '127.0.0.1', port: 1, ssl: false }, 1, 2), /ECONNREFUSED/);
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

test('the Data tree marks Row Level Security and security_invoker views', async () => {
  const seen = [];
  setDriver(
    makeDriver((sql) => {
      seen.push(sql);
      if (/relrowsecurity/.test(sql)) {
        return {
          rows: [
            { table_schema: 'demo', table_name: 'notes', relkind: 'r', rls_enabled: true, rls_forced: false, policies: '2', security_invoker: false },
            { table_schema: 'demo', table_name: 'flights', relkind: 'r', rls_enabled: false, rls_forced: false, policies: '0', security_invoker: false },
            { table_schema: 'demo', table_name: 'safe_view', relkind: 'v', rls_enabled: false, rls_forced: false, policies: '0', security_invoker: true },
          ],
        };
      }
      if (/table_constraints/.test(sql)) {
        return {
          rows: [
            { table_schema: 'demo', table_name: 'notes', column_name: 'id', ordinal_position: 1, constraint_type: 'PRIMARY KEY', constraint_name: 'notes_pkey' },
            {
              table_schema: 'demo', table_name: 'notes', column_name: 'flight_id', ordinal_position: 1, constraint_type: 'FOREIGN KEY',
              constraint_name: 'notes_flight_fk', ref_schema: 'demo', ref_table: 'flights', ref_column: 'id',
            },
          ],
        };
      }
      return {
        rows: [
          col('demo', 'notes', 'id', 1, { data_type: 'bigint', is_nullable: 'NO', is_identity: 'YES' }),
          col('demo', 'notes', 'flight_id', 2, { data_type: 'bigint' }),
          col('demo', 'notes', 'owner', 3, { data_type: 'uuid', udt_name: 'uuid' }),
          col('demo', 'flights', 'id', 1, { data_type: 'numeric', numeric_precision: 10, numeric_scale: 2 }),
          col('demo', 'safe_view', 'id', 1, { table_type: 'VIEW', data_type: 'ARRAY', udt_name: '_text' }),
        ],
      };
    }),
  );
  const { tables } = await extractSchema(conn({ schema: 'demo' }));
  assert.deepEqual(tables.map((t) => [t.name, t.type]), [['notes', 'TABLE'], ['flights', 'TABLE'], ['safe_view', 'VIEW']]);
  const [id, flightId] = tables[0].columns;
  assert.equal(id.primaryKey, true);
  assert.equal(id.autoincrement, true);
  assert.deepEqual(flightId.foreignKeys, [{ name: 'notes_flight_fk', schema: 'demo', tableName: 'flights', columnName: 'id', keySeq: 1 }]);
  assert.deepEqual(id.columnProperties, [
    { key: 'row_level_security', value: 'enabled' },
    { key: 'rls_policies', value: '2' },
  ]);
  assert.deepEqual(tables[1].columns[0].columnProperties, [
    { key: 'row_level_security', value: 'disabled' },
    { key: 'rls_policies', value: '0' },
  ]);
  assert.equal(tables[1].columns[0].typeName, 'numeric(10,2)');
  assert.deepEqual(tables[2].columns[0].columnProperties, [{ key: 'security_invoker', value: 'true' }]);
  assert.equal(tables[2].columns[0].typeName, 'text[]');
  // Supabase's schemas and extension members are hidden by default.
  ['auth', 'storage', 'realtime', 'graphql', 'vault', 'extensions', 'cron', 'net', 'pgbouncer'].forEach((name) =>
    assert.ok(seen[0].includes(`'${name}'`), name),
  );
  assert.match(seen[0], /deptype = 'e'/);
});

test('"Show Supabase system schemas" shows them; a catalog that cannot be read leaves no marks', async () => {
  const seen = [];
  setDriver(
    makeDriver((sql) => {
      seen.push(sql);
      if (/relrowsecurity/.test(sql)) throw new Error('permission denied');
      if (/table_constraints/.test(sql)) return { rows: [] };
      return { rows: [col('auth', 'users', 'id', 1)] };
    }),
  );
  const { tables } = await extractSchema(conn({ showSystemSchemas: true }));
  assert.deepEqual(tables[0].columns[0].columnProperties, []);
  assert.ok(!seen[0].includes("'auth'"));
  assert.ok(seen[0].includes("'pg_catalog'"));
  assert.doesNotMatch(seen[0], /deptype = 'e'/);
  assert.deepEqual(securityProperties(undefined), []);
  assert.deepEqual(securityProperties({ relkind: 'r', rls_enabled: 't', rls_forced: 't', policies: 1 }), [
    { key: 'row_level_security', value: 'enabled' },
    { key: 'rls_forced', value: 'true' },
    { key: 'rls_policies', value: '1' },
  ]);
  assert.deepEqual(securityProperties({ relkind: 'm' }), []);
  ['auth', 'storage', 'realtime', '_realtime', 'graphql', 'graphql_public', 'extensions', 'vault', 'pgsodium', 'supabase_functions', 'supabase_migrations', 'net', 'cron', '_analytics'].forEach(
    (name) => assert.ok(SUPABASE_SCHEMAS.includes(name), name),
  );
});

test('the schema picker hides Supabase schemas unless asked, without the search path', async () => {
  const seen = [];
  const driver = makeDriver((sql) => (seen.push(sql), { rows: [{ schema_name: 'demo' }, { schema_name: 'public' }] }));
  setDriver(driver);
  assert.deepEqual(await listSchemas(conn()), ['demo', 'public']);
  assert.match(seen[0], /'auth'/);
  assert.equal(driver.created[0].config.options, undefined);
  await listSchemas(conn({ showSystemSchemas: true }));
  assert.doesNotMatch(seen[1], /'auth'/);
  await assert.rejects(listSchemas(conn({ host: '' })), /Host is required/);
});

// ------------------------------------------------------------ hints

test('sameTarget knows a project by its ref across direct and pooler hosts', () => {
  assert.equal(sameTarget(conn(), pooler()), true);
  assert.equal(sameTarget(pooler(), pooler({ mode: 'session', port: 5432 })), true);
  assert.equal(sameTarget(pooler(), pooler({ username: 'postgres.zyxwvutsrqponmlkjihg' })), false);
  assert.equal(sameTarget(conn({ host: 'localhost', port: 5432 }), conn({ host: 'LOCALHOST', port: 5432, schema: 'x' })), true);
  assert.equal(sameTarget(conn({ host: 'localhost' }), conn({ host: 'localhost', port: 1 })), false);
  assert.equal(nameHint(conn()), REF);
  assert.equal(nameHint(conn({ host: 'localhost' })), 'localhost');
  ['Supabase', 'ROW LEVEL SECURITY', 'auth.uid()', 'security_invoker', 'extensions', 'transaction pooler', 'service_role'].forEach((word) =>
    assert.ok(agentHint().includes(word), word),
  );
  assert.equal(typeLabel({ data_type: 'bit', character_maximum_length: 4 }), 'bit(4)');
  assert.equal(toCell(new Date('2026-01-02T03:04:05Z')), '2026-01-02T03:04:05.000Z');
  assert.deepEqual(uniqueNames([{ name: 'a' }, { name: 'a' }, {}]), ['a', 'a_2', 'column3']);
});
