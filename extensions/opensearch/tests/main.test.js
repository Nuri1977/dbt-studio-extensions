// The main half against a stand-in for OpenSearch's REST API: what Studio is
// given, the JDBC URL, sign-in headers, SQL and PPL through their plugins,
// EXPLAIN, Dev Tools requests and which of them run, the Data tree, Stop and
// errors.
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
  reasonOf,
  parseJson,
  answerTable,
  mappingColumns,
  splitStatements,
  stripComments,
  classify,
  isPpl,
  studioPaging,
  isDevToolsRequest,
  parseRequests,
  checkRequest,
  requestOptions,
  MAX_ROWS,
  hooks,
  setTransport,
} = extension.internals;

const conn = (extra = {}) => ({
  type: 'opensearch',
  name: 'local',
  host: 'localhost',
  port: 9200,
  ssl: false,
  authType: 'basic',
  username: 'admin',
  password: 'pw',
  ...extra,
});

const json = (value, status = 200) => ({ status, headers: {}, body: typeof value === 'string' ? value : JSON.stringify(value) });
const root = { name: 'node-1', cluster_name: 'docker-cluster', version: { distribution: 'opensearch', number: '2.19.9' }, tagline: 'The OpenSearch Project: https://opensearch.org/' };
const jdbc = (schema, datarows) => ({ schema, datarows, total: datarows.length, size: datarows.length, status: 200 });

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
const queryOf = (request) => JSON.parse(request.body).query;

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
  assert.equal(registered[0].descriptor.type, 'opensearch');
  assert.equal(registered[0].integrations['rosetta.dbt'], undefined);
  assert.ok(registered[0].integrations['rosetta.rosetta-cli']);
  assert.ok(handlers.has('opensearch:list-indices'));
});

test('the descriptor names OpenSearch, backtick quoting and no dbt', () => {
  assert.equal(descriptor.displayName, 'OpenSearch');
  assert.deepEqual(descriptor.sql.rules, { quote: 'backtick', folding: 'none', limit: 'limit' });
  assert.deepEqual(descriptor.capabilities, { dbt: false });
  assert.ok(!descriptor.aliases.includes('elasticsearch'));
});

test('the JDBC URL is jdbc:opensearch:// with https:// for TLS and no secret in it', () => {
  assert.equal(rosettaSupport.toJdbcUrl(conn()), 'jdbc:opensearch://localhost:9200');
  assert.equal(rosettaSupport.toJdbcUrl(conn({ host: 'https://search.example.com/', port: 443, ssl: true })), 'jdbc:opensearch://https://search.example.com:443');
  assert.ok(!rosettaSupport.toJdbcUrl(conn()).includes('pw'));
});

test('requests sign in with basic auth or not at all, over HTTP or HTTPS', () => {
  const basic = requestOptions(conn(), 'GET', '/');
  assert.equal(basic.headers.Authorization, `Basic ${Buffer.from('admin:pw').toString('base64')}`);
  assert.equal(basic.protocol, 'http:');
  assert.match(basic.headers['User-Agent'], /opensearch\/0\.1\.0/);
  assert.equal(requestOptions(conn({ authType: 'none' }), 'GET', '/').headers.Authorization, undefined);
  assert.equal(requestOptions(conn({ authType: 'apikey' }), 'GET', '/').headers.Authorization, undefined);
  const tls = requestOptions(conn({ ssl: true, trustServerCertificate: true, host: 'https://os.local/' }), 'GET', '/');
  assert.equal(tls.protocol, 'https:');
  assert.equal(tls.hostname, 'os.local');
  assert.equal(tls.servername, 'os.local');
  assert.equal(tls.rejectUnauthorized, false);
  assert.equal(requestOptions(conn({ ssl: true }), 'GET', '/').rejectUnauthorized, true);
});

test('validate asks for the host, a valid port and the user of a basic sign-in', async () => {
  await validate(conn());
  await validate(conn({ authType: 'none', username: '' }));
  await assert.rejects(validate(conn({ host: ' ' })), /Host is required/);
  await assert.rejects(validate(conn({ port: 70000 })), /Port must be/);
  await assert.rejects(validate(conn({ port: 'abc' })), /Port must be/);
  await assert.rejects(validate(conn({ username: '' })), /User is required/);
});

