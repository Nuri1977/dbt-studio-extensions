// The main half against a stand-in for InfluxDB's HTTP API: what Studio is
// given, the URL and the sign-in headers, SQL and InfluxQL through the v3
// API (JSON lines, DESCRIBE for the columns), InfluxQL through the v1 API,
// big integers, the notebook row cap, the Data tree, the picker, Stop and
// errors.
const test = require('node:test');
const assert = require('node:assert/strict');

const extension = require('../main.js');
const {
  descriptor,
  validate,
  validateServer,
  test: testConnection,
  query,
  extractSchema,
  listDatabases,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  endpointOf,
  requestOptions,
  parseJson,
  toCell,
  mergeKeys,
  objectTable,
  seriesTable,
  splitStatements,
  studioPaging,
  languageFor,
  checkInfluxql,
  roleOf,
  MAX_ROWS,
  setTransport,
} = extension.internals;

const conn = (extra = {}) => ({
  type: 'influxdb',
  name: 'local',
  url: 'http://localhost:8181',
  token: 'apiv3_secret',
  database: 'metrics',
  apiVersion: 'v3',
  language: 'sql',
  ...extra,
});

const reply = (body, status = 200) => ({ status, headers: {}, body: typeof body === 'string' ? body : JSON.stringify(body) });
const lines = (rows) => reply(rows.map((row) => (typeof row === 'string' ? row : JSON.stringify(row))).join('\n') + (rows.length ? '\n' : ''));

// `answer(request)` gives a response for { method, path, body, payload,
// form, headers }. Every request is kept. A statement holding WAIT runs
// until the request is dropped.
const server = (answer) => {
  const requests = [];
  setTransport(async (options, body, signal, lineLimit) => {
    const request = { method: options.method, path: options.path, headers: options.headers, body, options, signal, lineLimit };
    if (body && String(options.headers['Content-Type']).includes('json')) request.payload = JSON.parse(body);
    if (body && String(options.headers['Content-Type']).includes('urlencoded')) request.form = Object.fromEntries(new URLSearchParams(body));
    requests.push(request);
    const q = (request.payload && request.payload.q) || (request.form && request.form.q) || '';
    if (q.includes('WAIT') && !q.startsWith('DESCRIBE')) {
      return new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(Object.assign(new Error('Query cancelled'), { cancelled: true })));
      });
    }
    return answer(request);
  });
  return requests;
};

test.afterEach(() => setTransport(null));

test('activate registers the connection type and the database picker, with no dbt profile or JDBC URL', () => {
  const registered = [];
  const handlers = new Map();
  extension.activate({
    connections: { register: (d) => registered.push(d) },
    ipc: { handle: (channel, fn) => handlers.set(channel, fn) },
    log: { info: () => {} },
  });
  assert.equal(registered.length, 1);
  assert.equal(registered[0].descriptor.type, 'influxdb');
  assert.equal(registered[0].integrations, undefined);
  assert.ok(handlers.has('influxdb:list-databases'));
  assert.equal(typeof registered[0].query, 'function');
  assert.equal(typeof registered[0].extractSchema, 'function');
});

test('the descriptor names InfluxDB, no dbt, and DataFusion SQL rules', () => {
  assert.equal(descriptor.displayName, 'InfluxDB');
  assert.deepEqual(descriptor.capabilities, { dbt: false });
  assert.deepEqual(descriptor.sql.rules, { quote: 'double', folding: 'lower', limit: 'limit' });
  assert.ok(descriptor.aliases.includes('influx'));
});

