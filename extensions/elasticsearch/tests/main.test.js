// The main half against a stand-in for Elasticsearch's REST API: what Studio
// is given, the JDBC URL, sign-in headers, SQL pages and cursors, Dev Tools
// requests and which of them run, the Data tree, Stop and errors.
const test = require('node:test');
const assert = require('node:assert/strict');

const extension = require('../main.js');
const {
  descriptor,
  rosettaSupport,
  validate,
  test: testConnection,
  query,
  extractSchema,
  listIndices,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  parseJson,
  answerTable,
  mappingColumns,
  splitStatements,
  studioPaging,
  isDevToolsRequest,
  parseRequests,
  checkRequest,
  requestOptions,
  encodedApiKey,
  MAX_ROWS,
  hooks,
  setTransport,
} = extension.internals;

const conn = (extra = {}) => ({
  type: 'elasticsearch',
  name: 'local',
  host: 'localhost',
  port: 9200,
  ssl: false,
  authType: 'basic',
  username: 'elastic',
  password: 'pw',
  ...extra,
});
const refs = { ref: (field) => `\${db-${field}-local}` };

const json = (value, status = 200) => ({ status, headers: {}, body: typeof value === 'string' ? value : JSON.stringify(value) });

// `answer(request)` gives a response for { method, path, body, headers }.
// Every request is kept. A body of 'WAIT' (SQL query or search) runs until
// the request is dropped.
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
const sqlBody = (request) => JSON.parse(request.body);

test.afterEach(() => setTransport(null));

test('activate registers the connection type and the index list, with no dbt profile', () => {
  const registered = [];
  const handlers = new Map();
  extension.activate({
    connections: { register: (d) => registered.push(d) },
    ipc: { handle: (channel, fn) => handlers.set(channel, fn) },
    log: { info: () => {} },
  });
  assert.equal(registered.length, 1);
  assert.equal(registered[0].descriptor.type, 'elasticsearch');
  assert.equal(registered[0].integrations['rosetta.dbt'], undefined);
  assert.ok(registered[0].integrations['rosetta.rosetta-cli']);
  assert.ok(handlers.has('elasticsearch:list-indices'));
});

test('the descriptor names Elasticsearch and its SQL rules', () => {
  assert.equal(descriptor.displayName, 'Elasticsearch');
  assert.deepEqual(descriptor.sql.rules, { quote: 'double', folding: 'none', limit: 'limit' });
  assert.deepEqual(descriptor.capabilities, { dbt: false });
  assert.ok(descriptor.aliases.includes('elastic'));
  assert.ok(!descriptor.aliases.includes('opensearch'));
});

test('the JDBC URL is jdbc:es:// with https:// for TLS and the API key from the keystore', () => {
  assert.equal(rosettaSupport.toJdbcUrl(conn(), refs), 'jdbc:es://localhost:9200/');
  assert.equal(rosettaSupport.toJdbcUrl(conn({ host: 'es.example.com', port: 443, ssl: true }), refs), 'jdbc:es://https://es.example.com:443/');
  assert.equal(
    rosettaSupport.toJdbcUrl(conn({ authType: 'apikey', apiKey: 'abc' }), refs),
    'jdbc:es://localhost:9200/?apiKey=${db-token-local}',
  );
  assert.ok(!rosettaSupport.toJdbcUrl(conn({ authType: 'apikey', apiKey: 'abc' }), refs).includes('abc'));
});

