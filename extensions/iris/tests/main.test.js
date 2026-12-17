// The main half against a stand-in for an IRIS connection: what Studio is
// given, the dbt profile, the JDBC URL, typed results, the notebook row cap,
// several statements, streams, Stop, the Data tree, the pickers and errors.
const test = require('node:test');
const assert = require('node:assert/strict');

const extension = require('../main.js');
const { SQL_TYPE: T, SQL_TYPE_NAMES } = require('../xdbc.js');
const {
  descriptor,
  dbtSupport,
  rosettaSupport,
  validate,
  test: testConnection,
  query,
  extractSchema,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  irisMessage,
  uniqueNames,
  splitStatements,
  studioPaging,
  withEmptyDefault,
  horologDate,
  horologTime,
  posixTimestamp,
  withScale,
  isSystemSchema,
  setConnector,
  setStopGrace,
} = extension.internals;

const conn = (extra = {}) => ({
  type: 'iris',
  name: 'local',
  host: 'localhost',
  port: 21972,
  namespace: 'USER',
  username: '_SYSTEM',
  password: 'SYS',
  schema: 'demo',
  ssl: false,
  ...extra,
});
const refs = { env: (field) => `{{ env_var("db-${field}-local") }}` };

const col = (name, type, precision = 10, scale = 0) => ({ name, type, typeName: SQL_TYPE_NAMES[type], precision, scale });

// `answer(sql, options, handle)` gives { columns, rows } or { rowCount }, or
// throws. Every connection opened and every statement are kept.
const iris = (answer, extra = {}) => {
  const log = { opened: [], statements: [], closed: 0, destroyed: 0, streams: [] };
  let job = 100;
  setConnector(async (c) => {
    if (extra.connectError) throw extra.connectError;
    job += 1;
    const handle = {
      jobNumber: job,
      conn: c,
      execute: async (sql, options = {}) => {
        log.statements.push({ sql, options, job: handle.jobNumber });
        return answer(sql, options, handle);
      },
      readStream: async (value, length) => {
        log.streams.push({ value, length });
        return Buffer.from(`text of ${value}`, 'utf8');
      },
      close: async () => {
        log.closed += 1;
      },
      destroy: () => {
        log.destroyed += 1;
        if (handle.onDestroy) handle.onDestroy();
      },
    };
    log.opened.push(handle);
    return handle;
  });
  return log;
};

test('activate registers the connection type, the dbt and Rosetta blocks and two pickers', () => {
  const registered = [];
  const channels = [];
  extension.activate({
    connections: { register: (d) => registered.push(d) },
    ipc: { handle: (channel) => channels.push(channel) },
    log: { info() {} },
  });
  assert.equal(registered.length, 1);
  assert.equal(registered[0].descriptor.type, 'iris');
  assert.equal(registered[0].descriptor.capabilities.dbt, true);
  assert.deepEqual(registered[0].descriptor.sql.rules, { quote: 'double', folding: 'none', limit: 'top' });
  assert.ok(registered[0].integrations['rosetta.dbt']);
  assert.ok(registered[0].integrations['rosetta.rosetta-cli']);
  assert.deepEqual(channels.sort(), ['iris:list-namespaces', 'iris:list-schemas']);
  assert.equal(descriptor.displayName, 'InterSystems IRIS');
});