test('the URL gives the scheme, host, port and a base path', () => {
  assert.deepEqual(endpointOf({ url: 'localhost' }), { protocol: 'http:', hostname: 'localhost', port: 8181, basePath: '' });
  assert.deepEqual(endpointOf({ url: 'http://db:8086/' }), { protocol: 'http:', hostname: 'db', port: 8086, basePath: '' });
  assert.deepEqual(endpointOf({ url: 'https://us-east-1-1.aws.cloud2.influxdata.com' }), {
    protocol: 'https:',
    hostname: 'us-east-1-1.aws.cloud2.influxdata.com',
    port: 443,
    basePath: '',
  });
  assert.deepEqual(endpointOf({ url: 'http://[::1]:8181/influx/' }), { protocol: 'http:', hostname: '::1', port: 8181, basePath: '/influx' });
  assert.throws(() => endpointOf({ url: '' }), /URL is required/);
  assert.throws(() => endpointOf({ url: 'ftp://x' }), /http:\/\/ or https:\/\//);
});

test('requests sign in with Bearer (v3), Token or Basic (v1), or not at all', () => {
  const v3 = requestOptions(conn(), 'POST', '/api/v3/query_sql');
  assert.equal(v3.headers.Authorization, 'Bearer apiv3_secret');
  assert.equal(v3.protocol, 'http:');
  assert.equal(v3.port, 8181);
  assert.equal(requestOptions(conn({ apiVersion: 'v1' }), 'POST', '/query').headers.Authorization, 'Token apiv3_secret');
  assert.equal(
    requestOptions(conn({ apiVersion: 'v1', username: 'admin', token: 'pw' }), 'POST', '/query').headers.Authorization,
    `Basic ${Buffer.from('admin:pw').toString('base64')}`,
  );
  // A user name means nothing to the v3 API.
  assert.equal(requestOptions(conn({ username: 'admin' }), 'GET', '/').headers.Authorization, 'Bearer apiv3_secret');
  assert.equal(requestOptions(conn({ token: '' }), 'GET', '/').headers.Authorization, undefined);
  const tls = requestOptions(conn({ url: 'https://influx.local/base', trustServerCertificate: true }), 'GET', '/api/v3/x');
  assert.equal(tls.protocol, 'https:');
  assert.equal(tls.path, '/base/api/v3/x');
  assert.equal(tls.rejectUnauthorized, false);
  assert.equal(tls.servername, 'influx.local');
  assert.equal(requestOptions(conn({ url: 'https://influx.local' }), 'GET', '/').rejectUnauthorized, true);
});

test('validate asks for a URL and, to save, a database', async () => {
  await validate(conn());
  await validate(conn({ token: '' }));
  await validateServer(conn({ database: '' }));
  await assert.rejects(validate(conn({ url: ' ' })), /URL is required/);
  await assert.rejects(validate(conn({ database: '' })), /Database is required/);
  await assert.rejects(validate(conn({ apiVersion: 'v9' })), /API must be one of/);
});

test('big whole numbers keep every digit', () => {
  assert.deepEqual(parseJson('{"a":9007199254740993,"b":-9007199254740995,"c":12,"d":1.5e300,"e":"9007199254740993 in text"}'), {
    a: '9007199254740993',
    b: '-9007199254740995',
    c: 12,
    d: 1.5e300,
    e: '9007199254740993 in text',
  });
  assert.equal(toCell('18446744073709551615', 'UInt64'), '18446744073709551615');
  assert.equal(toCell('12', 'Int64'), 12);
  // A float written without a point is still a number.
  assert.equal(toCell('10000000000000000', 'Float64'), 1e16);
  assert.equal(toCell([1, 2], 'List(Int64)'), '[1,2]');
  assert.equal(toCell('2026-01-01T00:00:00', 'Timestamp(ns)'), '2026-01-01T00:00:00');
  assert.equal(toCell(undefined, 'Utf8'), null);
});

test('columns of rows that leave nulls out come in the order every row agrees with', () => {
  assert.deepEqual(mergeKeys([{ a: 1, c: 2 }, { b: 1, c: 3 }, { a: 1, b: 2, d: 4 }]), ['a', 'b', 'c', 'd']);
  assert.deepEqual(mergeKeys([{ t: 1, x: 1 }, { t: 1, y: 2 }, { t: 2, x: 1, y: 3 }]), ['t', 'x', 'y']);
  assert.deepEqual(mergeKeys([]), []);
  const table = objectTable([{ time: '2026-01-01T00:00:00', n: 1 }, { time: '2026-01-01T00:01:00', v: 1.5, ok: true }]);
  assert.deepEqual(table.fields, [
    { name: 'time', type: 'time' },
    { name: 'n', type: 'integer' },
    { name: 'v', type: 'float' },
    { name: 'ok', type: 'boolean' },
  ]);
  assert.deepEqual(table.data[0], { time: '2026-01-01T00:00:00', n: 1, v: null, ok: null });
});

test('Test Connection runs SELECT 1 in the database through the v3 SQL API', async () => {
  const requests = server(() => lines([{ ok: 1 }]));
  assert.equal(await testConnection(conn()), true);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].method, 'POST');
  assert.equal(requests[0].path, '/api/v3/query_sql');
  assert.deepEqual(requests[0].payload, { q: 'SELECT 1 AS ok', format: 'jsonl', db: 'metrics' });
  assert.equal(requests[0].headers['Content-Length'], Buffer.byteLength(requests[0].body));
});

