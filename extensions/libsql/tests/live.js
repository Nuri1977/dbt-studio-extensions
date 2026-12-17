// Live tests against a real libSQL server (the sqld Docker image, or a
// Turso database you point them at). Not part of `npm test`: run
// `npm run test:live` at the repository root. Skipped unless LIBSQL_HOST is
// set and the port answers.
//
// The check tables and view are made and dropped through the extension's
// own query. For a Turso database set LIBSQL_SSL=1, LIBSQL_PORT=443 and
// LIBSQL_AUTH_TOKEN (a token made with `turso db tokens create`).
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const table = 'live_orders';
const view = 'live_totals';
const slow = 'live_slow';
// A write that runs for seconds on any server: a long recursive CTE.
const LONG_WRITE = `INSERT INTO ${slow}(n) SELECT count(*) FROM (WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c WHERE x < 400000000) SELECT x FROM c)`;

suite({
  name: 'libSQL and Turso',
  prefix: 'LIBSQL',
  dir: path.join(__dirname, '..'),
  conn: (e) => {
    const ssl = e.flag('SSL');
    const port = e.number('PORT', ssl ? 443 : 8080);
    return {
      type: 'libsql',
      name: 'live',
      url: `${ssl ? 'https' : 'http'}://${e.text('HOST', 'localhost')}:${port}`,
      // Only for the harness's check that the port answers.
      port,
      token: e.text('AUTH_TOKEN', ''),
      showSystemTables: false,
    };
  },
  setup: [
    `DROP VIEW IF EXISTS ${view}`,
    `DROP TABLE IF EXISTS live_items`,
    `DROP TABLE IF EXISTS ${table}`,
    `DROP TABLE IF EXISTS ${slow}`,
    `CREATE TABLE ${table} (order_id INTEGER PRIMARY KEY, customer TEXT NOT NULL, amount REAL, ordered DATETIME, note BLOB, big BIGINT)`,
    `CREATE TABLE live_items (item_id INTEGER PRIMARY KEY, order_id INTEGER REFERENCES ${table}(order_id), sku TEXT)`,
    `CREATE TABLE ${slow} (n INTEGER)`,
    `INSERT INTO ${table} VALUES (1, 'ada', 12.5, '2026-01-02 10:11:12', x'cafe', 9007199254740993), (2, 'linus', 7.25, '2026-02-03 00:00:00', NULL, 42)`,
    `INSERT INTO live_items VALUES (1, 1, 'A-1'), (2, 1, 'B-2')`,
    `CREATE VIEW ${view} AS SELECT customer, sum(amount) AS total FROM ${table} GROUP BY customer`,
  ],
  checkSql: `SELECT order_id, customer, amount, ordered, note, big FROM ${table} ORDER BY order_id`,
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['order_id', 'customer', 'amount', 'ordered', 'note', 'big']);
    assert.deepEqual(result.fields.map((f) => f.type), ['INTEGER', 'TEXT', 'REAL', 'DATETIME', 'BLOB', 'BIGINT']);
    assert.deepEqual(rows[0], {
      order_id: 1,
      customer: 'ada',
      amount: 12.5,
      ordered: '2026-01-02 10:11:12',
      note: '0xcafe',
      big: '9007199254740993',
    });
    assert.equal(rows[1].note, null);
    assert.equal(rows[1].big, 42);
  },
  notebookSql: `SELECT * FROM ${view} ORDER BY total DESC`,
  expectNotebook: (rows) => {
    assert.deepEqual(rows, [
      { customer: 'ada', total: 12.5 },
      { customer: 'linus', total: 7.25 },
    ]);
  },
  badSql: `SELECT no_such_column FROM ${table}`,
  table: { name: table, schema: 'main' },
  pickers: [
    {
      channel: 'libsql:list-tables',
      expect: (items) => assert.ok(hasItem(items, table), JSON.stringify(items)),
    },
  ],
  dbt: false,
  extra: ({ it, run, def, conn, ext, notebook }) => {
    it('names the column in a bad query\'s error', async () => {
      const result = await run(`SELECT no_such_column FROM ${table}`);
      assert.equal(result.success, false);
      assert.match(result.error, /no_such_column/);
    });

    it('runs the Data tree menu\'s SQL ("main"."table", LIMIT)', async () => {
      const result = await run(`SELECT *\nFROM "main"."${table}"\nLIMIT 100;`);
      assert.equal(result.success, true, result.error);
      assert.equal(result.data.length, 2);
    });

    it('shows the view, keys and foreign keys in the Data tree', async () => {
      const { tables } = await def.extractSchema(conn);
      const found = tables.find((t) => t.name === view);
      assert.ok(found, 'view not in the Data tree');
      assert.equal(found.type, 'VIEW');
      assert.deepEqual(found.columns.map((c) => c.name), ['customer', 'total']);
      const orders = tables.find((t) => t.name === table);
      const id = orders.columns.find((c) => c.name === 'order_id');
      assert.equal(id.primaryKey, true);
      assert.equal(orders.columns.find((c) => c.name === 'customer').nullable, false);
      const items = tables.find((t) => t.name === 'live_items');
      const fk = items.columns.find((c) => c.name === 'order_id');
      assert.ok(fk.foreignKeys && fk.foreignKeys.length === 1, JSON.stringify(fk));
      assert.ok(!tables.some((t) => /^sqlite_/.test(t.name)), 'system tables shown');
    });

    it('the form picker also answers the server version', async () => {
      const answer = await ext.invoke('libsql:list-tables', conn);
      assert.equal(answer.ok, true, answer.error);
      assert.ok(typeof answer.version === 'string' && answer.version.length > 0, JSON.stringify(answer));
    });

    it('runs several statements in one go and answers the last', async () => {
      const result = await run(
        `INSERT INTO ${slow}(n) VALUES (1);\nINSERT INTO ${slow}(n) VALUES (2);\nSELECT count(*) AS n FROM ${slow};`,
      );
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data, [{ n: 2 }]);
      const write = await run(`DELETE FROM ${slow}`);
      assert.equal(write.success, true, write.error);
      assert.deepEqual(write.data, [{ rows_affected: 2 }]);
    });

    it('stops at the failing statement and names it', async () => {
      const result = await run(`INSERT INTO ${slow}(n) VALUES (5);\nSELECT nope FROM ${slow};\nINSERT INTO ${slow}(n) VALUES (6);`);
      assert.equal(result.success, false);
      assert.match(result.error, /Statement 2 of 3/);
      const count = await run(`SELECT count(*) AS n FROM ${slow}`);
      assert.deepEqual(count.data, [{ n: 1 }]);
      await run(`DELETE FROM ${slow}`);
    });

    it('caps a notebook cell at its LIMIT, and keeps 10,000 rows at most', async () => {
      const series = 'WITH RECURSIVE s(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM s WHERE n < 12000) SELECT n FROM s';
      const capped = await run(notebook(series, 7));
      assert.equal(capped.success, true, capped.error);
      assert.equal(capped.data.length, 7);
      const big = await run(series);
      assert.equal(big.success, true, big.error);
      assert.equal(big.data.length, 10000);
    });

    it('Stop ends a running write on the server, which rolls it back', async () => {
      let cancel = null;
      const started = Date.now();
      const running = def.query(conn, LONG_WRITE, { onCancelable: (fn) => (cancel = fn) });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      assert.equal(typeof cancel, 'function');
      await cancel();
      const answer = await running;
      assert.ok(Date.now() - started < 10000, 'took too long');
      assert.deepEqual(answer, { success: false, error: 'Query cancelled' });
      // The server lets go of the write lock at once: a new write goes through.
      const quick = Date.now();
      const next = await run(`INSERT INTO ${slow}(n) VALUES (7)`);
      assert.equal(next.success, true, next.error);
      assert.ok(Date.now() - quick < 5000, 'the next write waited');
      // And the stopped insert left no row.
      const count = await run(`SELECT count(*) AS n FROM ${slow}`);
      assert.deepEqual(count.data, [{ n: 1 }]);
    });

    it('runs libSQL vector functions', async () => {
      const result = await run("SELECT vector_extract(vector32('[1,2,3]')) AS v");
      assert.equal(result.success, true, result.error);
      assert.equal(result.data[0].v, '[1,2,3]');
    });
  },
  teardown: [`DROP VIEW IF EXISTS ${view}`, 'DROP TABLE IF EXISTS live_items', `DROP TABLE IF EXISTS ${table}`, `DROP TABLE IF EXISTS ${slow}`],
});
