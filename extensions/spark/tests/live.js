// Live tests against a real Apache Spark (the Spark Thrift server). Not part of `npm test`: run
// `npm run test:live` at the repository root. Skipped unless SPARK_HOST is set
// and the server answers.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const schema = process.env.SPARK_SCHEMA || 'studio_live';

suite({
  name: 'Apache Spark',
  prefix: 'SPARK',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'spark',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 10000),
    authType: e.has('PASSWORD') ? 'ldap' : 'none',
    username: e.text('USER', 'studio'),
    password: e.text('PASSWORD'),
    schema,
  }),
  // The check schema does not exist yet on a new server.
  setupConn: (conn) => ({ ...conn, schema: 'default' }),
  setup: [
    `CREATE DATABASE IF NOT EXISTS ${schema}`,
    `DROP TABLE IF EXISTS ${schema}.live_orders`,
    `CREATE TABLE ${schema}.live_orders (id BIGINT, customer STRING, amount DECIMAL(10,2), ordered DATE) USING parquet`,
    `INSERT INTO ${schema}.live_orders VALUES (1, 'ada', CAST(12.50 AS DECIMAL(10,2)), CAST('2026-01-02' AS DATE)), (9007199254740993, 'linus', CAST(7.25 AS DECIMAL(10,2)), CAST('2026-02-03' AS DATE))`,
  ],
  checkSql: `SELECT id, customer, amount, ordered FROM ${schema}.live_orders ORDER BY customer`,
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name.toLowerCase()), ['id', 'customer', 'amount', 'ordered']);
    const byName = Object.fromEntries(rows.map((row) => [String(row.customer || row.CUSTOMER), row]));
    assert.ok(byName.ada && byName.linus, JSON.stringify(rows));
    assert.equal(String(byName.linus.id || byName.linus.ID), '9007199254740993');
  },
  notebookSql: `SELECT customer FROM ${schema}.live_orders ORDER BY customer DESC`,
  table: { schema, name: 'live_orders' },
  pickers: [{ channel: 'spark:list-schemas', expect: (items) => assert.ok(hasItem(items, schema), JSON.stringify(items)) }],
  teardown: [`DROP TABLE IF EXISTS ${schema}.live_orders`],
});