test('Test Connection on the v1 API runs SHOW MEASUREMENTS LIMIT 1', async () => {
  const requests = server(() => reply({ results: [{ statement_id: 0 }] }));
  assert.equal(await testConnection(conn({ apiVersion: 'v1' })), true);
  assert.equal(requests[0].path, '/query');
  assert.deepEqual(requests[0].form, { db: 'metrics', q: 'SHOW MEASUREMENTS LIMIT 1' });
});

test('Test Connection explains a refused token and an unknown database', async () => {
  server(() => reply('{"error": "the request was not authenticated"}', 401));
  await assert.rejects(testConnection(conn()), /The token was not accepted \(the request was not authenticated\)/);
  server(() => reply('{"error":"query error: database not found: metrics"}', 404));
  await assert.rejects(testConnection(conn()), /database not found: metrics/);
});

test('a SQL query takes its columns from DESCRIBE and its rows from JSON lines', async () => {
  const requests = server((request) => {
    if (request.payload.q.startsWith('DESCRIBE ')) {
      return lines([
        { column_name: 'host', data_type: 'Dictionary(Int32, Utf8)', is_nullable: 'YES' },
        { column_name: 'label', data_type: 'Utf8', is_nullable: 'YES' },
        { column_name: 'count', data_type: 'Int64', is_nullable: 'YES' },
        { column_name: 'time', data_type: 'Timestamp(ns)', is_nullable: 'NO' },
      ]);
    }
    return lines([
      '{"host":"a","label":"hi","count":9007199254740993,"time":"2026-01-01T00:00:00"}',
      '{"host":"b","count":5,"time":"2026-01-01T00:01:00"}',
    ]);
  });
  const result = await query(conn(), 'SELECT host, label, count, time FROM cpu ORDER BY time', {});
  assert.equal(result.success, true, result.error);
  assert.deepEqual(result.fields, [
    { name: 'host', type: 'Dictionary(Int32, Utf8)' },
    { name: 'label', type: 'Utf8' },
    { name: 'count', type: 'Int64' },
    { name: 'time', type: 'Timestamp(ns)' },
  ]);
  assert.deepEqual(result.data, [
    { host: 'a', label: 'hi', count: '9007199254740993', time: '2026-01-01T00:00:00' },
    { host: 'b', label: null, count: 5, time: '2026-01-01T00:01:00' },
  ]);
  assert.equal(requests.length, 2);
  assert.equal(requests[0].payload.q, 'DESCRIBE SELECT host, label, count, time FROM cpu ORDER BY time');
  assert.deepEqual(requests[1].payload, { q: 'SELECT host, label, count, time FROM cpu ORDER BY time', format: 'jsonl', db: 'metrics' });
  assert.equal(requests[1].lineLimit, MAX_ROWS);
});

test('an empty answer still has its columns; a statement that is no query has none to describe', async () => {
  let requests = server((request) =>
    request.payload.q.startsWith('DESCRIBE ') ? lines([{ column_name: 'host', data_type: 'Utf8' }]) : reply(''),
  );
  let result = await query(conn(), "SELECT host FROM cpu WHERE host = 'none'", {});
  assert.deepEqual(result, { success: true, data: [], fields: [{ name: 'host', type: 'Utf8' }], rowCount: 0 });
  requests = server(() => lines([{ table_name: 'cpu', table_type: 'BASE TABLE' }]));
  result = await query(conn(), 'SHOW TABLES', {});
  assert.equal(requests.length, 1);
  assert.deepEqual(result.fields, [
    { name: 'table_name', type: 'string' },
    { name: 'table_type', type: 'string' },
  ]);
  // When DESCRIBE fails, the query still runs and its keys are the columns.
  server((request) => (request.payload.q.startsWith('DESCRIBE ') ? reply('Error during planning: odd', 400) : lines([{ n: 1 }])));
  result = await query(conn(), 'SELECT 1 AS n', {});
  assert.deepEqual(result.data, [{ n: 1 }]);
});

