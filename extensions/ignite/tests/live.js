// Live tests against a real Apache Ignite 2.x node (the apacheignite/ignite
// Docker image, or a cluster you point them at) through its thin client
// port. Not part of `npm test`: run `npm run test:live` at the repository
// root. Skipped unless IGNITE_HOST is set and the port answers.
//
// The check table is made and dropped with Ignite SQL through the
// extension's own query.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const table = 'STUDIO_LIVE_ORDERS';

suite({
  name: 'Apache Ignite',
  prefix: 'IGNITE',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'ignite',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 10800),
    ssl: e.flag('SSL'),
    trustServerCertificate: e.flag('TRUST_CERT'),
    authType: e.has('PASSWORD') ? 'basic' : 'none',
    username: e.text('USER', 'ignite'),
    password: e.text('PASSWORD', ''),
    schema: e.text('SCHEMA', 'PUBLIC'),
  }),
  setup: [
    `DROP TABLE IF EXISTS ${table}`,
    `CREATE TABLE ${table} (
  ORDER_ID BIGINT PRIMARY KEY,
  CUSTOMER VARCHAR(20),
  AMOUNT DECIMAL(10, 2),
  ORDERED DATE,
  PAID_AT TIMESTAMP,
  REF UUID
) WITH "template=replicated"`,
    `INSERT INTO ${table} (ORDER_ID, CUSTOMER, AMOUNT, ORDERED, PAID_AT, REF) VALUES
  (1, 'ada', 12.50, DATE '2026-01-02', TIMESTAMP '2026-01-02 10:11:12.345', '8f1a2b3c-1111-2222-3333-444455556666'),
  (9007199254740993, 'linus', 7.25, DATE '2026-02-03', NULL, NULL)`,
  ],
  checkSql: `SELECT ORDER_ID, CUSTOMER, AMOUNT, ORDERED, PAID_AT, REF FROM ${table} ORDER BY CUSTOMER`,
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['ORDER_ID', 'CUSTOMER', 'AMOUNT', 'ORDERED', 'PAID_AT', 'REF']);
    assert.deepEqual(result.fields.map((f) => f.type), ['BIGINT', 'VARCHAR', 'DECIMAL', 'DATE', 'TIMESTAMP', 'UUID']);
    assert.deepEqual(rows[0], {
      ORDER_ID: 1,
      CUSTOMER: 'ada',
      AMOUNT: '12.50',
      ORDERED: '2026-01-02',
      PAID_AT: '2026-01-02 10:11:12.345',
      REF: '8f1a2b3c-1111-2222-3333-444455556666',
    });
    // Past 2^53: kept as text, every digit.
    assert.equal(rows[1].ORDER_ID, '9007199254740993');
    assert.equal(rows[1].PAID_AT, null);
  },
  // The inner ORDER BY must hold once the wrapper is taken off.
  notebookSql: `SELECT CUSTOMER, SUM(AMOUNT) AS TOTAL FROM ${table} GROUP BY CUSTOMER ORDER BY TOTAL DESC`,
  expectNotebook: (rows) => {
    assert.deepEqual(rows, [
      { CUSTOMER: 'ada', TOTAL: '12.50' },
      { CUSTOMER: 'linus', TOTAL: '7.25' },
    ]);
  },
  badSql: `SELECT NO_SUCH_COLUMN FROM ${table}`,
  table: { name: table, schema: 'PUBLIC' },
  pickers: [
    {
      channel: 'ignite:list-schemas',
      expect: (items) => assert.ok(hasItem(items, 'PUBLIC'), JSON.stringify(items)),
    },
    {
      channel: 'ignite:list-caches',
      expect: (items) => assert.ok(items.some((item) => item.table === `PUBLIC.${table}`), JSON.stringify(items)),
    },
  ],
  dbt: false,
  extra: ({ it, run, def, conn, notebook }) => {
    it('a bad statement has a short error without the statement repeated', async () => {
      const bad = await run(`SELECT NO_SUCH_COLUMN FROM ${table}`);
      assert.match(bad.error, /Column "NO_SUCH_COLUMN" not found/);
      assert.ok(!/SQL statement:/.test(bad.error), bad.error);
      const parse = await run('SELEC 1');
      assert.match(parse.error, /Syntax error in SQL statement "SELEC\[\*\] 1/);
      const missing = await run('SELECT * FROM STUDIO_LIVE_NO_SUCH_TABLE');
      assert.match(missing.error, /Table "STUDIO_LIVE_NO_SUCH_TABLE" not found/);
    });

    it('a notebook cell is cut to its cap, and DML answers the count', async () => {
      const capped = await run(notebook(`SELECT ORDER_ID FROM ${table} ORDER BY ORDER_ID`, 1));
      assert.equal(capped.success, true, capped.error);
      assert.deepEqual(capped.data, [{ ORDER_ID: 1 }]);
      const updated = await run(`UPDATE ${table} SET CUSTOMER = CUSTOMER WHERE ORDER_ID = 1`);
      assert.deepEqual(updated.data, [{ UPDATED: 1 }]);
    });

    it('pages through a result bigger than a page and stops at the row cap', async () => {
      const many = await run('SELECT X FROM SYSTEM_RANGE(1, 2500)');
      assert.equal(many.success, true, many.error);
      assert.equal(many.rowCount, 2500);
      assert.equal(many.data[2499].X, 2500);
      const capped = await run('SELECT X FROM SYSTEM_RANGE(1, 12000)');
      assert.equal(capped.rowCount, 10000);
    });

    it('several statements run in turn and the grid shows the last', async () => {
      const result = await run(`UPDATE ${table} SET AMOUNT = AMOUNT WHERE ORDER_ID = 1; SELECT COUNT(*) AS N FROM ${table}`);
      assert.deepEqual(result.data, [{ N: 2 }]);
    });

    it('shows the columns in CREATE TABLE order with the primary key and SQL types', async () => {
      const { tables } = await def.extractSchema(conn);
      const found = tables.find((t) => t.schema === 'PUBLIC' && t.name === table);
      assert.deepEqual(found.columns.map((c) => c.name), ['ORDER_ID', 'CUSTOMER', 'AMOUNT', 'ORDERED', 'PAID_AT', 'REF']);
      assert.deepEqual(found.columns.map((c) => c.typeName), ['BIGINT', 'VARCHAR', 'DECIMAL', 'DATE', 'TIMESTAMP', 'UUID']);
      assert.equal(found.columns[0].primaryKey, true);
      assert.equal(found.columns[1].precision, 20);
      assert.ok(!found.columns.some((c) => c.name === '_KEY' || c.name === '_VAL'));
      const withViews = await def.extractSchema({ ...conn, showSystemViews: true });
      const nodes = withViews.tables.find((t) => t.schema === 'SYS' && t.name === 'NODES');
      assert.equal(nodes.type, 'VIEW');
      assert.ok(nodes.columns.length > 3);
    });

    // A cross join of two ranges counts for minutes, so it can be stopped.
    it('Stop ends a running query with KILL QUERY and frees the grid at once', async () => {
      let cancel = null;
      const marker = `C${Date.now()}`;
      const running = def.query(conn, `SELECT COUNT(*) AS ${marker} FROM SYSTEM_RANGE(1, 100000) A, SYSTEM_RANGE(1, 100000) B`, {
        onCancelable: (fn) => (cancel = fn),
      });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const seen = await run(`SELECT QUERY_ID FROM SYS.SQL_QUERIES WHERE SQL LIKE '%AS ${marker} FROM%' AND SQL NOT LIKE '%SQL_QUERIES%'`);
      assert.equal(seen.data.length, 1, 'the query is not running');
      const early = await Promise.race([running, new Promise((resolve) => setTimeout(() => resolve('running'), 10))]);
      assert.equal(early, 'running', JSON.stringify(early));
      const stopped = Date.now();
      await cancel();
      const answer = await running;
      assert.ok(Date.now() - stopped < 2000, 'Stop took too long');
      assert.deepEqual(answer, { success: false, error: 'Query cancelled' });
      await new Promise((resolve) => setTimeout(resolve, 500));
      const after = await run(`SELECT QUERY_ID FROM SYS.SQL_QUERIES WHERE SQL LIKE '%AS ${marker} FROM%' AND SQL NOT LIKE '%SQL_QUERIES%'`);
      assert.deepEqual(after.data, [], 'the server still runs the query');
    });
  },
  teardown: [`DROP TABLE IF EXISTS ${table}`],
});
