// Live tests against a real NuoDB database (admin process, storage manager
// and transaction engine; see scripts/live/compose.yml, profile nuodb, and
// the README's "Not tested yet": current NuoDB images need a licence
// installed in the domain before a database can start). They run the real
// helper, so a Java 11+ must be on PATH or in JAVA_HOME (or NUODB_JAVA).
// Not part of `npm test`: run `npm run test:live` at the repository root.
// Skipped unless NUODB_HOST is set and the admin port answers.
//
// These checks have not run against a running database yet: no licensed
// NuoDB was at hand when the extension was built. Expect to adjust details
// (type names, message wording) on the first run.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const schema = (process.env.NUODB_SCHEMA || 'STUDIO_LIVE').toUpperCase();

// A count over a cross join of the catalog: long enough for Stop and the
// query timeout.
const SLOW_SQL =
  'SELECT COUNT(*) AS N FROM SYSTEM.FIELDS a, SYSTEM.FIELDS b, SYSTEM.FIELDS c';

suite({
  name: 'NuoDB',
  prefix: 'NUODB',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'nuodb',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 48004),
    username: e.text('USER', 'dba'),
    password: e.text('PASSWORD', ''),
    database: e.text('DATABASE', 'demo'),
    schema,
    direct: e.text('DIRECT', '') === 'true',
    properties: e.text('PROPERTIES', ''),
    javaPath: e.text('JAVA', ''),
  }),
  // A drop of something missing may fail on older releases.
  ignoreSetupErrors: true,
  setup: [
    `DROP VIEW IF EXISTS ${schema}.LIVE_TOTALS`,
    `DROP TABLE IF EXISTS ${schema}.LIVE_LINES`,
    `DROP TABLE IF EXISTS ${schema}.LIVE_ORDERS`,
    `CREATE TABLE ${schema}.LIVE_ORDERS (ID BIGINT NOT NULL PRIMARY KEY, CUSTOMER VARCHAR(40), AMOUNT DECIMAL(10,2), ORDERED DATE, NOTE CLOB, PAID BOOLEAN)`,
    `INSERT INTO ${schema}.LIVE_ORDERS VALUES
       (1, 'ada', 12.50, DATE('2026-01-02'), 'first; with a semicolon', TRUE),
       (9007199254740993, 'linus', 7.25, DATE('2026-02-03'), NULL, FALSE)`,
    `CREATE VIEW ${schema}.LIVE_TOTALS AS SELECT CUSTOMER, SUM(AMOUNT) AS TOTAL FROM ${schema}.LIVE_ORDERS GROUP BY CUSTOMER`,
    `CREATE TABLE ${schema}.LIVE_LINES (LINE BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, ORDER_ID BIGINT REFERENCES ${schema}.LIVE_ORDERS(ID), ITEM VARCHAR(20))`,
    `INSERT INTO ${schema}.LIVE_LINES (ORDER_ID, ITEM) VALUES (1, 'pen'), (1, 'ink'), (9007199254740993, 'pad')`,
  ],
  // Unqualified: the connection's schema is the driver's schema property.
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
      channel: 'nuodb:list-schemas',
      expect: (items) => {
        assert.ok(hasItem(items, schema), JSON.stringify(items));
        assert.ok(!hasItem(items, 'SYSTEM'), `SYSTEM listed: ${JSON.stringify(items)}`);
      },
    },
  ],
  dbt: false,
  extra: ({ it, def, conn }) => {
    it('DUAL answers, and LIMIT/OFFSET work as typed', async () => {
      const one = await def.query(conn, 'SELECT 1 AS ONE FROM DUAL', {});
      assert.equal(one.success, true, one.error);
      assert.deepEqual(one.data, [{ ONE: 1 }]);
      const paged = await def.query(conn, 'SELECT ITEM FROM LIVE_LINES ORDER BY LINE LIMIT 1 OFFSET 1', {});
      assert.equal(paged.success, true, paged.error);
      assert.deepEqual(paged.data.map((row) => row.ITEM), ['ink']);
    });

    it('the Data tree has keys, a foreign key, the identity column and a view', async () => {
      const { tables } = await def.extractSchema(conn);
      const find = (s, name) => tables.find((t) => t.schema === s && t.name === name);
      const orders = find(schema, 'LIVE_ORDERS');
      assert.equal(orders.columns.length, 6);
      assert.equal(orders.columns[0].name, 'ID');
      assert.equal(orders.columns[0].primaryKey, true);
      assert.equal(orders.columns[0].nullable, false);
      const lines = find(schema, 'LIVE_LINES');
      const column = (name) => lines.columns.find((c) => c.name === name);
      assert.equal(column('LINE').primaryKey, true);
      assert.deepEqual(column('ORDER_ID').foreignKeys.map((k) => [k.schema, k.tableName, k.columnName]), [[schema, 'LIVE_ORDERS', 'ID']]);
      assert.equal(find(schema, 'LIVE_TOTALS').type, 'VIEW');
      assert.ok(!tables.some((t) => t.schema === 'SYSTEM'), 'the SYSTEM schema is shown');
    });

    it('CLOB and BOOLEAN come back as text and true/false', async () => {
      const result = await def.query(conn, 'SELECT NOTE, PAID FROM LIVE_ORDERS WHERE ID = 1', {});
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data, [{ NOTE: 'first; with a semicolon', PAID: true }]);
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

    it('a capped notebook cell keeps the query as typed', async () => {
      const result = await def.query(conn, 'SELECT * FROM (\nSELECT ITEM FROM LIVE_LINES ORDER BY LINE DESC\n) AS rs_result LIMIT 2', {});
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data.map((row) => row.ITEM), ['pad', 'ink']);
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
      assert.equal((await def.query(conn, 'SELECT 1 FROM DUAL')).success, true);
    });

    it('the query timeout ends a long statement', async () => {
      const started = Date.now();
      const result = await def.query({ ...conn, queryTimeout: 2 }, SLOW_SQL, {});
      assert.equal(result.success, false);
      assert.ok(Date.now() - started < 15000, 'took too long');
    });

    it('a wrong password and a missing database say so', async () => {
      await assert.rejects(def.test({ ...conn, password: `${conn.password}-wrong` }));
      await assert.rejects(def.test({ ...conn, database: 'studio_live_missing' }), /No suitable transaction engine/);
    });
  },
  teardown: [`DROP VIEW IF EXISTS ${schema}.LIVE_TOTALS`, `DROP TABLE IF EXISTS ${schema}.LIVE_LINES`, `DROP TABLE IF EXISTS ${schema}.LIVE_ORDERS`],
});
