// The main half against a stand-in for Parseable's HTTP API: what Studio is
// given, the sign-in header, SQL through /api/v1/query with its time range,
// requests and which of them run, the Data tree, Stop and errors.
const test = require('node:test');
const assert = require('node:assert/strict');

const extension = require('../main.js');
const {
  descriptor,
  validate,
  test: testConnection,
  query,
  extractSchema,
  listStreams,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  cleanError,
  parseJson,
  typeLabel,
  answerTable,
  splitStatements,
  withLimit,
  studioPaging,
  streamsOf,
  rangeOf,
  instantOf,
  isRequest,
  parseRequests,
  checkRequest,
  requestOptions,
  basePathOf,
  timeRangeOf,
  hooks,
  MAX_ROWS,
  setTransport,
} = extension.internals;

// 2026-12-17T10:00:00.000Z
const NOW = Date.UTC(2026, 11, 17, 10, 0, 0);
hooks.now = () => NOW;

const conn = (extra = {}) => ({
  type: 'parseable',
  name: 'local',
  host: 'localhost',
  port: 8000,
  ssl: false,
  username: 'admin',
  password: 'admin',
  ...extra,
});

const reply = (value, status = 200) => ({ status, headers: {}, body: typeof value === 'string' ? value : JSON.stringify(value) });
const about = { version: 'v2.3.1', deploymentId: '01ABC', mode: 'Standalone' };
const demoSchema = {
  fields: [
    { name: 'level', data_type: 'Utf8', nullable: true },
    { name: 'latency_ms', data_type: 'Float64', nullable: true },
    { name: 'p_timestamp', data_type: { Timestamp: ['Millisecond', null] }, nullable: true },
    { name: 'tags', data_type: { List: { name: 'item', data_type: 'Utf8', nullable: true } }, nullable: true },
  ],
  metadata: {},
};

// `answer(request)` gives a response for { method, path, body, headers }.
// Every request is kept. A body with 'WAIT' runs until the request is
// dropped.
const server = (answer) => {
  const requests = [];
  setTransport(async (options, body, signal) => {
    const request = { method: options.method, path: options.path, headers: options.headers, body, options, signal };
    requests.push(request);
    if (body && body.includes('WAIT')) {
      return new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(Object.assign(new Error('Query cancelled'), { cancelled: true })));
      });
    }
    return answer(request);
  });
  return requests;
};

// A Parseable with the studio_demo stream.
const demo = (records = [], fields = ['level', 'latency_ms']) =>
  server((request) => {
    if (request.path === '/api/v1/about') return reply(about);
    if (request.path === '/api/v1/logstream') return reply([{ name: 'studio_demo' }, { name: 'Web-Logs' }]);
    if (request.path === '/api/v1/logstream/studio_demo/schema') return reply(demoSchema);
    if (request.path === '/api/v1/logstream/Web-Logs/schema') return reply({ fields: [], metadata: {} });
    if (request.path === '/api/v1/query?fields=true') return reply({ fields, records });
    return reply('not found', 404);
  });

test('descriptor: Parseable, no dbt, DataFusion quoting', () => {
  assert.equal(descriptor.type, 'parseable');
  assert.equal(descriptor.displayName, 'Parseable');
  assert.deepEqual(descriptor.capabilities, { dbt: false });
  assert.deepEqual(descriptor.sql.rules, { quote: 'double', folding: 'lower', limit: 'limit' });
});

test('activate registers the connection without dbt or Rosetta support, and the stream list', async () => {
  const registered = [];
  const handlers = new Map();
  extension.activate({
    connections: { register: (definition) => registered.push(definition) },
    ipc: { handle: (channel, handler) => handlers.set(channel, handler) },
    log: { info() {} },
  });
  assert.equal(registered.length, 1);
  assert.equal(registered[0].descriptor, descriptor);
  assert.equal(registered[0].integrations, undefined);
  assert.deepEqual([...handlers.keys()], ['parseable:list-streams']);
  demo();
  assert.deepEqual(await handlers.get('parseable:list-streams')({}, conn()), { ok: true, items: ['studio_demo', 'Web-Logs'] });
  assert.deepEqual(await handlers.get('parseable:list-streams')({}, conn({ username: '' })), { ok: false, error: 'User is required' });
});