test('requests sign in with basic auth, an API key, or not at all', () => {
  const basic = requestOptions(conn(), 'GET', '/');
  assert.equal(basic.headers.Authorization, `Basic ${Buffer.from('elastic:pw').toString('base64')}`);
  assert.equal(basic.protocol, 'http:');
  const key = requestOptions(conn({ authType: 'apikey', apiKey: 'ZW5jb2RlZA==' }), 'GET', '/');
  assert.equal(key.headers.Authorization, 'ApiKey ZW5jb2RlZA==');
  const pair = requestOptions(conn({ authType: 'apikey', apiKey: 'id1:secret' }), 'GET', '/');
  assert.equal(pair.headers.Authorization, `ApiKey ${Buffer.from('id1:secret').toString('base64')}`);
  assert.equal(encodedApiKey(' abc '), 'abc');
  const none = requestOptions(conn({ authType: 'none' }), 'GET', '/');
  assert.equal(none.headers.Authorization, undefined);
  const tls = requestOptions(conn({ ssl: true, trustServerCertificate: true, host: 'https://es.local/' }), 'GET', '/');
  assert.equal(tls.protocol, 'https:');
  assert.equal(tls.hostname, 'es.local');
  assert.equal(tls.rejectUnauthorized, false);
  assert.equal(requestOptions(conn({ ssl: true }), 'GET', '/').rejectUnauthorized, true);
});

test('validate asks for the host, a valid port and the chosen sign-in', async () => {
  await validate(conn());
  await validate(conn({ authType: 'none', username: '' }));
  await assert.rejects(validate(conn({ host: ' ' })), /Host is required/);
  await assert.rejects(validate(conn({ port: 70000 })), /Port must be/);
  await assert.rejects(validate(conn({ username: '' })), /User is required/);
  await assert.rejects(validate(conn({ authType: 'apikey', apiKey: '' })), /API key is required/);
});

test('big whole numbers keep every digit', () => {
  assert.deepEqual(parseJson('{"a":9007199254740993,"b":-9007199254740995,"c":12,"d":1.5e300,"e":"9007199254740993 in text"}'), {
    a: '9007199254740993',
    b: '-9007199254740995',
    c: 12,
    d: 1.5e300,
    e: '9007199254740993 in text',
  });
  assert.deepEqual(parseJson('{"s":"a \\" 12345678901234567890","n":[18446744073709551615]}'), {
    s: 'a " 12345678901234567890',
    n: ['18446744073709551615'],
  });
});

test('Test Connection runs SELECT 1 through the SQL API', async () => {
  const requests = server(() => json({ columns: [{ name: 'ok', type: 'integer' }], rows: [[1]] }));
  assert.equal(await testConnection(conn()), true);
  assert.equal(requests[0].method, 'POST');
  assert.equal(requests[0].path, '/_sql?format=json');
  assert.equal(sqlBody(requests[0]).query, 'SELECT 1 AS ok');
});

test('a SQL query follows the cursor and keeps types', async () => {
  const requests = server((request) => {
    const body = sqlBody(request);
    if (body.query) {
      return json(
        '{"columns":[{"name":"id","type":"long"},{"name":"name","type":"keyword"},{"name":"at","type":"datetime"},{"name":"tags","type":"keyword"}],' +
          '"rows":[[1,"ada","2026-01-02T00:00:00.000Z",null]],"cursor":"c1"}',
      );
    }
    return json('{"rows":[[9007199254740993,"linus","2026-02-03T00:00:00.000Z",{"a":1}]]}');
  });
  const result = await query(conn(), 'SELECT id, name, at, tags FROM orders', {});
  assert.equal(result.success, true, result.error);
  assert.deepEqual(result.fields, [
    { name: 'id', type: 'long' },
    { name: 'name', type: 'keyword' },
    { name: 'at', type: 'datetime' },
    { name: 'tags', type: 'keyword' },
  ]);
  assert.deepEqual(result.data, [
    { id: 1, name: 'ada', at: '2026-01-02T00:00:00.000Z', tags: null },
    { id: '9007199254740993', name: 'linus', at: '2026-02-03T00:00:00.000Z', tags: '{"a":1}' },
  ]);
  assert.equal(requests.length, 2);
  assert.equal(sqlBody(requests[0]).fetch_size, 1000);
  assert.deepEqual(sqlBody(requests[1]), { cursor: 'c1' });
  assert.equal(requests[0].headers['Content-Type'], 'application/json');
  assert.equal(requests[0].headers['Content-Length'], Buffer.byteLength(requests[0].body));
});

