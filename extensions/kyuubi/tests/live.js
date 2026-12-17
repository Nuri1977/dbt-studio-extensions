// Live tests against a real Apache Kyuubi with a Spark SQL engine. Not part
// of `npm test`: run `npm run test:live` at the repository root. Skipped
// unless KYUUBI_HOST is set and the server answers. The first query may wait
// while Kyuubi starts the Spark engine.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const schema = process.env.KYUUBI_SCHEMA || 'studio_live';

suite({
  name: 'Apache Kyuubi',
  prefix: 'KYUUBI',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'kyuubi',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 10009),
    authType: e.has('PASSWORD') ? 'ldap' : 'none',
    username: e.text('USER', 'studio'),
    password: e.text('PASSWORD'),
    schema,
  }),
  // The check schema does not exist yet on a new server.
  setupConn: (conn) => ({ ...conn, schema: 'default' }),
  setup: [
    `CREATE DATABASE IF NOT EXISTS ${schema}`,
    `DROP VIEW IF EXISTS ${schema}.live_orders_view`,
    `DROP TABLE IF EXISTS ${schema}.live_orders`,
    `CREATE TABLE ${schema}.live_orders (id BIGINT, customer STRING, amount DECIMAL(10,2), ordered DATE) USING parquet`,
    `INSERT INTO ${schema}.live_orders VALUES (1, 'ada', CAST(12.50 AS DECIMAL(10,2)), CAST('2026-01-02' AS DATE)), (9007199254740993, 'linus', CAST(7.25 AS DECIMAL(10,2)), CAST('2026-02-03' AS DATE))`,
    `CREATE VIEW ${schema}.live_orders_view AS SELECT customer, amount FROM ${schema}.live_orders WHERE amount > 10`,
  ],
  checkSql: `SELECT id, customer, amount, ordered FROM ${schema}.live_orders ORDER BY customer`,
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name.toLowerCase()), ['id', 'customer', 'amount', 'ordered']);
    const byName = Object.fromEntries(rows.map((row) => [String(row.customer), row]));
    assert.ok(byName.ada && byName.linus, JSON.stringify(rows));
    // 64-bit integers, decimals and dates come back exact, as text.
    assert.equal(byName.linus.id, '9007199254740993');
    assert.equal(byName.ada.amount, '12.50');
    assert.equal(byName.ada.ordered, '2026-01-02');
  },
  notebookSql: `SELECT customer FROM ${schema}.live_orders ORDER BY customer DESC`,
  expectNotebook: (rows) => assert.deepEqual(rows.map((row) => row.customer), ['linus', 'ada']),
  table: { schema, name: 'live_orders' },
  pickers: [{ channel: 'kyuubi:list-schemas', expect: (items) => assert.ok(hasItem(items, schema), JSON.stringify(items)) }],
  extra: ({ it, run, def, conn, ext }) => {
    it('lists the view as a view, with its columns', async () => {
      const { tables } = await def.extractSchema(conn);
      const view = tables.find((t) => t.schema === schema && t.name === 'live_orders_view');
      assert.ok(view, 'view not listed');
      assert.equal(view.type, 'VIEW');
      assert.deepEqual(view.columns.map((c) => c.name), ['customer', 'amount']);
    });

    it("the error names Spark's error class and position", async () => {
      const result = await run(`SELECT * FROM ${schema}.no_such_table`);
      assert.equal(result.success, false);
      assert.match(result.error, /^\[TABLE_OR_VIEW_NOT_FOUND\]/);
      assert.match(result.error, /line 1 pos 14$/);
      assert.doesNotMatch(result.error, /KyuubiSQLException|org\.apache/);
    });

    it('engine settings reach the session', async () => {
      const result = await def.query({ ...conn, sessionConf: 'spark.sql.shuffle.partitions=7' }, 'SET spark.sql.shuffle.partitions', {});
      assert.equal(result.success, true, result.error);
      assert.equal(String(result.data[0].value), '7');
    });

    it('the form names the engine after a test', async () => {
      const answer = await ext.invoke('kyuubi:server-info', conn);
      assert.equal(answer.ok, true, answer.error);
      assert.equal(answer.server, 'Spark SQL');
      assert.match(answer.engine, /^Spark \d+\.\d+/);
      console.log(`server info: ${JSON.stringify(answer)}`);
    });

    it('Stop cancels the running Spark job (CancelOperation)', async () => {
      let cancel = null;
      const started = Date.now();
      const running = def.query(conn, 'SELECT sum(a.id * b.id) FROM range(0, 4000000000) a CROSS JOIN range(0, 1000) b', {
        onCancelable: (fn) => {
          cancel = fn;
        },
      });
      await new Promise((resolve) => setTimeout(resolve, 3000));
      assert.equal(typeof cancel, 'function');
      const pressed = Date.now();
      await cancel();
      assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
      console.log(`stop: answered ${Date.now() - pressed} ms after the press`);
      assert.ok(Date.now() - started < 20000, 'took too long');
      // The engine is free again: a job left running would hold both cores.
      const after = Date.now();
      const next = await run(`SELECT count(*) AS n FROM ${schema}.live_orders`);
      assert.equal(next.success, true, next.error);
      assert.equal(String(next.data[0].n), '2');
      console.log(`stop: the next query answered in ${Date.now() - after} ms`);
      assert.ok(Date.now() - after < 15000, `the next query took ${Date.now() - after} ms`);
    });
  },
  teardown: [`DROP VIEW IF EXISTS ${schema}.live_orders_view`, `DROP TABLE IF EXISTS ${schema}.live_orders`, `DROP DATABASE IF EXISTS ${schema}`],
});
