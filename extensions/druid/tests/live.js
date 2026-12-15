// Live tests against a real Apache Druid (the Router, or a Broker). Not part
// of `npm test`: run `npm run test:live` at the repository root. Skipped
// unless DRUID_HOST is set and the server answers. The check data is loaded
// with REPLACE (SQL-based ingestion), which needs the
// druid-multi-stage-query extension on the cluster, as the local cluster in
// scripts/live/compose.yml has.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const datasource = process.env.DRUID_DATASOURCE || 'studio_live_orders';
const rows = [
  { ordered: '2026-01-02T00:00:00Z', id: 1, customer: 'ada', amount: 12.5 },
  { ordered: '2026-02-03T00:00:00Z', id: 9007199254740993, customer: 'linus', amount: 7.25 },
];
// Written by hand so the big id keeps all its digits.
const inline = rows
  .map((r) => `{"ordered":"${r.ordered}","id":${r.id === 9007199254740993 ? '9007199254740993' : r.id},"customer":"${r.customer}","amount":${r.amount}}`)
  .join('\\n');

suite({
  name: 'Druid',
  prefix: 'DRUID',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'druid',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 8888),
    https: e.flag('HTTPS'),
    authType: e.has('PASSWORD') ? 'password' : 'none',
    username: e.text('USER'),
    password: e.text('PASSWORD'),
  }),
  setup: [
    `REPLACE INTO "${datasource}" OVERWRITE ALL
SELECT TIME_PARSE("ordered") AS __time, "id", "customer", "amount"
FROM TABLE(EXTERN('{"type":"inline","data":"${inline.replace(/"/g, '\\"')}"}', '{"type":"json"}', '[{"name":"ordered","type":"string"},{"name":"id","type":"long"},{"name":"customer","type":"string"},{"name":"amount","type":"double"}]'))
PARTITIONED BY ALL`,
  ],
  // The new segments are queryable once a Historical has loaded them.
  checkRetrySeconds: 120,
  checkSql: `SELECT "id", "customer", "amount", __time AS "ordered" FROM "${datasource}" ORDER BY __time`,
  expect: (data, result) => {
    assert.equal(data.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['id', 'customer', 'amount', 'ordered']);
    assert.equal(data[0].customer, 'ada');
    // Druid's LONG beyond 2^53 stays exact.
    assert.equal(String(data[1].id), '9007199254740993');
  },
  notebookSql: `SELECT "customer" FROM "${datasource}" ORDER BY __time DESC`,
  table: { name: datasource },
  pickers: [{ channel: 'druid:list-datasources', expect: (items) => assert.ok(hasItem(items, datasource), JSON.stringify(items)) }],
});
