// Live tests against a real TimescaleDB (the Docker image or a cloud service with
// TIMESCALEDB_SSLMODE=require). Not part of `npm test`: run `npm run test:live`
// at the repository root. Skipped unless TIMESCALEDB_HOST is set and the server
// answers.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const schema = process.env.TIMESCALEDB_SCHEMA || 'studio_live';

suite({
  name: 'TimescaleDB',
  prefix: 'TIMESCALEDB',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'timescaledb',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 5432),
    username: e.text('USER', 'postgres'),
    password: e.text('PASSWORD', ''),
    database: e.text('DATABASE', 'postgres'),
    schema,
    sslmode: e.text('SSLMODE', 'disable'),
  }),
  // The schema does not exist yet on a new server.
  setupConn: (conn) => ({ ...conn, schema: 'public' }),
  setup: [
    `CREATE SCHEMA IF NOT EXISTS ${schema}`,
    `DROP VIEW IF EXISTS ${schema}.live_totals`,
    `DROP TABLE IF EXISTS ${schema}.live_orders`,
    `CREATE TABLE ${schema}.live_orders (id BIGINT PRIMARY KEY, customer TEXT, amount NUMERIC(10,2), ordered DATE)`,
    `INSERT INTO ${schema}.live_orders VALUES (1, 'ada', 12.50, '2026-01-02'), (9007199254740993, 'linus', 7.25, '2026-02-03')`,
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
  pickers: [{ channel: 'timescaledb:list-schemas', expect: (items) => assert.ok(hasItem(items, schema), JSON.stringify(items)) }],
  teardown: [`DROP VIEW IF EXISTS ${schema}.live_totals`, `DROP TABLE IF EXISTS ${schema}.live_orders`],
});
