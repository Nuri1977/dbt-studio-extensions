// Live tests against a real Vertica (the Community Edition image or a
// cluster). Not part of `npm test`: run `npm run test:live` at the
// repository root. Skipped unless VERTICA_HOST is set and the server answers.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const schema = process.env.VERTICA_SCHEMA || 'studio_live';

suite({
  name: 'Vertica',
  prefix: 'VERTICA',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'vertica',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 5433),
    username: e.text('USER', 'dbadmin'),
    password: e.text('PASSWORD', ''),
    database: e.text('DATABASE', 'VMart'),
    schema,
    sslmode: e.text('SSLMODE', 'disable'),
  }),
  setupConn: (conn) => ({ ...conn, schema: 'public' }),
  setup: [
    `CREATE SCHEMA IF NOT EXISTS ${schema}`,
    `DROP VIEW IF EXISTS ${schema}.live_totals`,
    `DROP TABLE IF EXISTS ${schema}.live_orders CASCADE`,
    `CREATE TABLE ${schema}.live_orders (id INT PRIMARY KEY, customer VARCHAR(40), amount NUMERIC(10,2), ordered DATE)`,
    `INSERT INTO ${schema}.live_orders SELECT 1, 'ada', 12.50, DATE '2026-01-02' UNION ALL SELECT 9007199254740993, 'linus', 7.25, DATE '2026-02-03'`,
    'COMMIT',
    `CREATE VIEW ${schema}.live_totals AS SELECT customer, sum(amount) AS total FROM ${schema}.live_orders GROUP BY customer`,
  ],
  // Unqualified: the schema is the session's search path.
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
  pickers: [{ channel: 'vertica:list-schemas', expect: (items) => assert.ok(hasItem(items, schema), JSON.stringify(items)) }],
  teardown: [`DROP VIEW IF EXISTS ${schema}.live_totals`, `DROP TABLE IF EXISTS ${schema}.live_orders CASCADE`],
});
