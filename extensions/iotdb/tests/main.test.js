// The main half against a stand-in for IoTDB's REST service: what Studio is
// given, sign-in, the tree model's column-oriented answers and the table
// model's rows, times, big integers, the row cap, Studio's Data tree SQL,
// Stop (KILL QUERY), the Data tree, the picker and errors.
const test = require('node:test');
const assert = require('node:assert/strict');

const extension = require('../main.js');
const {
  descriptor,
  TREE_RULES,
  TABLE_RULES,
  validate,
  test: testConnection,
  query,
  extractSchema,
  listDatabases,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  requestOptions,
  parseJson,
  isoOf,
  treeTable,
  tableTable,
  splitStatements,
  stripComments,
  withRowLimit,
  studioPaging,
  studioRefs,
  splitPath,
  MAX_ROWS,
  clearPrecisions,
  setTransport,
} = extension.internals;

const conn = (extra = {}) => ({
  type: 'iotdb',
  name: 'local',
  host: 'localhost',
  port: 18080,
  ssl: false,
  username: 'root',
  password: 'root',
  model: 'tree',
  database: '',
  ...extra,
});

const json = (value, status = 200) => ({ status, headers: {}, body: typeof value === 'string' ? value : JSON.stringify(value) });
const ok = { code: 200, message: 'SUCCESS_STATUS' };
const VARIABLES = {
  expressions: [],
  column_names: ['Variable', 'Value'],
  data_types: ['TEXT', 'TEXT'],
  timestamps: [],
  values: [['ClusterName', 'TimestampPrecision'], ['defaultCluster', 'ms']],
};
const TABLE_VARIABLES = { column_names: ['Variable', 'Value'], data_types: ['TEXT', 'TEXT'], values: [['TimestampPrecision', 'ms']] };

// `answer(request)` gives a response for { path, payload }. SHOW VARIABLES
// is answered unless `answer` does. Every request is kept. A statement with
// WAIT runs until its request is dropped.
const server = (answer) => {
  const requests = [];
  clearPrecisions();
  setTransport(async (options, body, signal) => {
    const request = { path: options.path, payload: JSON.parse(body), headers: options.headers, options, signal };
    requests.push(request);
    if (request.payload.sql.includes('WAIT')) {
      return new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(Object.assign(new Error('Query cancelled'), { cancelled: true })));
      });
    }
    const given = answer(request);
    if (given) return given;
    if (request.payload.sql === 'SHOW VARIABLES') return json(request.path.includes('table') ? TABLE_VARIABLES : VARIABLES);
    return json({ code: 700, message: `unexpected ${request.payload.sql}` });
  });
  return requests;
};
const sqls = (requests) => requests.map((r) => r.payload.sql).filter((sql) => sql !== 'SHOW VARIABLES');

test.afterEach(() => setTransport(null));

test('activate registers the connection type and the database picker, with no dbt profile', () => {
  const registered = [];
  const handlers = new Map();
  extension.activate({
    connections: { register: (d) => registered.push(d) },
    ipc: { handle: (channel, fn) => handlers.set(channel, fn) },
    log: { info: () => {} },
  });
  assert.equal(registered.length, 1);
  const d = registered[0];
  assert.equal(d.descriptor.type, 'iotdb');
  assert.equal(d.descriptor.capabilities.dbt, false);
  assert.equal(d.integrations, undefined);
  ['validate', 'test', 'query', 'extractSchema', 'sameTarget', 'nameHint', 'agentHint'].forEach((fn) => assert.equal(typeof d[fn], 'function', fn));
  assert.deepEqual([...handlers.keys()], ['iotdb:list-databases']);
});

test('the SQL rules follow the data model: backticks for the tree, double quotes for tables', () => {
  assert.deepEqual(descriptor.sql.rules, TREE_RULES);
  assert.deepEqual(descriptor.sql.rulesFor(conn()), TREE_RULES);
  assert.deepEqual(descriptor.sql.rulesFor(conn({ model: 'table' })), TABLE_RULES);
  assert.equal(TREE_RULES.quote, 'backtick');
  assert.equal(TABLE_RULES.quote, 'double');
});

