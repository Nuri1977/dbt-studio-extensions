// The main half against a stand-in for Couchbase's REST APIs: what Studio is
// given, sign-in headers, SQL++ requests and results, the notebook row cap,
// the Data tree from the management API and INFER, Stop and errors.
const test = require('node:test');
const assert = require('node:assert/strict');

const extension = require('../main.js');
const {
  descriptor,
  validate,
  test: testConnection,
  query,
  extractSchema,
  listBuckets,
  listScopes,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  parseJson,
  resultTable,
  inferColumns,
  splitStatements,
  splitDataTreeNames,
  withLimit,
  studioPaging,
  queryContextOf,
  requestOptions,
  hostOf,
  managementPortOf,
  queryPortOf,
  MAX_ROWS,
  hooks,
  setTransport,
} = extension.internals;

const conn = (extra = {}) => ({
  type: 'couchbase',
  name: 'local',
  host: 'localhost',
  managementPort: 8091,
  queryPort: 8093,
  username: 'Administrator',
  password: 'pw',
  ...extra,
});

const json = (value, status = 200) => ({ status, headers: {}, body: typeof value === 'string' ? value : JSON.stringify(value) });
const ok = (results, signature = null, extra = {}) => json({ requestID: 'r', signature, results, status: 'success', metrics: { resultCount: results.length }, ...extra });

// `answer(request)` gives a response for { method, path, port, body }. Every
// request is kept. A statement containing WAIT runs until it is dropped.
const server = (answer) => {
  const requests = [];
  setTransport(async (options, body, signal) => {
    const payload = body ? JSON.parse(body) : null;
    const request = { method: options.method, path: options.path, port: options.port, headers: options.headers, payload, options, signal };
    requests.push(request);
    if (payload && /WAIT/.test(payload.statement)) {
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(Object.assign(new Error('Query cancelled'), { cancelled: true })));
      });
    }
    return answer(request);
  });
  return requests;
};

test.afterEach(() => setTransport(null));

test('activate registers the connection type and both pickers, with no dbt profile', () => {
  const registered = [];
  const handlers = new Map();
  extension.activate({
    connections: { register: (d) => registered.push(d) },
    ipc: { handle: (channel, fn) => handlers.set(channel, fn) },
    log: { info: () => {} },
  });
  assert.equal(registered.length, 1);
  assert.equal(registered[0].descriptor.type, 'couchbase');
  assert.equal(registered[0].descriptor.capabilities.dbt, false);
  assert.deepEqual(registered[0].integrations, {});
  assert.deepEqual([...handlers.keys()].sort(), ['couchbase:list-buckets', 'couchbase:list-scopes']);
  ['validate', 'test', 'query', 'extractSchema', 'sameTarget', 'nameHint', 'agentHint'].forEach((name) =>
    assert.equal(typeof registered[0][name], 'function', name),
  );
});

test('the descriptor quotes with backticks and keeps case', () => {
  assert.deepEqual(descriptor.sql.rules, { quote: 'backtick', folding: 'none', limit: 'limit' });
});

test('validate asks for a host and a user, checks the ports and wants a bucket for a scope', async () => {
  await assert.rejects(validate(conn({ host: ' ' })), /Host is required/);
  await assert.rejects(validate(conn({ username: '' })), /User is required/);
  await assert.rejects(validate(conn({ queryPort: 70000 })), /Query port must be/);
  await assert.rejects(validate(conn({ managementPort: 'x' })), /Management port must be/);
  await assert.rejects(validate(conn({ scope: 'travel' })), /A scope needs a bucket/);
  await validate(conn({ queryPort: '', bucket: 'demo', scope: 'travel' }));
});

