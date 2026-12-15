// Live tests against a real IBM Db2 for LUW. Not part of `npm test`: run
// `npm run test:live` at the repository root. Skipped unless DB2_HOST,
// DB2_PASSWORD and DB2_PYTHON (a Python with ibm_db, e.g. the one that has
// ibm-dbt-db2) are set and the server answers. dbt debug uses DB2_DBT.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite } = require('../../../scripts/live/harness.cjs');

const schema = (process.env.DB2_SCHEMA || 'STUDIO_LIVE').toUpperCase();

suite({
  name: 'Db2',
  prefix: 'DB2',
  dir: path.join(__dirname, '..'),
  type: 'db2',
  needs: ['PASSWORD', 'PYTHON'],
  conn: (e) => ({
    type: 'db2',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 50000),
    database: e.text('DATABASE', 'testdb'),
    schema,
    username: e.text('USER', 'db2inst1'),
    password: e.text('PASSWORD'),
    pythonPath: e.text('PYTHON'),
  }),
  // DROP fails when the table is not there yet; CREATE then reports a real problem.
  ignoreSetupErrors: true,
  setup: [
    `DROP TABLE ${schema}.LIVE_ORDERS`,
    `CREATE TABLE ${schema}.LIVE_ORDERS (ID BIGINT NOT NULL PRIMARY KEY, CUSTOMER VARCHAR(40), AMOUNT DECIMAL(10,2), ORDERED DATE)`,
    `INSERT INTO ${schema}.LIVE_ORDERS VALUES (1, 'ada', 12.50, '2026-01-02'), (9007199254740993, 'linus', 7.25, '2026-02-03')`,
  ],
  checkSql: `SELECT ID, CUSTOMER, AMOUNT, ORDERED FROM ${schema}.LIVE_ORDERS ORDER BY CUSTOMER`,
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name.toLowerCase()), ['id', 'customer', 'amount', 'ordered']);
    const byName = Object.fromEntries(rows.map((row) => [String(row.customer || row.CUSTOMER), row]));
    assert.ok(byName.ada && byName.linus, JSON.stringify(rows));
    assert.equal(String(byName.linus.id || byName.linus.ID), '9007199254740993');
  },
  notebookSql: `SELECT CUSTOMER FROM ${schema}.LIVE_ORDERS ORDER BY CUSTOMER DESC`,
  table: { schema, name: 'LIVE_ORDERS' },
  teardown: [`DROP TABLE ${schema}.LIVE_ORDERS`],
});