test('validate asks for the host, a good port, the user and a known window', async () => {
  await validate(conn());
  await assert.rejects(validate(conn({ host: ' ' })), /Host is required/);
  await assert.rejects(validate(conn({ port: 70000 })), /Port must be/);
  await assert.rejects(validate(conn({ username: '' })), /User is required/);
  await assert.rejects(validate(conn({ timeRange: '2w' })), /Time window must be one of/);
  await validate(conn({ port: '', timeRange: 'all' }));
});

test('requests carry the sign-in, the base path and the TLS choice', () => {
  const plain = requestOptions(conn({ host: 'http://logs.local/x' }), 'GET', '/api/v1/about');
  assert.equal(plain.protocol, 'http:');
  assert.equal(plain.hostname, 'logs.local');
  assert.equal(plain.port, 8000);
  assert.equal(plain.path, '/api/v1/about');
  assert.equal(plain.headers.Authorization, `Basic ${Buffer.from('admin:admin').toString('base64')}`);
  assert.match(plain.headers['User-Agent'], /^rosetta-dbt-studio-parseable\//);
  const secure = requestOptions(conn({ ssl: true, trustServerCertificate: true, basePath: '/logs/' }), 'GET', '/api/v1/about');
  assert.equal(secure.protocol, 'https:');
  assert.equal(secure.path, '/logs/api/v1/about');
  assert.equal(secure.rejectUnauthorized, false);
  assert.equal(secure.servername, 'localhost');
  assert.equal(requestOptions(conn({ host: '10.0.0.5', ssl: true }), 'GET', '/').servername, undefined);
  assert.equal(requestOptions(conn({ ssl: true }), 'GET', '/').rejectUnauthorized, true);
  assert.equal(basePathOf(conn({ basePath: '/' })), '');
});

test('Test Connection checks /about, then lists the log streams', async () => {
  const requests = demo();
  assert.equal(await testConnection(conn()), true);
  assert.deepEqual(requests.map((r) => r.path), ['/api/v1/about', '/api/v1/logstream']);
});

test('Test Connection tells a wrong sign-in, a server that is not Parseable and a wrong base path apart', async () => {
  server(() => reply("You don't have permission to access this resource.", 403));
  await assert.rejects(testConnection(conn()), /HTTP 403\): the user name or password is wrong/);
  server(() => reply('No authentication method supplied', 401));
  await assert.rejects(testConnection(conn()), /asks for a user name and password/);
  server(() => reply({ status: 'ok' }));
  await assert.rejects(testConnection(conn()), /does not answer as Parseable/);
  server(() => reply('', 404));
  await assert.rejects(testConnection(conn({ basePath: '/x' })), /Nothing answers as Parseable at \/x\/api\/v1\/about \(HTTP 404\)/);
  await assert.rejects(testConnection(conn({ host: '' })), /Host is required/);
});

test('connection errors are put in words', () => {
  assert.match(messageOf({ code: 'ECONNREFUSED', address: '127.0.0.1', port: 8000 }), /Nothing answers at 127\.0\.0\.1:8000/);
  assert.match(messageOf({ code: 'ENOTFOUND', hostname: 'nohost' }), /nohost was not found/);
  assert.match(messageOf({ code: 'ETIMEDOUT', address: 'h', port: 1 }), /within 30 seconds/);
  assert.match(messageOf(new Error('write EPROTO wrong version number')), /does not answer HTTPS/);
  assert.match(messageOf(new Error('self-signed certificate')), /Trust the server certificate/);
  assert.equal(messageOf(null), 'Unknown error');
});

test("Parseable's error texts are made short", () => {
  assert.equal(
    cleanError('Datafusion Error: Schema error: No field named nope. Valid fields are studio_demo.level.'),
    'No field named nope. Valid fields are studio_demo.level.',
  );
  assert.equal(
    cleanError("Datafusion Error: Error during planning: table 'datafusion.public.nosuch' not found"),
    'There is no log stream nosuch (or the user may not read it)',
  );
  assert.match(cleanError('Error: No table name found in query'), /only on a log stream: name one in FROM/);
  assert.equal(cleanError('Datafusion Error: SQL error: ParserError("Expected: an SQL statement, found: selec")'), 'Expected: an SQL statement, found: selec');
  assert.match(cleanError('Datafusion Error: This feature is not implemented: The context currently only supports a single SQL statement'), /one statement at a time/);
  assert.match(cleanError('Error while parsing provided time range: Parsing humantime'), /-- range: line/);
});

