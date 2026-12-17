const test = require('node:test');
const assert = require('node:assert/strict');
const extension = require('../main.js');

const m = extension.internals;

// A stand-in for the network. `answer(request)` gives { status, body,
// headers } (body as an object or text), or throws; every request is
// recorded with its parsed JSON body.
const fakeServer = (answer) => {
  const requests = [];
  m.hooks.transport = async (options, body, signal) => {
    const request = { ...options, body: body === undefined ? undefined : JSON.parse(body), signal };
    requests.push(request);
    const reply = await answer(request);
    const status = reply && reply.status ? reply.status : 200;
    const text = reply && typeof reply.body === 'string' ? reply.body : JSON.stringify(reply && reply.body !== undefined ? reply.body : {});
    return { status, headers: (reply && reply.headers) || { server: 'OrientDB' }, body: text };
  };
  m.hooks.newId = () => 'rosetta-studio-test';
  m.hooks.wait = async () => {};
  return requests;
};

const conn = (extra = {}) => ({ type: 'orientdb', name: 'o', host: 'localhost', port: 2480, username: 'root', password: 'pw', database: 'demo', ...extra });

const rows = (result) => ({ body: { result, dbStats: { loadedRecords: result.length } } });
const failure = (status, content) => ({ status, body: { errors: [{ code: status, reason: status, content }] } });

test('descriptor: OrientDB with backtick quoting and no dbt', () => {
  assert.equal(m.descriptor.type, 'orientdb');
  assert.equal(m.descriptor.capabilities.dbt, false);
  assert.equal(m.descriptor.sql.rules.quote, 'backtick');
});

test('validate: host only, port in range, a plain database name', async () => {
  await assert.rejects(m.validate(conn({ host: '' })), /Host is required/);
  await assert.rejects(m.validate(conn({ host: 'http://x.example' })), /host name only/);
  await assert.rejects(m.validate(conn({ port: 70000 })), /Port/);
  await assert.rejects(m.validate(conn({ database: 'a/b' })), /cannot contain/);
  await m.validate(conn({ port: '' }));
});

test('authHeader: basic auth, root by default', () => {
  assert.equal(m.authHeader(conn({ username: '', password: 'p' })).Authorization, `Basic ${Buffer.from('root:p').toString('base64')}`);
  assert.equal(m.authHeader(conn({ username: 'reader', password: undefined })).Authorization, `Basic ${Buffer.from('reader:').toString('base64')}`);
});

test('parseJson keeps LONGs exact and leaves strings that look like numbers alone', () => {
  const value = m.parseJson('{"big": 9007199254740993, "small": 42, "neg": -12345678901234567890, "s": "9007199254740993", "f": 1.5E3}');
  assert.ok(value.big instanceof m.BigText);
  assert.equal(String(value.big), '9007199254740993');
  assert.equal(value.small, 42);
  assert.equal(String(value.neg), '-12345678901234567890');
  assert.equal(value.s, '9007199254740993');
  assert.equal(value.f, 1500);
  assert.equal(m.toCell(value.big), '9007199254740993');
  assert.equal(m.typeOf(value.big), 'LONG');
});

test('splitStatements splits on ; outside strings, comments and blocks; -- comments are taken out', () => {
  assert.deepEqual(m.splitStatements("SELECT 1; SELECT ';' -- ;\n; /* ; */ SELECT 2;"), ['SELECT 1', "SELECT ';' -- ;", '/* ; */ SELECT 2']);
  assert.deepEqual(m.splitStatements('LET $i = 0;\nWHILE ($i < 3) { INSERT INTO N SET v = $i; LET $i = $i + 1; };\nSELECT FROM N'), [
    'LET $i = 0',
    'WHILE ($i < 3) { INSERT INTO N SET v = $i; LET $i = $i + 1; }',
    'SELECT FROM N',
  ]);
  assert.equal(m.withoutLineComments("SELECT name -- the name\nFROM Customer WHERE x = '--' -- end"), "SELECT name\nFROM Customer WHERE x = '--'");
  assert.equal(m.isRead('  MATCH {class: V, as: v} RETURN v'), true);
  assert.equal(m.isRead('/* c */ select from V'), true);
  assert.equal(m.isRead('UPDATE V SET a = 1'), false);
});