test('ports default to 8091 and 8093, or 18091 and 18093 with TLS; the host loses a scheme and a port', () => {
  assert.equal(managementPortOf({}), 8091);
  assert.equal(queryPortOf({}), 8093);
  assert.equal(managementPortOf({ ssl: true }), 18091);
  assert.equal(queryPortOf({ ssl: true }), 18093);
  assert.equal(queryPortOf({ ssl: true, queryPort: 28093 }), 28093);
  assert.equal(hostOf({ host: ' couchbases://cb.example.com:18091/ ' }), 'cb.example.com');
  assert.equal(hostOf({ host: 'http://10.0.0.5' }), '10.0.0.5');
});

test('requests carry basic auth, and TLS checks the certificate unless told to trust it', () => {
  const plain = requestOptions(conn(), 8093, 'POST', '/query/service');
  assert.equal(plain.protocol, 'http:');
  assert.equal(plain.headers.Authorization, `Basic ${Buffer.from('Administrator:pw').toString('base64')}`);
  const tls = requestOptions(conn({ ssl: true }), 18093, 'POST', '/query/service');
  assert.equal(tls.protocol, 'https:');
  assert.equal(tls.rejectUnauthorized, true);
  assert.equal(requestOptions(conn({ ssl: true, trustServerCertificate: true }), 18093, 'GET', '/').rejectUnauthorized, false);
});

test('Test Connection runs SELECT 1 on the Query port', async () => {
  const requests = server(() => ok([{ ok: 1 }], { ok: 'number' }));
  assert.equal(await testConnection(conn({ queryPort: 28093 })), true);
  assert.equal(requests[0].port, 28093);
  assert.equal(requests[0].path, '/query/service');
  assert.equal(requests[0].payload.statement, 'SELECT 1 AS ok');
  assert.ok(requests[0].payload.client_context_id.length > 0);
});

test('Test Connection explains a refused sign-in and a closed port', async () => {
  server(() => json('Unauthorized', 401));
  await assert.rejects(testConnection(conn()), /sign-in was not accepted/);
  setTransport(async () => {
    throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED', address: '127.0.0.1', port: 8093 });
  });
  await assert.rejects(testConnection(conn()), /Nothing answers at 127.0.0.1:8093/);
});

test('a bucket and scope become the query_context; request_plus is on unless switched off', async () => {
  assert.equal(queryContextOf(conn()), null);
  assert.equal(queryContextOf(conn({ bucket: 'demo' })), 'default:`demo`.`_default`');
  assert.equal(queryContextOf(conn({ bucket: 'my`b', scope: 'travel' })), 'default:`my``b`.`travel`');
  const requests = server(() => ok([]));
  await query(conn({ bucket: 'demo', scope: 'travel' }), 'SELECT * FROM flights', {});
  assert.equal(requests[0].payload.query_context, 'default:`demo`.`travel`');
  assert.equal(requests[0].payload.scan_consistency, 'request_plus');
  await query(conn({ requestPlus: false }), 'SELECT 1', {});
  assert.equal(requests[1].payload.scan_consistency, undefined);
  assert.equal(requests[1].payload.query_context, undefined);
});

test('SELECT * rows lose their alias level, with columns in signature order', async () => {
  server(() =>
    ok(
      [
        { f: { id: 1, carrier: 'AA', aircraft: { type: 'A320' } } },
        { f: { id: 2, carrier: 'DL', tags: ['x'] } },
      ],
      { '*': '*' },
    ),
  );
  const result = await query(conn(), 'SELECT * FROM demo.travel.flights f', {});
  assert.equal(result.success, true, result.error);
  assert.deepEqual(result.fields.map((f) => f.name), ['id', 'carrier', 'aircraft', 'tags']);
  assert.deepEqual(result.fields.map((f) => f.type), ['number', 'string', 'object', 'array']);
  assert.deepEqual(result.data[0], { id: 1, carrier: 'AA', aircraft: '{"type":"A320"}', tags: null });
  assert.equal(result.data[1].tags, '["x"]');
  assert.equal(result.rowCount, 2);
});

