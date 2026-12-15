// Live tests against a real Microsoft Fabric Warehouse or SQL analytics
// endpoint. Not part of `npm test`: run `npm run test:live` at the repository
// root. Skipped unless FABRIC_HOST, FABRIC_DATABASE, FABRIC_TENANT_ID,
// FABRIC_USER (the app's client id) and FABRIC_PASSWORD (its client secret)
// are set and the endpoint answers. Fabric has no local container, so these
// need a Fabric capacity (the free trial works) and an Entra app.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite } = require('../../../scripts/live/harness.cjs');

suite({
  name: 'Fabric',
  prefix: 'FABRIC',
  dir: path.join(__dirname, '..'),
  needs: ['DATABASE', 'TENANT_ID', 'USER', 'PASSWORD'],
  conn: (e) => ({
    type: 'fabric',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 1433),
    database: e.text('DATABASE'),
    schema: e.text('SCHEMA', 'dbo'),
    authType: e.text('AUTH', 'entra-service-principal'),
    tenantId: e.text('TENANT_ID'),
    username: e.text('USER'),
    password: e.text('PASSWORD'),
  }),
  checkSql: 'SELECT CAST(9007199254740993 AS BIGINT) AS big, DB_NAME() AS db',
  expect: (rows, result) => {
    assert.equal(rows.length, 1);
    assert.deepEqual(result.fields.map((f) => f.name), ['big', 'db']);
    assert.equal(String(rows[0].big), '9007199254740993');
  },
  notebookSql: 'SELECT TOP 20 TABLE_SCHEMA, TABLE_NAME FROM INFORMATION_SCHEMA.TABLES ORDER BY TABLE_NAME',
  expectNotebook: (rows) => assert.ok(Array.isArray(rows)),
});
