// Live tests against a real Exasol (the exasol/docker-db container, a
// cluster or Exasol SaaS). Not part of `npm test`: run `npm run test:live` at
// the repository root. Skipped unless EXASOL_HOST and EXASOL_PASSWORD are set
// and the server answers.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const schema = process.env.EXASOL_SCHEMA || 'STUDIO_LIVE';

suite({
  name: 'Exasol',
  prefix: 'EXASOL',
  dir: path.join(__dirname, '..'),
  needs: ['PASSWORD'],
  conn: (e) => ({
    type: 'exasol',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 8563),
    username: e.text('USER', 'sys'),
    password: e.text('PASSWORD'),
    schema,
    encryption: e.flag('ENCRYPTION', true),
    verifyCertificate: e.flag('VERIFY_CERTIFICATE', false),
    fingerprint: e.text('FINGERPRINT', ''),
  }),
  // The check schema does not exist yet on a new server.
  setupConn: (conn) => ({ ...conn, schema: 'SYS' }),
  setup: [
    `CREATE SCHEMA IF NOT EXISTS ${schema}`,
    `CREATE OR REPLACE TABLE ${schema}.LIVE_ORDERS (ID DECIMAL(18,0), CUSTOMER VARCHAR(40), AMOUNT DECIMAL(10,2), ORDERED DATE)`,
    `INSERT INTO ${schema}.LIVE_ORDERS VALUES (1, 'ada', 12.50, DATE '2026-01-02'), (9007199254740993, 'linus', 7.25, DATE '2026-02-03')`,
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
  pickers: [{ channel: 'exasol:list-schemas', expect: (items) => assert.ok(hasItem(items, schema), JSON.stringify(items)) }],
  teardown: [`DROP TABLE IF EXISTS ${schema}.LIVE_ORDERS`],
});