test('big whole numbers keep every digit', () => {
  assert.deepEqual(parseJson('{"a":9007199254740993,"b":-9007199254740995,"c":12,"d":1.5e300,"e":"9007199254740993 in text"}'), {
    a: '9007199254740993',
    b: '-9007199254740995',
    c: 12,
    d: 1.5e300,
    e: '9007199254740993 in text',
  });
});

test('Test Connection checks GET / and runs SELECT 1 through the SQL plugin', async () => {
  const requests = server((request) => (request.path === '/' ? json(root) : json(jdbc([{ name: '1', alias: 'ok', type: 'integer' }], [[1]]))));
  assert.equal(await testConnection(conn()), true);
  assert.deepEqual(requests.map((r) => [r.method, r.path]), [['GET', '/'], ['POST', '/_plugins/_sql?format=jdbc']]);
  assert.equal(queryOf(requests[1]), 'SELECT 1 AS ok');
});

test('Test Connection tells an Elasticsearch server and a missing SQL plugin apart', async () => {
  server(() => json({ cluster_name: 'es', version: { number: '8.17.0', build_flavor: 'default' }, tagline: 'You Know, for Search' }));
  await assert.rejects(testConnection(conn()), /Elasticsearch 8\.17\.0, not OpenSearch/);
  server((request) => (request.path === '/' ? json(root) : json({ error: 'no handler found for uri [/_plugins/_sql?format=jdbc] and method [POST]' }, 400)));
  await assert.rejects(testConnection(conn()), /no SQL plugin/);
  server(() => json({ error: { type: 'security_exception', reason: 'Unauthorized' } }, 401));
  await assert.rejects(testConnection(conn()), /sign-in was not accepted/);
});

test('a SQL query shows aliases as column names and keeps types', async () => {
  const requests = server(() =>
    json(
      '{"schema":[{"name":"carrier","type":"keyword"},{"name":"COUNT(*)","alias":"n","type":"integer"},{"name":"big","type":"long"},{"name":"obj","type":"object"}],' +
        '"datarows":[["UA",2,9007199254740993,{"a":1}],["AA",1,null,null]],"total":2,"size":2,"status":200}',
    ),
  );
  const result = await query(conn(), 'SELECT carrier, COUNT(*) AS n, big, obj FROM flights GROUP BY carrier, big, obj', {});
  assert.equal(result.success, true, result.error);
  assert.deepEqual(result.fields, [
    { name: 'carrier', type: 'keyword' },
    { name: 'n', type: 'integer' },
    { name: 'big', type: 'long' },
    { name: 'obj', type: 'object' },
  ]);
  assert.deepEqual(result.data[0], { carrier: 'UA', n: 2, big: '9007199254740993', obj: '{"a":1}' });
  assert.equal(result.rowCount, 2);
  assert.equal(requests[0].path, '/_plugins/_sql?format=jdbc');
  assert.equal(requests[0].headers['Content-Type'], 'application/json');
  assert.equal(requests[0].headers['Content-Length'], Buffer.byteLength(requests[0].body));
});

test('repeated column names get a suffix', async () => {
  server(() => json(jdbc([{ name: '1', type: 'integer' }, { name: '1', type: 'integer' }], [[1, 1]])));
  const result = await query(conn(), 'SELECT 1, 1', {});
  assert.deepEqual(result.fields.map((f) => f.name), ['1', '1_2']);
});

test('PPL statements go to the PPL plugin without comments', async () => {
  const requests = server(() => json(jdbc([{ name: 'id', type: 'integer' }, { name: 'carrier', type: 'string' }], [[8, 'UA']])));
  const result = await query(conn(), '-- the late ones\nsource=flights | where dep_delay > 10 /* inline */ | fields id, carrier', {});
  assert.equal(result.success, true, result.error);
  assert.deepEqual(result.data, [{ id: 8, carrier: 'UA' }]);
  assert.equal(requests[0].path, '/_plugins/_ppl?format=jdbc');
  assert.equal(queryOf(requests[0]), 'source=flights | where dep_delay > 10   | fields id, carrier');
});

