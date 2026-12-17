// Live tests against a real openGauss server (the openGauss Docker image, see
// scripts/live/README.md, or a self-managed install). Not part of `npm test`:
// run `npm run test:live` at the repository root. Skipped unless
// OPENGAUSS_HOST is set and the server answers.
//
//   OPENGAUSS_HOST / _PORT / _USER / _PASSWORD / _DATABASE / _SSLMODE
//   OPENGAUSS_LOGINS     more users to log in with, "user:password;user:password"
//                        (for instance one stored as sm3, one stored as sha256
//                        behind an md5 line of pg_hba.conf)
//   OPENGAUSS_DBT_USER / OPENGAUSS_DBT_PASSWORD
//                        the user for `dbt debug` (dbt's driver psycopg2 needs a
//                        password stored as md5 too); the main user if unset
//   OPENGAUSS_DBT        the dbt program of a virtualenv with dbt-postgres
const assert = require('node:assert/strict');
const net = require('node:net');
const path = require('node:path');
const { suite, hasItem, findDbt, dbtDebug } = require('../../../scripts/live/harness.cjs');

const schema = process.env.OPENGAUSS_SCHEMA || 'studio_live';
const SYSTEM = ['pg_catalog', 'information_schema', 'dbe_perf', 'db4ai', 'blockchain', 'snapshot', 'sqladvisor', 'pkg_service', 'coverage'];

// The first authentication request the server sends for a user, at protocol
// 3.0: 5 md5, 10 SHA256, 11 MD5_SHA256, 13 SM3 (0 none).
const authCode = (conn, user) =>
  new Promise((resolve, reject) => {
    const socket = net.connect(conn.port, conn.host, () => {
      const params = Buffer.from(`user\0${user}\0database\0${conn.database}\0\0`);
      const startup = Buffer.alloc(8 + params.length);
      startup.writeInt32BE(startup.length, 0);
      startup.writeInt32BE(3 << 16, 4);
      params.copy(startup, 8);
      socket.write(startup);
    });
    socket.setTimeout(10000, () => {
      socket.destroy();
      reject(new Error('no answer'));
    });
    socket.once('data', (data) => {
      socket.destroy();
      resolve(String.fromCharCode(data[0]) === 'R' ? data.readInt32BE(5) : `${String.fromCharCode(data[0])}: ${data.subarray(5).toString('latin1')}`);
    });
    socket.once('error', reject);
  });

const METHODS = { 0: 'trust', 3: 'password', 5: 'md5', 10: 'sha256', 11: 'md5 (password stored as sha256)', 13: 'sm3' };