test('several statements run one after another; the last one is shown', async () => {
  const requests = server((request) => json({ columns: [{ name: 'n', type: 'integer' }], rows: [[sqlBody(request).query.length]] }));
  const result = await query(conn(), "SELECT 1; -- one;\nSELECT 'a;b' AS \"x;y\";", {});
  assert.equal(requests.length, 2);
  assert.equal(sqlBody(requests[1]).query, "-- one;\nSELECT 'a;b' AS \"x;y\"");
  assert.equal(result.rowCount, 1);
  assert.deepEqual(splitStatements('SELECT 1;;  ; /* c */'), ['SELECT 1']);
});

test("Studio's notebook row cap is unwrapped: LIMIT on a plain SELECT, else rows cut while reading", () => {
  const wrap = (sql, n = 500) => `SELECT * FROM (\n${sql}\n) AS rs_result LIMIT ${n}`;
  assert.deepEqual(studioPaging(wrap('SELECT a FROM t ORDER BY a -- note')), { sql: 'SELECT a FROM t ORDER BY a -- note\nLIMIT 500', cap: 500 });
  assert.deepEqual(studioPaging(wrap('SELECT a FROM t LIMIT 5;')), { sql: 'SELECT a FROM t LIMIT 5', cap: 500 });
  assert.deepEqual(studioPaging(wrap('SELECT TOP 5 a FROM t')), { sql: 'SELECT TOP 5 a FROM t', cap: 500 });
  assert.deepEqual(studioPaging(wrap('SHOW TABLES', 10)), { sql: 'SHOW TABLES', cap: 10 });
  assert.deepEqual(studioPaging(wrap('GET /t/_search\n{"size": 50}', 7)), { sql: 'GET /t/_search\n{"size": 50}', cap: 7 });
  assert.deepEqual(studioPaging('SELECT 1'), { sql: 'SELECT 1', cap: null });
});

test('a capped result closes the cursor it did not read to the end', async () => {
  const requests = server((request) => {
    if (request.path === '/_sql/close') return json({ succeeded: true });
    const body = sqlBody(request);
    return json({ columns: body.query ? [{ name: 'n', type: 'integer' }] : undefined, rows: [[1], [2], [3]], cursor: 'more' });
  });
  const result = await query(conn(), 'SELECT * FROM (\nSHOW TABLES\n) AS rs_result LIMIT 5', {});
  assert.equal(result.rowCount, 5);
  assert.equal(sqlBody(requests[0]).fetch_size, 5);
  assert.equal(requests.at(-1).path, '/_sql/close');
  assert.deepEqual(sqlBody(requests.at(-1)), { cursor: 'more' });
});

test(`a result shows at most ${MAX_ROWS} rows`, async () => {
  const page = Array.from({ length: 1000 }, (_, i) => [i]);
  let pages = 0;
  server((request) => {
    if (request.path === '/_sql/close') return json({});
    pages += 1;
    return json({ columns: [{ name: 'n', type: 'integer' }], rows: page, cursor: 'c' });
  });
  const result = await query(conn(), 'SELECT n FROM big', {});
  assert.equal(result.rowCount, MAX_ROWS);
  assert.equal(pages, MAX_ROWS / 1000);
});