test('studioPaging takes off the notebook wrapper and keeps the cap', () => {
  assert.deepEqual(m.studioPaging('SELECT * FROM (\nSELECT FROM Customer;\n) AS rs_result LIMIT 500'), { text: 'SELECT FROM Customer', cap: 500 });
  assert.deepEqual(m.studioPaging('SELECT FROM Customer'), { text: 'SELECT FROM Customer', cap: null });
});

test('unqualify: the Data tree menu\'s <database>.<class> runs in that database', () => {
  assert.deepEqual(m.unqualify('SELECT *\nFROM demo.Customer\nLIMIT 100', ''), { text: 'SELECT *\nFROM `Customer`\nLIMIT 100', database: 'demo' });
  assert.deepEqual(m.unqualify('SELECT COUNT(*) AS total_rows\nFROM `demo`.`Bought`', 'demo'), { text: 'SELECT COUNT(*) AS total_rows\nFROM `Bought`', database: 'demo' });
  assert.equal(m.unqualify('INSERT INTO demo.Note (a) VALUES (1)', 'demo').text, 'INSERT INTO `Note` (a) VALUES (1)');
  assert.equal(m.unqualify('UPDATE demo.Note SET a = 1', '').text, 'UPDATE `Note` SET a = 1');
  // Only the connection's database is taken off; field paths are left alone.
  assert.deepEqual(m.unqualify('SELECT FROM other.Note', 'demo'), { text: 'SELECT FROM other.Note', database: null });
  assert.deepEqual(m.unqualify('SELECT address.city FROM Customer WHERE address.city = "x"', ''), { text: 'SELECT address.city FROM Customer WHERE address.city = "x"', database: null });
  assert.equal(m.unqualify('SELECT FROM index:Customer.id', '').database, null);
  assert.throws(() => m.unqualify('SELECT FROM a.X LET $b = (SELECT FROM b.Y)', ''), /two databases/);
});

test('toTable: fields as columns with @rid, @class and @version; OrientDB types from @fieldTypes; embedded records as JSON', () => {
  const result = m.toTable([
    { '@type': 'd', '@rid': '#18:0', '@version': 2, '@class': 'Customer', '@fieldTypes': 'since=t,l=l,out_Bought=g,de=c,bi=b,bt=b', id: 1, since: '2021-03-04 00:00:00', l: new m.BigText('9007199254740993'), out_Bought: ['#26:0'], de: 49.9, bi: 'aGVsbG8=', bt: 5, em: { '@type': 'd', '@version': 0, a: 1 }, tags: ['x'], lk: '#22:0', links: ['#1:1', '#1:2'] },
    { '@rid': '#18:1', id: 2.5, extra: null },
  ]);
  const types = Object.fromEntries(result.fields.map((f) => [f.name, f.dataTypeName]));
  assert.deepEqual(result.fields.map((f) => f.name), ['@rid', '@version', '@class', 'id', 'since', 'l', 'out_Bought', 'de', 'bi', 'bt', 'em', 'tags', 'lk', 'links', 'extra']);
  assert.deepEqual(types, {
    '@rid': 'RID', '@version': 'INTEGER', '@class': 'STRING', id: 'DOUBLE', since: 'DATETIME', l: 'LONG', out_Bought: 'LINKBAG', de: 'DECIMAL', bi: 'BINARY', bt: 'BYTE', em: 'EMBEDDED', tags: 'EMBEDDEDLIST', lk: 'LINK', links: 'LINKLIST', extra: 'NULL',
  });
  assert.deepEqual(result.data[0], {
    '@rid': '#18:0', '@version': 2, '@class': 'Customer', id: 1, since: '2021-03-04 00:00:00', l: '9007199254740993', out_Bought: '["#26:0"]', de: 49.9, bi: 'aGVsbG8=', bt: 5, em: '{"a":1}', tags: '["x"]', lk: '#22:0', links: '["#1:1","#1:2"]', extra: null,
  });
  assert.deepEqual(m.toTable([5]).data, [{ value: 5 }]);
  assert.deepEqual(m.toTable([{ name: 'Ada', _$$$ORDER_BY_ALIAS$$$_0: 1 }]).data, [{ name: 'Ada' }]);
  assert.equal(m.columnType(['INTEGER', 'LONG']), 'LONG');
  assert.equal(m.columnType(['STRING', 'INTEGER']), 'INTEGER | STRING');
  assert.equal(m.columnType([]), 'ANY');
});