test('a time range: the window, spans, dates and the -- range: line', () => {
  assert.deepEqual(rangeOf(conn(), 'SELECT 1').range, { startTime: '2026-12-10T10:00:00.000Z', endTime: '2026-12-17T10:01:00.000Z' });
  assert.deepEqual(rangeOf(conn({ timeRange: '15m' }), 'x').range.startTime, '2026-12-17T09:45:00.000Z');
  assert.deepEqual(rangeOf(conn({ timeRange: 'all' }), 'x').range.startTime, '1970-01-01T00:00:00.000Z');
  assert.equal(rangeOf(conn({ timeRange: 'bogus' }), 'x').range.startTime, '2026-12-10T10:00:00.000Z');
  assert.equal(timeRangeOf({}), '7d');

  const line = rangeOf(conn(), '-- range: 30d\nSELECT level FROM studio_demo');
  assert.deepEqual(line.range, { startTime: '2026-11-17T10:00:00.000Z', endTime: '2026-12-17T10:01:00.000Z' });
  assert.equal(line.text, 'SELECT level FROM studio_demo');
  assert.equal(rangeOf(conn(), '--RANGE: all\nx').range.startTime, '1970-01-01T00:00:00.000Z');
  assert.deepEqual(rangeOf(conn(), '-- range: 2026-12-01 to 2026-12-08T12:00:00Z\nx').range, {
    startTime: '2026-12-01T00:00:00.000Z',
    endTime: '2026-12-08T12:00:00.000Z',
  });
  assert.deepEqual(rangeOf(conn(), '-- range: 2h to now\nx').range, {
    startTime: '2026-12-17T08:00:00.000Z',
    endTime: '2026-12-17T10:01:00.000Z',
  });
  // A time without a zone is UTC, like p_timestamp.
  assert.equal(instantOf('2026-12-01T06:30:00', NOW), Date.UTC(2026, 11, 1, 6, 30));
  assert.equal(instantOf('1w', NOW), NOW - 7 * 86400000);
  assert.throws(() => rangeOf(conn(), '-- range: yesterday\nx'), /"yesterday" is not a time/);
  assert.throws(() => rangeOf(conn(), '-- range: 2026-12-08 to 2026-12-01\nx'), /ends before it starts/);
  assert.throws(() => rangeOf(conn(), '-- range: 0m\nx'), /is empty/);
  // An ordinary comment stays.
  assert.equal(rangeOf(conn(), '-- the errors\nSELECT 1').text, '-- the errors\nSELECT 1');
});

test('a query goes to /api/v1/query with the time range, LIMIT and fields=true', async () => {
  const requests = demo([{ level: 'error', latency_ms: 340.2 }, { level: 'info' }]);
  const result = await query(conn(), '-- range: 24h\nSELECT level, latency_ms FROM studio_demo', {});
  assert.equal(result.success, true, result.error);
  const sent = requests.find((r) => r.path === '/api/v1/query?fields=true');
  assert.equal(sent.method, 'POST');
  assert.equal(sent.headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(sent.body), {
    query: 'SELECT level, latency_ms FROM studio_demo\nLIMIT 10000',
    startTime: '2026-12-16T10:00:00.000Z',
    endTime: '2026-12-17T10:01:00.000Z',
  });
  assert.deepEqual(result.fields, [
    { name: 'level', type: 'Utf8' },
    { name: 'latency_ms', type: 'Float64' },
  ]);
  // A field Parseable left out of a record (null) is null.
  assert.deepEqual(result.data, [
    { level: 'error', latency_ms: 340.2 },
    { level: 'info', latency_ms: null },
  ]);
  assert.equal(result.rowCount, 2);
});

