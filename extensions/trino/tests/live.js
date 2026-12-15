// Live tests against a real Trino (or Starburst, or Presto with
// TRINO_SERVER=presto). Not part of `npm test`: run `npm run test:live` at the
// repository root. Skipped unless TRINO_HOST is set and the server answers.
// The local server in scripts/live/compose.yml has the built-in memory catalog.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite } = require('../../../scripts/live/harness.cjs');

const catalog = process.env.TRINO_CATALOG || 'memory';
const schema = process.env.TRINO_SCHEMA || 'studio_live';

suite({
  name: 'Trino',
  prefix: 'TRINO',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'trino',
    name: 'live',
    server: e.text('SERVER', 'trino'),
    host: e.text('HOST'),
    port: e.number('PORT', 8080),
    https: e.flag('HTTPS'),
    verifyTls: e.flag('VERIFY_TLS', true),
    catalog,
    schema,
    authType: e.has('PASSWORD') ? 'password' : 'none',
    username: e.text('USER', 'studio'),
    password: e.text('PASSWORD'),
  }),
  setup: [
    `CREATE SCHEMA IF NOT EXISTS ${catalog}.${schema}`,
    `DROP TABLE IF EXISTS ${catalog}.${schema}.live_orders`,
    `CREATE TABLE ${catalog}.${schema}.live_orders (id BIGINT, customer VARCHAR, amount DOUBLE, ordered DATE)`,
    `INSERT INTO ${catalog}.${schema}.live_orders VALUES (1, 'ada', 12.5, DATE '2026-01-02'), (9007199254740993, 'linus', 7.25, DATE '2026-02-03')`,
  ],
  checkSql: `SELECT id, customer, amount, ordered FROM ${catalog}.${schema}.live_orders ORDER BY customer`,
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['id', 'customer', 'amount', 'ordered']);
    assert.equal(rows[0].customer, 'ada');
    // Big integers stay exact.
    assert.equal(String(rows[1].id), '9007199254740993');
  },
  table: { schema, name: 'live_orders' },
  pickers: [
    { channel: 'trino:list-catalogs', expect: (items) => assert.ok(items.includes(catalog), items.join(', ')) },
    { channel: 'trino:list-schemas', args: (conn) => [conn, catalog], expect: (items) => assert.ok(items.includes(schema), items.join(', ')) },
  ],
  // Studio wraps a notebook cell in a LIMIT; the extension keeps ORDER BY.
  notebookSql: `SELECT customer FROM ${catalog}.${schema}.live_orders ORDER BY customer DESC`,
  expectNotebook: (rows) => assert.equal(rows[0].customer, 'linus'),
  teardown: [`DROP TABLE IF EXISTS ${catalog}.${schema}.live_orders`],
});
