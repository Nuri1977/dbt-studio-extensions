// Live tests against a real Flink SQL Gateway (the `flink` profile of
// scripts/live/compose.yml: a JobManager, a TaskManager and the gateway,
// with a shared warehouse folder for filesystem tables).
// Not part of `npm test`: run `npm run test:live` at the repository root.
// Skipped unless FLINK_HOST is set and the gateway answers.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const database = process.env.FLINK_DATABASE || 'studio_live';
// A folder every Flink container sees (the compose file's flink-warehouse
// volume).
const warehouse = (process.env.FLINK_WAREHOUSE || '/opt/flink/warehouse').replace(/\/$/, '');

// The check database is made by the session init SQL: Flink's default
// catalog is in memory, so every new session needs it again.
const initSql = `CREATE DATABASE IF NOT EXISTS ${database}`;

suite({
  name: 'Apache Flink',
  prefix: 'FLINK',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'flink',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', e.flag('SSL') ? 443 : 8083),
    username: e.text('USER', ''),
    password: e.text('PASSWORD', ''),
    catalog: 'default_catalog',
    database,
    mode: 'batch',
    maxRows: 1000,
    initSql,
    ssl: e.flag('SSL'),
    trustServerCertificate: e.flag('TRUST_CERT'),
  }),
  setup: [
    `DROP VIEW IF EXISTS ${database}.live_totals`,
    `DROP TABLE IF EXISTS ${database}.live_orders`,
    `CREATE TABLE ${database}.live_orders (id BIGINT, customer STRING, amount DECIMAL(10,2), ordered DATE)
       WITH ('connector' = 'filesystem', 'path' = 'file://${warehouse}/${database}/live_orders', 'format' = 'csv')`,
    // OVERWRITE: the files outlive the in-memory table definition.
    `INSERT OVERWRITE ${database}.live_orders VALUES
       (1, 'ada', CAST(12.50 AS DECIMAL(10,2)), DATE '2026-01-02'),
       (9007199254740993, 'linus', CAST(7.25 AS DECIMAL(10,2)), DATE '2026-02-03')`,
    `CREATE VIEW ${database}.live_totals AS SELECT customer, SUM(amount) AS total FROM ${database}.live_orders GROUP BY customer`,
  ],
  checkSql: 'SELECT id, customer, amount, ordered FROM live_orders ORDER BY customer',
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['id', 'customer', 'amount', 'ordered']);
    assert.equal(rows[0].customer, 'ada');
    assert.equal(rows[0].amount, '12.50');
    assert.equal(rows[0].ordered, '2026-01-02');
    assert.equal(String(rows[1].id), '9007199254740993');
  },
  notebookSql: 'SELECT customer, total FROM live_totals ORDER BY total DESC',
  expectNotebook: (rows) => assert.deepEqual(rows.map((r) => r.customer), ['ada', 'linus']),
  table: { schema: database, name: 'live_orders' },
  pickers: [
    { channel: 'flink:list-catalogs', expect: (items) => assert.ok(hasItem(items, 'default_catalog'), JSON.stringify(items)) },
    {
      channel: 'flink:list-databases',
      args: (conn) => [conn, 'default_catalog'],
      expect: (items) => assert.ok(hasItem(items, database), JSON.stringify(items)),
    },
  ],
  extra: ({ it, def, conn }) => {
    it('the Data tree tells the view from the table', async () => {
      const { tables } = await def.extractSchema(conn);
      const view = tables.find((t) => t.schema === database && t.name === 'live_totals');
      assert.ok(view, 'live_totals missing');
      assert.equal(view.type, 'VIEW');
    });

    it('Stop cancels a running batch job', async () => {
      await def.query(conn, "CREATE TEMPORARY TABLE IF NOT EXISTS live_gen (x BIGINT) WITH ('connector' = 'datagen', 'number-of-rows' = '5000000000')", {});
      let cancel = null;
      const started = Date.now();
      const running = def.query(conn, 'SELECT count(*) FROM live_gen', { onCancelable: (fn) => (cancel = fn) });
      await new Promise((resolve) => setTimeout(resolve, 3000));
      assert.equal(typeof cancel, 'function');
      await cancel();
      const answer = await running;
      assert.ok(Date.now() - started < 20000, 'took too long');
      assert.deepEqual(answer, { success: false, error: 'Query cancelled' });
    });

    it('a streaming query stops at the row limit and its job is cancelled', async () => {
      const streaming = { ...conn, mode: 'streaming', maxRows: 5, streamSeconds: 60 };
      const created = await def.query(
        streaming,
        "CREATE TEMPORARY TABLE IF NOT EXISTS live_stream (k INT, v BIGINT) WITH ('connector' = 'datagen', 'rows-per-second' = '20', 'fields.k.min' = '1', 'fields.k.max' = '3')",
        {},
      );
      assert.equal(created.success, true, created.error);
      const started = Date.now();
      const answer = await def.query(streaming, 'SELECT k, v FROM live_stream', {});
      assert.equal(answer.success, true, answer.error);
      assert.equal(answer.rowCount, 5);
      assert.ok(Date.now() - started < 30000, 'took too long');
    });

    it('a streaming aggregation is read until the time limit and shown as a table', async () => {
      const streaming = { ...conn, mode: 'streaming', maxRows: 100, streamSeconds: 6 };
      const answer = await def.query(streaming, 'SELECT k, COUNT(*) AS n FROM live_stream GROUP BY k', {});
      assert.equal(answer.success, true, answer.error);
      assert.ok(answer.rowCount >= 1 && answer.rowCount <= 3, JSON.stringify(answer.data));
      assert.equal(new Set(answer.data.map((r) => r.k)).size, answer.rowCount);
    });

    it('a bad init statement is reported by Test Connection', async () => {
      await assert.rejects(def.test({ ...conn, initSql: 'CREATE TABLE broken (' }), /Session init SQL, statement 1, failed/);
    });
  },
  teardown: [`DROP VIEW IF EXISTS ${database}.live_totals`, `DROP TABLE IF EXISTS ${database}.live_orders`],
});
