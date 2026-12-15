// Live tests against a real StarRocks (FE MySQL port). Not part of `npm test`:
// run `npm run test:live` at the repository root. Skipped unless
// STARROCKS_HOST is set and the server answers.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const database = process.env.STARROCKS_DATABASE || 'studio_live';

suite({
  name: 'StarRocks',
  prefix: 'STARROCKS',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'starrocks',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 9030),
    username: e.text('USER', 'root'),
    password: e.text('PASSWORD', ''),
    database,
    ssl: e.flag('SSL'),
  }),
  // The check database does not exist yet on a new server.
  setupConn: (conn) => ({ ...conn, database: 'information_schema' }),
  setup: [
    `CREATE DATABASE IF NOT EXISTS ${database}`,
    `DROP TABLE IF EXISTS ${database}.live_orders`,
    `CREATE TABLE ${database}.live_orders (id BIGINT, customer VARCHAR(40), amount DECIMAL(10,2), ordered DATE) DUPLICATE KEY(id) DISTRIBUTED BY HASH(id) BUCKETS 1 PROPERTIES ("replication_num" = "1")`,
    `INSERT INTO ${database}.live_orders VALUES (1, 'ada', 12.50, '2026-01-02'), (9007199254740993, 'linus', 7.25, '2026-02-03')`,
  ],
  checkSql: 'SELECT id, customer, amount, ordered FROM live_orders ORDER BY customer',
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['id', 'customer', 'amount', 'ordered']);
    assert.equal(rows[0].customer, 'ada');
    assert.equal(String(rows[1].id), '9007199254740993');
  },
  notebookSql: 'SELECT customer FROM live_orders ORDER BY customer DESC',
  table: { schema: database, name: 'live_orders' },
  pickers: [{ channel: 'starrocks:list-databases', expect: (items) => assert.ok(hasItem(items, database), JSON.stringify(items)) }],
  teardown: [`DROP TABLE IF EXISTS ${database}.live_orders`],
});
