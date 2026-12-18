// Live tests against a real Kognitio server (see scripts/live/compose.yml,
// profile kognitio: the kognitio/kognitio:8.2.4 image, free to use). They run
// the real helper, so a Java 11+ must be on PATH or in JAVA_HOME (or
// KOGNITIO_JAVA), and the Kognitio JDBC driver jar must be named by
// KOGNITIO_DRIVER_JAR (it is not in the extension; the server image has it at
// /opt/kognitio/wx2/current/java/KognitioJDBC.jar). KOGNITIO_ENCRYPTION is on
// or off (default off, as for a local test server); with KOGNITIO_TRUST_STORE
// (the server's servercert-<system id>.pem) an encrypted session is checked
// too. Not part of `npm test`: run `npm run test:live` at the repository
// root. Skipped unless KOGNITIO_HOST is set and the server answers.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem, notebook } = require('../../../scripts/live/harness.cjs');

const schema = (process.env.KOGNITIO_SCHEMA || 'studio_live').toUpperCase();

// Kognitio has no sleep function: Stop and the query timeout are checked
// with a count over a cross join of the catalog (hours of work).
const SLOW_SQL =
  'SELECT COUNT(*) AS n FROM sys.ipe_column a, sys.ipe_column b, sys.ipe_column c, sys.ipe_column d';