suite({
  name: 'openGauss',
  prefix: 'OPENGAUSS',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'opengauss',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 5432),
    username: e.text('USER', 'gaussdb'),
    password: e.text('PASSWORD', ''),
    database: e.text('DATABASE', 'postgres'),
    schema,
    sslmode: e.text('SSLMODE', 'disable'),
  }),
  // The schema does not exist yet on a new server.
  setupConn: (conn) => ({ ...conn, schema: 'public' }),
  setup: [
    `CREATE SCHEMA IF NOT EXISTS ${schema}`,
    `DROP VIEW IF EXISTS ${schema}.live_totals`,
    `DROP TABLE IF EXISTS ${schema}.live_orders`,
    `DROP TABLE IF EXISTS ${schema}.live_events`,
    `DROP TABLE IF EXISTS ${schema}.live_sales`,
    `CREATE TABLE ${schema}.live_orders (id BIGINT PRIMARY KEY, customer TEXT, amount NUMERIC(10,2), ordered DATE)`,
    `INSERT INTO ${schema}.live_orders VALUES (1, 'ada', 12.50, '2026-01-02'), (9007199254740993, 'linus', 7.25, '2026-02-03')`,
    `CREATE VIEW ${schema}.live_totals AS SELECT customer, sum(amount) AS total FROM ${schema}.live_orders GROUP BY customer`,
    // A column-store table and a range-partitioned one.
    `CREATE TABLE ${schema}.live_events (id INT, kind TEXT) WITH (orientation = column)`,
    `INSERT INTO ${schema}.live_events VALUES (1, 'click'), (2, 'view')`,
    `CREATE TABLE ${schema}.live_sales (id INT, sold DATE) PARTITION BY RANGE (sold) (PARTITION p2025 VALUES LESS THAN ('2026-01-01'), PARTITION pmax VALUES LESS THAN (MAXVALUE))`,
  ],
  // Unqualified: the schema is the connection's search path.
  checkSql: 'SELECT id, customer, amount, ordered FROM live_orders ORDER BY customer',
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['id', 'customer', 'amount', 'ordered']);
    assert.equal(rows[0].customer, 'ada');
    assert.equal(rows[0].amount, '12.50');
    // In compatibility mode A (the default) DATE holds a time too.
    assert.match(String(rows[0].ordered), /^2026-01-02( 00:00:00)?$/);
    assert.equal(String(rows[1].id), '9007199254740993');
  },
  notebookSql: 'SELECT customer, total FROM live_totals ORDER BY total DESC',
  expectNotebook: (rows) => {
    assert.deepEqual(rows.map((row) => row.customer), ['ada', 'linus']);
  },
  table: { schema, name: 'live_orders' },
  pickers: [
    {
      channel: 'opengauss:list-schemas',
      expect: (items) => {
        assert.ok(hasItem(items, schema), JSON.stringify(items));
        SYSTEM.forEach((name) => assert.ok(!hasItem(items, name), `${name} listed: ${JSON.stringify(items)}`));
        assert.ok(!items.some((item) => /^dbe_/.test(item)), JSON.stringify(items));
      },
    },
  ],
  // dbt runs with its own user, below.
  dbt: false,
  extra: ({ it, def, conn }) => {
    it('logs in with the authentication the server asks for', async () => {
      const code = await authCode(conn, conn.username);
      assert.ok([0, 3, 5, 10, 11, 13].includes(code), `unexpected answer: ${code}`);
      // Test Connection logged in already; this says how.
      console.log(`# ${conn.username}: ${METHODS[code]}`);
    });

    const logins = String(process.env.OPENGAUSS_LOGINS || '')
      .split(';')
      .map((item) => item.trim())
      .filter(Boolean)
      .map((item) => {
        const at = item.indexOf(':');
        return { user: item.slice(0, at), password: item.slice(at + 1) };
      });
    for (const login of logins) {
      it(`logs in as ${login.user} and runs a query`, async () => {
        const code = await authCode(conn, login.user);
        const other = { ...conn, username: login.user, password: login.password, schema: 'public' };
        assert.equal(await def.test(other), true);
        const result = await def.query(other, 'SELECT current_user AS who', {});
        assert.equal(result.success, true, result.error);
        assert.equal(result.data[0].who, login.user);
        console.log(`# ${login.user}: ${METHODS[code] || code}`);
      });
    }

    it('a wrong password is refused with a clear message', async () => {
      await assert.rejects(def.test({ ...conn, password: `${conn.password}x` }), /Invalid username\/password|authentication failed/);
    });

    it('the Data tree shows column-store and partitioned tables, and no system schemas', async () => {
      const { tables } = await def.extractSchema(conn);
      const find = (name) => tables.find((t) => t.schema === schema && t.name === name);
      assert.equal(find('live_totals').type, 'VIEW');
      const id = find('live_orders').columns.find((c) => c.name === 'id');
      assert.equal(id.primaryKey, true);
      assert.deepEqual(id.columnProperties, []);
      assert.ok(find('live_events').columns[0].columnProperties.some((p) => p.key === 'orientation' && p.value === 'column'));
      assert.ok(find('live_sales').columns[0].columnProperties.some((p) => p.key === 'partitioned' && p.value === 'true'));
      assert.ok(!tables.some((t) => SYSTEM.includes(t.schema) || /^dbe_/.test(t.schema)), 'a system schema is shown');
    });

    it('Stop ends a running statement (pg_cancel_backend with the session id)', async () => {
      let cancel = null;
      const started = Date.now();
      const running = def.query(conn, 'SELECT pg_sleep(20)', { onCancelable: (fn) => (cancel = fn) });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      assert.equal(typeof cancel, 'function');
      await cancel();
      assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
      assert.ok(Date.now() - started < 15000, 'took too long');
      assert.equal((await def.query(conn, 'SELECT count(*) AS n FROM live_orders', {})).data[0].n, '2');
    });

    it('dbt debug passes (dbt-postgres) with the dbt user', async (t) => {
      const dbtSupport = def.integrations['rosetta.dbt'];
      const found = findDbt(dbtSupport.adapterType, 'OPENGAUSS');
      if (!found.dbt) return t.skip(found.reason);
      const dbtConn = {
        ...conn,
        username: process.env.OPENGAUSS_DBT_USER || conn.username,
        password: process.env.OPENGAUSS_DBT_PASSWORD || conn.password,
      };
      const answer = dbtDebug(dbtSupport, dbtConn, found.dbt);
      assert.equal(answer.status, 0, answer.output.split('\n').slice(-40).join('\n'));
      assert.match(answer.output, /All checks passed/);
      return undefined;
    });
  },
  teardown: [
    `DROP VIEW IF EXISTS ${schema}.live_totals`,
    `DROP TABLE IF EXISTS ${schema}.live_orders`,
    `DROP TABLE IF EXISTS ${schema}.live_events`,
    `DROP TABLE IF EXISTS ${schema}.live_sales`,
  ],
});
