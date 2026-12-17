// Live tests against a real MatrixOne (the matrixorigin/matrixone Docker
// image, a self-managed cluster, or MatrixOne Cloud with MATRIXONE_SSL=1).
// Not part of `npm test`: run `npm run test:live` at the repository root.
// Skipped unless MATRIXONE_HOST is set and the server answers.
// MATRIXONE_ACCOUNT_CHECK=1 also creates a throwaway account
// (studio_live_acc) to sign in as account:user, and drops it again; that
// needs a sys-account user such as root.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const database = process.env.MATRIXONE_DATABASE || 'studio_live';

suite({
  name: 'MatrixOne',
  prefix: 'MATRIXONE',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'matrixone',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 6001),
    account: e.text('ACCOUNT', ''),
    username: e.text('USER', 'root'),
    role: e.text('ROLE', ''),
    password: e.text('PASSWORD', '111'),
    database,
    ssl: e.flag('SSL'),
    trustServerCertificate: e.flag('TRUST_CERT'),
  }),
  // The check database does not exist yet on a new server.
  setupConn: (conn) => ({ ...conn, database: 'information_schema' }),
  setup: [
    `CREATE DATABASE IF NOT EXISTS ${database}`,
    `DROP VIEW IF EXISTS ${database}.live_totals`,
    `DROP TABLE IF EXISTS ${database}.live_orders`,
    `DROP TABLE IF EXISTS ${database}.live_files`,
    `CREATE TABLE ${database}.live_orders (id BIGINT PRIMARY KEY, customer VARCHAR(40), amount DECIMAL(10,2), ordered DATE, emb VECF32(3))`,
    `INSERT INTO ${database}.live_orders VALUES (1, 'ada', 12.50, '2026-01-02', '[1,0,0]'), (9007199254740993, 'linus', 7.25, '2026-02-03', '[0,1,0]')`,
    `CREATE VIEW ${database}.live_totals AS SELECT customer, sum(amount) AS total FROM ${database}.live_orders GROUP BY customer`,
    // An external table: rows read in place from a file (none needed to list it).
    `CREATE EXTERNAL TABLE ${database}.live_files (line VARCHAR(200)) INFILE{'filepath'='/tmp/studio_live_none.csv'} FIELDS TERMINATED BY ','`,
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
  expectNotebook: (rows) => assert.deepEqual(rows.map((r) => r.customer), ['ada', 'linus']),
  table: { schema: database, name: 'live_orders' },
  pickers: [{ channel: 'matrixone:list-databases', expect: (items) => assert.ok(hasItem(items, database), JSON.stringify(items)) }],
  extra: ({ it, run, def, conn, ext, e }) => {
    it('vector search: l2_distance orders the nearest row first', async () => {
      const result = await run(`SELECT customer, l2_distance(emb, '[0.9,0.1,0]') AS d FROM live_orders ORDER BY d LIMIT 1`);
      assert.equal(result.success, true, result.error);
      assert.equal(result.data[0].customer, 'ada');
    });

    it('Data tree: vector column type, external table kind, no hidden columns', async () => {
      const { tables } = await def.extractSchema(conn);
      const orders = tables.find((t) => t.schema === database && t.name === 'live_orders');
      assert.equal(orders.columns.find((c) => c.name === 'emb').typeName, 'vecf32(3)');
      assert.equal(orders.columns.find((c) => c.name === 'id').primaryKey, true);
      const files = tables.find((t) => t.schema === database && t.name === 'live_files');
      assert.ok(files, 'external table missing');
      assert.equal(files.type, 'EXTERNAL TABLE');
      assert.deepEqual(files.columns.map((c) => c.name), ['line']);
      assert.equal(tables.find((t) => t.name === 'live_totals').type, 'VIEW');
    });

    it('Check account names the version, account, user and role', async () => {
      const answer = await ext.invoke('matrixone:server-info', conn);
      assert.equal(answer.ok, true, answer.error);
      assert.match(answer.info.version, /MatrixOne/);
      assert.match(answer.info.release, /^v\d/);
      assert.ok(answer.info.account, 'no account');
      assert.ok(answer.info.role, 'no role');
      assert.ok(Array.isArray(answer.info.snapshots), 'snapshots not listed');
    });

    it('Stop ends a running statement', async () => {
      let cancel = null;
      const started = Date.now();
      const running = def.query(conn, 'SELECT SLEEP(20)', { onCancelable: (fn) => (cancel = fn) });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      assert.equal(typeof cancel, 'function');
      await cancel();
      const answer = await running;
      assert.ok(Date.now() - started < 15000, 'took too long');
      assert.equal(answer.success, false);
      assert.equal(answer.error, 'Query cancelled');
      // The connection is still usable afterwards.
      const next = await def.query(conn, 'SELECT 1 AS ok');
      assert.equal(next.success, true, next.error);
    });

    it('signs in to another account as account:user', async (t) => {
      if (!e.flag('ACCOUNT_CHECK')) return t.skip('MATRIXONE_ACCOUNT_CHECK is not set');
      const admin = { ...conn, database: 'information_schema' };
      const created = await def.query(admin, "CREATE ACCOUNT IF NOT EXISTS studio_live_acc ADMIN_NAME 'admin' IDENTIFIED BY 'studio_live_pw'");
      assert.equal(created.success, true, created.error);
      try {
        const tenant = { ...conn, account: 'studio_live_acc', username: 'admin', role: '', password: 'studio_live_pw', database: 'information_schema' };
        assert.equal(await def.test(tenant), true);
        const answer = await ext.invoke('matrixone:server-info', tenant);
        assert.equal(answer.ok, true, answer.error);
        assert.equal(answer.info.account, 'studio_live_acc');
        assert.equal(answer.info.user, 'admin');
        const withRole = await ext.invoke('matrixone:server-info', { ...tenant, role: 'accountadmin' });
        assert.equal(withRole.ok, true, withRole.error);
        assert.equal(withRole.info.role, 'accountadmin');
        const wrong = await def.query({ ...tenant, account: 'studio_live_none' }, 'SELECT 1');
        assert.equal(wrong.success, false);
        assert.match(wrong.error, /account:user/);
      } finally {
        await def.query(admin, 'DROP ACCOUNT IF EXISTS studio_live_acc');
      }
    });
  },
  teardown: [
    `DROP VIEW IF EXISTS ${database}.live_totals`,
    `DROP TABLE IF EXISTS ${database}.live_orders`,
    `DROP TABLE IF EXISTS ${database}.live_files`,
    `DROP DATABASE IF EXISTS ${database}`,
  ],
});
