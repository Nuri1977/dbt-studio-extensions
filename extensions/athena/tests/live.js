// Live tests against Amazon Athena, or against the local stand-in
// scripts/live/athena-trino-shim.cjs (the Athena API on top of a local
// Trino, no AWS account). Not part of `npm test`: run `npm run test:live`
// at the repository root. Skipped unless ATHENA_HOST is set and answers.
//
// The local stand-in (see scripts/live/README.md for what it does not cover):
//   docker compose -f scripts/live/compose.yml --profile trino up -d
//   node scripts/live/athena-trino-shim.cjs &
//   ATHENA_HOST=127.0.0.1 ATHENA_PORT=4599 npm run test:live -- athena
//
// Real Athena (costs a little: every query is billed by data scanned):
//   ATHENA_HOST=athena.<region>.amazonaws.com ATHENA_PORT=443 ATHENA_AWS=1 \
//   ATHENA_REGION=<region> ATHENA_OUTPUT=s3://<bucket>/<prefix>/ \
//   ATHENA_USER=<access key id> ATHENA_PASSWORD=<secret> npm run test:live -- athena
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const database = process.env.ATHENA_DATABASE || 'studio_live';

suite({
  name: 'Amazon Athena',
  prefix: 'ATHENA',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'athena',
    name: 'live',
    region: e.text('REGION', 'us-east-1'),
    workgroup: e.text('WORKGROUP', 'primary'),
    outputLocation: e.text('OUTPUT', ''),
    catalog: 'AwsDataCatalog',
    database,
    authType: 'keys',
    // The stand-in checks only that requests are signed.
    username: e.text('USER', 'AKIDSTUDIOLIVE'),
    password: e.text('PASSWORD', 'studio-live-secret'),
    endpoint: e.flag('AWS') ? '' : `http://${e.text('HOST')}:${e.number('PORT', 4599)}`,
    port: 4599,
  }),
  setupConn: (conn) => ({ ...conn, database: 'default' }),
  setup: [
    `CREATE SCHEMA IF NOT EXISTS ${database}`,
    `DROP VIEW IF EXISTS ${database}.live_totals`,
    `DROP TABLE IF EXISTS ${database}.live_orders`,
    `CREATE TABLE ${database}.live_orders AS SELECT * FROM (VALUES (BIGINT '1', 'ada', DECIMAL '12.50', DATE '2026-01-02'), (BIGINT '9007199254740993', 'linus', DECIMAL '7.25', DATE '2026-02-03')) AS t (id, customer, amount, ordered)`,
    `CREATE VIEW ${database}.live_totals AS SELECT customer, sum(amount) AS total FROM ${database}.live_orders GROUP BY customer`,
  ],
  checkSql: 'SELECT id, customer, amount, ordered FROM live_orders ORDER BY customer',
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['id', 'customer', 'amount', 'ordered']);
    assert.equal(rows[0].customer, 'ada');
    assert.equal(rows[0].amount, '12.50');
    assert.equal(rows[0].ordered, '2026-01-02');
    assert.equal(String(rows[1].id), '9007199254740993');
  },
  notebookSql: 'SELECT customer, total FROM live_totals ORDER BY total DESC',
  expectNotebook: (rows) => assert.equal(rows[0].customer, 'ada'),
  table: { schema: database, name: 'live_orders' },
  pickers: [
    { channel: 'athena:list-databases', expect: (items) => assert.ok(hasItem(items, database), JSON.stringify(items)) },
    { channel: 'athena:list-catalogs', expect: (items) => assert.ok(hasItem(items, 'AwsDataCatalog'), JSON.stringify(items)) },
  ],
  extra: ({ it, def, conn }) => {
    it('Stop ends a running query', async () => {
      let cancel = null;
      const started = Date.now();
      const running = def.query(conn, 'SELECT count(*) FROM UNNEST(sequence(1, 10000)) AS a(x) CROSS JOIN UNNEST(sequence(1, 10000)) AS b(y) CROSS JOIN UNNEST(sequence(1, 1000)) AS c(z) WHERE (x * y + z) % 7 = 3', {
        onCancelable: (fn) => (cancel = fn),
      });
      await new Promise((resolve) => setTimeout(resolve, 2000));
      await cancel();
      assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
      assert.ok(Date.now() - started < 15000, 'took too long');
      assert.equal((await def.query(conn, 'SELECT 1 AS one')).success, true);
    });
  },
  teardown: [`DROP VIEW IF EXISTS ${database}.live_totals`, `DROP TABLE IF EXISTS ${database}.live_orders`],
});