test('a statement is SQL or PPL by how it starts', () => {
  assert.equal(isPpl('source=flights | head 5'), true);
  assert.equal(isPpl('search source = flights'), true);
  assert.equal(isPpl('  -- c\n describe flights'), true);
  assert.equal(isPpl('show datasources'), true);
  assert.equal(isPpl('DESCRIBE TABLES LIKE flights'), false);
  assert.equal(isPpl('SHOW TABLES LIKE %'), false);
  assert.equal(isPpl("SELECT 'source=x'"), false);
  assert.deepEqual(classify('EXPLAIN source=flights | head 1'), { language: 'ppl', explain: true, text: 'source=flights | head 1' });
  assert.deepEqual(classify('-- c\nSELECT 1'), { language: 'sql', explain: false, text: '-- c\nSELECT 1' });
  assert.equal(stripComments("SELECT '--not a comment' /* x */ -- y\n, `a--b`"), "SELECT '--not a comment'   \n, `a--b`");
});

test('EXPLAIN shows the plan of a SQL or PPL statement as one row', async () => {
  const requests = server(() => json({ root: { name: 'ProjectOperator', children: [] } }));
  const sql = await query(conn(), 'EXPLAIN SELECT carrier FROM flights', {});
  assert.equal(sql.success, true, sql.error);
  assert.deepEqual(sql.fields, [{ name: 'plan', type: 'json' }]);
  assert.match(sql.data[0].plan, /ProjectOperator/);
  await query(conn(), 'explain source=flights | head 1', {});
  assert.deepEqual(requests.map((r) => [r.path, queryOf(r)]), [
    ['/_plugins/_sql/_explain', 'SELECT carrier FROM flights'],
    ['/_plugins/_ppl/_explain', 'source=flights | head 1'],
  ]);
});

test('several statements run one after another, SQL and PPL mixed; the last one is shown', async () => {
  const requests = server((request) => json(jdbc([{ name: 'n', type: 'integer' }], [[queryOf(request).length]])));
  const result = await query(conn(), "SELECT 1; -- one;\nSELECT 'a;b' AS `x;y`;\nsource=flights | head 1;", {});
  assert.equal(requests.length, 3);
  assert.equal(queryOf(requests[1]), "-- one;\nSELECT 'a;b' AS `x;y`");
  assert.equal(requests[2].path, '/_plugins/_ppl?format=jdbc');
  assert.equal(result.rowCount, 1);
  assert.deepEqual(splitStatements('SELECT 1;;  ; /* c */'), ['SELECT 1']);
});

test("Studio's notebook row cap is unwrapped: LIMIT for SQL, | head for PPL, else rows cut", () => {
  const wrap = (sql, n = 500) => `SELECT * FROM (\n${sql}\n) AS rs_result LIMIT ${n}`;
  assert.deepEqual(studioPaging(wrap('SELECT a FROM t ORDER BY a -- note')), { sql: 'SELECT a FROM t ORDER BY a -- note\nLIMIT 500', cap: 500 });
  assert.deepEqual(studioPaging(wrap('SELECT a FROM t LIMIT 5;')), { sql: 'SELECT a FROM t LIMIT 5', cap: 500 });
  assert.deepEqual(studioPaging(wrap('SHOW TABLES LIKE %', 10)), { sql: 'SHOW TABLES LIKE %', cap: 10 });
  assert.deepEqual(studioPaging(wrap('-- ppl\nsource=t | where a > 1;', 20)), { sql: 'source=t | where a > 1\n| head 20', cap: 20 });
  assert.deepEqual(studioPaging(wrap('describe t', 20)), { sql: 'describe t', cap: 20 });
  assert.deepEqual(studioPaging(wrap('EXPLAIN SELECT 1', 20)), { sql: 'EXPLAIN SELECT 1', cap: 20 });
  assert.deepEqual(studioPaging(wrap('GET /t/_search\n{"size": 50}', 7)), { sql: 'GET /t/_search\n{"size": 50}', cap: 7 });
  assert.deepEqual(studioPaging('SELECT 1'), { sql: 'SELECT 1', cap: null });
});

test(`a capped notebook cell, and any result, shows at most ${MAX_ROWS} rows`, async () => {
  const many = Array.from({ length: MAX_ROWS + 5 }, (_, i) => [i]);
  server(() => json(jdbc([{ name: 'n', type: 'integer' }], many)));
  assert.equal((await query(conn(), 'SELECT n FROM big', {})).rowCount, MAX_ROWS);
  assert.equal((await query(conn(), 'SELECT * FROM (\nSHOW TABLES LIKE %\n) AS rs_result LIMIT 5', {})).rowCount, 5);
});

