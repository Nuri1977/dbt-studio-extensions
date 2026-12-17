// Live tests against a real Teiid server with the demo VDB "studio" (see
// scripts/live/compose.yml, profile teiid: the teiid/teiid image with an H2
// data source, the physical model "shop" and the virtual model "reports").
// Not part of `npm test`: run `npm run test:live` at the repository root.
// Skipped unless TEIID_HOST is set and the server answers.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// Long enough to be stopped: a cross join of Teiid's own column list.
const SLOW = 'SELECT COUNT(*) AS n FROM SYS.Columns a, SYS.Columns b, SYS.Columns c, SYS.Columns d';

suite({
  name: 'Teiid',
  prefix: 'TEIID',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'teiid',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 35432),
    username: e.text('USER', 'studio'),
    password: e.text('PASSWORD', ''),
    database: e.text('VDB', 'studio'),
    vdbVersion: e.text('VDB_VERSION', ''),
    sslmode: e.text('SSLMODE', 'disable'),
  }),
  // Rows written through Teiid into the H2 source of the model "shop".
  setup: [
    'DELETE FROM shop.studio_live_orders',
    "INSERT INTO shop.studio_live_orders (id, customer, amount, ordered) VALUES (1, 'ada', 12.50, {ts '2026-01-02 03:04:05'})",
    "INSERT INTO shop.studio_live_orders (id, customer, amount, ordered) VALUES (9007199254740993, 'linus', 7.25, {ts '2026-02-03 10:00:00.25'})",
  ],
  checkSql: 'SELECT id, customer, amount, ordered FROM shop.studio_live_orders ORDER BY customer',
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['id', 'customer', 'amount', 'ordered']);
    assert.equal(rows[0].customer, 'ada');
    assert.equal(rows[0].amount, '12.50');
    // The server's own text, not shifted into the computer's time zone.
    assert.match(String(rows[0].ordered), /^2026-01-02 03:04:05/);
    assert.match(String(rows[1].ordered), /^2026-02-03 10:00:00\.25/);
    assert.equal(String(rows[1].id), '9007199254740993');
  },
  // A view of the virtual model, over both source tables.
  notebookSql: 'SELECT name, order_count, total FROM reports.customer_totals ORDER BY total DESC',
  expectNotebook: (rows) => {
    // The ORDER BY is kept (the cap goes on the query itself); the customer
    // with no orders has a NULL total, which sorts last or first.
    const totals = rows.map((row) => row.total).filter((total) => total !== null);
    assert.deepEqual(totals, ['1041.99', '195.25', '310.40', '18.50'].sort((a, b) => Number(b) - Number(a)));
    assert.equal(rows.length, 5);
  },
  table: { schema: 'shop', name: 'studio_live_orders' },
  pickers: [
    {
      channel: 'teiid:list-models',
      expect: (items) => {
        assert.ok(hasItem(items, 'shop'), JSON.stringify(items));
        assert.ok(hasItem(items, 'reports'), JSON.stringify(items));
        ['SYS', 'SYSADMIN', 'pg_catalog'].forEach((name) => assert.ok(!hasItem(items, name), `${name} listed`));
      },
    },
  ],
  extra: ({ it, def, conn }) => {
    it('the Data tree has both models, Teiid type names, keys, a foreign key and the views', async () => {
      const { tables } = await def.extractSchema(conn);
      const find = (schema, name) => tables.find((t) => t.schema === schema && t.name === name);
      const customers = find('shop', 'customers');
      assert.deepEqual(customers.columns.map((c) => c.typeName), ['integer', 'string(100)', 'string(2)', 'date', 'bigdecimal(10,2)']);
      assert.equal(customers.type, 'TABLE');
      assert.equal(customers.columns[0].primaryKey, true);
      assert.equal(customers.columns[1].nullable, false);
      assert.equal(customers.columns[2].nullable, true);
      const orders = find('shop', 'orders');
      const customerId = orders.columns.find((c) => c.name === 'customer_id');
      assert.deepEqual(customerId.foreignKeys.map((k) => [k.schema, k.tableName, k.columnName]), [['shop', 'customers', 'id']]);
      assert.equal(find('shop', 'studio_live_orders').columns[0].typeName, 'long');
      const totals = find('reports', 'customer_totals');
      assert.equal(totals.type, 'VIEW');
      assert.deepEqual(totals.columns.map((c) => c.name), ['customer_id', 'name', 'country', 'order_count', 'total']);
      assert.equal(find('reports', 'regions').type, 'VIEW');
      assert.ok(!tables.some((t) => ['SYS', 'SYSADMIN', 'pg_catalog'].includes(t.schema)), 'a system schema is shown');
    });

    it('a model on the connection keeps the Data tree to it; system schemas show when asked', async () => {
      const only = await def.extractSchema({ ...conn, schema: 'reports' });
      assert.deepEqual(only.tables.map((t) => t.name).sort(), ['customer_totals', 'regions']);
      const all = await def.extractSchema({ ...conn, showSystem: true });
      assert.ok(all.tables.some((t) => t.schema === 'SYS' && t.name === 'Columns'));
      assert.equal(await def.test({ ...conn, schema: 'REPORTS' }), true);
      await assert.rejects(def.test({ ...conn, schema: 'no_such_model' }), /The model no_such_model was not found/);
    });

    it('a VDB version, a wrong login, a missing VDB and SSL on a plain port give clear answers', async () => {
      assert.equal(await def.test({ ...conn, vdbVersion: '1' }), true);
      await assert.rejects(def.test({ ...conn, password: `${conn.password}-wrong` }), /Wrong user name or password/);
      await assert.rejects(def.test({ ...conn, database: 'no_such_vdb' }), /The VDB does not exist on this server/);
      await assert.rejects(def.test({ ...conn, sslmode: 'require' }), /pick SSL mode disable/);
    });

    it('Teiid errors get a line of help; types come back as text where exactness matters', async () => {
      const missing = await def.query(conn, 'SELECT * FROM no_such_table');
      assert.equal(missing.success, false);
      assert.match(missing.error, /Teiid names it model\.table/);
      assert.match(missing.error, /Group does not exist: no_such_table/);
      const syntax = await def.query(conn, 'SELEC 1');
      assert.match(syntax.error, /^Syntax error\.\nTEIID31100/);
      const typed = await def.query(
        conn,
        "SELECT CAST('2026-01-02' AS date) AS d, CAST('10:11:12' AS time) AS t, CAST(1 AS biginteger) AS bi, TO_BYTES('ab', 'UTF-8') AS raw, TRUE AS flag, 1.5e0 AS dbl",
      );
      assert.equal(typed.success, true, typed.error);
      assert.deepEqual(typed.data, [{ d: '2026-01-02', t: '10:11:12', bi: '1', raw: '\\x6162', flag: true, dbl: 1.5 }]);
    });

    it('queries of one connection share a session (a temporary table carries over)', async () => {
      const create = await def.query(conn, 'CREATE LOCAL TEMPORARY TABLE live_tmp (a integer)');
      assert.equal(create.success, true, create.error);
      assert.equal((await def.query(conn, 'INSERT INTO live_tmp VALUES (7)')).rowCount, 1);
      assert.deepEqual((await def.query(conn, 'SELECT a FROM live_tmp')).data, [{ a: 7 }]);
      const several = await def.query(conn, 'SELECT 1 AS a; SELECT 2 AS b');
      assert.deepEqual(several.data, [{ b: 2 }]);
    });

    it('Stop ends a running query by closing its session; the next query opens a new one', async () => {
      let cancel = null;
      const started = Date.now();
      const running = def.query(conn, SLOW, { onCancelable: (fn) => (cancel = fn) });
      await pause(1500);
      assert.equal(typeof cancel, 'function');
      await cancel();
      assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
      assert.ok(Date.now() - started < 10000, 'took too long');
      // The server is free again: a catalog query answers at once.
      const after = Date.now();
      const next = await def.query(conn, 'SELECT COUNT(*) AS n FROM SYS.Columns');
      assert.equal(next.success, true, next.error);
      assert.ok(Date.now() - after < 5000, 'the server is still busy');
      // A new session: the temporary table of the old one is gone.
      assert.equal((await def.query(conn, 'SELECT a FROM live_tmp')).success, false);
    });
  },
  teardown: ['DELETE FROM shop.studio_live_orders'],
});
