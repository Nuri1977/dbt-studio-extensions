// Live tests against a real Apache Cassandra (or ScyllaDB / DataStax, CQL
// native port). Not part of `npm test`: run `npm run test:live` at the
// repository root. Skipped unless CASSANDRA_HOST is set and the server
// answers. With CASSANDRA_PASSWORD set, it signs in with PasswordAuthenticator.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const keyspace = process.env.CASSANDRA_KEYSPACE || 'studio_live';

suite({
  name: 'Cassandra',
  prefix: 'CASSANDRA',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'cassandra',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 9042),
    localDataCenter: e.text('DATA_CENTER', 'datacenter1'),
    keyspace,
    authType: e.has('PASSWORD') ? 'password' : 'none',
    username: e.text('USER', 'cassandra'),
    password: e.text('PASSWORD'),
  }),
  // The check keyspace does not exist yet on a new server.
  setupConn: (conn) => ({ ...conn, keyspace: '' }),
  setup: [
    `CREATE KEYSPACE IF NOT EXISTS ${keyspace} WITH replication = {'class': 'SimpleStrategy', 'replication_factor': 1}`,
    `DROP TABLE IF EXISTS ${keyspace}.live_orders`,
    `CREATE TABLE ${keyspace}.live_orders (id bigint PRIMARY KEY, customer text, amount decimal, ordered date)`,
    `INSERT INTO ${keyspace}.live_orders (id, customer, amount, ordered) VALUES (1, 'ada', 12.50, '2026-01-02')`,
    `INSERT INTO ${keyspace}.live_orders (id, customer, amount, ordered) VALUES (9007199254740993, 'linus', 7.25, '2026-02-03')`,
  ],
  // CQL has no ORDER BY across partitions: the order is the token order.
  checkSql: 'SELECT id, customer, amount, ordered FROM live_orders',
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name.toLowerCase()), ['id', 'customer', 'amount', 'ordered']);
    const byName = Object.fromEntries(rows.map((row) => [String(row.customer || row.CUSTOMER), row]));
    assert.ok(byName.ada && byName.linus, JSON.stringify(rows));
    assert.equal(String(byName.linus.id || byName.linus.ID), '9007199254740993');
  },
  notebookSql: 'SELECT customer FROM live_orders',
  table: { schema: keyspace, name: 'live_orders' },
  pickers: [{ channel: 'cassandra:list-keyspaces', expect: (items) => assert.ok(hasItem(items, keyspace), JSON.stringify(items)) }],
  teardown: [`DROP TABLE IF EXISTS ${keyspace}.live_orders`],
});
