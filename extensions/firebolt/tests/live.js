// Live tests against a real Firebolt Core (the free, self-hosted Docker
// image ghcr.io/firebolt-db/firebolt-core). Not part of `npm test`: run
// `npm run test:live` at the repository root. Skipped unless FIREBOLT_HOST
// is set and Core answers.
//
//   docker run -d --name firebolt-core -p 3473:3473 ghcr.io/firebolt-db/firebolt-core:preview-rc
//   FIREBOLT_HOST=127.0.0.1 npm run test:live -- firebolt
//
// FIREBOLT_DBT=<path to dbt> also runs dbt debug (dbt-firebolt reaches Core
// only on localhost:3473).
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const schema = process.env.FIREBOLT_SCHEMA || 'public';

suite({
  name: 'Firebolt',
  prefix: 'FIREBOLT',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'firebolt',
    name: 'live',
    mode: 'core',
    host: e.text('HOST'),
    port: e.number('PORT', 3473),
    secure: e.flag('SECURE'),
    database: e.text('DATABASE', 'firebolt'),
    schema,
  }),
  setup: [
    'DROP VIEW IF EXISTS live_totals',
    'DROP TABLE IF EXISTS live_orders',
    'CREATE FACT TABLE live_orders (id BIGINT NOT NULL, customer TEXT, amount NUMERIC(10, 2), ordered DATE) PRIMARY INDEX id',
    "INSERT INTO live_orders VALUES (1, 'ada', 12.50, '2026-01-02'), (9007199254740993, 'linus', 7.25, '2026-02-03')",
    'CREATE VIEW live_totals AS SELECT customer, sum(amount) AS total FROM live_orders GROUP BY customer',
  ],
  checkSql: 'SELECT id, customer, amount, ordered FROM live_orders ORDER BY customer',
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['id', 'customer', 'amount', 'ordered']);
    assert.equal(rows[0].customer, 'ada');
    assert.equal(String(rows[1].id), '9007199254740993');
  },
  notebookSql: 'SELECT customer, total FROM live_totals ORDER BY total DESC',
  table: { schema, name: 'live_orders' },
  pickers: [{ channel: 'firebolt:list-databases', expect: (items) => assert.ok(hasItem(items, 'firebolt'), JSON.stringify(items)) }],
  extra: ({ it, def, conn }) => {
    it('Stop ends a running statement', async () => {
      let cancel = null;
      const started = Date.now();
      const running = def.query(conn, 'SELECT count(*) FROM generate_series(1, 5000000000) AS g(x) WHERE x % 7 = 3', {
        onCancelable: (fn) => (cancel = fn),
      });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await cancel();
      assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
      assert.ok(Date.now() - started < 15000, 'took too long');
      assert.equal((await def.query(conn, 'SELECT 1 AS one')).success, true);
    });
  },
  teardown: ['DROP VIEW IF EXISTS live_totals', 'DROP TABLE IF EXISTS live_orders'],
});
