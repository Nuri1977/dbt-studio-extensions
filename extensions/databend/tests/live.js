// Live tests against a real Databend (the datafuselabs/databend Docker image,
// or Databend Cloud with DATABEND_SSL=1 and DATABEND_PORT=443).
// Not part of `npm test`: run `npm run test:live` at the repository root.
// Skipped unless DATABEND_HOST is set and the server answers.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const database = process.env.DATABEND_DATABASE || 'studio_live';

suite({
  name: 'Databend',
  prefix: 'DATABEND',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'databend',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', e.flag('SSL') ? 443 : 8000),
    username: e.text('USER', 'databend'),
    password: e.text('PASSWORD', ''),
    database,
    ssl: e.flag('SSL'),
    trustServerCertificate: e.flag('TRUST_CERT'),
  }),
  // The check database does not exist yet on a new server.
  setupConn: (conn) => ({ ...conn, database: 'default' }),
  setup: [
    `CREATE DATABASE IF NOT EXISTS ${database}`,
    `DROP VIEW IF EXISTS ${database}.live_totals`,
    `DROP TABLE IF EXISTS ${database}.live_orders`,
    `CREATE TABLE ${database}.live_orders (id BIGINT, customer VARCHAR(40), amount DECIMAL(10,2), ordered DATE)`,
    `INSERT INTO ${database}.live_orders VALUES (1, 'ada', 12.50, '2026-01-02'), (9007199254740993, 'linus', 7.25, '2026-02-03')`,
    `CREATE VIEW ${database}.live_totals AS SELECT customer, sum(amount) AS total FROM ${database}.live_orders GROUP BY customer`,
  ],
  checkSql: 'SELECT id, customer, amount, ordered FROM live_orders ORDER BY customer',
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['id', 'customer', 'amount', 'ordered']);
    assert.equal(rows[0].customer, 'ada');
    assert.equal(rows[0].amount, '12.50');
    assert.equal(String(rows[1].id), '9007199254740993');
  },
  notebookSql: 'SELECT customer, total FROM live_totals ORDER BY total DESC',
  table: { schema: database, name: 'live_orders' },
  pickers: [{ channel: 'databend:list-databases', expect: (items) => assert.ok(hasItem(items, database), JSON.stringify(items)) }],
  extra: ({ it, def, conn }) => {
    it('Stop ends a running statement', async () => {
      let cancel = null;
      const started = Date.now();
      // A scan of 100 billion generated rows, long enough to be stopped.
      const running = def.query(conn, 'SELECT count(*) FROM numbers(100000000000) WHERE number % 7 = 3', {
        onCancelable: (fn) => (cancel = fn),
      });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      assert.equal(typeof cancel, 'function');
      await cancel();
      const answer = await running;
      assert.ok(Date.now() - started < 15000, 'took too long');
      assert.equal(answer.success, false);
      assert.equal(answer.error, 'Query cancelled');
    });
  },
  teardown: [`DROP VIEW IF EXISTS ${database}.live_totals`, `DROP TABLE IF EXISTS ${database}.live_orders`],
});