test('typed signatures give the column types; json columns take the type of their values', () => {
  const table = resultTable({ signature: { carrier: 'json', n: 'number', b: 'boolean' }, results: [{ carrier: 'AA', n: 2, b: true }] });
  assert.deepEqual(table.fields, [
    { name: 'carrier', type: 'string' },
    { name: 'n', type: 'number' },
    { name: 'b', type: 'boolean' },
  ]);
  const raw = resultTable({ signature: 'json', results: ['JFK', 'ATL'] });
  assert.deepEqual(raw.fields, [{ name: 'value', type: 'string' }]);
  assert.deepEqual(raw.data, [{ value: 'JFK' }, { value: 'ATL' }]);
  assert.deepEqual(resultTable({ signature: { '*': '*' }, results: [{ a: 1, b: 2 }] }).fields.map((f) => f.name), ['a', 'b']);
});

test('whole numbers past 2^53 keep every digit', async () => {
  assert.deepEqual(parseJson('{"a":9007199254740993,"b":1.5,"c":"9007199254740993"}'), { a: '9007199254740993', b: 1.5, c: '9007199254740993' });
  server(() => json('{"signature":{"id":"number"},"results":[{"id":9007199254740993}],"status":"success"}'));
  const result = await query(conn(), 'SELECT id FROM k', {});
  assert.equal(result.data[0].id, '9007199254740993');
});

test('a write without rows shows its mutation count', async () => {
  server(() => json({ results: [], status: 'success', metrics: { mutationCount: 3, elapsedTime: '2ms' } }));
  const result = await query(conn(), 'UPDATE k SET x = 1', {});
  assert.equal(result.success, true);
  assert.deepEqual(result.data, [{ status: 'success', mutationCount: 3, elapsedTime: '2ms' }]);
});

test('errors from the Query service come back in its words, with the code', async () => {
  server(() =>
    json({ errors: [{ code: 12003, msg: 'Keyspace not found in CB datastore: default:nope' }], status: 'fatal' }, 404),
  );
  const result = await query(conn(), 'SELECT * FROM nope', {});
  assert.equal(result.success, false);
  assert.equal(result.error, 'Keyspace not found in CB datastore: default:nope (code 12003)');
  server(() => json({ errors: [{ code: 4000, msg: 'No index available on keyspace `default`:`b`' }], status: 'fatal' }, 404));
  assert.match((await query(conn(), 'SELECT * FROM b', {})).error, /CREATE PRIMARY INDEX/);
});

test('several statements run one after another and the last result is shown', async () => {
  const requests = server((r) => ok([{ n: requests.length }], { n: 'number' }));
  const result = await query(conn(), "SELECT 1; -- a ; comment\nSELECT ';' AS s;", {});
  assert.equal(requests.length, 2);
  assert.equal(requests[1].payload.statement, "-- a ; comment\nSELECT ';' AS s\nLIMIT 10001");
  assert.deepEqual(result.data, [{ n: 2 }]);
  assert.deepEqual(splitStatements('SELECT `a;b` FROM k; /* ; */ ;  '), ['SELECT `a;b` FROM k']);
  assert.deepEqual((await query(conn(), '  -- nothing\n', {})).data, []);
});

test('a SELECT without LIMIT gets one past the row cap; other statements stay as written', () => {
  assert.equal(withLimit('SELECT * FROM k;', 100), 'SELECT * FROM k\nLIMIT 101');
  assert.equal(withLimit('SELECT * FROM k -- c', 100), 'SELECT * FROM k -- c\nLIMIT 101');
  assert.equal(withLimit('SELECT * FROM k LIMIT 5', 100), 'SELECT * FROM k LIMIT 5');
  assert.equal(withLimit('SELECT * FROM (SELECT * FROM k LIMIT 2) s', 100), 'SELECT * FROM (SELECT * FROM k LIMIT 2) s\nLIMIT 101');
  assert.equal(withLimit('WITH a AS (SELECT 1) SELECT * FROM a', 9), 'WITH a AS (SELECT 1) SELECT * FROM a\nLIMIT 10');
  assert.equal(withLimit('INFER k', 9), 'INFER k');
  assert.equal(withLimit('UPDATE k SET x = 1', 9), 'UPDATE k SET x = 1');
  assert.equal(withLimit('EXPLAIN SELECT * FROM k', 9), 'EXPLAIN SELECT * FROM k');
});

