// Live tests against a real Dremio (Software or OSS, REST API on 9047). Not
// part of `npm test`: run `npm run test:live` at the repository root. Skipped
// unless DREMIO_HOST, DREMIO_USER and DREMIO_PASSWORD are set and the server
// answers. scripts/live/setup.mjs makes the first user and the space
// studio_live on a new local container.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const space = process.env.DREMIO_SPACE || 'studio_live';

suite({
  name: 'Dremio',
  prefix: 'DREMIO',
  dir: path.join(__dirname, '..'),
  needs: ['USER', 'PASSWORD'],
  conn: (e) => ({
    type: 'dremio',
    name: 'live',
    edition: 'software',
    host: e.text('HOST'),
    port: e.number('PORT', 9047),
    https: e.flag('HTTPS'),
    authType: 'password',
    username: e.text('USER'),
    password: e.text('PASSWORD'),
    dremioSpace: space,
  }),
  setup: [
    'DROP TABLE IF EXISTS "$scratch".live_orders',
    `CREATE TABLE "$scratch".live_orders AS SELECT * FROM (VALUES (CAST(1 AS BIGINT), 'ada', CAST(12.50 AS DECIMAL(10,2)), DATE '2026-01-02'), (CAST(9007199254740993 AS BIGINT), 'linus', CAST(7.25 AS DECIMAL(10,2)), DATE '2026-02-03')) AS t(id, customer, amount, ordered)`,
    `CREATE OR REPLACE VIEW ${space}.live_totals AS SELECT customer, SUM(amount) AS total FROM "$scratch".live_orders GROUP BY customer`,
  ],
  checkSql: 'SELECT id, customer, amount, ordered FROM "$scratch".live_orders ORDER BY customer',
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name.toLowerCase()), ['id', 'customer', 'amount', 'ordered']);
    const byName = Object.fromEntries(rows.map((row) => [String(row.customer || row.CUSTOMER), row]));
    assert.ok(byName.ada && byName.linus, JSON.stringify(rows));
    assert.equal(String(byName.linus.id || byName.linus.ID), '9007199254740993');
  },
  notebookSql: `SELECT customer, total FROM ${space}.live_totals ORDER BY customer`,
  table: { schema: space, name: 'live_totals' },
  pickers: [{ channel: 'dremio:list-containers', expect: (items) => assert.ok(hasItem(items, space), JSON.stringify(items)) }],
  teardown: [`DROP VIEW IF EXISTS ${space}.live_totals`, 'DROP TABLE IF EXISTS "$scratch".live_orders'],
});