test('Dev Tools requests are parsed the way Kibana writes them', () => {
  assert.equal(isDevToolsRequest('# search\nGET /orders/_search'), true);
  assert.equal(isDevToolsRequest('SELECT 1'), false);
  assert.equal(isDevToolsRequest('get orders/_count'), true);
  assert.deepEqual(parseRequests('GET orders/_search\n{\n  "query": {"match_all": {}}\n}\n\n# next\nPOST /_count'), [
    { method: 'GET', path: '/orders/_search', body: '{\n  "query": {"match_all": {}}\n}', ndjson: false },
    { method: 'POST', path: '/_count', body: undefined, ndjson: false },
  ]);
  assert.deepEqual(parseRequests('POST orders/_bulk\n{"index":{}}\n\n{"id":1}\n'), [
    { method: 'POST', path: '/orders/_bulk', body: '{"index":{}}\n{"id":1}\n', ndjson: true },
  ]);
  assert.equal(parseRequests('GET _cat/indices')[0].path, '/_cat/indices?format=json');
  assert.equal(parseRequests('GET _cat/indices?v')[0].path, '/_cat/indices?v&format=json');
  assert.throws(() => parseRequests('GET /a/_search\n{nope'), /not JSON/);
  assert.throws(() => parseRequests('POST /a/_bulk\n{"index":{}}\n{bad'), /Line 2/);
});

test('reads run anywhere; writes only the common ones, on one index named in full', () => {
  const ok = [
    ['GET', '/logs-*/_search'],
    ['GET', '/_cluster/health'],
    ['HEAD', '/orders'],
    ['POST', '/logs-*,orders/_search'],
    ['POST', '/_sql?format=json'],
    ['POST', '/_query'],
    ['POST', '/orders/_count'],
    ['POST', '/_mget'],
    ['POST', '/_pit?keep_alive=1m'],
    ['DELETE', '/_pit'],
    ['PUT', '/orders'],
    ['PUT', '/orders/_mapping'],
    ['PUT', '/orders/_doc/1'],
    ['POST', '/orders/_doc'],
    ['POST', '/orders/_doc/1?refresh=true'],
    ['PUT', '/orders/_create/1'],
    ['POST', '/orders/_update/1'],
    ['POST', '/orders/_bulk'],
    ['POST', '/_bulk'],
    ['POST', '/orders/_update_by_query'],
    ['POST', '/orders/_delete_by_query'],
    ['POST', '/_aliases'],
    ['PUT', '/orders/_alias/current'],
    ['DELETE', '/orders/_doc/1'],
    ['DELETE', '/orders'],
    ['DELETE', '/orders/_alias/current'],
  ];
  ok.forEach(([method, path]) => assert.doesNotThrow(() => checkRequest(method, path), `${method} ${path}`));
  const refused = [
    ['DELETE', '/logs-*'],
    ['DELETE', '/a,b'],
    ['DELETE', '/_all'],
    ['DELETE', '/.security'],
    ['DELETE', '/%2A'],
    ['POST', '/logs-*/_delete_by_query'],
    ['PUT', '/_cluster/settings'],
    ['POST', '/_security/user/x'],
    ['DELETE', '/_snapshot/repo/s1'],
    ['POST', '/orders/_close'],
    ['POST', '/orders/_forcemerge'],
    ['POST', '/_reindex'],
    ['PUT', '/_ilm/policy/p'],
    ['POST', '/_license/start_trial'],
    ['DELETE', '/_index_template/t'],
  ];
  refused.forEach(([method, path]) => assert.throws(() => checkRequest(method, path), /not run from Studio|one index named in full/, `${method} ${path}`));
});

test('a search answers its hits as rows: _id, _index, _score, then _source fields', async () => {
  const requests = server(() =>
    json(
      '{"took":1,"hits":{"total":{"value":2},"hits":[' +
        '{"_index":"orders","_id":"1","_score":1.5,"_source":{"customer":"ada","amount":12.5,"address":{"city":"Skopje"}}},' +
        '{"_index":"orders","_id":"2","_score":0.5,"_source":{"customer":"linus","id":9007199254740993,"tags":["a","b"]}}]}}',
    ),
  );
  const result = await query(conn(), 'GET /orders/_search\n{"query": {"match": {"customer": "ada"}}}', {});
  assert.equal(result.success, true, result.error);
  assert.deepEqual(result.fields.map((f) => f.name), ['_id', '_index', '_score', 'customer', 'amount', 'address', 'id', 'tags']);
  assert.deepEqual(result.fields.slice(0, 3).map((f) => f.type), ['keyword', 'keyword', 'float']);
  assert.deepEqual(result.data[0], { _id: '1', _index: 'orders', _score: 1.5, customer: 'ada', amount: 12.5, address: '{"city":"Skopje"}', id: null, tags: null });
  assert.equal(result.data[1].id, '9007199254740993');
  assert.equal(result.data[1].tags, '["a","b"]');
  assert.equal(requests[0].method, 'GET');
  assert.equal(requests[0].body, '{"query": {"match": {"customer": "ada"}}}');
  assert.equal(requests[0].headers['Content-Length'], requests[0].body.length);
});

