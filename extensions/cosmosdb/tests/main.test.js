// The main half against a stand-in for the Cosmos DB REST API: what Studio is
// given, the master-key signature, which container a query reads, pages and
// the row cap, the gateway's cross-partition refusal, results, the Data
// tree, Stop and errors.
const test = require('node:test');
const assert = require('node:assert/strict');

const extension = require('../main.js');
const {
  descriptor,
  validate,
  test: testConnection,
  query,
  extractSchema,
  listDatabases,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  errorText,
  authorization,
  endpointOf,
  documentsTable,
  sampleColumns,
  splitStatements,
  studioPaging,
  fromTarget,
  route,
  catalogs,
  EMULATOR_KEY,
  MAX_ROWS,
  hooks,
  setTransport,
} = extension.internals;

const conn = (extra = {}) => ({ type: 'cosmosdb', name: 'local', endpoint: 'http://localhost:8081/', accountKey: EMULATOR_KEY, ...extra });
const json = (value, status = 200, headers = {}) => ({ status, headers, body: typeof value === 'string' ? value : JSON.stringify(value) });

const catalog = { demo: ['flights', 'my-coll'], other: ['events'] };

// A stand-in account: lists databases and containers from `catalog`, and
// answers queries with `onQuery(request)`. Every request is kept. A query
// containing WAIT runs until it is dropped.
const server = (onQuery = () => json({ Documents: [] }), cat = catalog) => {
  catalogs.clear();
  const requests = [];
  setTransport(async (options, body, signal) => {
    const request = { method: options.method, path: options.path, headers: options.headers, body: body ? JSON.parse(body) : null, options, signal };
    requests.push(request);
    if (options.path === '/dbs') return json({ Databases: Object.keys(cat).map((id) => ({ id })) });
    const colls = /^\/dbs\/([^/]+)\/colls$/.exec(options.path);
    if (colls) {
      const db = decodeURIComponent(colls[1]);
      return json({ DocumentCollections: (cat[db] || []).map((id) => ({ id, partitionKey: { paths: ['/carrier'], kind: 'Hash' } })) });
    }
    if (request.body && /WAIT/.test(request.body.query)) {
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(Object.assign(new Error('Query cancelled'), { cancelled: true })));
      });
    }
    return onQuery(request);
  });
  return requests;
};
const queries = (requests) => requests.filter((r) => r.body && r.body.query !== undefined);

test.afterEach(() => {
  setTransport(null);
  hooks.now = () => new Date();
});

test('activate registers the connection type and the database picker, with no dbt profile', () => {
  const registered = [];
  const handlers = new Map();
  extension.activate({
    connections: { register: (d) => registered.push(d) },
    ipc: { handle: (channel, fn) => handlers.set(channel, fn) },
    log: { info: () => {} },
  });
  assert.equal(registered.length, 1);
  assert.equal(registered[0].descriptor.type, 'cosmosdb');
  assert.equal(registered[0].descriptor.capabilities.dbt, false);
  assert.deepEqual(registered[0].integrations, {});
  assert.deepEqual([...handlers.keys()], ['cosmosdb:list-databases']);
  assert.deepEqual(descriptor.sql.rules, { quote: 'double', folding: 'none', limit: 'limit' });
});

test("the signature matches the example in Microsoft's REST documentation", () => {
  const key = 'dsZQi3KtZmCv1ljt3VNWNm7sQUF1y5rJfC6kv5JiwvW0EndXdDku/dkKBp8/ufDToSxLzR4y+O/0H/t4bQtVNw==';
  const header = authorization(key, 'GET', 'dbs', 'dbs/ToDoList', 'Thu, 27 Apr 2017 00:51:12 GMT');
  assert.equal(decodeURIComponent(header), 'type=master&ver=1.0&sig=c09PEVJrgp2uQRkr934kFbTqhByc7TVr3OHyqlu+c+c=');
});

