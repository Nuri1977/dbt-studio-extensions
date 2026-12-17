// Live tests against a real MindsDB (the mindsdb/mindsdb Docker image or a
// pip install), over its MySQL API.
// Not part of `npm test`: run `npm run test:live` at the repository root.
// Skipped unless MINDSDB_HOST is set and the server answers.
//
// The check table lives in a DuckDB integration that the test makes inside
// MindsDB (DuckDB ships with MindsDB, so no other server is needed), and the
// check view in the default project.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const integration = process.env.MINDSDB_LIVE_DATABASE || 'studio_live';
const file = `/root/mdb_storage/${integration}.duckdb`;

suite({
  name: 'MindsDB',
  prefix: 'MINDSDB',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'mindsdb',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 47335),
    username: e.text('USER', 'mindsdb'),
    password: e.text('PASSWORD', ''),
    database: 'mindsdb',
    ssl: e.flag('SSL'),
    trustServerCertificate: e.flag('TRUST_CERT'),
  }),
  setup: [
    'DROP VIEW IF EXISTS mindsdb.live_totals',
    `DROP DATABASE IF EXISTS ${integration}`,
    `CREATE DATABASE ${integration} WITH ENGINE = 'duckdb', PARAMETERS = {"database": "${file}"}`,
    // DuckDB DDL sent as a native query runs, but MindsDB answers it with
    // "'OkResponse' object has no attribute 'data_frame'" (it expects rows);
    // hence ignoreSetupErrors. The check query below proves the data is there.
    `SELECT * FROM ${integration} (DROP TABLE IF EXISTS live_orders)`,
    `SELECT * FROM ${integration} (CREATE TABLE live_orders (id BIGINT PRIMARY KEY, customer VARCHAR, amount DECIMAL(10,2), ordered DATE))`,
    `SELECT * FROM ${integration} (INSERT INTO live_orders VALUES (1, 'ada', 12.50, DATE '2026-01-02'), (9007199254740993, 'linus', 7.25, DATE '2026-02-03'))`,
    `CREATE VIEW mindsdb.live_totals AS (SELECT customer, SUM(amount) AS total FROM ${integration}.live_orders GROUP BY customer)`,
  ],
  ignoreSetupErrors: true,
  checkSql: `SELECT id, customer, amount, ordered FROM ${integration}.live_orders ORDER BY customer`,
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['id', 'customer', 'amount', 'ordered']);
    assert.equal(rows[0].customer, 'ada');
    assert.equal(rows[0].amount, '12.50');
    assert.equal(rows[0].ordered, '2026-01-02');
    assert.equal(String(rows[1].id), '9007199254740993');
  },
  // Unqualified: the connection's default project is mindsdb.
  notebookSql: 'SELECT customer, total FROM live_totals ORDER BY total DESC',
  expectNotebook: (rows) => {
    assert.deepEqual(rows.map((r) => r.customer), ['ada', 'linus']);
  },
  table: { schema: integration, name: 'live_orders' },
  pickers: [
    {
      channel: 'mindsdb:list-databases',
      expect: (items) => {
        assert.ok(hasItem(items, 'mindsdb'), JSON.stringify(items));
        assert.ok(hasItem(items, integration), JSON.stringify(items));
        assert.ok(!hasItem(items, 'information_schema'), JSON.stringify(items));
      },
    },
  ],
  extra: ({ it, def, conn }) => {
    it('the Data tree shows the project view with its columns', async () => {
      const { tables } = await def.extractSchema(conn);
      const view = tables.find((t) => t.schema === 'mindsdb' && t.name === 'live_totals');
      assert.ok(view, 'mindsdb.live_totals not in the tree');
      assert.equal(view.type, 'VIEW');
      assert.deepEqual(view.columns.map((c) => c.name), ['customer', 'total']);
      const table = tables.find((t) => t.schema === integration && t.name === 'live_orders');
      assert.deepEqual(table.columns.map((c) => c.name), ['id', 'customer', 'amount', 'ordered']);
      assert.ok(!tables.some((t) => t.schema === 'information_schema' || t.schema === 'log'));
    });

    it('Test Connection names a default project that does not exist', async () => {
      await assert.rejects(def.test({ ...conn, database: 'studio_live_no_such_project' }), /no project or database named/);
    });

    it('Stop gives the grid back at once and the next query works', async () => {
      let cancel = null;
      const started = Date.now();
      // A count over a few billion generated rows keeps DuckDB busy for
      // several seconds.
      const running = def.query(
        conn,
        `SELECT * FROM ${integration} (SELECT count(*) AS n FROM range(4000000000) t(i) WHERE i % 7 = 3)`,
        { onCancelable: (fn) => (cancel = fn) },
      );
      await new Promise((resolve) => setTimeout(resolve, 1500));
      assert.equal(typeof cancel, 'function');
      await cancel();
      const answer = await running;
      assert.ok(Date.now() - started < 5000, 'took too long');
      assert.deepEqual(answer, { success: false, error: 'Query cancelled' });
      const next = await def.query(conn, 'SELECT 1 AS ok', {});
      assert.equal(next.success, true, next.error);
    });
  },
  teardown: ['DROP VIEW IF EXISTS mindsdb.live_totals', `DROP DATABASE IF EXISTS ${integration}`],
});