test('dbt profile: dbt-iris fields with the login as env_var references', () => {
  assert.equal(dbtSupport.adapterType, 'iris');
  assert.equal(dbtSupport.adapterPackage, 'dbt-iris');
  assert.deepEqual(dbtSupport.toProfileOutput(conn(), refs), {
    type: 'iris',
    hostname: 'localhost',
    port: 21972,
    namespace: 'USER',
    username: '{{ env_var("db-user-local") }}',
    password: '{{ env_var("db-password-local", "") }}',
    schema: 'demo',
    threads: 4,
  });
  const defaults = dbtSupport.toProfileOutput(conn({ port: '', namespace: '', schema: '' }), refs);
  assert.equal(defaults.port, 1972);
  assert.equal(defaults.namespace, 'USER');
  assert.equal(defaults.schema, 'SQLUser');
  assert.deepEqual(
    dbtSupport.fromProfileOutput({ type: 'iris', host: 'db', port: 1972, database: 'APP', user: 'dev', schema: 'mart' }),
    { host: 'db', port: 1972, namespace: 'APP', schema: 'mart', ssl: false, trustServerCertificate: false, username: 'dev' },
  );
  const templated = dbtSupport.fromProfileOutput({ hostname: 'db', namespace: 'X', username: "{{ env_var('u') }}" });
  assert.equal(templated.username, undefined);
  assert.equal(templated.namespace, 'X');
  assert.equal(withEmptyDefault("{{ env_var('db-password-x') }}"), '{{ env_var("db-password-x", "") }}');
});

test('Rosetta gets the InterSystems JDBC URL', () => {
  assert.equal(rosettaSupport.toJdbcUrl(conn()), 'jdbc:IRIS://localhost:21972/USER');
  assert.equal(rosettaSupport.toJdbcUrl(conn({ port: '', namespace: '' })), 'jdbc:IRIS://localhost:1972/USER');
});

test('validate asks for host, a valid port, user and namespace', async () => {
  await assert.rejects(validate(conn({ host: ' ' })), /Host is required/);
  await assert.rejects(validate(conn({ port: 70000 })), /Port must be/);
  await assert.rejects(validate(conn({ username: '' })), /User is required/);
  await assert.rejects(validate(conn({ namespace: '' })), /Namespace is required/);
  await validate(conn());
});

test('Test Connection runs SELECT 1 and closes its connection', async () => {
  const log = iris(() => ({ columns: [col('ok', T.INTEGER)], rows: [[1]] }));
  assert.equal(await testConnection(conn()), true);
  assert.equal(log.statements[0].sql, 'SELECT 1 AS ok');
  assert.equal(log.closed, 1);
  iris(() => ({}), { connectError: Object.assign(new Error('Access Denied'), { sqlcode: 417 }) });
  await assert.rejects(testConnection(conn()), /Access Denied: IRIS did not accept/);
  iris(() => ({}), { connectError: Object.assign(new Error('Password change required'), { sqlcode: 417 }) });
  await assert.rejects(testConnection(conn()), /wants a new password/);
});

test('errors in words a user can act on', () => {
  assert.match(messageOf({ code: 'ECONNREFUSED', address: 'h', port: 1972 }), /Nothing answers at h:1972.*superserver port/);
  assert.match(messageOf({ code: 'ENOXDBC', address: 'h', port: 52773 }), /not the web port/);
  assert.match(messageOf({ code: 'ETIMEDOUT', address: 'h', port: 1 }), /within 30 seconds/);
  assert.match(messageOf(new Error('self-signed certificate')), /Trust the server certificate/);
  assert.equal(
    irisMessage("[SQLCODE: <-30>:<Table or view not found>]\r\n[Location: <Prepare>]\r\n[%msg: < Table 'SQLUSER.NOPE' not found>]"),
    "SQLCODE -30: Table or view not found. Table 'SQLUSER.NOPE' not found",
  );
  assert.equal(
    irisMessage('[SQLCODE: <-1>:<Invalid SQL statement>]\r\n[%msg: < IDENTIFIER expected ^SELECT 1 FROM /*#OPTIONS {"xDBC":1} */>]'),
    'SQLCODE -1: Invalid SQL statement. IDENTIFIER expected ^SELECT 1 FROM',
  );
  assert.equal(irisMessage('[SQLCODE: <-456>:<SQL query execution interrupted by user>]'), 'SQLCODE -456: SQL query execution interrupted by user');
});

