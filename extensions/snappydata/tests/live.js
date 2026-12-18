// Live tests against a real SnappyData cluster (see scripts/live/compose.yml,
// profile snappydata: the snappydatainc/snappydata image with a locator, a
// data server and a lead). They run the real helper, so a Java 11+ must be on
// PATH or in JAVA_HOME (or SNAPPYDATA_JAVA). Not part of `npm test`: run
// `npm run test:live` at the repository root. Skipped unless SNAPPYDATA_HOST
// is set and the server answers.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const schema = (process.env.SNAPPYDATA_SCHEMA || 'STUDIO_LIVE').toUpperCase();

// A cross join over the catalog (about 100 million rows) that the store runs
// itself, so Statement.cancel and the query timeout reach it. (A query the
// Spark engine runs does not heed either.)
const SLOW_SQL = 'SELECT COUNT(*) AS N FROM SYS.SYSCOLUMNS a, SYS.SYSCOLUMNS b, SYS.SYSCOLUMNS c';

suite({
  name: 'SnappyData',
  prefix: 'SNAPPYDATA',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'snappydata',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 1527),
    username: e.text('USER', 'app'),
    password: e.text('PASSWORD', ''),
    schema,
    loadBalance: e.flag('LOAD_BALANCE', false),
    javaPath: e.text('JAVA', ''),
  }),
  // The schema does not exist yet on a new cluster.
  setupConn: (conn) => ({ ...conn, schema: '' }),
  // SnappyData's DROP VIEW IF EXISTS fails when the view is missing ("Cannot
  // drop a table with DROP VIEW"); a failed CREATE shows in the checks below.
  ignoreSetupErrors: true,
  setup: [
    `CREATE SCHEMA IF NOT EXISTS ${schema}`,
    `DROP VIEW IF EXISTS ${schema}.LIVE_TOTALS`,
    `DROP TABLE IF EXISTS ${schema}.LIVE_LINES`,
    `DROP TABLE IF EXISTS ${schema}.LIVE_ORDERS`,
    `DROP TABLE IF EXISTS ${schema}.LIVE_EVENTS`,
    `CREATE TABLE ${schema}.LIVE_ORDERS (ID BIGINT NOT NULL PRIMARY KEY, CUSTOMER VARCHAR(40), AMOUNT DECIMAL(10,2), ORDERED DATE, NOTE CLOB, PAID BOOLEAN) USING ROW`,
    `INSERT INTO ${schema}.LIVE_ORDERS VALUES
       (1, 'ada', 12.50, '2026-01-02', 'first; with a semicolon', TRUE),
       (9007199254740993, 'linus', 7.25, '2026-02-03', NULL, FALSE)`,
    `CREATE VIEW ${schema}.LIVE_TOTALS AS SELECT CUSTOMER, SUM(AMOUNT) AS TOTAL FROM ${schema}.LIVE_ORDERS GROUP BY CUSTOMER`,
    `CREATE TABLE ${schema}.LIVE_LINES (LINE INT NOT NULL PRIMARY KEY, ORDER_ID BIGINT REFERENCES ${schema}.LIVE_ORDERS(ID), ITEM VARCHAR(20), CODE BLOB) USING ROW`,
    `INSERT INTO ${schema}.LIVE_LINES VALUES (1, 1, 'pen', X'CAFE'), (2, 1, 'ink', NULL), (3, 9007199254740993, 'pad', NULL)`,
    `CREATE TABLE ${schema}.LIVE_EVENTS (ID INT, KIND STRING, AMOUNT DOUBLE) USING COLUMN OPTIONS (BUCKETS '2')`,
    `INSERT INTO ${schema}.LIVE_EVENTS VALUES (1, 'view', 1.5), (2, 'buy', 20.0), (3, 'view', 2.5)`,
  ],
  // Unqualified: the connection's schema is set with SET SCHEMA.
  checkSql: 'SELECT ID, CUSTOMER, AMOUNT, ORDERED FROM LIVE_ORDERS ORDER BY CUSTOMER',
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['ID', 'CUSTOMER', 'AMOUNT', 'ORDERED']);
    assert.equal(rows[0].CUSTOMER, 'ada');
    assert.equal(rows[0].AMOUNT, '12.50');
    assert.equal(rows[0].ORDERED, '2026-01-02');
    assert.equal(rows[0].ID, 1);
    assert.equal(String(rows[1].ID), '9007199254740993');
  },
  notebookSql: 'SELECT CUSTOMER, TOTAL FROM LIVE_TOTALS ORDER BY TOTAL DESC;',
  expectNotebook: (rows) => {
    assert.deepEqual(rows.map((row) => row.CUSTOMER), ['ada', 'linus']);
    assert.equal(rows[0].TOTAL, '12.50');
  },
  table: { schema, name: 'LIVE_ORDERS' },
  pickers: [
    {
      channel: 'snappydata:list-schemas',
      expect: (items) => {
        assert.ok(hasItem(items, schema), JSON.stringify(items));
        assert.ok(hasItem(items, 'APP'), JSON.stringify(items));
        ['SYS', 'SYSIBM', 'SNAPPY_HIVE_METASTORE'].forEach((name) => assert.ok(!hasItem(items, name), `${name} listed: ${JSON.stringify(items)}`));
      },
    },
  ],
  dbt: false,
  extra: ({ it, def, conn }) => {
    it('the cluster members answer (locator, data server, lead)', async () => {
      const result = await def.query(conn, 'SELECT KIND, STATUS FROM SYS.MEMBERS', {});
      assert.equal(result.success, true, result.error);
      const kinds = result.data.map((row) => row.KIND).join(',');
      assert.match(kinds, /datastore/);
      assert.match(kinds, /lead/);
    });

    it('the Data tree has row and column tables, keys, a foreign key and a view, and no system schema', async () => {
      const { tables } = await def.extractSchema(conn);
      const find = (s, name) => tables.find((t) => t.schema === s && t.name === name);
      const orders = find(schema, 'LIVE_ORDERS');
      assert.deepEqual(orders.columns.map((c) => c.typeName), ['BIGINT', 'VARCHAR(40)', 'DECIMAL(10,2)', 'DATE', 'CLOB', 'BOOLEAN']);
      assert.equal(orders.columns[0].primaryKey, true);
      assert.equal(orders.columns[0].nullable, false);
      const lines = find(schema, 'LIVE_LINES');
      const column = (name) => lines.columns.find((c) => c.name === name);
      assert.equal(column('LINE').primaryKey, true);
      assert.deepEqual(column('ORDER_ID').foreignKeys.map((k) => [k.schema, k.tableName, k.columnName]), [[schema, 'LIVE_ORDERS', 'ID']]);
      const events = find(schema, 'LIVE_EVENTS');
      assert.equal(events.type, 'TABLE');
      assert.deepEqual(events.columns.map((c) => c.name), ['ID', 'KIND', 'AMOUNT']);
      assert.ok(events.columns.every((c) => !c.primaryKey), 'a column table shows a key');
      assert.equal(find(schema, 'LIVE_TOTALS').type, 'VIEW');
      assert.ok(!tables.some((t) => /^SYS|^SNAPPY_HIVE_METASTORE$/.test(t.schema)), 'a system schema is shown');
    });

    it('a column table answers Spark SQL: WITH, a window function and LIMIT', async () => {
      const result = await def.query(
        conn,
        `WITH e AS (SELECT KIND, AMOUNT, ROW_NUMBER() OVER (PARTITION BY KIND ORDER BY AMOUNT DESC) AS RN FROM LIVE_EVENTS)
         SELECT KIND, AMOUNT FROM e WHERE RN = 1 ORDER BY KIND LIMIT 5`,
        {},
      );
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data, [{ KIND: 'buy', AMOUNT: 20 }, { KIND: 'view', AMOUNT: 2.5 }]);
    });

    it('CLOB, BOOLEAN and BLOB come back as text, true/false and hex', async () => {
      const result = await def.query(conn, "SELECT o.NOTE, o.PAID, l.CODE FROM LIVE_ORDERS o JOIN LIVE_LINES l ON l.ORDER_ID = o.ID WHERE l.ITEM = 'pen'", {});
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data, [{ NOTE: 'first; with a semicolon', PAID: true, CODE: '\\xcafe' }]);
    });

    it('several statements run in order (a ; inside a string is kept) and the last result is shown', async () => {
      const result = await def.query(
        conn,
        "UPDATE LIVE_LINES SET ITEM = 'pen;cil' WHERE ITEM = 'pen'; SELECT ITEM FROM LIVE_LINES ORDER BY LINE;",
        {},
      );
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data.map((row) => row.ITEM), ['pen;cil', 'ink', 'pad']);
    });

    it('an unknown table and a missing schema say so', async () => {
      const result = await def.query(conn, 'SELECT * FROM STUDIO_LIVE_NO_SUCH_TABLE', {});
      assert.equal(result.success, false);
      assert.match(result.error, /not found/i);
      await assert.rejects(def.test({ ...conn, schema: 'STUDIO_LIVE_NO_SUCH_SCHEMA' }), /42Y07[\s\S]*Check the schema/);
    });

    it('Stop answers at once, the store cancels the statement, and the next query works', async () => {
      let cancel = null;
      const started = Date.now();
      const running = def.query(conn, SLOW_SQL, { onCancelable: (fn) => (cancel = fn) });
      await new Promise((resolve) => setTimeout(resolve, 3000));
      assert.equal(typeof cancel, 'function');
      await cancel();
      assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
      assert.ok(Date.now() - started < 8000, 'took too long');
      // The cluster no longer runs it.
      await new Promise((resolve) => setTimeout(resolve, 2000));
      const sessions = await def.query(conn, "SELECT COUNT(*) AS N FROM SYS.SESSIONS WHERE CURRENT_STATEMENT LIKE 'SELECT COUNT(*) AS N FROM SYS.SYSCOLUMNS a%'", {});
      assert.equal(sessions.success, true, sessions.error);
      assert.equal(Number(sessions.data[0].N), 0, 'the statement still runs');
    });

    it('the query timeout makes the store end a long statement', async () => {
      const started = Date.now();
      const result = await def.query({ ...conn, queryTimeout: 2 }, SLOW_SQL, {});
      assert.equal(result.success, false);
      assert.match(result.error, /XCL52/);
      assert.match(result.error, /query timeout \(2 s\) ended it/);
      assert.ok(Date.now() - started < 15000, 'took too long');
    });

    it('a refused port says so', async () => {
      await assert.rejects(def.test({ ...conn, host: '127.0.0.1', port: 1 }), /Connection refused[\s\S]*Is SnappyData running/);
    });
  },
  teardown: [
    `DROP VIEW IF EXISTS ${schema}.LIVE_TOTALS`,
    `DROP TABLE IF EXISTS ${schema}.LIVE_LINES`,
    `DROP TABLE IF EXISTS ${schema}.LIVE_ORDERS`,
    `DROP TABLE IF EXISTS ${schema}.LIVE_EVENTS`,
    `DROP SCHEMA ${schema} RESTRICT`,
  ],
});