test('types come from the stream schema, then from the values; big numbers keep every digit', async () => {
  server((request) => {
    if (request.path === '/api/v1/logstream/studio_demo/schema') return reply(demoSchema);
    if (request.path.startsWith('/api/v1/logstream/')) return reply('Stream not found: x', 404);
    return reply(
      '{"fields":["P_TIMESTAMP","tags","n","big","ok","avg"],"records":[{"P_TIMESTAMP":"2026-12-17T08:22:20.790","tags":["a","b"],"n":3,"big":9007199254740993,"ok":true,"avg":1.5}]}',
    );
  });
  const result = await query(conn(), 'SELECT p_timestamp AS "P_TIMESTAMP", tags, n, big, ok, avg FROM public."studio_demo" a JOIN other b ON true', {});
  assert.equal(result.success, true, result.error);
  assert.deepEqual(
    result.fields.map((f) => f.type),
    ['Timestamp(Millisecond)', 'List(Utf8)', 'Int64', 'Utf8', 'Boolean', 'Float64'],
  );
  assert.deepEqual(result.data[0], { P_TIMESTAMP: '2026-12-17T08:22:20.790', tags: '["a","b"]', n: 3, big: '9007199254740993', ok: true, avg: 1.5 });
});

test("Studio's notebook wrapper is taken off, so the inner ORDER BY holds", async () => {
  const requests = demo([{ level: 'error' }, { level: 'info' }, { level: 'warn' }], ['level']);
  const cell = (sql, n) => `SELECT * FROM (\n${sql}\n) AS rs_result LIMIT ${n}`;
  const result = await query(conn(), cell('-- range: 1h\nSELECT level FROM studio_demo ORDER BY level;', 500), {});
  assert.equal(result.success, true, result.error);
  const sent = JSON.parse(requests.find((r) => r.method === 'POST').body);
  assert.equal(sent.query, 'SELECT level FROM studio_demo ORDER BY level\nLIMIT 500');
  assert.equal(sent.startTime, '2026-12-17T09:00:00.000Z');
  assert.deepEqual(result.fields, [{ name: 'level', type: 'Utf8' }]);
  // A cell with its own LIMIT is sent as written and cut to the cap.
  const capped = await query(conn(), cell('SELECT level FROM studio_demo LIMIT 50', 2), {});
  assert.equal(JSON.parse(requests.filter((r) => r.method === 'POST').pop().body).query, 'SELECT level FROM studio_demo LIMIT 50');
  assert.equal(capped.rowCount, 2);
  assert.deepEqual(studioPaging('SELECT 1'), { sql: 'SELECT 1', cap: null });
});

test('LIMIT, statements and the streams a statement reads', () => {
  assert.equal(withLimit('SELECT a FROM t -- note'), 'SELECT a FROM t -- note\nLIMIT 10000');
  assert.equal(withLimit('WITH x AS (SELECT a FROM t LIMIT 3) SELECT * FROM x'), 'WITH x AS (SELECT a FROM t LIMIT 3) SELECT * FROM x\nLIMIT 10000');
  assert.equal(withLimit('SELECT a FROM t LIMIT 5'), 'SELECT a FROM t LIMIT 5');
  assert.equal(withLimit("SELECT 'limit' FROM t"), "SELECT 'limit' FROM t\nLIMIT 10000");
  assert.equal(withLimit('EXPLAIN SELECT a FROM t'), 'EXPLAIN SELECT a FROM t');
  assert.deepEqual(splitStatements("SELECT ';' FROM a; -- x;\nSELECT 2 FROM \"b;c\";\n/* only */"), ["SELECT ';' FROM a", '-- x;\nSELECT 2 FROM "b;c"']);
  assert.deepEqual(streamsOf('SELECT * FROM Logs a JOIN "Web-Logs" b ON 1=1 JOIN datafusion.public.x ON true WHERE m = \'from y\''), ['logs', 'Web-Logs', 'x']);
  assert.deepEqual(streamsOf('SELECT * FROM (SELECT 1 FROM t) s'), ['t']);
});

test('several statements run in turn and the grid shows the last', async () => {
  const requests = demo([{ level: 'x' }], ['level']);
  const result = await query(conn(), 'SELECT level FROM studio_demo; SELECT level FROM studio_demo LIMIT 1;', {});
  assert.equal(result.success, true);
  assert.equal(requests.filter((r) => r.method === 'POST').length, 2);
  assert.deepEqual(await query(conn(), '-- nothing\n;', {}), { success: true, data: [], fields: [], rowCount: 0 });
});

