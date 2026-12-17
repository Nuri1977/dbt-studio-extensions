// Live tests against a PostgreSQL server that stands in for Neon: TLS on,
// SCRAM-SHA-256 passwords, plain connections refused (see
// scripts/live/README.md). There is no free Neon server without signing up,
// so what only Neon's proxy does (SNI routing, the endpoint option, the
// -pooler host, waking a suspended compute) is covered by the unit tests
// and this stand-in, not by Neon itself. With NEON_CONTAINER set to the
// container's name, the cold-start test pauses it to play a suspended
// compute. Not part of `npm test`: run `npm run test:live` at the
// repository root. Skipped unless NEON_HOST is set and the server answers.
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const schema = process.env.NEON_SCHEMA || 'studio_live';
const container = process.env.NEON_CONTAINER || '';

const docker = (...args) => spawnSync('sudo', ['-n', 'docker', ...args], { encoding: 'utf8' });

suite({
  name: 'Neon',
  prefix: 'NEON',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'neon',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 5432),
    username: e.text('USER', 'neondb_owner'),
    password: e.text('PASSWORD', ''),
    database: e.text('DATABASE', 'neondb'),
    schema,
    sslmode: e.text('SSLMODE', 'require'),
    channelBinding: true,
  }),
  setupConn: (conn) => ({ ...conn, schema: 'public' }),
  setup: [
    `CREATE SCHEMA IF NOT EXISTS ${schema}`,
    `DROP VIEW IF EXISTS ${schema}.live_routes`,
    `DROP TABLE IF EXISTS ${schema}.live_flights`,
    `CREATE TABLE ${schema}.live_flights (flight_id BIGINT PRIMARY KEY, carrier TEXT, fare NUMERIC(8,2), flight_date DATE)`,
    `INSERT INTO ${schema}.live_flights VALUES (1, 'KL', 129.50, '2026-12-01'), (9007199254740993, 'LH', 88.25, '2026-12-02')`,
    `CREATE VIEW ${schema}.live_routes AS SELECT carrier, sum(fare) AS total FROM ${schema}.live_flights GROUP BY carrier`,
  ],
  checkSql: 'SELECT flight_id, carrier, fare, flight_date FROM live_flights ORDER BY carrier',
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['flight_id', 'carrier', 'fare', 'flight_date']);
    assert.equal(rows[0].carrier, 'KL');
    assert.equal(rows[0].fare, '129.50');
    assert.equal(rows[0].flight_date, '2026-12-01');
    assert.equal(String(rows[1].flight_id), '9007199254740993');
  },
  notebookSql: 'SELECT carrier, total FROM live_routes ORDER BY total DESC',
  expectNotebook: (rows) => assert.deepEqual(rows.map((row) => row.carrier), ['KL', 'LH']),
  table: { schema, name: 'live_flights' },
  pickers: [
    {
      channel: 'neon:list-schemas',
      expect: (items) => {
        assert.ok(hasItem(items, schema), JSON.stringify(items));
        assert.ok(!hasItem(items, 'pg_catalog') && !hasItem(items, 'information_schema'), JSON.stringify(items));
      },
    },
  ],
  extra: ({ it, def, conn, ext }) => {
    const { internals } = ext.main;

    it('the connection is TLS (as Neon requires)', async () => {
      const result = await def.query(conn, 'SELECT ssl, version FROM pg_stat_ssl WHERE pid = pg_backend_pid()', {});
      assert.equal(result.success, true, result.error);
      assert.equal(result.data[0].ssl, true);
      assert.match(result.data[0].version, /^TLSv1\.[23]$/);
    });

    it('a plain (non-TLS) connection is refused by the stand-in, as by Neon', async () => {
      await assert.rejects(def.test({ ...conn, sslmode: 'disable' }), /no encryption|SSL off|pg_hba/i);
    });

    it('channel binding: SCRAM-SHA-256-PLUS is used over TLS', async () => {
      const pg = require(path.join(__dirname, '..', 'vendor', 'pg.js'));
      const client = new pg.Client(internals.toConfig(conn));
      let mechanism = null;
      const send = client.connection.sendSASLInitialResponseMessage.bind(client.connection);
      client.connection.sendSASLInitialResponseMessage = (name, response) => {
        mechanism = name;
        return send(name, response);
      };
      await client.connect();
      await client.end();
      assert.equal(mechanism, 'SCRAM-SHA-256-PLUS');
    });

    it('a plain PostgreSQL server rejects the endpoint option (why it is only sent to neon.tech hosts)', async () => {
      const pg = require(path.join(__dirname, '..', 'vendor', 'pg.js'));
      const client = new pg.Client({ ...internals.toConfig(conn), options: 'endpoint=ep-cool-darkness-123456' });
      await assert.rejects(client.connect(), /endpoint|invalid command-line argument/i);
      client.end().catch(() => {});
    });

    it('Stop ends a running statement on a direct connection (pg_cancel_backend)', async () => {
      let cancel = null;
      const started = Date.now();
      const running = def.query(conn, 'SELECT pg_sleep(20)', { onCancelable: (fn) => (cancel = fn) });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await cancel();
      assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
      assert.ok(Date.now() - started < 15000, 'took too long');
      assert.equal((await def.query(conn, 'SELECT 1 AS one')).success, true);
    });

    it('Stop ends a running statement on a pooled connection (cancel request over TLS)', async () => {
      const pooled = { ...conn, pooled: true };
      let cancel = null;
      const started = Date.now();
      const running = def.query(pooled, 'SELECT pg_sleep(20)', { onCancelable: (fn) => (cancel = fn) });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await cancel();
      assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
      assert.ok(Date.now() - started < 15000, 'took too long');
      // Pooled: no search path, names are qualified.
      const after = await def.query(pooled, `SELECT count(*) AS n FROM ${schema}.live_flights`, {});
      assert.equal(after.data[0].n, '2');
    });

    it('cold start: a paused server (a suspended compute) is waited for with one retry', async (t) => {
      if (!container) return t.skip('NEON_CONTAINER is not set (the container to pause)');
      if (docker('pause', container).status !== 0) return t.skip(`could not pause ${container} (sudo docker)`);
      const lines = [];
      internals.setLog({ info: (line) => lines.push(line), warn() {} });
      const resume = setTimeout(() => docker('unpause', container), 4000);
      const started = Date.now();
      try {
        // 3 s connect timeout: the first try times out, the retry (after
        // 1.5 s) reaches the server once it is unpaused.
        assert.equal(await def.test({ ...conn, connectTimeout: 3 }), true);
      } finally {
        clearTimeout(resume);
        docker('unpause', container);
        internals.setLog(null);
      }
      assert.match(lines.join('\n'), /Waking the Neon compute/);
      assert.ok(Date.now() - started >= 3000, 'did not wait for the paused server');
    });
  },
  teardown: [`DROP VIEW IF EXISTS ${schema}.live_routes`, `DROP TABLE IF EXISTS ${schema}.live_flights`],
});
