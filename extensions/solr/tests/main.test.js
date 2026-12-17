// The main half against a stand-in for Solr's HTTP API: what Studio is
// given, the JDBC URL, sign-in headers, Solr SQL through /sql, requests and
// which of them run, the Data tree, Stop and errors.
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
  listCollections,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  sqlErrorText,
  cleanJava,
  parseJson,
  answerTable,
  splitStatements,
  studioPaging,
  withLimit,
  fromCollection,
  isRequest,
  parseRequests,
  checkRequest,
  requestedFields,
  requestOptions,
  basePathOf,
  MAX_ROWS,
  setTransport,
} = extension.internals;

const conn = (extra = {}) => ({
  type: 'solr',
  name: 'local',
  host: 'localhost',
  port: 8983,
  ssl: false,
  authType: 'none',
  ...extra,
});

const json = (value, status = 200) => ({ status, headers: {}, body: typeof value === 'string' ? value : JSON.stringify(value) });
const systemInfo = (mode = 'solrcloud') => ({ mode, lucene: { 'solr-spec-version': '9.11.0' } });
const resultSet = (...docs) => ({ 'result-set': { docs: [...docs, { EOF: true, RESPONSE_TIME: 3 }] } });
const flightsSchema = {
  schema: {
    uniqueKey: 'id',
    fields: [
      { name: '_version_', type: 'plong' },
      { name: 'id', type: 'string', required: true },
      { name: 'carrier', type: 'string' },
      { name: 'dep_delay', type: 'pint' },
      { name: 'tags', type: 'string', multiValued: true },
    ],
  },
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
const stmtOf = (request) => new URLSearchParams(request.body).get('stmt');

// A SolrCloud server with the flights collection.
const cloud = (sqlAnswer) =>
  server((request) => {
    if (request.path.startsWith('/solr/admin/info/system')) return json(systemInfo());
    if (request.path.startsWith('/solr/admin/collections?action=LIST&')) return json({ collections: ['flights', 'orders'] });
    if (request.path.startsWith('/solr/admin/collections?action=LISTALIASES')) return json({ aliases: { recent: 'flights' } });
    if (request.path.startsWith('/solr/flights/schema/fields')) return json({ fields: flightsSchema.schema.fields });
    if (/^\/solr\/\w+\/schema\?/.test(request.path)) return json(flightsSchema);
    if (/^\/solr\/\w+\/admin\/luke/.test(request.path)) return json({ fields: { size_s: { type: 'string', schema: 'I-SD-M----OF------', dynamicBase: '*_s' } } });
    if (/^\/solr\/\w+\/sql/.test(request.path)) return json(sqlAnswer ? sqlAnswer(stmtOf(request), request) : resultSet({ ok: 1 }));
    return json({ responseHeader: { status: 0 }, response: { numFound: 0, docs: [] } });
  });

test.afterEach(() => setTransport(null));

test('activate registers the connection type and the collection list, with no dbt profile', () => {
  const registered = [];
  const handlers = new Map();
  extension.activate({
    connections: { register: (d) => registered.push(d) },
    ipc: { handle: (channel, fn) => handlers.set(channel, fn) },
    log: { info: () => {} },
  });
  assert.equal(registered.length, 1);
  assert.equal(registered[0].descriptor.type, 'solr');
  assert.equal(registered[0].integrations['rosetta.dbt'], undefined);
  assert.ok(registered[0].integrations['rosetta.rosetta-cli']);
  assert.ok(handlers.has('solr:list-collections'));
});

test('the descriptor names Apache Solr, backtick quoting and no dbt', () => {
  assert.equal(descriptor.displayName, 'Apache Solr');
  assert.deepEqual(descriptor.sql.rules, { quote: 'backtick', folding: 'none', limit: 'limit' });
  assert.deepEqual(descriptor.capabilities, { dbt: false });
});

test('the JDBC URL goes through the embedded ZooKeeper and needs a collection', () => {
  assert.equal(rosettaSupport.toJdbcUrl(conn()), '');
  assert.equal(rosettaSupport.toJdbcUrl(conn({ port: 28983, collection: 'flights' })), 'jdbc:solr://localhost:29983?collection=flights');
  assert.ok(!rosettaSupport.toJdbcUrl(conn({ collection: 'f', authType: 'basic', username: 'u', password: 'pw' })).includes('pw'));
});

test('requests sign in with basic auth or not at all, under the base path, over HTTP or HTTPS', () => {
  const basic = requestOptions(conn({ authType: 'basic', username: 'solr', password: 'pw' }), 'GET', '/admin/info/system');
  assert.equal(basic.headers.Authorization, `Basic ${Buffer.from('solr:pw').toString('base64')}`);
  assert.equal(basic.protocol, 'http:');
  assert.equal(basic.path, '/solr/admin/info/system');
  assert.match(basic.headers['User-Agent'], /solr\/0\.1\.0/);
  assert.equal(requestOptions(conn(), 'GET', '/').headers.Authorization, undefined);
  const tls = requestOptions(conn({ ssl: true, trustServerCertificate: true, host: 'solr.example.com', basePath: 'search/' }), 'GET', '/x');
  assert.equal(tls.protocol, 'https:');
  assert.equal(tls.rejectUnauthorized, false);
  assert.equal(tls.servername, 'solr.example.com');
  assert.equal(tls.path, '/search/x');
  assert.equal(requestOptions(conn({ ssl: true, host: '127.0.0.1' }), 'GET', '/').servername, undefined);
  assert.equal(basePathOf(conn({ basePath: '/' })), '');
});

test('validate asks for a host, a sane port and a user for basic auth', async () => {
  await assert.rejects(validate(conn({ host: '' })), /Host is required/);
  await assert.rejects(validate(conn({ port: 70000 })), /Port must be/);
  await assert.rejects(validate(conn({ authType: 'basic', username: '' })), /User is required/);
  await validate(conn({ port: '' }));
});

test('the connection test checks /admin/info/system, then runs SELECT 1 through Solr SQL', async () => {
  const requests = cloud();
  assert.equal(await testConnection(conn()), true);
  const sql = requests.find((r) => r.path.startsWith('/solr/flights/sql'));
  assert.ok(sql, 'sent to the first collection');
  assert.match(stmtOf(sql), /^SELECT 1 AS ok/);
  assert.equal(sql.headers['Content-Type'], 'application/x-www-form-urlencoded');
});

test('the connection test passes a standalone server and one without the sql module', async () => {
  const standalone = server(() => json(systemInfo('std')));
  assert.equal(await testConnection(conn()), true);
  assert.equal(standalone.length, 1);
  cloud(() => ({ error: { msg: "Error loading class 'solr.SQLHandler'", code: 500 } }));
  setTransport(null);
  server((request) => {
    if (request.path.startsWith('/solr/admin/info/system')) return json(systemInfo());
    if (request.path.includes('action=LIST&')) return json({ collections: ['flights'] });
    return json({ error: { msg: "Error loading class 'solr.SQLHandler'", code: 500 } }, 500);
  });
  assert.equal(await testConnection(conn()), true);
});

test('the connection test explains what does not answer as Solr and refused sign-ins', async () => {
  server(() => json({ tagline: 'something else' }));
  await assert.rejects(testConnection(conn()), /does not answer as Solr/);
  server(() => json({ responseHeader: { status: 401 } }, 401));
  await assert.rejects(testConnection(conn({ authType: 'basic', username: 'u', password: 'x' })), /sign-in was not accepted/);
});

test('Solr SQL goes to the FROM collection with LIMIT added, and its types come from the schema', async () => {
  const requests = cloud(() => resultSet({ carrier: 'UA', dep_delay: 63 }, { carrier: 'AA', dep_delay: 12 }));
  const result = await query(conn(), 'SELECT carrier, dep_delay FROM `flights` ORDER BY dep_delay DESC', {});
  assert.equal(result.success, true);
  assert.deepEqual(result.data, [{ carrier: 'UA', dep_delay: 63 }, { carrier: 'AA', dep_delay: 12 }]);
  assert.deepEqual(result.fields, [{ name: 'carrier', type: 'string' }, { name: 'dep_delay', type: 'pint' }]);
  const sql = requests.find((r) => r.path.includes('/sql'));
  assert.equal(sql.path, '/solr/flights/sql?wt=json');
  assert.equal(stmtOf(sql), `SELECT carrier, dep_delay FROM \`flights\` ORDER BY dep_delay DESC\nLIMIT ${MAX_ROWS}`);
});

test('a default collection is used when set, and a statement with LIMIT keeps it', async () => {
  const requests = cloud(() => resultSet({ n: 8 }));
  const result = await query(conn({ collection: 'orders' }), 'SELECT COUNT(*) AS n FROM flights LIMIT 5;', {});
  assert.deepEqual(result.data, [{ n: 8 }]);
  const sql = requests.find((r) => r.path.includes('/sql'));
  assert.equal(sql.path, '/solr/orders/sql?wt=json');
  assert.equal(stmtOf(sql), 'SELECT COUNT(*) AS n FROM flights LIMIT 5');
});

test("Studio's notebook wrapper is taken off, so the inner ORDER BY holds", async () => {
  const requests = cloud(() => resultSet({ carrier: 'UA' }, { carrier: 'WN' }, { carrier: 'AA' }));
  const result = await query(conn(), 'SELECT * FROM (\nSELECT carrier FROM flights ORDER BY carrier DESC\n) AS rs_result LIMIT 2', {});
  assert.equal(stmtOf(requests.find((r) => r.path.includes('/sql'))), 'SELECT carrier FROM flights ORDER BY carrier DESC\nLIMIT 2');
  // Rows past the cap are cut even when the statement had its own LIMIT.
  assert.equal(result.rowCount, 2);
  assert.deepEqual(studioPaging('SELECT 1'), { sql: 'SELECT 1', cap: null });
  assert.deepEqual(studioPaging('SELECT * FROM (\nSELECT a FROM t;\n) AS rs_result LIMIT 7'), { sql: 'SELECT a FROM t', cap: 7 });
});

test('withLimit adds LIMIT only to a top-level SELECT without one', () => {
  assert.equal(withLimit('SELECT a FROM t -- note', 10), 'SELECT a FROM t -- note\nLIMIT 10');
  assert.equal(withLimit('SELECT a FROM t LIMIT 3', 10), 'SELECT a FROM t LIMIT 3');
  assert.equal(withLimit("SELECT a FROM t WHERE b = 'LIMIT'", 10), "SELECT a FROM t WHERE b = 'LIMIT'\nLIMIT 10");
  assert.equal(withLimit('SELECT a FROM t OFFSET 1 ROWS FETCH NEXT 2 ROWS ONLY', 10), 'SELECT a FROM t OFFSET 1 ROWS FETCH NEXT 2 ROWS ONLY');
});

test('fromCollection finds the first FROM name, quoted or not, outside strings and comments', () => {
  assert.equal(fromCollection('SELECT a FROM flights WHERE x = 1'), 'flights');
  assert.equal(fromCollection('select a from `my-coll` limit 1'), 'my-coll');
  assert.equal(fromCollection("SELECT 'FROM other' AS a -- FROM nope\nFROM real_one"), 'real_one');
  assert.equal(fromCollection('SELECT 1'), null);
});

test('a statement with no FROM goes to the first collection; a server without one says so', async () => {
  const requests = cloud(() => resultSet({ 'EXPR$0': 1 }));
  const result = await query(conn(), 'SELECT 1', {});
  assert.deepEqual(result.data, [{ 'EXPR$0': 1 }]);
  assert.ok(requests.some((r) => r.path.startsWith('/solr/flights/sql')));
  server((request) => {
    if (request.path.startsWith('/solr/admin/info/system')) return json(systemInfo());
    return json({ collections: [] });
  });
  const none = await query(conn(), 'SELECT 1', {});
  assert.equal(none.success, false);
  assert.match(none.error, /needs a collection/);
});

test("SQL errors come from the EXCEPTION tuple, without the statement or Calcite's token list", async () => {
  cloud((stmt) => ({
    'result-set': {
      docs: [
        {
          EXCEPTION: `Failed to execute sqlQuery '${stmt}' against JDBC connection 'jdbc:calcitesolr:'.\nCaused by: Error while executing SQL "${stmt}": From line 1, column 8 to line 1, column 13: Column 'nosuch' not found in any table`,
          EOF: true,
        },
      ],
    },
  }));
  const result = await query(conn(), 'SELECT nosuch FROM flights', {});
  assert.equal(result.success, false);
  assert.equal(result.error, "From line 1, column 8 to line 1, column 13: Column 'nosuch' not found in any table");
  assert.equal(
    sqlErrorText('Caused by: java.sql.SQLException: parse failed: Incorrect syntax near the keyword \'GET\' at line 1, column 1.\nWas expecting one of:\n    "ALTER" ...'),
    "parse failed: Incorrect syntax near the keyword 'GET' at line 1, column 1.",
  );
  assert.equal(cleanJava('org.apache.solr.common.SolrException: Error from server at http://x:8983/solr/c: bad'), 'bad');
});

test('SELECT * leaves out the _query_ pseudo column and keeps longs past 2^53 as text', async () => {
  cloud(() => ({ 'result-set': { docs: [] } }));
  setTransport(null);
  server((request) => {
    if (request.path.includes('/schema/fields')) return json({ fields: [] });
    return json('{"result-set":{"docs":[{"id":"1","_version_":1884789829579833344,"_query_":null,"score":1.0},{"EOF":true,"RESPONSE_TIME":2}]}}');
  });
  const result = await query(conn({ collection: 'flights' }), 'SELECT * FROM flights LIMIT 1', {});
  assert.deepEqual(result.fields.map((f) => f.name), ['id', '_version_', 'score']);
  assert.equal(result.data[0]._version_, '1884789829579833344');
  assert.equal(parseJson('{"a":9007199254740993,"b":1.5,"c":"12345678901234567890"}').a, '9007199254740993');
});

test('several statements run in turn and the last one is shown', async () => {
  const seen = [];
  cloud((stmt) => {
    seen.push(stmt);
    return resultSet({ step: seen.length });
  });
  const result = await query(conn({ collection: 'flights' }), 'SELECT 1 AS a; SELECT 2 AS b', {});
  assert.equal(seen.length, 2);
  assert.deepEqual(result.data, [{ step: 2 }]);
  assert.deepEqual(splitStatements("SELECT ';' AS a; -- x;\nSELECT 2"), ["SELECT ';' AS a", '-- x;\nSELECT 2']);
});

test('a request line runs as a request, with spaces in its query string encoded and fl order kept', async () => {
  const requests = cloud();
  setTransport(null);
  const sent = server(() =>
    json({ response: { numFound: 2, docs: [{ carrier: 'UA', dep_delay: 63, id: '8' }, { carrier: 'UA', dep_delay: 45, id: '3' }] } }),
  );
  const result = await query(conn(), '# delayed flights\nGET /solr/flights/select?q=dep_delay:[10 TO *]&fl=id,carrier,dep_delay&sort=dep_delay desc', {});
  assert.equal(result.success, true);
  assert.equal(sent[0].path, '/solr/flights/select?q=dep_delay:[10%20TO%20*]&fl=id,carrier,dep_delay&sort=dep_delay%20desc&wt=json');
  assert.deepEqual(result.fields.map((f) => f.name), ['id', 'carrier', 'dep_delay']);
  assert.equal(requests.length, 0);
});

test('a JSON request body is sent as written, and a bad one is refused before sending', async () => {
  const sent = server(() => json({ response: { docs: [] }, facets: { count: 8, carriers: { buckets: [{ val: 'UA', count: 2, avg_delay: 54 }] } } }));
  const body = '{"query":"*:*","limit":0,"facet":{"carriers":{"type":"terms","field":"carrier","facet":{"avg_delay":"avg(dep_delay)"}}}}';
  const result = await query(conn(), `POST /flights/query\n${body}`, {});
  assert.equal(sent[0].body, body);
  assert.equal(sent[0].method, 'POST');
  assert.deepEqual(result.data, [{ carriers: 'UA', count: 2, avg_delay: 54 }]);
  const bad = await query(conn(), 'POST /flights/query\n{"query":', {});
  assert.equal(bad.success, false);
  assert.match(bad.error, /is not JSON/);
  assert.equal(sent.length, 1);
  assert.deepEqual(requestedFields({ path: '/c/query', body: '{"fields":["a","b"]}' }), ['a', 'b']);
});

test('isRequest and parseRequests read method lines, comments and bodies', () => {
  assert.equal(isRequest('GET /flights/select?q=*:*'), true);
  assert.equal(isRequest('// note\n\npost /c/update'), true);
  assert.equal(isRequest('SELECT 1'), false);
  assert.equal(isRequest('GET'), false);
  const parsed = parseRequests('GET /solr/a/select?q=x\nPOST /b/update?commit=true\n[{"id":"1"}]', '/solr');
  assert.deepEqual(parsed, [
    { method: 'GET', path: '/a/select?q=x', body: undefined },
    { method: 'POST', path: '/b/update?commit=true', body: '[{"id":"1"}]' },
  ]);
  assert.throws(() => parseRequests('hello\nGET /a/select', '/solr'), /starts with a method line/);
});

test('checkRequest runs reads and the common writes on one named collection, and nothing else', () => {
  ['/flights/select?q=*:*', '/flights/query', '/flights/sql', '/flights/schema/fields', '/flights/admin/luke', '/admin/collections?action=LIST',
    '/admin/collections?action=CLUSTERSTATUS', '/admin/cores?action=STATUS', '/admin/info/system'].forEach((path) => checkRequest('GET', path));
  checkRequest('POST', '/flights/update?commit=true');
  checkRequest('POST', '/flights/schema');
  checkRequest('GET', '/admin/collections?action=CREATE&name=t1&numShards=1');
  checkRequest('GET', '/admin/collections?action=DELETE&name=t1');
  assert.throws(() => checkRequest('GET', '/admin/collections?action=DELETE&name=a,b'), /one collection named in full/);
  assert.throws(() => checkRequest('POST', '/.system/update'), /one collection named in full/);
  assert.throws(() => checkRequest('GET', '/admin/collections?action=RELOAD&name=flights'), /is not run from Studio/);
  assert.throws(() => checkRequest('POST', '/flights/stream'), /is not run from Studio/);
  assert.throws(() => checkRequest('POST', '/flights/config'), /is not run from Studio/);
  assert.throws(() => checkRequest('GET', '/admin/cores?action=UNLOAD&core=x'), /is not run from Studio/);
  assert.throws(() => checkRequest('POST', '/admin/authentication'), /is not run from Studio/);
});

test('answerTable turns facet.field counts, groups, stats and lists into rows', () => {
  assert.deepEqual(answerTable({ response: { docs: [] }, facet_counts: { facet_fields: { origin: ['JFK', 2, 'SFO', 1] } } }).data, [
    { field: 'origin', value: 'JFK', count: 2 },
    { field: 'origin', value: 'SFO', count: 1 },
  ]);
  assert.deepEqual(answerTable({ grouped: { carrier: { groups: [{ groupValue: 'UA', doclist: { docs: [{ id: '3' }] } }] } } }).data, [{ carrier: 'UA', id: '3' }]);
  assert.deepEqual(answerTable({ stats: { stats_fields: { dep_delay: { min: -8, max: 63 } } } }).data, [{ field: 'dep_delay', min: -8, max: 63 }]);
  assert.deepEqual(answerTable({ collections: ['a', 'b'] }).data, [{ collection: 'a' }, { collection: 'b' }]);
  assert.deepEqual(answerTable({ responseHeader: { status: 0 }, response: { numFound: 0, docs: [] } }), { fields: [], data: [] });
  assert.deepEqual(answerTable({ responseHeader: { status: 0 } }).data, [{ status: 0 }]);
  assert.deepEqual(answerTable({ response: { docs: [{ id: '1', tags: ['a', 'b'] }] } }).data, [{ id: '1', tags: '["a","b"]' }]);
});

test('Stop drops the request at once and says the query was cancelled', async () => {
  cloud(() => resultSet());
  setTransport(null);
  server((request) => {
    if (request.path.includes('/schema/fields')) return json({ fields: [] });
    return json(resultSet());
  });
  let cancel = null;
  const running = query(conn({ collection: 'flights' }), "SELECT COUNT(*) FROM flights WHERE _query_ = 'WAIT'", { onCancelable: (fn) => { cancel = fn; } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(typeof cancel, 'function');
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
});

test('the Data tree lists collections with their fields and aliases as views', async () => {
  cloud();
  const { tables } = await extractSchema(conn());
  assert.deepEqual(tables.map((t) => `${t.schema}.${t.name}:${t.type}`), ['collections.flights:TABLE', 'collections.orders:TABLE', 'collections.recent:VIEW']);
  const flights = tables[0];
  assert.deepEqual(flights.columns.map((c) => `${c.name}/${c.typeName}`), ['id/string', 'carrier/string', 'dep_delay/pint', 'tags/string[]', 'size_s/string[]']);
  assert.equal(flights.columns[0].primaryKey, true);
  assert.equal(flights.columns[0].nullable, false);
  assert.equal(flights.columns[1].primaryKey, false);
  assert.deepEqual(tables[2].columns.map((c) => c.name), flights.columns.map((c) => c.name));
});

test('a standalone server shows its cores, and the picker lists them', async () => {
  server((request) => {
    if (request.path.startsWith('/solr/admin/info/system')) return json(systemInfo('std'));
    if (request.path.startsWith('/solr/admin/cores')) return json({ status: { techproducts: {}, films: {} } });
    if (request.path.includes('/schema?')) return json({ schema: { uniqueKey: 'id', fields: [{ name: 'id', type: 'string' }] } });
    return json({});
  });
  const { tables } = await extractSchema(conn());
  assert.deepEqual(tables.map((t) => `${t.schema}.${t.name}`), ['cores.films', 'cores.techproducts']);
  assert.deepEqual(await listCollections(conn()), ['films', 'techproducts']);
});

test('the picker answers ok with the names, or the error in words', async () => {
  const handlers = new Map();
  extension.activate({ connections: { register: () => {} }, ipc: { handle: (c, fn) => handlers.set(c, fn) }, log: { info: () => {} } });
  const pick = handlers.get('solr:list-collections');
  cloud();
  assert.deepEqual(await pick(null, conn()), { ok: true, items: ['flights', 'orders', 'recent'] });
  assert.deepEqual(await pick(null, conn({ host: '' })), { ok: false, error: 'Host is required' });
});

test('messageOf explains a closed port, a missing sql module, TLS mismatches and certificates', () => {
  assert.match(messageOf(Object.assign(new Error('x'), { code: 'ECONNREFUSED', address: '127.0.0.1', port: 8983 })), /Is Solr running/);
  assert.match(messageOf(new Error("Error loading class 'solr.SQLHandler'")), /SOLR_MODULES=sql/);
  assert.match(messageOf(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })), /Use HTTPS/);
  assert.match(messageOf(new Error('self-signed certificate')), /Trust the server certificate/);
  assert.equal(messageOf(null), 'Unknown error');
});

test('sameTarget, nameHint and the agent hint', () => {
  assert.equal(sameTarget(conn(), conn({ host: 'LOCALHOST', name: 'other' })), true);
  assert.equal(sameTarget(conn(), conn({ basePath: '/search' })), false);
  assert.equal(sameTarget(conn(), conn({ port: 28983 })), false);
  assert.equal(nameHint(conn({ collection: 'flights' })), 'flights');
  assert.equal(nameHint(conn({ host: 'solr.example.com' })), 'solr');
  const hint = agentHint();
  assert.match(hint, /Solr SQL/);
  assert.match(hint, /backticks/);
  assert.match(hint, /LIMIT/);
  assert.match(hint, /_query_/);
});

test('a server that wants a sign-in, a wrong base path and a wrong password say so', async () => {
  server(() => json({ responseHeader: { status: 401 } }, 401));
  await assert.rejects(testConnection(conn()), /asks for a sign-in: choose "User name and password"/);
  const failed = await query(conn(), 'GET /flights/select?q=*:*', {});
  assert.match(failed.error, /asks for a sign-in/);
  server(() => json('<html>Not Found</html>', 404));
  await assert.rejects(testConnection(conn({ basePath: '/nope' })), /Nothing answers as Solr at \/nope\/admin\/info\/system \(HTTP 404\)/);
  server(() => json({ error: { msg: 'forbidden', code: 403 } }, 403));
  const forbidden = await query(conn({ authType: 'basic', username: 'reader', password: 'pw' }), 'GET /flights/select?q=*:*', {});
  assert.equal(forbidden.error, 'The user may not do this: forbidden');
});