test('an error answer comes back short', async () => {
  server(() => reply('Datafusion Error: Schema error: No field named nope. Valid fields are studio_demo.level.', 400));
  assert.deepEqual(await query(conn(), 'SELECT nope FROM studio_demo', {}), {
    success: false,
    error: 'No field named nope. Valid fields are studio_demo.level.',
  });
  assert.deepEqual(await query(conn(), '-- range: soon\nSELECT 1', {}), {
    success: false,
    error: '"soon" is not a time: use now, a span such as 24h or 7d, or a date such as 2026-12-01T00:00:00Z',
  });
});

test('a result is cut to MAX_ROWS rows', async () => {
  const records = Array.from({ length: MAX_ROWS + 5 }, (_, n) => ({ n }));
  demo(records, ['n']);
  const result = await query(conn(), 'SELECT n FROM studio_demo LIMIT 20000', {});
  assert.equal(result.rowCount, MAX_ROWS);
});

test('requests: parsing, the /api/v1 prefix and JSON bodies', () => {
  assert.equal(isRequest('# streams\nGET /api/v1/logstream'), true);
  assert.equal(isRequest('-- range: 1h\nPOST /query\n{}'), true);
  assert.equal(isRequest('SELECT 1'), false);
  assert.deepEqual(parseRequests('GET /logstream\nPOST /api/v1/logstream/app\n[{"n": 9007199254740993}]'), [
    { method: 'GET', path: '/api/v1/logstream', body: undefined },
    { method: 'POST', path: '/api/v1/logstream/app', body: '[{"n": 9007199254740993}]' },
  ]);
  assert.deepEqual(parseRequests('GET /api/v1/logstream/a b/schema')[0].path, '/api/v1/logstream/a%20b/schema');
  assert.throws(() => parseRequests('PUT /logstream/x\n{oops'), /is not JSON/);
  assert.throws(() => parseRequests('hello\nGET /x'), /starts with a method line/);
});

test('only reads and the writes on one named log stream run', () => {
  checkRequest('GET', '/api/v1/logstream');
  checkRequest('GET', '/api/v1/logstream/app/schema');
  checkRequest('GET', '/api/v1/about');
  checkRequest('POST', '/api/v1/query');
  checkRequest('PUT', '/api/v1/logstream/app_logs');
  checkRequest('POST', '/api/v1/logstream/Web-Logs');
  checkRequest('DELETE', '/api/v1/logstream/app');
  assert.throws(() => checkRequest('PUT', '/api/v1/logstream/app/retention'), /is not run from Studio/);
  assert.throws(() => checkRequest('DELETE', '/api/v1/user/admin'), /is not run from Studio/);
  assert.throws(() => checkRequest('POST', '/api/v1/ingest'), /is not run from Studio/);
  assert.throws(() => checkRequest('GET', '/other/x'), /is not run from Studio/);
  assert.throws(() => checkRequest('GET', '/api/v1/../x'), /is not run from Studio/);
  assert.throws(() => checkRequest('DELETE', '/api/v1/logstream/a%2Cb'), /one log stream named in full/);
  assert.throws(() => checkRequest('DELETE', '/api/v1/logstream/*'), /one log stream named in full/);
});