test('aggregations, counts, _cat lists and ES|QL answers become rows', () => {
  assert.deepEqual(
    answerTable({ hits: { hits: [] }, aggregations: { by_customer: { buckets: [{ key: 'ada', doc_count: 2, total: { value: 20 } }] } } }).data,
    [{ by_customer: 'ada', doc_count: 2, total: 20 }],
  );
  assert.deepEqual(
    answerTable({ hits: { hits: [] }, aggregations: { by_day: { buckets: [{ key: 1, key_as_string: '2026-01-01', doc_count: 3 }] } } }).data,
    [{ by_day: '2026-01-01', doc_count: 3 }],
  );
  assert.deepEqual(answerTable({ hits: { hits: [] }, aggregations: { mx: { value: 4 }, avg: { value: 2.5 } } }).data, [{ mx: 4, avg: 2.5 }]);
  assert.deepEqual(answerTable({ count: 7, _shards: { total: 1 } }).data, [{ count: 7, _shards: '{"total":1}' }]);
  assert.deepEqual(answerTable([{ index: 'a', 'docs.count': '1' }, { index: 'b', health: 'green' }]).fields.map((f) => f.name), ['index', 'docs.count', 'health']);
  assert.deepEqual(answerTable({ columns: [{ name: 'c', type: 'long' }], values: [[3]] }), { fields: [{ name: 'c', type: 'long' }], data: [{ c: 3 }] });
  assert.deepEqual(answerTable({ acknowledged: true }).data, [{ acknowledged: true }]);
});

test('a bulk request with failed actions is an error; several requests show the last answer', async () => {
  const requests = server((request) => {
    if (/_bulk/.test(request.path)) {
      return json({ errors: true, items: [{ index: { status: 201 } }, { index: { status: 400, error: { type: 'x', reason: 'bad field' } } }] });
    }
    return json({ acknowledged: true });
  });
  const failed = await query(conn(), 'POST /orders/_bulk\n{"index":{}}\n{"a":1}\n{"index":{}}\n{"a":"x"}', {});
  assert.equal(failed.success, false);
  assert.match(failed.error, /1 of 2 bulk actions failed: bad field/);
  assert.equal(requests[0].headers['Content-Type'], 'application/x-ndjson');
  const many = await query(conn(), 'PUT /orders\n{"mappings":{}}\n\nGET /orders', {});
  assert.equal(many.success, true);
  assert.equal(requests.length, 3);
  const refused = await query(conn(), 'DELETE /orders-*', {});
  assert.equal(refused.success, false);
  assert.match(refused.error, /one index named in full/);
  assert.equal(requests.length, 3);
});

