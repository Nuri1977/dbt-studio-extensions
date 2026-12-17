// Live tests against a real Arrow Flight SQL server: GizmoSQL with DuckDB
// (see scripts/live/compose.yml, profile flightsql), plaintext gRPC with a
// user name and password. Not part of `npm test`: run `npm run test:live` at
// the repository root. Skipped unless FLIGHTSQL_HOST is set and the server
// answers. With FLIGHTSQL_TLS_PORT, TLS is checked against a second GizmoSQL
// with its generated certificate (and FLIGHTSQL_TLS_CA, the CA file that
// signed it). `dbt debug` and `dbt run`
// run when a dbt with dbt-gizmosql is on PATH (or LIVE_DBT / FLIGHTSQL_DBT).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { suite, hasItem, findDbt, toYaml } = require('../../../scripts/live/harness.cjs');
const flight = require('../flight.js');

const schema = (process.env.FLIGHTSQL_SCHEMA || 'studio_live').toLowerCase();

// DuckDB computes this for several seconds: a sum over 40 billion pairs.
const SLOW_SQL = 'SELECT sum(a.range * b.range) AS n FROM range(200000) a, range(200000) b';

suite({
  name: 'Arrow Flight SQL',
  prefix: 'FLIGHTSQL',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'flightsql',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 31337),
    tls: e.flag('TLS'),
    skipVerify: e.flag('SKIP_VERIFY'),
    authType: 'password',
    username: e.text('USER', 'gizmosql_username'),
    password: e.text('PASSWORD', ''),
    catalog: e.text('CATALOG', ''),
    schema,
  }),
  // The schema does not exist yet.
  setupConn: (conn) => ({ ...conn, schema: '' }),
  setup: [
    `CREATE SCHEMA IF NOT EXISTS ${schema}`,
    `DROP VIEW IF EXISTS ${schema}.live_totals`,
    `DROP TABLE IF EXISTS ${schema}.live_lines`,
    `DROP TABLE IF EXISTS ${schema}.live_orders`,
    `CREATE TABLE ${schema}.live_orders (id BIGINT PRIMARY KEY, customer VARCHAR NOT NULL, amount DECIMAL(10,2), ordered DATE, seen TIMESTAMP, note VARCHAR, paid BOOLEAN, tags INTEGER[], code BLOB)`,
    `INSERT INTO ${schema}.live_orders VALUES
       (1, 'ada', 12.50, DATE '2026-01-02', TIMESTAMP '2026-01-02 03:04:05.123456', 'first; with a semicolon', TRUE, [1, 2], '\\xCA\\xFE'::BLOB),
       (9007199254740993, 'linus', 7.25, DATE '2026-02-03', NULL, NULL, FALSE, [], NULL)`,
    `CREATE VIEW ${schema}.live_totals AS SELECT customer, SUM(amount) AS total FROM ${schema}.live_orders GROUP BY customer`,
    `CREATE TABLE ${schema}.live_lines (line INTEGER PRIMARY KEY, order_id BIGINT, item VARCHAR)`,
    `INSERT INTO ${schema}.live_lines VALUES (1, 1, 'pen'), (2, 1, 'ink'), (3, 9007199254740993, 'pad')`,
  ],
  // Unqualified: the connection's schema is a session option.
  checkSql: 'SELECT id, customer, amount, ordered, seen FROM live_orders ORDER BY customer',
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['id', 'customer', 'amount', 'ordered', 'seen']);
    assert.deepEqual(rows[0], { id: 1, customer: 'ada', amount: '12.50', ordered: '2026-01-02', seen: '2026-01-02 03:04:05.123456' });
    assert.equal(rows[1].id, '9007199254740993');
    assert.equal(rows[1].seen, null);
  },
  notebookSql: 'SELECT customer, total FROM live_totals ORDER BY total DESC',
  expectNotebook: (rows) => {
    assert.deepEqual(rows, [
      { customer: 'ada', total: '12.50' },
      { customer: 'linus', total: '7.25' },
    ]);
  },
  table: { schema, name: 'live_orders' },
  pickers: [
    {
      channel: 'flightsql:list-catalogs',
      expect: (items) => {
        assert.ok(items.length > 0, JSON.stringify(items));
        ['system', 'temp', '_gizmosql_system'].forEach((name) => assert.ok(!hasItem(items, name), `${name} listed: ${JSON.stringify(items)}`));
      },
    },
    {
      channel: 'flightsql:list-schemas',
      args: (conn) => [conn, conn.catalog],
      expect: (items) => {
        assert.ok(hasItem(items, schema), JSON.stringify(items));
        assert.ok(hasItem(items, 'main'), JSON.stringify(items));
        ['information_schema', 'pg_catalog'].forEach((name) => assert.ok(!hasItem(items, name), `${name} listed: ${JSON.stringify(items)}`));
      },
    },
  ],
  extra: ({ it, def, conn, e }) => {
    it('Arrow types come back as text where JSON would lose them', async () => {
      const result = await def.query(conn, 'SELECT note, paid, tags, code, CAST(9007199254740993 AS HUGEINT) AS huge FROM live_orders WHERE id = 1', {});
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data, [{ note: 'first; with a semicolon', paid: true, tags: '[1,2]', code: '\\xcafe', huge: '9007199254740993' }]);
    });

    it('several statements run in order on one session (a ; inside a string is kept); updates answer a row count', async () => {
      const result = await def.query(conn, "UPDATE live_lines SET item = 'pen;cil' WHERE item = 'pen'; SELECT item FROM live_lines ORDER BY line;", {});
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data.map((row) => row.item), ['pen;cil', 'ink', 'pad']);
      const update = await def.query(conn, "UPDATE live_lines SET item = 'pen' WHERE item = 'pen;cil'", {});
      assert.deepEqual(update, { success: true, data: [], fields: [], rowCount: 1 });
      const temp = await def.query(conn, 'CREATE TEMP TABLE live_scratch AS SELECT 42 AS x; SELECT x FROM live_scratch', {});
      assert.deepEqual(temp.data, [{ x: 42 }]);
    });

    it('the row cap: at most 10000 rows of a big result, and the notebook cap', async () => {
      const big = await def.query(conn, 'SELECT range AS n FROM range(50000)', {});
      assert.equal(big.success, true, big.error);
      assert.equal(big.data.length, 10000);
      const cell = await def.query(conn, 'SELECT * FROM (\nSELECT range AS n FROM range(50000) ORDER BY n DESC\n) AS rs_result LIMIT 3', {});
      assert.deepEqual(cell.data.map((row) => row.n), [49999, 49998, 49997]);
    });

    it('the Data tree has keys, the view and no system schemas', async () => {
      const { tables } = await def.extractSchema(conn);
      const find = (name) => tables.find((t) => t.schema === schema && t.name === name);
      const orders = find('live_orders');
      assert.deepEqual(
        orders.columns.map((c) => [c.name, c.typeName]),
        [
          ['id', 'BIGINT'],
          ['customer', 'VARCHAR'],
          ['amount', 'DECIMAL(10,2)'],
          ['ordered', 'DATE'],
          ['seen', 'TIMESTAMP'],
          ['note', 'VARCHAR'],
          ['paid', 'BOOLEAN'],
          ['tags', 'INTEGER[]'],
          ['code', 'BLOB'],
        ],
      );
      assert.equal(orders.columns[0].primaryKey, true);
      assert.equal(orders.columns[1].nullable, false);
      assert.equal(find('live_lines').columns[0].primaryKey, true);
      assert.equal(find('live_totals').type, 'VIEW');
      assert.ok(!tables.some((t) => /^(information_schema|pg_catalog)$/.test(t.schema)), 'a system schema is shown');
    });

    it('Stop answers at once and the next query works', async () => {
      let cancel = null;
      const started = Date.now();
      const running = def.query(conn, SLOW_SQL, { onCancelable: (fn) => (cancel = fn) });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      assert.equal(typeof cancel, 'function');
      await cancel();
      assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
      assert.ok(Date.now() - started < 5000, 'took too long');
      const next = await def.query(conn, 'SELECT 1 AS one', {});
      assert.deepEqual(next.data, [{ one: 1 }]);
      assert.ok(Date.now() - started < 8000, 'the server went on with the cancelled query');
    });

    it('the query timeout cancels a long statement', async () => {
      const started = Date.now();
      const result = await def.query({ ...conn, queryTimeout: 2 }, SLOW_SQL, {});
      assert.equal(result.success, false);
      assert.match(result.error, /DEADLINE_EXCEEDED/);
      assert.match(result.error, /query timeout \(2 s\) ended it/);
      assert.ok(Date.now() - started < 8000, 'took too long');
    });

    it('a bearer token signs in too', async () => {
      const client = new flight.FlightSqlClient({ host: conn.host, port: conn.port, tls: conn.tls, skipVerify: conn.skipVerify, authType: 'password', username: conn.username, password: conn.password });
      await client.open();
      const token = String(client.bearer || '').replace(/^Bearer /, '');
      client.close();
      assert.ok(token, 'no bearer token from the Handshake');
      const viaToken = { ...conn, authType: 'token', token, username: '', password: '' };
      assert.equal(await def.test(viaToken), true);
      const result = await def.query(viaToken, 'SELECT count(*) AS n FROM live_orders', {});
      assert.deepEqual(result.data, [{ n: 2 }]);
    });

    it('a wrong password, a missing catalog and a wrong port say so', async () => {
      await assert.rejects(def.test({ ...conn, password: `${conn.password}-wrong` }), /UNAUTHENTICATED[\s\S]*Check the user name and password/);
      await assert.rejects(def.test({ ...conn, catalog: 'studio_live_missing' }), /refused the catalog or schema/);
      await assert.rejects(def.test({ ...conn, port: 1 }), /UNAVAILABLE[\s\S]*Is the Flight SQL server running/);
      await assert.rejects(def.test({ ...conn, tls: true }), /turn TLS off/);
    });

    const tlsPort = e.number('TLS_PORT', 0);
    if (tlsPort) {
      it('TLS: refused without trust, works with Skip certificate verification', async () => {
        const secure = { ...conn, port: tlsPort, tls: true, schema: '' };
        await assert.rejects(def.test(secure), /certificate[\s\S]*Skip certificate verification/i);
        assert.equal(await def.test({ ...secure, skipVerify: true }), true);
        const result = await def.query({ ...secure, skipVerify: true }, 'SELECT 7 AS seven', {});
        assert.deepEqual(result.data, [{ seven: 7 }]);
        await assert.rejects(def.test({ ...secure, tls: false }), /turn TLS on|UNAVAILABLE/);
        // The CA that signed the server's certificate (GizmoSQL's
        // tls/root-ca.pem), as a file.
        const ca = e.text('TLS_CA', '');
        if (ca) assert.equal(await def.test({ ...secure, caFile: ca }), true);
      });
    }

    it('dbt run builds a model with the profile the extension writes', async (t) => {
      const support = def.integrations['rosetta.dbt'];
      const found = findDbt(support.adapterType, 'FLIGHTSQL');
      if (!found.dbt) return t.skip(found.reason);
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-live-dbt-run-'));
      try {
        const output = support.toProfileOutput(conn, { env: (field) => `{{ env_var('db-${field}-live') }}` });
        fs.writeFileSync(path.join(dir, 'dbt_project.yml'), 'name: live_run\nversion: "1.0.0"\nprofile: live_run\nconfig-version: 2\n');
        fs.writeFileSync(path.join(dir, 'profiles.yml'), `live_run:\n  target: live\n  outputs:\n    live:\n${toYaml(output, '      ')}\n`);
        fs.mkdirSync(path.join(dir, 'models'));
        fs.writeFileSync(
          path.join(dir, 'models', 'live_customer_totals.sql'),
          "{{ config(materialized='table') }}\nselect customer, sum(amount) as total, count(*) as orders\nfrom {{ target.schema }}.live_orders\ngroup by customer\n",
        );
        const env = { ...process.env, DBT_SEND_ANONYMOUS_USAGE_STATS: 'false', 'db-user-live': conn.username, 'db-password-live': conn.password };
        const run = spawnSync(found.dbt, ['run', '--project-dir', dir, '--profiles-dir', dir, '--no-use-colors'], { cwd: dir, env, encoding: 'utf8', timeout: 300000 });
        const text = `${run.stdout || ''}${run.stderr || ''}`;
        assert.equal(run.status, 0, text.split('\n').slice(-40).join('\n'));
        assert.match(text, /Completed successfully/);
        const built = await def.query(conn, 'SELECT customer, total, orders FROM live_customer_totals ORDER BY customer', {});
        assert.deepEqual(built.data, [
          { customer: 'ada', total: '12.50', orders: 1 },
          { customer: 'linus', total: '7.25', orders: 1 },
        ]);
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });
  },
  teardown: [`DROP TABLE IF EXISTS ${schema}.live_customer_totals`, `DROP SCHEMA IF EXISTS ${schema} CASCADE`],
});
