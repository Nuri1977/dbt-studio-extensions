// Live tests against a real GBase 8s server (see scripts/live/compose.yml,
// profile gbase8s: a community GBase 8s 8.8 image). They run the real
// helper with the GBase 8s JDBC driver jar you downloaded
// (GBASE8S_DRIVER_JAR) and a Java 11+ on PATH or in JAVA_HOME (or
// GBASE8S_JAVA). Not part of `npm test`: run `npm run test:live` at the
// repository root. Skipped unless GBASE8S_HOST and GBASE8S_DRIVER_JAR are
// set and the server answers.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const database = (process.env.GBASE8S_DATABASE || 'studio_live').toLowerCase();

// GBase 8s has no sleep function: Stop and the query timeout are checked
// with a count over a cross join of the catalog (billions of rows).
const SLOW_SQL = 'SELECT COUNT(*) AS n FROM syscolumns a, syscolumns b, syscolumns c';
// How many other sessions are running that statement now (sysmaster).
const STILL_RUNNING =
  "SELECT COUNT(*) AS n FROM sysmaster:syssqlcurses WHERE scs_sqlstatement LIKE '%syscolumns a, syscolumns b%' AND scs_sessionid <> DBINFO('sessionid')";
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

suite({
  name: 'GBase 8s',
  prefix: 'GBASE8S',
  dir: path.join(__dirname, '..'),
  needs: ['DRIVER_JAR'],
  conn: (e) => ({
    type: 'gbase8s',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 9088),
    server: e.text('SERVER', ''),
    username: e.text('USER', 'gbasedbt'),
    password: e.text('PASSWORD', ''),
    database,
    sqlMode: 'gbase',
    delimident: true,
    driverJar: e.text('DRIVER_JAR', ''),
    javaPath: e.text('JAVA', ''),
  }),
  // The database does not exist yet the first time: sign in to sysmaster.
  setupConn: (conn) => ({ ...conn, database: 'sysmaster' }),
  // CREATE DATABASE fails when it is there already.
  ignoreSetupErrors: true,
  setup: [
    `CREATE DATABASE ${database} WITH LOG`,
    `DATABASE ${database};
     DROP VIEW IF EXISTS live_totals;
     DROP SYNONYM IF EXISTS live_orders_syn;
     DROP TABLE IF EXISTS live_lines;
     DROP TABLE IF EXISTS live_orders;
     CREATE TABLE live_orders (id INT8 NOT NULL PRIMARY KEY, customer VARCHAR(40), amount DECIMAL(10,2), ordered DATE,
       placed DATETIME YEAR TO SECOND, wait INTERVAL DAY TO SECOND, note LVARCHAR(200), paid BOOLEAN, price MONEY(8,2));
     INSERT INTO live_orders VALUES (1, 'ada', 12.50, MDY(1, 2, 2026), '2026-01-02 03:04:05', '1 02:03:04', 'first; with a semicolon', 't', 3.25);
     INSERT INTO live_orders VALUES (9007199254740993, 'linus', 7.25, MDY(2, 3, 2026), '2026-02-03 10:00:00', NULL, NULL, 'f', NULL);
     CREATE VIEW live_totals (customer, total) AS SELECT customer, SUM(amount) FROM live_orders GROUP BY customer;
     CREATE TABLE live_lines (line SERIAL PRIMARY KEY, order_id INT8 REFERENCES live_orders(id), item VARCHAR(20));
     INSERT INTO live_lines (order_id, item) VALUES (1, 'pen');
     INSERT INTO live_lines (order_id, item) VALUES (1, 'ink');
     INSERT INTO live_lines (order_id, item) VALUES (9007199254740993, 'pad');
     CREATE SYNONYM live_orders_syn FOR live_orders`,
  ],
  checkSql: 'SELECT id, customer, amount, ordered, placed FROM live_orders ORDER BY customer',
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['id', 'customer', 'amount', 'ordered', 'placed']);
    assert.equal(rows[0].customer, 'ada');
    assert.equal(rows[0].amount, '12.50');
    assert.equal(rows[0].ordered, '2026-01-02');
    assert.equal(rows[0].placed, '2026-01-02 03:04:05');
    assert.equal(rows[0].id, 1);
    assert.equal(String(rows[1].id), '9007199254740993');
  },
  notebookSql: 'SELECT customer, total FROM live_totals ORDER BY total DESC',
  expectNotebook: (rows) => {
    assert.deepEqual(rows.map((row) => row.customer), ['ada', 'linus']);
  },
  table: { schema: 'gbasedbt', name: 'live_orders' },
  pickers: [
    {
      channel: 'gbase8s:list-databases',
      expect: (items) => {
        assert.ok(hasItem(items, database), JSON.stringify(items));
        ['sysmaster', 'sysutils', 'sysadmin', 'sysuser', 'sys'].forEach((name) => assert.ok(!hasItem(items, name), `${name} listed: ${JSON.stringify(items)}`));
      },
    },
  ],
  dbt: false,
  extra: ({ it, def, conn, notebook }) => {
    it('DBINFO answers the server version', async () => {
      const result = await def.query(conn, "SELECT DBINFO('version', 'full') AS v FROM systables WHERE tabid = 1", {});
      assert.equal(result.success, true, result.error);
      assert.match(String(result.data[0].v), /GBase Server Version \d+\.\d+/);
    });

    it('the Data tree has keys, a foreign key, the serial column, a view and a synonym, and no catalog tables or views', async () => {
      const { tables } = await def.extractSchema(conn);
      const find = (name) => tables.find((t) => t.schema === 'gbasedbt' && t.name === name);
      const orders = find('live_orders');
      // The GBase 8s driver names an INTERVAL column without its qualifier.
      assert.deepEqual(orders.columns.map((c) => c.typeName.toLowerCase()), [
        'int8', 'varchar(40)', 'decimal(10,2)', 'date', 'datetime year to second', 'interval', 'lvarchar(200)', 'boolean', 'money(8,2)',
      ]);
      assert.equal(orders.columns[0].primaryKey, true);
      assert.equal(orders.columns[0].nullable, false);
      const lines = find('live_lines');
      const column = (name) => lines.columns.find((c) => c.name === name);
      assert.equal(column('line').primaryKey, true);
      assert.equal(column('line').autoincrement, true);
      assert.deepEqual(column('order_id').foreignKeys.map((k) => [k.schema, k.tableName, k.columnName]), [['gbasedbt', 'live_orders', 'id']]);
      assert.equal(find('live_totals').type, 'VIEW');
      assert.ok(find('live_orders_syn'), 'synonym missing');
      assert.ok(!tables.some((t) => /^sys/.test(t.name) && t.schema === 'gbasedbt'), 'a catalog table is shown');
      // GBase 8s's own catalog views (ids 570 to 999) and the GL_ / VERSION rows.
      ['user_objects', 'dba_tables', 'dual', 'recyclebin', 'v$version'].forEach((name) => assert.ok(!find(name), `${name} is shown`));
      assert.ok(!tables.some((t) => /^\s/.test(t.name)), 'a GL_COLLATE / VERSION row is shown');
    });

    it('INTERVAL, LVARCHAR, BOOLEAN, MONEY and COUNT(*) come back as text, true/false and numbers', async () => {
      const result = await def.query(conn, "SELECT wait, note, paid, price FROM live_orders WHERE customer = 'ada'", {});
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data, [{ wait: '1 02:03:04', note: 'first; with a semicolon', paid: true, price: '3.25' }]);
      const count = await def.query(conn, 'SELECT COUNT(*) AS n FROM live_lines', {});
      assert.equal(count.success, true, count.error);
      assert.deepEqual(count.data, [{ n: 3 }]);
    });

    it('several statements run in order ({ } comments and a ; in a string are kept) and the last result is shown', async () => {
      const result = await def.query(
        conn,
        "UPDATE live_lines SET item = 'pen;cil' WHERE item = 'pen'; { a brace comment; } SELECT item FROM live_lines ORDER BY line;",
        {},
      );
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data.map((row) => row.item), ['pen;cil', 'ink', 'pad']);
    });

    it('double quotes name columns (DELIMIDENT), and a notebook cell keeps its ORDER BY under the row cap', async () => {
      const quoted = await def.query(conn, 'SELECT "customer" FROM "gbasedbt"."live_orders" WHERE "id" = 1', {});
      assert.equal(quoted.success, true, quoted.error);
      assert.deepEqual(quoted.data, [{ customer: 'ada' }]);
      const capped = await def.query(conn, notebook('SELECT item FROM live_lines ORDER BY item DESC', 2), {});
      assert.equal(capped.success, true, capped.error);
      assert.deepEqual(capped.data.map((row) => row.item), ['pen;cil', 'pad']);
    });

    it('the GBase SQL mode takes FIRST, TOP and LIMIT; the mysql mode refuses DATETIME YEAR TO SECOND with a hint', async () => {
      for (const sql of [
        'SELECT FIRST 1 customer FROM live_orders ORDER BY customer',
        'SELECT TOP 1 customer FROM live_orders ORDER BY customer',
        'SELECT customer FROM live_orders ORDER BY customer LIMIT 1',
      ]) {
        const result = await def.query(conn, sql, {});
        assert.equal(result.success, true, `${sql}: ${result.error}`);
        assert.deepEqual(result.data, [{ customer: 'ada' }], sql);
      }
      const typed = 'CREATE TEMP TABLE live_tmp (placed DATETIME YEAR TO SECOND)';
      assert.equal((await def.query(conn, typed, {})).success, true);
      const mysql = await def.query({ ...conn, sqlMode: 'mysql' }, typed, {});
      assert.equal(mysql.success, false);
      assert.match(mysql.error, /GBase error -201/);
      assert.match(mysql.error, /runs in the mysql SQL mode[\s\S]*set "SQL mode" to GBase/);
      const oracle = await def.query({ ...conn, sqlMode: 'oracle' }, 'SELECT customer FROM live_orders WHERE ROWNUM <= 1 ORDER BY customer', {});
      assert.equal(oracle.success, true, oracle.error);
    });

    it('non-ASCII text goes in and comes back unchanged', async () => {
      const result = await def.query(
        conn,
        "CREATE TEMP TABLE live_text (s VARCHAR(40)); INSERT INTO live_text VALUES ('Zürich 天津'); SELECT s FROM live_text",
        {},
      );
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data, [{ s: 'Zürich 天津' }]);
    });

    it('Stop answers at once, the server ends the statement, and the next query works', async () => {
      let cancel = null;
      const running = def.query(conn, SLOW_SQL, { onCancelable: (fn) => (cancel = fn) });
      await pause(2500);
      assert.equal(typeof cancel, 'function');
      assert.deepEqual((await def.query(conn, STILL_RUNNING)).data, [{ n: 1 }]);
      const stopped = Date.now();
      await cancel();
      assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
      assert.ok(Date.now() - stopped < 1500, `took ${Date.now() - stopped} ms`);
      await pause(1500);
      assert.deepEqual((await def.query(conn, STILL_RUNNING)).data, [{ n: 0 }], 'the statement still runs on the server');
      assert.equal((await def.query(conn, 'SELECT 1 AS one FROM systables WHERE tabid = 1')).success, true);
    });

    it('the query timeout ends a long statement', async () => {
      const started = Date.now();
      const result = await def.query({ ...conn, queryTimeout: 2 }, SLOW_SQL, {});
      assert.equal(result.success, false);
      assert.match(result.error, /^Query timeout: the statement ran longer than 2 s/);
      assert.match(result.error, /query timeout \(2 s\) ended it/);
      assert.ok(Date.now() - started < 10000, 'took too long');
      await pause(1500);
      assert.deepEqual((await def.query(conn, STILL_RUNNING)).data, [{ n: 0 }], 'the statement still runs on the server');
    });

    it('a wrong password, a missing database and a missing driver jar say so', async () => {
      await assert.rejects(def.test({ ...conn, password: `${conn.password}-wrong` }), /Incorrect password or user[\s\S]*operating system users/);
      await assert.rejects(def.test({ ...conn, database: 'studio_live_missing' }), /not found[\s\S]*List databases/);
      await assert.rejects(def.test({ ...conn, server: 'no_such_server' }), /GBASEDBTSERVER does not match[\s\S]*Leave "Server name" empty/);
      await assert.rejects(def.test({ ...conn, driverJar: '/no/such/jdbc.jar' }), /JDBC driver jar was not found/);
    });
  },
  teardown: ['CLOSE DATABASE; DROP DATABASE ' + database],
});
