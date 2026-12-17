// Live tests against a real OpenLink Virtuoso server (see
// scripts/live/compose.yml, profile virtuoso: the openlink/
// virtuoso-opensource-7 image). They run the real helper with the bundled
// Virtuoso JDBC driver and a Java 11+ on PATH or in JAVA_HOME (or
// VIRTUOSO_JAVA). Not part of `npm test`: run `npm run test:live` at the
// repository root. Skipped unless VIRTUOSO_HOST is set and the server
// answers.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

// The check data lives in its own catalog (qualifier), owner live.
const catalog = process.env.VIRTUOSO_CATALOG || 'StudioLive';
const t = (name) => `${catalog}.live.${name}`;
const GRAPH = '<urn:studio:live>';

// Virtuoso's delay() cannot be cancelled, so Stop and the query timeout are
// checked with a count over a cross join of the catalog (some seconds).
const SLOW_SQL =
  'SELECT COUNT(*) AS studio_stop_check FROM DB.DBA.SYS_COLS a, DB.DBA.SYS_COLS b, (SELECT TOP 100 * FROM DB.DBA.SYS_COLS) c';
// Whether the server still runs that statement: status('c') lists the
// running statements, one line of its report each.
const stillRunning = async (def, conn) => {
  const result = await def.query(conn, "status('c')", {});
  assert.equal(result.success, true, result.error);
  return result.data.some((row) => /SELECT COUNT\(\*\) AS studio_stop_check/.test(String(row.REPORT)));
};
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

