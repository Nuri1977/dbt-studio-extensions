const test = require('node:test');
const assert = require('node:assert/strict');
const extension = require('../main.js');

const m = extension.internals;
const { ObjectId, Long, Decimal128, Binary, UUID, BSONRegExp, Int32, Timestamp } = m.driver;

// A stand-in for the driver's MongoClient. `answers` gives what each kind
// of call returns; every call is recorded in `calls`.
const fakeClient = (answers = {}) => {
  const calls = [];
  const cursor = (docs, record) => ({
    closed: false,
    toArray: async () => (typeof docs === 'function' ? docs() : docs),
    close: async function close() {
      this.closed = true;
      record.closed = true;
    },
  });
  const answer = (name, ...args) => (answers[name] ? answers[name](...args) : undefined);
  const collection = (db, name) => {
    const op = (kind) => async (...args) => {
      calls.push({ db, collection: name, op: kind, args });
      const value = answer(kind, ...args);
      return value === undefined ? { acknowledged: true } : value;
    };
    return {
      find: (filter, options) => {
        const record = { db, collection: name, op: 'find', args: [filter, options] };
        calls.push(record);
        return cursor(() => answer('find', filter, options, record) || [], record);
      },
      aggregate: (pipeline, options) => {
        const record = { db, collection: name, op: 'aggregate', args: [pipeline, options] };
        calls.push(record);
        return cursor(() => answer('aggregate', pipeline, options, { db, collection: name }) || [], record);
      },
      listIndexes: () => cursor(answer('listIndexes') || [], {}),
      countDocuments: op('countDocuments'),
      estimatedDocumentCount: op('estimatedDocumentCount'),
      distinct: op('distinct'),
      insertOne: op('insertOne'),
      insertMany: op('insertMany'),
      updateOne: op('updateOne'),
      updateMany: op('updateMany'),
      replaceOne: op('replaceOne'),
      deleteOne: op('deleteOne'),
      deleteMany: op('deleteMany'),
      drop: op('drop'),
      createIndex: op('createIndex'),
    };
  };
  return {
    calls,
    connect: async () => {},
    close: async () => {},
    db: (name) => ({
      databaseName: name || 'test',
      collection: (c) => collection(name, c),
      command: async (doc) => {
        calls.push({ db: name, op: 'command', doc });
        const value = answer('command', doc, name);
        return value === undefined ? { ok: 1 } : value;
      },
      listCollections: (filter, options) => {
        calls.push({ db: name, op: 'listCollections', filter, options });
        return cursor(answer('listCollections', name) || [], {});
      },
      createCollection: async (c, options) => {
        calls.push({ db: name, op: 'createCollection', args: [c, options] });
        return {};
      },
    }),
  };
};
const useClient = (client) => {
  m.clients.clear();
  m.hooks.makeClient = () => client;
};
const conn = { host: 'h', database: 'shop' };

test('no dbt and no Rosetta: the descriptor says so and no integration is registered', () => {
  assert.equal(m.descriptor.capabilities.dbt, false);
  assert.equal(m.descriptor.lineageDialect, undefined);
  assert.deepEqual(m.descriptor.aliases, ['mongo', 'atlas', 'mongodb-atlas']);
  let registered;
  const handlers = {};
  extension.activate({
    connections: { register: (item) => { registered = item; } },
    ipc: { handle: (name, fn) => { handlers[name] = fn; } },
    log: { info() {} },
  });
  assert.deepEqual(registered.integrations, {});
  assert.equal(typeof handlers['mongodb:list-databases'], 'function');
  ['validate', 'test', 'query', 'extractSchema', 'sameTarget', 'nameHint', 'agentHint', 'dispose'].forEach((name) =>
    assert.equal(typeof registered[name], 'function', name),
  );
});

