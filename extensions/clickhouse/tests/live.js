// Live tests against a real ClickHouse (the Docker image, ClickHouse Cloud,
// or the public playground). Not part of `npm test`: run `npm run test:live`
// at the repository root. Skipped unless CLICKHOUSE_HOST is set and the
// server answers.
//
// The public playground is read-only:
//   CLICKHOUSE_HOST=play.clickhouse.com CLICKHOUSE_PORT=443 CLICKHOUSE_SECURE=true \
//   CLICKHOUSE_USER=explorer CLICKHOUSE_READONLY=true npm run test:live -- clickhouse
// With CLICKHOUSE_READONLY nothing is created: the checks read computed rows.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const readonly = /^(1|true|yes)$/i.test(process.env.CLICKHOUSE_READONLY || '');
const database = process.env.CLICKHOUSE_DATABASE || (readonly ? 'default' : 'studio_live');

suite({
  name: 'ClickHouse',
  prefix: 'CLICKHOUSE',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'clickhouse',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', e.flag('SECURE') ? 8443 : 8123),
    secure: e.flag('SECURE'),
    trustServerCertificate: e.flag('TRUST_CERT'),
    username: e.text('USER', 'default'),
    password: e.text('PASSWORD', ''),
    database,
  }),
  setupConn: (conn) => ({ ...conn, database: 'default' }),
  setup: readonly
    ? []
    : [
        `CREATE DATABASE IF NOT EXISTS ${database}`,
        `DROP TABLE IF EXISTS ${database}.live_orders`,
        `CREATE TABLE ${database}.live_orders (id UInt64, customer String, amount Decimal(10,2), ordered Date) ENGINE = MergeTree ORDER BY id`,
        `INSERT INTO ${database}.live_orders VALUES (1, 'ada', 12.50, '2026-01-02'), (9007199254740993, 'linus', 7.25, '2026-02-03')`,
      ],
  checkSql: readonly
    ? "SELECT * FROM (SELECT toUInt64(1) AS id, 'ada' AS customer, toDecimal64(12.50, 2) AS amount, toDate('2026-01-02') AS ordered UNION ALL SELECT toUInt64(9007199254740993), 'linus', toDecimal64(7.25, 2), toDate('2026-02-03')) ORDER BY customer"
    : 'SELECT id, customer, amount, ordered FROM live_orders ORDER BY customer',
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['id', 'customer', 'amount', 'ordered']);
    assert.equal(rows[0].customer, 'ada');
    assert.equal(String(rows[1].id), '9007199254740993');
  },
  notebookSql: 'SELECT number FROM numbers(10) ORDER BY number DESC',
  expectNotebook: (rows) => assert.equal(String(rows[0].number), '9'),
  table: readonly ? undefined : { schema: database, name: 'live_orders' },
  pickers: [{ channel: 'clickhouse:list-databases', expect: (items) => assert.ok(hasItem(items, database), JSON.stringify(items)) }],
  teardown: readonly ? [] : [`DROP TABLE IF EXISTS ${database}.live_orders`],
});