test('errors read the way Elasticsearch words them', async () => {
  server((request) => {
    if (/_sql/.test(request.path)) {
      return json({ error: { root_cause: [{ type: 'verification_exception', reason: 'Found 1 problem\nline 1:15: Unknown index [nope]' }], type: 'verification_exception', reason: 'Found 1 problem\nline 1:15: Unknown index [nope]' }, status: 400 }, 400);
    }
    return json({ error: { type: 'search_phase_execution_exception', reason: 'all shards failed', failed_shards: [{ reason: { type: 'query_shard_exception', reason: 'failed to create query: For input string: "x"' } }] }, status: 400 }, 400);
  });
  assert.deepEqual(await query(conn(), 'SELECT * FROM nope', {}), { success: false, error: 'Found 1 problem\nline 1:15: Unknown index [nope]' });
  assert.match((await query(conn(), 'GET /orders/_search\n{}', {})).error, /failed to create query/);

  server(() => json({ error: { type: 'security_exception', reason: 'missing authentication credentials' }, status: 401 }, 401));
  await assert.rejects(testConnection(conn()), /sign-in was not accepted/);
  server(() => json({ error: 'no handler found for uri [/_sql?format=json] and method [POST]' }, 405));
  await assert.rejects(testConnection(conn()), /no Elasticsearch SQL API/);
  server(() => json('<html>gateway</html>', 502));
  assert.match((await query(conn(), 'SELECT 1', {})).error, /HTTP 502: <html>gateway/);

  assert.match(messageOf({ code: 'ECONNREFUSED', address: '127.0.0.1', port: 9200 }), /Nothing answers at 127.0.0.1:9200/);
  assert.match(messageOf({ code: 'ECONNRESET', message: 'socket hang up' }), /Use HTTPS/);
  assert.match(messageOf(new Error('self-signed certificate in certificate chain')), /Trust the server certificate/);
  assert.match(messageOf(new Error('current license is non-compliant for [jdbc]')), /licence/);
});

test('Stop cancels the task that carries our X-Opaque-Id, then drops the request', async () => {
  hooks.newId = () => 'rosetta-studio-test-1';
  const requests = server((request) => {
    if (request.path.startsWith('/_tasks?')) {
      return json({
        tasks: [
          { node: 'n1', id: 7, action: 'indices:data/read/sql', headers: { 'X-Opaque-Id': 'rosetta-studio-test-1' } },
          { node: 'n1', id: 8, action: 'indices:data/read/search', parent_task_id: 'n1:7', headers: { 'X-Opaque-Id': 'rosetta-studio-test-1' } },
          { node: 'n1', id: 9, action: 'indices:data/read/sql', headers: { 'X-Opaque-Id': 'someone-else' } },
        ],
      });
    }
    return json({ acknowledged: true });
  });
  let cancel = null;
  const running = query(conn(), 'SELECT WAIT FROM orders', { onCancelable: (fn) => (cancel = fn) });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(typeof cancel, 'function');
  assert.equal(requests[0].headers['X-Opaque-Id'], 'rosetta-studio-test-1');
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  assert.deepEqual(
    requests.filter((r) => r.path.endsWith('/_cancel')).map((r) => [r.method, r.path]),
    [['POST', `/_tasks/${encodeURIComponent('n1:7')}/_cancel`]],
  );
  assert.equal(requests[0].signal.aborted, true);
});

test('a task cancelled on the server also reads as Query cancelled, and Stop works without task rights', async () => {
  server(() => json({ error: { root_cause: [{ type: 'task_cancelled_exception', reason: 'task cancelled [by user request]' }], type: 'search_phase_execution_exception', reason: 'all shards failed' }, status: 400 }, 400));
  assert.deepEqual(await query(conn(), 'SELECT 1', {}), { success: false, error: 'Query cancelled' });

  server((request) => (request.path.startsWith('/_tasks') ? json({ error: { type: 'security_exception', reason: 'no' } }, 403) : json({})));
  let cancel = null;
  const running = query(conn(), 'GET /orders/_search\n{"q":"WAIT"}', { onCancelable: (fn) => (cancel = fn) });
  await new Promise((resolve) => setImmediate(resolve));
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
});

