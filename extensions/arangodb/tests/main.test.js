const test = require('node:test');
const assert = require('node:assert/strict');
const extension = require('../main.js');

const m = extension.internals;

// A stand-in for the network. `answer(request)` gives { status, body } (body
// as an object or text), or throws; every request is recorded with its
// parsed JSON body.
const fakeServer = (answer) => {
  const requests = [];
  m.hooks.transport = async (options, body, signal) => {
    const request = { ...options, body: body === undefined ? undefined : JSON.parse(body), signal };
    requests.push(request);
    const reply = await answer(request);
    const status = reply && reply.status ? reply.status : 200;
    const text = reply && typeof reply.body === 'string' ? reply.body : JSON.stringify(reply && reply.body !== undefined ? reply.body : {});
    return { status, headers: {}, body: text };
  };
  m.hooks.newId = () => 'rosetta-studio-test';
  return requests;
};

const conn = (extra = {}) => ({ type: 'arangodb', name: 'a', host: 'localhost', port: 8529, authType: 'basic', username: 'root', password: 'pw', database: 'demo', ...extra });

const cursor = (result, extra = {}) => ({ body: { error: false, code: 201, result, hasMore: false, extra: { stats: { writesExecuted: 0, writesIgnored: 0 } }, ...extra } });

test('descriptor: ArangoDB with AQL, backtick quoting and no dbt', () => {
  assert.equal(m.descriptor.type, 'arangodb');
  assert.equal(m.descriptor.capabilities.dbt, false);
  assert.equal(m.descriptor.sql.rules.quote, 'backtick');
});

test('validate: host only, port in range, a JWT for JWT sign-in', async () => {
  await assert.rejects(m.validate(conn({ host: '' })), /Host is required/);
  await assert.rejects(m.validate(conn({ host: 'https://x.example' })), /host name only/);
  await assert.rejects(m.validate(conn({ port: 70000 })), /Port/);
  await assert.rejects(m.validate(conn({ authType: 'jwt', token: '' })), /JWT is required/);
  await assert.rejects(m.validate(conn({ database: 'a/b' })), /"\/"/);
  await m.validate(conn({ port: '' }));
});

test('authHeader: basic (root by default), bearer JWT, nothing without sign-in', () => {
  assert.equal(m.authHeader(conn({ username: '', password: 'p' })).Authorization, `Basic ${Buffer.from('root:p').toString('base64')}`);
  assert.equal(m.authHeader(conn({ authType: 'jwt', token: 'Bearer abc' })).Authorization, 'bearer abc');
  assert.deepEqual(m.authHeader(conn({ authType: 'none' })), {});
});

test('parseJson keeps 64-bit integers exact and leaves strings that look like numbers alone', () => {
  const value = m.parseJson('{"big": 9007199254740993, "small": 42, "neg": -12345678901234567890, "s": "9007199254740993", "f": 1.5e3}');
  assert.ok(value.big instanceof m.BigText);
  assert.equal(String(value.big), '9007199254740993');
  assert.equal(value.small, 42);
  assert.equal(String(value.neg), '-12345678901234567890');
  assert.equal(value.s, '9007199254740993');
  assert.equal(value.f, 1500);
  assert.equal(m.toCell(value.big), '9007199254740993');
  assert.equal(m.typeOf(value.big), 'INTEGER');
});

test('splitStatements splits on ; outside strings and comments; isModification sees top-level writes only', () => {
  assert.deepEqual(m.splitStatements('RETURN 1; RETURN ";" // ;\n; /* ; */ RETURN 2;'), ['RETURN 1', 'RETURN ";" // ;', '/* ; */ RETURN 2']);
  assert.equal(m.isModification('FOR d IN c INSERT d INTO other'), true);
  assert.equal(m.isModification('FOR d IN c RETURN d.insert'), false);
  assert.equal(m.isModification('RETURN "REMOVE"'), false);
  assert.equal(m.isModification('UPSERT { k: 1 } INSERT { k: 1 } UPDATE {} IN c'), true);
});

test('studioPaging takes off the notebook wrapper and keeps the cap', () => {
  assert.deepEqual(m.studioPaging('SELECT * FROM (\nFOR d IN c RETURN d;\n) AS rs_result LIMIT 500'), { text: 'FOR d IN c RETURN d', cap: 500 });
  assert.deepEqual(m.studioPaging('FOR d IN c RETURN d'), { text: 'FOR d IN c RETURN d', cap: null });
});

