// Live tests against a real MongoDB (or MongoDB Atlas). Not part of
// `npm test`: run `npm run test:live` at the repository root. Skipped unless
// MONGODB_HOST is set and the server answers. With MONGODB_PASSWORD set, it
// signs in with MONGODB_USER (authSource MONGODB_AUTH_SOURCE, default admin).
// MONGODB_URI, when set, is used as the connection string instead of host
// and port (HOST is still needed for the reachability check).
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const database = process.env.MONGODB_DATABASE || 'studio_live';

suite({
  name: 'MongoDB',
  prefix: 'MONGODB',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'mongodb',
    name: 'live',
    connectionString: e.text('URI', ''),
    host: e.text('HOST'),
    port: e.number('PORT', 27017),
    authType: e.has('PASSWORD') ? 'password' : 'none',
    username: e.text('USER', 'studio'),
    password: e.text('PASSWORD'),
    authSource: e.text('AUTH_SOURCE', ''),
    database,
    ssl: e.flag('TLS'),
    trustServerCertificate: e.flag('TRUST_CERT'),
    directConnection: e.flag('DIRECT'),
  }),
  // mongosh-style commands, not SQL.
  setup: [
    'db.live_orders.drop()',
    'db.live_slow.drop()',
    `db.live_orders.insertMany([
      { _id: 1, customer: 'ada', amount: NumberDecimal('12.50'), ordered: ISODate('2026-01-02T00:00:00Z'), qty: NumberLong('9007199254740993'), tags: ['new', 'vip'], address: { city: 'London' } },
      { _id: 2, customer: 'linus', amount: NumberDecimal('7.25'), ordered: ISODate('2026-02-03T00:00:00Z'), ref: ObjectId('65a1b2c3d4e5f60718293a4b') }
    ])`,
    "db.createView('live_order_names', 'live_orders', [{ $project: { customer: 1 } }])",
  ],
  checkSql: "db.live_orders.find({}, { _id: 1, customer: 1, amount: 1, ordered: 1, qty: 1, tags: 1, address: 1, ref: 1 }).sort({ _id: 1 })",
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['_id', 'customer', 'amount', 'ordered', 'qty', 'tags', 'address', 'ref']);
    assert.deepEqual(result.fields.map((f) => f.dataTypeName), ['int', 'string', 'decimal', 'date', 'long', 'array', 'object', 'objectId']);
    assert.deepEqual(rows[0], {
      _id: 1,
      customer: 'ada',
      amount: '12.50',
      ordered: '2026-01-02T00:00:00.000Z',
      qty: '9007199254740993',
      tags: '["new","vip"]',
      address: '{"city":"London"}',
      ref: null,
    });
    assert.equal(rows[1].ref, '65a1b2c3d4e5f60718293a4b');
  },
  notebookSql: 'db.live_orders.find().sort({ _id: 1 })',
  expectNotebook: (rows) => assert.ok(rows.length > 0),
  badSql: 'db.live_orders.aggregate([{ $no_such_stage: 1 }])',
  table: { schema: database, name: 'live_orders' },
  pickers: [{ channel: 'mongodb:list-databases', expect: (items) => assert.ok(hasItem(items, database), JSON.stringify(items)) }],
  teardown: ['db.live_order_names.drop()', 'db.live_orders.drop()', 'db.live_slow.drop()'],
  dbt: false,
  extra: ({ it, run, def, conn, notebook }) => {
    it('notebook cap: one row of two', async () => {
      const result = await run(notebook('db.live_orders.find().sort({ _id: 1 })', 1));
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data.map((row) => row._id), [1]);
      const agg = await run(notebook("db.live_orders.aggregate([{ $sort: { _id: -1 } }, { $project: { customer: 1 } }])", 1));
      assert.deepEqual(agg.data, [{ _id: 2, customer: 'linus' }]);
    });

    it('aggregate, count, distinct and a JSON command document', async () => {
      const agg = await run("db.live_orders.aggregate([{ $group: { _id: null, n: { $sum: 1 }, total: { $sum: '$amount' } } }])");
      assert.deepEqual(agg.data, [{ _id: null, n: 2, total: '19.75' }]);
      assert.deepEqual((await run("db.live_orders.countDocuments({ customer: /^A/i })")).data, [{ count: 1 }]);
      assert.deepEqual((await run("db.live_orders.distinct('customer')")).data, [{ customer: 'ada' }, { customer: 'linus' }]);
      const names = (await run('{ "listCollections": 1, "nameOnly": true }')).data.map((row) => row.name);
      assert.ok(names.includes('live_orders'), JSON.stringify(names));
      assert.deepEqual((await run("db.live_orders.find({ ordered: { $gte: ISODate('2026-02-01') } }, { _id: 1 })")).data, [{ _id: 2 }]);
    });

    it('writes: insert, update and delete answer with counts', async () => {
      assert.deepEqual((await run("db.live_orders.insertOne({ _id: 3, customer: 'grace' })")).data, [{ acknowledged: true, insertedId: 3 }]);
      assert.deepEqual(
        (await run("db.live_orders.updateMany({ _id: { $gte: 3 } }, { $set: { customer: 'hopper' } })")).data,
        [{ acknowledged: true, matchedCount: 1, modifiedCount: 1, upsertedCount: 0 }],
      );
      assert.deepEqual((await run('db.live_orders.deleteOne({ _id: 3 })')).data, [{ acknowledged: true, deletedCount: 1 }]);
    });

    it('the Data tree: a view as VIEW, fields sampled with _id as the key', async () => {
      const { tables } = await def.extractSchema(conn);
      const orders = tables.find((t) => t.schema === database && t.name === 'live_orders');
      const view = tables.find((t) => t.schema === database && t.name === 'live_order_names');
      assert.equal(orders.type, 'TABLE');
      assert.equal(view && view.type, 'VIEW');
      const byName = Object.fromEntries(orders.columns.map((c) => [c.name, c]));
      assert.equal(orders.columns[0].name, '_id');
      assert.equal(byName._id.primaryKey, true);
      assert.equal(byName.amount.typeName, 'decimal');
      assert.equal(byName.amount.nullable, false);
      assert.equal(byName.tags.nullable, true);
      assert.ok(!tables.some((t) => ['admin', 'config', 'local'].includes(t.schema)), 'system databases shown');
    });

    it('Stop answers "Query cancelled" and kills the operation on the server', async () => {
      const docs = Array.from({ length: 200 }, (_, n) => `{ n: ${n} }`).join(', ');
      const filled = await run(`db.live_slow.insertMany([${docs}])`);
      assert.equal(filled.success, true, filled.error);
      // Each document sleeps 100 ms on the server: about 20 s in all.
      let cancel;
      const started = Date.now();
      const running = def.query(conn, "db.live_slow.find({ $where: 'sleep(100) || true' })", { onCancelable: (fn) => { cancel = fn; } });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const comment = { $regex: '^rosetta-studio-' };
      const before = await run(`db.adminCommand({ currentOp: true, 'command.comment': ${JSON.stringify(comment)} })`);
      assert.equal(before.success, true, before.error);
      assert.ok(String(before.data[0].inprog).includes('live_slow'), 'the query is not running on the server');
      await cancel();
      assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
      assert.ok(Date.now() - started < 8000, 'Stop took too long');
      await new Promise((resolve) => setTimeout(resolve, 500));
      const after = await run(`db.adminCommand({ currentOp: true, 'command.comment': ${JSON.stringify(comment)} })`);
      assert.equal(after.data[0].inprog, '[]');
    });

    it('a connection string with the login in the form fields', async () => {
      if (conn.connectionString) return;
      const port = conn.port || 27017;
      const fromString = { ...conn, connectionString: `mongodb://${conn.host}:${port}/${database}`, host: '' };
      assert.equal(await def.test(fromString), true);
      const result = await def.query(fromString, 'db.live_orders.countDocuments({})');
      assert.equal(result.success, true, result.error);
      assert.equal(result.data[0].count >= 2, true);
    });

    it('a wrong password reads plainly', async () => {
      if (conn.authType !== 'password') return;
      await assert.rejects(def.test({ ...conn, password: `${conn.password}-wrong` }), /refused the sign-in/);
    });
  },
});
