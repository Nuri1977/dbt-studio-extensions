// Live tests against a real HeavyDB server (see scripts/live/compose.yml,
// profile heavyai: the free OmniSciDB open-source CPU image, the same
// engine and Thrift API as HEAVY.AI). Not part of `npm test`: run
// `npm run test:live` at the repository root. Skipped unless HEAVYAI_HOST
// is set and the server answers.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

// HEAVY.AI's default database is heavyai; OmniSciDB's is omnisci.
const database = process.env.HEAVYAI_DATABASE || 'heavyai';

// HeavyDB has no sleep function and refuses loop joins over two large
// tables: Stop and the query timeout are checked with a non-equi join of
// about 10 million rows against 1,000 (15 to 40 seconds on a CPU).
const SLOW_SQL = 'SELECT COUNT(*) AS n FROM live_nums a, live_small b WHERE a.x * 3 < b.x + MOD(a.x, 7)';

// live_nums: 1..10, then doubled 20 times (x + current count keeps the
// values distinct): 10,485,760 rows.
const doubling = [];
for (let i = 0, count = 10; i < 20; i += 1, count *= 2) doubling.push(`INSERT INTO live_nums SELECT x + ${count} FROM live_nums`);

suite({
  name: 'HEAVY.AI',
  prefix: 'HEAVYAI',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'heavyai',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 6278),
    username: e.text('USER', 'admin'),
    password: e.text('PASSWORD', 'HyperInteractive'),
    database,
  }),
  setup: [
    'DROP VIEW IF EXISTS live_totals',
    'DROP TABLE IF EXISTS live_orders',
    'DROP TABLE IF EXISTS live_nums',
    'DROP TABLE IF EXISTS live_small',
    'CREATE TABLE live_orders (id BIGINT, customer TEXT ENCODING DICT(32), amount DECIMAL(10,2), ordered DATE, paid BOOLEAN, at_ts TIMESTAMP(3), note TEXT ENCODING NONE, tags TEXT[], location GEOMETRY(POINT, 4326))',
    "INSERT INTO live_orders VALUES (1, 'ada', 12.50, '2026-01-02', 'true', '2026-01-02 10:11:12.345', 'first; with a semicolon', ARRAY['a', 'b'], 'POINT(21.43 41.99)')",
    "INSERT INTO live_orders VALUES (9007199254740993, 'linus', 7.25, '2026-02-03', 'false', '2026-02-03 00:00:00.000', NULL, NULL, NULL)",
    'CREATE VIEW live_totals AS SELECT customer, SUM(amount) AS total FROM live_orders GROUP BY customer',
    'CREATE TABLE live_nums (x BIGINT)',
    // One row per INSERT: OmniSciDB 5 takes no multi-row VALUES.
    ...Array.from({ length: 10 }, (_, i) => `INSERT INTO live_nums VALUES (${i + 1})`),
    ...doubling,
    'CREATE TABLE live_small AS SELECT x FROM live_nums WHERE x <= 1000',
  ],
  checkSql: 'SELECT id, customer, amount, ordered FROM live_orders ORDER BY customer',
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['id', 'customer', 'amount', 'ordered']);
    assert.deepEqual(result.fields.map((f) => f.dataTypeName), ['BIGINT', 'TEXT', 'DECIMAL(10,2)', 'DATE']);
    assert.deepEqual(rows[0], { id: 1, customer: 'ada', amount: '12.50', ordered: '2026-01-02' });
    assert.equal(rows[1].id, '9007199254740993');
  },
  notebookSql: 'SELECT customer, total FROM live_totals ORDER BY total DESC',
  expectNotebook: (rows) => {
    assert.deepEqual(rows.map((row) => row.customer), ['ada', 'linus']);
  },
  table: { schema: database, name: 'live_orders' },
  pickers: [
    {
      channel: 'heavyai:list-databases',
      expect: (items) => assert.ok(hasItem(items, database), JSON.stringify(items)),
    },
  ],
  dbt: false,
  extra: ({ it, def, conn }) => {
    // No ORDER BY here: OmniSciDB 5 cannot sort rows that carry geometry,
    // arrays or TEXT ENCODING NONE.
    it('booleans, timestamps, text arrays and geometry come back typed', async () => {
      const sql = 'SELECT paid, at_ts, note, tags, location FROM live_orders WHERE id ';
      const first = await def.query(conn, `${sql}= 1`, {});
      assert.equal(first.success, true, first.error);
      assert.deepEqual(first.data[0], {
        paid: true,
        at_ts: '2026-01-02 10:11:12.345',
        note: 'first; with a semicolon',
        tags: ['a', 'b'],
        location: first.data[0].location,
      });
      assert.match(first.data[0].location, /^POINT \(21\.4\d* 41\.9\d*\)$/);
      assert.deepEqual(
        first.fields.map((f) => f.dataTypeName),
        ['BOOLEAN', 'TIMESTAMP(3)', 'TEXT ENCODING NONE', 'TEXT[]', 'GEOMETRY(POINT, 4326)'],
      );
      const second = await def.query(conn, `${sql}<> 1`, {});
      assert.equal(second.success, true, second.error);
      assert.deepEqual(second.data, [{ paid: false, at_ts: '2026-02-03 00:00:00.000', note: null, tags: null, location: null }]);
    });

    it('the Data tree has the view, the column types and the database as its top level', async () => {
      const { tables } = await def.extractSchema(conn);
      const find = (name) => tables.find((t) => t.name === name);
      assert.ok(tables.every((t) => t.schema === database));
      const orders = find('live_orders');
      assert.deepEqual(orders.columns.map((c) => c.typeName), [
        'BIGINT',
        'TEXT',
        'DECIMAL(10,2)',
        'DATE',
        'BOOLEAN',
        'TIMESTAMP(3)',
        'TEXT ENCODING NONE',
        'TEXT[]',
        'GEOMETRY(POINT, 4326)',
      ]);
      assert.equal(find('live_totals').type, 'VIEW');
      assert.deepEqual(find('live_totals').columns.map((c) => c.name), ['customer', 'total']);
    });

    it('a table can be named with its database, as the Data tree writes it', async () => {
      const result = await def.query(conn, `SELECT COUNT(*) AS n FROM "${database}"."live_orders"`, {});
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data, [{ n: 2 }]);
    });

    it('several statements run in order (a ; inside a string is kept) and the last result is shown', async () => {
      const result = await def.query(
        conn,
        "UPDATE live_orders SET customer = 'ada;lovelace' WHERE id = 1; SELECT customer FROM live_orders ORDER BY id;",
        {},
      );
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data.map((row) => row.customer), ['ada;lovelace', 'linus']);
      await def.query(conn, "UPDATE live_orders SET customer = 'ada' WHERE id = 1", {});
    });

    it('a parse error is cut to its first line', async () => {
      const result = await def.query(conn, 'SELECT FROM live_orders', {});
      assert.equal(result.success, false);
      assert.match(result.error, /^SQL Error: /);
      assert.doesNotMatch(result.error, /Was expecting/);
    });

    it('Stop interrupts the query on the server and the next query works', async () => {
      let cancel = null;
      const started = Date.now();
      const running = def.query(conn, SLOW_SQL, { onCancelable: (fn) => (cancel = fn) });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      assert.equal(typeof cancel, 'function');
      await cancel();
      assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
      assert.ok(Date.now() - started < 8000, 'took too long');
      const after = await def.query(conn, 'SELECT COUNT(*) AS n FROM live_small', {});
      assert.deepEqual(after.data, [{ n: 1000 }]);
    });

    it('the query timeout interrupts a long query', async () => {
      const started = Date.now();
      const result = await def.query({ ...conn, queryTimeout: 2 }, SLOW_SQL, {});
      assert.deepEqual(result, { success: false, error: "The query ran longer than this connection's query timeout (2 s) and was stopped" });
      assert.ok(Date.now() - started < 9000, 'took too long');
    });

    it('a wrong password and a missing database say so', async () => {
      await assert.rejects(def.test({ ...conn, password: `${conn.password}-wrong` }), /Authentication failure: check the user name and password/);
      await assert.rejects(def.test({ ...conn, database: 'studio_live_missing' }), /does not exist\. Leave Database empty/);
    });

    it('an empty Database signs in to the user\'s default database', async () => {
      assert.equal(await def.test({ ...conn, database: '' }), true);
    });
  },
  teardown: ['DROP VIEW IF EXISTS live_totals', 'DROP TABLE IF EXISTS live_orders', 'DROP TABLE IF EXISTS live_nums', 'DROP TABLE IF EXISTS live_small'],
});