suite({
  name: 'Virtuoso',
  prefix: 'VIRTUOSO',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'virtuoso',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 1111),
    username: e.text('USER', 'dba'),
    password: e.text('PASSWORD', ''),
    catalog,
    driverJar: e.text('DRIVER_JAR', ''),
    javaPath: e.text('JAVA', ''),
  }),
  // The drops fail the first time, when there is nothing to drop.
  ignoreSetupErrors: true,
  setup: [
    `DROP PROCEDURE ${t('add_line')}`,
    `DROP VIEW ${t('totals')}`,
    `DROP TABLE ${t('lines')}`,
    `DROP TABLE ${t('orders')}`,
    `SPARQL CLEAR GRAPH ${GRAPH}`,
    `CREATE TABLE ${t('orders')} (id BIGINT NOT NULL PRIMARY KEY, customer NVARCHAR(40) NOT NULL, amount DECIMAL(10,2), ordered DATE,
       placed DATETIME, city NVARCHAR(40), note LONG NVARCHAR, raw VARBINARY(8));
     INSERT INTO ${t('orders')} VALUES (1, N'ada', 12.50, CAST('2026-01-02' AS DATE), CAST('2026-01-02 03:04:05' AS DATETIME),
       N'Zürich 東京', N'first; with a semicolon', CAST('abc' AS VARBINARY));
     INSERT INTO ${t('orders')} VALUES (9007199254740993, N'linus', 7.25, CAST('2026-02-03' AS DATE), CAST('2026-02-03 10:00:00' AS DATETIME),
       N'Portland', NULL, NULL);
     CREATE VIEW ${t('totals')} AS SELECT customer, SUM(amount) AS total FROM ${t('orders')} GROUP BY customer;
     CREATE TABLE ${t('lines')} (line INTEGER IDENTITY PRIMARY KEY, order_id BIGINT REFERENCES ${t('orders')} (id), item VARCHAR(20));
     INSERT INTO ${t('lines')} (order_id, item) VALUES (1, 'pen');
     INSERT INTO ${t('lines')} (order_id, item) VALUES (1, 'ink');
     INSERT INTO ${t('lines')} (order_id, item) VALUES (9007199254740993, 'pad')`,
  ],
  // Two-part names are looked up in the connection's catalog.
  checkSql: 'SELECT id, customer, amount, ordered, placed, city FROM live.orders ORDER BY customer',
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['id', 'customer', 'amount', 'ordered', 'placed', 'city']);
    assert.deepEqual(rows[0], { id: 1, customer: 'ada', amount: '12.50', ordered: '2026-01-02', placed: '2026-01-02 03:04:05', city: 'Zürich 東京' });
    assert.equal(rows[1].id, '9007199254740993');
  },
  notebookSql: 'SELECT customer, total FROM live.totals ORDER BY total DESC',
  expectNotebook: (rows) => {
    assert.deepEqual(rows.map((row) => row.customer), ['ada', 'linus']);
  },
  table: { schema: 'live', name: 'orders' },
  pickers: [
    {
      channel: 'virtuoso:list-catalogs',
      expect: (items) => {
        assert.ok(hasItem(items, catalog), JSON.stringify(items));
        assert.ok(hasItem(items, 'DB'), JSON.stringify(items));
      },
    },
  ],
  dbt: false,
  extra: ({ it, def, conn, notebook }) => {
    it('Test Connection reads the server version', async () => {
      const result = await def.query(conn, "SELECT sys_stat('st_dbms_ver') AS v", {});
      assert.equal(result.success, true, result.error);
      assert.match(String(result.data[0].v), /^\d+\.\d+/);
    });

    it('the Data tree has keys, a foreign key, the identity column and a view, and no system tables', async () => {
      const { tables } = await def.extractSchema(conn);
      const find = (name) => tables.find((x) => x.schema === 'live' && x.name === name);
      const orders = find('orders');
      assert.deepEqual(orders.columns.map((c) => c.name), ['id', 'customer', 'amount', 'ordered', 'placed', 'city', 'note', 'raw']);
      assert.equal(orders.columns[0].primaryKey, true);
      assert.equal(orders.columns[0].nullable, false);
      assert.equal(orders.columns[1].nullable, false);
      assert.equal(orders.columns[2].nullable, true);
      const lines = find('lines');
      const column = (name) => lines.columns.find((c) => c.name === name);
      assert.equal(column('line').primaryKey, true);
      assert.equal(column('line').autoincrement, true);
      assert.deepEqual(column('order_id').foreignKeys.map((k) => [k.schema, k.tableName, k.columnName]), [['live', 'orders', 'id']]);
      assert.equal(find('totals').type, 'VIEW');
      assert.ok(!tables.some((x) => /^SYS_/.test(x.name)), 'a system table is shown');
    });

    it('all catalogs in the Data tree: schemas read catalog.owner and Studio\'s quoted names work', async () => {
      const all = { ...conn, catalog: 'DB', treeCatalogs: '*' };
      const { tables } = await def.extractSchema(all);
      assert.ok(tables.some((x) => x.schema === `${catalog}.live` && x.name === 'orders'), 'orders not under its catalog');
      assert.ok(!tables.some((x) => x.name === 'SYS_USERS'), 'a system table is shown');
      const shown = await def.query(all, `SELECT TOP 1 customer FROM "${catalog}.live".orders ORDER BY id`, {});
      assert.equal(shown.success, true, shown.error);
      assert.deepEqual(shown.data, [{ customer: 'ada' }]);
      const system = await def.extractSchema({ ...conn, catalog: 'DB', systemTables: true });
      assert.ok(system.tables.some((x) => x.schema === 'DBA' && x.name === 'SYS_USERS'), 'system tables not shown when asked for');
    });

    it('LONG NVARCHAR, VARBINARY and COUNT(*) come back as a note, hex and a number', async () => {
      const result = await def.query(conn, 'SELECT note, raw, CAST(note AS NVARCHAR) AS text FROM live.orders WHERE id = 1', {});
      assert.equal(result.success, true, result.error);
      assert.match(result.data[0].note, /^\(LONG NVARCHAR: /);
      assert.equal(result.data[0].raw, '\\x616263');
      assert.equal(result.data[0].text, 'first; with a semicolon');
      const count = await def.query(conn, 'SELECT COUNT(*) AS n FROM live.lines', {});
      assert.equal(count.success, true, count.error);
      assert.deepEqual(count.data, [{ n: 3 }]);
    });

    it('a procedure body with ; inside braces, then a call, then the last result', async () => {
      const result = await def.query(
        conn,
        `CREATE PROCEDURE ${t('add_line')} (IN o BIGINT, IN i VARCHAR) { INSERT INTO ${t('lines')} (order_id, item) VALUES (o, i); RETURN 1; };
         SELECT ${t('add_line')}(1, 'nib;s') AS added;
         SELECT item FROM live.lines ORDER BY line`,
        {},
      );
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data.map((row) => row.item), ['pen', 'ink', 'pad', 'nib;s']);
    });

    it('SPARQL through SQL: insert data with ; in the pattern and text beyond ASCII, then a notebook cell', async () => {
      const inserted = await def.query(
        conn,
        `SPARQL INSERT DATA { GRAPH ${GRAPH} { <urn:studio:live:ada> <urn:studio:live:name> "Ada" ; <urn:studio:live:city> "Zürich" .
           <urn:studio:live:kenji> <urn:studio:live:name> "佐藤健二"@ja . <urn:studio:live:linus> <urn:studio:live:name> "Linus" } }`,
        {},
      );
      assert.equal(inserted.success, true, inserted.error);
      const capped = await def.query(
        conn,
        notebook(`SPARQL SELECT ?name FROM ${GRAPH} WHERE { ?p <urn:studio:live:name> ?name } ORDER BY DESC(str(?name))`, 2),
        {},
      );
      assert.equal(capped.success, true, capped.error);
      assert.deepEqual(capped.data, [{ name: '佐藤健二' }, { name: 'Linus' }]);
      const found = await def.query(conn, `SPARQL SELECT ?p FROM ${GRAPH} WHERE { ?p <urn:studio:live:city> "Zürich" }`, {});
      assert.equal(found.success, true, found.error);
      assert.deepEqual(found.data, [{ p: 'urn:studio:live:ada' }]);
    });

    it('LIMIT in SQL and SPARQL without its keyword get hints', async () => {
      const limit = await def.query(conn, 'SELECT * FROM live.orders LIMIT 1', {});
      assert.equal(limit.success, false);
      assert.match(limit.error, /Virtuoso SQL has no LIMIT: use SELECT TOP n/);
      const top = await def.query(conn, 'SELECT TOP 1 customer FROM live.orders ORDER BY id DESC', {});
      assert.deepEqual(top.data, [{ customer: 'linus' }]);
      const missing = await def.query(conn, 'SELECT ?s WHERE { ?s ?p ?o }', {});
      assert.equal(missing.success, false);
      assert.match(missing.error, /A SPARQL query starts with the keyword SPARQL/);
    });

    it('Stop answers at once, the server ends the statement, and the next query works', async () => {
      let cancel = null;
      const running = def.query(conn, SLOW_SQL, { onCancelable: (fn) => (cancel = fn) });
      await pause(2500);
      assert.equal(typeof cancel, 'function');
      assert.equal(await stillRunning(def, conn), true, 'the slow statement is not running');
      const stopped = Date.now();
      await cancel();
      assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
      assert.ok(Date.now() - stopped < 1500, `took ${Date.now() - stopped} ms`);
      await pause(1500);
      assert.equal(await stillRunning(def, conn), false, 'the statement still runs on the server');
      assert.equal((await def.query(conn, 'SELECT 1 AS one')).success, true);
    });

    it('the query timeout ends a long statement', async () => {
      const started = Date.now();
      const result = await def.query({ ...conn, queryTimeout: 2 }, SLOW_SQL, {});
      assert.equal(result.success, false);
      assert.match(result.error, /^Query timeout: the statement ran longer than 2 s/);
      assert.match(result.error, /query timeout \(2 s\) ended it/);
      assert.ok(Date.now() - started < 10000, 'took too long');
      await pause(1500);
      assert.equal(await stillRunning(def, conn), false, 'the statement still runs on the server');
    });

    it('a wrong password and a missing driver jar say so', async () => {
      await assert.rejects(def.test({ ...conn, password: `${conn.password}-wrong` }), /Bad login[\s\S]*Virtuoso signs in its own SQL users/);
      await assert.rejects(def.test({ ...conn, driverJar: '/no/such/virtjdbc4_3.jar' }), /JDBC driver jar was not found/);
    });
  },
  teardown: [
    `DROP PROCEDURE ${t('add_line')}`,
    `DROP VIEW ${t('totals')}`,
    `DROP TABLE ${t('lines')}`,
    `DROP TABLE ${t('orders')}`,
    `SPARQL CLEAR GRAPH ${GRAPH}`,
  ],
});
