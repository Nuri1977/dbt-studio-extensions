// Live tests against a real Manticore Search (the manticoresearch/manticore
// Docker image, real-time mode).
// Not part of `npm test`: run `npm run test:live` at the repository root.
// Skipped unless MANTICORE_HOST is set and the server answers.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

// Two tables for Stop: joined on a value that repeats, they give hundreds of
// millions of matches (several seconds of work).
const SLOW_ROWS = 200000;
const slowInserts = (table) => {
  const statements = [];
  for (let start = 1; start <= SLOW_ROWS; start += 20000) {
    const values = [];
    for (let id = start; id < start + 20000; id += 1) values.push(`(${id},${id % 100})`);
    statements.push(`INSERT INTO ${table} (id, a) VALUES ${values.join(',')}`);
  }
  return statements;
};

const drops = [
  'DROP TABLE IF EXISTS live_all',
  'DROP TABLE IF EXISTS live_products',
  'DROP TABLE IF EXISTS live_alerts',
  'DROP TABLE IF EXISTS live_slow_a',
  'DROP TABLE IF EXISTS live_slow_b',
];

suite({
  name: 'Manticore Search',
  prefix: 'MANTICORE',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'manticore',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 9306),
    username: e.text('USER', ''),
    password: e.text('PASSWORD', ''),
    ssl: e.flag('SSL'),
    trustServerCertificate: e.flag('TRUST_CERT'),
  }),
  // A real-time table, a percolate table and a distributed table over the
  // first; text fields, attributes, a set of numbers (multi), JSON and a
  // KNN vector.
  setup: [
    ...drops,
    `CREATE TABLE live_products (title text, brand string attribute indexed, price float, stock int,
       big bigint, tags multi, meta json, emb float_vector knn_type='hnsw' knn_dims='3' hnsw_similarity='l2')`,
    `INSERT INTO live_products (id, title, brand, price, stock, big, tags, meta, emb) VALUES
       (1, 'Wireless noise cancelling headphones', 'Sonora', 199.5, 12, 9007199254740993, (1,2), '{"color":"black"}', (0.1, 0.2, 0.3)),
       (2, 'Wired studio headphones', 'Sonora', 89.0, 30, 1, (2), '{"color":"white"}', (0.2, 0.2, 0.3)),
       (3, 'Bluetooth speaker with deep bass', 'Bassline', 129.0, 7, 2, (3), '{"color":"red"}', (0.9, 0.8, 0.7)),
       (4, 'Wireless earbuds', 'Bassline', 59.99, 0, 3, (1,3), '{"color":"black"}', (0.1, 0.25, 0.3))`,
    'CREATE TABLE live_alerts (title text, brand string) type=\'percolate\'',
    // Manticore escapes a quote in a string with a backslash.
    "INSERT INTO live_alerts (query, filters) VALUES ('wireless', ''), ('speaker', 'brand=\\'Bassline\\'')",
    "CREATE TABLE live_all type='distributed' local='live_products'",
    'CREATE TABLE live_slow_a (a int)',
    'CREATE TABLE live_slow_b (a int)',
    ...slowInserts('live_slow_a'),
    ...slowInserts('live_slow_b'),
  ],
  checkSql: 'SELECT id, title, brand, price, stock, big, tags, meta FROM live_products ORDER BY id ASC',
  expect: (rows, result) => {
    assert.equal(rows.length, 4);
    assert.deepEqual(result.fields.map((f) => f.name), ['id', 'title', 'brand', 'price', 'stock', 'big', 'tags', 'meta']);
    assert.equal(String(rows[0].id), '1');
    assert.equal(rows[0].title, 'Wireless noise cancelling headphones');
    assert.equal(rows[0].brand, 'Sonora');
    assert.equal(Number(rows[0].price), 199.5);
    // 64-bit integers come back exact.
    assert.equal(String(rows[0].big), '9007199254740993');
    assert.equal(rows[0].tags, '1,2');
    assert.deepEqual(JSON.parse(rows[0].meta), { color: 'black' });
  },
  // ORDER BY must hold under Studio's row cap (which Manticore cannot read
  // as a derived table: the cap becomes the query's own LIMIT).
  notebookSql: 'SELECT id, price FROM live_products ORDER BY price DESC',
  expectNotebook: (rows) => {
    assert.deepEqual(rows.map((r) => String(r.id)), ['1', '3', '2', '4']);
  },
  badSql: 'SELECT * FROM studio_live_no_such_table_x',
  table: { schema: 'Manticore', name: 'live_products' },
  pickers: [
    {
      channel: 'manticore:list-tables',
      expect: (items) => {
        assert.ok(hasItem(items, 'live_products'), JSON.stringify(items));
        const kinds = Object.fromEntries(items.map((item) => [item.name, item.kind]));
        assert.equal(kinds.live_products, 'rt');
        assert.equal(kinds.live_alerts, 'percolate');
        assert.equal(kinds.live_all, 'distributed');
      },
    },
  ],
  extra: ({ it, run, def, conn, notebook }) => {
    it('the Data tree shows DESCRIBE columns for rt, percolate and distributed tables', async () => {
      const { tables } = await def.extractSchema(conn);
      const find = (name) => tables.find((t) => t.schema === 'Manticore' && t.name === name);
      const products = Object.fromEntries(find('live_products').columns.map((c) => [c.name, c]));
      assert.equal(products.id.primaryKey, true);
      assert.equal(products.title.typeName, 'text (indexed stored)');
      assert.equal(products.brand.typeName, 'string (indexed attribute)');
      assert.equal(products.stock.typeName, 'uint');
      assert.equal(products.tags.typeName, 'mva');
      assert.equal(products.emb.typeName, 'float_vector (knn)');
      assert.deepEqual(find('live_alerts').columns.map((c) => c.name), ['id', 'query', 'tags', 'filters']);
      assert.deepEqual(
        find('live_all').columns.map((c) => c.name),
        find('live_products').columns.map((c) => c.name),
      );
    });

    it('full-text search with MATCH, WEIGHT() and HIGHLIGHT() runs', async () => {
      const result = await run(
        "SELECT id, WEIGHT() AS score, HIGHLIGHT() AS snippet FROM live_products WHERE MATCH('wireless') ORDER BY id ASC",
      );
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data.map((r) => String(r.id)), ['1', '4']);
      assert.match(result.data[0].snippet, /<b>Wireless<\/b>/);
    });

    it('a SELECT with FACET shows its last facet; SHOW META after a SELECT', async () => {
      const facet = await run('SELECT id FROM live_products LIMIT 1 FACET brand ORDER BY brand ASC');
      assert.equal(facet.success, true, facet.error);
      assert.deepEqual(facet.data.map((r) => [r.brand, String(r['count(*)'])]), [['Bassline', '2'], ['Sonora', '2']]);
      const meta = await run("SELECT id FROM live_products WHERE MATCH('headphones'); SHOW META");
      assert.equal(meta.success, true, meta.error);
      assert.equal(meta.data.find((r) => r.Variable_name === 'total_found').Value, '2');
    });

    it('KNN search and CALL PQ run', async () => {
      const knn = await run('SELECT id, knn_dist() AS d FROM live_products WHERE knn(emb, 2, (0.1, 0.2, 0.3))');
      assert.equal(knn.success, true, knn.error);
      assert.equal(String(knn.data[0].id), '1');
      const pq = await run("CALL PQ('live_alerts', '{\"title\": \"wireless speaker\", \"brand\": \"Bassline\"}', 1 AS docs_json)");
      assert.equal(pq.success, true, pq.error);
      assert.equal(pq.data.length, 2);
    });

    it('a notebook cell gets more than 1000 rows (max_matches is raised with the cap)', async () => {
      const result = await run(notebook('SELECT id FROM live_slow_a ORDER BY id ASC', 5000));
      assert.equal(result.success, true, result.error);
      assert.equal(result.data.length, 5000);
      // In the SQL Editor, a SELECT without LIMIT answers Manticore's 20 rows.
      const editor = await run('SELECT id FROM live_slow_a');
      assert.equal(editor.data.length, 20);
    });

    it('Stop ends a running statement with KILL; the next query is not cut short', async () => {
      let cancel = null;
      const started = Date.now();
      const slow = 'SELECT COUNT(*) AS n FROM live_slow_a INNER JOIN live_slow_b ON live_slow_a.a = live_slow_b.a';
      const running = def.query(conn, slow, { onCancelable: (fn) => (cancel = fn) });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      assert.equal(typeof cancel, 'function');
      await cancel();
      const answer = await running;
      assert.ok(Date.now() - started < 8000, `took ${Date.now() - started} ms`);
      assert.equal(answer.success, false);
      assert.equal(answer.error, 'Query cancelled');
      // A fresh connection: the next statement gets all its rows.
      const after = await run('SELECT COUNT(*) AS n FROM live_slow_a');
      assert.equal(after.success, true, after.error);
      assert.equal(String(after.data[0].n), String(SLOW_ROWS));
      // Stop just after a statement ended does not cut the next one short.
      let late = null;
      const quick = await def.query(conn, 'SELECT COUNT(*) AS n FROM live_slow_b', { onCancelable: (fn) => (late = fn) });
      assert.equal(quick.success, true, quick.error);
      await late();
      const next = await run(`${slow} WHERE live_slow_a.id <= 20000`);
      assert.equal(next.success, true, next.error);
      assert.equal(String(next.data[0].n), String((20000 * SLOW_ROWS) / 100));
    });
  },
  teardown: drops,
});
