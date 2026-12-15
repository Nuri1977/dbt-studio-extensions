// Live tests against a real Apache Pinot (Broker for queries, Controller for
// the table list). Not part of `npm test`: run `npm run test:live` at the
// repository root. Skipped unless PINOT_HOST is set and the Broker answers.
// The checks read the baseballStats table of Pinot's batch quickstart
// (`QuickStart -type batch`, as in scripts/live/compose.yml); set
// PINOT_TABLE and PINOT_COLUMN to use another table.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const table = process.env.PINOT_TABLE || 'baseballStats';
const column = process.env.PINOT_COLUMN || 'playerName';

suite({
  name: 'Pinot',
  prefix: 'PINOT',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'pinot',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 8000),
    controllerHost: e.text('CONTROLLER_HOST', e.text('HOST')),
    controllerPort: e.number('CONTROLLER_PORT', 9000),
    https: e.flag('HTTPS'),
    authType: e.has('PASSWORD') ? 'password' : 'none',
    username: e.text('USER'),
    password: e.text('PASSWORD'),
  }),
  checkSql: `SELECT ${column}, COUNT(*) AS n FROM ${table} GROUP BY ${column} ORDER BY n DESC, ${column} LIMIT 5`,
  expect: (rows, result) => {
    assert.equal(rows.length, 5);
    assert.deepEqual(result.fields.map((f) => f.name), [column, 'n']);
    assert.ok(Number(rows[0].n) >= Number(rows[4].n));
  },
  // Without a LIMIT Pinot answers 10 rows; the extension caps at Studio's limit.
  notebookSql: `SELECT ${column} FROM ${table}`,
  expectNotebook: (rows) => assert.ok(rows.length > 10, `only ${rows.length} rows`),
  table: { name: table },
  pickers: [{ channel: 'pinot:list-tables', expect: (items) => assert.ok(hasItem(items, table), JSON.stringify(items)) }],
});