test('Dev Tools requests are parsed the way the Dev Tools console writes them', () => {
  assert.equal(isDevToolsRequest('# search\nGET /orders/_search'), true);
  assert.equal(isDevToolsRequest('SELECT 1'), false);
  assert.equal(isDevToolsRequest('source=orders'), false);
  assert.deepEqual(parseRequests('GET orders/_search\n{\n  "query": {"match_all": {}}\n}\n\n# next\nPOST /_count'), [
    { method: 'GET', path: '/orders/_search', body: '{\n  "query": {"match_all": {}}\n}', ndjson: false },
    { method: 'POST', path: '/_count', body: undefined, ndjson: false },
  ]);
  assert.deepEqual(parseRequests('POST orders/_bulk\n{"index":{}}\n\n{"id":1}\n'), [
    { method: 'POST', path: '/orders/_bulk', body: '{"index":{}}\n{"id":1}\n', ndjson: true },
  ]);
  assert.equal(parseRequests('GET _cat/indices?v')[0].path, '/_cat/indices?v&format=json');
  assert.throws(() => parseRequests('GET /a/_search\n{nope'), /not JSON/);
});

test('reads and plugin queries run anywhere; writes only the common ones, on one index named in full', () => {
  const ok = [
    ['GET', '/logs-*/_search'],
    ['POST', '/logs-*,orders/_search'],
    ['POST', '/_plugins/_sql?format=jdbc'],
    ['POST', '/_plugins/_ppl'],
    ['POST', '/_plugins/_sql/_explain'],
    ['POST', '/_plugins/_sql/close'],
    ['POST', '/_plugins/_asynchronous_search'],
    ['POST', '/orders/_count'],
    ['PUT', '/orders'],
    ['PUT', '/orders/_doc/1'],
    ['POST', '/orders/_bulk'],
    ['POST', '/_bulk'],
    ['POST', '/_aliases'],
    ['DELETE', '/orders/_doc/1'],
    ['DELETE', '/orders'],
  ];
  ok.forEach(([method, path]) => assert.doesNotThrow(() => checkRequest(method, path), `${method} ${path}`));
  const refused = [
    ['DELETE', '/logs-*'],
    ['DELETE', '/a,b'],
    ['DELETE', '/_all'],
    ['DELETE', '/.opendistro_security'],
    ['POST', '/logs-*/_delete_by_query'],
    ['PUT', '/_cluster/settings'],
    ['PUT', '/_plugins/_security/api/internalusers/x'],
    ['POST', '/_plugins/_ml/models/_register'],
    ['DELETE', '/_plugins/_sql/settings'],
    ['POST', '/_reindex'],
    ['POST', '/orders/_close'],
  ];
  refused.forEach(([method, path]) => assert.throws(() => checkRequest(method, path), /not run from Studio|one index named in full/, `${method} ${path}`));
});

test('a search answers its hits as rows: _id, _index, _score, then _source fields', async () => {
  server(() =>
    json(
      '{"took":1,"hits":{"total":{"value":2},"hits":[' +
        '{"_index":"flights","_id":"1","_score":1.5,"_source":{"carrier":"AA","route":{"from":"JFK"}}},' +
        '{"_index":"flights","_id":"2","_score":0.5,"_source":{"carrier":"DL","id":9007199254740993}}]}}',
    ),
  );
  const result = await query(conn(), 'GET /flights/_search\n{"query": {"match_all": {}}}', {});
  assert.equal(result.success, true, result.error);
  assert.deepEqual(result.fields.map((f) => f.name), ['_id', '_index', '_score', 'carrier', 'route', 'id']);
  assert.deepEqual(result.data[0], { _id: '1', _index: 'flights', _score: 1.5, carrier: 'AA', route: '{"from":"JFK"}', id: null });
  assert.equal(result.data[1].id, '9007199254740993');
});

