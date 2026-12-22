// Live test against a real MySQL server, through the Inlet core, into a
// DuckDB warehouse. Not part of `npm test`: run `npm run test:live` at the
// repository root. Skipped unless INLET_MYSQL_HOST is set and the server
// answers. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
//
//   INLET_MYSQL_HOST=127.0.0.1 INLET_MYSQL_PORT=3306 INLET_MYSQL_USER=... \
//   INLET_MYSQL_PASSWORD=... node --test tests/live.js
const { runLiveSourceSuite } = require('../../core/tests/support/liveSqlSource');
const connector = require('../main');
const { connection } = require('../lib/mysqlSource');

const e = process.env;
const DIGITS = '(SELECT 0 AS d UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL SELECT 9)';
runLiveSourceSuite({
  name: 'MySQL',
  type: 'mysql',
  connector,
  connection,
  schema: 'inlet_live',
  bigId: '9007199254740993',
  login: {
    host: e.INLET_MYSQL_HOST,
    port: Number(e.INLET_MYSQL_PORT || 3306),
    username: e.INLET_MYSQL_USER || 'root',
    password: e.INLET_MYSQL_PASSWORD || '',
    database: e.INLET_MYSQL_DATABASE || 'mysql',
  },

  setup: (s) => [
    `DROP DATABASE IF EXISTS ${s}`,
    `CREATE DATABASE ${s}`,
    `CREATE TABLE ${s}.customers (id BIGINT PRIMARY KEY, name VARCHAR(100), amount DECIMAL(10,2), attributes JSON, signed_up DATE, updated_at DATETIME(6))`,
    `INSERT INTO ${s}.customers VALUES
      (1, 'Ada', 12.50, '{"tier": "gold"}', '2026-01-02', '2026-03-01 10:00:00'),
      (2, 'Linus', 7.25, NULL, '2026-02-03', '2026-03-01 10:00:00'),
      (9007199254740993, 'Grace', NULL, '{"tier": "silver"}', NULL, '2026-03-02 09:30:00.123456')`,
    `CREATE TABLE ${s}.orders (order_id BIGINT, customer_id BIGINT, total DOUBLE, paid BOOLEAN)`,
    `INSERT INTO ${s}.orders SELECT i, (i % 3) + 1, i * 1.5, i % 2 = 0 FROM (SELECT a.d + b.d * 10 + c.d * 100 + e.d * 1000 + 1 AS i FROM ${DIGITS} a, ${DIGITS} b, ${DIGITS} c, ${DIGITS} e) seq WHERE i <= 2500`,
    `CREATE VIEW ${s}.paid_orders AS SELECT order_id, total FROM ${s}.orders WHERE paid`,
  ],
  change: (s) => [
    `UPDATE ${s}.customers SET name = 'Ada L.', updated_at = '2026-03-05 08:00:00' WHERE id = 1`,
    `INSERT INTO ${s}.customers (id, name, updated_at) VALUES (4, 'Edsger', '2026-03-05 08:00:00')`,
  ],
  teardown: (s) => [`DROP DATABASE IF EXISTS ${s}`],
});
