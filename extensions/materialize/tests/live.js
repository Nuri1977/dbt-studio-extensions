// Live tests against a real Materialize (the materialized container or
// Materialize Cloud with MATERIALIZE_SSLMODE=require). Not part of `npm test`:
// run `npm run test:live` at the repository root. Skipped unless
// MATERIALIZE_HOST is set and the server answers.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const schema = process.env.MATERIALIZE_SCHEMA || 'public';

suite({
  name: 'Materialize',
  prefix: 'MATERIALIZE',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'materialize',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 6875),
    username: e.text('USER', 'materialize'),
    password: e.text('PASSWORD', ''),
    database: e.text('DATABASE', 'materialize'),
    schema,
    cluster: e.text('CLUSTER', 'quickstart'),
    sslmode: e.text('SSLMODE', 'disable'),
  }),
  setup: [
    `DROP VIEW IF EXISTS ${schema}.live_totals`,
    `DROP TABLE IF EXISTS ${schema}.live_orders`,
    `CREATE TABLE ${schema}.live_orders (id BIGINT, customer TEXT, amount NUMERIC(10,2), ordered DATE)`,
    `INSERT INTO ${schema}.live_orders VALUES (1, 'ada', 12.50, '2026-01-02'), (9007199254740993, 'linus', 7.25, '2026-02-03')`,
    `CREATE VIEW ${schema}.live_totals AS SELECT customer, sum(amount) AS total FROM ${schema}.live_orders GROUP BY customer`,
  ],
  checkSql: `SELECT id, customer, amount, ordered FROM ${schema}.live_orders ORDER BY customer`,
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['id', 'customer', 'amount', 'ordered']);
    assert.equal(rows[0].customer, 'ada');
    assert.equal(String(rows[1].id), '9007199254740993');
  },
  notebookSql: `SELECT customer, total FROM ${schema}.live_totals ORDER BY customer`,
  table: { schema, name: 'live_orders' },
  pickers: [{ channel: 'materialize:list-clusters', expect: (items) => assert.ok(hasItem(items, 'quickstart'), JSON.stringify(items)) }],
  teardown: [`DROP VIEW IF EXISTS ${schema}.live_totals`, `DROP TABLE IF EXISTS ${schema}.live_orders`],
});
