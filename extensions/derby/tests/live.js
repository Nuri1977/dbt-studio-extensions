// Live tests against a real Apache Derby network server (see
// scripts/live/compose.yml, profile derby: a small image built from the
// official Derby jars). They run the real helper, so a Java 11+ must be on
// PATH or in JAVA_HOME (or DERBY_JAVA). Not part of `npm test`: run
// `npm run test:live` at the repository root. Skipped unless DERBY_HOST is
// set and the server answers.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const schema = (process.env.DERBY_SCHEMA || 'STUDIO_LIVE').toUpperCase();

// Derby has no sleep function: Stop and the query timeout are checked with
// a count over a cross join (about 90 million rows, 10 to 20 seconds).
const SLOW_SQL =
  'SELECT COUNT(*) AS N FROM SYS.SYSCOLUMNS a, SYS.SYSCOLUMNS b, SYS.SYSCOLUMNS c, (VALUES 1,2,3,4,5,6,7,8,9,10,11,12,13,14,15) AS d(x)';

suite({
  name: 'Derby',
  prefix: 'DERBY',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'derby',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 1527),
    username: e.text('USER', 'app'),
    password: e.text('PASSWORD', ''),
    database: e.text('DATABASE', 'demo'),
    schema,
    javaPath: e.text('JAVA', ''),
  }),
  // The schema does not exist yet on a new database.
  setupConn: (conn) => ({ ...conn, schema: '' }),
  // Derby has no DROP ... IF EXISTS: a drop of something missing fails.
  ignoreSetupErrors: true,
  setup: [
    `CREATE SCHEMA ${schema}`,
    `DROP VIEW ${schema}.LIVE_TOTALS`,
    `DROP TABLE ${schema}.LIVE_LINES`,
    `DROP TABLE ${schema}.LIVE_ORDERS`,
    `CREATE TABLE ${schema}.LIVE_ORDERS (ID BIGINT NOT NULL PRIMARY KEY, CUSTOMER VARCHAR(40), AMOUNT DECIMAL(10,2), ORDERED DATE, NOTE CLOB, PAID BOOLEAN)`,
    `INSERT INTO ${schema}.LIVE_ORDERS VALUES
       (1, 'ada', 12.50, DATE('2026-01-02'), 'first; with a semicolon', TRUE),
       (9007199254740993, 'linus', 7.25, DATE('2026-02-03'), NULL, FALSE)`,
    `CREATE VIEW ${schema}.LIVE_TOTALS AS SELECT CUSTOMER, SUM(AMOUNT) AS TOTAL FROM ${schema}.LIVE_ORDERS GROUP BY CUSTOMER`,
    `CREATE TABLE ${schema}.LIVE_LINES (LINE BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, ORDER_ID BIGINT REFERENCES ${schema}.LIVE_ORDERS(ID), ITEM VARCHAR(20), CODE VARCHAR(4) FOR BIT DATA)`,
    `INSERT INTO ${schema}.LIVE_LINES (ORDER_ID, ITEM, CODE) VALUES (1, 'pen', X'CAFE'), (1, 'ink', NULL), (9007199254740993, 'pad', NULL)`,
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
  notebookSql: 'SELECT CUSTOMER, TOTAL FROM LIVE_TOTALS ORDER BY TOTAL DESC',
  expectNotebook: (rows) => {
    assert.deepEqual(rows.map((row) => row.CUSTOMER), ['ada', 'linus']);
  },
  table: { schema, name: 'LIVE_ORDERS' },
  pickers: [
    {
      channel: 'derby:list-schemas',
      expect: (items) => {
        assert.ok(hasItem(items, schema), JSON.stringify(items));
        assert.ok(hasItem(items, 'APP'), JSON.stringify(items));
        ['SYS', 'SYSIBM', 'SYSCS_UTIL'].forEach((name) => assert.ok(!hasItem(items, name), `${name} listed: ${JSON.stringify(items)}`));
      },
    },
  ],
  dbt: false,
  extra: ({ it, def, conn }) => {
    it('a system function answers (the data dictionary version)', async () => {
      const result = await def.query(conn, "VALUES (SYSCS_UTIL.SYSCS_GET_DATABASE_PROPERTY('DataDictionaryVersion'))", {});
      assert.equal(result.success, true, result.error);
      assert.match(String(Object.values(result.data[0])[0]), /^10\.\d+$/);
    });

    it('the Data tree has keys, a foreign key, the identity column, bit data and a view', async () => {
      const { tables } = await def.extractSchema(conn);
      const find = (s, name) => tables.find((t) => t.schema === s && t.name === name);
      const orders = find(schema, 'LIVE_ORDERS');
      assert.deepEqual(orders.columns.map((c) => c.typeName), ['BIGINT', 'VARCHAR(40)', 'DECIMAL(10,2)', 'DATE', 'CLOB', 'BOOLEAN']);
      assert.equal(orders.columns[0].primaryKey, true);
      assert.equal(orders.columns[0].nullable, false);
      const lines = find(schema, 'LIVE_LINES');
      const column = (name) => lines.columns.find((c) => c.name === name);
      assert.equal(column('LINE').primaryKey, true);
      assert.equal(column('LINE').autoincrement, true);
      assert.match(column('CODE').typeName, /^VARCHAR \(4\) FOR BIT DATA$/);
      assert.deepEqual(column('ORDER_ID').foreignKeys.map((k) => [k.schema, k.tableName, k.columnName]), [[schema, 'LIVE_ORDERS', 'ID']]);
      assert.equal(find(schema, 'LIVE_TOTALS').type, 'VIEW');
      assert.ok(!tables.some((t) => /^SYS/.test(t.schema)), 'a system schema is shown');
    });

    it('CLOB, BOOLEAN and bit data come back as text, true/false and hex', async () => {
      const result = await def.query(conn, 'SELECT o.NOTE, o.PAID, l.CODE FROM LIVE_ORDERS o JOIN LIVE_LINES l ON l.ORDER_ID = o.ID WHERE l.ITEM = \'pen\'', {});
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

    it('LIMIT gets the FETCH FIRST hint', async () => {
      const result = await def.query(conn, 'SELECT * FROM LIVE_ORDERS LIMIT 1', {});
      assert.equal(result.success, false);
      assert.match(result.error, /42X01/);
      assert.match(result.error, /Derby has no LIMIT/);
    });

    it('Stop answers at once and the next query works', async () => {
      let cancel = null;
      const started = Date.now();
      const running = def.query(conn, SLOW_SQL, { onCancelable: (fn) => (cancel = fn) });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      assert.equal(typeof cancel, 'function');
      await cancel();
      assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
      assert.ok(Date.now() - started < 5000, 'took too long');
      assert.equal((await def.query(conn, 'VALUES 1')).success, true);
    });

    it('the query timeout makes the server end a long statement', async () => {
      const started = Date.now();
      const result = await def.query({ ...conn, queryTimeout: 2 }, SLOW_SQL, {});
      assert.equal(result.success, false);
      assert.match(result.error, /XCL52/);
      assert.match(result.error, /query timeout \(2 s\) ended it/);
      assert.ok(Date.now() - started < 10000, 'took too long');
    });

    it('a wrong password and a missing database say so', async () => {
      await assert.rejects(def.test({ ...conn, password: `${conn.password}-wrong` }), /password invalid|authentication/i);
      await assert.rejects(def.test({ ...conn, database: 'studio_live_missing' }), /not found[\s\S]*Create the database if it does not exist/);
    });
  },
  teardown: [`DROP VIEW ${schema}.LIVE_TOTALS`, `DROP TABLE ${schema}.LIVE_LINES`, `DROP TABLE ${schema}.LIVE_ORDERS`, `DROP SCHEMA ${schema} RESTRICT`],
});
