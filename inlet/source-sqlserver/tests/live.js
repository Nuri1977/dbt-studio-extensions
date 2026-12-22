// Live test against a real SQL Server, through the Inlet core and this
// repository's SQL Server extension, into a DuckDB warehouse. Not part of
// `npm test`: run `npm run test:live` at the repository root. Skipped unless
// INLET_SQLSERVER_HOST is set and the server answers. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
//
//   INLET_SQLSERVER_HOST=localhost INLET_SQLSERVER_USER=sa INLET_SQLSERVER_PASSWORD=... \
//   INLET_SQLSERVER_DATABASE=inletdb node --test tests/live.js
const { runLiveSourceSuite } = require('../../core/tests/support/liveSqlSource');
const connector = require('../main');
const { connection } = require('../lib/sqlserverSource');

const e = process.env;
runLiveSourceSuite({
  name: 'SQL Server',
  type: 'sqlserver',
  connector,
  connection,
  schema: 'inlet_live',
  bigId: '9007199254740993',
  jsonColumn: false,
  login: {
    host: e.INLET_SQLSERVER_HOST,
    port: Number(e.INLET_SQLSERVER_PORT || 1433),
    username: e.INLET_SQLSERVER_USER || 'sa',
    password: e.INLET_SQLSERVER_PASSWORD || '',
    database: e.INLET_SQLSERVER_DATABASE || 'master',
    encrypt: true,
    trust_server_certificate: true,
  },

  setup: (s) => [
    `DROP VIEW IF EXISTS ${s}.paid_orders`,
    `DROP TABLE IF EXISTS ${s}.orders`,
    `DROP TABLE IF EXISTS ${s}.customers`,
    `DROP SCHEMA IF EXISTS ${s}`,
    `CREATE SCHEMA ${s}`,
    `CREATE TABLE ${s}.customers (id BIGINT PRIMARY KEY, name NVARCHAR(100), amount DECIMAL(10,2), attributes NVARCHAR(MAX), signed_up DATE, updated_at DATETIME2(6))`,
    `INSERT INTO ${s}.customers VALUES
      (1, N'Ada', 12.50, N'{"tier": "gold"}', '2026-01-02', '2026-03-01 10:00:00'),
      (2, N'Linus', 7.25, NULL, '2026-02-03', '2026-03-01 10:00:00'),
      (9007199254740993, N'Grace', NULL, N'{"tier": "silver"}', NULL, '2026-03-02 09:30:00.123456')`,
    `CREATE TABLE ${s}.orders (order_id BIGINT, customer_id BIGINT, total FLOAT, paid BIT)`,
    `WITH n AS (SELECT TOP (2500) ROW_NUMBER() OVER (ORDER BY (SELECT NULL)) AS i FROM sys.all_objects a CROSS JOIN sys.all_objects b)
     INSERT INTO ${s}.orders SELECT i, (i % 3) + 1, i * 1.5, CASE WHEN i % 2 = 0 THEN 1 ELSE 0 END FROM n`,
    `CREATE VIEW ${s}.paid_orders AS SELECT order_id, total FROM ${s}.orders WHERE paid = 1`,
  ],
  change: (s) => [
    `UPDATE ${s}.customers SET name = N'Ada L.', updated_at = '2026-03-05 08:00:00' WHERE id = 1`,
    `INSERT INTO ${s}.customers (id, name, updated_at) VALUES (4, N'Edsger', '2026-03-05 08:00:00')`,
  ],
  teardown: (s) => [`DROP VIEW IF EXISTS ${s}.paid_orders`, `DROP TABLE IF EXISTS ${s}.orders`, `DROP TABLE IF EXISTS ${s}.customers`, `DROP SCHEMA IF EXISTS ${s}`],
});
