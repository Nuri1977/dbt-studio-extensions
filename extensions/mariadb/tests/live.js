// Live tests against a real MariaDB (the Docker image or a hosted server).
// Not part of `npm test`: run `npm run test:live` at the repository root.
// Skipped unless MARIADB_HOST is set and the server answers.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const database = process.env.MARIADB_DATABASE || 'studio_live';

suite({
  name: 'MariaDB',
  prefix: 'MARIADB',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'mariadb',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 3306),
    username: e.text('USER', 'root'),
    password: e.text('PASSWORD', ''),
    database,
    ssl: e.flag('SSL'),
    trustServerCertificate: e.flag('TRUST_CERT'),
  }),
  // The check database does not exist yet on a new server.
  setupConn: (conn) => ({ ...conn, database: 'information_schema' }),
  setup: [
    `CREATE DATABASE IF NOT EXISTS ${database}`,
    `DROP VIEW IF EXISTS ${database}.live_totals`,
    `DROP TABLE IF EXISTS ${database}.live_orders`,
    `CREATE TABLE ${database}.live_orders (id BIGINT PRIMARY KEY, customer VARCHAR(40), amount DECIMAL(10,2), ordered DATE)`,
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
  pickers: [{ channel: 'mariadb:list-databases', expect: (items) => assert.ok(hasItem(items, database), JSON.stringify(items)) }],
  teardown: [`DROP VIEW IF EXISTS ${database}.live_totals`, `DROP TABLE IF EXISTS ${database}.live_orders`],
});
