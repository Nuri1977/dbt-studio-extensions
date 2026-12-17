// Live tests against a real Dameng DM8 server (see scripts/live/compose.yml,
// profile dameng). They run the real helper with the Dameng JDBC driver jar
// (DAMENG_DRIVER_JAR: DmJdbcDriver18.jar from a DM8 installation or from
// Maven Central) and a Java 11+ on PATH or in JAVA_HOME (or DAMENG_JAVA).
// Not part of `npm test`: run `npm run test:live` at the repository root.
// Skipped unless DAMENG_HOST and DAMENG_DRIVER_JAR are set and the server
// answers.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const schema = (process.env.DAMENG_SCHEMA || 'STUDIO_LIVE').toUpperCase();

// A sum over a cross join of the catalog that DM8 has to work through
// (about 770 million rows; a plain COUNT(*) is answered at once).
const SLOW_SQL = 'SELECT SUM(LENGTH(A.NAME || B.NAME || C.NAME)) AS N FROM SYSOBJECTS A, SYSOBJECTS B, SYSOBJECTS C';
// How many sessions are running that statement now. The pattern is split so
// that this query's own text does not match it.
const STILL_RUNNING = "SELECT COUNT(*) AS N FROM V$SESSIONS WHERE SQL_TEXT LIKE '%SYSOBJECTS A' || ', SYSOBJECTS B%'";
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// DM8 acts on a cancel at its next check, within a few seconds: waits up to
// 8 s for the statement to be gone, and answers how long it took.
const gone = async (def, conn) => {
  const started = Date.now();
  while (Date.now() - started < 8000) {
    const result = await def.query(conn, STILL_RUNNING);
    if (result.success && result.data[0].N === 0) return Date.now() - started;
    await pause(250);
  }
  return null;
};