test('validate wants a host, a port and a tree database that starts with root', async () => {
  await validate(conn());
  await validate(conn({ port: '' }));
  await assert.rejects(validate(conn({ host: ' ' })), /Host is required/);
  await assert.rejects(validate(conn({ port: 70000 })), /Port must be/);
  await assert.rejects(validate(conn({ model: 'graph' })), /Data model must be/);
  await assert.rejects(validate(conn({ database: 'demo' })), /starts with root/);
  await validate(conn({ database: 'root.demo' }));
  await validate(conn({ model: 'table', database: 'demo' }));
});

test('requests carry Basic auth (root when no user is given), and HTTPS settings', () => {
  const plain = requestOptions(conn(), 'POST', '/rest/v2/query');
  assert.equal(plain.protocol, 'http:');
  assert.equal(plain.port, 18080);
  assert.equal(plain.headers.Authorization, `Basic ${Buffer.from('root:root').toString('base64')}`);
  const noUser = requestOptions(conn({ username: '', password: 'pw' }), 'POST', '/');
  assert.equal(noUser.headers.Authorization, `Basic ${Buffer.from('root:pw').toString('base64')}`);
  const secure = requestOptions(conn({ ssl: true, trustServerCertificate: true, host: 'https://iot.example/' }), 'POST', '/');
  assert.equal(secure.protocol, 'https:');
  assert.equal(secure.hostname, 'iot.example');
  assert.equal(secure.rejectUnauthorized, false);
  assert.equal(requestOptions(conn({ ssl: true }), 'POST', '/').rejectUnauthorized, true);
});

test('Test Connection reads SHOW VERSION and checks the database', async () => {
  const requests = server(({ payload }) => {
    if (payload.sql === 'SHOW VERSION') {
      return json({ expressions: [], column_names: ['Version', 'BuildInfo'], data_types: ['TEXT', 'TEXT'], timestamps: [], values: [['2.0.12'], ['x']] });
    }
    if (payload.sql === 'SHOW DATABASES') {
      return json({ expressions: [], column_names: ['Database'], data_types: ['TEXT'], timestamps: [], values: [['root.demo', 'root.__system']] });
    }
    return null;
  });
  assert.equal(await testConnection(conn()), true);
  assert.equal(requests[0].path, '/rest/v2/query');
  assert.equal(await testConnection(conn({ database: 'root.demo' })), true);
  await assert.rejects(testConnection(conn({ database: 'root.other' })), /has no tree model database root\.other/);
});

test('a tree model SELECT: Time from the timestamps, one column per expression, ISO times', async () => {
  const requests = server(({ payload }) =>
    payload.sql.startsWith('SELECT')
      ? json({
          expressions: ['root.demo.room1.temperature', 'root.demo.room1.status'],
          column_names: [],
          data_types: ['FLOAT', 'TEXT'],
          timestamps: [1796112000000, 1796112300000],
          values: [
            [21.5, 21.8],
            ['ok', null],
          ],
        })
      : null,
  );
  const result = await query(conn(), 'SELECT temperature, status FROM root.demo.room1', {});
  assert.equal(result.success, true, result.error);
  assert.deepEqual(result.fields, [
    { name: 'Time', type: 'TIMESTAMP' },
    { name: 'root.demo.room1.temperature', type: 'FLOAT' },
    { name: 'root.demo.room1.status', type: 'TEXT' },
  ]);
  assert.deepEqual(result.data, [
    { Time: '2026-12-01T08:00:00.000Z', 'root.demo.room1.temperature': 21.5, 'root.demo.room1.status': 'ok' },
    { Time: '2026-12-01T08:05:00.000Z', 'root.demo.room1.temperature': 21.8, 'root.demo.room1.status': null },
  ]);
  const sent = requests.find((r) => r.payload.sql.startsWith('SELECT'));
  assert.equal(sent.path, '/rest/v2/query');
  assert.equal(sent.payload.sql, `SELECT temperature, status FROM root.demo.room1\nLIMIT ${MAX_ROWS}`);
  assert.equal(sent.payload.row_limit, MAX_ROWS);
  assert.equal(sent.payload.database, undefined);
});