test('query: one statement goes to /command/<database>/sql with a marker, no execution plan, and the row cap for reads', async () => {
  const requests = fakeServer(() => rows([{ name: 'Ada' }]));
  const result = await m.query(conn(), "SELECT name FROM Customer -- who\nWHERE city = 'London'", {});
  assert.equal(result.success, true);
  assert.deepEqual(result.data, [{ name: 'Ada' }]);
  const [request] = requests;
  assert.equal(request.method, 'POST');
  assert.equal(request.path, '/command/demo/sql/-/10000');
  assert.equal(request.body.command, "SELECT name FROM Customer\nWHERE city = 'London'\n/* rosetta-studio-test */");
  assert.equal(request.headers['return-execution-plan'], 'false');
  assert.equal(request.protocol, 'http:');
  await m.query(conn(), 'UPDATE Customer SET city = "Paris" WHERE id = 1', {});
  assert.equal(requests[1].path, '/command/demo/sql');
});

test('query: the notebook cap is the request\'s limit and cuts the rows', async () => {
  const requests = fakeServer(() => rows([{ v: 1 }, { v: 2 }, { v: 3 }, { v: 4 }]));
  const result = await m.query(conn(), 'SELECT * FROM (\nSELECT v FROM N LIMIT 1000\n) AS rs_result LIMIT 3', {});
  assert.deepEqual(result.data, [{ v: 1 }, { v: 2 }, { v: 3 }]);
  assert.equal(requests[0].path, '/command/demo/sql/-/3');
  assert.equal(requests[0].body.command, 'SELECT v FROM N LIMIT 1000\n/* rosetta-studio-test */');
});

test('query: several statements go together as one SQL script; the last result is shown', async () => {
  const requests = fakeServer(() => rows([{ name: 'Linus' }]));
  const result = await m.query(conn(), 'LET $x = 2;\nSELECT name FROM Customer WHERE id = $x;', {});
  assert.deepEqual(result.data, [{ name: 'Linus' }]);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].path, '/command/demo/script');
  assert.equal(requests[0].body.command, 'LET $x = 2;\nSELECT name FROM Customer WHERE id = $x\n/* rosetta-studio-test */');
});

test('query: TLS uses https and the trust setting; the tree\'s SQL picks its database; no database is a clear error', async () => {
  const requests = fakeServer(() => rows([]));
  await m.query(conn({ ssl: true, trustServerCertificate: true }), 'SELECT 1', {});
  assert.equal(requests[0].protocol, 'https:');
  assert.equal(requests[0].rejectUnauthorized, false);
  await m.query(conn({ ssl: true }), 'SELECT 1', {});
  assert.equal(requests[1].rejectUnauthorized, true);
  await m.query(conn({ database: '' }), 'SELECT *\nFROM sales.Customer\nLIMIT 100;', {});
  assert.equal(requests[2].path, '/command/sales/sql/-/10000');
  assert.equal(requests[2].body.command, 'SELECT *\nFROM `Customer`\nLIMIT 100\n/* rosetta-studio-test */');
  const none = await m.query(conn({ database: '' }), 'SELECT FROM Customer', {});
  assert.equal(none.success, false);
  assert.match(none.error, /^Pick a Database/);
  assert.equal(requests.length, 3);
});