test('a bad query answers with what InfluxDB said', async () => {
  server(() => reply("Error during planning: table 'public.iox.nope' not found", 400));
  const result = await query(conn(), 'SELECT * FROM nope', {});
  assert.deepEqual(result, { success: false, error: "Error during planning: table 'public.iox.nope' not found" });
});

test('several statements run one after another; the last one is shown', async () => {
  const requests = server((request) => (request.payload.q.startsWith('DESCRIBE') ? reply('', 400) : lines([{ n: request.payload.q.length }])));
  const result = await query(conn(), "SELECT 1 AS n; -- one;\nSELECT 'a;b' AS \"x;y\";", {});
  const run = requests.filter((r) => !r.payload.q.startsWith('DESCRIBE'));
  assert.equal(run.length, 2);
  assert.equal(run[1].payload.q, "-- one;\nSELECT 'a;b' AS \"x;y\"");
  assert.equal(result.rowCount, 1);
  assert.deepEqual(splitStatements('SELECT 1;;  ; /* c */'), ['SELECT 1']);
  assert.deepEqual(splitStatements('SELECT * FROM cpu WHERE host =~ /a;b/; SHOW DATABASES', true), [
    'SELECT * FROM cpu WHERE host =~ /a;b/',
    'SHOW DATABASES',
  ]);
});

test('InfluxQL runs through /api/v3/query_influxql, as set on the connection or by a first line', async () => {
  const requests = server(() =>
    lines([
      '{"iox::measurement":"cpu","time":"1970-01-01T00:00:00","host":"a","mean":1.5}',
      '{"iox::measurement":"cpu","time":"1970-01-01T00:00:00","host":"b","mean":2}',
    ]),
  );
  let result = await query(conn({ language: 'influxql' }), 'SELECT mean(usage) FROM cpu GROUP BY host', {});
  assert.equal(result.success, true, result.error);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].path, '/api/v3/query_influxql');
  assert.deepEqual(requests[0].payload, { q: 'SELECT mean(usage) FROM cpu GROUP BY host', format: 'jsonl', db: 'metrics' });
  assert.deepEqual(result.fields, [
    { name: 'iox::measurement', type: 'string' },
    { name: 'time', type: 'time' },
    { name: 'host', type: 'string' },
    { name: 'mean', type: 'float' },
  ]);
  result = await query(conn(), '-- influxql\nSHOW MEASUREMENTS', {});
  assert.equal(requests[1].path, '/api/v3/query_influxql');
  assert.equal(requests[1].payload.q, 'SHOW MEASUREMENTS');
  assert.equal(languageFor(conn({ language: 'influxql' }), '-- sql\nSELECT 1'), 'sql');
  assert.equal(languageFor(conn({ apiVersion: 'v1', language: 'sql' }), 'SELECT 1'), 'influxql');
});

test('InfluxQL that writes or changes the server is not run', async () => {
  const requests = server(() => lines([]));
  for (const statement of ['DROP MEASUREMENT cpu', 'DELETE FROM cpu', 'SELECT * INTO copy FROM cpu', 'CREATE DATABASE x', 'KILL QUERY 1']) {
    const result = await query(conn({ language: 'influxql' }), statement, {});
    assert.equal(result.success, false, statement);
    assert.match(result.error, /is not run from Studio/);
  }
  assert.equal(requests.length, 0);
  checkInfluxql('SELECT "into" FROM cpu');
  checkInfluxql("SHOW TAG VALUES FROM cpu WITH KEY = 'host'");
  checkInfluxql('EXPLAIN SELECT * FROM cpu');
});

