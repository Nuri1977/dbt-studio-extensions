// Live tests against a real InfluxDB 3 (the influxdb:3-core Docker image, or
// a server you point them at). Not part of `npm test`: run
// `npm run test:live` at the repository root. Skipped unless INFLUXDB_HOST
// is set and the server answers.
//
// Settings: INFLUXDB_HOST, INFLUXDB_PORT (8181), INFLUXDB_SSL, INFLUXDB_TOKEN
// (an admin token: `influxdb3 create token --admin`), INFLUXDB_DATABASE
// (studio_live). The v1 API checks run against the same server, whose
// /query endpoint speaks the v1 API. With INFLUXDB_SERVER_PID (the process
// id of a server on this computer, as `docker inspect -f '{{.State.Pid}}'`
// gives it), the Stop check also confirms that the server stops working.
//
// SQL and InfluxQL only read, so the check data is written here with the
// line protocol (POST /api/v3/write_lp), including an integer past 2^53.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const path = require('node:path');
const { suite, hasItem, env, reachable } = require('../../../scripts/live/harness.cjs');

const e = env('INFLUXDB');
const database = e.text('DATABASE', 'studio_live');
const url = e.text('URL') || `${e.flag('SSL') ? 'https' : 'http'}://${e.text('HOST')}:${e.number('PORT', 8181)}`;
const token = e.text('TOKEN', '');

// Two measurements: cpu (tags host, region; fields usage, count, ok, label)
// and mem. Row 2 of cpu has no region, label or ok. Fixed times, so writing
// them again changes nothing.
const LINES = [
  'cpu,host=a,region=eu usage=1.5,count=9007199254740993i,ok=true,label="hi" 1767225600000000000',
  'cpu,host=b usage=2.25,count=5i 1767225660000000000',
  'mem,host=a free=100i 1767225600000000000',
].join('\n');

const write = () =>
  new Promise((resolve, reject) => {
    const target = new URL(`/api/v3/write_lp?db=${encodeURIComponent(database)}&precision=nanosecond`, url);
    const client = target.protocol === 'https:' ? https : http;
    const request = client.request(
      target,
      {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain; charset=utf-8', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        rejectUnauthorized: !e.flag('TRUST_CERT'),
      },
      (response) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () => resolve({ status: response.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
      },
    );
    request.on('error', reject);
    request.end(LINES);
  });

// Declared before the suite, so it runs first.
test('InfluxDB live: writes the check data (line protocol)', async (t) => {
  if (!e.text('HOST')) return t.skip('INFLUXDB_HOST is not set (no InfluxDB server configured)');
  if (!(await reachable(e.text('HOST'), e.number('PORT', 8181)))) return t.skip('InfluxDB is not reachable');
  const answer = await write();
  assert.ok(answer.status < 300, `${answer.status} ${answer.body}`);
});

// CPU seconds the server process has used so far (Linux /proc).
const cpuSeconds = (pid) => {
  const fields = fs.readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' ');
  return (Number(fields[11]) + Number(fields[12])) / 100;
};