test('every request is signed with the date, version and resource link', async () => {
  hooks.now = () => new Date('2026-12-17T10:00:00Z');
  const requests = server(() => json({ Documents: [{ id: '1' }] }));
  await query(conn(), 'SELECT * FROM demo.flights f', {});
  const q = queries(requests)[0];
  assert.equal(q.method, 'POST');
  assert.equal(q.path, '/dbs/demo/colls/flights/docs');
  assert.equal(q.headers['x-ms-date'], 'Thu, 17 Dec 2026 10:00:00 GMT');
  assert.equal(q.headers['x-ms-version'], '2018-12-31');
  assert.equal(q.headers.authorization, authorization(EMULATOR_KEY, 'POST', 'docs', 'dbs/demo/colls/flights', 'Thu, 17 Dec 2026 10:00:00 GMT'));
  assert.equal(q.headers['x-ms-documentdb-isquery'], 'True');
  assert.equal(q.headers['x-ms-documentdb-query-enablecrosspartition'], 'True');
  assert.equal(q.headers['Content-Type'], 'application/query+json');
  assert.deepEqual(q.body, { query: 'SELECT * FROM flights f', parameters: [] });
  const list = requests.find((r) => r.path === '/dbs');
  assert.equal(list.headers.authorization, authorization(EMULATOR_KEY, 'GET', 'dbs', '', 'Thu, 17 Dec 2026 10:00:00 GMT'));
});