test('tree answers: SHOW columns, aggregations without Time, an empty SELECT keeps Time, INT64 past 2^53', () => {
  const show = treeTable({
    expressions: [],
    column_names: ['Device', 'IsAligned'],
    data_types: ['TEXT', 'TEXT'],
    timestamps: [],
    values: [['root.demo.a', 'root.demo.b'], ['false', 'true']],
  });
  assert.deepEqual(show.data, [
    { Device: 'root.demo.a', IsAligned: 'false' },
    { Device: 'root.demo.b', IsAligned: 'true' },
  ]);
  const count = treeTable({ expressions: ['count(root.d.s)'], data_types: ['INT64'], timestamps: [], values: [[3]] });
  assert.deepEqual(count.fields.map((f) => f.name), ['count(root.d.s)']);
  assert.deepEqual(count.data, [{ 'count(root.d.s)': 3 }]);
  const empty = treeTable({ expressions: ['root.d.s'], data_types: ['INT64'], timestamps: [], values: [[]] });
  assert.deepEqual(empty.fields.map((f) => f.name), ['Time', 'root.d.s']);
  assert.deepEqual(empty.data, []);
  const big = treeTable(parseJson('{"expressions":["root.d.i"],"data_types":["INT64"],"timestamps":[1],"values":[[9007199254740993]]}'));
  assert.equal(big.data[0]['root.d.i'], '9007199254740993');
  const v1 = treeTable({ expressions: [], columnNames: ['Database'], timestamps: [], values: [['root.x']] });
  assert.deepEqual(v1.data, [{ Database: 'root.x' }]);
});

test('times follow the server precision: ms, us and ns as ISO text', () => {
  assert.equal(isoOf(1796112000123), '2026-12-01T08:00:00.123Z');
  assert.equal(isoOf('1796112000123456', 'us'), '2026-12-01T08:00:00.123456Z');
  assert.equal(isoOf('1796112000123456789', 'ns'), '2026-12-01T08:00:00.123456789Z');
  assert.equal(isoOf(-1), '1969-12-31T23:59:59.999Z');
  assert.equal(isoOf(null), null);
  assert.equal(isoOf('not a time'), 'not a time');
});

test('a server in nanoseconds: the precision is read once from SHOW VARIABLES', async () => {
  const requests = server(({ payload }) => {
    if (payload.sql === 'SHOW VARIABLES') {
      return json({ ...VARIABLES, values: [['TimestampPrecision'], ['ns']] });
    }
    if (payload.sql.startsWith('SELECT')) {
      return json(parseJson('{"expressions":["root.d.s"],"data_types":["INT32"],"timestamps":[1796112000000000001],"values":[[7]]}'));
    }
    return null;
  });
  const first = await query(conn(), 'SELECT s FROM root.d', {});
  assert.equal(first.data[0].Time, '2026-12-01T08:00:00.000000001Z');
  await query(conn(), 'SELECT s FROM root.d', {});
  assert.equal(requests.filter((r) => r.payload.sql === 'SHOW VARIABLES').length, 1);
});

test('the table model: /rest/table/v1 with the database, row-oriented values, TIMESTAMP columns as ISO', async () => {
  const requests = server(({ path, payload }) =>
    payload.sql.startsWith('select')
      ? json({
          column_names: ['time', 'room', 'temperature', 'ok'],
          data_types: ['TIMESTAMP', 'STRING', 'FLOAT', 'BOOLEAN'],
          values: [[1796112000000, 'room1', 21.5, true]],
        })
      : null,
  );
  const result = await query(conn({ model: 'table', database: 'demo' }), 'select time, room, temperature, ok from sensor_readings', {});
  assert.equal(result.success, true, result.error);
  assert.deepEqual(result.data, [{ time: '2026-12-01T08:00:00.000Z', room: 'room1', temperature: 21.5, ok: true }]);
  const sent = requests.find((r) => r.payload.sql.startsWith('select'));
  assert.equal(sent.path, '/rest/table/v1/query');
  assert.equal(sent.payload.database, 'demo');
  assert.equal(tableTable({ column_names: ['a', 'a'], data_types: ['INT32', 'INT32'], values: [[1, 2]] }).fields[1].name, 'a_2');
});

