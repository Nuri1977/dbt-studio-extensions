// Live tests against a real PolarDB-X (the all-in-one polardbx/polardb-x
// Docker image, a Kubernetes cluster, or a managed instance with
// POLARDBX_SSL=1).
// Not part of `npm test`: run `npm run test:live` at the repository root.
// Skipped unless POLARDBX_HOST is set and the server answers.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const database = process.env.POLARDBX_DATABASE || 'studio_live';

const propertiesOf = (column) => Object.fromEntries((column.columnProperties || []).map((p) => [p.key, p.value]));

const stopAfter = async (def, conn, sql) => {
  let cancel = null;
  const started = Date.now();
  const running = def.query(conn, sql, { onCancelable: (fn) => (cancel = fn) });
  await new Promise((resolve) => setTimeout(resolve, 1500));
  assert.equal(typeof cancel, 'function');
  await cancel();
  const answer = await running;
  assert.ok(Date.now() - started < 15000, 'took too long');
  assert.deepEqual(answer, { success: false, error: 'Query cancelled' });
};

suite({
  name: 'PolarDB-X',
  prefix: 'POLARDBX',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'polardbx',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 8527),
    username: e.text('USER', 'polardbx_root'),
    password: e.text('PASSWORD', ''),
    database,
    ssl: e.flag('SSL'),
    trustServerCertificate: e.flag('TRUST_CERT'),
  }),
  // The check database does not exist yet on a new server.
  setupConn: (conn) => ({ ...conn, database: 'information_schema' }),
  setup: [
    `CREATE DATABASE IF NOT EXISTS ${database} MODE = 'auto'`,
    `DROP VIEW IF EXISTS ${database}.live_totals`,
    `DROP TABLE IF EXISTS ${database}.live_orders`,
    `DROP TABLE IF EXISTS ${database}.live_regions`,
    `CREATE TABLE ${database}.live_orders (id BIGINT PRIMARY KEY, customer VARCHAR(40), amount DECIMAL(10,2), ordered DATE) PARTITION BY KEY(id) PARTITIONS 4`,
    `INSERT INTO ${database}.live_orders VALUES (1, 'ada', 12.50, '2026-01-02'), (9007199254740993, 'linus', 7.25, '2026-02-03')`,
    `CREATE TABLE ${database}.live_regions (code CHAR(2) PRIMARY KEY, name VARCHAR(20)) BROADCAST`,
    `CREATE VIEW ${database}.live_totals AS SELECT customer, sum(amount) AS total FROM ${database}.live_orders GROUP BY customer`,
    // A global index is created from inside its database; the statements
    // of one run share a connection.
    `USE ${database}; CREATE GLOBAL INDEX g_customer ON live_orders(customer) PARTITION BY KEY(customer) PARTITIONS 2`,
  ],
  checkSql: 'SELECT id, customer, amount, ordered FROM live_orders ORDER BY customer',
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['id', 'customer', 'amount', 'ordered']);
    assert.equal(rows[0].customer, 'ada');
    assert.equal(rows[0].amount, '12.50');
    assert.equal(String(rows[1].id), '9007199254740993');
  },
  notebookSql: 'SELECT customer, total FROM live_totals ORDER BY total DESC',
  table: { schema: database, name: 'live_orders' },
  pickers: [{ channel: 'polardbx:list-databases', expect: (items) => assert.ok(hasItem(items, database), JSON.stringify(items)) }],
  extra: ({ it, def, conn, ext, run }) => {
    it('the database picker gives each database its mode', async () => {
      const answer = await ext.invoke('polardbx:list-databases', conn);
      assert.equal(answer.modes[database], 'auto');
    });
    it('the Data tree shows partitioned and broadcast tables, the global index and the view columns', async () => {
      const { tables } = await def.extractSchema(conn);
      const orders = tables.find((t) => t.schema === database && t.name === 'live_orders');
      const regions = tables.find((t) => t.schema === database && t.name === 'live_regions');
      const totals = tables.find((t) => t.schema === database && t.name === 'live_totals');
      const id = propertiesOf(orders.columns.find((c) => c.name === 'id'));
      assert.equal(id.database_mode, 'auto');
      assert.equal(id.polardbx_table, 'partitioned');
      assert.equal(id.partition_by, 'KEY(id), 4 partitions');
      assert.equal(id.partition_key, 'true');
      assert.equal(propertiesOf(orders.columns.find((c) => c.name === 'customer')).global_index, 'g_customer');
      assert.equal(propertiesOf(regions.columns[0]).polardbx_table, 'broadcast');
      assert.equal(totals.type, 'VIEW');
      assert.deepEqual(totals.columns.map((c) => c.name), ['customer', 'total']);
      assert.ok(!tables.some((t) => /^g_customer/.test(t.name)), 'the index table is not listed');
    });
    it('Check server names the versions, nodes and the mode', async () => {
      const answer = await ext.invoke('polardbx:check', conn);
      assert.equal(answer.ok, true, answer.error);
      const lines = answer.result.lines.join('\n');
      assert.match(lines, /PolarDB/);
      assert.match(lines, /Compute nodes: \d/);
      assert.match(lines, /Storage nodes: \d+ data node/);
      assert.match(lines, new RegExp(`Database ${database}: AUTO mode`));
    });
    it('several statements run one by one and show the last result', async () => {
      const answer = await run("SELECT 1 AS a; SELECT 'x;y' AS b; SELECT count(*) AS n FROM live_orders");
      assert.equal(answer.success, true, answer.error);
      assert.equal(String(answer.data[0].n), '2');
    });
    it('Stop ends a running SLEEP()', () => stopAfter(def, conn, 'SELECT SLEEP(20)'));
    it('Stop ends a running distributed join (ERR_USER_CANCELED) and the connection stays usable', async () => {
      await stopAfter(
        def,
        conn,
        'SELECT a.customer, count(*) FROM live_orders a JOIN live_orders b ON a.id <> b.id WHERE SLEEP(5) = 0 GROUP BY a.customer',
      );
      const after = await run('SELECT 1 AS ok');
      assert.equal(after.success, true, after.error);
    });
  },
  teardown: [`DROP VIEW IF EXISTS ${database}.live_totals`, `DROP TABLE IF EXISTS ${database}.live_orders`, `DROP TABLE IF EXISTS ${database}.live_regions`],
});