test('values: dates, times, timestamps, bits, numbers and text as the grid shows them', async () => {
  iris(() => ({
    columns: [
      col('id', T.BIGINT, 19),
      col('name', T.VARCHAR, 40),
      col('amount', T.NUMERIC, 10, 2),
      col('d', T.DATE_HOROLOG),
      col('t', T.TIME_HOROLOG),
      col('ts', T.TIMESTAMP_POSIX, 23, 3),
      col('dt', T.TIMESTAMP, 23, 3),
      col('f', T.DOUBLE),
      col('b', T.BIT, 1),
      col('n', T.NUMERIC, 10, 0),
      col('x', T.VARCHAR),
    ],
    rows: [
      [1, 'ada', { decimal: '12.5' }, 67604, { decimal: '36672.5' }, '1154688853278846976', '2026-01-02 03:04:05', 1.5, 1, 7, ''],
      ['9007199254740993', null, 2475, 0, 0, '1154694105373969976', null, { decimal: '0.25' }, 0, '12345678901234567890', null],
    ],
  }));
  const result = await query(conn(), 'SELECT * FROM demo.t');
  assert.equal(result.success, true);
  assert.equal(result.rowCount, 2);
  assert.deepEqual(result.fields.map((f) => f.type), [
    'BIGINT', 'VARCHAR(40)', 'NUMERIC(10,2)', 'DATE', 'TIME', 'TIMESTAMP', 'TIMESTAMP', 'DOUBLE', 'BIT', 'NUMERIC(10,0)', 'VARCHAR(10)',
  ]);
  assert.deepEqual(result.data[0], {
    id: 1, name: 'ada', amount: '12.50', d: '2026-02-03', t: '10:11:12.5', ts: '2026-01-02 10:11:12', dt: '2026-01-02 03:04:05', f: 1.5, b: true, n: 7, x: '',
  });
  assert.deepEqual(result.data[1], {
    id: '9007199254740993', name: null, amount: '2475.00', d: '1840-12-31', t: '00:00:00', ts: '2026-03-04 05:06:07.123', dt: null, f: 0.25, b: false, n: '12345678901234567890', x: null,
  });
});

test('conversions: $HOROLOG, %PosixTime and scales', () => {
  assert.equal(horologDate(0), '1840-12-31');
  assert.equal(horologDate(67905), '2026-12-01');
  assert.equal(horologDate(-1), '1840-12-30');
  assert.equal(horologTime(3661), '01:01:01');
  assert.equal(horologTime('86399.999'), '23:59:59.999');
  assert.equal(posixTimestamp('1152921504606846976'), '1970-01-01 00:00:00');
  assert.equal(posixTimestamp('1154688853278846976'), '2026-01-02 10:11:12');
  assert.equal(withScale('12.5', 2), '12.50');
  assert.equal(withScale('12', 1), '12.0');
  assert.equal(withScale('12.345', 2), '12.345');
  assert.equal(withScale('abc', 2), 'abc');
});

test('repeated column names stay apart', async () => {
  assert.deepEqual(uniqueNames([{ name: 'a' }, { name: 'a' }, { name: '' }]), ['a', 'a_2', 'column3']);
  iris(() => ({ columns: [col('ok', T.INTEGER), col('ok', T.INTEGER)], rows: [[1, 2]] }));
  const result = await query(conn(), 'SELECT 1 AS ok, 2 AS ok');
  assert.deepEqual(result.data, [{ ok: 1, ok_2: 2 }]);
});