test('USE changes the database of the next statements of a run (table model)', async () => {
  const requests = server(({ payload }) =>
    payload.sql === 'SHOW TABLES' ? json({ column_names: ['TableName'], data_types: ['TEXT'], values: [['t1']] }) : null,
  );
  const result = await query(conn({ model: 'table', database: 'demo' }), 'USE other; SHOW TABLES', {});
  assert.equal(result.success, true, result.error);
  assert.deepEqual(result.data, [{ TableName: 't1' }]);
  assert.equal(requests.find((r) => r.payload.sql === 'SHOW TABLES').payload.database, 'other');
});

test('statements that answer no rows go to /nonQuery and show OK; several run one after another', async () => {
  const requests = server(({ path }) => (path.endsWith('/nonQuery') ? json(ok) : null));
  const result = await query(conn(), "CREATE DATABASE root.x;\nINSERT INTO root.x.d(time, s) VALUES (1, 'a;b')", {});
  assert.equal(result.success, true, result.error);
  assert.deepEqual(result.data, [{ result: 'OK' }]);
  assert.deepEqual(
    requests.map((r) => [r.path, r.payload.sql]),
    [
      ['/rest/v2/nonQuery', 'CREATE DATABASE root.x'],
      ['/rest/v2/nonQuery', "INSERT INTO root.x.d(time, s) VALUES (1, 'a;b')"],
    ],
  );
  assert.equal(requests[0].payload.row_limit, undefined);
});

test('comments are taken out (IoTDB takes none), splitting keeps strings and backticks', () => {
  assert.equal(stripComments('-- note\nSELECT * FROM root.d /* x */ WHERE s = \'--a\''), "\nSELECT * FROM root.d   WHERE s = '--a'");
  assert.deepEqual(splitStatements("SELECT `a;b` FROM root.d; -- end\n;SHOW DATABASES;"), ['SELECT `a;b` FROM root.d', 'SHOW DATABASES']);
  assert.deepEqual(splitStatements('  -- only a comment\n'), []);
});

test('the row cap goes on a SELECT: before SLIMIT or ALIGN BY in the tree model, at the end otherwise', () => {
  assert.equal(withRowLimit('SELECT * FROM root.d', 'tree', 5), 'SELECT * FROM root.d\nLIMIT 5');
  assert.equal(withRowLimit('SELECT * FROM root.** ALIGN BY DEVICE', 'tree', 5), 'SELECT * FROM root.** LIMIT 5 ALIGN BY DEVICE');
  assert.equal(withRowLimit('SELECT * FROM root.** SLIMIT 2', 'tree', 5), 'SELECT * FROM root.** LIMIT 5 SLIMIT 2');
  assert.equal(withRowLimit('SELECT * FROM root.d LIMIT 2', 'tree', 5), 'SELECT * FROM root.d LIMIT 2');
  assert.equal(withRowLimit('SHOW TIMESERIES root.**', 'tree', 5), 'SHOW TIMESERIES root.**');
  assert.equal(withRowLimit('WITH x AS (SELECT 1) SELECT * FROM x', 'table', 5), 'WITH x AS (SELECT 1) SELECT * FROM x\nLIMIT 5');
  assert.equal(withRowLimit('SELECT count(*) FROM (SELECT * FROM t LIMIT 3)', 'table', 5), 'SELECT count(*) FROM (SELECT * FROM t LIMIT 3)\nLIMIT 5');
});

test("a notebook cell is unwrapped, capped on the query itself and cut to Studio's limit", async () => {
  assert.deepEqual(studioPaging('SELECT * FROM (\nSELECT * FROM root.d;\n) AS rs_result LIMIT 2'), { sql: 'SELECT * FROM root.d', cap: 2 });
  assert.deepEqual(studioPaging('SHOW DATABASES'), { sql: 'SHOW DATABASES', cap: null });
  const requests = server(({ payload }) =>
    payload.sql.startsWith('SHOW DEVICES')
      ? json({ expressions: [], column_names: ['Device'], data_types: ['TEXT'], timestamps: [], values: [['a', 'b', 'c']] })
      : payload.sql.startsWith('SELECT')
        ? json({ expressions: ['root.d.s'], data_types: ['INT32'], timestamps: [1, 2], values: [[1, 2]] })
        : null,
  );
  const select = await query(conn(), 'SELECT * FROM (\nSELECT s FROM root.d ORDER BY time DESC\n) AS rs_result LIMIT 2', {});
  assert.equal(select.success, true, select.error);
  assert.equal(sqls(requests)[0], 'SELECT s FROM root.d ORDER BY time DESC\nLIMIT 2');
  const show = await query(conn(), 'SELECT * FROM (\nSHOW DEVICES root.**\n) AS rs_result LIMIT 2', {});
  assert.deepEqual(show.data, [{ Device: 'a' }, { Device: 'b' }]);
});