test('query: errors read plainly, without the Java class, the DB name tail, the token list or the marker', async () => {
  fakeServer(() => failure(400, 'Error parsing query:\nSELEC 1\n/* rosetta-studio-test */\n    ^\nEncountered " <IDENTIFIER> "SELEC "" at line 1, column 1.\nWas expecting one of:\n    <LET> ...\n    <EXPLAIN> ...\tDB name="demo"\tError Code="1"'));
  const bad = await m.query(conn(), 'SELEC 1', {});
  assert.equal(bad.success, false);
  assert.equal(bad.error, 'Error parsing query:\nSELEC 1\n    ^\nEncountered " <IDENTIFIER> "SELEC "" at line 1, column 1.');
  fakeServer(() => failure(500, 'com.orientechnologies.orient.core.exception.OCommandExecutionException: Class not found: Nope\tDB name="demo"'));
  assert.equal((await m.query(conn(), 'SELECT FROM Nope', {})).error, 'Class not found: Nope');
  fakeServer(() => failure(401, '401 Unauthorized.'));
  assert.match((await m.query(conn(), 'SELECT 1', {})).error, /^OrientDB refused the sign-in to database demo/);
  fakeServer(() => failure(401, "com.orientechnologies.orient.core.exception.OSecurityAccessException: User 'reader' does not have permission to execute the operation 'Create' against the resource: ResourceGeneric [name=CLASS, legacyName=database.class].Note\tDB name=\"demo\""));
  assert.equal((await m.query(conn(), "INSERT INTO Note SET a = 'b'", {})).error, "User 'reader' does not have permission to execute the operation 'Create' against the resource: ResourceGeneric [name=CLASS, legacyName=database.class].Note");
  fakeServer(() => ({ status: 200, body: '<html>hello</html>' }));
  assert.match((await m.query(conn(), 'SELECT 1', {})).error, /did not answer with JSON/);
});

test('messageOf: network, the binary port and TLS problems', () => {
  const c = conn({ host: 'db.example', port: 2481 });
  assert.match(m.messageOf(Object.assign(new Error('x'), { code: 'ECONNREFUSED' }), c), /^Nothing answers at db\.example:2481.*2480/);
  assert.match(m.messageOf(Object.assign(new Error('x'), { code: 'ENOTFOUND' }), c), /not found: db\.example/);
  assert.match(m.messageOf(Object.assign(new Error('Parse Error: Expected HTTP/'), { code: 'HPE_INVALID_CONSTANT' }), { ...c, port: 2424 }), /2424 is the binary port/);
  assert.match(m.messageOf(new Error('ssl3_get_record:wrong version number'), { ...c, ssl: true }), /turn off "Use TLS"/);
  assert.match(m.messageOf(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }), c), /turn on "Use TLS"/);
  assert.match(m.messageOf(Object.assign(new Error('self-signed certificate'), { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' }), { ...c, ssl: true }), /Trust the server certificate/);
  assert.match(m.messageOf(Object.assign(new Error('x'), { auth: true }), conn({ database: '' })), /must be a server user/);
});

test('Test Connection: the version, then the sign-in to the database; a missing database is named', async () => {
  const requests = fakeServer((request) => {
    if (request.path === '/server/version') return { body: '3.2.58' };
    if (request.path === '/connect/demo') return { status: 204, body: '' };
    if (request.path === '/connect/nope') return failure(401, '401 Unauthorized.');
    if (request.path === '/listDatabases') return { body: { databases: ['demo', 'sales'] } };
    if (request.path === '/server') return { body: { connections: [] } };
    throw new Error(request.path);
  });
  assert.equal(await m.test(conn()), true);
  assert.deepEqual(requests.map((r) => `${r.method} ${r.path}`), ['GET /server/version', 'GET /connect/demo']);
  await assert.rejects(m.test(conn({ database: 'nope' })), /There is no database nope on this server \(it has demo, sales\)/);
  assert.equal(await m.test(conn({ database: '' })), true);
  assert.equal(requests[requests.length - 1].path, '/server');
});

test('Test Connection: a server that is not OrientDB, or a wrong password, is refused', async () => {
  fakeServer(() => ({ status: 404, body: 'not found', headers: {} }));
  await assert.rejects(m.test(conn()), /not OrientDB/);
  fakeServer((request) => (request.path === '/server/version' ? { body: '3.2.58' } : failure(401, '401 Unauthorized.')));
  await assert.rejects(m.test(conn({ database: '' })), /refused the sign-in/);
});

test('Stop interrupts the request found by its marker, kills it if still there, and answers "Query cancelled"', async () => {
  let release;
  let listed = 0;
  const requests = fakeServer((request) => {
    if (request.method === 'POST' && request.path.startsWith('/command/')) {
      return new Promise((resolve, reject) => {
        release = resolve;
        request.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { cancelled: true })));
      });
    }
    if (request.path === '/server') {
      listed += 1;
      return {
        body: {
          connections: [
            { connectionId: '3', commandDetail: 'SELECT FROM Other' },
            { connectionId: '7', commandDetail: listed === 1 ? 'SELECT FROM N\n/* rosetta-studio-test */' : '-' },
            { connectionId: '8', commandDetail: listed === 1 ? '-' : 'SLEEP 1\n/* rosetta-studio-test */' },
          ],
        },
      };
    }
    return { status: 204, body: '' };
  });
  let cancel;
  const pending = m.query(conn(), 'SELECT FROM N', { onCancelable: (fn) => { cancel = fn; } });
  await new Promise((resolve) => setImmediate(resolve));
  await cancel();
  assert.deepEqual(await pending, { success: false, error: 'Query cancelled' });
  const posts = requests.filter((r) => r.path.startsWith('/connection/')).map((r) => r.path);
  assert.deepEqual(posts, ['/connection/interrupt/7', '/connection/kill/8']);
  assert.ok(release);
});