suite({
  name: 'InfluxDB',
  prefix: 'INFLUXDB',
  dir: path.join(__dirname, '..'),
  conn: (env) => ({
    type: 'influxdb',
    name: 'live',
    url,
    // Read by the harness, to check the port is open; main.js uses url.
    port: env.number('PORT', 8181),
    token,
    database,
    apiVersion: 'v3',
    language: 'sql',
    trustServerCertificate: env.flag('TRUST_CERT'),
  }),
  checkSql: 'SELECT host, region, usage, count, ok, label, time FROM cpu ORDER BY time',
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(
      result.fields.map((f) => `${f.name}:${f.type}`),
      [
        'host:Dictionary(Int32, Utf8)',
        'region:Dictionary(Int32, Utf8)',
        'usage:Float64',
        'count:Int64',
        'ok:Boolean',
        'label:Utf8',
        'time:Timestamp(ns)',
      ],
    );
    assert.deepEqual(rows[0], { host: 'a', region: 'eu', usage: 1.5, count: '9007199254740993', ok: true, label: 'hi', time: '2026-01-01T00:00:00' });
    assert.deepEqual(rows[1], { host: 'b', region: null, usage: 2.25, count: 5, ok: null, label: null, time: '2026-01-01T00:01:00' });
  },
  // The newest row first: the cap goes on the query, so ORDER BY holds.
  notebookSql: 'SELECT host, usage FROM cpu ORDER BY time DESC',
  expectNotebook: (rows) => {
    assert.deepEqual(rows, [
      { host: 'b', usage: 2.25 },
      { host: 'a', usage: 1.5 },
    ]);
  },
  table: { schema: database, name: 'cpu' },
  pickers: [
    {
      channel: 'influxdb:list-databases',
      expect: (items) => {
        assert.ok(hasItem(items, database), JSON.stringify(items));
        assert.ok(!items.includes('_internal'), JSON.stringify(items));
      },
    },
  ],
  dbt: false,
  extra: ({ it, run, def, conn, ext, notebook }) => {
    it('marks tags, fields and time in the Data tree', async () => {
      const { tables } = await def.extractSchema(conn);
      const cpu = tables.find((t) => t.schema === database && t.name === 'cpu');
      const roles = Object.fromEntries(cpu.columns.map((c) => [c.name, `${c.columnProperties[0].value}:${c.typeName}`]));
      assert.deepEqual(roles, {
        count: 'field:Int64',
        host: 'tag:Dictionary(Int32, Utf8)',
        label: 'field:Utf8',
        ok: 'field:Boolean',
        region: 'tag:Dictionary(Int32, Utf8)',
        time: 'time:Timestamp(ns)',
        usage: 'field:Float64',
      });
      assert.ok(tables.some((t) => t.name === 'mem'));
      assert.ok(!tables.some((t) => t.schema === '_internal'), 'system database shown');
    });

    it('keeps the columns of an empty answer and of a column that is null in every row', async () => {
      const empty = await run("SELECT host, label FROM cpu WHERE host = 'nobody'");
      assert.equal(empty.success, true, empty.error);
      assert.deepEqual(empty.fields.map((f) => f.name), ['host', 'label']);
      assert.deepEqual(empty.data, []);
      const nulls = await run("SELECT host, label FROM cpu WHERE host = 'b'");
      assert.deepEqual(nulls.data, [{ host: 'b', label: null }]);
      assert.deepEqual(nulls.fields.map((f) => f.name), ['host', 'label']);
    });

    it('a notebook cell whose query has its own LIMIT keeps the wrapper (DataFusion takes it)', async () => {
      const result = await run(notebook('SELECT host FROM cpu ORDER BY time DESC LIMIT 1', 5));
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data, [{ host: 'b' }]);
    });

    it('runs InfluxQL, set on the connection or by a first line', async () => {
      const influxql = { ...conn, language: 'influxql' };
      const mean = await def.query(influxql, 'SELECT mean(usage) FROM cpu GROUP BY host', {});
      assert.equal(mean.success, true, mean.error);
      assert.deepEqual(
        mean.data.map((row) => [row['iox::measurement'], row.host, row.mean]),
        [
          ['cpu', 'a', 1.5],
          ['cpu', 'b', 2.25],
        ],
      );
      const raw = await run('-- influxql\nSELECT count, host FROM cpu');
      assert.equal(raw.success, true, raw.error);
      assert.equal(raw.data[0].count, '9007199254740993');
      const measurements = await run('-- influxql\nSHOW MEASUREMENTS');
      assert.deepEqual(measurements.data.map((row) => row.name), ['cpu', 'mem']);
      const capped = await def.query(influxql, notebook('SELECT usage FROM cpu', 1), {});
      assert.equal(capped.success, true, capped.error);
      assert.equal(capped.data.length, 1);
      const refused = await def.query(influxql, 'DROP MEASUREMENT cpu', {});
      assert.equal(refused.success, false);
      assert.match(refused.error, /not run from Studio/);
    });

    it('the v1 API (POST /query, InfluxQL) answers queries, the Data tree and the picker', async () => {
      const v1 = { ...conn, apiVersion: 'v1', language: 'influxql' };
      assert.equal(await def.test(v1), true);
      const result = await def.query(v1, 'SELECT usage, count FROM cpu GROUP BY host', {});
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.fields.map((f) => f.name), ['measurement', 'host', 'time', 'usage', 'count']);
      assert.deepEqual(result.data[0], { measurement: 'cpu', host: 'a', time: '2026-01-01T00:00:00Z', usage: 1.5, count: '9007199254740993' });
      const { tables } = await def.extractSchema(v1);
      const cpu = tables.find((t) => t.schema === database && t.name === 'cpu');
      assert.deepEqual(
        cpu.columns.map((c) => `${c.name}:${c.columnProperties[0].value}`),
        ['time:time', 'host:tag', 'region:tag', 'count:field', 'label:field', 'ok:field', 'usage:field'],
      );
      const answer = await ext.invoke('influxdb:list-databases', v1);
      assert.equal(answer.ok, true, answer.error);
      assert.ok(hasItem(answer.items, database));
      const sql = await def.query(v1, '-- sql\nSELECT 1', {});
      assert.equal(sql.success, false);
    });

    it('a wrong token is refused with a clear message', async () => {
      await assert.rejects(def.test({ ...conn, token: 'apiv3_wrong' }), /token was not accepted/);
    });

    it('Stop ends a long query while it runs', async () => {
      const pid = e.text('SERVER_PID');
      let cancel = null;
      const started = Date.now();
      // About a minute of work for DataFusion on four cores.
      const running = def.query(conn, 'SELECT max(md5(CAST(value AS VARCHAR))) AS m FROM range(1, 1000000000)', {
        onCancelable: (fn) => (cancel = fn),
      });
      await new Promise((resolve) => setTimeout(resolve, 2000));
      const busyFrom = pid ? cpuSeconds(pid) : 0;
      await new Promise((resolve) => setTimeout(resolve, 1000));
      const busy = pid ? cpuSeconds(pid) - busyFrom : 0;
      assert.equal(typeof cancel, 'function');
      await cancel();
      const answer = await running;
      assert.ok(Date.now() - started < 10000, 'took too long');
      assert.deepEqual(answer, { success: false, error: 'Query cancelled' });
      // The server answers at once afterwards.
      const after = Date.now();
      const quick = await run('SELECT 1 AS ok');
      assert.equal(quick.success, true, quick.error);
      assert.ok(Date.now() - after < 2000, 'the server is still busy');
      if (pid) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        const idleFrom = cpuSeconds(pid);
        await new Promise((resolve) => setTimeout(resolve, 2000));
        const idle = (cpuSeconds(pid) - idleFrom) / 2;
        assert.ok(busy > 0.5, `the query did not keep the server busy (${busy} CPU s in 1 s)`);
        assert.ok(idle < 0.3, `the server still works after Stop (${idle} CPU s a second)`);
      }
    });
  },
});
