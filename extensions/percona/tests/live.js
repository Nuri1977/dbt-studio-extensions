// Live tests against a real Percona Server for MySQL (the Docker image or a
// self-managed server). Not part of `npm test`: run `npm run test:live` at the
// repository root. Skipped unless PERCONA_HOST is set and the server answers.
//
// The Percona checks (MyRocks, keyring encryption, masking functions, user
// statistics) need a server where those features are on; each one is
// skipped with its reason when Check server reports the feature off.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const database = process.env.PERCONA_DATABASE || 'studio_live';

suite({
  name: 'Percona Server',
  prefix: 'PERCONA',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'percona',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 3306),
    username: e.text('USER', 'root'),
    password: e.text('PASSWORD', ''),
    database,
    ssl: e.flag('SSL'),
    trustServerCertificate: e.flag('TRUST_CERT'),
    allowPublicKeyRetrieval: e.flag('PUBLIC_KEY_RETRIEVAL'),
  }),
  // The check database does not exist yet on a new server.
  setupConn: (conn) => ({ ...conn, database: 'information_schema' }),
  setup: [
    `CREATE DATABASE IF NOT EXISTS ${database}`,
    `DROP VIEW IF EXISTS ${database}.live_totals`,
    `DROP TABLE IF EXISTS ${database}.live_orders`,
    `CREATE TABLE ${database}.live_orders (id BIGINT PRIMARY KEY, customer VARCHAR(40), amount DECIMAL(10,2), ordered DATE, note TEXT COLUMN_FORMAT COMPRESSED)`,
    `INSERT INTO ${database}.live_orders VALUES (1, 'ada', 12.50, '2026-01-02', 'first order'), (9007199254740993, 'linus', 7.25, '2026-02-03', NULL)`,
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
  expectNotebook: (rows) => {
    assert.deepEqual(rows.map((row) => row.customer), ['ada', 'linus']);
  },
  table: { schema: database, name: 'live_orders' },
  pickers: [{ channel: 'percona:list-databases', expect: (items) => assert.ok(hasItem(items, database), JSON.stringify(items)) }],
  extra: ({ it, run, def, conn, ext }) => {
    let info = null;
    const serverInfo = async () => {
      if (!info) {
        const answer = await ext.invoke('percona:server-info', conn);
        assert.equal(answer.ok, true, answer.error);
        info = answer.info;
      }
      return info;
    };

    it('Check server reports Percona Server and its features', async () => {
      const found = await serverInfo();
      assert.equal(found.percona, true, found.comment);
      assert.match(found.version, /^8\./);
      ['threadPool', 'userstat', 'audit', 'masking', 'keyring', 'myrocks', 'performanceSchema'].forEach((part) =>
        assert.ok(part in found, part),
      );
    });

    it('Stop ends a running statement (KILL QUERY)', async () => {
      let cancel = null;
      const started = Date.now();
      const running = def.query(conn, 'SELECT SLEEP(20)', { onCancelable: (fn) => (cancel = fn) });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      assert.equal(typeof cancel, 'function');
      await cancel();
      const answer = await running;
      assert.ok(Date.now() - started < 15000, 'took too long');
      assert.deepEqual(answer, { success: false, error: 'Query cancelled' });
      // The connection keeps working.
      assert.equal(String((await run('SELECT 1 AS one')).data[0].one), '1');
    });

    it('the Data tree marks the compressed column', async () => {
      const { tables } = await def.extractSchema(conn);
      const table = tables.find((t) => t.schema === database && t.name === 'live_orders');
      const note = table.columns.find((c) => c.name === 'note');
      assert.deepEqual(note.columnProperties, [{ key: 'compressed', value: 'true' }]);
      assert.deepEqual(table.columns.find((c) => c.name === 'customer').columnProperties, []);
    });

    it('the Data tree marks a MyRocks table', async (t) => {
      if (!(await serverInfo()).myrocks) return t.skip('MyRocks is not installed on this server');
      const created = await run(`CREATE TABLE IF NOT EXISTS ${database}.live_rocks (id INT PRIMARY KEY, v VARCHAR(10)) ENGINE=ROCKSDB`);
      assert.equal(created.success, true, created.error);
      const { tables } = await def.extractSchema(conn);
      const table = tables.find((x) => x.schema === database && x.name === 'live_rocks');
      assert.deepEqual(table.columns[0].columnProperties, [{ key: 'engine', value: 'MyRocks' }]);
    });

    it('the Data tree marks a table encrypted with the keyring', async (t) => {
      const keyring = (await serverInfo()).keyring;
      if (!keyring || !keyring.length) return t.skip('no keyring is loaded');
      const created = await run(`CREATE TABLE IF NOT EXISTS ${database}.live_secret (id INT PRIMARY KEY, v VARCHAR(10)) ENCRYPTION='Y'`);
      assert.equal(created.success, true, created.error);
      const { tables } = await def.extractSchema(conn);
      const table = tables.find((x) => x.schema === database && x.name === 'live_secret');
      assert.deepEqual(table.columns[0].columnProperties, [{ key: 'encrypted', value: 'true' }]);
    });

    it('data masking functions run in the SQL editor', async (t) => {
      if (!(await serverInfo()).masking) return t.skip('the data masking component is not installed');
      const result = await run("SELECT mask_inner('4111111111111111', 4, 4) AS masked");
      assert.equal(result.success, true, result.error);
      assert.equal(result.data[0].masked, '4111XXXXXXXX1111');
    });

    it('SHOW USER_STATISTICS answers when userstat is on', async (t) => {
      if (!(await serverInfo()).userstat) return t.skip('userstat is off');
      const result = await run('SHOW USER_STATISTICS');
      assert.equal(result.success, true, result.error);
      assert.ok(result.fields.some((f) => f.name === 'Total_connections'));
      assert.ok(result.data.length > 0);
    });
  },
  teardown: [
    `DROP VIEW IF EXISTS ${database}.live_totals`,
    `DROP TABLE IF EXISTS ${database}.live_orders`,
    `DROP TABLE IF EXISTS ${database}.live_rocks`,
    `DROP TABLE IF EXISTS ${database}.live_secret`,
  ],
});