test('the v1 API sends InfluxQL to /query and turns series into rows', async () => {
  const requests = server(() =>
    reply(
      '{"results":[{"statement_id":0,"series":[' +
        '{"name":"cpu","tags":{"host":"a"},"columns":["time","n","v"],"values":[["2026-01-01T00:00:00Z",9007199254740993,1.5]]},' +
        '{"name":"cpu","tags":{"host":"b"},"columns":["time","n","v"],"values":[["2026-01-01T00:00:00Z",2,null]]}]}]}',
    ),
  );
  const result = await query(conn({ apiVersion: 'v1', token: 't' }), 'SELECT last(n) AS n, v FROM cpu GROUP BY host', {});
  assert.equal(result.success, true, result.error);
  assert.equal(requests[0].path, '/query');
  assert.equal(requests[0].headers.Authorization, 'Token t');
  assert.deepEqual(requests[0].form, { db: 'metrics', q: 'SELECT last(n) AS n, v FROM cpu GROUP BY host' });
  assert.deepEqual(result.fields, [
    { name: 'measurement', type: 'string' },
    { name: 'host', type: 'string' },
    { name: 'time', type: 'time' },
    { name: 'n', type: 'integer' },
    { name: 'v', type: 'float' },
  ]);
  assert.deepEqual(result.data, [
    { measurement: 'cpu', host: 'a', time: '2026-01-01T00:00:00Z', n: '9007199254740993', v: 1.5 },
    { measurement: 'cpu', host: 'b', time: '2026-01-01T00:00:00Z', n: 2, v: null },
  ]);
  // A SHOW answered by one series has no measurement column.
  assert.deepEqual(seriesTable([{ name: 'databases', columns: ['name'], values: [['a'], ['b']] }], 'SHOW DATABASES'), {
    fields: [{ name: 'name', type: 'string' }],
    data: [{ name: 'a' }, { name: 'b' }],
  });
});

test('the v1 API reports statement errors, and SQL is refused there', async () => {
  server(() => reply({ results: [{ statement_id: 0, error: 'measurement not found' }] }));
  assert.deepEqual(await query(conn({ apiVersion: 'v1' }), 'SELECT * FROM nope', {}), { success: false, error: 'measurement not found' });
  server(() => reply('{"error":"error parsing query: found SELEC"}', 400));
  assert.deepEqual(await query(conn({ apiVersion: 'v1' }), 'SELECT x', {}), { success: false, error: 'error parsing query: found SELEC' });
  const requests = server(() => reply({ results: [] }));
  const result = await query(conn({ apiVersion: 'v1' }), '-- sql\nSELECT 1', {});
  assert.equal(result.success, false);
  assert.match(result.error, /SQL runs only through the v3 API/);
  assert.equal(requests.length, 0);
});

test("Studio's notebook row cap: SQL gets LIMIT on the query itself, InfluxQL is unwrapped", () => {
  const wrap = (sql, n = 500) => `SELECT * FROM (\n${sql}\n) AS rs_result LIMIT ${n}`;
  assert.deepEqual(studioPaging(wrap('SELECT * FROM cpu ORDER BY time DESC -- newest')), {
    sql: 'SELECT * FROM cpu ORDER BY time DESC -- newest\nLIMIT 500',
    cap: 500,
  });
  assert.deepEqual(studioPaging(wrap('SELECT * FROM cpu LIMIT 5;')), { sql: wrap('SELECT * FROM cpu LIMIT 5;'), cap: 500 });
  assert.deepEqual(studioPaging(wrap('SELECT (SELECT 1 LIMIT 1) AS x FROM cpu')), { sql: 'SELECT (SELECT 1 LIMIT 1) AS x FROM cpu\nLIMIT 500', cap: 500 });
  assert.deepEqual(studioPaging(wrap('SHOW TABLES', 10)), { sql: 'SHOW TABLES', cap: 10 });
  assert.deepEqual(studioPaging(wrap('SELECT * FROM cpu GROUP BY host', 7), 'influxql'), { sql: 'SELECT * FROM cpu GROUP BY host\nLIMIT 7', cap: 7 });
  assert.deepEqual(studioPaging(wrap('SELECT * FROM cpu SLIMIT 2', 7), 'influxql'), { sql: 'SELECT * FROM cpu SLIMIT 2', cap: 7 });
  assert.deepEqual(studioPaging(wrap('SHOW MEASUREMENTS', 7), 'influxql'), { sql: 'SHOW MEASUREMENTS', cap: 7 });
  assert.deepEqual(studioPaging('SELECT 1'), { sql: 'SELECT 1', cap: null });
});

