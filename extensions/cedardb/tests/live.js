// Live tests against a real CedarDB (the `cedardb/cedardb` Docker image,
// Community edition; CEDARDB_SSLMODE=require uses its self-signed
// certificate). Not part of `npm test`: run `npm run test:live` at the
// repository root. Skipped unless CEDARDB_HOST is set and the server
// answers.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const schema = process.env.CEDARDB_SCHEMA || 'studio_live';

// CedarDB has no pg_sleep: Stop is checked with a query that counts over a
// cross join of 4e10 pairs (minutes of work, little memory).
const SLOW_SQL =
  'SELECT count(*) AS n FROM generate_series(1, 200000) AS a(x), generate_series(1, 200000) AS b(y) WHERE (x * 31 + y * 17) % 1000003 = 7';

suite({
  name: 'CedarDB',
  prefix: 'CEDARDB',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'cedardb',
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
    `DROP TABLE IF EXISTS ${schema}.live_lines`,
    `DROP TABLE IF EXISTS ${schema}.live_orders`,
    `CREATE TABLE ${schema}.live_orders (id BIGINT PRIMARY KEY, customer TEXT, amount NUMERIC(10,2), ordered DATE, tags TEXT[], extra JSONB)`,
    `INSERT INTO ${schema}.live_orders VALUES
       (1, 'ada', 12.50, '2026-01-02', ARRAY['new', 'web'], '{"coupon": "A1"}'),
       (9007199254740993, 'linus', 7.25, '2026-02-03', NULL, NULL)`,
    `CREATE VIEW ${schema}.live_totals AS SELECT customer, sum(amount) AS total FROM ${schema}.live_orders GROUP BY customer`,
    // A foreign key, a serial column and CedarDB's own vector type.
    `CREATE TABLE ${schema}.live_lines (line SERIAL PRIMARY KEY, order_id BIGINT REFERENCES ${schema}.live_orders(id), item VARCHAR(20), embedding vector(3))`,
    `INSERT INTO ${schema}.live_lines (order_id, item, embedding) VALUES (1, 'pen', '[1,0,0]'), (1, 'ink', '[0.9,0.1,0]'), (9007199254740993, 'pad', '[0,1,0]')`,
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
      channel: 'cedardb:list-schemas',
      expect: (items) => {
        assert.ok(hasItem(items, schema), JSON.stringify(items));
        ['pg_catalog', 'information_schema'].forEach((name) =>
          assert.ok(!hasItem(items, name), `${name} listed: ${JSON.stringify(items)}`),
        );
      },
    },
  ],
  extra: ({ it, def, conn }) => {
    it('the Data tree has keys, a foreign key, the serial column and the vector size', async () => {
      const { tables } = await def.extractSchema(conn);
      const find = (s, name) => tables.find((t) => t.schema === s && t.name === name);
      const orders = find(schema, 'live_orders');
      assert.deepEqual(
        orders.columns.map((c) => c.typeName),
        ['bigint', 'text', 'numeric(10,2)', 'date', 'text[]', 'jsonb'],
      );
      assert.equal(orders.columns[0].primaryKey, true);
      const lines = find(schema, 'live_lines');
      const column = (name) => lines.columns.find((c) => c.name === name);
      assert.equal(column('line').primaryKey, true);
      assert.equal(column('line').autoincrement, true);
      assert.equal(column('item').typeName, 'character varying(20)');
      assert.equal(column('embedding').typeName, 'vector(3)');
      assert.deepEqual(column('order_id').foreignKeys.map((k) => [k.schema, k.tableName, k.columnName]), [[schema, 'live_orders', 'id']]);
      assert.equal(find(schema, 'live_totals').type, 'VIEW');
      assert.ok(!tables.some((t) => ['pg_catalog', 'information_schema'].includes(t.schema)), 'a system schema is shown');
    });

    it('arrays, JSON and the vector type come back as text', async () => {
      const result = await def.query(conn, "SELECT tags, extra, extra->>'coupon' AS coupon FROM live_orders WHERE id = 1", {});
      assert.equal(result.success, true, result.error);
      assert.equal(result.data[0].coupon, 'A1');
      assert.match(JSON.stringify(result.data[0].tags), /new/);
      const nearest = await def.query(conn, "SELECT item FROM live_lines ORDER BY embedding <=> '[1,0,0]' LIMIT 2", {});
      assert.equal(nearest.success, true, nearest.error);
      assert.deepEqual(nearest.data.map((row) => row.item), ['pen', 'ink']);
    });

    it('a recursive CTE and window functions work', async () => {
      const result = await def.query(
        conn,
        'WITH RECURSIVE r(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM r WHERE n < 5) SELECT n, sum(n) OVER (ORDER BY n) AS running FROM r ORDER BY n',
        {},
      );
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data.map((row) => Number(row.running)), [1, 3, 6, 10, 15]);
    });

    it('pg_sleep is missing, and the error says so', async () => {
      const result = await def.query(conn, 'SELECT pg_sleep(1)', {});
      assert.equal(result.success, false);
      assert.match(result.error, /unknown function or overload pg_sleep/);
      assert.match(result.error, /CedarDB has no pg_sleep or pg_sleep_for\./);
    });

    it('Stop ends a running statement', async () => {
      let cancel = null;
      const started = Date.now();
      const running = def.query(conn, SLOW_SQL, { onCancelable: (fn) => (cancel = fn) });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      assert.equal(typeof cancel, 'function');
      await cancel();
      assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
      assert.ok(Date.now() - started < 15000, 'took too long');
      assert.equal((await def.query(conn, 'SELECT 1 AS one')).success, true);
    });

    it('TLS with the self-signed certificate (sslmode require)', async () => {
      const ok = await def.test({ ...conn, sslmode: 'require' });
      assert.equal(ok, true);
    });
  },
  teardown: [
    `DROP VIEW IF EXISTS ${schema}.live_totals`,
    `DROP TABLE IF EXISTS ${schema}.live_lines`,
    `DROP TABLE IF EXISTS ${schema}.live_orders`,
  ],
});