test('fromTreeSql: the Data tree menu\'s SQL as AQL in that database', () => {
  assert.deepEqual(m.fromTreeSql('SELECT *\nFROM demo.flight_board\nLIMIT 100;'), { database: 'demo', aql: 'FOR d IN `flight_board`\n  LIMIT 100\n  RETURN d' });
  assert.equal(m.fromTreeSql('SELECT COUNT(*) AS total_rows\nFROM "demo"."flights";').aql, 'FOR d IN `flights`\n  COLLECT WITH COUNT INTO total_rows\n  RETURN { total_rows }');
  assert.equal(
    m.fromTreeSql('SELECT\n  carrier,\n  COUNT(*) AS total_rows\nFROM demo.flights\nGROUP BY carrier\nORDER BY total_rows DESC\nLIMIT 10;').aql,
    'FOR d IN `flights`\n  COLLECT value = d.`carrier` WITH COUNT INTO total_rows\n  SORT total_rows DESC\n  LIMIT 10\n  RETURN { `carrier`: value, total_rows }',
  );
  assert.equal(m.fromTreeSql('SELECT DISTINCT status\nFROM demo.flight_board\nLIMIT 50;').aql, 'FOR d IN `flight_board`\n  COLLECT v0 = d.`status`\n  LIMIT 50\n  RETURN { `status`: v0 }');
  assert.equal(m.fromTreeSql('SELECT _from, _to FROM demo.flights').aql, 'FOR d IN `flights`\n  RETURN { `_from`: d.`_from`, `_to`: d.`_to` }');
  assert.deepEqual(m.fromTreeSql('SELECT *\nFROM demo.`flight_network (graph)`\nLIMIT 100;'), { database: 'demo', graph: 'flight_network', limit: 100 });
  assert.equal(m.fromTreeSql('FOR d IN c RETURN d'), null);
});

test('toTable: object rows become columns in first-seen order; other values a "value" column; types per column', () => {
  const result = m.toTable([{ a: 1, b: 'x' }, { a: 2.5, c: [1, 2], d: { e: 1 } }, 7]);
  assert.deepEqual(result.fields.map((f) => f.name), ['a', 'b', 'c', 'd', 'value']);
  assert.deepEqual(result.fields.map((f) => f.dataTypeName), ['DOUBLE', 'STRING', 'ARRAY', 'OBJECT', 'INTEGER']);
  assert.deepEqual(result.data[1], { a: 2.5, b: null, c: '[1,2]', d: '{"e":1}', value: null });
  assert.deepEqual(result.data[2], { a: null, b: null, c: null, d: null, value: 7 });
  assert.equal(m.columnType(['STRING', 'INTEGER']), 'INTEGER | STRING');
});

test('query: AQL goes to /_db/<database>/_api/cursor with a marker comment, streamed, and comes back as rows', async () => {
  const requests = fakeServer(() => cursor([{ code: 'SKP', city: 'Skopje' }]));
  const result = await m.query(conn(), 'FOR a IN airports RETURN { code: a._key, city: a.city }', {});
  assert.equal(result.success, true);
  assert.deepEqual(result.data, [{ code: 'SKP', city: 'Skopje' }]);
  const [request] = requests;
  assert.equal(request.method, 'POST');
  assert.equal(request.path, '/_db/demo/_api/cursor');
  assert.equal(request.body.query, 'FOR a IN airports RETURN { code: a._key, city: a.city }\n/* rosetta-studio-test */');
  assert.equal(request.body.options.stream, true);
  assert.equal(request.protocol, 'http:');
});

test('query: with no database set it runs in _system; TLS uses https and the trust setting', async () => {
  const requests = fakeServer(() => cursor([1]));
  await m.query(conn({ database: '', ssl: true, trustServerCertificate: true }), 'RETURN 1', {});
  assert.equal(requests[0].path, '/_db/_system/_api/cursor');
  assert.equal(requests[0].protocol, 'https:');
  assert.equal(requests[0].rejectUnauthorized, false);
  await m.query(conn({ ssl: true }), 'RETURN 1', {});
  assert.equal(requests[1].rejectUnauthorized, true);
});

test('query: reads further batches by cursor id, and deletes the cursor at the notebook cap', async () => {
  const requests = fakeServer((request) => {
    if (request.method === 'POST' && request.path === '/_db/demo/_api/cursor') return cursor([1, 2], { hasMore: true, id: '77' });
    if (request.method === 'POST' && request.path === '/_db/demo/_api/cursor/77') return cursor([3, 4], { hasMore: true, id: '77' });
    if (request.method === 'DELETE') return { status: 202, body: { error: false } };
    throw new Error(`unexpected ${request.method} ${request.path}`);
  });
  const result = await m.query(conn(), 'SELECT * FROM (\nFOR i IN 1..100 RETURN i\n) AS rs_result LIMIT 3', {});
  assert.deepEqual(result.data.map((row) => row.value), [1, 2, 3]);
  assert.equal(requests[0].body.batchSize, 3);
  assert.deepEqual(requests.map((r) => `${r.method} ${r.path}`), ['POST /_db/demo/_api/cursor', 'POST /_db/demo/_api/cursor/77', 'DELETE /_db/demo/_api/cursor/77']);
});