test("the Data tree menu's SQL (`root.demo`.room1) is put back together as a path", async () => {
  assert.equal(studioRefs('SELECT * FROM `root.demo`.room1\nLIMIT 100'), 'SELECT * FROM root.demo.room1\nLIMIT 100');
  assert.equal(studioRefs('SELECT * FROM `root.demo`.`floor1.room1`'), 'SELECT * FROM root.demo.floor1.room1');
  assert.equal(studioRefs('SELECT * FROM `root.``my-db```.d'), 'SELECT * FROM root.`my-db`.d');
  assert.equal(studioRefs('SELECT DISTINCT status FROM "root.demo"."room1"'), 'SELECT DISTINCT status FROM root.demo.room1');
  assert.equal(studioRefs("SELECT * FROM root.demo.room1 WHERE s = '`root.x`.y'"), "SELECT * FROM root.demo.room1 WHERE s = '`root.x`.y'");
  assert.equal(studioRefs('SELECT `a.b`.c FROM root.d'), 'SELECT `a.b`.c FROM root.d');
  const requests = server(({ payload }) =>
    payload.sql.startsWith('SELECT') ? json({ expressions: ['root.demo.room1.s'], data_types: ['INT32'], timestamps: [1], values: [[1]] }) : null,
  );
  await query(conn(), 'SELECT * FROM `root.demo`.room1\nLIMIT 100', {});
  assert.equal(sqls(requests)[0], 'SELECT * FROM root.demo.room1\nLIMIT 100');
});

test('Stop finds the running query in SHOW QUERIES, kills it, and drops the request', async () => {
  const requests = server(({ payload }) => {
    if (payload.sql === 'SHOW QUERIES') {
      return json({
        expressions: [],
        column_names: ['QueryId', 'DataNodeId', 'ElapsedTime', 'Statement'],
        data_types: ['STRING', 'INT32', 'FLOAT', 'STRING'],
        timestamps: [],
        values: [['q_1', 'q_2', 'q_3'], [1, 1, 1], [2, 1, 0], [`SELECT WAIT FROM root.d\nLIMIT ${MAX_ROWS}`, 'SELECT other FROM root.d', 'SHOW QUERIES']],
      });
    }
    if (payload.sql.startsWith('KILL QUERY')) return json(ok);
    return null;
  });
  let cancel = null;
  const running = query(conn(), 'SELECT WAIT FROM root.d', { onCancelable: (fn) => (cancel = fn) });
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  assert.deepEqual(
    requests.filter((r) => r.payload.sql.startsWith('KILL')).map((r) => [r.path, r.payload.sql]),
    [['/rest/v2/nonQuery', "KILL QUERY 'q_1'"]],
  );
});

test('Stop in the table model reads query_id and statement from SHOW QUERIES', async () => {
  const requests = server(({ payload }) => {
    if (payload.sql === 'SHOW QUERIES') {
      return json({
        column_names: ['query_id', 'statement'],
        data_types: ['STRING', 'STRING'],
        values: [['t_9', `select WAIT from t\nLIMIT ${MAX_ROWS}`]],
      });
    }
    if (payload.sql.startsWith('KILL QUERY')) return json(ok);
    return null;
  });
  let cancel = null;
  const running = query(conn({ model: 'table', database: 'demo' }), 'select WAIT from t', { onCancelable: (fn) => (cancel = fn) });
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  const kill = requests.find((r) => r.payload.sql.startsWith('KILL'));
  assert.equal(kill.path, '/rest/table/v1/nonQuery');
  assert.equal(kill.payload.sql, "KILL QUERY 't_9'");
});