test('a notebook cell runs with its LIMIT and the rows are cut to the cap', async () => {
  const requests = server((request) =>
    request.payload.q.startsWith('DESCRIBE') ? reply('', 400) : lines([{ n: 1 }, { n: 2 }, { n: 3 }]),
  );
  const result = await query(conn({ language: 'influxql' }), 'SELECT * FROM (\nSHOW MEASUREMENTS\n) AS rs_result LIMIT 2', {});
  assert.equal(requests[0].payload.q, 'SHOW MEASUREMENTS');
  assert.equal(requests[0].lineLimit, 2);
  assert.deepEqual(result.data, [{ n: 1 }, { n: 2 }]);
  await query(conn(), 'SELECT * FROM (\n-- influxql\nSELECT * FROM cpu\n) AS rs_result LIMIT 3', {});
  assert.equal(requests[1].path, '/api/v3/query_influxql');
  assert.equal(requests[1].payload.q, 'SELECT * FROM cpu\nLIMIT 3');
});

test('Stop drops the running request and answers Query cancelled', async () => {
  const requests = server(() => lines([]));
  let cancel = null;
  const running = query(conn(), 'SELECT WAIT FROM cpu', { onCancelable: (fn) => (cancel = fn) });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(typeof cancel, 'function');
  const last = requests[requests.length - 1];
  assert.equal(last.signal.aborted, false);
  await cancel();
  assert.equal(last.signal.aborted, true);
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  // The same on the v1 API.
  cancel = null;
  const v1 = query(conn({ apiVersion: 'v1' }), 'SELECT WAIT FROM cpu', { onCancelable: (fn) => (cancel = fn) });
  await new Promise((resolve) => setTimeout(resolve, 20));
  await cancel();
  assert.deepEqual(await v1, { success: false, error: 'Query cancelled' });
});

test('the Data tree shows each database as a schema, with tags, fields and time marked', async () => {
  const requests = server((request) => {
    if (request.path === '/api/v3/configure/database?format=json') {
      return reply('[{"iox::database":"_internal"},{"iox::database":"metrics"},{"iox::database":"other"}]');
    }
    if (request.payload.db === 'other') return reply('{"error":"forbidden"}', 403);
    return lines([
      { table_name: 'cpu', column_name: 'host', ordinal_position: 0, data_type: 'Dictionary(Int32, Utf8)', is_nullable: 'YES' },
      { table_name: 'cpu', column_name: 'time', ordinal_position: 1, data_type: 'Timestamp(ns)', is_nullable: 'NO' },
      { table_name: 'cpu', column_name: 'usage', ordinal_position: 2, data_type: 'Float64', is_nullable: 'YES' },
    ]);
  });
  const { tables } = await extractSchema(conn());
  assert.equal(tables.length, 1);
  assert.equal(tables[0].name, 'cpu');
  assert.equal(tables[0].schema, 'metrics');
  assert.equal(tables[0].type, 'TABLE');
  assert.deepEqual(
    tables[0].columns.map((c) => [c.name, c.typeName, c.columnProperties[0].value, c.nullable, c.ordinalPosition]),
    [
      ['host', 'Dictionary(Int32, Utf8)', 'tag', true, 1],
      ['time', 'Timestamp(ns)', 'time', false, 2],
      ['usage', 'Float64', 'field', true, 3],
    ],
  );
  const schemaRequests = requests.filter((r) => r.payload);
  assert.deepEqual(schemaRequests.map((r) => r.payload.db), ['metrics', 'other']);
  assert.match(schemaRequests[0].payload.q, /information_schema\.columns[\s\S]*table_schema = 'iox'/);
  assert.equal(roleOf('time', 'Timestamp(ns, "UTC")'), 'time');
  assert.equal(roleOf('when', 'Timestamp(ns)'), 'field');
});

test("the Data tree falls back to the connection's database when the token cannot list them", async () => {
  server((request) => {
    if (request.method === 'GET') return reply('{"error":"forbidden"}', 403);
    if (request.path === '/api/v3/query_influxql') return reply('{"error":"forbidden"}', 403);
    return lines([{ table_name: 'mem', column_name: 'free', ordinal_position: 0, data_type: 'Int64', is_nullable: 'YES' }]);
  });
  const { tables } = await extractSchema(conn());
  assert.deepEqual(tables.map((t) => `${t.schema}.${t.name}`), ['metrics.mem']);
  server(() => reply('Error during planning: boom', 500));
  await assert.rejects(extractSchema(conn()), /boom/);
});