test('validate checks the endpoint and the key', async () => {
  await assert.rejects(validate(conn({ endpoint: '' })), /Endpoint URI is required/);
  await assert.rejects(validate(conn({ endpoint: 'ftp://x' })), /http:\/\/ or https:\/\//);
  await assert.rejects(validate(conn({ accountKey: '' })), /Account key is required/);
  await assert.rejects(validate(conn({ accountKey: 'not a key!' })), /not a base64 key/);
  await validate(conn());
});

test('the endpoint takes https and port 443 when they are left out', () => {
  assert.deepEqual(endpointOf({ endpoint: 'acct.documents.azure.com' }), { protocol: 'https:', hostname: 'acct.documents.azure.com', port: 443 });
  assert.deepEqual(endpointOf({ endpoint: 'http://localhost:28081/' }), { protocol: 'http:', hostname: 'localhost', port: 28081 });
  assert.equal(endpointOf({ endpoint: 'https://' }), null);
});

test('HTTPS checks the certificate unless a self-signed one is accepted', async () => {
  const requests = server();
  await testConnection(conn({ endpoint: 'https://localhost:8081/' }));
  assert.equal(requests[0].options.protocol, 'https:');
  assert.equal(requests[0].options.rejectUnauthorized, true);
  await testConnection(conn({ endpoint: 'https://localhost:8081/', trustServerCertificate: true }));
  assert.equal(requests[1].options.rejectUnauthorized, false);
});

test('Test Connection lists the databases and checks the one on the connection', async () => {
  server();
  assert.equal(await testConnection(conn()), true);
  assert.equal(await testConnection(conn({ database: 'demo' })), true);
  await assert.rejects(testConnection(conn({ database: 'nope' })), /no database "nope" \(it has: demo, other\)/);
  setTransport(async () => json({ code: 'Unauthorized', message: 'The input authorization token can\'t serve the request.' }, 401));
  await assert.rejects(testConnection(conn()), /account key was not accepted.*well-known key/);
});

test('FROM names the container: database.container, a container of the connection\'s database, or of the only database', () => {
  assert.deepEqual(route('SELECT * FROM demo.flights f', catalog, ''), { db: 'demo', coll: 'flights', sql: 'SELECT * FROM flights f' });
  assert.deepEqual(route('SELECT * FROM "demo"."flights"', catalog, ''), { db: 'demo', coll: 'flights', sql: 'SELECT * FROM flights' });
  assert.deepEqual(route('SELECT * FROM flights f WHERE f.x = 1', catalog, 'demo'), { db: 'demo', coll: 'flights', sql: 'SELECT * FROM flights f WHERE f.x = 1' });
  assert.deepEqual(route('SELECT * FROM events', { other: ['events'] }, ''), { db: 'other', coll: 'events', sql: 'SELECT * FROM events' });
  // A name that is no identifier is read as ROOT; a path after the container stays.
  assert.equal(route('SELECT * FROM demo."my-coll" c', catalog, '').sql, 'SELECT * FROM root c');
  assert.equal(route('SELECT * FROM demo.flights.aircraft a', catalog, '').sql, 'SELECT * FROM flights.aircraft a');
  assert.throws(() => route('SELECT * FROM flights', catalog, ''), /No container "flights" in any database/);
  assert.throws(() => route('SELECT 1', catalog, 'demo'), /name it in FROM/);
});

test('the container is also found after IN and inside a subquery, never in strings or comments', () => {
  assert.deepEqual(fromTarget('SELECT VALUE t FROM t IN demo.flights.tags').parts, ['demo', 'flights', 'tags']);
  assert.deepEqual(fromTarget('SELECT COUNT(1) AS n FROM (SELECT DISTINCT VALUE f.carrier FROM flights f)').parts, ['flights']);
  assert.deepEqual(fromTarget("SELECT 'FROM x' AS s -- FROM y\nFROM demo.flights").parts, ['demo', 'flights']);
  assert.deepEqual(fromTarget('SELECT ARRAY(SELECT VALUE t FROM t IN f.tags) AS a FROM flights f').parts, ['flights']);
  assert.equal(fromTarget('SELECT 1'), null);
});

test('documents become columns in order of appearance, nested values as JSON, system properties left out', () => {
  const table = documentsTable(
    [
      { id: '1', carrier: 'AA', aircraft: { type: 'A320' }, _rid: 'x', _self: 'y', _etag: 'z', _attachments: 'a', _ts: 10 },
      { id: '2', carrier: 'DL', tags: ['x'], _ts: 11 },
    ],
    'SELECT * FROM c',
  );
  assert.deepEqual(table.fields.map((f) => [f.name, f.type]), [
    ['id', 'string'],
    ['carrier', 'string'],
    ['aircraft', 'object'],
    ['_ts', 'number'],
    ['tags', 'array'],
  ]);
  assert.deepEqual(table.data[0], { id: '1', carrier: 'AA', aircraft: '{"type":"A320"}', _ts: 10, tags: null });
  assert.deepEqual(documentsTable([{ _etag: 'e' }], 'SELECT c._etag FROM c').fields.map((f) => f.name), ['_etag']);
  assert.deepEqual(documentsTable(['JFK', 3]).data, [{ value: 'JFK' }, { value: 3 }]);
});

test('a query follows continuation pages and asks for no more than the cap', async () => {
  let page = 0;
  const requests = server(() => {
    page += 1;
    const docs = Array.from({ length: 3 }, (_, n) => ({ n: (page - 1) * 3 + n }));
    return json({ Documents: docs }, 200, page < 4 ? { 'x-ms-continuation': `tok${page}` } : {});
  });
  const result = await query(conn(), 'SELECT * FROM (\nSELECT f.n FROM demo.flights f\n) AS rs_result LIMIT 7', {});
  assert.equal(result.success, true, result.error);
  assert.deepEqual(result.data.map((r) => r.n), [0, 1, 2, 3, 4, 5, 6]);
  const q = queries(requests);
  assert.equal(q.length, 3);
  assert.deepEqual(q.map((r) => r.headers['x-ms-max-item-count']), ['7', '4', '1']);
  assert.deepEqual(q.map((r) => r.headers['x-ms-continuation']), [undefined, 'tok1', 'tok2']);
  assert.equal(q[0].body.query, 'SELECT f.n FROM flights f');
});

test('the notebook wrapper is taken off; a result shows at most 10,000 rows', async () => {
  assert.deepEqual(studioPaging('SELECT * FROM (\nSELECT * FROM c;\n) AS rs_result LIMIT 5'), { sql: 'SELECT * FROM c', cap: 5 });
  assert.deepEqual(studioPaging('SELECT 1'), { sql: 'SELECT 1', cap: null });
  const requests = server(() => json({ Documents: Array.from({ length: 1000 }, (_, n) => ({ n })) }, 200, { 'x-ms-continuation': 'more' }));
  const result = await query(conn(), 'SELECT * FROM demo.flights', {});
  assert.equal(result.rowCount, MAX_ROWS);
  assert.equal(queries(requests).length, 10);
  assert.equal(queries(requests)[0].headers['x-ms-max-item-count'], '1000');
});

test('a query the gateway cannot serve across partitions runs on the one partition key range', async () => {
  let calls = 0;
  const requests = server((r) => {
    if (r.path.endsWith('/pkranges')) return json({ PartitionKeyRanges: [{ id: '0' }] });
    calls += 1;
    if (calls === 1) {
      return json({ code: 'BadRequest', message: 'The provided cross partition query can not be directly served by the gateway. This is a first chance (internal) exception.' }, 400, { 'x-ms-substatus': '1004' });
    }
    return json({ Documents: [{ carrier: 'AA', n: 2 }] });
  });
  const result = await query(conn(), 'SELECT f.carrier, COUNT(1) AS n FROM demo.flights f GROUP BY f.carrier', {});
  assert.equal(result.success, true, result.error);
  assert.deepEqual(result.data, [{ carrier: 'AA', n: 2 }]);
  const q = queries(requests);
  assert.equal(q[1].headers['x-ms-documentdb-partitionkeyrangeid'], '0');
  const ranges = requests.find((r) => r.path.endsWith('/pkranges'));
  assert.equal(ranges.path, '/dbs/demo/colls/flights/pkranges');
});

test('with several partition key ranges the refusal is explained', async () => {
  server((r) => {
    if (r.path.endsWith('/pkranges')) return json({ PartitionKeyRanges: [{ id: '0' }, { id: '1' }] });
    return json({ code: 'BadRequest', message: 'The provided cross partition query can not be directly served by the gateway.' }, 400);
  });
  const result = await query(conn(), 'SELECT * FROM demo.flights f ORDER BY f.id', {});
  assert.equal(result.success, false);
  assert.match(result.error, /2 physical partitions.*Filter on the partition key/);
});

test('errors come back in Cosmos DB\'s words, from Azure and from the emulator', async () => {
  assert.equal(
    errorText({ code: 'BadRequest', message: 'Message: {"errors":[{"severity":"Error","code":"SC1001","message":"Syntax error, incorrect syntax near \'SELEC\'."}]}\r\nActivityId: 1, Microsoft.Azure.Documents.Common/2.14.0' }),
    "Syntax error, incorrect syntax near 'SELEC'.",
  );
  assert.equal(errorText({ errors: [{ code: 'SC1001', message: 'Syntax error' }] }), 'Syntax error');
  assert.equal(errorText({ Errors: ['Owner resource does not exist'] }), 'Owner resource does not exist');
  assert.equal(errorText({ code: 'NotFound', message: 'Resource Not Found. Learn more: x' }), 'Resource Not Found. Learn more: x');
  server(() => json({ errors: [{ message: "Syntax error, incorrect syntax near 'SELEC'." }] }, 400));
  const result = await query(conn(), 'SELEC * FROM demo.flights', {});
  assert.deepEqual(result, { success: false, error: "Syntax error, incorrect syntax near 'SELEC'." });
});

test('a container made after the list was read is found on a second look', async () => {
  const cat = { demo: ['flights'] };
  const requests = server(() => json({ Documents: [{ id: 'x' }] }), cat);
  assert.equal((await query(conn(), 'SELECT * FROM demo.flights', {})).success, true);
  cat.demo.push('fresh');
  const result = await query(conn(), 'SELECT * FROM demo.fresh', {});
  assert.equal(result.success, true, result.error);
  assert.equal(requests.filter((r) => r.path === '/dbs').length, 2);
});

test('several statements run one after another and the last result is shown', async () => {
  const requests = server((r) => json({ Documents: [{ q: r.body.query }] }));
  const result = await query(conn({ database: 'demo' }), "SELECT 1 AS a FROM flights; -- c;\nSELECT ';' AS s FROM flights", {});
  assert.equal(queries(requests).length, 2);
  assert.deepEqual(result.data, [{ q: "-- c;\nSELECT ';' AS s FROM flights" }]);
  assert.deepEqual(splitStatements("SELECT 'a;b' FROM c; /* ; */ ;"), ["SELECT 'a;b' FROM c"]);
  assert.deepEqual((await query(conn(), ' -- nothing\n', {})).data, []);
});

test('Stop drops the request and reads as cancelled', async () => {
  const requests = server();
  let cancel = null;
  const running = query(conn(), 'SELECT WAIT FROM demo.flights', { onCancelable: (fn) => (cancel = fn) });
  while (!queries(requests).length) await new Promise((resolve) => setImmediate(resolve));
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  assert.equal(queries(requests)[0].signal.aborted, true);
});

test('the Data tree lists containers under their database, with id and the partition key as keys', async () => {
  server((r) => json({ Documents: [
    { id: '1', carrier: 'AA', dep_delay: 12, aircraft: { type: 'A320' }, _rid: 'r', _ts: 1 },
    { id: '2', carrier: 'DL', dep_delay: null, _ts: 2 },
  ] }));
  const { tables } = await extractSchema(conn());
  assert.deepEqual(tables.map((t) => `${t.schema}/${t.name}`), ['demo/flights', 'demo/my-coll', 'other/events']);
  const flights = tables[0];
  assert.deepEqual(flights.columns.map((c) => [c.name, c.typeName, c.primaryKey, c.nullable]), [
    ['id', 'string', true, false],
    ['carrier', 'string', true, false],
    ['dep_delay', 'number', false, true],
    ['aircraft', 'object', false, true],
    ['_ts', 'number', false, false],
  ]);
  const only = await extractSchema(conn({ database: 'other' }));
  assert.deepEqual(only.tables.map((t) => t.name), ['events']);
});

test('an empty container still shows its key columns; a nested partition key shows its top property', () => {
  assert.deepEqual(sampleColumns([], ['/region']).map((c) => [c.name, c.primaryKeySequenceId]), [
    ['id', 2],
    ['region', 1],
  ]);
  assert.deepEqual(sampleColumns([{ id: 'a', address: { city: 'x' } }], ['/address/city']).map((c) => [c.name, c.primaryKey]), [
    ['id', true],
    ['address', true],
  ]);
  assert.deepEqual(sampleColumns([{ id: 'a' }], ['/id']).map((c) => [c.name, c.primaryKeySequenceId]), [['id', 1]]);
});

test('the database picker lists the databases', async () => {
  server();
  assert.deepEqual(await listDatabases(conn()), ['demo', 'other']);
});

test('sameTarget, nameHint, the agent hint and messages', () => {
  assert.equal(sameTarget(conn(), conn({ name: 'b', endpoint: 'HTTP://LOCALHOST:8081' })), true);
  assert.equal(sameTarget(conn(), conn({ database: 'demo' })), false);
  assert.equal(nameHint(conn({ database: 'demo' })), 'demo');
  assert.equal(nameHint(conn({ endpoint: 'https://acct.documents.azure.com:443/' })), 'acct');
  assert.match(agentHint(), /Cosmos DB SQL/);
  assert.match(agentHint(), /TOP n/);
  assert.match(messageOf({ code: 'ECONNREFUSED', address: '127.0.0.1', port: 8081 }), /Nothing answers at 127.0.0.1:8081/);
  assert.match(messageOf({ message: 'self-signed certificate' }), /Accept a self-signed certificate/);
  assert.match(messageOf({ code: 'EPROTO', message: 'wrong version number' }), /--protocol http/);
});