test('errors: IoTDB codes in words, a wrong password, too many rows, a table model on IoTDB 1.x, a closed port', async () => {
  server(({ payload }) => (payload.sql.startsWith('selec ') ? json({ code: 700, message: "line 1:0 mismatched input 'selec'" }) : null));
  const bad = await query(conn(), 'selec 1', {});
  assert.deepEqual(bad, { success: false, error: "line 1:0 mismatched input 'selec'" });

  server(() => json({ code: 801, message: 'WRONG_LOGIN_PASSWORD' }, 401));
  await assert.rejects(testConnection(conn({ password: 'x' })), /user name or password was not accepted/);

  server(({ payload }) => (payload.sql.startsWith('SHOW') && payload.sql !== 'SHOW VARIABLES' ? json({ code: 708, message: 'Dataset row size exceeded the given max row size (50000)' }) : null));
  const many = await query(conn(), 'SHOW TIMESERIES root.**', {});
  assert.match(many.error, /add a LIMIT/);

  server(() => json('<html>Not Found</html>', 404));
  const old = await query(conn({ model: 'table' }), 'SHOW DATABASES', {});
  assert.match(old.error, /needs IoTDB 2\.0 or later/);

  assert.match(messageOf(Object.assign(new Error('x'), { code: 'ECONNREFUSED', address: 'h', port: 18080 })), /enable_rest_service=true/);
  assert.match(messageOf(new Error('self-signed certificate')), /Trust the server certificate/);
});

test('the Data tree (tree model): databases as schemas, devices as tables with Time and their measurements', async () => {
  server(({ payload }) => {
    if (payload.sql === 'SHOW DATABASES') {
      return json({ expressions: [], column_names: ['Database'], data_types: ['TEXT'], timestamps: [], values: [['root.demo', 'root.__system']] });
    }
    if (payload.sql === 'SHOW TIMESERIES root.demo.**') {
      return json({
        expressions: [],
        column_names: ['Timeseries', 'Alias', 'Database', 'DataType', 'Encoding', 'Compression', 'ViewType'],
        data_types: Array(7).fill('TEXT'),
        timestamps: [],
        values: [
          ['root.demo.room1.temperature', 'root.demo.room1.status', 'root.demo.`floor.2`.co2', 'root.demo.level'],
          ['temp', null, null, null],
          ['root.demo', 'root.demo', 'root.demo', 'root.demo'],
          ['FLOAT', 'TEXT', 'INT64', 'INT32'],
          ['GORILLA', 'PLAIN', 'TS_2DIFF', 'RLE'],
          ['LZ4', 'LZ4', 'LZ4', 'LZ4'],
          ['BASE', 'BASE', 'VIEW', 'BASE'],
        ],
      });
    }
    return null;
  });
  const { tables } = await extractSchema(conn());
  assert.deepEqual(
    tables.map((t) => [t.schema, t.name, t.type, t.columns.map((c) => `${c.name}:${c.typeName}`).join(',')]),
    [
      ['root.demo', '`floor.2`', 'TABLE', 'Time:TIMESTAMP,co2:INT64'],
      ['root.demo', 'room1', 'TABLE', 'Time:TIMESTAMP,status:TEXT,temperature:FLOAT'],
      ['root.demo', 'root.demo', 'TABLE', 'Time:TIMESTAMP,level:INT32'],
    ],
  );
  const temperature = tables[1].columns[2];
  assert.deepEqual(temperature.columnProperties, [
    { key: 'role', value: 'field' },
    { key: 'encoding', value: 'GORILLA' },
    { key: 'compression', value: 'LZ4' },
    { key: 'alias', value: 'temp' },
  ]);
  assert.equal(tables[1].columns[0].nullable, false);
  assert.ok(tables[0].columns[1].columnProperties.some((p) => p.key === 'view' && p.value === 'true'));
});