test('aggregations and counts become rows; a failed bulk action is an error', async () => {
  assert.deepEqual(
    answerTable({ hits: { hits: [] }, aggregations: { by_carrier: { buckets: [{ key: 'UA', doc_count: 2, avg: { value: 54 } }] } } }).data,
    [{ by_carrier: 'UA', doc_count: 2, avg: 54 }],
  );
  assert.deepEqual(answerTable({ count: 8, _shards: { total: 1 } }).data, [{ count: 8, _shards: '{"total":1}' }]);
  server(() => json({ errors: true, items: [{ index: { status: 201 } }, { index: { status: 400, error: { type: 'x', reason: 'bad field' } } }] }));
  const failed = await query(conn(), 'POST /flights/_bulk\n{"index":{}}\n{"a":1}\n{"index":{}}\n{"a":"x"}', {});
  assert.equal(failed.success, false);
  assert.match(failed.error, /1 of 2 bulk actions failed: bad field/);
});

test('plugin errors read as their specific reason, or the details of a general one', async () => {
  assert.equal(
    reasonOf({ reason: 'Error occurred in OpenSearch engine: no such index [nosuch]', details: '[nosuch] IndexNotFoundException[no such index [nosuch]]\nFor more details, please send request for Json format to see the raw response from OpenSearch engine.', type: 'IndexNotFoundException' }),
    'no such index [nosuch]',
  );
  assert.equal(
    reasonOf({ reason: 'Invalid SQL query', details: 'Query must start with SELECT, DELETE, SHOW or DESCRIBE: SELEC x', type: 'SyntaxCheckException' }),
    'Invalid SQL query: Query must start with SELECT, DELETE, SHOW or DESCRIBE: SELEC x',
  );
  assert.equal(reasonOf({ reason: 'all shards failed', details: 'Shard[0]: oops' }), 'Shard[0]: oops');
  assert.equal(
    reasonOf({ type: 'search_phase_execution_exception', reason: 'all shards failed', failed_shards: [{ reason: { type: 'q', reason: 'failed to create query' } }] }),
    'failed to create query',
  );
  server(() => json({ error: { reason: 'Invalid Query', details: 'Failed to parse query due to offending symbol [wher]', type: 'SyntaxCheckException' }, status: 400 }, 400));
  assert.deepEqual(await query(conn(), 'source=flights | wher x', {}), { success: false, error: 'Invalid Query: Failed to parse query due to offending symbol [wher]' });
  server(() => json('<html>gateway</html>', 502));
  assert.match((await query(conn(), 'SELECT 1', {})).error, /HTTP 502: <html>gateway/);
});

test('connection errors say what to check', () => {
  assert.match(messageOf({ code: 'ECONNREFUSED', address: '127.0.0.1', port: 9200 }), /Nothing answers at 127.0.0.1:9200/);
  assert.match(messageOf({ code: 'ECONNRESET', message: 'socket hang up' }), /Use HTTPS/);
  assert.match(messageOf(new Error('self-signed certificate in certificate chain')), /Trust the server certificate/);
  assert.match(messageOf(new Error('no permissions for [cluster:admin/opensearch/ppl] and User [name=reader]')), /sql_full_access/);
  assert.match(messageOf({ code: 'ENOTFOUND', hostname: 'nope.local' }), /nope\.local was not found/);
});