test('an update answers its row count; several statements run in order on one connection', async () => {
  const log = iris((sql) => (/\bSELECT\b/.test(sql) ? { columns: [col('a', T.INTEGER)], rows: [[1]] } : { rowCount: 2 }));
  assert.deepEqual(await query(conn(), 'UPDATE demo.t SET a = 1'), { success: true, data: [], fields: [], rowCount: 2 });
  const before = log.opened.length;
  const result = await query(conn(), "CREATE TABLE demo.x (a INT); INSERT INTO demo.x VALUES (1); -- a note\nSELECT a FROM demo.x WHERE b = 'x;y'");
  assert.deepEqual(log.statements.slice(-3).map((s) => s.sql), ['CREATE TABLE demo.x (a INT)', 'INSERT INTO demo.x VALUES (1)', "-- a note\nSELECT a FROM demo.x WHERE b = 'x;y'"]);
  assert.equal(log.opened.length, before + 1);
  assert.deepEqual(result.data, [{ a: 1 }]);
  assert.deepEqual(splitStatements('SELECT \'a;b\'; SELECT "c;d" /* ; */;; '), ["SELECT 'a;b'", 'SELECT "c;d" /* ; */']);
  assert.deepEqual(await query(conn(), '  -- only a comment '), { success: true, data: [], fields: [], rowCount: 0 });
});

test("notebook cells: Studio's row cap becomes the server's row limit, the query keeps its ORDER BY", async () => {
  const log = iris(() => ({ columns: [col('a', T.INTEGER)], rows: [[3], [2]] }));
  const result = await query(conn(), 'SELECT * FROM (\nSELECT a FROM demo.t ORDER BY a DESC\n) AS rs_result LIMIT 500');
  assert.equal(result.success, true);
  assert.equal(log.statements[0].sql, 'SELECT a FROM demo.t ORDER BY a DESC');
  assert.equal(log.statements[0].options.maxRows, 500);
  assert.deepEqual(studioPaging('SELECT * FROM (\nUPDATE t SET a = 1\n) AS rs_result LIMIT 5'), { sql: 'SELECT * FROM (\nUPDATE t SET a = 1\n) AS rs_result LIMIT 5', maxRows: 0 });
  assert.deepEqual(studioPaging('SELECT 1'), { sql: 'SELECT 1', maxRows: 0 });
  assert.deepEqual(studioPaging('SELECT * FROM (\nWITH x AS (SELECT 1 AS a) SELECT a FROM x;\n) AS rs_result LIMIT 10'), { sql: 'WITH x AS (SELECT 1 AS a) SELECT a FROM x', maxRows: 10 });
});

test('stream columns are read from the server', async () => {
  const log = iris(() => ({ columns: [col('body', T.LONGVARCHAR), col('bin', T.LONGVARBINARY)], rows: [['h1', null]] }));
  const result = await query(conn(), 'SELECT body, bin FROM demo.s');
  assert.deepEqual(result.data, [{ body: 'text of h1', bin: null }]);
  assert.deepEqual(log.streams, [{ value: 'h1', length: 65536 }]);
});

test('a failing statement answers its IRIS error', async () => {
  iris(() => {
    throw Object.assign(new Error("[SQLCODE: <-30>:<Table or view not found>]\r\n[%msg: < Table 'SQLUSER.NOPE' not found>]"), { sqlcode: -30 });
  });
  assert.deepEqual(await query(conn(), 'SELECT * FROM nope'), {
    success: false,
    error: "SQLCODE -30: Table or view not found. Table 'SQLUSER.NOPE' not found",
  });
});

test('Stop cancels the statement from a second connection ($SYSTEM.SQL.CancelQuery)', async () => {
  let fail = null;
  const log = iris((sql, _options, handle) => {
    if (/CancelQuery/.test(sql)) {
      fail(Object.assign(new Error('[SQLCODE: <-456>:<SQL query execution interrupted by user>]'), { sqlcode: -456 }));
      return { columns: [col('cancelled', T.INTEGER)], rows: [[1]] };
    }
    return new Promise((_resolve, reject) => {
      fail = reject;
      handle.onDestroy = () => reject(new Error('closed'));
    });
  });
  let cancel = null;
  const running = query(conn(), 'SELECT COUNT(*) FROM big', { onCancelable: (fn) => (cancel = fn) });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(typeof cancel, 'function');
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  const cancelStatement = log.statements.find((s) => /CancelQuery/.test(s.sql));
  assert.equal(cancelStatement.sql, `SELECT %SYSTEM.CancelQuery(${log.opened[0].jobNumber}) AS cancelled`);
  assert.notEqual(cancelStatement.job, log.opened[0].jobNumber);
  assert.equal(log.destroyed, 0);
});

