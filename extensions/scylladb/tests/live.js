// Live tests against a real ScyllaDB (the scylladb/scylla Docker image, or a
// cluster you point them at; CQL native port). Not part of `npm test`: run
// `npm run test:live` at the repository root. Skipped unless SCYLLADB_HOST
// is set and the server answers. With SCYLLADB_PASSWORD set, it signs in
// with PasswordAuthenticator; with SCYLLADB_SSL, over TLS.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const keyspace = process.env.SCYLLADB_KEYSPACE || 'studio_live';

suite({
  name: 'ScyllaDB',
  prefix: 'SCYLLADB',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'scylladb',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', e.flag('SSL') ? 9142 : 9042),
    localDataCenter: e.text('DATA_CENTER', 'datacenter1'),
    keyspace,
    authType: e.has('PASSWORD') ? 'password' : 'none',
    username: e.text('USER', 'cassandra'),
    password: e.text('PASSWORD'),
    ssl: e.flag('SSL'),
    trustServerCertificate: e.flag('TRUST_CERT'),
    caFile: e.text('CA_FILE', ''),
  }),
  // The check keyspace does not exist yet on a new server.
  setupConn: (conn) => ({ ...conn, keyspace: '' }),
  setup: [
    `CREATE KEYSPACE IF NOT EXISTS ${keyspace} WITH replication = {'class': 'NetworkTopologyStrategy', 'replication_factor': 1}`,
    `DROP MATERIALIZED VIEW IF EXISTS ${keyspace}.live_orders_by_customer`,
    `DROP INDEX IF EXISTS ${keyspace}.live_orders_by_day`,
    `DROP TABLE IF EXISTS ${keyspace}.live_orders`,
    `CREATE TABLE ${keyspace}.live_orders (id bigint PRIMARY KEY, customer text, amount decimal, ordered date)`,
    `INSERT INTO ${keyspace}.live_orders (id, customer, amount, ordered) VALUES (1, 'ada', 12.50, '2026-01-02')`,
    `INSERT INTO ${keyspace}.live_orders (id, customer, amount, ordered) VALUES (9007199254740993, 'linus', 7.25, '2026-02-03')`,
    `CREATE INDEX live_orders_by_day ON ${keyspace}.live_orders (ordered)`,
    `CREATE MATERIALIZED VIEW ${keyspace}.live_orders_by_customer AS SELECT * FROM ${keyspace}.live_orders WHERE customer IS NOT NULL AND id IS NOT NULL PRIMARY KEY (customer, id)`,
  ],
  // CQL has no ORDER BY across partitions: the order is the token order.
  checkSql: 'SELECT id, customer, amount, ordered FROM live_orders',
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name.toLowerCase()), ['id', 'customer', 'amount', 'ordered']);
    const byName = Object.fromEntries(rows.map((row) => [String(row.customer), row]));
    assert.ok(byName.ada && byName.linus, JSON.stringify(rows));
    assert.equal(String(byName.linus.id), '9007199254740993');
    assert.equal(byName.ada.amount, '12.50');
    assert.equal(byName.ada.ordered, '2026-01-02');
  },
  notebookSql: 'SELECT customer FROM live_orders',
  table: { schema: keyspace, name: 'live_orders' },
  pickers: [
    { channel: 'scylladb:list-keyspaces', expect: (items) => assert.ok(hasItem(items, keyspace), JSON.stringify(items)) },
  ],
  dbt: false,
  extra: ({ it, run, def, conn, ext, notebook }) => {
    it('server info names ScyllaDB, its version, nodes and shards', async () => {
      const answer = await ext.invoke('scylladb:server-info', conn);
      assert.equal(answer.ok, true, answer.error);
      const { info } = answer;
      assert.equal(info.scylla, true);
      assert.match(info.version, /^\d+\.\d+/);
      assert.ok(info.nodes.length >= 1);
      assert.ok(info.shardTotal === null || info.shardTotal >= 1);
      assert.match(info.summary, /ScyllaDB \d+\.\d+/);
      console.log(info.summary);
    });

    it('the Data tree shows the secondary index and the materialized view', async () => {
      const { tables } = await def.extractSchema(conn);
      const mine = tables.filter((t) => t.schema === keyspace);
      const orders = mine.find((t) => t.name === 'live_orders');
      assert.equal(orders.columns.find((c) => c.name === 'ordered').typeName, 'date · index live_orders_by_day');
      assert.equal(orders.columns[0].name, 'id');
      assert.equal(orders.columns[0].primaryKey, true);
      const view = mine.find((t) => t.name === 'live_orders_by_customer');
      assert.equal(view && view.type, 'VIEW');
      assert.deepEqual(view.columns.slice(0, 2).map((c) => c.name), ['customer', 'id']);
      const indexView = mine.find((t) => t.name === 'live_orders_by_day_index');
      assert.equal(indexView && indexView.type, 'VIEW');
      const hidden = await def.extractSchema({ ...conn, showIndexViews: false });
      assert.ok(!hidden.tables.some((t) => t.name === 'live_orders_by_day_index'));
    });

    it('queries through the secondary index and the view', async () => {
      const byDay = await run("SELECT customer FROM live_orders WHERE ordered = '2026-02-03'");
      assert.equal(byDay.success, true, byDay.error);
      assert.deepEqual(byDay.data, [{ customer: 'linus' }]);
      // A view is built in the background: give it a few seconds.
      let byCustomer;
      for (let i = 0; i < 20; i += 1) {
        byCustomer = await run("SELECT id, amount FROM live_orders_by_customer WHERE customer = 'ada'");
        if (byCustomer.success && byCustomer.data.length) break;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      assert.equal(byCustomer.success, true, byCustomer.error);
      assert.deepEqual(byCustomer.data, [{ id: 1, amount: '12.50' }]);
    });

    it('a notebook cell with ALLOW FILTERING gets its cap before it', async () => {
      const capped = await run(notebook("SELECT id FROM live_orders WHERE customer = 'ada' ALLOW FILTERING", 1));
      assert.equal(capped.success, true, capped.error);
      assert.deepEqual(capped.data, [{ id: 1 }]);
    });

    it('DESCRIBE TABLE runs on the server and comes back as a row', async () => {
      const answer = await run(`DESCRIBE TABLE ${keyspace}.live_orders`);
      assert.equal(answer.success, true, answer.error);
      assert.ok(answer.fields.some((f) => f.name === 'create_statement'));
      assert.ok(answer.data.some((row) => /CREATE TABLE/.test(row.create_statement)));
    });

    it('Stop answers at once and the connection keeps working', async () => {
      let cancel = null;
      const started = Date.now();
      const running = def.query(conn, `SELECT * FROM ${keyspace}.live_orders`, { onCancelable: (fn) => (cancel = fn) });
      assert.equal(typeof cancel, 'function');
      await cancel();
      assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
      assert.ok(Date.now() - started < 2000, 'took too long');
      const after = await run('SELECT count(*) AS n FROM live_orders');
      assert.equal(after.success, true, after.error);
      assert.equal(after.data[0].n, 2);
    });
  },
  teardown: [
    `DROP MATERIALIZED VIEW IF EXISTS ${keyspace}.live_orders_by_customer`,
    `DROP INDEX IF EXISTS ${keyspace}.live_orders_by_day`,
    `DROP TABLE IF EXISTS ${keyspace}.live_orders`,
  ],
});