test('the Data tree (tree model) with a database set reads only that database', async () => {
  const requests = server(({ payload }) =>
    payload.sql.startsWith('SHOW TIMESERIES')
      ? json({ expressions: [], column_names: ['Timeseries', 'DataType'], data_types: ['TEXT', 'TEXT'], timestamps: [], values: [['root.a.d.s'], ['INT32']] })
      : null,
  );
  const { tables } = await extractSchema(conn({ database: 'root.a' }));
  assert.deepEqual(sqls(requests), ['SHOW TIMESERIES root.a.**']);
  assert.equal(tables[0].name, 'd');
});

test('the Data tree (table model): tables and views from information_schema, columns with their category', async () => {
  const requests = server(({ payload }) => {
    if (payload.sql.includes('information_schema.columns')) {
      return json({
        column_names: ['database', 'table_name', 'column_name', 'datatype', 'category'],
        data_types: Array(5).fill('STRING'),
        values: [
          ['demo', 'readings', 'time', 'TIMESTAMP', 'TIME'],
          ['demo', 'readings', 'room', 'STRING', 'TAG'],
          ['demo', 'readings', 'model', 'STRING', 'ATTRIBUTE'],
          ['demo', 'readings', 'temperature', 'FLOAT', 'FIELD'],
          ['demo', 'hot', 'room', 'STRING', 'TAG'],
        ],
      });
    }
    if (payload.sql.includes('information_schema.tables')) {
      return json({
        column_names: ['database', 'table_name', 'table_type'],
        data_types: Array(3).fill('STRING'),
        values: [
          ['demo', 'readings', 'BASE TABLE'],
          ['demo', 'hot', 'VIEW'],
        ],
      });
    }
    return null;
  });
  const { tables } = await extractSchema(conn({ model: 'table' }));
  assert.deepEqual(
    tables.map((t) => [t.schema, t.name, t.type, t.columns.map((c) => `${c.name}:${c.typeName}:${c.columnProperties[0].value}`).join(',')]),
    [
      ['demo', 'readings', 'TABLE', 'time:TIMESTAMP:time,room:STRING:tag,model:STRING:attribute,temperature:FLOAT:field'],
      ['demo', 'hot', 'VIEW', 'room:STRING:tag'],
    ],
  );
  assert.ok(requests.every((r) => r.path.startsWith('/rest/table/v1/') && r.payload.database === ''));
});

test('the database picker lists the databases of the chosen model, without IoTDB\'s own', async () => {
  server(({ path, payload }) => {
    if (payload.sql !== 'SHOW DATABASES') return null;
    return path.includes('table')
      ? json({ column_names: ['Database', 'TTL(ms)'], data_types: ['TEXT', 'TEXT'], values: [['information_schema', 'INF'], ['demo', 'INF']] })
      : json({ expressions: [], column_names: ['Database'], data_types: ['TEXT'], timestamps: [], values: [['root.z', 'root.a']] });
  });
  assert.deepEqual(await listDatabases(conn()), ['root.a', 'root.z']);
  assert.deepEqual(await listDatabases(conn({ model: 'table' })), ['demo']);
  await assert.rejects(listDatabases(conn({ host: '' })), /Host is required/);
});

test('paths split on dots outside backticks', () => {
  assert.deepEqual(splitPath('root.demo.room1.temperature'), ['root', 'demo', 'room1', 'temperature']);
  assert.deepEqual(splitPath('root.`a.b`.c'), ['root', '`a.b`', 'c']);
  assert.deepEqual(splitPath('root.`x``y`.z'), ['root', '`x``y`', 'z']);
});

test('sameTarget, nameHint and the agent hint', () => {
  assert.equal(sameTarget(conn(), conn({ host: 'LOCALHOST' })), true);
  assert.equal(sameTarget(conn(), conn({ port: 18081 })), false);
  assert.equal(sameTarget(conn(), conn({ model: 'table' })), false);
  assert.equal(nameHint(conn({ database: 'root.demo' })), 'demo');
  assert.equal(nameHint(conn({ host: 'iot.example.com' })), 'iot');
  assert.match(agentHint({ connection: conn() }), /ALIGN BY DEVICE/);
  assert.match(agentHint({ connection: conn({ model: 'table' }) }), /TAG columns/);
  assert.match(agentHint(), /Tree model/);
});