test('query: several statements run in order and the last result is shown; a write answers with its stats', async () => {
  const requests = fakeServer((request) =>
    /INSERT/.test(request.body.query) ? cursor([], { extra: { stats: { writesExecuted: 1, writesIgnored: 0 } } }) : cursor([{ n: 4 }]),
  );
  const result = await m.query(conn(), 'INSERT { _key: "x" } INTO carriers; RETURN LENGTH(carriers)', {});
  assert.deepEqual(result.data, [{ n: 4 }]);
  assert.equal(requests.length, 2);
  const write = await m.query(conn(), 'INSERT { _key: "y" } INTO carriers', {});
  assert.deepEqual(write.data, [{ writesExecuted: 1, writesIgnored: 0 }]);
});

test('query: the tree\'s graph entry reads the graph\'s edge collections', async () => {
  const requests = fakeServer((request) => {
    if (request.path.includes('/_api/gharial/')) {
      return { body: { graph: { edgeDefinitions: [{ collection: 'flights', from: ['airports'], to: ['airports'] }, { collection: 'serves', from: ['carriers'], to: ['airports'] }] } } };
    }
    return cursor([{ _key: 'TK1' }]);
  });
  const result = await m.query(conn(), 'SELECT *\nFROM demo.`flight_network (graph)`\nLIMIT 100;', {});
  assert.equal(result.success, true);
  assert.equal(requests[0].path, '/_db/demo/_api/gharial/flight_network');
  assert.match(requests[1].body.query, /^FOR e IN UNION\(\(FOR e IN `flights` RETURN e\), \(FOR e IN `serves` RETURN e\)\)\n  LIMIT 100\n  RETURN e/);
});

test('query: errors read plainly, without the marker; SQL gets a hint; sign-in and missing collections are named', async () => {
  fakeServer(() => ({
    status: 400,
    body: { error: true, errorNum: 1501, errorMessage: "AQL: syntax error, unexpected identifier near '* FROM airports\n/* rosetta-studio-te...' at position 1:8 (while parsing)" },
  }));
  const sql = await m.query(conn(), 'SELECT * FROM airports', {});
  assert.equal(sql.success, false);
  assert.match(sql.error, /^ArangoDB runs AQL, not SQL/);
  assert.doesNotMatch(sql.error, /rosetta-studio/);
  fakeServer(() => ({ status: 404, body: { error: true, errorNum: 1203, errorMessage: 'AQL: collection or view not found: nope (while parsing)' } }));
  assert.match((await m.query(conn(), 'FOR d IN nope RETURN d', {})).error, /does not exist in database demo/);
  fakeServer(() => ({ status: 401, body: { error: true, errorNum: 11, errorMessage: 'not authorized to execute this request' } }));
  assert.match((await m.query(conn(), 'RETURN 1', {})).error, /^ArangoDB refused the sign-in/);
  assert.match((await m.query(conn({ authType: 'jwt', token: 't' }), 'RETURN 1', {})).error, /token .* expired/);
});