test('validate: host or connection string, port and the login', async () => {
  await assert.rejects(m.validate({ host: ' ' }), /Host is required/);
  await assert.rejects(m.validate({ host: 'mongodb://h' }), /host names only/);
  await assert.rejects(m.validate({ host: 'h', port: 70000 }), /Port/);
  await assert.rejects(m.validate({ connectionString: 'http://h' }), /mongodb:\/\//);
  await assert.rejects(m.validate({ host: 'h', authType: 'password', username: 'u' }), /Password is required/);
  await m.validate({ host: 'a, b:27018', port: 27017 });
  await m.validate({ connectionString: 'mongodb+srv://cluster0.example.net/shop' });
});

test('driver options: hosts, login with authSource, TLS, direct connection', () => {
  const plain = m.clientConfig({ host: 'a, b:27018', port: 27019 });
  assert.equal(plain.uri, 'mongodb://a:27019,b:27018/');
  assert.equal(plain.options.auth, undefined);
  assert.equal(plain.options.promoteLongs, false);
  const login = m.clientConfig({ host: 'h', authType: 'password', username: ' ada ', password: 'pw', ssl: true, trustServerCertificate: true, directConnection: true });
  assert.equal(login.uri, 'mongodb://h:27017/');
  assert.deepEqual(login.options.auth, { username: 'ada', password: 'pw' });
  assert.equal(login.options.authSource, 'admin');
  assert.equal(login.options.tls, true);
  assert.equal(login.options.tlsAllowInvalidCertificates, true);
  assert.equal(login.options.directConnection, true);
  const own = m.clientConfig({ host: 'h', authType: 'password', username: 'u', password: 'p', authSource: 'shop' });
  assert.equal(own.options.authSource, 'shop');
  // A connection string keeps its own authSource, and SRV never connects directly.
  const srv = m.clientConfig({ connectionString: 'mongodb+srv://c.example.net/shop?authSource=other', host: 'ignored', authType: 'password', username: 'u', password: 'p', directConnection: true });
  assert.equal(srv.uri, 'mongodb+srv://c.example.net/shop?authSource=other');
  assert.equal(srv.options.authSource, undefined);
  assert.equal(srv.options.directConnection, undefined);
  assert.equal(m.uriDatabase('mongodb://a,b/shop?x=1'), 'shop');
  assert.equal(m.uriDatabase('mongodb://a/'), '');
});

test('values: ObjectId as hex, dates as ISO text, int64 and decimal exact, nested as JSON text', () => {
  assert.equal(m.toCell(new ObjectId('65a1b2c3d4e5f60718293a4b')), '65a1b2c3d4e5f60718293a4b');
  assert.equal(m.toCell(new Date('2026-12-01T10:00:00Z')), '2026-12-01T10:00:00.000Z');
  assert.equal(m.toCell(Long.fromString('9007199254740993')), '9007199254740993');
  assert.equal(m.toCell(Decimal128.fromString('12.50')), '12.50');
  assert.equal(m.toCell(new Int32(7)), 7);
  assert.equal(m.toCell(new UUID('9f497b6e-8214-4dbb-8d1f-284b95722e49').toBinary()), '9f497b6e-8214-4dbb-8d1f-284b95722e49');
  assert.equal(m.toCell(new Binary(Buffer.from([1, 2, 3]))), 'AQID');
  assert.equal(m.toCell(new BSONRegExp('^a', 'i')), '/^a/i');
  assert.equal(m.toCell(new Timestamp({ t: 5, i: 1 })), 'Timestamp(5, 1)');
  assert.equal(m.toCell({ city: 'X', at: new Date(0), id: new ObjectId('65a1b2c3d4e5f60718293a4b') }), '{"city":"X","at":"1970-01-01T00:00:00.000Z","id":"65a1b2c3d4e5f60718293a4b"}');
  assert.equal(m.toCell(['a', 1]), '["a",1]');
  assert.equal(m.toCell(null), null);
  assert.equal(m.bsonType(Long.fromNumber(1)), 'long');
  assert.equal(m.bsonType(1.5), 'double');
  assert.equal(m.bsonType(new Timestamp({ t: 5, i: 1 })), 'timestamp');
});

test('rows: top-level fields as columns, _id first, the most common type named', () => {
  const result = m.toTable([
    { name: 'ada', _id: 1, tags: ['x'] },
    { _id: 2, name: 'linus', city: 'Y' },
    { _id: 3, name: 5 },
    { _id: 4, name: 'grace' },
  ]);
  assert.deepEqual(result.fields.map((f) => [f.name, f.dataTypeName]), [['_id', 'int'], ['name', 'string'], ['tags', 'array'], ['city', 'string']]);
  assert.deepEqual(result.data[0], { _id: 1, name: 'ada', tags: '["x"]', city: null });
  assert.equal(result.rowCount, 4);
});

test('notebook cap: the wrapper is taken off and given as a row cap', () => {
  const wrap = (text) => `SELECT * FROM (\n${text}\n) AS rs_result LIMIT 100`;
  assert.deepEqual(m.studioPaging(wrap('db.a.find();')), { text: 'db.a.find()', cap: 100 });
  assert.deepEqual(m.studioPaging('db.a.find()'), { text: 'db.a.find()', cap: null });
});

test('find: filter, projection, sort, skip and limit reach the driver; the notebook cap limits it', async () => {
  const client = fakeClient({ find: () => [{ _id: new ObjectId('65a1b2c3d4e5f60718293a4b'), total: Decimal128.fromString('9.90') }] });
  useClient(client);
  const result = await m.query(conn, "db.orders.find({ status: 'paid', total: { $gt: 5 } }, { _id: 1, total: 1 })\n  .sort({ total: -1 }).skip(2).limit(5)");
  assert.equal(result.success, true, result.error);
  assert.deepEqual(result.data, [{ _id: '65a1b2c3d4e5f60718293a4b', total: '9.90' }]);
  const [call] = client.calls;
  assert.equal(call.db, 'shop');
  assert.equal(call.collection, 'orders');
  assert.deepEqual(call.args[0], { status: 'paid', total: { $gt: 5 } });
  const options = call.args[1];
  assert.deepEqual(options.projection, { _id: 1, total: 1 });
  assert.deepEqual(options.sort, { total: -1 });
  assert.equal(options.skip, 2);
  assert.equal(options.limit, 5);
  assert.match(options.comment, /^rosetta-studio-/);

  await m.query(conn, 'SELECT * FROM (\ndb.orders.find()\n) AS rs_result LIMIT 3');
  assert.equal(client.calls[1].args[1].limit, 3);
  await m.query(conn, 'SELECT * FROM (\ndb.orders.find().limit(2)\n) AS rs_result LIMIT 3');
  assert.equal(client.calls[2].args[1].limit, 2);
  await m.query(conn, 'db.orders.find()');
  assert.equal(client.calls[3].args[1].limit, 10000);
  await m.query(conn, 'db.orders.findOne({ _id: 1 })');
  assert.equal(client.calls[4].args[1].limit, 1);
});

test('aggregate: the pipeline gets a closing $limit, except one that writes with $out', async () => {
  const client = fakeClient({ aggregate: () => [{ _id: 'paid', n: 2 }] });
  useClient(client);
  const result = await m.query(conn, "db.orders.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }], { allowDiskUse: true })");
  assert.deepEqual(result.data, [{ _id: 'paid', n: 2 }]);
  assert.deepEqual(client.calls[0].args[0], [{ $group: { _id: '$status', n: { $sum: 1 } } }, { $limit: 10000 }]);
  assert.equal(client.calls[0].args[1].allowDiskUse, true);
  await m.query(conn, 'SELECT * FROM (\ndb.orders.aggregate([{ $match: {} }])\n) AS rs_result LIMIT 50');
  assert.deepEqual(client.calls[1].args[0], [{ $match: {} }, { $limit: 50 }]);
  await m.query(conn, "db.orders.aggregate([{ $match: {} }, { $out: 'copy' }])");
  assert.deepEqual(client.calls[2].args[0], [{ $match: {} }, { $out: 'copy' }]);
});

test('counts, distinct values and find().count()', async () => {
  const client = fakeClient({ countDocuments: () => 4, distinct: () => ['a', 'b'], estimatedDocumentCount: () => 9 });
  useClient(client);
  assert.deepEqual((await m.query(conn, "db.orders.countDocuments({ status: 'paid' })")).data, [{ count: 4 }]);
  assert.deepEqual((await m.query(conn, 'db.orders.estimatedDocumentCount()')).data, [{ count: 9 }]);
  assert.deepEqual((await m.query(conn, "db.orders.distinct('status', { total: { $gt: 1 } })")).data, [{ status: 'a' }, { status: 'b' }]);
  assert.deepEqual((await m.query(conn, "db.orders.find({ a: 1 }).limit(3).count()")).data, [{ count: 4 }]);
  const counts = client.calls.filter((c) => c.op === 'countDocuments');
  assert.deepEqual(counts[1].args.slice(0, 1), [{ a: 1 }]);
  assert.equal(counts[1].args[1].limit, 3);
  assert.deepEqual(client.calls.find((c) => c.op === 'distinct').args.slice(0, 2), ['status', { total: { $gt: 1 } }]);
});

test('writes: insert, update, delete, createCollection and drop answer with counts', async () => {
  const client = fakeClient({
    insertOne: () => ({ acknowledged: true, insertedId: new ObjectId('65a1b2c3d4e5f60718293a4b') }),
    insertMany: () => ({ acknowledged: true, insertedCount: 2, insertedIds: { 0: 1, 1: 2 } }),
    updateMany: () => ({ acknowledged: true, matchedCount: 3, modifiedCount: 2, upsertedCount: 0, upsertedId: null }),
    deleteMany: () => ({ acknowledged: true, deletedCount: 5 }),
    drop: () => true,
  });
  useClient(client);
  assert.deepEqual((await m.query(conn, "db.orders.insertOne({ name: 'x', at: ISODate('2026-01-02') })")).data, [{ acknowledged: true, insertedId: '65a1b2c3d4e5f60718293a4b' }]);
  assert.deepEqual(client.calls[0].args[0], { name: 'x', at: new Date('2026-01-02') });
  assert.deepEqual((await m.query(conn, 'db.orders.insertMany([{ _id: 1 }, { _id: 2 }])')).data, [{ acknowledged: true, insertedCount: 2, insertedIds: '[1,2]' }]);
  assert.deepEqual((await m.query(conn, "db.orders.updateMany({ status: 'new' }, { $set: { status: 'paid' } })")).data, [{ acknowledged: true, matchedCount: 3, modifiedCount: 2, upsertedCount: 0 }]);
  assert.deepEqual(client.calls[2].args.slice(0, 2), [{ status: 'new' }, { $set: { status: 'paid' } }]);
  assert.deepEqual((await m.query(conn, 'db.orders.deleteMany({})')).data, [{ acknowledged: true, deletedCount: 5 }]);
  assert.equal((await m.query(conn, 'db.orders.deleteMany()')).success, false);
  assert.deepEqual((await m.query(conn, "db.createCollection('logs', { capped: true, size: 4096 })")).data, [{ ok: 1, created: 'logs' }]);
  assert.deepEqual(client.calls.find((c) => c.op === 'createCollection').args, ['logs', { capped: true, size: 4096 }]);
  assert.deepEqual((await m.query(conn, 'db.orders.drop()')).data, [{ ok: 1, dropped: true }]);
});

test('a JSON command document runs with db.command; a cursor answer shows its first batch', async () => {
  const client = fakeClient({
    command: (doc) => (doc.listCollections ? { cursor: { firstBatch: [{ name: 'orders', type: 'collection' }] }, ok: 1 } : { ok: 1, n: Long.fromNumber(3) }),
  });
  useClient(client);
  assert.deepEqual((await m.query(conn, '{ "listCollections": 1, "nameOnly": true }')).data, [{ name: 'orders', type: 'collection' }]);
  assert.deepEqual(client.calls[0], { db: 'shop', op: 'command', doc: { listCollections: 1, nameOnly: true } });
  assert.deepEqual((await m.query(conn, 'db.runCommand({ ping: 1 })')).data, [{ ok: 1, n: '3' }]);
  await m.query(conn, 'db.adminCommand({ ping: 1 })');
  assert.equal(client.calls[2].db, 'admin');
});

test('a script runs command by command: use switches the database, the last result is shown', async () => {
  const client = fakeClient({ find: () => [{ _id: 1 }], listCollections: () => [{ name: 'b' }, { name: 'a' }] });
  useClient(client);
  const result = await m.query(conn, "use other\ndb.getCollectionNames();\ndb.getSiblingDB('third').getCollection('x.y').find({})");
  assert.deepEqual(result.data, [{ _id: 1 }]);
  assert.equal(client.calls[0].db, 'other');
  assert.deepEqual([client.calls[1].db, client.calls[1].collection], ['third', 'x.y']);
  assert.deepEqual((await m.query(conn, 'db.getCollectionNames()')).data, [{ name: 'a' }, { name: 'b' }]);
  await m.query(conn, 'db.system.profile.find()');
  assert.equal(client.calls[client.calls.length - 1].collection, 'system.profile');
  await m.query(conn, "db['my orders'].find()");
  assert.equal(client.calls[client.calls.length - 1].collection, 'my orders');
});

test('SQL and code are refused with a plain message, before anything runs', async () => {
  const client = fakeClient();
  useClient(client);
  const sql = await m.query(conn, 'SELECT * FROM orders');
  assert.equal(sql.success, false);
  assert.match(sql.error, /does not run SQL/);
  const code = await m.query(conn, 'db.orders.find({ $where: function () { return true } })');
  assert.equal(code.success, false);
  assert.match(code.error, /not a value this editor understands/);
  assert.equal((await m.query(conn, "db.orders.mapReduce('a', 'b')")).success, false);
  assert.equal((await m.query(conn, 'db.dropDatabase()')).success, false);
  assert.equal(client.calls.length, 0);
});

test('Stop answers at once, closes the cursor and kills the server operation by its comment', async () => {
  let release;
  let findRecord;
  const commands = [];
  const client = fakeClient({
    find: (_filter, _options, record) => {
      findRecord = record;
      return new Promise((resolve) => { release = resolve; });
    },
    command: (doc) => {
      commands.push(doc);
      if (doc.currentOp) return { inprog: [{ opid: 42 }] };
      return { ok: 1 };
    },
  });
  // find() returns its documents through toArray, which here waits.
  useClient(client);
  let cancel;
  const running = m.query(conn, 'db.big.find({})', { onCancelable: (fn) => { cancel = fn; } });
  while (!release) await new Promise((resolve) => setTimeout(resolve, 2));
  const comment = findRecord.args[1].comment;
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  assert.equal(findRecord.closed, true);
  assert.equal(commands[0].currentOp, true);
  assert.deepEqual(commands[0].$or[0], { 'command.comment': comment });
  assert.deepEqual(commands[1], { killOp: 1, op: 42 });
  release([]);
});

test('the Data tree: collections as tables and views, fields from a sample, system ones hidden', async () => {
  const client = fakeClient({
    command: (doc) => (doc.listDatabases ? { databases: [{ name: 'admin' }, { name: 'config' }, { name: 'local' }, { name: 'shop' }] } : { ok: 1 }),
    listCollections: (db) =>
      db === 'shop'
        ? [{ name: 'orders', type: 'collection' }, { name: 'by_day', type: 'view' }, { name: 'system.views', type: 'collection' }]
        : [{ name: 'secret', type: 'collection' }],
    aggregate: (pipeline, _options, where) => {
      assert.deepEqual(pipeline, m.SAMPLE_PIPELINE);
      if (where.collection === 'by_day') throw new Error('view failed');
      return [
        { f: [{ k: '_id', t: 'objectId' }, { k: 'total', t: 'decimal' }, { k: 'note', t: 'string' }] },
        { f: [{ k: '_id', t: 'objectId' }, { k: 'total', t: 'decimal' }] },
        { f: [{ k: '_id', t: 'objectId' }, { k: 'total', t: 'int' }, { k: 'note', t: 'null' }] },
        { f: [{ k: 'total', t: 'decimal' }, { k: '_id', t: 'objectId' }] },
      ];
    },
  });
  useClient(client);
  const { tables } = await m.extractSchema({ host: 'h' });
  assert.deepEqual(tables.map((t) => [t.schema, t.name, t.type]), [['shop', 'by_day', 'VIEW'], ['shop', 'orders', 'TABLE']]);
  assert.deepEqual(
    tables[1].columns.map((c) => [c.name, c.typeName, c.ordinalPosition, c.primaryKey, c.nullable]),
    [['_id', 'objectId', 1, true, false], ['total', 'decimal', 2, false, false], ['note', 'string', 3, false, true]],
  );
  assert.deepEqual(tables[0].columns.map((c) => c.name), ['_id']);
  const only = await m.extractSchema({ host: 'h', databaseFilter: 'admin' });
  assert.deepEqual(only.tables.map((t) => [t.schema, t.name]), [['admin', 'secret']]);
});

test('the database picker leaves out admin, config and local', async () => {
  useClient(fakeClient({ command: () => ({ databases: [{ name: 'local' }, { name: 'zoo' }, { name: 'admin' }, { name: 'app' }, { name: 'config' }] }) }));
  assert.deepEqual(await m.listDatabases({ host: 'h' }), ['app', 'zoo']);
});

test('Test Connection pings, and errors read plainly', async () => {
  useClient(fakeClient({ command: (doc) => (doc.ping ? { ok: 1 } : undefined) }));
  assert.equal(await m.test({ host: 'h' }), true);
  const refused = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:1'), { name: 'MongoServerSelectionError' });
  assert.match(m.messageOf(refused, { host: '127.0.0.1', port: 1 }), /Nothing answers at 127\.0\.0\.1:1\. Is MongoDB running/);
  const auth = Object.assign(new Error('Authentication failed.'), { code: 18 });
  assert.match(m.messageOf(auth, {}), /refused the sign-in/);
  assert.match(m.messageOf(new Error('querySrv ENOTFOUND _mongodb._tcp.nope.example.net'), { connectionString: 'mongodb+srv://nope.example.net' }), /host was not found: nope\.example\.net/);
});

test('the agent hint says mongosh commands, with examples; target and name hints', () => {
  assert.match(m.agentHint(), /mongosh-style commands/);
  assert.match(m.agentHint(), /db\.<collection>\.find/);
  assert.match(m.agentHint(), /aggregate/);
  assert.equal(m.sameTarget({ host: 'A', database: 'k' }, { host: 'a', port: 27017, database: 'k' }), true);
  assert.equal(m.sameTarget({ host: 'a', database: 'k' }, { host: 'a', database: 'j' }), false);
  assert.equal(m.nameHint({ host: 'h', database: 'shop' }), 'shop');
  assert.equal(m.nameHint({ connectionString: 'mongodb+srv://cluster0.example.net/app' }), 'app');
  assert.equal(m.nameHint({ connectionString: 'mongodb+srv://cluster0.example.net/' }), 'cluster0.example.net');
});
