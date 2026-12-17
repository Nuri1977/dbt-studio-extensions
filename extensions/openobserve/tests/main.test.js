// The main half against a stand-in for OpenObserve's HTTP API: what Studio
// is given, sign-in headers, the search and its time range, unqualified
// stream names, requests and which of them run, the Data tree, Stop and
// errors.
const test = require('node:test');
const assert = require('node:assert/strict');

const extension = require('../main.js');
const {
  descriptor,
  validate,
  test: testConnection,
  query,
  extractSchema,
  listOrganizations,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  errorText,
  parseJson,
  objectTable,
  answerTable,
  microsToIso,
  splitStatements,
  studioPaging,
  streamsOf,
  selectListOf,
  asksForTimestamp,
  parseTimeRange,
  parseMoment,
  windowRange,
  isRequest,
  parseRequests,
  checkRequest,
  requestOptions,
  basePathOf,
  MAX_ROWS,
  hooks,
  setTransport,
} = extension.internals;

const conn = (extra = {}) => ({
  type: 'openobserve',
  name: 'local',
  host: 'localhost',
  port: 5080,
  organization: 'default',
  username: 'root@example.com',
  password: 'pw',
  ...extra,
});

// A fixed clock: 2026-12-17T12:00:00Z in microseconds.
const NOW = Date.parse('2026-12-17T12:00:00Z') * 1000;
const HOUR = 3600 * 1000 * 1000;
hooks.nowMicros = () => NOW;

const json = (value, status = 200) => ({ status, headers: {}, body: typeof value === 'string' ? value : JSON.stringify(value) });
const demoSchema = [
  { name: '_timestamp', type: 'Int64' },
  { name: 'level', type: 'Utf8' },
  { name: 'service', type: 'Utf8' },
  { name: 'status', type: 'Int64' },
];

// `answer(request)` gives a response for { method, path, body, headers }.
// Every request is kept. A search whose SQL holds WAIT runs until the
// request is dropped.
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
const searchOf = (request) => JSON.parse(request.body);

// A server with the logs stream app_logs, the metrics stream cpu and the
// traces stream default.
const o2 = (hits = [], extra = () => null) =>
  server((request) => {
    const other = extra(request);
    if (other) return other;
    if (request.path.startsWith('/api/default/_search')) {
      const sql = searchOf(request).query.sql;
      if (/\bcpu\b/.test(sql) && !/metrics\./.test(sql) && !request.path.includes('type=metrics')) {
        return json({ code: 20002, message: 'Search stream not found: cpu' }, 400);
      }
      return json({ took: 1, hits: typeof hits === 'function' ? hits(request) : hits, total: 1 });
    }
    if (request.path.startsWith('/api/default/result_schema')) return json({ projections: ['_timestamp', 'level', 'n'] });
    if (request.path.startsWith('/api/default/streams/app_logs/schema')) return json({ name: 'app_logs', schema: demoSchema });
    if (request.path.startsWith('/api/default/streams/cpu/schema')) return json({ name: 'cpu', schema: [{ name: 'value', type: 'Float64' }] });
    if (request.path === '/api/default/streams?type=metrics') return json({ list: [{ name: 'cpu', stream_type: 'metrics' }] });
    if (request.path.startsWith('/api/default/streams?type=logs&fetchSchema=true')) {
      return json({ list: [{ name: 'app_logs', stream_type: 'logs', schema: demoSchema }, { name: 'access', stream_type: 'logs', schema: [] }] });
    }
    if (request.path.startsWith('/api/default/streams/access/schema')) return json({ schema: [{ name: '_timestamp', type: 'Int64' }, { name: 'path', type: 'Utf8' }] });
    if (request.path.startsWith('/api/default/streams?type=metrics&fetchSchema=true')) {
      return json({ list: [{ name: 'cpu', stream_type: 'metrics', schema: [{ name: '_timestamp', type: 'Int64' }, { name: 'value', type: 'Float64' }] }] });
    }
    if (request.path.startsWith('/api/default/streams?type=traces&fetchSchema=true')) {
      return json({ list: [{ name: 'default', stream_type: 'traces', schema: [{ name: 'trace_id', type: 'Utf8' }] }] });
    }
    if (request.path.startsWith('/api/default/streams')) return json({ list: [] });
    if (request.path === '/api/organizations') return json({ data: [{ identifier: 'default' }, { identifier: '_meta' }, { identifier: 'acme' }] });
    return json('Organization not found', 404);
  });