test('Stop without a server user only drops the request', async () => {
  const requests = fakeServer((request) => {
    if (request.path.startsWith('/command/')) {
      return new Promise((_resolve, reject) => request.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { cancelled: true }))));
    }
    return failure(401, '401 Unauthorized.');
  });
  let cancel;
  const pending = m.query(conn({ username: 'reader' }), 'SELECT FROM N', { onCancelable: (fn) => { cancel = fn; } });
  await new Promise((resolve) => setImmediate(resolve));
  await cancel();
  assert.deepEqual(await pending, { success: false, error: 'Query cancelled' });
  assert.ok(!requests.some((r) => r.path.startsWith('/connection/')));
});

test('serverInfo: version, Java, database and its classes in one line; with no database, the count of databases', async () => {
  fakeServer((request) => {
    if (request.path === '/server/version') return { body: '3.2.58' };
    if (request.path === '/connect/demo') return { status: 204, body: '' };
    if (request.path === '/server') return { body: { connections: [] } };
    if (request.path === '/listDatabases') return { body: { databases: ['demo', 'sales'] } };
    if (request.path === '/database/demo') {
      return {
        body: {
          server: { version: '3.2.58', javaVersion: '21.0.5+11' },
          classes: [{ name: 'V' }, { name: 'E' }, { name: 'Customer', superClasses: ['V'] }, { name: 'Bought', superClass: 'E' }, { name: 'Note' }, { name: 'OUser', superClass: 'OIdentity' }, { name: 'OIdentity' }],
        },
      };
    }
    throw new Error(request.path);
  });
  assert.equal((await m.serverInfo(conn())).summary, 'OrientDB 3.2.58 · Java 21 · database demo · 1 vertex class, 1 edge class, 1 document class');
  assert.equal((await m.serverInfo(conn({ database: '' }))).summary, 'OrientDB 3.2.58 · 2 databases');
});

