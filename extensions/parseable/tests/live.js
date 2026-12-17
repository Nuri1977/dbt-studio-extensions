// Live tests against a real Parseable (the parseable/parseable Docker image,
// `parseable local-store` with P_USERNAME and P_PASSWORD, or a server you
// point them at). Not part of `npm test`: run `npm run test:live` at the
// repository root. Skipped unless PARSEABLE_HOST is set and the server
// answers.
//
// Parseable's SQL only reads, so the check data is made with requests,
// which the extension's query also runs: two log streams are created and
// sent events, and deleted at the end.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const stream = 'studio_live_events';
// A stream big enough that a self join with levenshtein runs for seconds,
// so a query on it can be stopped.
const slow = 'studio_live_burn';
const slowEvents = JSON.stringify(Array.from({ length: 50000 }, (_, n) => ({ n, s: `k${n % 1000}` })));
const events = JSON.stringify([
  { level: 'info', service: 'api', status: 200, latency_ms: 12.5, message: 'GET /orders' },
  { level: 'error', service: 'db', status: 500, latency_ms: 340.25, message: 'timeout' },
  { level: 'warn', service: 'api', status: 429, latency_ms: 3.75, message: 'rate limited' },
]);

suite({
  name: 'Parseable',
  prefix: 'PARSEABLE',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'parseable',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 8000),
    basePath: e.text('BASE_PATH', ''),
    ssl: e.flag('SSL'),
    trustServerCertificate: e.flag('TRUST_CERT'),
    username: e.text('USER', 'admin'),
    password: e.text('PASSWORD', 'admin'),
    timeRange: e.text('TIME_RANGE', '24h'),
  }),
  // The first two drop what an interrupted run left, and fail when there
  // is nothing to drop; the checks below find any other failure.
  ignoreSetupErrors: true,
  setup: [
    `DELETE /api/v1/logstream/${stream}`,
    `DELETE /api/v1/logstream/${slow}`,
    `PUT /api/v1/logstream/${stream}`,
    `POST /api/v1/logstream/${stream}\n${events}`,
    `PUT /api/v1/logstream/${slow}`,
    `POST /api/v1/logstream/${slow}\n${slowEvents}`,
  ],
  checkSql: `SELECT level, service, status, latency_ms, message FROM ${stream} ORDER BY latency_ms`,
  expect: (rows, result) => {
    assert.equal(rows.length, 3);
    assert.deepEqual(result.fields.map((f) => f.name), ['level', 'service', 'status', 'latency_ms', 'message']);
    // Parseable keeps JSON numbers as Float64.
    assert.deepEqual(result.fields.map((f) => f.type), ['Utf8', 'Utf8', 'Float64', 'Float64', 'Utf8']);
    assert.deepEqual(rows[0], { level: 'warn', service: 'api', status: 429, latency_ms: 3.75, message: 'rate limited' });
  },
  // The inner ORDER BY must hold under the wrapper.
  notebookSql: `SELECT service, COUNT(level) AS events, MAX(latency_ms) AS worst FROM ${stream} GROUP BY service ORDER BY worst DESC`,
  expectNotebook: (rows) => {
    assert.deepEqual(rows, [
      { service: 'db', events: 1, worst: 340.25 },
      { service: 'api', events: 2, worst: 12.5 },
    ]);
  },
  badSql: `SELECT no_such_field FROM ${stream}`,
  table: { name: stream, schema: 'public' },
  pickers: [
    {
      channel: 'parseable:list-streams',
      expect: (items) => {
        assert.ok(hasItem(items, stream), JSON.stringify(items));
      },
    },
  ],
  dbt: false,
  extra: ({ it, run, def, conn, notebook }) => {
    it('a bad statement, a missing stream and SELECT 1 get short errors; a notebook cell is capped', async () => {
      const bad = await run(`SELECT no_such_field FROM ${stream}`);
      assert.match(bad.error, /^No field named no_such_field/);
      const missing = await run('SELECT * FROM studio_live_no_such_stream');
      assert.equal(missing.error, 'There is no log stream studio_live_no_such_stream (or the user may not read it)');
      const one = await run('SELECT 1');
      assert.match(one.error, /only on a log stream/);
      const parse = await run(`SELEC level FROM ${stream}`);
      assert.equal(parse.success, false);
      assert.ok(parse.error.length < 300, parse.error);
      const capped = await run(notebook(`SELECT status FROM ${stream} ORDER BY status`, 1));
      assert.equal(capped.success, true, capped.error);
      assert.deepEqual(capped.data, [{ status: 200 }]);
    });

    it('every query runs in a time range: the window, or a -- range: line', async () => {
      const recent = await run(`-- range: 1h\nSELECT COUNT(level) AS n FROM ${stream}`);
      assert.equal(recent.success, true, recent.error);
      assert.deepEqual(recent.data, [{ n: 3 }]);
      const past = await run(`-- range: 2020-01-01 to 2020-01-02\nSELECT level FROM ${stream}`);
      assert.equal(past.success, true, past.error);
      assert.deepEqual(past.data, []);
      const all = await run(`-- range: all\nSELECT COUNT(level) AS n FROM ${stream}`);
      assert.deepEqual(all.data, [{ n: 3 }]);
      const old = await def.query({ ...conn, timeRange: '15m' }, `SELECT COUNT(level) AS n FROM ${stream}`, {});
      assert.deepEqual(old.data, [{ n: 3 }]);
    });

    it('the Data tree statement, p_timestamp, a BIGINT past 2^53 and DataFusion functions', async () => {
      const tree = await run(`SELECT * FROM public.${stream}\nLIMIT 100`);
      assert.equal(tree.success, true, tree.error);
      assert.equal(tree.data.length, 3);
      const time = tree.fields.find((f) => f.name === 'p_timestamp');
      assert.equal(time.type, 'Timestamp(Millisecond)');
      assert.match(tree.data[0].p_timestamp, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
      const big = await run(`SELECT CAST(9007199254740993 AS BIGINT) AS b, date_trunc('hour', p_timestamp) AS hour, regexp_like(message, '^GET') AS is_get FROM ${stream} WHERE service = 'api' ORDER BY status`);
      assert.equal(big.success, true, big.error);
      assert.equal(big.data[0].b, '9007199254740993');
      assert.equal(big.data[0].is_get, true);
      assert.equal(big.data[1].is_get, false);
    });

    it('runs requests: the stream list, a schema and a query request; refuses other writes', async () => {
      const list = await run('GET /api/v1/logstream');
      assert.equal(list.success, true, list.error);
      assert.ok(list.data.some((row) => row.name === stream));
      const schema = await run(`GET /logstream/${stream}/schema`);
      assert.ok(schema.data.some((row) => row.name === 'latency_ms' && row.data_type === 'Float64'));
      const asked = await run(`POST /api/v1/query\n{"query": "SELECT COUNT(level) AS n FROM ${stream}"}`);
      assert.equal(asked.success, true, asked.error);
      assert.deepEqual(asked.data, [{ n: 3 }]);
      const refused = await run(`PUT /api/v1/logstream/${stream}/retention\n[]`);
      assert.match(refused.error, /is not run from Studio/);
    });

    it('shows the fields of the stream with their types', async () => {
      const { tables } = await def.extractSchema(conn);
      const table = tables.find((t) => t.name === stream);
      assert.equal(table.type, 'TABLE');
      const columns = Object.fromEntries(table.columns.map((c) => [c.name, c]));
      assert.equal(columns.latency_ms.typeName, 'Float64');
      assert.equal(columns.p_timestamp.typeName, 'Timestamp(Millisecond)');
      assert.equal(columns.level.typeName, 'Utf8');
    });

    // Parseable has no way to stop a running query, so Stop drops the
    // request: the grid must be free at once.
    it('Stop ends a query while it runs', async () => {
      let cancel = null;
      const times = 10 + Math.floor(Math.random() * 5);
      const running = def.query(
        conn,
        `SELECT SUM(levenshtein(repeat(a.s, ${times}), repeat(b.s, ${times}))) AS d FROM ${slow} a JOIN ${slow} b ON a.s = b.s`,
        { onCancelable: (fn) => (cancel = fn) },
      );
      await new Promise((resolve) => setTimeout(resolve, 1500));
      assert.equal(typeof cancel, 'function');
      const early = await Promise.race([running, new Promise((resolve) => setTimeout(() => resolve('running'), 10))]);
      assert.equal(early, 'running', JSON.stringify(early));
      const stopped = Date.now();
      await cancel();
      const answer = await running;
      assert.ok(Date.now() - stopped < 1000, 'Stop took too long');
      assert.deepEqual(answer, { success: false, error: 'Query cancelled' });
    });
  },
  teardown: [`DELETE /api/v1/logstream/${stream}`, `DELETE /api/v1/logstream/${slow}`],
});
