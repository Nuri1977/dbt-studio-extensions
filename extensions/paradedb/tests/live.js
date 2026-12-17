// Live tests against a real ParadeDB (the `paradedb/paradedb` Docker image,
// or any PostgreSQL with pg_search; PARADEDB_SSLMODE=require for a server
// over the internet). Not part of `npm test`: run `npm run test:live` at the
// repository root. Skipped unless PARADEDB_HOST is set and the server
// answers.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const schema = process.env.PARADEDB_SCHEMA || 'studio_live';

suite({
  name: 'ParadeDB',
  prefix: 'PARADEDB',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'paradedb',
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
    // pg_search and pgvector come with the ParadeDB image.
    'CREATE EXTENSION IF NOT EXISTS pg_search',
    'CREATE EXTENSION IF NOT EXISTS vector',
    `DROP VIEW IF EXISTS ${schema}.live_totals`,
    `DROP TABLE IF EXISTS ${schema}.live_orders`,
    `DROP TABLE IF EXISTS ${schema}.live_items`,
    `CREATE TABLE ${schema}.live_orders (id BIGINT PRIMARY KEY, customer TEXT, amount NUMERIC(10,2), ordered DATE)`,
    `INSERT INTO ${schema}.live_orders VALUES (1, 'ada', 12.50, '2026-01-02'), (9007199254740993, 'linus', 7.25, '2026-02-03')`,
    `CREATE VIEW ${schema}.live_totals AS SELECT customer, sum(amount) AS total FROM ${schema}.live_orders GROUP BY customer`,
    `CREATE TABLE ${schema}.live_items (id INT PRIMARY KEY, description TEXT, category TEXT, rating INT, embedding vector(3))`,
    `INSERT INTO ${schema}.live_items VALUES
       (1, 'Sleek running shoes', 'Footwear', 5, '[1,0,0]'),
       (2, 'White jogging shoes', 'Footwear', 3, '[0.9,0.1,0]'),
       (3, 'Generic shoes', 'Footwear', 4, '[0.8,0.2,0]'),
       (4, 'Ergonomic metal keyboard', 'Electronics', 4, '[0,1,0]'),
       (5, 'Plastic keyboard', 'Electronics', 2, '[0,0.9,0.1]')`,
    // A BM25 index; the description gets an English stemmer.
    `CREATE INDEX live_items_search ON ${schema}.live_items USING paradedb (id, (description::pdb.simple('stemmer=english')), category, rating)`,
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
      channel: 'paradedb:list-schemas',
      expect: (items) => {
        assert.ok(hasItem(items, schema), JSON.stringify(items));
        // pg_search's and pg_cron's schemas.
        ['paradedb', 'pdb', 'cron', 'pg_catalog', 'information_schema'].forEach((name) =>
          assert.ok(!hasItem(items, name), `${name} listed: ${JSON.stringify(items)}`),
        );
      },
    },
  ],
  extra: ({ it, def, conn }) => {
    it('the Data tree shows the BM25 index on its columns and hides ParadeDB schemas', async () => {
      const { tables } = await def.extractSchema(conn);
      const find = (s, name) => tables.find((t) => t.schema === s && t.name === name);
      const items = find(schema, 'live_items');
      assert.ok(items, 'live_items not shown');
      const column = (name) => items.columns.find((c) => c.name === name);
      assert.deepEqual(column('id').columnProperties, [{ key: 'search_index', value: 'live_items_search' }]);
      assert.deepEqual(column('description').columnProperties, [
        { key: 'search_index', value: 'live_items_search' },
        { key: 'search_tokenizer', value: "pdb.simple('stemmer=english')" },
      ]);
      assert.deepEqual(column('category').columnProperties, [{ key: 'search_index', value: 'live_items_search' }]);
      assert.deepEqual(column('embedding').columnProperties, []);
      assert.equal(column('embedding').typeName, 'vector(3)');
      assert.equal(find(schema, 'live_totals').type, 'VIEW');
      assert.ok(!tables.some((t) => ['paradedb', 'pdb', 'cron'].includes(t.schema)), 'a ParadeDB schema is shown');
      assert.ok(!find('public', 'pg_stat_statements'), 'pg_stat_statements is shown');
    });

    it('runs a BM25 search with @@@ and ranks it with pdb.score', async () => {
      const result = await def.query(
        conn,
        "SELECT id, description, pdb.score(id) AS score FROM live_items WHERE description @@@ 'running shoes' ORDER BY score DESC, id LIMIT 3",
        {},
      );
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.fields.map((f) => f.name), ['id', 'description', 'score']);
      assert.equal(result.data[0].description, 'Sleek running shoes');
      assert.equal(result.data.length, 3);
      assert.ok(Number(result.data[0].score) > Number(result.data[2].score));
    });

    it('the other search operators and snippets work', async () => {
      const all = await def.query(conn, "SELECT id FROM live_items WHERE description &&& 'running shoes' ORDER BY id", {});
      assert.deepEqual(all.data.map((row) => row.id), [1]);
      const any = await def.query(conn, "SELECT id FROM live_items WHERE description ||| 'keyboard' ORDER BY id", {});
      assert.deepEqual(any.data.map((row) => row.id), [4, 5]);
      const snippet = await def.query(conn, "SELECT pdb.snippet(description) AS s FROM live_items WHERE description ||| 'metal'", {});
      assert.equal(snippet.success, true, snippet.error);
      assert.match(snippet.data[0].s, /<b>metal<\/b>/);
      // Search combined with an ordinary filter and an aggregate.
      const facets = await def.query(
        conn,
        "SELECT category, count(*) AS n FROM live_items WHERE description ||| 'shoes keyboard' AND rating >= 3 GROUP BY category ORDER BY category",
        {},
      );
      assert.deepEqual(facets.data.map((row) => [row.category, row.n]), [['Electronics', '1'], ['Footwear', '3']]);
    });

    it('a search on a table without a BM25 index says how to add one', async () => {
      const result = await def.query(conn, "SELECT * FROM live_orders WHERE customer @@@ 'ada'", {});
      assert.equal(result.success, false);
      assert.match(result.error, /USING paradedb/);
      assert.match(result.error, /The search operators need a BM25 index/);
    });

    it('runs a vector search with pgvector', async () => {
      const result = await def.query(conn, "SELECT id FROM live_items ORDER BY embedding <=> '[1,0,0]' LIMIT 2", {});
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data.map((row) => row.id), [1, 2]);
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