suite({
  name: 'Kognitio',
  prefix: 'KOGNITIO',
  dir: path.join(__dirname, '..'),
  needs: ['DRIVER_JAR'],
  conn: (e) => ({
    type: 'kognitio',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 6550),
    username: e.text('USER', 'SYS'),
    password: e.text('PASSWORD', ''),
    schema,
    encryption: e.text('ENCRYPTION', 'off'),
    trustStore: e.text('TRUST_STORE', ''),
    driverJar: e.text('DRIVER_JAR', ''),
    javaPath: e.text('JAVA', ''),
  }),
  // The schema does not exist yet.
  setupConn: (conn) => ({ ...conn, schema: '' }),
  // Kognitio has no DROP ... IF EXISTS: a drop of something missing fails.
  ignoreSetupErrors: true,
  setup: [
    `DROP SCHEMA ${schema} CASCADE`,
    `CREATE SCHEMA ${schema}`,
    `CREATE TABLE ${schema}.live_orders (id BIGINT NOT NULL PRIMARY KEY, customer VARCHAR(40), amount DECIMAL(10,2), ordered DATE, made TIMESTAMP(3), code VARBINARY(4))`,
    `INSERT INTO ${schema}.live_orders VALUES (1, 'ada', 12.50, DATE '2026-01-02', TIMESTAMP '2026-03-04 05:06:07.5', X'CAFE');
     INSERT INTO ${schema}.live_orders VALUES (9007199254740993, 'linus', 7.25, DATE '2026-02-03', NULL, NULL)`,
    `CREATE VIEW ${schema}.live_totals AS SELECT customer, SUM(amount) AS total FROM ${schema}.live_orders GROUP BY customer`,
    `CREATE TABLE ${schema}.live_lines (line INTEGER NOT NULL PRIMARY KEY, order_id BIGINT REFERENCES ${schema}.live_orders(id), item NVARCHAR(40), note CHAR(4))`,
    `INSERT INTO ${schema}.live_lines VALUES (1, 1, 'pen; with a semicolon', 'a');
     INSERT INTO ${schema}.live_lines VALUES (2, 1, 'ink', NULL);
     INSERT INTO ${schema}.live_lines VALUES (3, 9007199254740993, 'p\u00e5d \u4e2d', NULL)`,
  ],
  // Unqualified: the connection's schema is set with SET SCHEMA.
  checkSql: 'SELECT id, customer, amount, ordered FROM live_orders ORDER BY customer',
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['ID', 'CUSTOMER', 'AMOUNT', 'ORDERED']);
    assert.equal(rows[0].CUSTOMER, 'ada');
    assert.equal(rows[0].AMOUNT, '12.50');
    assert.equal(rows[0].ORDERED, '2026-01-02');
    assert.equal(rows[0].ID, 1);
    assert.equal(String(rows[1].ID), '9007199254740993');
  },
  notebookSql: 'SELECT customer, total FROM live_totals ORDER BY total DESC',
  expectNotebook: (rows) => {
    assert.deepEqual(rows.map((row) => row.CUSTOMER), ['ada', 'linus']);
  },
  badSql: 'SELECT * FROM studio_live_no_such_table_x',
  table: { schema, name: 'LIVE_ORDERS' },
  pickers: [
    {
      channel: 'kognitio:list-schemas',
      expect: (items) => {
        assert.ok(hasItem(items, schema), JSON.stringify(items));
        ['SYS', 'ODBC'].forEach((name) => assert.ok(!hasItem(items, name), `${name} listed: ${JSON.stringify(items)}`));
      },
    },
  ],
  dbt: false,
  extra: ({ it, def, conn }) => {
    it('the user, a WITH query and a query without FROM answer', async () => {
      const result = await def.query(conn, 'WITH x AS (SELECT USER AS who FROM sys.ipe_system) SELECT TRIM(who) AS who, 1 + 1 AS two FROM x', {});
      assert.equal(result.success, true, result.error);
      assert.equal(String(result.data[0].WHO).toUpperCase(), String(conn.username).toUpperCase());
      assert.equal(result.data[0].TWO, 2);
      const bare = await def.query(conn, 'SELECT 1 AS one', {});
      assert.deepEqual(bare.data, [{ ONE: 1 }]);
    });

    it('the Data tree has keys, a foreign key, Kognitio types and a view, and no system schema', async () => {
      const { tables } = await def.extractSchema(conn);
      const find = (s, name) => tables.find((t) => t.schema.toUpperCase() === s.toUpperCase() && t.name === name);
      const orders = find(schema, 'LIVE_ORDERS');
      assert.deepEqual(orders.columns.map((c) => c.typeName), ['BIGINT', 'VARCHAR(40)', 'DECIMAL(10,2)', 'DATE', 'TIMESTAMP(3)', 'VARBINARY(4)']);
      assert.equal(orders.columns[0].primaryKey, true);
      assert.equal(orders.columns[0].nullable, false);
      const lines = find(schema, 'LIVE_LINES');
      const column = (name) => lines.columns.find((c) => c.name === name);
      assert.equal(column('LINE').primaryKey, true);
      assert.equal(column('ITEM').typeName, 'NVARCHAR(40)');
      assert.equal(column('NOTE').typeName, 'CHAR(4)');
      assert.deepEqual(
        column('ORDER_ID').foreignKeys.map((k) => [k.schema, k.tableName, k.columnName]),
        [[schema, 'LIVE_ORDERS', 'ID']],
      );
      assert.equal(find(schema, 'LIVE_TOTALS').type, 'VIEW');
      assert.ok(!tables.some((t) => /^(SYS|ODBC)$/i.test(t.schema)), 'a system schema is shown');
    });

    it('timestamps, binary and national text come back as text and hex', async () => {
      const result = await def.query(conn, "SELECT o.made, o.code, l.item, l.note FROM live_orders o JOIN live_lines l ON l.order_id = o.id WHERE l.line = 1", {});
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data, [{ MADE: '2026-03-04 05:06:07.5', CODE: '\\xcafe', ITEM: 'pen; with a semicolon', NOTE: 'a' }]);
      const national = await def.query(conn, 'SELECT item FROM live_lines WHERE line = 3', {});
      assert.equal(national.data[0].ITEM, 'p\u00e5d \u4e2d');
    });

    it('several statements run in order (a ; inside a string is kept) and the last result is shown', async () => {
      const result = await def.query(
        conn,
        "UPDATE live_lines SET item = 'ink;well' WHERE item = 'ink'; SELECT item FROM live_lines ORDER BY line;",
        {},
      );
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data.map((row) => row.ITEM), ['pen; with a semicolon', 'ink;well', 'p\u00e5d \u4e2d']);
    });

    it('LIMIT and TOP cap rows; a notebook cell keeps its ORDER BY under the row cap', async () => {
      const limit = await def.query(conn, 'SELECT line FROM live_lines ORDER BY line LIMIT 2', {});
      assert.deepEqual(limit.data.map((row) => row.LINE), [1, 2]);
      const top = await def.query(conn, notebook('SELECT TOP 2 line FROM live_lines ORDER BY line DESC;'), {});
      assert.equal(top.success, true, top.error);
      assert.deepEqual(top.data.map((row) => row.LINE), [3, 2]);
      // Kognitio does not keep the order of a derived table: the cap goes on
      // the query, so the catalog's last names come back in order.
      const names = await def.query(conn, notebook('SELECT name FROM sys.ipe_table ORDER BY name DESC', 5), {});
      const all = await def.query(conn, 'SELECT name FROM sys.ipe_table ORDER BY name DESC LIMIT 5', {});
      assert.equal(names.data.length, 5);
      assert.deepEqual(names.data, all.data);
      const capped = await def.query(conn, notebook('SELECT line FROM live_lines ORDER BY line DESC LIMIT 2', 500), {});
      assert.deepEqual(capped.data.map((row) => row.LINE), [3, 2]);
    });

    it('OFFSET gets the LIMIT hint', async () => {
      const result = await def.query(conn, 'SELECT * FROM live_orders OFFSET 1 ROWS', {});
      assert.equal(result.success, false);
      assert.match(result.error, /CI2012/);
      assert.match(result.error, /Kognitio has no OFFSET/);
    });

    it('Stop cancels the statement on the server, answers at once, and the next queries work', async () => {
      let cancel = null;
      const started = Date.now();
      const running = def.query(conn, SLOW_SQL, { onCancelable: (fn) => (cancel = fn) });
      await new Promise((resolve) => setTimeout(resolve, 2500));
      assert.equal(typeof cancel, 'function');
      await cancel();
      assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
      assert.ok(Date.now() - started < 5000, 'took too long');
      await new Promise((resolve) => setTimeout(resolve, 1000));
      assert.equal((await def.query(conn, 'SELECT 1 AS one')).success, true);
      assert.equal((await def.query(conn, 'SELECT 2 AS two')).success, true);
    });

    it('the query timeout cancels a long statement on the server', async () => {
      const started = Date.now();
      const result = await def.query({ ...conn, queryTimeout: 2 }, SLOW_SQL, {});
      assert.equal(result.success, false);
      assert.match(result.error, /^Query timeout: the statement ran longer than 2 seconds/);
      assert.match(result.error, /RS2003/);
      assert.match(result.error, /query timeout \(2 s\) ended it/);
      assert.ok(Date.now() - started < 15000, 'took too long');
      assert.equal((await def.query(conn, 'SELECT 1 AS one')).success, true);
    });

    it('a wrong password, an unknown user and a missing schema say so', async () => {
      await assert.rejects(def.test({ ...conn, password: `${conn.password}-wrong` }), /AM0020[\s\S]*Check the user/);
      await assert.rejects(def.test({ ...conn, username: 'studio_nobody' }), /AM0024[\s\S]*Check the user/);
      await assert.rejects(def.test({ ...conn, schema: 'studio_live_missing' }), /STUDIO_LIVE_MISSING does not exist[\s\S]*folded to upper case/);
    });

    it('a missing driver jar is explained', async () => {
      await assert.rejects(def.test({ ...conn, driverJar: '/nowhere/KognitioJDBC.jar' }), /does not exist[\s\S]*KognitioJDBC\.jar of Kognitio's client tools/);
    });

    it("encryption on: without the server's certificate the hint says what to do; with it the session works", async (t) => {
      await assert.rejects(def.test({ ...conn, encryption: 'on', trustStore: '' }), /not trusted[\s\S]*servercert-<system id>\.pem/);
      if (!conn.trustStore) return t.skip('KOGNITIO_TRUST_STORE is not set');
      const secure = { ...conn, encryption: 'on' };
      assert.equal(await def.test(secure), true);
      const result = await def.query(secure, 'SELECT COUNT(*) AS n FROM live_orders', {});
      assert.equal(result.success, true, result.error);
      assert.equal(result.data[0].N, 2);
      return undefined;
    });
  },
  teardown: [`DROP SCHEMA ${schema} CASCADE`],
});