const schemaServer = () =>
  fakeServer((request) => {
    const { path } = request;
    if (path === '/listDatabases') return { body: { databases: ['demo', 'locked'] } };
    if (path === '/database/locked') return failure(401, '401 Unauthorized.');
    if (path === '/database/demo') {
      return {
        body: {
          classes: [
            { name: 'V', clusters: [10], records: 5 },
            { name: 'E', clusters: [14], records: 2 },
            { name: 'Person', superClasses: ['V'], abstract: true, clusters: [-1], records: 3, properties: [{ name: 'name', type: 'STRING', mandatory: true, notNull: true }] },
            { name: 'Customer', superClasses: ['Person'], clusters: [18, 19], records: 3, properties: [{ name: 'id', type: 'INTEGER' }, { name: 'best', type: 'LINK', linkedClass: 'Product' }], indexes: [{ name: 'Customer.id', type: 'UNIQUE', fields: ['id'] }] },
            { name: 'Product', superClass: 'V', clusters: [22], records: 2, properties: [{ name: 'tags', type: 'EMBEDDEDLIST', linkedType: 'STRING' }] },
            { name: 'Bought', superClasses: ['E'], clusters: [26], records: 2, properties: [{ name: 'qty', type: 'INTEGER' }] },
            { name: 'Note', clusters: [30], records: 1 },
            { name: 'OUser', superClass: 'OIdentity', clusters: [6], records: 1 },
            { name: 'OIdentity', clusters: [-1], records: 1 },
            { name: 'OPoint', superClass: 'OShape', clusters: [-1], records: 0 },
            { name: 'OShape', clusters: [-1], records: 0 },
          ],
        },
      };
    }
    if (path === '/command/demo/sql/-/50') {
      const q = request.body.command;
      if (q === 'SELECT FROM `Customer` LIMIT 50') {
        return rows([
          { '@type': 'd', '@rid': '#18:0', '@version': 2, '@class': 'Customer', '@fieldTypes': 'out_Bought=g', id: 1, name: 'Ada', best: '#22:0', out_Bought: ['#26:0'], nick: 'A' },
          { '@type': 'd', '@rid': '#19:0', '@version': 1, '@class': 'Customer', id: 2, name: 'Linus' },
        ]);
      }
      if (q === 'SELECT FROM `Bought` LIMIT 50') return rows([{ '@rid': '#26:0', '@class': 'Bought', '@fieldTypes': 'out=x,in=x', out: '#18:0', in: '#22:0', qty: 2 }]);
      if (q === 'SELECT FROM `Product` LIMIT 50') return rows([{ '@rid': '#22:0', '@class': 'Product', '@fieldTypes': 'in_Bought=g', tags: ['k'], in_Bought: ['#26:0'] }]);
      if (q === 'SELECT FROM `Note` LIMIT 50') return rows([{ '@rid': '#30:0', '@class': 'Note', text: 'hi', ref: '#19:0' }]);
      if (q === 'SELECT FROM `Person` LIMIT 50') return rows([]);
      return rows([]);
    }
    throw new Error(`unexpected ${request.method} ${path}`);
  });

test('extractSchema: vertex, edge and document classes with declared and sampled properties, links as references', async () => {
  const requests = schemaServer();
  const { tables } = await m.extractSchema(conn());
  assert.deepEqual(tables.map((t) => [t.schema, t.name, t.type, t.rowCount]), [
    ['demo', 'Bought', 'TABLE', 2],
    ['demo', 'Customer', 'TABLE', 3],
    ['demo', 'Note', 'TABLE', 1],
    ['demo', 'Person', 'TABLE', 3],
    ['demo', 'Product', 'TABLE', 2],
  ]);
  const byName = Object.fromEntries(tables.map((t) => [t.name, t]));
  const describe = (table) => table.columns.map((c) => [c.name, c.typeName, c.nullable, c.foreignKeys.map((k) => `${k.primaryTableName}.${k.primaryColumnName}`).join()]);
  assert.deepEqual(describe(byName.Customer), [
    ['@rid', 'RID (vertex class, extends Person)', false, ''],
    ['@class', 'STRING', false, ''],
    ['id', 'INTEGER (unique)', true, ''],
    ['name', 'STRING', false, ''],
    ['best', 'LINK Product', true, 'Product.@rid'],
    ['out_Bought', 'LINKBAG (outgoing Bought edges)', true, ''],
    ['nick', 'STRING (schema-less)', true, ''],
  ]);
  assert.equal(byName.Customer.columns[0].primaryKey, true);
  assert.deepEqual(describe(byName.Bought), [
    ['@rid', 'RID (edge class, extends E)', false, ''],
    ['@class', 'STRING', false, ''],
    ['out', 'LINK (edge from: Customer)', false, 'Customer.@rid'],
    ['in', 'LINK (edge to: Product)', false, 'Product.@rid'],
    ['qty', 'INTEGER', true, ''],
  ]);
  assert.deepEqual(describe(byName.Product).slice(2), [['tags', 'EMBEDDEDLIST STRING', true, ''], ['in_Bought', 'LINKBAG (incoming Bought edges)', true, '']]);
  assert.deepEqual(describe(byName.Note), [
    ['@rid', 'RID (document class)', false, ''],
    ['@class', 'STRING', false, ''],
    ['text', 'STRING (schema-less)', false, ''],
    ['ref', 'LINK (schema-less)', false, 'Customer.@rid'],
  ]);
  // An abstract vertex class is still sampled (through its subclasses).
  assert.ok(requests.some((r) => r.body && r.body.command === 'SELECT FROM `Person` LIMIT 50'));
});

