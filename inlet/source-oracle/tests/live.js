// Live test against a real Oracle database, through the Inlet core, into a
// DuckDB warehouse. Not part of `npm test`: run `npm run test:live` at the
// repository root. Skipped unless INLET_ORACLE_HOST is set and the database
// answers. Needs INLET_DUCKDB_NODE_API and oracledb in INLET_ORACLE_NODE_MODULES
// (see ../../core/tests/support/studio.js). The tables are made in the
// login's own schema, with quoted lowercase names.
//
//   INLET_ORACLE_HOST=localhost INLET_ORACLE_SERVICE=FREEPDB1 INLET_ORACLE_USER=inlet \
//   INLET_ORACLE_PASSWORD=... node --test tests/live.js
const { runLiveSourceSuite } = require('../../core/tests/support/liveSqlSource');
const connector = require('../main');

const e = process.env;
const drop = (kind, name) => `BEGIN EXECUTE IMMEDIATE 'DROP ${kind} "${name}"${kind === 'TABLE' ? ' PURGE' : ''}'; EXCEPTION WHEN OTHERS THEN NULL; END;`;
runLiveSourceSuite({
  name: 'Oracle',
  type: 'oracle',
  connector,
  schema: (e.INLET_ORACLE_USER || 'inlet').toUpperCase(),
  bigId: '9007199254740993',
  dateIsTimestamp: true,
  connection: {
    connectMode: 'basic',
    host: e.INLET_ORACLE_HOST,
    port: Number(e.INLET_ORACLE_PORT || 1521),
    serviceName: e.INLET_ORACLE_SERVICE || 'FREEPDB1',
    username: e.INLET_ORACLE_USER || 'inlet',
    password: e.INLET_ORACLE_PASSWORD || '',
    database: '',
    schema: '',
  },
  setup: () => [
    drop('VIEW', 'paid_orders'),
    drop('TABLE', 'orders'),
    drop('TABLE', 'customers'),
    `CREATE TABLE "customers" ("id" NUMBER(19) PRIMARY KEY, "name" VARCHAR2(100), "amount" NUMBER(10,2), "attributes" JSON, "signed_up" DATE, "updated_at" TIMESTAMP(6))`,
    `INSERT INTO "customers" VALUES
      (1, 'Ada', 12.50, '{"tier": "gold"}', DATE '2026-01-02', TIMESTAMP '2026-03-01 10:00:00'),
      (2, 'Linus', 7.25, NULL, DATE '2026-02-03', TIMESTAMP '2026-03-01 10:00:00'),
      (9007199254740993, 'Grace', NULL, '{"tier": "silver"}', NULL, TIMESTAMP '2026-03-02 09:30:00.123456')`,
    `CREATE TABLE "orders" ("order_id" NUMBER(19), "customer_id" NUMBER(19), "total" NUMBER, "paid" NUMBER(1))`,
    `INSERT INTO "orders" SELECT LEVEL, MOD(LEVEL, 3) + 1, LEVEL * 1.5, CASE WHEN MOD(LEVEL, 2) = 0 THEN 1 ELSE 0 END FROM dual CONNECT BY LEVEL <= 2500`,
    `CREATE VIEW "paid_orders" AS SELECT "order_id", "total" FROM "orders" WHERE "paid" = 1`,
  ],
  change: () => [
    `UPDATE "customers" SET "name" = 'Ada L.', "updated_at" = TIMESTAMP '2026-03-05 08:00:00' WHERE "id" = 1`,
    `INSERT INTO "customers" ("id", "name", "updated_at") VALUES (4, 'Edsger', TIMESTAMP '2026-03-05 08:00:00')`,
  ],
  teardown: () => [drop('VIEW', 'paid_orders'), drop('TABLE', 'orders'), drop('TABLE', 'customers')],
});
