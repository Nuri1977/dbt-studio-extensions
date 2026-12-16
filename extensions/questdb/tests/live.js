// Live tests against a real QuestDB (the `questdb/questdb` Docker image,
// or QuestDB Enterprise with QUESTDB_SSLMODE=require). Not part of
// `npm test`: run `npm run test:live` at the repository root. Skipped
// unless QUESTDB_HOST is set and the server answers.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite } = require('../../../scripts/live/harness.cjs');

suite({
  name: 'QuestDB',
  prefix: 'QUESTDB',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'questdb',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 8812),
    username: e.text('USER', 'admin'),
    password: e.text('PASSWORD', 'quest'),
    database: e.text('DATABASE', 'qdb'),
    sslmode: e.text('SSLMODE', 'disable'),
    dbtPort: e.number('DBT_PORT', 9000),
  }),
  setup: [
    'DROP VIEW IF EXISTS studio_live_totals',
    'DROP TABLE IF EXISTS studio_live_orders',
    'CREATE TABLE studio_live_orders (id LONG, customer SYMBOL, amount DECIMAL(10,2), ordered TIMESTAMP) TIMESTAMP(ordered) PARTITION BY DAY',
    "INSERT INTO studio_live_orders VALUES (1, 'ada', 12.50m, '2026-01-02T03:04:05.123456Z'), (9007199254740993, 'linus', 7.25m, '2026-02-03')",
    'CREATE VIEW studio_live_totals AS (SELECT customer, sum(amount) AS total FROM studio_live_orders)',
  ],
  // New rows of a WAL table become readable a moment after the insert.
  checkRetrySeconds: 20,
  checkSql: 'SELECT id, customer, amount, ordered FROM studio_live_orders ORDER BY customer',
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['id', 'customer', 'amount', 'ordered']);
    assert.equal(rows[0].customer, 'ada');
    assert.equal(rows[0].amount, '12.50');
    assert.equal(rows[0].ordered, '2026-01-02 03:04:05.123456');
    assert.equal(String(rows[1].id), '9007199254740993');
  },
  notebookSql: 'SELECT customer, total FROM studio_live_totals ORDER BY total DESC',
  expectNotebook: (rows) => {
    assert.deepEqual(rows.map((row) => row.customer), ['ada', 'linus']);
    assert.equal(rows[0].total, '12.50');
  },
  badSql: 'SELECT * FROM studio_live_no_such_table_x',
  table: { schema: 'public', name: 'studio_live_orders' },
  extra: ({ it, def, conn, run, notebook }) => {
    it("the bad query error is QuestDB's own message", async () => {
      const result = await run('SELECT * FROM studio_live_no_such_table_x');
      assert.equal(result.success, false);
      assert.match(result.error, /table does not exist \[table=studio_live_no_such_table_x\]/);
    });

    it("the Data tree shows QuestDB's types, the designated timestamp and the view", async () => {
      const { tables } = await def.extractSchema(conn);
      const orders = tables.find((t) => t.name === 'studio_live_orders');
      assert.deepEqual(
        orders.columns.map((c) => [c.name, c.typeName, c.nullable]),
        [
          ['id', 'LONG', true],
          ['customer', 'SYMBOL', true],
          ['amount', 'DECIMAL(10,2)', true],
          ['ordered', 'TIMESTAMP (designated)', false],
        ],
      );
      assert.equal(orders.type, 'TABLE');
      assert.equal(orders.schema, 'public');
      const totals = tables.find((t) => t.name === 'studio_live_totals');
      assert.equal(totals.type, 'VIEW');
      assert.deepEqual(totals.columns.map((c) => c.name), ['customer', 'total']);
    });

    it('a notebook cell with SHOW TABLES or a bare table name stays wrapped and answers', async () => {
      const shown = await run(notebook('SHOW TABLES'));
      assert.equal(shown.success, true, shown.error);
      assert.ok(shown.data.some((row) => row.table_name === 'studio_live_orders'));
      const bare = await run(notebook('studio_live_orders', 1));
      assert.equal(bare.success, true, bare.error);
      assert.equal(bare.data.length, 1);
    });

    it('QuestDB dialect: SAMPLE BY, LATEST ON and a time interval', async () => {
      const sampled = await run('SELECT ordered, count() AS n FROM studio_live_orders SAMPLE BY 1M');
      assert.equal(sampled.success, true, sampled.error);
      assert.deepEqual(sampled.data.map((r) => r.ordered), ['2026-01-01 00:00:00.000000', '2026-02-01 00:00:00.000000']);
      const latest = await run('SELECT customer FROM studio_live_orders LATEST ON ordered PARTITION BY customer');
      assert.equal(latest.data.length, 2);
      const january = await run("SELECT id FROM studio_live_orders WHERE ordered IN '2026-01'");
      assert.deepEqual(january.data, [{ id: '1' }]);
    });

    // Stop goes its own way here (the PostgreSQL cancel request), so it is
    // tried on the real server. Uncancelled, the count runs about a minute.
    it('Stop ends a running statement', async () => {
      let cancel = null;
      const started = Date.now();
      const running = def.query(conn, 'SELECT count() FROM long_sequence(10000000000) WHERE x % 7 = 3', {
        onCancelable: (fn) => (cancel = fn),
      });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      assert.equal(typeof cancel, 'function');
      await cancel();
      assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
      assert.ok(Date.now() - started < 15000, 'took too long');
      assert.deepEqual((await def.query(conn, 'SELECT 1 AS one')).data, [{ one: 1 }]);
    });
  },
  teardown: ['DROP VIEW IF EXISTS studio_live_totals', 'DROP TABLE IF EXISTS studio_live_orders'],
});