test('Stop drops the connection when IRIS does not end the statement in time', async () => {
  setStopGrace(20);
  try {
    const log = iris((sql, _options, handle) => {
      if (/CancelQuery/.test(sql)) return { columns: [col('cancelled', T.INTEGER)], rows: [[0]] };
      return new Promise((_resolve, reject) => {
        handle.onDestroy = () => reject(Object.assign(new Error('The IRIS server closed the connection'), { code: 'ECONNRESET' }));
      });
    });
    let cancel = null;
    const running = query(conn(), 'SELECT COUNT(*) FROM big', { onCancelable: (fn) => (cancel = fn) });
    await new Promise((resolve) => setImmediate(resolve));
    await cancel();
    assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
    assert.equal(log.destroyed, 1);
  } finally {
    setStopGrace(3000);
  }
});

const catalog = (sql) => {
  if (/INFORMATION_SCHEMA\.TABLES/.test(sql)) {
    return {
      columns: [col('TABLE_SCHEMA', T.VARCHAR), col('TABLE_NAME', T.VARCHAR), col('TABLE_TYPE', T.VARCHAR)],
      rows: [
        ['demo', 'flights', 'BASE TABLE'],
        ['demo', 'carriers', 'BASE TABLE'],
        ['demo', 'late_flights', 'VIEW'],
        ['Ens_Config', 'Item', 'BASE TABLE'],
      ],
    };
  }
  if (/INFORMATION_SCHEMA\.COLUMNS/.test(sql)) {
    const names = ['TABLE_SCHEMA', 'TABLE_NAME', 'COLUMN_NAME', 'ORDINAL_POSITION', 'DATA_TYPE', 'IS_NULLABLE', 'NUMERIC_PRECISION', 'NUMERIC_SCALE', 'CHARACTER_MAXIMUM_LENGTH', 'AUTO_INCREMENT', 'IS_IDENTITY'];
    return {
      columns: names.map((n) => col(n, T.VARCHAR)),
      rows: [
        ['demo', 'carriers', 'code', 1, 'varchar', 'NO', null, null, 10, 'NO', 'NO'],
        ['demo', 'flights', 'flight_id', 1, 'integer', 'NO', 10, 0, null, 'NO', 'NO'],
        ['demo', 'flights', 'carrier', 2, 'varchar', 'NO', null, null, 10, 'NO', 'NO'],
        ['demo', 'flights', 'distance_mi', 3, 'numeric', 'YES', 8, 1, null, 'NO', 'NO'],
        ['demo', 'late_flights', 'flight_id', 1, 'integer', 'YES', 10, 0, null, 'NO', 'NO'],
        ['Ens_Config', 'Item', 'ID', 1, 'bigint', 'NO', 19, 0, null, 'YES', 'YES'],
      ],
    };
  }
  if (/KEY_COLUMN_USAGE/.test(sql)) {
    const names = ['TABLE_SCHEMA', 'TABLE_NAME', 'COLUMN_NAME', 'ORDINAL_POSITION', 'CONSTRAINT_NAME', 'CONSTRAINT_TYPE', 'REFERENCED_TABLE_SCHEMA', 'REFERENCED_TABLE_NAME', 'REFERENCED_COLUMN_NAME'];
    return {
      columns: names.map((n) => col(n, T.VARCHAR)),
      rows: [
        ['demo', 'carriers', 'code', 1, 'CARRIERS_PKEY1', 'PRIMARY KEY', null, null, null],
        ['demo', 'flights', 'flight_id', 1, 'FLIGHTS_PKEY1', 'PRIMARY KEY', null, null, null],
        ['demo', 'flights', 'carrier', 1, 'flights_carrier_fk', 'FOREIGN KEY', 'demo', 'carriers', 'code'],
      ],
    };
  }
  if (/SCHEMATA/.test(sql)) {
    return { columns: [col('SCHEMA_NAME', T.VARCHAR)], rows: [['%Library'], ['demo'], ['Ens'], ['EnsLib_HTTP'], ['INFORMATION_SCHEMA'], ['dbt_demo'], ['Ensemble_data']] };
  }
  if (/Namespace_List/.test(sql)) return { columns: [col('Nsp', T.VARCHAR)], rows: [['%SYS'], ['USER'], ['APP']] };
  throw new Error(`unexpected: ${sql}`);
};