test.afterEach(() => setTransport(null));

test('activate registers the connection type and the organization list, with no dbt profile and no JDBC URL', () => {
  const registered = [];
  const handlers = new Map();
  extension.activate({
    connections: { register: (d) => registered.push(d) },
    ipc: { handle: (channel, fn) => handlers.set(channel, fn) },
    log: { info: () => {} },
  });
  assert.equal(registered.length, 1);
  assert.equal(registered[0].descriptor.type, 'openobserve');
  assert.equal(registered[0].integrations, undefined);
  assert.ok(handlers.has('openobserve:list-organizations'));
});

test('the descriptor names OpenObserve, double quotes and no dbt', () => {
  assert.equal(descriptor.displayName, 'OpenObserve');
  assert.deepEqual(descriptor.sql.rules, { quote: 'double', folding: 'none', limit: 'limit' });
  assert.deepEqual(descriptor.capabilities, { dbt: false });
});

test('requests sign in with basic auth under the base path, over HTTP or HTTPS', () => {
  const plain = requestOptions(conn(), 'GET', '/api/default/streams');
  assert.equal(plain.headers.Authorization, `Basic ${Buffer.from('root@example.com:pw').toString('base64')}`);
  assert.equal(plain.protocol, 'http:');
  assert.equal(plain.port, 5080);
  assert.equal(plain.path, '/api/default/streams');
  assert.match(plain.headers['User-Agent'], /openobserve\/0\.1\.0/);
  const tls = requestOptions(conn({ https: true, trustServerCertificate: true, host: 'o2.example.com', basePath: 'observe/' }), 'GET', '/api/x');
  assert.equal(tls.protocol, 'https:');
  assert.equal(tls.rejectUnauthorized, false);
  assert.equal(tls.servername, 'o2.example.com');
  assert.equal(tls.path, '/observe/api/x');
  assert.equal(requestOptions(conn({ https: true, host: '127.0.0.1' }), 'GET', '/').servername, undefined);
  assert.equal(requestOptions(conn({ https: true }), 'GET', '/').rejectUnauthorized, true);
  assert.equal(basePathOf(conn({ basePath: '/' })), '');
});

test('validate asks for a host, a sane port, an organization, a sign-in, a window and a timeout', async () => {
  await assert.rejects(validate(conn({ host: '' })), /Host is required/);
  await assert.rejects(validate(conn({ host: 'http://h:5080' })), /host name only/);
  await assert.rejects(validate(conn({ port: 70000 })), /Port must be/);
  await assert.rejects(validate(conn({ organization: 'a b' })), /Organization takes/);
  await assert.rejects(validate(conn({ username: '' })), /E-mail is required/);
  await assert.rejects(validate(conn({ password: '' })), /Password is required/);
  await assert.rejects(validate(conn({ timeWindow: '2d' })), /Time window must be one of/);
  await assert.rejects(validate(conn({ queryTimeout: 'soon' })), /Query timeout/);
  await validate(conn({ port: '', organization: '', queryTimeout: '' }));
});

test('the connection test reads the logs streams of the organization', async () => {
  const requests = o2();
  assert.equal(await testConnection(conn()), true);
  assert.equal(requests[0].path, '/api/default/streams?type=logs');
});