test('the Data tree of the v1 API comes from SHOW TAG KEYS and SHOW FIELD KEYS', async () => {
  const requests = server((request) => {
    if (request.form.q === 'SHOW DATABASES') {
      return reply({ results: [{ statement_id: 0, series: [{ name: 'databases', columns: ['name'], values: [['_internal'], ['metrics']] }] }] });
    }
    return reply({
      results: [
        { statement_id: 0, series: [{ name: 'cpu', columns: ['tagKey'], values: [['region'], ['host']] }] },
        { statement_id: 1, series: [{ name: 'cpu', columns: ['fieldKey', 'fieldType'], values: [['usage', 'float'], ['n', 'integer']] }] },
      ],
    });
  });
  const { tables } = await extractSchema(conn({ apiVersion: 'v1' }));
  assert.deepEqual(requests.map((r) => r.form), [{ q: 'SHOW DATABASES' }, { db: 'metrics', q: 'SHOW TAG KEYS; SHOW FIELD KEYS' }]);
  assert.deepEqual(
    tables[0].columns.map((c) => [c.name, c.typeName, c.columnProperties[0].value]),
    [
      ['time', 'time', 'time'],
      ['host', 'tag', 'tag'],
      ['region', 'tag', 'tag'],
      ['usage', 'float', 'field'],
      ['n', 'integer', 'field'],
    ],
  );
});

test('the database picker lists databases without the system ones', async () => {
  let requests = server(() => reply('[{"iox::database":"zeta"},{"iox::database":"_internal"},{"iox::database":"alpha"}]'));
  assert.deepEqual(await listDatabases(conn({ database: '' })), ['alpha', 'zeta']);
  assert.equal(requests[0].method, 'GET');
  // A token that may not use the configure API: InfluxQL's SHOW DATABASES.
  requests = server((request) =>
    request.method === 'GET' ? reply('{"error":"forbidden"}', 403) : lines([{ 'iox::database': 'metrics', deleted: false }]),
  );
  assert.deepEqual(await listDatabases(conn()), ['metrics']);
  assert.equal(requests[1].path, '/api/v3/query_influxql');
  assert.deepEqual(requests[1].payload, { q: 'SHOW DATABASES', format: 'jsonl' });

  const handlers = new Map();
  extension.activate({ connections: { register: () => {} }, ipc: { handle: (c, fn) => handlers.set(c, fn) }, log: { info: () => {} } });
  server(() => reply('{"error": "the request was not authenticated"}', 401));
  const answer = await handlers.get('influxdb:list-databases')({}, conn());
  assert.equal(answer.ok, false);
  assert.match(answer.error, /token was not accepted/);
  assert.deepEqual(await handlers.get('influxdb:list-databases')({}, { url: '' }), { ok: false, error: 'URL is required' });
});

test('errors read as something to act on', () => {
  assert.match(messageOf({ code: 'ECONNREFUSED', address: '127.0.0.1', port: 8181 }), /Nothing answers at 127\.0\.0\.1:8181/);
  assert.match(messageOf({ code: 'ENOTFOUND', hostname: 'nohost' }), /nohost was not found/);
  assert.match(messageOf(new Error('self-signed certificate')), /Skip TLS certificate verification/);
  assert.match(messageOf(Object.assign(new Error('404 page not found'), { status: 404 })), /v1 API/);
  assert.equal(messageOf(null), 'Unknown error');
});

test('sameTarget, nameHint and the agent hint', () => {
  assert.equal(sameTarget(conn(), conn({ url: 'HTTP://LOCALHOST:8181/', name: 'x' })), true);
  assert.equal(sameTarget(conn(), conn({ database: 'other' })), false);
  assert.equal(sameTarget(conn(), conn({ url: 'http://localhost:8086' })), false);
  assert.equal(nameHint(conn()), 'metrics');
  assert.equal(nameHint(conn({ database: '', url: 'https://us-east-1.example.com' })), 'us-east-1');
  assert.match(agentHint(), /InfluxDB/);
  assert.match(agentHint(), /date_bin/);
  assert.match(agentHint(), /InfluxQL/);
});