test('Data tree: user tables and views with primary and foreign keys; system schemas hidden', async () => {
  const log = iris(catalog);
  const { tables } = await extractSchema(conn());
  assert.deepEqual(tables.map((t) => `${t.schema}.${t.name}:${t.type}`), ['demo.carriers:TABLE', 'demo.flights:TABLE', 'demo.late_flights:VIEW']);
  assert.match(log.statements[0].sql, /NOT \(TABLE_SCHEMA %STARTSWITH '%'\)/);
  const flights = tables.find((t) => t.name === 'flights');
  assert.deepEqual(flights.columns.map((c) => [c.name, c.primaryKey, c.nullable, c.precision, c.scale]), [
    ['flight_id', true, false, 10, 0],
    ['carrier', false, false, 0, 0],
    ['distance_mi', false, true, 8, 1],
  ]);
  assert.deepEqual(flights.columns[1].foreignKeys, [{ name: 'flights_carrier_fk', referencedSchema: 'demo', referencedTable: 'carriers', referencedColumn: 'code' }]);
  assert.equal(log.closed, 1);

  iris(catalog);
  const all = await extractSchema(conn({ showSystemSchemas: true }));
  const item = all.tables.find((t) => t.schema === 'Ens_Config');
  assert.ok(item);
  assert.equal(item.columns[0].autoincrement, true);
});

test('system schemas', () => {
  ['%Library', '%SYS', 'Ens', 'Ens_Config', 'EnsLib_HTTP', 'EnsPortal', 'INFORMATION_SCHEMA'].forEach((s) => assert.equal(isSystemSchema(s), true, s));
  ['SQLUser', 'demo', 'Ensemble_data', 'dbt_demo'].forEach((s) => assert.equal(isSystemSchema(s), false, s));
});

test('the form pickers: schemas (system ones left out) and namespaces', async () => {
  iris(catalog);
  const handlers = new Map();
  extension.activate({ connections: { register() {} }, ipc: { handle: (c, h) => handlers.set(c, h) }, log: { info() {} } });
  assert.deepEqual(await handlers.get('iris:list-schemas')({}, conn()), { ok: true, items: ['dbt_demo', 'demo', 'Ensemble_data', 'SQLUser'] });
  assert.deepEqual(await handlers.get('iris:list-namespaces')({}, conn()), { ok: true, items: ['APP', 'USER'] });
  const failed = await handlers.get('iris:list-schemas')({}, conn({ host: '' }));
  assert.equal(failed.ok, false);
  assert.match(failed.error, /Host is required/);
});

test('sameTarget, nameHint and the agent hint', () => {
  assert.equal(sameTarget(conn(), conn({ host: 'LOCALHOST', namespace: 'user' })), true);
  assert.equal(sameTarget(conn(), conn({ namespace: 'APP' })), false);
  assert.equal(nameHint(conn()), 'USER');
  assert.match(agentHint(), /InterSystems IRIS/);
  assert.match(agentHint(), /TOP n/);
});
