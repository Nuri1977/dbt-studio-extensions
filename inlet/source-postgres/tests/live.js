// Live test against a real PostgreSQL server, through the Inlet core, into a
// DuckDB warehouse. Not part of `npm test`: run `npm run test:live` at the
// repository root. Skipped unless INLET_POSTGRES_HOST is set and the server
// answers. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
//
//   INLET_POSTGRES_HOST=localhost INLET_POSTGRES_PORT=5432 INLET_POSTGRES_USER=postgres \
//   INLET_POSTGRES_PASSWORD=... INLET_POSTGRES_DATABASE=postgres node --test tests/live.js
const { runLiveSourceSuite } = require('../../core/tests/support/liveSqlSource');
const connector = require('../main');
const { connection } = require('../lib/postgresSource');

const e = process.env;
runLiveSourceSuite({
  name: 'PostgreSQL',
  type: 'postgres',
  connector,
  connection,
  schema: 'inlet_live',
  bigId: '9007199254740993',
  login: {
    host: e.INLET_POSTGRES_HOST,
    port: Number(e.INLET_POSTGRES_PORT || 5432),
    username: e.INLET_POSTGRES_USER || 'postgres',
    password: e.INLET_POSTGRES_PASSWORD || '',
    database: e.INLET_POSTGRES_DATABASE || 'postgres',
  },

  setup: (s) => [
    `DROP SCHEMA IF EXISTS ${s} CASCADE`,
    `CREATE SCHEMA ${s}`,
    `CREATE TABLE ${s}.customers (id BIGINT PRIMARY KEY, name TEXT, amount NUMERIC(10,2), attributes JSONB, tags TEXT[], signed_up DATE, updated_at TIMESTAMP)`,
    `INSERT INTO ${s}.customers VALUES
      (1, 'Ada', 12.50, '{"tier": "gold"}', ARRAY['vip'], DATE '2026-01-02', TIMESTAMP '2026-03-01 10:00:00'),
      (2, 'Linus', 7.25, NULL, ARRAY[]::TEXT[], DATE '2026-02-03', TIMESTAMP '2026-03-01 10:00:00'),
      (9007199254740993, 'Grace', NULL, '{"tier": "silver"}', NULL, NULL, TIMESTAMP '2026-03-02 09:30:00.123456')`,
    `CREATE TABLE ${s}.orders (order_id BIGINT, customer_id BIGINT, total DOUBLE PRECISION, paid BOOLEAN)`,
    `INSERT INTO ${s}.orders SELECT i, (i % 3) + 1, i * 1.5, i % 2 = 0 FROM generate_series(1, 2500) AS i`,
    `CREATE VIEW ${s}.paid_orders AS SELECT order_id, total FROM ${s}.orders WHERE paid`,
  ],
  change: (s) => [
    `UPDATE ${s}.customers SET name = 'Ada L.', updated_at = TIMESTAMP '2026-03-05 08:00:00' WHERE id = 1`,
    `INSERT INTO ${s}.customers (id, name, updated_at) VALUES (4, 'Edsger', TIMESTAMP '2026-03-05 08:00:00')`,
  ],
  teardown: (s) => [`DROP SCHEMA IF EXISTS ${s} CASCADE`],
});
