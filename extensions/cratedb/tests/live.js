// Live tests against a real CrateDB (the `crate` Docker image, or CrateDB
// Cloud with CRATEDB_SSLMODE=require). Not part of `npm test`: run `npm run test:live`
// at the repository root. Skipped unless CRATEDB_HOST is set and the server
// answers.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const schema = process.env.CRATEDB_SCHEMA || 'studio_live';

suite({
  name: 'CrateDB',
  prefix: 'CRATEDB',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'cratedb',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 5432),
    username: e.text('USER', 'crate'),
    password: e.text('PASSWORD', ''),
    database: e.text('DATABASE', 'crate'),
    schema,
    sslmode: e.text('SSLMODE', 'disable'),
  }),
  // The schema does not exist yet on a new node: CrateDB makes it with the
  // first table in it.
  setupConn: (conn) => ({ ...conn, schema: 'doc' }),
  setup: [
    `DROP VIEW IF EXISTS ${schema}.live_totals`,
    `DROP TABLE IF EXISTS ${schema}.live_orders`,
    `CREATE TABLE ${schema}.live_orders (id BIGINT PRIMARY KEY, customer TEXT, amount NUMERIC(10,2), ordered TIMESTAMP)`,
    `INSERT INTO ${schema}.live_orders VALUES (1, 'ada', 12.50, '2026-01-02'), (9007199254740993, 'linus', 7.25, '2026-02-03')`,
    // Rows are visible to queries after the next refresh; this makes it now.
    `REFRESH TABLE ${schema}.live_orders`,
    `CREATE VIEW ${schema}.live_totals AS SELECT customer, sum(amount) AS total FROM ${schema}.live_orders GROUP BY customer`,
  ],
  // Unqualified: the schema is the connection's search path.
  checkSql: 'SELECT id, customer, amount, ordered FROM live_orders ORDER BY customer',
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['id', 'customer', 'amount', 'ordered']);
    assert.equal(rows[0].customer, 'ada');
    assert.equal(rows[0].amount, '12.50');
    assert.equal(String(rows[1].id), '9007199254740993');
  },
  notebookSql: 'SELECT customer, total FROM live_totals ORDER BY total DESC',
  table: { schema, name: 'live_orders' },
  pickers: [{ channel: 'cratedb:list-schemas', expect: (items) => assert.ok(hasItem(items, schema), JSON.stringify(items)) }],
  // Stop goes its own way here, so it is tried on the real server.
  extra: ({ it, def, conn }) => {
    it('Stop ends a running statement', async () => {
      let cancel = null;
      const started = Date.now();
      const running = def.query(conn, 'SELECT count(*) FROM generate_series(1, 2000000000) AS g(x) WHERE x % 7 = 3', { onCancelable: (fn) => (cancel = fn) });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      assert.equal(typeof cancel, 'function');
      await cancel();
      assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
      assert.ok(Date.now() - started < 15000, 'took too long');
      assert.equal((await def.query(conn, 'SELECT 1 AS one')).success, true);
    });
  },
  teardown: [`DROP VIEW IF EXISTS ${schema}.live_totals`, `DROP TABLE IF EXISTS ${schema}.live_orders`],
});
