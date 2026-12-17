// Live tests against a real Phoenix Query Server (with HBase and the Phoenix
// server jar behind it), set to JSON serialization. Not part of
// `npm test`: run `npm run test:live` at the repository root. Skipped
// unless PHOENIX_HOST is set and the port answers.
//
// The check tables are made and dropped with Phoenix SQL through the
// extension's own query, in their own schema STUDIO_LIVE.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const schema = 'STUDIO_LIVE';
const table = `${schema}.ORDERS`;
const view = `${schema}.BIG_ORDERS`;
const burn = `${schema}.BURN`;

suite({
  name: 'Apache Phoenix',
  prefix: 'PHOENIX',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'phoenix',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 8765),
    basePath: e.text('BASE_PATH', ''),
    ssl: e.flag('SSL'),
    trustServerCertificate: e.flag('TRUST_CERT'),
    authType: e.has('PASSWORD') ? 'basic' : 'none',
    username: e.text('USER', ''),
    password: e.text('PASSWORD', ''),
  }),
  setup: [
    `DROP VIEW IF EXISTS ${view}`,
    `DROP TABLE IF EXISTS ${table}`,
    `DROP TABLE IF EXISTS ${burn}`,
    `CREATE TABLE ${table} (
  ORDER_ID BIGINT NOT NULL,
  CUSTOMER VARCHAR(20),
  AMOUNT DECIMAL(10, 2),
  ORDERED DATE,
  PAID_AT TIMESTAMP,
  RUSH BOOLEAN,
  CONSTRAINT PK PRIMARY KEY (ORDER_ID)
)`,
    `UPSERT INTO ${table} VALUES (1, 'ada', 12.50, TO_DATE('2026-01-02', 'yyyy-MM-dd'), TO_TIMESTAMP('2026-01-02 10:11:12.345'), TRUE)`,
    `UPSERT INTO ${table} VALUES (9007199254740993, 'linus', 7.25, TO_DATE('2026-02-03', 'yyyy-MM-dd'), NULL, FALSE)`,
    `CREATE VIEW ${view} AS SELECT * FROM ${table} WHERE AMOUNT > 10`,
  ],
  checkSql: `SELECT ORDER_ID, CUSTOMER, AMOUNT, ORDERED, PAID_AT, RUSH FROM ${table} ORDER BY CUSTOMER`,
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['ORDER_ID', 'CUSTOMER', 'AMOUNT', 'ORDERED', 'PAID_AT', 'RUSH']);
    assert.deepEqual(result.fields.map((f) => f.type), ['BIGINT', 'VARCHAR', 'DECIMAL', 'DATE', 'TIMESTAMP', 'BOOLEAN']);
    assert.deepEqual(rows[0], {
      ORDER_ID: 1,
      CUSTOMER: 'ada',
      AMOUNT: '12.50',
      ORDERED: '2026-01-02',
      PAID_AT: '2026-01-02 10:11:12.345',
      RUSH: true,
    });
    // Past 2^53: kept as text, every digit.
    assert.equal(rows[1].ORDER_ID, '9007199254740993');
    assert.equal(rows[1].PAID_AT, null);
  },
  // The inner ORDER BY must hold once the wrapper is taken off.
  notebookSql: `SELECT CUSTOMER, SUM(AMOUNT) AS TOTAL FROM ${table} GROUP BY CUSTOMER ORDER BY TOTAL DESC`,
  // SUM has no scale in Phoenix's answer, so 12.50 comes back as 12.5.
  expectNotebook: (rows) => {
    assert.deepEqual(rows, [
      { CUSTOMER: 'ada', TOTAL: '12.5' },
      { CUSTOMER: 'linus', TOTAL: '7.25' },
    ]);
  },
  badSql: `SELECT NO_SUCH_COLUMN FROM ${table}`,
  table: { name: 'ORDERS', schema },
  pickers: [
    {
      channel: 'phoenix:list-schemas',
      expect: (items) => {
        assert.ok(hasItem(items, schema), JSON.stringify(items));
        assert.ok(!hasItem(items, 'SYSTEM'), JSON.stringify(items));
      },
    },
  ],
  dbt: false,
  extra: ({ it, run, def, conn, notebook }) => {
    it('errors are short, with the Phoenix error code', async () => {
      const bad = await run(`SELECT NO_SUCH_COLUMN FROM ${table}`);
      assert.match(bad.error, /^Undefined column\. columnName=STUDIO_LIVE\.ORDERS\.NO_SUCH_COLUMN \(ERROR 504\)$/);
      const parse = await run('SELEC 1');
      assert.match(parse.error, /^Syntax error\..* \(ERROR 601\)$/);
      const missing = await run('SELECT * FROM STUDIO_LIVE.NO_SUCH_TABLE');
      assert.match(missing.error, /^Table undefined\. tableName=STUDIO_LIVE\.NO_SUCH_TABLE \(ERROR 1012\)$/);
    });

    it('a notebook cell is cut to its cap, and UPSERT and DELETE answer the count', async () => {
      const capped = await run(notebook(`SELECT ORDER_ID FROM ${table} ORDER BY ORDER_ID`, 1));
      assert.equal(capped.success, true, capped.error);
      assert.deepEqual(capped.data, [{ ORDER_ID: 1 }]);
      const written = await run(`UPSERT INTO ${table} (ORDER_ID, CUSTOMER) VALUES (3, 'grace')`);
      assert.deepEqual(written.data, [{ UPDATED: 1 }]);
      const deleted = await run(`DELETE FROM ${table} WHERE ORDER_ID = 3`);
      assert.deepEqual(deleted.data, [{ UPDATED: 1 }]);
    });

    it('reads a result in frames and stops at the row cap', async () => {
      // 2 rows doubled 13 times: 16,384 rows.
      await run(`CREATE TABLE ${burn} (ID BIGINT NOT NULL PRIMARY KEY, V VARCHAR)`);
      await run(`UPSERT INTO ${burn} VALUES (1, 'a')`);
      for (let n = 1; n < 16384; n *= 2) {
        const step = await run(`UPSERT INTO ${burn} (ID, V) SELECT ID + ${n}, V FROM ${burn}`);
        assert.equal(step.success, true, step.error);
      }
      const many = await run(`SELECT ID FROM ${burn} WHERE ID <= 2500 ORDER BY ID`);
      assert.equal(many.rowCount, 2500);
      assert.equal(many.data[2499].ID, 2500);
      const capped = await run(`SELECT ID FROM ${burn}`);
      assert.equal(capped.rowCount, 10000);
    });

    it('several statements run in turn and the grid shows the last', async () => {
      const result = await run(`UPSERT INTO ${table} (ORDER_ID, RUSH) VALUES (1, TRUE); SELECT COUNT(*) AS N FROM ${table}`);
      assert.deepEqual(result.data, [{ N: 2 }]);
    });

    it('shows tables and views with their columns in order and the primary key', async () => {
      const { tables } = await def.extractSchema(conn);
      const found = tables.find((t) => t.schema === schema && t.name === 'ORDERS');
      assert.equal(found.type, 'TABLE');
      assert.deepEqual(found.columns.map((c) => c.name), ['ORDER_ID', 'CUSTOMER', 'AMOUNT', 'ORDERED', 'PAID_AT', 'RUSH']);
      assert.deepEqual(found.columns.map((c) => c.typeName), ['BIGINT', 'VARCHAR', 'DECIMAL', 'DATE', 'TIMESTAMP', 'BOOLEAN']);
      assert.equal(found.columns[0].primaryKey, true);
      assert.equal(found.columns[1].primaryKey, false);
      assert.equal(found.columns[1].precision, 20);
      assert.equal(found.columns[2].scale, 2);
      const bigOrders = tables.find((t) => t.schema === schema && t.name === 'BIG_ORDERS');
      assert.equal(bigOrders.type, 'VIEW');
      assert.ok(!tables.some((t) => t.schema === 'SYSTEM'));
      const withSystem = await def.extractSchema({ ...conn, showSystemTables: true });
      const catalog = withSystem.tables.find((t) => t.schema === 'SYSTEM' && t.name === 'CATALOG');
      assert.ok(catalog && catalog.columns.length > 10);
    });

    // A join of the 16,384-row table with itself on a computed key runs for
    // a while, so it can be stopped.
    it('Stop frees the grid at once and the server goes on answering', async () => {
      await run(`UPSERT INTO ${burn} (ID, V) SELECT ID + 16384, V FROM ${burn}`);
      await run(`UPSERT INTO ${burn} (ID, V) SELECT ID + 32768, V FROM ${burn}`);
      let cancel = null;
      const started = Date.now();
      const running = def.query(conn, `SELECT COUNT(*) FROM ${burn} A JOIN ${burn} B ON A.ID - 8*FLOOR(A.ID/8) = B.ID - 8*FLOOR(B.ID/8)`, {
        onCancelable: (fn) => (cancel = fn),
      });
      await new Promise((resolve) => setTimeout(resolve, 2000));
      const early = await Promise.race([running, new Promise((resolve) => setTimeout(() => resolve('running'), 10))]);
      assert.equal(early, 'running', JSON.stringify(early));
      const stopped = Date.now();
      await cancel();
      const answer = await running;
      assert.ok(Date.now() - stopped < 2000, 'Stop took too long');
      assert.deepEqual(answer, { success: false, error: 'Query cancelled' });
      const after = await run(`SELECT COUNT(*) AS N FROM ${table}`);
      assert.deepEqual(after.data, [{ N: 2 }]);
      assert.ok(Date.now() - started < 60000);
    });
  },
  teardown: [`DROP VIEW IF EXISTS ${view}`, `DROP TABLE IF EXISTS ${table}`, `DROP TABLE IF EXISTS ${burn}`],
});