test('messageOf: network and TLS problems', () => {
  const c = conn({ host: 'db.example', port: 8530 });
  assert.match(m.messageOf(Object.assign(new Error('x'), { code: 'ECONNREFUSED' }), c), /^Nothing answers at db\.example:8530/);
  assert.match(m.messageOf(Object.assign(new Error('x'), { code: 'ENOTFOUND' }), c), /not found: db\.example/);
  assert.match(m.messageOf(new Error('ssl3_get_record:wrong version number'), { ...c, ssl: true }), /turn off "Use TLS"/);
  assert.match(m.messageOf(Object.assign(new Error('Client network socket disconnected before secure TLS connection was established'), { code: 'ECONNRESET' }), { ...c, ssl: true }), /does not speak TLS on this port/);
  assert.match(m.messageOf(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }), c), /turn on "Use TLS"/);
  assert.match(m.messageOf(Object.assign(new Error('self-signed certificate'), { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' }), { ...c, ssl: true }), /Trust the server certificate/);
});

test('a server that is not ArangoDB, or answers HTML, is refused', async () => {
  fakeServer(() => ({ body: { server: 'other', version: '1' } }));
  await assert.rejects(m.test(conn()), /not ArangoDB/);
  fakeServer(() => ({ status: 200, body: '<html>hello</html>' }));
  await assert.rejects(m.test(conn()), /did not answer with JSON/);
});

test('Stop kills the query found by its marker, deletes the cursor, and answers "Query cancelled"', async () => {
  let release;
  const requests = fakeServer((request) => {
    if (request.method === 'POST' && request.path === '/_db/demo/_api/cursor') {
      return new Promise((resolve, reject) => {
        release = resolve;
        request.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { cancelled: true })));
      });
    }
    if (request.path === '/_db/demo/_api/query/current') {
      return { body: [{ id: '9', query: 'FOR other RETURN 1' }, { id: '12', query: 'FOR i IN 1..1e9 RETURN i\n/* rosetta-studio-test */' }] };
    }
    return { status: 200, body: { error: false } };
  });
  let cancel;
  const pending = m.query(conn(), 'FOR i IN 1..1e9 RETURN i', { onCancelable: (fn) => { cancel = fn; } });
  await new Promise((resolve) => setImmediate(resolve));
  await cancel();
  assert.deepEqual(await pending, { success: false, error: 'Query cancelled' });
  assert.ok(requests.some((r) => r.method === 'DELETE' && r.path === '/_db/demo/_api/query/12'));
  assert.ok(!requests.some((r) => r.method === 'DELETE' && r.path === '/_db/demo/_api/query/9'));
  assert.ok(release);
});

test('Stop between batches deletes the open cursor', async () => {
  let cancel;
  const requests = fakeServer(async (request) => {
    if (request.method === 'POST' && request.path === '/_db/demo/_api/cursor') return cursor([1], { hasMore: true, id: '5' });
    if (request.method === 'POST' && request.path === '/_db/demo/_api/cursor/5') {
      await cancel();
      return cursor([2], { hasMore: true, id: '5' });
    }
    if (request.path.endsWith('/query/current')) return { body: [] };
    return { status: 202, body: {} };
  });
  const result = await m.query(conn(), 'FOR i IN 1..10 RETURN i', { onCancelable: (fn) => { cancel = fn; } });
  assert.deepEqual(result, { success: false, error: 'Query cancelled' });
  assert.ok(requests.some((r) => r.method === 'DELETE' && r.path === '/_db/demo/_api/cursor/5'));
});

test('serverInfo: version, license, role, engine and database in one line', async () => {
  fakeServer((request) => {
    if (request.path === '/_api/version') return { body: { server: 'arango', version: '3.12.4', license: 'community' } };
    if (request.path === '/_admin/server/role') return { body: { role: 'COORDINATOR' } };
    if (request.path === '/_db/demo/_api/engine') return { body: { name: 'rocksdb' } };
    if (request.path === '/_db/demo/_api/database/current') return { body: { result: { name: 'demo', isSystem: false, replicationFactor: 2 } } };
    throw new Error(request.path);
  });
  const info = await m.serverInfo(conn());
  assert.equal(info.summary, 'ArangoDB 3.12.4 (Community) · cluster coordinator · RocksDB · database demo · replication factor 2');
  assert.equal(await m.test(conn()), true);
});

