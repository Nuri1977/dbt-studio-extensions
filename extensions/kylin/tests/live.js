// Live tests against a real Apache Kylin 4 or 5 (REST API on 7070). Not part
// of `npm test`: run `npm run test:live` at the repository root. Skipped
// unless KYLIN_HOST and KYLIN_PASSWORD are set and the server answers. Uses
// the project learn_kylin (Kylin's sample) unless KYLIN_PROJECT names another.
// Note: on the 5.0 standalone image a table query needs the table loaded as an
// internal table first (a step in Kylin's web UI), so the row check uses a
// query that reads no table.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const project = process.env.KYLIN_PROJECT || 'learn_kylin';

suite({
  name: 'Kylin',
  prefix: 'KYLIN',
  dir: path.join(__dirname, '..'),
  needs: ['PASSWORD'],
  conn: (e) => ({
    type: 'kylin',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 7070),
    https: e.flag('HTTPS'),
    project,
    username: e.text('USER', 'ADMIN'),
    password: e.text('PASSWORD'),
  }),
  checkSql: "SELECT 1 AS ok, 'kylin' AS name",
  expect: (rows, result) => {
    assert.equal(rows.length, 1);
    assert.deepEqual(result.fields.map((f) => f.name.toLowerCase()), ['ok', 'name']);
    assert.equal(Number(Object.values(rows[0])[0]), 1);
  },
  table: process.env.KYLIN_TABLE ? { name: process.env.KYLIN_TABLE } : { schema: 'SSB', name: 'CUSTOMER' },
  pickers: [{ channel: 'kylin:list-projects', expect: (items) => assert.ok(hasItem(items, project), JSON.stringify(items)) }],
});