const resolved = {
  indices: [
    { name: 'orders', aliases: ['current'], attributes: ['open'] },
    { name: '.kibana_1', attributes: ['open', 'hidden', 'system'] },
    { name: 'archive', attributes: ['open'] },
  ],
  aliases: [{ name: 'current', indices: ['orders', 'archive'] }, { name: '.hidden-alias', indices: ['orders'] }],
  data_streams: [{ name: 'logs-app', backing_indices: ['.ds-logs-app-000001'], timestamp_field: '@timestamp' }],
};
const mappings = {
  orders: {
    mappings: {
      properties: {
        id: { type: 'long' },
        customer: { type: 'text', fields: { keyword: { type: 'keyword', ignore_above: 256 } } },
        address: { properties: { city: { type: 'keyword' }, geo: { type: 'geo_point' } } },
        lines: { type: 'nested', properties: { sku: { type: 'keyword' } } },
      },
      runtime: { day: { type: 'keyword' } },
    },
  },
  archive: { mappings: { properties: { id: { type: 'keyword' }, note: { type: 'text' } } } },
  '.ds-logs-app-000001': { mappings: { properties: { '@timestamp': { type: 'date' }, message: { type: 'match_only_text' } } } },
};

test('mappings flatten to dot paths with multi-fields, nested and runtime fields', () => {
  assert.deepEqual(mappingColumns(mappings.orders.mappings), [
    { name: 'id', type: 'long' },
    { name: 'customer', type: 'text' },
    { name: 'customer.keyword', type: 'keyword' },
    { name: 'address.city', type: 'keyword' },
    { name: 'address.geo', type: 'geo_point' },
    { name: 'lines', type: 'nested' },
    { name: 'lines.sku', type: 'keyword' },
    { name: 'day', type: 'keyword' },
  ]);
  assert.deepEqual(mappingColumns(undefined), []);
});

test('the Data tree shows indices as tables, aliases and data streams as views, without dot names', async () => {
  const requests = server((request) => {
    if (request.path.startsWith('/_resolve/index/')) return json(resolved);
    if (request.path === '/_sql?format=json') return json({ columns: [{ name: 'DATABASE()', type: 'keyword' }], rows: [['docker-cluster']] });
    if (request.path.includes('/_mapping')) return json(mappings);
    return json({}, 404);
  });
  const { tables } = await extractSchema(conn());
  assert.deepEqual(tables.map((t) => [t.schema, t.name, t.type, t.columns.length]), [
    ['docker-cluster', 'orders', 'TABLE', 8],
    ['docker-cluster', 'archive', 'TABLE', 2],
    ['docker-cluster', 'current', 'VIEW', 9],
    ['docker-cluster', 'logs-app', 'VIEW', 2],
  ]);
  const current = tables.find((t) => t.name === 'current');
  assert.equal(current.columns.find((c) => c.name === 'id').typeName, 'long');
  assert.equal(current.columns.find((c) => c.name === 'note').ordinalPosition, 9);
  const mappingRequest = requests.find((r) => r.path.includes('/_mapping'));
  assert.equal(mappingRequest.path, '/orders,archive,current,logs-app/_mapping?expand_wildcards=open,hidden');
});

test('the index list leaves out dot names and backing indices', async () => {
  server(() => json({ ...resolved, indices: [...resolved.indices, { name: 'x-backing', data_stream: 'logs-app' }] }));
  assert.deepEqual(await listIndices(conn()), ['archive', 'current', 'logs-app', 'orders']);
  await assert.rejects(listIndices(conn({ host: '' })), /Host is required/);
});

test('sameTarget, nameHint and the agent hint', () => {
  assert.equal(sameTarget(conn(), conn({ host: 'LOCALHOST', username: 'other' })), true);
  assert.equal(sameTarget(conn(), conn({ port: 9201 })), false);
  assert.equal(nameHint(conn({ host: 'my-deployment.es.us-east-1.aws.elastic.cloud' })), 'my-deployment');
  const hint = agentHint();
  ['Elasticsearch SQL', 'MATCH(', 'QUERY(', 'no joins', 'LIMIT', 'GET /my-index/_search', '"double" quotes'].forEach((part) =>
    assert.ok(hint.includes(part), part),
  );
});
