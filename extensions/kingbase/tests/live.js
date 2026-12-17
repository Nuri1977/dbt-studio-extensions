// Live tests against a real KingbaseES server (see scripts/live/compose.yml,
// profile kingbase). Not part of `npm test`: run `npm run test:live` at the
// repository root. Skipped unless KINGBASE_HOST is set and the server
// answers.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const schema = (process.env.KINGBASE_SCHEMA || 'STUDIO_LIVE').toUpperCase();

// How many sessions run a sys_sleep(30) now. The pattern is split so that
// this query's own text does not match it.
const STILL_RUNNING =
  "SELECT COUNT(*) AS N FROM sys_stat_activity WHERE state = 'active' AND query LIKE '%sys_sleep' || '(30)%'";
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

suite({
  name: 'KingbaseES',
  prefix: 'KINGBASE',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'kingbase',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 54321),
    username: e.text('USER', 'SYSTEM'),
    password: e.text('PASSWORD', ''),
    database: e.text('DATABASE', 'TEST'),
    schema,
    sslmode: e.text('SSLMODE', 'disable'),
  }),
  // The schema does not exist yet on a new server.
  setupConn: (conn) => ({ ...conn, schema: '' }),
  setup: [
    `CREATE SCHEMA IF NOT EXISTS ${schema}`,
    `DROP VIEW IF EXISTS ${schema}.LIVE_TOTALS`,
    `DROP TABLE IF EXISTS ${schema}.LIVE_LINES`,
    `DROP TABLE IF EXISTS ${schema}.LIVE_ORDERS`,
    `CREATE TABLE ${schema}.LIVE_ORDERS (ID BIGINT PRIMARY KEY, CUSTOMER VARCHAR(40), AMOUNT NUMERIC(10,2), ORDERED DATE,
       PLACED TIMESTAMP, NOTE CLOB, PHOTO BLOB, EXTRA JSON)`,
    `INSERT INTO ${schema}.LIVE_ORDERS VALUES
       (1, 'ada', 12.50, '2026-01-02', '2026-01-02 03:04:05', 'first; with a semicolon', 'CAFE', '{"coupon": "A1"}'),
       (9007199254740993, 'linus', 7.25, '2026-02-03', '2026-02-03 10:00:00.25', NULL, NULL, NULL)`,
    `CREATE VIEW ${schema}.LIVE_TOTALS AS SELECT CUSTOMER, SUM(AMOUNT) AS TOTAL FROM ${schema}.LIVE_ORDERS GROUP BY CUSTOMER`,
    `CREATE TABLE ${schema}.LIVE_LINES (LINE SERIAL PRIMARY KEY, ORDER_ID BIGINT REFERENCES ${schema}.LIVE_ORDERS(ID), ITEM VARCHAR(20))`,
    `INSERT INTO ${schema}.LIVE_LINES (ORDER_ID, ITEM) VALUES (1, 'pen'), (1, 'ink'), (9007199254740993, 'pad')`,
  ],
  // Unqualified: the schema is first on the connection's search path.
  checkSql: 'SELECT ID, CUSTOMER, AMOUNT, ORDERED, PLACED FROM LIVE_ORDERS ORDER BY CUSTOMER',
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['ID', 'CUSTOMER', 'AMOUNT', 'ORDERED', 'PLACED']);
    assert.equal(rows[0].CUSTOMER, 'ada');
    assert.equal(rows[0].AMOUNT, '12.50');
    assert.equal(rows[0].ORDERED, '2026-01-02');
    assert.equal(rows[0].PLACED, '2026-01-02 03:04:05');
    // The server's own text: KingbaseES writes six fraction digits.
    assert.equal(rows[1].PLACED, '2026-02-03 10:00:00.250000');
    assert.equal(String(rows[1].ID), '9007199254740993');
  },
  notebookSql: 'SELECT CUSTOMER, TOTAL FROM LIVE_TOTALS ORDER BY TOTAL DESC',
  expectNotebook: (rows) => {
    assert.deepEqual(rows.map((row) => row.CUSTOMER), ['ada', 'linus']);
  },
  table: { schema, name: 'LIVE_ORDERS' },
  pickers: [
    {
      channel: 'kingbase:list-schemas',
      expect: (items) => {
        assert.ok(hasItem(items, schema), JSON.stringify(items));
        ['SYS_CATALOG', 'information_schema', 'SYS_TOAST', 'SYS_HM', 'SYSLOGICAL', 'SYSAUDIT'].forEach((name) =>
          assert.ok(!hasItem(items, name), `${name} listed: ${JSON.stringify(items)}`),
        );
        assert.ok(!items.some((item) => /^SYS_(TOAST_)?TEMP_/i.test(item)), JSON.stringify(items));
      },
    },
  ],
  extra: ({ it, def, conn }) => {
    it('the Data tree has KingbaseES type names, keys, the serial column and the view, without system objects', async () => {
      const { tables } = await def.extractSchema(conn);
      const find = (s, name) => tables.find((t) => t.schema === s && t.name === name);
      const orders = find(schema, 'LIVE_ORDERS');
      assert.deepEqual(orders.columns.map((c) => c.typeName), [
        'BIGINT',
        'CHARACTER VARYING(40 byte)',
        'NUMERIC(10,2)',
        'DATE',
        'TIMESTAMP WITHOUT TIME ZONE',
        'CLOB',
        'BLOB',
        'JSON',
      ]);
      assert.equal(orders.columns[0].primaryKey, true);
      const lines = find(schema, 'LIVE_LINES');
      const column = (name) => lines.columns.find((c) => c.name === name);
      assert.equal(column('LINE').primaryKey, true);
      assert.equal(column('LINE').autoincrement, true);
      assert.deepEqual(column('ORDER_ID').foreignKeys.map((k) => [k.schema, k.tableName, k.columnName]), [[schema, 'LIVE_ORDERS', 'ID']]);
      assert.equal(find(schema, 'LIVE_TOTALS').type, 'VIEW');
      // System schemas and the sys_pathman extension's tables in PUBLIC.
      assert.ok(!tables.some((t) => /^(SYS_CATALOG|information_schema|SYS_HM|SYSLOGICAL|SYSAUDIT)$/i.test(t.schema)), 'a system schema is shown');
      assert.ok(!tables.some((t) => /^pathman_/i.test(t.name)), 'an extension table is shown');
    });

    it('"Show only this schema" keeps the Data tree to the schema', async () => {
      const { tables } = await def.extractSchema({ ...conn, onlySchema: true });
      assert.ok(tables.length >= 3);
      assert.ok(tables.every((t) => t.schema === schema), JSON.stringify(tables.map((t) => t.schema)));
    });

    it('CLOB, BLOB and JSON come back as text', async () => {
      const result = await def.query(conn, 'SELECT NOTE, PHOTO, EXTRA FROM LIVE_ORDERS WHERE ID = 1');
      assert.equal(result.success, true, result.error);
      assert.equal(result.data[0].NOTE, 'first; with a semicolon');
      assert.match(String(result.data[0].PHOTO), /^\\x/i);
      assert.equal(JSON.parse(result.data[0].EXTRA).coupon, 'A1');
    });

    it('Oracle-style SQL works: DUAL, NVL, DECODE, ROWNUM', async () => {
      const result = await def.query(
        conn,
        "SELECT NVL(NULL, 'x') AS A, DECODE(1, 1, 'one', 'other') AS B FROM DUAL",
      );
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data, [{ A: 'x', B: 'one' }]);
      const rownum = await def.query(conn, 'SELECT ITEM FROM LIVE_LINES WHERE ROWNUM <= 2 ORDER BY LINE');
      assert.equal(rownum.success, true, rownum.error);
      assert.equal(rownum.data.length, 2);
    });

    it('server errors are in English, and a wrong login says so in English too', async () => {
      const missing = await def.query(conn, 'SELECT * FROM NO_SUCH_TABLE');
      assert.equal(missing.success, false);
      assert.match(missing.error, /relation "NO_SUCH_TABLE" does not exist/i);
      const sleep = await def.query(conn, 'SELECT pg_sleep(1)');
      assert.match(sleep.error, /KingbaseES names it sys_sleep\(seconds\)/);
      await assert.rejects(def.test({ ...conn, password: `${conn.password}-wrong` }), /Wrong user name or password|password authentication failed/);
      await assert.rejects(def.test({ ...conn, database: 'NO_SUCH_DB' }), /database does not exist|does not exist/);
      await assert.rejects(def.test({ ...conn, schema: 'NO_SUCH_SCHEMA' }), /The schema NO_SUCH_SCHEMA was not found/);
    });

    it('Stop ends a running statement on the server', async () => {
      let cancel = null;
      const started = Date.now();
      const running = def.query(conn, 'SELECT sys_sleep(30)', { onCancelable: (fn) => (cancel = fn) });
      await pause(1500);
      assert.equal(typeof cancel, 'function');
      const seen = await def.query({ ...conn, name: 'watcher', englishMessages: false }, STILL_RUNNING);
      assert.equal(seen.success, true, seen.error);
      assert.equal(Number(seen.data[0].N), 1, 'the statement is running before Stop');
      await cancel();
      assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
      assert.ok(Date.now() - started < 10000, 'took too long');
      const after = await def.query({ ...conn, englishMessages: false }, STILL_RUNNING);
      assert.equal(Number(after.data[0].N), 0, 'the statement still runs after Stop');
      assert.equal((await def.query(conn, 'SELECT 1 AS ONE')).success, true);
    });
  },
  teardown: [
    `DROP VIEW IF EXISTS ${schema}.LIVE_TOTALS`,
    `DROP TABLE IF EXISTS ${schema}.LIVE_LINES`,
    `DROP TABLE IF EXISTS ${schema}.LIVE_ORDERS`,
    `DROP SCHEMA IF EXISTS ${schema}`,
  ],
});