test('the connection test names a missing organization with those that exist, and refused sign-ins', async () => {
  o2();
  await assert.rejects(testConnection(conn({ organization: 'nope' })), /no organization nope on this server \(the user's organizations: acme, default\)/);
  server(() => json('Unauthorized Access', 401));
  await assert.rejects(testConnection(conn()), /sign-in was not accepted/);
});

test('the organization list leaves out _meta', async () => {
  o2();
  assert.deepEqual(await listOrganizations(conn()), ['acme', 'default']);
});

test('a search covers the time window, asks for at most MAX_ROWS rows, and types come from the stream schema', async () => {
  const requests = o2([{ level: 'info', service: 'api', status: 200 }]);
  const result = await query(conn(), 'SELECT level, service, status FROM app_logs', {});
  assert.equal(result.success, true, result.error);
  assert.deepEqual(result.data, [{ level: 'info', service: 'api', status: 200 }]);
  assert.deepEqual(result.fields, [
    { name: 'level', type: 'Utf8' },
    { name: 'service', type: 'Utf8' },
    { name: 'status', type: 'Int64' },
  ]);
  const search = requests.find((r) => r.path.startsWith('/api/default/_search'));
  assert.equal(search.path, '/api/default/_search?type=logs');
  assert.equal(search.headers['Content-Type'], 'application/json');
  const body = searchOf(search);
  assert.deepEqual(body.query, { sql: 'SELECT level, service, status FROM app_logs', start_time: NOW - 24 * HOUR, end_time: NOW, from: 0, size: MAX_ROWS });
  assert.equal(body.timeout, undefined);
});

test('the connection window, a query timeout and a time_range comment set the search', async () => {
  const requests = o2([{ n: 1 }]);
  await query(conn({ timeWindow: '7d', queryTimeout: 30 }), 'SELECT COUNT(*) AS n FROM app_logs', {});
  let body = searchOf(requests.find((r) => r.path.includes('_search')));
  assert.equal(body.query.start_time, NOW - 7 * 24 * HOUR);
  assert.equal(body.timeout, 30);

  requests.length = 0;
  await query(conn({ timeWindow: 'all' }), 'SELECT COUNT(*) AS n FROM app_logs', {});
  body = searchOf(requests.find((r) => r.path.includes('_search')));
  assert.equal(body.query.start_time, 1);

  requests.length = 0;
  await query(conn(), '-- time_range: 2h\nSELECT COUNT(*) AS n FROM app_logs', {});
  body = searchOf(requests.find((r) => r.path.includes('_search')));
  assert.equal(body.query.start_time, NOW - 2 * HOUR);
  assert.equal(body.query.sql, '-- time_range: 2h\nSELECT COUNT(*) AS n FROM app_logs');

  requests.length = 0;
  await query(conn(), 'SELECT 1 FROM app_logs\n  -- time_range: 2026-12-01 .. 2026-12-02T06:30Z', {});
  body = searchOf(requests.find((r) => r.path.includes('_search')));
  assert.equal(body.query.start_time, Date.parse('2026-12-01T00:00:00Z') * 1000);
  assert.equal(body.query.end_time, Date.parse('2026-12-02T06:30:00Z') * 1000);
});

test('a time_range comment alone sets the range of the statements after it', async () => {
  const requests = o2([{ n: 1 }]);
  const result = await query(conn(), '-- time_range: 15m\n;\nSELECT COUNT(*) AS n FROM app_logs;\nSELECT 2 AS n FROM app_logs', {});
  assert.equal(result.success, true, result.error);
  const searches = requests.filter((r) => r.path.includes('_search'));
  assert.equal(searches.length, 2);
  searches.forEach((s) => assert.equal(searchOf(s).query.start_time, NOW - 15 * 60 * 1000 * 1000));
});

test('time ranges: spans, all, two dates, and words it does not take', () => {
  assert.deepEqual(parseTimeRange('7d', NOW), { start: NOW - 7 * 24 * HOUR, end: NOW, label: 'the last 7d' });
  assert.equal(parseTimeRange('last 30m', NOW).start, NOW - 30 * 60 * 1000 * 1000);
  assert.equal(parseTimeRange('2w', NOW).start, NOW - 14 * 24 * HOUR);
  assert.equal(parseTimeRange('ALL', NOW).start, 1);
  assert.equal(parseTimeRange('2026-12-01 to 2026-12-03', NOW).end, Date.parse('2026-12-03T00:00:00Z') * 1000);
  assert.equal(parseMoment('2026-12-01T08:00:00+01:00'), Date.parse('2026-12-01T07:00:00Z') * 1000);
  assert.equal(parseMoment('1797495746972371'), 1797495746972371);
  assert.ok(Number.isNaN(parseMoment('yesterday')));
  assert.throws(() => parseTimeRange('yesterday', NOW), /is not understood/);
  assert.throws(() => parseTimeRange('0h', NOW), /empty range/);
  assert.throws(() => parseTimeRange('2026-12-03 .. 2026-12-01', NOW), /ends before it starts/);
  assert.throws(() => parseTimeRange('2026-13-45 .. 2026-12-01', NOW), /not understood/);
  assert.deepEqual(windowRange(conn({ timeWindow: 'bogus' }), NOW), { start: NOW - 24 * HOUR, end: NOW, label: 'the last 24h' });
});

test('a bad time_range is an error that says how to write one', async () => {
  o2();
  const result = await query(conn(), '-- time_range: soon\nSELECT 1 FROM app_logs', {});
  assert.equal(result.success, false);
  assert.match(result.error, /time_range: soon is not understood/);
});

test('an unqualified metrics stream is found and searched as metrics', async () => {
  const requests = o2([{ value: 0.5 }]);
  const result = await query(conn(), 'SELECT value FROM cpu', {});
  assert.equal(result.success, true, result.error);
  assert.deepEqual(result.fields, [{ name: 'value', type: 'Float64' }]);
  const searches = requests.filter((r) => r.path.includes('_search'));
  assert.deepEqual(searches.map((s) => s.path), ['/api/default/_search?type=logs', '/api/default/_search?type=metrics']);
});

test('a stream that is nowhere is named in the error', async () => {
  server((request) => {
    if (request.path.includes('_search')) return json({ code: 20002, message: 'Search stream not found: nothere', trace_id: 'x' }, 400);
    return json({ list: [] });
  });
  const result = await query(conn(), 'SELECT * FROM nothere', {});
  assert.deepEqual(result, { success: false, error: 'There is no stream nothere in the organization default (logs, metrics or traces)' });
  const qualified = await query(conn(), 'SELECT * FROM logs.nothere', {});
  assert.equal(qualified.error, 'There is no stream nothere in the organization default');
});

test('_timestamp is shown as a UTC date and time unless switched off; big numbers keep every digit', async () => {
  server((request) =>
    request.path.includes('_search')
      ? json('{"hits":[{"_timestamp":1797495746972371,"end_time":1797495850794440392,"level":"info"}]}')
      : json({ schema: [] }),
  );
  const result = await query(conn(), 'SELECT * FROM app_logs', {});
  assert.deepEqual(result.data, [{ _timestamp: '2026-12-17T08:22:26.972371Z', end_time: '1797495850794440392', level: 'info' }]);
  assert.deepEqual(result.fields[0], { name: '_timestamp', type: 'Timestamp' });
  assert.equal(result.fields[1].type, 'Int64');
  const raw = await query(conn({ timestampAsDate: false }), 'SELECT * FROM app_logs', {});
  assert.equal(raw.data[0]._timestamp, 1797495746972371);
  assert.equal(microsToIso('1797495746000001'), '2026-12-17T08:22:26.000001Z');
});

test('an empty result keeps its columns, from the planner', async () => {
  const requests = o2([]);
  const result = await query(conn(), 'SELECT level, COUNT(*) AS n FROM app_logs WHERE status = 999 GROUP BY level', {});
  assert.equal(result.success, true);
  assert.deepEqual(result.data, []);
  assert.deepEqual(result.fields.map((f) => f.name), ['level', 'n']);
  assert.ok(requests.some((r) => r.path === '/api/default/result_schema?type=logs'));
});

test("Studio's notebook wrapper is taken off and its cap becomes the row count", async () => {
  const requests = o2([{ level: 'warn' }, { level: 'info' }]);
  const result = await query(conn(), 'SELECT * FROM (\nSELECT level FROM app_logs ORDER BY level DESC\n) AS rs_result LIMIT 2', {});
  assert.equal(result.success, true);
  const body = searchOf(requests.find((r) => r.path.includes('_search')));
  assert.equal(body.query.sql, 'SELECT level FROM app_logs ORDER BY level DESC');
  assert.equal(body.query.size, 2);
  assert.deepEqual(studioPaging('SELECT 1'), { sql: 'SELECT 1', cap: null });
  assert.deepEqual(studioPaging('SELECT * FROM (\nSELECT 1;\n) AS rs_result LIMIT 500'), { sql: 'SELECT 1', cap: 500 });
  // A cap above MAX_ROWS is held to it.
  requests.length = 0;
  await query(conn(), 'SELECT * FROM (\nSELECT level FROM app_logs\n) AS rs_result LIMIT 50000', {});
  assert.equal(searchOf(requests.find((r) => r.path.includes('_search'))).query.size, MAX_ROWS);
});

test('several statements run in turn and the grid shows the last one; an empty run answers nothing', async () => {
  const requests = o2((request) => [{ n: searchOf(request).query.sql.includes('2') ? 2 : 1 }]);
  const result = await query(conn(), "SELECT 1 AS n FROM app_logs; SELECT 2 AS n FROM app_logs WHERE level = 'a;b';", {});
  assert.deepEqual(result.data, [{ n: 2 }]);
  assert.equal(requests.filter((r) => r.path.includes('_search')).length, 2);
  assert.deepEqual(await query(conn(), '  -- nothing\n', {}), { success: true, data: [], fields: [], rowCount: 0 });
});

test('statements split at semicolons outside strings, quoted names and comments', () => {
  assert.deepEqual(splitStatements("SELECT 'a;b' FROM x; -- c;d\nSELECT \"e;f\" FROM y; /* ; */"), [
    "SELECT 'a;b' FROM x",
    '-- c;d\nSELECT "e;f" FROM y',
  ]);
});

test('the streams a statement reads, with or without their type', () => {
  assert.deepEqual(streamsOf('SELECT * FROM logs.app JOIN "metrics"."cpu" c ON 1=1 WHERE x IN (SELECT y FROM other)'), [
    { type: 'logs', name: 'app' },
    { type: 'metrics', name: 'cpu' },
    { type: null, name: 'other' },
  ]);
  assert.deepEqual(streamsOf('SELECT * FROM traces."default"'), [{ type: 'traces', name: 'default' }]);
  assert.deepEqual(streamsOf("SELECT 'from nowhere' FROM \"my-stream\""), [{ type: null, name: 'my-stream' }]);
});

test('the _timestamp OpenObserve adds stays only when the select list asks for it', async () => {
  o2([{ _timestamp: 1797495746972371, level: 'info' }]);
  const plain = await query(conn(), 'SELECT level FROM app_logs ORDER BY level', {});
  assert.deepEqual(plain.data, [{ level: 'info' }]);
  assert.deepEqual(plain.fields.map((f) => f.name), ['level']);
  const star = await query(conn(), 'SELECT * FROM app_logs', {});
  assert.deepEqual(Object.keys(star.data[0]), ['_timestamp', 'level']);
  const named = await query(conn(), 'SELECT "_timestamp", level FROM app_logs', {});
  assert.deepEqual(Object.keys(named.data[0]), ['_timestamp', 'level']);
  assert.equal(selectListOf("WITH c AS (SELECT * FROM x) SELECT a, '*' AS s FROM c"), " a, ' ' AS s ");
  assert.equal(selectListOf('GET /streams'), null);
  assert.equal(asksForTimestamp('SELECT t._timestamp FROM x t'), true);
  assert.equal(asksForTimestamp('SELECT a FROM (SELECT * FROM x)'), false);
  assert.equal(asksForTimestamp('SELECT a, b * 2 AS c FROM x'), false);
  assert.equal(asksForTimestamp('SELECT l.*, m.host FROM x l'), true);
});

test('errors lose their wrappers and keep the hint', () => {
  assert.equal(
    errorText({ code: 400, message: 'Error# SQL error: ParserError("Expected: an SQL statement, found: SELEC at Line: 1, Column: 1")' }),
    'Expected: an SQL statement, found: SELEC at Line: 1, Column: 1',
  );
  assert.equal(
    errorText({ code: 20004, message: "unknown field 'nope'", hint: 'valid fields: _timestamp, level' }),
    "unknown field 'nope' (valid fields: _timestamp, level)",
  );
  assert.equal(errorText({ code: 20010, message: 'Search query timed out', error_detail: 'flight->search: search timeout' }), 'Search query timed out');
  assert.equal(errorText({ raw: '<h1>Bad Gateway</h1>' }), 'Bad Gateway');
});

test('a timed-out search names the connection timeout', async () => {
  server(() => json({ code: 20010, message: 'Search query timed out', error_detail: 'flight->search: search timeout' }, 408));
  const result = await query(conn({ queryTimeout: 5 }), 'SELECT * FROM app_logs', {});
  assert.deepEqual(result, { success: false, error: "Search query timed out (the connection's query timeout is 5 s)" });
});

test('network errors are explained', () => {
  assert.match(messageOf({ code: 'ECONNREFUSED', address: '127.0.0.1', port: 5080 }), /Nothing answers at 127\.0\.0\.1:5080.*5080/);
  assert.match(messageOf({ code: 'ENOTFOUND', hostname: 'nohost' }), /host nohost was not found/);
  assert.match(messageOf({ code: 'ETIMEDOUT', address: 'h', port: 1 }), /within 30 seconds/);
  assert.match(messageOf(new Error('ssl3_get_record:wrong version number')), /does not answer HTTPS/);
  assert.match(messageOf(new Error('self-signed certificate')), /Trust the server certificate/);
});

test('Stop drops a running search at once', async () => {
  o2();
  let cancel = null;
  const running = query(conn(), "SELECT * FROM app_logs WHERE message = 'WAIT'", { onCancelable: (fn) => (cancel = fn) });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(typeof cancel, 'function');
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
});

test('requests: ingest into a logs stream, list streams, read a schema, delete one stream', async () => {
  const requests = o2([], (request) => {
    if (request.path === '/api/default/app_logs/_json') return json({ code: 200, status: [{ name: 'app_logs', successful: 2, failed: 0 }] });
    if (request.path === '/api/default/streams/app_logs?type=logs' && request.method === 'DELETE') return json({ code: 200, message: 'stream deleted' });
    if (request.path === '/api/default/streams?type=logs') {
      return json({ list: [{ name: 'app_logs', stream_type: 'logs', stats: { doc_num: 2, storage_size: 0.1 }, total_fields: 4, schema: [] }] });
    }
    return null;
  });
  const ingest = await query(conn(), 'POST /app_logs/_json\n[{"level": "info", "n": 9007199254740993}, {"level": "warn"}]', {});
  assert.deepEqual(ingest.data, [{ name: 'app_logs', successful: 2, failed: 0 }]);
  const sent = requests.find((r) => r.path === '/api/default/app_logs/_json');
  assert.equal(sent.method, 'POST');
  assert.match(sent.body, /9007199254740993/);

  const list = await query(conn(), 'GET /api/default/streams?type=logs', {});
  assert.deepEqual(list.data, [{ name: 'app_logs', stream_type: 'logs', doc_num: 2, storage_size_mb: 0.1, fields: 4 }]);

  const schema = await query(conn(), '# the fields\nGET /streams/app_logs/schema?type=logs', {});
  assert.deepEqual(schema.data[1], { name: 'level', type: 'Utf8' });

  const dropped = await query(conn(), 'DELETE /streams/app_logs?type=logs', {});
  assert.deepEqual(dropped.data, [{ code: 200, message: 'stream deleted' }]);
});

test('requests that are not run from Studio are refused before anything is sent', async () => {
  const requests = o2();
  for (const text of ['POST /_search\n{}', 'DELETE /streams/a,b', 'POST /users\n{}', 'GET /alerts', 'POST /a*/_json\n[]', 'DELETE /streams']) {
    // eslint-disable-next-line no-await-in-loop
    const result = await query(conn(), text, {});
    assert.equal(result.success, false, text);
    assert.match(result.error, /not run from Studio|one stream named in full/, text);
  }
  assert.equal(requests.length, 0);
  assert.doesNotThrow(() => checkRequest('POST', '/ingest/metrics/_json'));
  assert.throws(() => checkRequest('GET', '/streams/x/settings'), /not run from Studio/);
});

test('request text: method lines, bodies that must be JSON, comments', () => {
  assert.equal(isRequest('-- a note\nGET /streams'), true);
  assert.equal(isRequest('SELECT 1'), false);
  assert.deepEqual(parseRequests('GET /api/default/streams?type=logs\n\nPOST /x/_json\n[1]', 'default'), [
    { method: 'GET', path: '/streams?type=logs', body: undefined },
    { method: 'POST', path: '/x/_json', body: '[1]' },
  ]);
  assert.throws(() => parseRequests('POST /x/_json\n[1,', 'default'), /is not JSON/);
  assert.throws(() => parseRequests('hello\nGET /streams', 'default'), /starts with a method line/);
});

test('the Data tree has one schema per stream type, with the fields of each stream', async () => {
  o2();
  const { tables } = await extractSchema(conn());
  assert.deepEqual(tables.map((t) => `${t.schema}.${t.name}`), ['logs.access', 'logs.app_logs', 'metrics.cpu', 'traces.default']);
  const appLogs = tables.find((t) => t.name === 'app_logs');
  assert.equal(appLogs.type, 'TABLE');
  assert.deepEqual(appLogs.columns.map((c) => [c.name, c.typeName, c.nullable]), [
    ['_timestamp', 'Int64', false],
    ['level', 'Utf8', true],
    ['service', 'Utf8', true],
    ['status', 'Int64', true],
  ]);
  // A stream listed without its fields gets them from its schema.
  assert.deepEqual(tables.find((t) => t.name === 'access').columns.map((c) => c.name), ['_timestamp', 'path']);
});

test('the Data tree reports a refused sign-in', async () => {
  server(() => json('Unauthorized Access', 401));
  await assert.rejects(extractSchema(conn()), /sign-in was not accepted/);
});

test('the organization picker answers through IPC', async () => {
  o2();
  const handlers = new Map();
  extension.activate({ connections: { register: () => {} }, ipc: { handle: (c, fn) => handlers.set(c, fn) }, log: { info: () => {} } });
  assert.deepEqual(await handlers.get('openobserve:list-organizations')({}, conn()), { ok: true, items: ['acme', 'default'] });
  assert.deepEqual(await handlers.get('openobserve:list-organizations')({}, conn({ host: '' })), { ok: false, error: 'Host is required' });
});

test('helpers: big numbers, rows as a table, answers, targets, hints', () => {
  assert.deepEqual(parseJson('{"a": 9007199254740993, "b": 12, "c": "9007199254740993", "d": 1.5}'), {
    a: '9007199254740993',
    b: 12,
    c: '9007199254740993',
    d: 1.5,
  });
  assert.deepEqual(objectTable([{ a: 1, b: { x: 1 } }, { c: true }]), {
    fields: [
      { name: 'a', type: 'Int64' },
      { name: 'b', type: 'Utf8' },
      { name: 'c', type: 'Boolean' },
    ],
    data: [
      { a: 1, b: '{"x":1}', c: null },
      { a: null, b: null, c: true },
    ],
  });
  assert.deepEqual(answerTable({ code: 200 }).data, [{ code: 200 }]);
  assert.deepEqual(answerTable({ raw: 'ok' }).data, [{ response: 'ok' }]);
  assert.equal(sameTarget(conn(), conn({ host: 'LOCALHOST', password: 'other' })), true);
  assert.equal(sameTarget(conn(), conn({ organization: 'acme' })), false);
  assert.equal(nameHint(conn({ organization: 'acme' })), 'acme');
  assert.match(agentHint(), /time_range: 7d/);
  assert.match(agentHint(), /FROM metrics\.cpu_usage/);
});