test("a notebook cell is unwrapped and capped instead of nesting each row under rs_result", async () => {
  assert.deepEqual(studioPaging('SELECT * FROM (\nSELECT * FROM k;\n) AS rs_result LIMIT 3'), { sql: 'SELECT * FROM k', cap: 3 });
  assert.deepEqual(studioPaging('SELECT 1'), { sql: 'SELECT 1', cap: null });
  const requests = server(() => ok([{ a: 1 }, { a: 2 }, { a: 3 }, { a: 4 }], { a: 'number' }));
  const result = await query(conn(), 'SELECT * FROM (\nSELECT a FROM k\n) AS rs_result LIMIT 3', {});
  assert.equal(requests[0].payload.statement, 'SELECT a FROM k\nLIMIT 4');
  assert.equal(result.rowCount, 3);
});

test('a result shows at most 10,000 rows', () => {
  const rows = Array.from({ length: MAX_ROWS + 5 }, (_, n) => ({ n }));
  const table = resultTable({ signature: { n: 'number' }, results: rows });
  assert.equal(table.data.length, MAX_ROWS);
  assert.equal(table.truncated, true);
});

test('Data tree names quoted whole by Studio are split back into bucket and scope', () => {
  assert.equal(splitDataTreeNames('SELECT * FROM `demo.travel`.flights'), 'SELECT * FROM `demo`.`travel`.flights');
  assert.equal(splitDataTreeNames('select f.x from `demo.travel`.`flights` f join `demo.travel`.b ON true'), 'select f.x from `demo`.`travel`.`flights` f join `demo`.`travel`.b ON true');
  // A field named with a dot, a string and a comment stay as written.
  assert.equal(splitDataTreeNames('SELECT f.`a.b`.c FROM k f'), 'SELECT f.`a.b`.c FROM k f');
  assert.equal(splitDataTreeNames("SELECT 'FROM `a.b`.c' -- FROM `a.b`.c\n"), "SELECT 'FROM `a.b`.c' -- FROM `a.b`.c\n");
});

test('Stop deletes our statement from system:active_requests and drops the request', async () => {
  hooks.newId = () => 'rosetta-studio-test';
  const requests = server(() => json({ results: [], status: 'success', metrics: { mutationCount: 1 } }));
  let cancel = null;
  const running = query(conn({ bucket: 'demo' }), 'SELECT WAIT FROM k', { onCancelable: (fn) => (cancel = fn) });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(typeof cancel, 'function');
  await cancel();
  const answer = await running;
  assert.deepEqual(answer, { success: false, error: 'Query cancelled' });
  assert.equal(requests[0].payload.client_context_id, 'rosetta-studio-test');
  assert.equal(requests[1].payload.statement, 'DELETE FROM system:active_requests WHERE clientContextID = "rosetta-studio-test"');
  assert.equal(requests[1].payload.query_context, undefined);
});

test('a statement the server stopped reads as cancelled', async () => {
  server(() => json({ results: [], status: 'stopped' }));
  assert.deepEqual(await query(conn(), 'SELECT 1', {}), { success: false, error: 'Query cancelled' });
});

const scopes = {
  scopes: [
    { name: 'travel', collections: [{ name: 'flights' }] },
    { name: '_default', collections: [{ name: '_default' }] },
    { name: '_system', collections: [{ name: '_query' }] },
  ],
};
const infer = [[{ '#docs': 8, properties: {
  id: { type: 'number', '%docs': 100 },
  carrier: { type: 'string', '%docs': 100 },
  aircraft: { type: 'object', '%docs': 12.5, properties: { type: { type: 'string' } } },
  '~meta': { type: 'object' },
} }]];