test('requests run and their answers become rows; a query request gets the time range', async () => {
  const requests = server((request) => {
    if (request.path === '/api/v1/logstream') return reply([{ name: 'a' }]);
    if (request.path === '/api/v1/logstream/a/schema') return reply(demoSchema);
    if (request.path === '/api/v1/logstream/b') return reply('Log stream created');
    if (request.path === '/api/v1/query') return reply([{ level: 'x' }]);
    if (request.path === '/api/v1/about') return reply(about);
    return reply('', 404);
  });
  const run = async (text) => {
    const result = await query(conn({ timeRange: '1h' }), text, {});
    assert.equal(result.success, true, result.error);
    return result;
  };
  assert.deepEqual((await run('GET /logstream')).data, [{ name: 'a' }]);
  assert.deepEqual((await run('GET /api/v1/logstream/a/schema')).data[2], { name: 'p_timestamp', data_type: 'Timestamp(Millisecond)', nullable: true });
  assert.deepEqual((await run('PUT /api/v1/logstream/b')).data, [{ response: 'Log stream created' }]);
  assert.deepEqual((await run('GET /about')).data[0].version, 'v2.3.1');
  assert.deepEqual((await run('POST /query\n{"query": "select level from a"}')).data, [{ level: 'x' }]);
  assert.deepEqual(JSON.parse(requests[requests.length - 1].body), {
    query: 'select level from a',
    startTime: '2026-12-17T09:00:00.000Z',
    endTime: '2026-12-17T10:01:00.000Z',
  });
  await run('POST /query\n{"query": "select level from a", "startTime": "1h", "endTime": "now"}');
  assert.deepEqual(JSON.parse(requests[requests.length - 1].body).startTime, '1h');
  const refused = await query(conn(), 'PUT /api/v1/logstream/a/retention\n[]', {});
  assert.match(refused.error, /is not run from Studio/);
  assert.equal(requests[requests.length - 1].path, '/api/v1/query');
});

test('answerTable shapes lists, records, schemas and text', () => {
  assert.deepEqual(answerTable(['a', 'b']).data, [{ value: 'a' }, { value: 'b' }]);
  assert.deepEqual(answerTable({ fields: ['x'], records: [{}] }).data, [{ x: null }]);
  assert.deepEqual(answerTable({ raw: 'ok' }).data, [{ response: 'ok' }]);
  assert.deepEqual(answerTable({ a: { b: 1 } }).data, [{ a: '{"b":1}' }]);
  assert.equal(typeLabel({ Timestamp: ['Millisecond', 'UTC'] }), 'Timestamp(Millisecond, UTC)');
  assert.equal(typeLabel({ Decimal128: [10, 2] }), 'Decimal128(10, 2)');
  assert.equal(typeLabel(null), '');
  assert.deepEqual(parseJson('{"a":12345678901234567890,"b":1.5,"c":"9007199254740993"}'), { a: '12345678901234567890', b: 1.5, c: '9007199254740993' });
});

test('the Data tree shows the log streams under public with their fields', async () => {
  demo();
  const { tables } = await extractSchema(conn());
  assert.deepEqual(tables.map((t) => [t.schema, t.name, t.type]), [
    ['public', 'studio_demo', 'TABLE'],
    ['public', 'Web-Logs', 'TABLE'],
  ]);
  const columns = tables[0].columns;
  assert.deepEqual(columns.map((c) => [c.name, c.typeName, c.ordinalPosition]), [
    ['level', 'Utf8', 1],
    ['latency_ms', 'Float64', 2],
    ['p_timestamp', 'Timestamp(Millisecond)', 3],
    ['tags', 'List(Utf8)', 4],
  ]);
  assert.equal(columns[0].nullable, true);
  assert.equal(columns[0].primaryKey, false);
  // A stream without events yet has no fields.
  assert.deepEqual(tables[1].columns, []);
  assert.deepEqual(await listStreams(conn()), ['studio_demo', 'Web-Logs']);
  server(() => reply('nope', 403));
  await assert.rejects(extractSchema(conn()), /HTTP 403/);
});

test('Stop drops a running query at once', async () => {
  server(() => reply({ fields: [], records: [] }));
  let cancel = null;
  const running = query(conn(), "SELECT 'WAIT' FROM studio_demo", { onCancelable: (fn) => (cancel = fn) });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(typeof cancel, 'function');
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
});

test('sameTarget, nameHint and agentHint', () => {
  assert.equal(sameTarget(conn(), conn({ host: 'LOCALHOST', username: 'other' })), true);
  assert.equal(sameTarget(conn(), conn({ port: 8001 })), false);
  assert.equal(sameTarget(conn(), conn({ basePath: '/logs' })), false);
  assert.equal(nameHint(conn({ host: 'logs.example.com' })), 'logs');
  const hint = agentHint();
  assert.match(hint, /Parseable/);
  assert.match(hint, /p_timestamp/);
  assert.match(hint, /-- range: 30d/);
});
