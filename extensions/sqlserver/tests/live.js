// Live tests against a real SQL Server (2017 or later, or Azure SQL). Not part
// of `npm test`: run `npm run test:live` at the repository root. Skipped
// unless SQLSERVER_HOST and SQLSERVER_PASSWORD are set and the server answers.
// For a local container with a self-signed certificate set
// SQLSERVER_TRUST_CERT=true.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite } = require('../../../scripts/live/harness.cjs');

const database = process.env.SQLSERVER_DATABASE || 'studio_live';
const table = `${database}.dbo.live_orders`;

suite({
  name: 'SQL Server',
  prefix: 'SQLSERVER',
  dir: path.join(__dirname, '..'),
  needs: ['PASSWORD'],
  conn: (e) => ({
    type: 'sqlserver',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 1433),
    database,
    schema: 'dbo',
    authType: 'sql',
    username: e.text('USER', 'sa'),
    password: e.text('PASSWORD'),
    encrypt: e.flag('ENCRYPT', true),
    trustServerCertificate: e.flag('TRUST_CERT', false),
  }),
  // The check database does not exist yet on a new server.
  setupConn: (conn) => ({ ...conn, database: 'master' }),
  setup: [
    `IF DB_ID('${database}') IS NULL CREATE DATABASE ${database}`,
    `IF OBJECT_ID('${table}') IS NOT NULL DROP TABLE ${table}`,
    `CREATE TABLE ${table} (id BIGINT PRIMARY KEY, customer NVARCHAR(40), amount DECIMAL(10,2), ordered DATE)`,
    `INSERT INTO ${table} VALUES (1, N'ada', 12.50, '2026-01-02'), (9007199254740993, N'linus', 7.25, '2026-02-03')`,
  ],
  checkSql: 'SELECT id, customer, amount, ordered FROM dbo.live_orders ORDER BY customer',
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name.toLowerCase()), ['id', 'customer', 'amount', 'ordered']);
    const byName = Object.fromEntries(rows.map((row) => [String(row.customer || row.CUSTOMER), row]));
    assert.ok(byName.ada && byName.linus, JSON.stringify(rows));
    assert.equal(String(byName.linus.id || byName.linus.ID), '9007199254740993');
  },
  // Studio's LIMIT wrapper becomes TOP / OFFSET-FETCH and keeps ORDER BY.
  notebookSql: 'SELECT customer FROM dbo.live_orders ORDER BY customer DESC',
  expectNotebook: (rows) => assert.equal(rows[0].customer, 'linus'),
  table: { schema: 'dbo', name: 'live_orders' },
  teardown: [`IF OBJECT_ID('${table}') IS NOT NULL DROP TABLE ${table}`],
});
