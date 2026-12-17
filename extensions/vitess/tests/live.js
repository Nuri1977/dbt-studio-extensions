// Live tests against a real vtgate (vttestserver in Docker, a Vitess
// cluster, or PlanetScale with VITESS_FLAVOR=planetscale).
// Not part of `npm test`: run `npm run test:live` at the repository root.
// Skipped unless VITESS_HOST is set and vtgate answers.
//
// They use a sharded keyspace (VITESS_KEYSPACE, default `demo`) and, for the
// row-limit check, an unsharded one (VITESS_UNSHARDED, default `analytics`).
// Keyspaces cannot be made through SQL, so both must exist: vttestserver
// makes them from KEYSPACES=demo,analytics and NUM_SHARDS=2,1.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const keyspace = process.env.VITESS_KEYSPACE || 'demo';
const unsharded = process.env.VITESS_UNSHARDED || 'analytics';

suite({
  name: 'Vitess',
  prefix: 'VITESS',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'vitess',
    name: 'live',
    flavor: e.text('FLAVOR', 'vitess'),
    host: e.text('HOST'),
    port: e.number('PORT', 3306),
    username: e.text('USER', 'root'),
    password: e.text('PASSWORD', ''),
    keyspace,
    tabletType: 'primary',
    workload: 'oltp',
    queryTimeoutMs: 0,
    ssl: e.flag('SSL'),
    trustServerCertificate: e.flag('TRUST_CERT'),
  }),
  // A table sharded by a hash vindex on id. Errors are ignored so that a
  // run after an interrupted one starts clean (the vschema entry may be
  // missing); the checks below find anything that really went wrong.
  ignoreSetupErrors: true,
  setup: [
    `DROP TABLE IF EXISTS ${keyspace}.live_orders`,
    `ALTER VSCHEMA DROP TABLE ${keyspace}.live_orders`,
    `CREATE TABLE ${keyspace}.live_orders (id BIGINT NOT NULL PRIMARY KEY, customer VARCHAR(40), amount DECIMAL(10,2), ordered DATE)`,
    `ALTER VSCHEMA ON ${keyspace}.live_orders ADD VINDEX hash(id) USING hash`,
    `INSERT INTO ${keyspace}.live_orders (id, customer, amount, ordered) VALUES (1, 'ada', 12.50, '2026-01-02'), (2, 'grace', 3.10, '2026-01-05'), (9007199254740993, 'linus', 7.25, '2026-02-03')`,
    `DROP TABLE IF EXISTS ${unsharded}.live_digits`,
    `CREATE TABLE ${unsharded}.live_digits (d INT PRIMARY KEY)`,
    `INSERT INTO ${unsharded}.live_digits (d) VALUES (0), (1), (2), (3), (4), (5), (6), (7), (8), (9), (10)`,
  ],
  checkSql: 'SELECT id, customer, amount, ordered FROM live_orders ORDER BY customer',
  expect: (rows, result) => {
    assert.equal(rows.length, 3);
    assert.deepEqual(result.fields.map((f) => f.name), ['id', 'customer', 'amount', 'ordered']);
    assert.equal(rows[0].customer, 'ada');
    assert.equal(rows[0].amount, '12.50');
    assert.equal(rows[0].ordered, '2026-01-02');
    assert.equal(String(rows[2].id), '9007199254740993');
  },
  // A scatter aggregate over both shards.
  notebookSql: 'SELECT customer, sum(amount) AS total FROM live_orders GROUP BY customer ORDER BY total DESC',
  expectNotebook: (rows) => {
    assert.deepEqual(rows.map((r) => r.customer), ['ada', 'linus', 'grace']);
  },
  table: { schema: keyspace, name: 'live_orders' },
  pickers: [
    {
      channel: 'vitess:list-keyspaces',
      expect: (items) => {
        assert.ok(hasItem(items, keyspace), JSON.stringify(items));
        const found = items.find((item) => item.name === keyspace);
        assert.equal(found.sharded, true);
        assert.ok(found.shards.length > 1, JSON.stringify(found));
      },
    },
  ],
  extra: ({ it, def, conn, ext }) => {
    it('the Data tree shows the primary vindex of a sharded table, under the keyspace name', async () => {
      const { tables } = await def.extractSchema(conn);
      assert.ok(!tables.some((t) => /^vt_/.test(t.schema)), 'a shard database name leaked');
      const orders = tables.find((t) => t.schema === keyspace && t.name === 'live_orders');
      const id = orders.columns.find((c) => c.name === 'id');
      assert.equal(id.primaryKey, true);
      assert.deepEqual(id.columnProperties, [{ key: 'primary_vindex', value: 'hash (hash)' }]);
    });

    it('the topology panel lists the shards and their tablets', async () => {
      const answer = await ext.invoke('vitess:topology', conn);
      assert.equal(answer.ok, true, answer.error);
      const found = answer.topology.keyspaces.find((k) => k.name === keyspace);
      assert.ok(found.shards.length > 1);
      assert.match(String(answer.topology.version), /Vitess/i);
      if (answer.topology.tabletsListed) assert.ok(found.tablets.some((t) => t.type === 'primary'));
    });

    it('tablet type replica reads through keyspace@replica and refuses writes', async () => {
      const replica = { ...conn, tabletType: 'replica' };
      const target = await def.query(replica, 'SHOW VITESS_TARGET', {});
      assert.equal(target.success, true, target.error);
      assert.equal(Object.values(target.data[0])[0], `${keyspace}@replica`);
      const read = await def.query(replica, 'SELECT count(*) AS n FROM live_orders', {});
      assert.equal(read.success, true, read.error);
      assert.equal(String(read.data[0].n), '3');
      const write = await def.query(replica, "INSERT INTO live_orders (id, customer) VALUES (5, 'x')", {});
      assert.equal(write.success, false);
      assert.match(write.error, /primary/);
    });

    it("OLTP stops at the tablet's row limit with advice; OLAP streams the whole result", async () => {
      const big = 'SELECT a.d FROM live_digits a, live_digits b, live_digits c, live_digits d';
      const oltp = await def.query({ ...conn, keyspace: unsharded }, big, {});
      assert.equal(oltp.success, false);
      assert.match(oltp.error, /Row count exceeded/);
      assert.match(oltp.error, /OLAP/);
      const olap = await def.query({ ...conn, keyspace: unsharded, workload: 'olap' }, big, {});
      assert.equal(olap.success, true, olap.error);
      assert.equal(olap.data.length, 14641);
    });

    it('the query timeout ends a long statement on the tablet', async () => {
      const started = Date.now();
      const answer = await def.query({ ...conn, queryTimeoutMs: 1000 }, 'SELECT SLEEP(10) FROM live_orders WHERE id = 1', {});
      assert.equal(answer.success, false);
      assert.match(answer.error, /query timeout/);
      assert.ok(Date.now() - started < 8000, 'took too long');
    });

    it('Stop ends a running statement (KILL QUERY, or closing the connection where vtgate refuses KILL)', async () => {
      let cancel = null;
      const started = Date.now();
      const running = def.query(conn, 'SELECT SLEEP(20) FROM live_orders WHERE id = 1', { onCancelable: (fn) => (cancel = fn) });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      assert.equal(typeof cancel, 'function');
      await cancel();
      const answer = await running;
      assert.ok(Date.now() - started < 15000, 'took too long');
      assert.equal(answer.success, false);
      assert.match(answer.error, /^Query cancelled/);
      // Which way it went, for the record.
      process.stdout.write(`# Stop: ${answer.error === 'Query cancelled' ? 'KILL QUERY accepted' : 'KILL refused, connection closed'}\n`);
      const after = await def.query(conn, 'SELECT count(*) AS n FROM live_orders', {});
      assert.equal(after.success, true, after.error);
    });
  },
  teardown: [
    `DROP TABLE IF EXISTS ${keyspace}.live_orders`,
    `ALTER VSCHEMA DROP TABLE ${keyspace}.live_orders`,
    `DROP TABLE IF EXISTS ${unsharded}.live_digits`,
  ],
});