test('extractSchema: system classes on request; with no database, every database the login may read', async () => {
  schemaServer();
  const all = await m.extractSchema(conn({ showSystemClasses: true }));
  assert.deepEqual(all.tables.map((t) => t.name), ['Bought', 'Customer', 'E', 'Note', 'OIdentity', 'OPoint', 'OShape', 'OUser', 'Person', 'Product', 'V']);
  const requests = schemaServer();
  const every = await m.extractSchema(conn({ database: '' }));
  assert.equal(every.tables.length, 5);
  assert.ok(requests.some((r) => r.path === '/database/locked'));
});

test('kindOf and isSystemClass follow the superclass chain', () => {
  const byName = new Map([
    ['V', {}], ['E', {}], ['Person', { superClasses: ['V'] }], ['Customer', { superClass: 'Person' }], ['Link', { superClasses: ['E'] }], ['OUser', { superClass: 'OIdentity' }], ['Note', {}],
  ]);
  assert.deepEqual(['V', 'Customer', 'Link', 'Note'].map((name) => m.kindOf(byName, name)), ['vertex', 'vertex', 'edge', 'document']);
  assert.equal(m.isSystemClass(byName, 'OUser'), true);
  assert.equal(m.isSystemClass(byName, 'Customer'), false);
});

test('listDatabases sorts the names; sameTarget, nameHint and the agent hint', async () => {
  fakeServer(() => ({ body: { databases: ['zeta', 'demo'] } }));
  assert.deepEqual(await m.listDatabases(conn()), ['demo', 'zeta']);
  assert.equal(m.sameTarget(conn(), conn({ host: 'LOCALHOST', password: 'other' })), true);
  assert.equal(m.sameTarget(conn(), conn({ database: 'other' })), false);
  assert.equal(m.nameHint(conn()), 'demo');
  assert.equal(m.nameHint(conn({ database: '', host: 'graph.example.com' })), 'graph');
  assert.match(m.agentHint(), /OrientDB, a multi-model/);
});

test('activate registers the connection type and the form\'s two IPC channels', async () => {
  const handlers = {};
  let registered;
  extension.activate({
    connections: { register: (item) => { registered = item; } },
    ipc: { handle: (channel, fn) => { handlers[channel] = fn; } },
    log: { info: () => {} },
  });
  assert.equal(registered.descriptor.type, 'orientdb');
  assert.deepEqual(registered.integrations, {});
  assert.deepEqual(Object.keys(handlers).sort(), ['orientdb:list-databases', 'orientdb:server-info']);
  fakeServer(() => ({ body: { databases: ['demo'] } }));
  assert.deepEqual(await handlers['orientdb:list-databases']({}, conn()), { ok: true, items: ['demo'] });
  const answer = await handlers['orientdb:server-info']({}, conn({ host: '' }));
  assert.equal(answer.ok, false);
  assert.match(answer.error, /Host is required/);
});
