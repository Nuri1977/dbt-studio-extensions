// Live tests against a real GreptimeDB (the greptime/greptimedb Docker image
// in standalone mode, a cluster's frontend, or GreptimeCloud with
// GREPTIMEDB_SSL=1).
// Not part of `npm test`: run `npm run test:live` at the repository root.
// Skipped unless GREPTIMEDB_HOST is set and the server answers.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const database = process.env.GREPTIMEDB_DATABASE || 'studio_live';

suite({
  name: 'GreptimeDB',
  prefix: 'GREPTIMEDB',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'greptimedb',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 4002),
    username: e.text('USER', ''),
    password: e.text('PASSWORD', ''),
    database,
    ssl: e.flag('SSL'),
    trustServerCertificate: e.flag('TRUST_CERT'),
  }),
  // The check database does not exist yet on a new server.
  setupConn: (conn) => ({ ...conn, database: 'public' }),
  // GreptimeDB tables need a TIME INDEX; the tags (host, dc) are the
  // primary key.
  setup: [
    `CREATE DATABASE IF NOT EXISTS ${database}`,
    `DROP VIEW IF EXISTS ${database}.live_peaks`,
    `DROP TABLE IF EXISTS ${database}.live_cpu`,
    `CREATE TABLE ${database}.live_cpu (host STRING, dc STRING, ts TIMESTAMP(3) TIME INDEX, cpu DOUBLE, reqs BIGINT, PRIMARY KEY (host, dc))`,
    `INSERT INTO ${database}.live_cpu (host, dc, ts, cpu, reqs) VALUES
       ('web-1', 'eu', '2026-12-16 10:00:00.123', 21.5, 9007199254740993),
       ('web-1', 'eu', '2026-12-16 10:05:00', 35.0, 7),
       ('db-1', 'us', '2026-12-16 10:00:00', 62.25, 3),
       ('db-1', 'us', '2026-12-16 10:05:00', 71.75, 4)`,
    `CREATE VIEW ${database}.live_peaks AS SELECT host, max(cpu) AS peak FROM ${database}.live_cpu GROUP BY host`,
  ],
  checkSql: 'SELECT host, dc, ts, cpu, reqs FROM live_cpu ORDER BY host DESC, ts',
  expect: (rows, result) => {
    assert.equal(rows.length, 4);
    assert.deepEqual(result.fields.map((f) => f.name), ['host', 'dc', 'ts', 'cpu', 'reqs']);
    assert.equal(rows[0].host, 'web-1');
    // Milliseconds and 64-bit integers come back exact.
    assert.equal(rows[0].ts, '2026-12-16 10:00:00.123');
    assert.equal(String(rows[0].reqs), '9007199254740993');
    assert.equal(Number(rows[0].cpu), 21.5);
  },
  // ORDER BY must hold under Studio's row cap.
  notebookSql: 'SELECT host, peak FROM live_peaks ORDER BY peak DESC',
  expectNotebook: (rows) => {
    assert.deepEqual(rows.map((r) => r.host), ['db-1', 'web-1']);
  },
  table: { schema: database, name: 'live_cpu' },
  pickers: [{ channel: 'greptimedb:list-databases', expect: (items) => assert.ok(hasItem(items, database), JSON.stringify(items)) }],
  extra: ({ it, run, def, conn, notebook }) => {
    it('the Data tree marks the time index and the tags', async () => {
      const { tables } = await def.extractSchema(conn);
      const table = tables.find((t) => t.schema === database && t.name === 'live_cpu');
      const byName = Object.fromEntries(table.columns.map((c) => [c.name, c]));
      assert.equal(byName.ts.typeName, 'timestamp(3) (time index)');
      assert.equal(byName.ts.nullable, false);
      assert.equal(byName.host.typeName, 'string (tag)');
      assert.equal(byName.host.primaryKeySequenceId, 1);
      assert.equal(byName.dc.primaryKeySequenceId, 2);
      assert.equal(byName.cpu.primaryKey, false);
      assert.deepEqual(byName.cpu.columnProperties, [{ key: 'role', value: 'field' }]);
      const view = tables.find((t) => t.schema === database && t.name === 'live_peaks');
      assert.equal(view && view.type, 'VIEW');
      // A view's columns come from an empty SELECT (information_schema has none).
      assert.deepEqual(view.columns.map((c) => c.name), ['host', 'peak']);
    });

    it("a range query (RANGE '10m' ... ALIGN '5m' BY (host)) runs", async () => {
      const result = await run(
        "SELECT ts, host, avg(cpu) RANGE '10m' AS avg_cpu FROM live_cpu ALIGN '5m' BY (host) ORDER BY host, ts",
      );
      assert.equal(result.success, true, result.error);
      assert.ok(result.data.length >= 4, JSON.stringify(result.data));
      assert.deepEqual(result.fields.map((f) => f.name), ['ts', 'host', 'avg_cpu']);
    });

    it('PromQL through TQL runs, also as a notebook cell', async () => {
      const tql =
        "TQL EVAL ('2026-12-16T10:00:00Z', '2026-12-16T10:05:00Z', '5m') max by (host) (live_cpu{__field__=\"cpu\"})";
      for (const sql of [tql, notebook(tql)]) {
        const result = await run(sql);
        assert.equal(result.success, true, result.error);
        const peak = result.data.find((row) => row.host === 'db-1' && /10:05:00/.test(row.ts));
        assert.ok(peak, JSON.stringify(result.data));
        assert.equal(Number(Object.values(peak).find((v) => typeof v === 'number')), 71.75);
      }
    });

    it('Stop ends a running statement (KILL through the process list)', async () => {
      let cancel = null;
      const started = Date.now();
      // A cross join of two 60 000-row series: several seconds of work.
      const running = def.query(
        conn,
        'SELECT sum(a * b % 7) AS s FROM (SELECT unnest(range(1, 80000)) AS a) x CROSS JOIN (SELECT unnest(range(1, 80000)) AS b) y',
        { onCancelable: (fn) => (cancel = fn) },
      );
      await new Promise((resolve) => setTimeout(resolve, 1500));
      assert.equal(typeof cancel, 'function');
      await cancel();
      const answer = await running;
      assert.ok(Date.now() - started < 8000, `took ${Date.now() - started} ms`);
      assert.equal(answer.success, false);
      assert.equal(answer.error, 'Query cancelled');
      // The connection is still good afterwards.
      const after = await run('SELECT count(*) AS n FROM live_cpu');
      assert.equal(after.success, true, after.error);
      assert.equal(String(after.data[0].n), '4');
    });
  },
  teardown: [`DROP VIEW IF EXISTS ${database}.live_peaks`, `DROP TABLE IF EXISTS ${database}.live_cpu`],
});