test('the Data tree lists collections under bucket.scope with INFER fields, leaving out _system', async () => {
  const requests = server((r) => {
    if (r.path.startsWith('/pools/default/buckets?')) return json([{ name: 'demo', bucketType: 'membase' }, { name: 'cache', bucketType: 'memcached' }]);
    if (r.path === '/pools/default/buckets/demo/scopes') return json(scopes);
    if (/^INFER `demo`\.`travel`\.`flights`/.test(r.payload.statement)) return ok(infer);
    return ok([]);
  });
  const { tables } = await extractSchema(conn());
  assert.deepEqual(tables.map((t) => `${t.schema}/${t.name}`), ['demo._default/_default', 'demo.travel/flights']);
  const flights = tables[1];
  assert.equal(flights.type, 'TABLE');
  assert.deepEqual(flights.columns.map((c) => [c.name, c.typeName, c.nullable]), [
    ['id', 'number', false],
    ['carrier', 'string', false],
    ['aircraft', 'object', true],
  ]);
  assert.equal(requests[0].port, 8091);
  assert.ok(!requests.some((r) => r.path.includes('cache')));
});

test('without the management API the Data tree reads system:keyspaces', async () => {
  const requests = server((r) => {
    if (r.port === 8091) return json('Forbidden', 403);
    if (/system:keyspaces/.test(r.payload.statement)) {
      return ok([{ bucket: 'demo', scope: 'travel', name: 'flights' }, { bucket: 'demo', scope: '_system', name: '_query' }]);
    }
    return ok(infer);
  });
  const { tables } = await extractSchema(conn({ bucket: 'demo' }));
  assert.deepEqual(tables.map((t) => `${t.schema}/${t.name}`), ['demo.travel/flights']);
  assert.ok(requests.some((r) => r.payload && /system:keyspaces/.test(r.payload.statement)));
});

test('INFER answers with several flavors merge their fields and types', () => {
  const columns = inferColumns([[
    { properties: { id: { type: 'number' }, v: { type: 'string' } } },
    { properties: { id: { type: 'number' }, v: { type: ['number', 'null'] }, extra: { type: 'boolean' } } },
  ]]);
  assert.deepEqual(columns.map((c) => [c.name, c.typeName, c.nullable]), [
    ['id', 'number', false],
    ['v', 'string|number|null', true],
    ['extra', 'boolean', true],
  ]);
  assert.deepEqual(inferColumns([]), []);
});

test('the pickers list buckets and the scopes of a bucket', async () => {
  server((r) => {
    if (r.path.startsWith('/pools/default/buckets?')) return json([{ name: 'demo', bucketType: 'membase' }, { name: 'beer', bucketType: 'ephemeral' }]);
    if (r.path.endsWith('/scopes')) return json(scopes);
    return ok([]);
  });
  assert.deepEqual(await listBuckets(conn()), ['beer', 'demo']);
  assert.deepEqual(await listScopes(conn({ bucket: 'demo' })), ['_default', 'travel']);
  await assert.rejects(listScopes(conn()), /Pick a bucket first/);
});

test('sameTarget, nameHint and the agent hint', () => {
  assert.equal(sameTarget(conn(), conn({ name: 'other', host: 'LOCALHOST' })), true);
  assert.equal(sameTarget(conn(), conn({ queryPort: 18093 })), false);
  assert.equal(sameTarget(conn({ bucket: 'a' }), conn({ bucket: 'b' })), false);
  assert.equal(nameHint(conn({ bucket: 'demo' })), 'demo');
  assert.equal(nameHint(conn({ host: 'cb1.example.com' })), 'cb1');
  assert.match(agentHint(), /SQL\+\+/);
  assert.match(agentHint(), /CREATE PRIMARY INDEX/);
});

test('messageOf points at TLS and certificate settings', () => {
  assert.match(messageOf({ code: 'ECONNRESET', message: 'socket hang up' }), /Use TLS/);
  assert.match(messageOf({ message: 'self-signed certificate in certificate chain' }), /Trust the server certificate/);
  assert.match(messageOf({ code: 'ENOTFOUND', hostname: 'nohost' }), /nohost was not found/);
});