test('serverInfo: a missing database is named with a hint', async () => {
  fakeServer((request) => {
    if (request.path === '/_api/version') return { body: { server: 'arango', version: '3.12.4' } };
    return { status: 404, body: { error: true, errorNum: 1228, errorMessage: 'database not found' } };
  });
  await assert.rejects(m.serverInfo(conn({ database: 'nope' })), /database not found \(pick one with "List databases"/);
});

const schemaServer = () =>
  fakeServer((request) => {
    const { path } = request;
    if (path === '/_api/database/user') return { body: { result: ['demo', '_system'] } };
    if (path === '/_db/demo/_api/collection?excludeSystem=true') {
      return { body: { result: [{ name: 'flights', type: 3 }, { name: 'airports', type: 2 }, { name: '_jobs', type: 2, isSystem: true }] } };
    }
    if (path === '/_db/_system/_api/collection?excludeSystem=true') return { body: { result: [] } };
    if (path.endsWith('/_api/view')) return { body: { result: path.startsWith('/_db/demo') ? [{ name: 'board_view', type: 'arangosearch' }] : [] } };
    if (path === '/_db/demo/_api/view/board_view/properties') return { body: { links: { airports: { analyzers: ['identity', 'text_en'], fields: { city: {}, name: {} } } } } };
    if (path.endsWith('/_api/gharial')) {
      return { body: { graphs: path.startsWith('/_db/demo') ? [{ _key: 'net', edgeDefinitions: [{ collection: 'flights', from: ['airports'], to: ['airports'] }], orphanCollections: [] }] : [] } };
    }
    if (path.endsWith('/count')) return { body: { count: path.includes('flights') ? 8 : 5 } };
    if (path === '/_db/demo/_api/cursor') {
      const q = request.body.query;
      if (q.includes('`flights`')) return cursor([{ _key: 'TK1', _id: 'flights/TK1', _from: 'airports/IST', _to: 'airports/SKP', _rev: 'r', seats: 180 }]);
      if (q.includes('`airports`')) return cursor([{ _key: 'SKP', _id: 'airports/SKP', _rev: 'r', city: 'Skopje', lat: 41.96 }, { _key: 'VIE', _id: 'airports/VIE', _rev: 'r', city: 'Vienna' }]);
      if (q.includes('`board_view`')) return cursor([{ _key: 'SKP', city: 'Skopje' }]);
    }
    throw new Error(`unexpected ${request.method} ${path}`);
  });

test('extractSchema: collections with sampled attributes and counts, _key as the key, edges referencing their vertex collections', async () => {
  schemaServer();
  const { tables } = await m.extractSchema(conn());
  assert.deepEqual(tables.map((t) => [t.schema, t.name, t.type]), [
    ['demo', 'airports', 'TABLE'],
    ['demo', 'flights', 'TABLE'],
    ['demo', 'board_view', 'VIEW'],
    ['demo', 'net (graph)', 'VIEW'],
  ]);
  const [airports, flights, view, graph] = tables;
  assert.equal(airports.rowCount, 5);
  assert.deepEqual(airports.columns.map((c) => [c.name, c.typeName, c.nullable]), [
    ['_key', 'STRING (document key)', false], ['_id', 'STRING', false], ['_rev', 'STRING', false], ['city', 'STRING', false], ['lat', 'DOUBLE', true],
  ]);
  assert.equal(airports.columns[0].primaryKey, true);
  const from = flights.columns.find((c) => c.name === '_from');
  assert.equal(from.typeName, 'STRING (edge from: airports)');
  assert.deepEqual(from.foreignKeys.map((k) => [k.primaryTableSchema, k.primaryTableName, k.primaryColumnName]), [['demo', 'airports', '_id']]);
  assert.equal(flights.rowCount, 8);
  assert.deepEqual(view.columns.map((c) => [c.name, c.typeName]), [['_key', 'STRING'], ['city', 'STRING (indexed: identity, text_en)'], ['name', 'ANY (indexed: identity, text_en)']]);
  assert.deepEqual(graph.columns.map((c) => [c.name, c.typeName]), [['flights', 'EDGES airports -> airports']]);
});

test('extractSchema: with no database set, every database the login may use', async () => {
  const requests = schemaServer();
  await m.extractSchema(conn({ database: '' }));
  assert.ok(requests.some((r) => r.path === '/_db/_system/_api/collection?excludeSystem=true'));
  assert.ok(requests.some((r) => r.path === '/_db/demo/_api/collection?excludeSystem=true'));
});

test('listDatabases puts _system first; sameTarget and nameHint', async () => {
  fakeServer(() => ({ body: { result: ['zeta', 'demo', '_system'] } }));
  assert.deepEqual(await m.listDatabases(conn()), ['_system', 'demo', 'zeta']);
  assert.equal(m.sameTarget(conn(), conn({ host: 'LOCALHOST', password: 'other' })), true);
  assert.equal(m.sameTarget(conn(), conn({ database: 'other' })), false);
  assert.equal(m.nameHint(conn()), 'demo');
  assert.equal(m.nameHint(conn({ database: '', host: 'abc.arangodb.cloud' })), 'abc');
  assert.match(m.agentHint(), /AQL, NOT SQL/);
});

test('activate registers the connection type and the form\'s two IPC channels', async () => {
  const handlers = {};
  let registered;
  extension.activate({
    connections: { register: (item) => { registered = item; } },
    ipc: { handle: (channel, fn) => { handlers[channel] = fn; } },
    log: { info: () => {} },
  });
  assert.equal(registered.descriptor.type, 'arangodb');
  assert.deepEqual(Object.keys(handlers).sort(), ['arangodb:list-databases', 'arangodb:server-info']);
  fakeServer(() => ({ status: 401, body: { error: true, errorMessage: 'not authorized' } }));
  const answer = await handlers['arangodb:list-databases']({}, conn());
  assert.equal(answer.ok, false);
  assert.match(answer.error, /refused the sign-in/);
});
