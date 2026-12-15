// Live tests against a real Teradata Vantage (ClearScape Analytics
// Experience, Vantage Express or a site). Not part of `npm test`: run
// `npm run test:live` at the repository root. Skipped unless TERADATA_HOST,
// TERADATA_USER, TERADATA_PASSWORD and TERADATA_PYTHON (a Python with
// teradatasql, e.g. the one that has dbt-teradata) are set and the server
// answers. Teradata has no free local container, so these need an account.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite } = require('../../../scripts/live/harness.cjs');

suite({
  name: 'Teradata',
  prefix: 'TERADATA',
  dir: path.join(__dirname, '..'),
  needs: ['USER', 'PASSWORD', 'PYTHON'],
  conn: (e) => ({
    type: 'teradata',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 1025),
    database: e.text('DATABASE', e.text('USER')),
    username: e.text('USER'),
    password: e.text('PASSWORD'),
    logmech: e.text('LOGMECH', 'TD2'),
    tmode: e.text('TMODE', 'ANSI'),
    sslmode: e.text('SSLMODE', 'PREFER'),
    pythonPath: e.text('PYTHON'),
  }),
  checkSql: "SELECT InfoKey, InfoData FROM DBC.DBCInfoV WHERE InfoKey = 'VERSION'",
  expect: (rows, result) => {
    assert.equal(rows.length, 1);
    assert.deepEqual(result.fields.map((f) => f.name.toLowerCase()), ['infokey', 'infodata']);
  },
  notebookSql: 'SELECT DatabaseName FROM DBC.DatabasesV ORDER BY DatabaseName',
});