test('Stop cancels the task that carries our X-Opaque-Id, then drops the request', async () => {
  hooks.newId = () => 'rosetta-studio-test-1';
  const requests = server((request) => {
    if (request.path.startsWith('/_tasks?')) {
      return json({
        tasks: [
          { node: 'n1', id: 7, action: 'indices:data/read/search', headers: { 'X-Opaque-Id': 'rosetta-studio-test-1' } },
          { node: 'n1', id: 8, action: 'indices:data/read/search[phase/query]', parent_task_id: 'n1:7', headers: { 'X-Opaque-Id': 'rosetta-studio-test-1' } },
          { node: 'n1', id: 9, action: 'indices:data/read/search', headers: { 'X-Opaque-Id': 'someone-else' } },
        ],
      });
    }
    return json({ acknowledged: true });
  });
  let cancel = null;
  const running = query(conn(), "SELECT 'WAIT' FROM flights", { onCancelable: (fn) => (cancel = fn) });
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

test('a task the plugin reports cancelled reads as Query cancelled, and Stop works without task rights', async () => {
  server(() => json({ error: { reason: 'Error occurred in OpenSearch engine: all shards failed', details: 'Shard[0]: TaskCancelledException[cancelled task with reason: by user request]', type: 'SearchPhaseExecutionException' }, status: 500 }, 500));
  assert.deepEqual(await query(conn(), 'SELECT 1', {}), { success: false, error: 'Query cancelled' });

  server((request) => (request.path.startsWith('/_tasks') ? json({ error: { type: 'security_exception', reason: 'no' } }, 403) : json({})));
  let cancel = null;
  const running = query(conn(), "source=flights | where carrier = 'WAIT'", { onCancelable: (fn) => (cancel = fn) });
  await new Promise((resolve) => setImmediate(resolve));
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
});

const resolved = {
  indices: [
    { name: 'flights', aliases: ['current'], attributes: ['open'] },
    { name: '.opendistro_security', attributes: ['open', 'hidden'] },
    { name: 'top_queries-2026.12.17-19079', attributes: ['open'] },
    { name: 'archive', attributes: ['open'] },
  ],
  aliases: [{ name: 'current', indices: ['flights', 'archive'] }],
  data_streams: [{ name: 'logs-app', backing_indices: ['.ds-logs-app-000001'], timestamp_field: '@timestamp' }],
};
const mappings = {
  flights: {
    mappings: {
      properties: {
        id: { type: 'integer' },
        carrier: { type: 'text', fields: { keyword: { type: 'keyword' } } },
        route: { properties: { from: { type: 'keyword' } } },
      },
    },
  },
  archive: { mappings: { properties: { id: { type: 'keyword' }, note: { type: 'text' } } } },
  '.ds-logs-app-000001': { mappings: { properties: { '@timestamp': { type: 'date' }, message: { type: 'text' } } } },
};

test('mappings flatten to dot paths, without the multi-fields SQL cannot name', () => {
  assert.deepEqual(mappingColumns(mappings.flights.mappings), [
    { name: 'id', type: 'integer' },
    { name: 'carrier', type: 'text' },
    { name: 'route.from', type: 'keyword' },
  ]);
  assert.deepEqual(mappingColumns(undefined), []);
});

test('the Data tree shows indices as tables, aliases and data streams as views, under the cluster name', async () => {
  const requests = server((request) => {
    if (request.path.startsWith('/_resolve/index/')) return json(resolved);
    if (request.path === '/') return json(root);
    if (request.path.includes('/_mapping')) return json(mappings);
    return json({}, 404);
  });
  const { tables } = await extractSchema(conn());
  assert.deepEqual(tables.map((t) => [t.schema, t.name, t.type, t.columns.length]), [
    ['docker-cluster', 'flights', 'TABLE', 3],
    ['docker-cluster', 'archive', 'TABLE', 2],
    ['docker-cluster', 'current', 'VIEW', 4],
    ['docker-cluster', 'logs-app', 'VIEW', 2],
  ]);
  const current = tables.find((t) => t.name === 'current');
  assert.equal(current.columns.find((c) => c.name === 'id').typeName, 'integer');
  const mappingRequest = requests.find((r) => r.path.includes('/_mapping'));
  assert.equal(mappingRequest.path, '/flights,archive,current,logs-app/_mapping?expand_wildcards=open,hidden');
});

test('the index list leaves out dot names, plugin indices and backing indices', async () => {
  server(() => json({ ...resolved, indices: [...resolved.indices, { name: 'x-backing', data_stream: 'logs-app' }] }));
  assert.deepEqual(await listIndices(conn()), ['archive', 'current', 'flights', 'logs-app']);
  await assert.rejects(listIndices(conn({ host: '' })), /Host is required/);
});

test('sameTarget, nameHint and the agent hint', () => {
  assert.equal(sameTarget(conn(), conn({ host: 'LOCALHOST', username: 'other' })), true);
  assert.equal(sameTarget(conn(), conn({ port: 9201 })), false);
  assert.equal(sameTarget(conn(), conn({ ssl: true })), false);
  assert.equal(nameHint(conn({ host: 'search-logs.eu-west-1.es.amazonaws.com' })), 'search-logs');
  const hint = agentHint();
  ['OpenSearch SQL', 'PPL', 'source=', 'MATCH(', '`backticks`', 'LIMIT', 'GET /my-index/_search', 'EXPLAIN'].forEach((part) =>
    assert.ok(hint.includes(part), part),
  );
});
