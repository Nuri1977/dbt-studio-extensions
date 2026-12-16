// Live tests against a real AlloyDB (the `google/alloydbomni` Docker image,
// or AlloyDB on Google Cloud through its public IP with
// ALLOYDB_SSLMODE=require, or through the Auth Proxy on 127.0.0.1). Not part
// of `npm test`: run `npm run test:live` at the repository root. Skipped
// unless ALLOYDB_HOST is set and the server answers.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const schema = process.env.ALLOYDB_SCHEMA || 'studio_live';

suite({
  name: 'AlloyDB',
  prefix: 'ALLOYDB',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'alloydb',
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
    // pgvector and AlloyDB's ScaNN index come with AlloyDB.
    'CREATE EXTENSION IF NOT EXISTS vector',
    'CREATE EXTENSION IF NOT EXISTS alloydb_scann',
    `DROP VIEW IF EXISTS ${schema}.live_totals`,
    `DROP TABLE IF EXISTS ${schema}.live_orders`,
    `DROP TABLE IF EXISTS ${schema}.live_items`,
    `CREATE TABLE ${schema}.live_orders (id BIGINT PRIMARY KEY, customer TEXT, amount NUMERIC(10,2), ordered DATE)`,
    `INSERT INTO ${schema}.live_orders VALUES (1, 'ada', 12.50, '2026-01-02'), (9007199254740993, 'linus', 7.25, '2026-02-03')`,
    `CREATE VIEW ${schema}.live_totals AS SELECT customer, sum(amount) AS total FROM ${schema}.live_orders GROUP BY customer`,
    `CREATE TABLE ${schema}.live_items (id INT PRIMARY KEY, name TEXT, embedding vector(3))`,
    `INSERT INTO ${schema}.live_items SELECT g, 'item ' || g, ARRAY[g % 7, g % 11, g % 13]::real[]::vector FROM generate_series(1, 300) AS g`,
    `CREATE INDEX live_items_scann ON ${schema}.live_items USING scann (embedding cosine) WITH (num_leaves = 5)`,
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
  expectNotebook: (rows) => {
    assert.deepEqual(rows.map((row) => row.customer), ['ada', 'linus']);
  },
  table: { schema, name: 'live_orders' },
  pickers: [
    {
      channel: 'alloydb:list-schemas',
      expect: (items) => {
        assert.ok(hasItem(items, schema), JSON.stringify(items));
        // google_ml and ai belong to google_ml_integration.
        ['google_ml', 'ai', 'pg_catalog', 'information_schema'].forEach((name) =>
          assert.ok(!hasItem(items, name), `${name} listed: ${JSON.stringify(items)}`),
        );
      },
    },
  ],
  extra: ({ it, def, conn }) => {
    it('the Data tree shows vector columns and hides AlloyDB system schemas and views', async () => {
      const { tables } = await def.extractSchema(conn);
      const find = (s, name) => tables.find((t) => t.schema === s && t.name === name);
      const items = find(schema, 'live_items');
      assert.ok(items, 'live_items not shown');
      assert.equal(items.columns.find((c) => c.name === 'embedding').typeName, 'vector(3)');
      assert.equal(find(schema, 'live_totals').type, 'VIEW');
      assert.ok(!tables.some((t) => ['google_ml', 'ai'].includes(t.schema)), 'a google_ml_integration schema is shown');
      assert.ok(!tables.some((t) => /^g_columnar_|^google_db_advisor_|^pg_stat_ann_|^hypopg_/.test(t.name)), 'an AlloyDB system view is shown');
    });

    it('runs a vector search over the ScaNN index', async () => {
      const result = await def.query(
        conn,
        "SELECT id, embedding <=> '[1,2,3]' AS distance FROM live_items ORDER BY embedding <=> '[1,2,3]' LIMIT 3",
        {},
      );
      assert.equal(result.success, true, result.error);
      assert.equal(result.data.length, 3);
      assert.deepEqual(result.fields.map((f) => f.name), ['id', 'distance']);
    });

    it('has the AlloyDB extensions (columnar engine, google_ml_integration)', async () => {
      const result = await def.query(
        conn,
        "SELECT extname FROM pg_extension WHERE extname IN ('google_columnar_engine', 'google_ml_integration', 'vector', 'alloydb_scann') ORDER BY extname",
        {},
      );
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data.map((row) => row.extname), ['alloydb_scann', 'google_columnar_engine', 'google_ml_integration', 'vector']);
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
  },
  teardown: [
    `DROP VIEW IF EXISTS ${schema}.live_totals`,
    `DROP TABLE IF EXISTS ${schema}.live_orders`,
    `DROP TABLE IF EXISTS ${schema}.live_items`,
  ],
});