suite({
  name: 'Dameng DM8',
  prefix: 'DAMENG',
  dir: path.join(__dirname, '..'),
  needs: ['DRIVER_JAR'],
  conn: (e) => ({
    type: 'dameng',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 5236),
    username: e.text('USER', 'SYSDBA'),
    password: e.text('PASSWORD', ''),
    schema,
    driverJar: e.text('DRIVER_JAR', ''),
    javaPath: e.text('JAVA', ''),
  }),
  // The schema does not exist yet the first time: sign in without one.
  setupConn: (conn) => ({ ...conn, schema: '' }),
  // CREATE SCHEMA fails when it is there already.
  ignoreSetupErrors: true,
  setup: [
    `CREATE SCHEMA ${schema}`,
    `DROP SYNONYM IF EXISTS ${schema}.LIVE_ORDERS_SYN;
     DROP VIEW IF EXISTS ${schema}.LIVE_TOTALS;
     DROP TABLE IF EXISTS ${schema}.LIVE_LINES;
     DROP TABLE IF EXISTS ${schema}.LIVE_ORDERS;
     CREATE TABLE ${schema}.LIVE_ORDERS (ID BIGINT NOT NULL PRIMARY KEY, CUSTOMER VARCHAR(40), AMOUNT DECIMAL(10,2), ORDERED DATE,
       PLACED TIMESTAMP, NOTE TEXT, PAID BIT, PHOTO BLOB);
     INSERT INTO ${schema}.LIVE_ORDERS VALUES (1, 'ada', 12.50, DATE '2026-01-02', TIMESTAMP '2026-01-02 03:04:05', 'first; with a semicolon', 1, HEXTORAW('CAFE'));
     INSERT INTO ${schema}.LIVE_ORDERS VALUES (9007199254740993, 'linus', 7.25, DATE '2026-02-03', TIMESTAMP '2026-02-03 10:00:00.25', NULL, 0, NULL);
     CREATE VIEW ${schema}.LIVE_TOTALS AS SELECT CUSTOMER, SUM(AMOUNT) AS TOTAL FROM ${schema}.LIVE_ORDERS GROUP BY CUSTOMER;
     CREATE TABLE ${schema}.LIVE_LINES (LINE INT IDENTITY(1,1) PRIMARY KEY, ORDER_ID BIGINT REFERENCES ${schema}.LIVE_ORDERS(ID), ITEM VARCHAR(20));
     INSERT INTO ${schema}.LIVE_LINES (ORDER_ID, ITEM) VALUES (1, 'pen');
     INSERT INTO ${schema}.LIVE_LINES (ORDER_ID, ITEM) VALUES (1, 'ink');
     INSERT INTO ${schema}.LIVE_LINES (ORDER_ID, ITEM) VALUES (9007199254740993, 'pad');
     CREATE SYNONYM ${schema}.LIVE_ORDERS_SYN FOR ${schema}.LIVE_ORDERS`,
  ],
  checkSql: 'SELECT ID, CUSTOMER, AMOUNT, ORDERED, PLACED FROM LIVE_ORDERS ORDER BY CUSTOMER',
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['ID', 'CUSTOMER', 'AMOUNT', 'ORDERED', 'PLACED']);
    assert.equal(rows[0].CUSTOMER, 'ada');
    assert.equal(rows[0].AMOUNT, '12.50');
    assert.equal(rows[0].ORDERED, '2026-01-02');
    assert.equal(rows[0].PLACED, '2026-01-02 03:04:05');
    assert.equal(rows[1].PLACED, '2026-02-03 10:00:00.25', 'the fraction without trailing zeros');
    assert.equal(rows[0].ID, 1);
    assert.equal(String(rows[1].ID), '9007199254740993');
  },
  notebookSql: 'SELECT CUSTOMER, TOTAL FROM LIVE_TOTALS ORDER BY TOTAL DESC',
  expectNotebook: (rows) => {
    assert.deepEqual(rows.map((row) => row.CUSTOMER), ['ada', 'linus']);
  },
  table: { schema, name: 'LIVE_ORDERS' },
  pickers: [
    {
      channel: 'dameng:list-schemas',
      expect: (items) => {
        assert.ok(hasItem(items, schema), JSON.stringify(items));
        ['SYS', 'SYSSSO', 'SYSAUDITOR', 'CTISYS'].forEach((name) => assert.ok(!hasItem(items, name), `${name} listed: ${JSON.stringify(items)}`));
      },
    },
  ],
  dbt: false,
  extra: ({ it, def, conn, notebook }) => {
    it('V$VERSION answers the server version', async () => {
      const result = await def.query(conn, 'SELECT BANNER FROM V$VERSION WHERE ROWNUM = 1', {});
      assert.equal(result.success, true, result.error);
      assert.match(String(result.data[0].BANNER), /DM Database Server/);
    });

    it('the Data tree has keys, a foreign key, the identity column, a view and a synonym, and no DM8 schemas', async () => {
      const { tables } = await def.extractSchema(conn);
      const find = (name) => tables.find((t) => t.schema === schema && t.name === name);
      const orders = find('LIVE_ORDERS');
      assert.deepEqual(orders.columns.map((c) => c.typeName), [
        'BIGINT', 'VARCHAR(40)', 'DECIMAL(10,2)', 'DATE', 'TIMESTAMP', 'TEXT', 'BIT', 'BLOB',
      ]);
      assert.equal(orders.columns[0].primaryKey, true);
      assert.equal(orders.columns[0].nullable, false);
      const lines = find('LIVE_LINES');
      const column = (name) => lines.columns.find((c) => c.name === name);
      assert.equal(column('LINE').primaryKey, true);
      assert.equal(column('LINE').autoincrement, true);
      assert.equal(column('ITEM').autoincrement, false);
      assert.deepEqual(column('ORDER_ID').foreignKeys.map((k) => [k.schema, k.tableName, k.columnName]), [[schema, 'LIVE_ORDERS', 'ID']]);
      assert.equal(find('LIVE_TOTALS').type, 'VIEW');
      assert.ok(find('LIVE_ORDERS_SYN'), 'synonym missing');
      assert.ok(!tables.some((t) => ['SYS', 'SYSSSO', 'SYSAUDITOR', 'CTISYS'].includes(t.schema)), 'a DM8 schema is shown');
      const only = await def.extractSchema({ ...conn, onlySchema: true });
      assert.deepEqual([...new Set(only.tables.map((t) => t.schema))], [schema]);
    });

    it('TEXT, BIT, BLOB and COUNT(*) come back as text, true/false, hex and numbers', async () => {
      const result = await def.query(conn, "SELECT NOTE, PAID, PHOTO FROM LIVE_ORDERS WHERE CUSTOMER = 'ada'", {});
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data, [{ NOTE: 'first; with a semicolon', PAID: true, PHOTO: '\\xcafe' }]);
      const count = await def.query(conn, 'SELECT COUNT(*) AS N FROM LIVE_LINES', {});
      assert.equal(count.success, true, count.error);
      assert.deepEqual(count.data, [{ N: 3 }]);
    });

    it('several statements run in order (a ; in a string is kept), a PL/SQL block runs whole, the last result is shown', async () => {
      const result = await def.query(
        conn,
        "UPDATE LIVE_LINES SET ITEM = 'pen;cil' WHERE ITEM = 'pen';\nBEGIN\n  UPDATE LIVE_LINES SET ITEM = UPPER(ITEM) WHERE ITEM = 'ink';\n  COMMIT;\nEND;\n/\nSELECT ITEM FROM LIVE_LINES ORDER BY LINE;",
        {},
      );
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data.map((row) => row.ITEM), ['pen;cil', 'INK', 'pad']);
    });

    it('double quotes keep the case, TOP and LIMIT work, and a notebook cell keeps its ORDER BY under the row cap', async () => {
      const quoted = await def.query(conn, `SELECT "CUSTOMER" FROM "${schema}"."LIVE_ORDERS" WHERE "ID" = 1`, {});
      assert.equal(quoted.success, true, quoted.error);
      assert.deepEqual(quoted.data, [{ CUSTOMER: 'ada' }]);
      const top = await def.query(conn, 'SELECT TOP 1 ITEM FROM LIVE_LINES ORDER BY LINE', {});
      assert.deepEqual(top.data, [{ ITEM: 'pen;cil' }]);
      const limit = await def.query(conn, 'SELECT ITEM FROM LIVE_LINES ORDER BY LINE LIMIT 1, 1', {});
      assert.deepEqual(limit.data, [{ ITEM: 'INK' }]);
      const capped = await def.query(conn, notebook('SELECT ITEM FROM LIVE_LINES ORDER BY ITEM DESC', 2), {});
      assert.equal(capped.success, true, capped.error);
      assert.deepEqual(capped.data.map((row) => row.ITEM), ['pen;cil', 'pad']);
    });

    it('a lower-case quoted name gets the case hint', async () => {
      const result = await def.query(conn, 'SELECT * FROM "live_orders"', {});
      assert.equal(result.success, false);
      assert.match(result.error, /DM error -2106/);
      assert.match(result.error, /keeps its case exactly/);
    });

    it('Stop answers at once, the server ends the statement, and the next query works', async () => {
      let cancel = null;
      const running = def.query(conn, SLOW_SQL, { onCancelable: (fn) => (cancel = fn) });
      await pause(3000);
      assert.equal(typeof cancel, 'function');
      assert.deepEqual((await def.query(conn, STILL_RUNNING)).data, [{ N: 1 }]);
      const stopped = Date.now();
      await cancel();
      assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
      assert.ok(Date.now() - stopped < 1500, `took ${Date.now() - stopped} ms`);
      const after = await gone(def, conn);
      assert.notEqual(after, null, 'the statement still runs on the server after 8 s');
      console.log(`# DM8 ended the statement ${after} ms after Stop`);
      assert.equal((await def.query(conn, 'SELECT 1 AS ONE FROM DUAL')).success, true);
    });

    it('the query timeout ends a long statement', async () => {
      const started = Date.now();
      const result = await def.query({ ...conn, queryTimeout: 2 }, SLOW_SQL, {});
      assert.equal(result.success, false);
      assert.match(result.error, /^Query timeout: the statement ran longer than 2 s/);
      assert.match(result.error, /query timeout \(2 s\) ended it/);
      assert.ok(Date.now() - started < 4000, 'took too long');
      assert.notEqual(await gone(def, conn), null, 'the statement still runs on the server after 8 s');
    });

    it('a wrong login, a missing schema and a missing driver jar say so', async () => {
      // An unknown user, so that the real user is not locked by wrong passwords.
      await assert.rejects(def.test({ ...conn, username: 'STUDIO_NO_SUCH_USER' }), /Invalid username or password[\s\S]*Check the user and password/);
      await assert.rejects(def.test({ ...conn, schema: 'STUDIO_LIVE_MISSING' }), /Invalid schema name[\s\S]*List schemas/);
      await assert.rejects(def.test({ ...conn, driverJar: '/no/such/DmJdbcDriver18.jar' }), /JDBC driver jar was not found/);
    });
  },
  teardown: [`DROP SCHEMA ${schema} CASCADE`],
});
