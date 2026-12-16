// Live tests against a real SAP HANA (SAP HANA Express in Docker, or an SAP
// HANA Cloud instance with SAPHANA_PORT=443 and SAPHANA_SSL=1).
// Not part of `npm test`: run `npm run test:live` at the repository root.
// Skipped unless SAPHANA_HOST and SAPHANA_PASSWORD are set and the server
// answers.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const schema = (process.env.SAPHANA_SCHEMA || 'STUDIO_LIVE').toUpperCase();
const q = (name) => `"${schema}"."${name}"`;

suite({
  name: 'SAP HANA',
  prefix: 'SAPHANA',
  dir: path.join(__dirname, '..'),
  needs: ['PASSWORD'],
  conn: (e) => ({
    type: 'saphana',
    name: 'live',
    host: e.text('HOST'),
    // SAP HANA Express: 39041 is the HXE tenant's SQL port.
    port: e.number('PORT', 39041),
    username: e.text('USER', 'SYSTEM'),
    password: e.text('PASSWORD', ''),
    database: e.text('DATABASE', ''),
    schema,
    ssl: e.flag('SSL'),
    trustServerCertificate: e.flag('TRUST_CERT'),
  }),
  // The check schema does not exist yet on a new server: the setup runs in
  // the user's own schema.
  setupConn: (conn) => ({ ...conn, schema: '' }),
  setup: [
    // SAP HANA has no CREATE SCHEMA IF NOT EXISTS or DROP ... IF EXISTS:
    // one SQLScript block checks the catalog first.
    `DO BEGIN
       DECLARE N INT;
       SELECT COUNT(*) INTO N FROM SYS.SCHEMAS WHERE SCHEMA_NAME = '${schema}';
       IF :N = 0 THEN EXEC 'CREATE SCHEMA "${schema}"'; END IF;
       SELECT COUNT(*) INTO N FROM SYS.VIEWS WHERE SCHEMA_NAME = '${schema}' AND VIEW_NAME = 'LIVE_TOTALS';
       IF :N > 0 THEN EXEC 'DROP VIEW ${q('LIVE_TOTALS')}'; END IF;
       SELECT COUNT(*) INTO N FROM SYS.TABLES WHERE SCHEMA_NAME = '${schema}' AND TABLE_NAME = 'LIVE_ORDERS';
       IF :N > 0 THEN EXEC 'DROP TABLE ${q('LIVE_ORDERS')}'; END IF;
     END`,
    `CREATE COLUMN TABLE ${q('LIVE_ORDERS')} (ID BIGINT PRIMARY KEY, CUSTOMER NVARCHAR(40), AMOUNT DECIMAL(10,2), ORDERED DATE)`,
    `INSERT INTO ${q('LIVE_ORDERS')} VALUES (1, 'ada', 12.50, '2026-01-02')`,
    `INSERT INTO ${q('LIVE_ORDERS')} VALUES (9007199254740993, 'linus', 7.25, '2026-02-03')`,
    `CREATE VIEW ${q('LIVE_TOTALS')} AS SELECT CUSTOMER, SUM(AMOUNT) AS TOTAL FROM ${q('LIVE_ORDERS')} GROUP BY CUSTOMER`,
  ],
  // Unqualified: the schema is the session's current schema.
  checkSql: 'SELECT ID, CUSTOMER, AMOUNT, ORDERED FROM LIVE_ORDERS ORDER BY CUSTOMER',
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['ID', 'CUSTOMER', 'AMOUNT', 'ORDERED']);
    assert.equal(rows[0].CUSTOMER, 'ada');
    assert.equal(rows[0].AMOUNT, '12.50');
    assert.equal(rows[0].ORDERED, '2026-01-02');
    assert.equal(String(rows[1].ID), '9007199254740993');
  },
  notebookSql: 'SELECT CUSTOMER, TOTAL FROM LIVE_TOTALS ORDER BY TOTAL DESC',
  table: { schema, name: 'LIVE_ORDERS' },
  pickers: [
    {
      channel: 'saphana:list-schemas',
      expect: (items) => {
        assert.ok(hasItem(items, schema), JSON.stringify(items));
        assert.ok(!hasItem(items, 'SYS') && !items.some((item) => String(item).startsWith('_SYS')), JSON.stringify(items));
      },
    },
  ],
  extra: ({ it, def, conn, run }) => {
    it('several statements in one run show the last result', async () => {
      const result = await run('SELECT 1 AS A FROM DUMMY; SELECT 2 AS B FROM DUMMY;');
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data, [{ B: 2 }]);
    });
    it('Stop ends a running statement', async () => {
      let cancel = null;
      const started = Date.now();
      const running = def.query(conn, 'DO BEGIN USING SQLSCRIPT_SYNC AS SYNC; CALL SYNC:SLEEP_SECONDS(20); END', {
        onCancelable: (fn) => (cancel = fn),
      });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      assert.equal(typeof cancel, 'function');
      await cancel();
      const answer = await running;
      assert.ok(Date.now() - started < 15000, 'took too long');
      assert.equal(answer.success, false);
      assert.equal(answer.error, 'Query cancelled');
    });
  },
  teardown: [`DROP VIEW ${q('LIVE_TOTALS')}`, `DROP TABLE ${q('LIVE_ORDERS')}`],
});
