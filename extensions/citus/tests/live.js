// Live tests against a real Citus coordinator (the `citusdata/citus` Docker
// image, a single node that is coordinator and worker, or a cloud service
// with CITUS_SSLMODE=require). Not part of `npm test`: run `npm run test:live`
// at the repository root. Skipped unless CITUS_HOST is set and the server
// answers.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const schema = process.env.CITUS_SCHEMA || 'studio_live';
const SYSTEM = ['citus', 'citus_internal', 'columnar', 'columnar_internal', 'pg_catalog', 'information_schema'];

suite({
  name: 'Citus',
  prefix: 'CITUS',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'citus',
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
    `DROP TABLE IF EXISTS ${schema}.live_countries`,
    `CREATE TABLE ${schema}.live_orders (id BIGINT PRIMARY KEY, customer TEXT, amount NUMERIC(10,2), ordered DATE)`,
    // A distributed table (hash-sharded by id) and a reference table.
    `SELECT create_distributed_table('${schema}.live_orders', 'id')`,
    `CREATE TABLE ${schema}.live_countries (code TEXT PRIMARY KEY, name TEXT)`,
    `SELECT create_reference_table('${schema}.live_countries')`,
    `INSERT INTO ${schema}.live_orders VALUES (1, 'ada', 12.50, '2026-01-02'), (9007199254740993, 'linus', 7.25, '2026-02-03')`,
    `INSERT INTO ${schema}.live_countries VALUES ('MK', 'North Macedonia'), ('NL', 'Netherlands')`,
    `CREATE VIEW ${schema}.live_totals AS SELECT customer, sum(amount) AS total FROM ${schema}.live_orders GROUP BY customer`,
  ],
  // Unqualified: the schema is the connection's search path. The rows come
  // from the shards of the distributed table.
  checkSql: 'SELECT id, customer, amount, ordered FROM live_orders ORDER BY customer',
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['id', 'customer', 'amount', 'ordered']);
    assert.equal(rows[0].customer, 'ada');
    assert.equal(rows[0].amount, '12.50');
    assert.equal(String(rows[1].id), '9007199254740993');
  },
  notebookSql: 'SELECT customer, total FROM live_totals ORDER BY total DESC',
  expectNotebook: (rows) => {
    assert.deepEqual(rows.map((row) => row.customer), ['ada', 'linus']);
  },
  table: { schema, name: 'live_orders' },
  pickers: [
    {
      channel: 'citus:list-schemas',
      expect: (items) => {
        assert.ok(hasItem(items, schema), JSON.stringify(items));
        SYSTEM.forEach((name) => assert.ok(!hasItem(items, name), `${name} listed: ${JSON.stringify(items)}`));
      },
    },
  ],
  extra: ({ it, def, conn }) => {
    it('the Data tree marks distributed and reference tables and hides Citus views and shards', async () => {
      const { tables } = await def.extractSchema(conn);
      const find = (s, name) => tables.find((t) => t.schema === s && t.name === name);
      const orders = find(schema, 'live_orders');
      const id = orders.columns.find((c) => c.name === 'id');
      const customer = orders.columns.find((c) => c.name === 'customer');
      assert.deepEqual(
        id.columnProperties.filter((p) => p.key !== 'colocation_id'),
        [
          { key: 'citus_table_type', value: 'distributed' },
          { key: 'distribution_column', value: 'true' },
        ],
      );
      assert.ok(id.columnProperties.some((p) => p.key === 'colocation_id'), JSON.stringify(id.columnProperties));
      assert.ok(!customer.columnProperties.some((p) => p.key === 'distribution_column'));
      const countries = find(schema, 'live_countries');
      assert.deepEqual(countries.columns[0].columnProperties.slice(0, 1), [{ key: 'citus_table_type', value: 'reference' }]);
      assert.equal(find(schema, 'live_totals').type, 'VIEW');
      assert.ok(!find('public', 'citus_tables'), 'citus_tables is shown');
      assert.ok(!find('public', 'citus_schemas'), 'citus_schemas is shown');
      assert.ok(!tables.some((t) => SYSTEM.includes(t.schema)), 'a Citus schema is shown');
      // Shards (live_orders_102008 ...) are not shown.
      assert.ok(!tables.some((t) => /^live_orders_\d+$/.test(t.name)), 'shards are shown');
    });

    it('citus_tables knows the distributed table', async () => {
      const result = await def.query(
        conn,
        `SELECT citus_table_type, distribution_column, shard_count FROM citus_tables WHERE table_name = '${schema}.live_orders'::regclass`,
        {},
      );
      assert.equal(result.success, true, result.error);
      assert.equal(result.data[0].citus_table_type, 'distributed');
      assert.equal(result.data[0].distribution_column, 'id');
      assert.ok(Number(result.data[0].shard_count) > 1);
    });

    it('Stop ends a running statement', async () => {
      let cancel = null;
      const started = Date.now();
      const running = def.query(conn, 'SELECT pg_sleep(20)', { onCancelable: (fn) => (cancel = fn) });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      assert.equal(typeof cancel, 'function');
      await cancel();
      assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
      assert.ok(Date.now() - started < 15000, 'took too long');
      assert.equal((await def.query(conn, 'SELECT 1 AS one')).success, true);
    });

    it('Stop ends a running query over the shards of a distributed table', async () => {
      let cancel = null;
      const started = Date.now();
      const running = def.query(conn, 'SELECT count(*) FROM live_orders, LATERAL (SELECT pg_sleep(20)) AS s', {
        onCancelable: (fn) => (cancel = fn),
      });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      assert.equal(typeof cancel, 'function');
      await cancel();
      assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
      assert.ok(Date.now() - started < 15000, 'took too long');
      assert.equal((await def.query(conn, 'SELECT count(*) AS n FROM live_orders')).data[0].n, '2');
    });
  },
  teardown: [
    `DROP VIEW IF EXISTS ${schema}.live_totals`,
    `DROP TABLE IF EXISTS ${schema}.live_orders`,
    `DROP TABLE IF EXISTS ${schema}.live_countries`,
  ],
});
