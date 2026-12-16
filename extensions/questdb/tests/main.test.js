// The main half against a stand-in for node-postgres: what Studio is given,
// the dbt profile, the JDBC URL, results, Stop, errors and the Data tree.
const test = require('node:test');
const assert = require('node:assert/strict');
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
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  typeLabel,
  decimalOf,
  uniqueNames,
  toCell,
  withEmptyDefault,
  studioPaging,
  closeAllClients,
  clients,
  setDriver,
} = extension.internals;

// ------------------------------------------------- a stand-in driver

// `answer(sql, values, client, options)` gives a pg result or throws. The
// statement 'WAIT' runs until a cancel request with its client's backend
// key arrives on a pg.Connection, and then fails as QuestDB's does.
const makeDriver = (answer, { refuseCancel = false } = {}) => {
  const created = [];
  const cancels = [];
  const running = new Map();
  let next = 100;
  class Client {
    constructor(config) {
      this.config = config;
      this.processID = (next += 1);
      this.secretKey = next * 7;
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
      if (this.config.host === 'unreachable') {
        throw Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:8812'), { code: 'ECONNREFUSED', address: '10.0.0.1', port: 8812 });
      }
    }
    query(textOrOptions, values) {
      const sql = typeof textOrOptions === 'string' ? textOrOptions : textOrOptions.text;
      this.statements.push(textOrOptions);
      if (sql === 'WAIT') {
        return new Promise((_resolve, reject) => {
          running.set(`${this.processID}:${this.secretKey}`, () =>
            reject(Object.assign(new Error('cancelled by user [fd=12]'), { code: '00000' })),
          );
        });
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
  class Connection {
    constructor() {
      this.listeners = {};
      this.stream = { end: () => (this.closed = true), destroy: () => (this.closed = true) };
    }
    on(event, fn) {
      this.listeners[event] = fn;
      return this;
    }
    connect(port, host) {
      this.target = { port, host };
      setImmediate(() => {
        if (refuseCancel) this.listeners.error(new Error('refused'));
        else this.listeners.connect();
      });
    }
    cancel(processID, secretKey) {
      cancels.push({ processID, secretKey, ...this.target });
      const stop = running.get(`${processID}:${secretKey}`);
      running.delete(`${processID}:${secretKey}`);
      if (stop) setImmediate(stop);
    }
  }
  const types = { getTypeParser: () => (value) => `parsed:${value}` };
  return { Client, Connection, types, created, cancels };
};

const conn = (extra) => ({
  type: 'questdb',
  name: 'ticks',
  host: 'db.example.com',
  port: 8812,
  username: 'analyst',
  password: 'secret',
  database: 'qdb',
  sslmode: 'require',
  dbtPort: 9000,
  ...extra,
});

const refs = {
  env: (name) => `{{ env_var("db-${name}-ticks") }}`,
  envInt: (name) => `{{ env_var("db-${name}-ticks") | int }}`,
};

test.afterEach(async () => {
  await closeAllClients();
});

// ------------------------------------------------------- descriptor

test('describes QuestDB to Studio', () => {
  assert.equal(descriptor.type, 'questdb');
  assert.equal(descriptor.displayName, 'QuestDB');
  assert.deepEqual(descriptor.aliases, ['quest', 'questdb-cloud']);
  assert.deepEqual(descriptor.sql.rules, { quote: 'double', folding: 'none', limit: 'limit' });
  assert.equal(descriptor.lineageDialect, 'postgres');
  assert.equal(descriptor.capabilities.dbt, true);
});

test('activate registers the connection and its integrations', () => {
  const registered = [];
  const logged = [];
  extension.activate({
    connections: { register: (item) => registered.push(item) },
    ipc: { handle: () => assert.fail('no form pickers') },
    log: { info: (text) => logged.push(text) },
  });
  assert.equal(registered.length, 1);
  const item = registered[0];
  ['validate', 'test', 'query', 'extractSchema', 'sameTarget', 'nameHint', 'agentHint', 'dispose'].forEach((key) =>
    assert.equal(typeof item[key], 'function', key),
  );
  assert.equal(item.integrations['rosetta.dbt'].adapterType, 'questdb');
  assert.equal(item.integrations['rosetta.dbt'].adapterPackage, 'dbt-questdb');
  assert.equal(typeof item.integrations['rosetta.rosetta-cli'].toJdbcUrl, 'function');
  assert.deepEqual(logged, ['QuestDB connections are available']);
});

test('the bundled driver loads and has what the extension uses', () => {
  const pg = require(path.join(__dirname, '..', 'vendor', 'pg.js'));
  assert.equal(typeof pg.Client, 'function');
  assert.equal(typeof pg.Connection, 'function');
  assert.equal(typeof pg.types.getTypeParser, 'function');
  const client = new pg.Client(toConfig(conn({ host: '127.0.0.1', port: 1 })));
  ['connect', 'query', 'end', 'on'].forEach((name) => assert.equal(typeof client[name], 'function', name));
  const connection = new pg.Connection();
  ['connect', 'cancel', 'on'].forEach((name) => assert.equal(typeof connection[name], 'function', name));
});

// ------------------------------------------------------------- dbt

test('writes a dbt-questdb profile for the HTTP port, with the login as env vars', () => {
  assert.deepEqual(dbtSupport.toProfileOutput(conn(), refs), {
    type: 'questdb',
    host: 'db.example.com',
    port: 9000,
    username: '{{ env_var("db-user-ticks") }}',
    password: '{{ env_var("db-password-ticks", "") }}',
    schema: 'public',
    threads: 4,
    tls: true,
    tls_verify: false,
  });
  const full = dbtSupport.toProfileOutput(conn({ sslmode: 'verify-full', dbtPort: '9443' }), refs);
  assert.equal(full.tls, true);
  assert.equal(full.tls_verify, undefined);
  assert.equal(full.port, 9443);
  const local = dbtSupport.toProfileOutput({ host: ' localhost ', sslmode: 'nonsense' }, refs);
  assert.equal(local.host, 'localhost');
  assert.equal(local.port, 9000);
  assert.equal(local.schema, 'public');
  assert.equal('tls' in local, false);
  assert.doesNotMatch(JSON.stringify(dbtSupport.toProfileOutput(conn(), refs)), /secret|analyst/);
});

test('withEmptyDefault only touches a plain env_var reference', () => {
  assert.equal(withEmptyDefault('{{ env_var("db-password-a") }}'), '{{ env_var("db-password-a", "") }}');
  assert.equal(withEmptyDefault("{{env_var('x')}}"), '{{ env_var("x", "") }}');
  assert.equal(withEmptyDefault('plain'), 'plain');
  assert.equal(withEmptyDefault(undefined), undefined);
});

test('reads an imported profiles.yml output, without templated secrets', () => {
  assert.deepEqual(
    dbtSupport.fromProfileOutput({
      host: 'h',
      port: '9100',
      username: '{{ env_var("QDB_USERNAME") }}',
      password: 'x',
      tls: true,
      schema: 'trades_dev',
    }),
    { host: 'h', port: 8812, dbtPort: 9100, database: 'qdb', sslmode: 'verify-full' },
  );
  const plain = dbtSupport.fromProfileOutput({ host: 'h', username: 'dbt' });
  assert.equal(plain.username, 'dbt');
  assert.equal(plain.port, 8812);
  assert.equal(plain.dbtPort, 9000);
  assert.equal(plain.sslmode, 'disable');
  const cluster = dbtSupport.fromProfileOutput({ addr: 'node-a.example.com:9001,node-b.example.com:9000', tls: true, tls_verify: false });
  assert.equal(cluster.host, 'node-a.example.com');
  assert.equal(cluster.dbtPort, 9001);
  assert.equal(cluster.sslmode, 'require');
});

// ---------------------------------------------------------- Rosetta

test('gives the Rosetta CLI a PostgreSQL JDBC URL', () => {
  assert.equal(rosettaSupport.toJdbcUrl(conn()), 'jdbc:postgresql://db.example.com:8812/qdb?sslmode=require');
  assert.equal(rosettaSupport.toJdbcUrl({ host: 'localhost' }), 'jdbc:postgresql://localhost:8812/qdb?sslmode=disable');
  assert.doesNotMatch(rosettaSupport.toJdbcUrl(conn()), /secret|analyst/);
});

// --------------------------------------------------------- settings

test('client settings carry the login and TLS mode, without a search path', () => {
  const config = toConfig(conn());
  assert.equal(config.host, 'db.example.com');
  assert.equal(config.port, 8812);
  assert.equal(config.user, 'analyst');
  assert.equal(config.database, 'qdb');
  assert.equal(config.options, undefined);
  assert.equal(config.application_name, 'Rosetta DBT Studio');
  assert.deepEqual(config.ssl, { rejectUnauthorized: false });
  assert.equal(toConfig(conn({ sslmode: 'disable' })).ssl, false);
  assert.deepEqual(toConfig(conn({ sslmode: 'verify-full' })).ssl, { rejectUnauthorized: true });
  assert.equal(toConfig(conn({ sslmode: 'verify-ca' })).ssl.rejectUnauthorized, true);
  assert.equal(toConfig(conn({ sslmode: 'verify-ca' })).ssl.checkServerIdentity(), undefined);
  assert.equal(toConfig(conn({ password: undefined })).password, '');
  assert.equal(toConfig(conn({ port: '' })).port, 8812);
  assert.equal(toConfig(conn({ database: ' ' })).database, 'qdb');
});

test('validate names the field that is wrong', async () => {
  await validate(conn());
  await validate(conn({ port: '', dbtPort: '' }));
  await assert.rejects(validate(conn({ host: ' ' })), /Host is required/);
  await assert.rejects(validate(conn({ port: 'abc' })), /^Error: Port must be/);
  await assert.rejects(validate(conn({ port: 70000 })), /Port must be/);
  await assert.rejects(validate(conn({ dbtPort: 0 })), /dbt port must be/);
  await assert.rejects(validate(conn({ username: '' })), /User is required/);
  await assert.rejects(validate(conn({ sslmode: 'prefer' })), /Unknown SSL mode/);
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

test('a failed connection test says why, in words a user can act on', async () => {
  setDriver(makeDriver(() => ({ rows: [] })));
  await assert.rejects(
    testConnection(conn({ host: 'unreachable' })),
    /Nothing answers at 10\.0\.0\.1:8812\. Is QuestDB running, with its PostgreSQL port \(8812\) open\?/,
  );
  setDriver(
    makeDriver(() => {
      throw Object.assign(new Error('invalid username/password'), { code: '00000' });
    }),
  );
  await assert.rejects(testConnection(conn()), /^Error: invalid username\/password$/);
  assert.equal(messageOf(Object.assign(new Error('x'), { code: 'ENOTFOUND', hostname: 'nohost' })), 'The host nohost was not found');
  assert.equal(messageOf(Object.assign(new Error('x'), { detail: 'd', hint: 'h' })), 'x\nDETAIL: d\nHINT: h');
  assert.equal(messageOf(null), 'Unknown error');
});

// ------------------------------------------------------------ query

test('a query returns rows by column name, with text for timestamps and big numbers', async () => {
  const driver = makeDriver((sql, _values, _client, options) => {
    assert.equal(options.rowMode, 'array');
    [1082, 1083, 1114, 1184, 1266, 20, 1700].forEach((oid) => assert.equal(options.types.getTypeParser(oid)('v'), 'v'));
    assert.equal(options.types.getTypeParser(23)('7'), 'parsed:7');
    return {
      rowCount: 2,
      fields: [
        { name: 'id', dataTypeID: 20 },
        { name: 'ts', dataTypeID: 1114 },
        { name: 'ts', dataTypeID: 1114 },
        { name: 'raw', dataTypeID: 17 },
      ],
      rows: [
        ['9007199254740993', '2026-01-02 03:04:05.123456', 'b', Buffer.from([1, 255])],
        ['2', null, [1.5, 2], null],
      ],
    };
  });
  setDriver(driver);
  const result = await query(conn(), 'SELECT 1');
  assert.equal(result.success, true);
  assert.equal(result.rowCount, 2);
  assert.deepEqual(result.fields, [
    { name: 'id', type: 20 },
    { name: 'ts', type: 1114 },
    { name: 'ts_2', type: 1114 },
    { name: 'raw', type: 17 },
  ]);
  assert.deepEqual(result.data[0], { id: '9007199254740993', ts: '2026-01-02 03:04:05.123456', ts_2: 'b', raw: '\\x01ff' });
  assert.deepEqual(result.data[1], { id: '2', ts: null, ts_2: '[1.5,2]', raw: null });
});

test('queries reuse one client per connection settings', async () => {
  const driver = makeDriver(() => ({ rows: [], fields: [], rowCount: 0 }));
  setDriver(driver);
  await query(conn(), 'SELECT 1');
  await query(conn({ name: 'renamed', dbtPort: 9001 }), 'SELECT 2');
  assert.equal(driver.created.length, 1);
  await query(conn({ username: 'other' }), 'SELECT 3');
  assert.equal(driver.created.length, 2);
  assert.equal(clients.size, 2);
  await closeAllClients();
  assert.equal(clients.size, 0);
  assert.equal(driver.created[0].ended, true);
});

test('a client the server drops is not reused', async () => {
  const driver = makeDriver(() => ({ rows: [], fields: [], rowCount: 0 }));
  setDriver(driver);
  await query(conn(), 'SELECT 1');
  driver.created[0].listeners.end();
  assert.equal(clients.size, 0);
  await query(conn(), 'SELECT 1');
  assert.equal(driver.created.length, 2);
});

test('several statements show the last result; a statement without rows gives a count', async () => {
  setDriver(
    makeDriver(() => [
      { rows: [], fields: [], rowCount: 1 },
      { rows: [[5]], fields: [{ name: 'n', dataTypeID: 23 }], rowCount: 1 },
    ]),
  );
  const result = await query(conn(), 'INSERT ...; SELECT n');
  assert.deepEqual(result.data, [{ n: 5 }]);

  setDriver(makeDriver(() => ({ rows: [], fields: [], rowCount: 3 })));
  const insert = await query(conn({ username: 'writer' }), 'INSERT INTO t VALUES (1),(2),(3)');
  assert.deepEqual(insert, { success: true, data: [], fields: [], rowCount: 3 });
});

test('Stop sends a cancel request with the backend key of the running client', async () => {
  const driver = makeDriver(() => ({ rows: [[1]], fields: [{ name: 'one', dataTypeID: 23 }] }));
  setDriver(driver);
  let cancel = null;
  const running = query(conn(), 'WAIT', { onCancelable: (fn) => (cancel = fn) });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(typeof cancel, 'function');
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  const [first] = driver.created;
  assert.equal(driver.created.length, 1);
  // The statement goes as it is, with no tag.
  assert.equal(first.statements[0].text, 'WAIT');
  assert.deepEqual(driver.cancels, [{ processID: first.processID, secretKey: first.secretKey, port: 8812, host: 'db.example.com' }]);
  assert.equal(first.ended, false);
  // The first connection stays for the next statement.
  assert.deepEqual((await query(conn(), 'SELECT 1')).data, [{ one: 1 }]);
  assert.equal(first.statements[1].text, 'SELECT 1');
});

test('Stop after the statement finished sends nothing', async () => {
  const driver = makeDriver(() => ({ rows: [[1]], fields: [{ name: 'one', dataTypeID: 23 }] }));
  setDriver(driver);
  let cancel = null;
  const result = await query(conn(), 'SELECT 1', { onCancelable: (fn) => (cancel = fn) });
  assert.equal(result.success, true);
  await cancel();
  assert.deepEqual(driver.cancels, []);
});

test('Stop does not throw when the cancel socket fails', async () => {
  const driver = makeDriver(() => ({ rows: [], fields: [] }), { refuseCancel: true });
  setDriver(driver);
  let cancel = null;
  query(conn(), 'WAIT', { onCancelable: (fn) => (cancel = fn) });
  await new Promise((resolve) => setTimeout(resolve, 10));
  await cancel();
  assert.deepEqual(driver.cancels, []);
});

test('a statement QuestDB cancels on its own also reads as cancelled', async () => {
  setDriver(
    makeDriver(() => {
      throw Object.assign(new Error('cancelled by user [fd=99]'), { code: '00000' });
    }),
  );
  assert.deepEqual(await query(conn(), 'SELECT 1'), { success: false, error: 'Query cancelled' });
  setDriver(
    makeDriver(() => {
      throw Object.assign(new Error('canceling statement'), { code: '57014' });
    }),
  );
  assert.deepEqual(await query(conn({ username: 'b' }), 'SELECT 1'), { success: false, error: 'Query cancelled' });
});

test("a failed query gives QuestDB's message", async () => {
  setDriver(
    makeDriver(() => {
      throw Object.assign(new Error('table does not exist [table=nope]'), { code: '00000', position: '15' });
    }),
  );
  assert.deepEqual(await query(conn(), 'SELECT * FROM nope'), { success: false, error: 'table does not exist [table=nope]' });
});

test("Studio's notebook row cap goes on the query itself", async () => {
  const seen = [];
  setDriver(
    makeDriver((sql) => {
      seen.push(sql);
      return { rows: [], fields: [] };
    }),
  );
  await query(conn(), 'SELECT * FROM (\nSELECT * FROM t ORDER BY ts DESC\n) AS rs_result LIMIT 100');
  assert.equal(seen[0], 'SELECT * FROM t ORDER BY ts DESC\nLIMIT 100');
});

test('studioPaging leaves a query that limits itself, SHOW and other text alone', () => {
  const wrapped = 'SELECT * FROM (\nSELECT * FROM t LIMIT 5\n) AS rs_result LIMIT 100';
  assert.equal(studioPaging(wrapped), wrapped);
  const range = 'SELECT * FROM (\nSELECT * FROM t LIMIT 5, 10\n) AS rs_result LIMIT 100';
  assert.equal(studioPaging(range), range);
  const show = 'SELECT * FROM (\nSHOW TABLES\n) AS rs_result LIMIT 100';
  assert.equal(studioPaging(show), show);
  const bare = 'SELECT * FROM (\ntrades\n) AS rs_result LIMIT 100';
  assert.equal(studioPaging(bare), bare);
  assert.equal(
    studioPaging('SELECT * FROM (\nWITH x AS (SELECT 1 a LIMIT 1) SELECT * FROM x\n) AS rs_result LIMIT 10'),
    'WITH x AS (SELECT 1 a LIMIT 1) SELECT * FROM x\nLIMIT 10',
  );
  assert.equal(
    studioPaging("SELECT * FROM (\nSELECT 'limit' AS w, ts FROM t SAMPLE BY 1h -- note\n) AS rs_result LIMIT 10"),
    "SELECT 'limit' AS w, ts FROM t SAMPLE BY 1h -- note\nLIMIT 10",
  );
  assert.equal(studioPaging('SELECT 1'), 'SELECT 1');
  assert.equal(studioPaging(undefined), undefined);
});

// ----------------------------------------------------------- schema

test("the Data tree gets tables and views with QuestDB's own types and the designated timestamp", async () => {
  const seen = [];
  setDriver(
    makeDriver((sql) => {
      seen.push(sql);
      if (/information_schema\.tables/.test(sql)) {
        return {
          rows: [
            { table_schema: 'public', table_name: 'trades', table_type: 'BASE TABLE' },
            { table_schema: 'public', table_name: 'daily', table_type: 'MATERIALIZED VIEW' },
            { table_schema: 'public', table_name: "o'brien", table_type: 'VIEW' },
          ],
        };
      }
      if (/information_schema\.columns/.test(sql)) {
        return {
          rows: [
            { table_name: "o'brien", column_name: 'x', ordinal_position: 0, data_type: 'bigint' },
            { table_name: "o'brien", column_name: 'y', ordinal_position: 1, data_type: 'unknown' },
          ],
        };
      }
      if (/table_columns\('trades'\)/.test(sql)) {
        return {
          rows: [
            { column: 'id', type: 'LONG', designated: false },
            { column: 'sym', type: 'SYMBOL', designated: false },
            { column: 'amount', type: 'DECIMAL(10,2)', designated: false },
            { column: 'ts', type: 'TIMESTAMP', designated: true },
          ],
        };
      }
      if (/table_columns\('daily'\)/.test(sql)) {
        return { rows: [{ column: 'ts', type: 'TIMESTAMP', designated: 't' }, { column: 'p', type: 'DOUBLE', designated: 'f' }] };
      }
      throw new Error("table does not exist [table=o'brien]");
    }),
  );
  const { tables } = await extractSchema(conn());
  assert.deepEqual(
    tables.map((t) => [t.schema, t.name, t.type, t.columns.map((c) => c.typeName)]),
    [
      ['public', 'trades', 'TABLE', ['LONG', 'SYMBOL', 'DECIMAL(10,2)', 'TIMESTAMP (designated)']],
      ['public', 'daily', 'VIEW', ['TIMESTAMP (designated)', 'DOUBLE']],
      ['public', "o'brien", 'VIEW', ['bigint', 'unknown']],
    ],
  );
  const [id, sym, amount, ts] = tables[0].columns;
  assert.equal(id.ordinalPosition, 1);
  assert.equal(ts.ordinalPosition, 4);
  assert.equal(id.nullable, true);
  assert.equal(ts.nullable, false);
  assert.equal(sym.primaryKey, false);
  assert.equal(amount.precision, 10);
  assert.equal(amount.scale, 2);
  assert.deepEqual(id.foreignKeys, []);
  assert.equal(tables[2].columns[0].name, 'x');
  assert.ok(seen.includes(`SELECT "column", type, designated FROM table_columns('o''brien')`));
});

test('a failed Data tree read says why', async () => {
  setDriver(
    makeDriver(() => {
      throw new Error('permission denied');
    }),
  );
  await assert.rejects(extractSchema(conn()), /permission denied/);
});

// ------------------------------------------------------------ hints

test('sameTarget, nameHint, agentHint, type labels and cells', () => {
  assert.equal(sameTarget(conn(), conn({ host: 'DB.example.com', database: 'other' })), true);
  assert.equal(sameTarget(conn(), conn({ port: 1 })), false);
  assert.equal(sameTarget(conn(), conn({ host: 'other' })), false);
  assert.equal(nameHint(conn()), 'db.example.com');
  assert.equal(nameHint({ name: 'n' }), 'n');
  ['QuestDB', 'SAMPLE BY', 'LATEST ON', 'ASOF JOIN', 'SYMBOL', 'designated timestamp', 'long_sequence', 'timestamp_floor', 'no OFFSET'].forEach(
    (word) => assert.ok(agentHint().includes(word), word),
  );
  assert.equal(typeLabel({ type: 'TIMESTAMP', designated: 't' }), 'TIMESTAMP (designated)');
  assert.equal(typeLabel({ data_type: 'bigint' }), 'bigint');
  assert.deepEqual(decimalOf('DECIMAL(38, 4)'), { precision: 38, scale: 4 });
  assert.deepEqual(decimalOf('LONG'), { precision: 0, scale: 0 });
  assert.equal(toCell(new Date('2026-01-02T03:04:05Z')), '2026-01-02T03:04:05.000Z');
  assert.deepEqual(uniqueNames([{ name: 'a' }, { name: 'a' }, {}]), ['a', 'a_2', 'column3']);
});
