// Live tests against a real OpenObserve (the openobserve/openobserve Docker
// image, with ZO_ROOT_USER_EMAIL and ZO_ROOT_USER_PASSWORD, or a server you
// point them at). Not part of `npm test`: run `npm run test:live` at the
// repository root. Skipped unless OPENOBSERVE_HOST is set and the server
// answers.
//
// OpenObserve SQL only reads, so the check data is sent with requests,
// which the extension's query also runs: records go into a logs stream and
// a metrics stream through the _json endpoints, and the streams are deleted
// at the end. Stream names carry the run's start, as a deleted stream's data
// may stay searchable for a while. Records are sent with their own
// _timestamp, some of them 3 hours back (OpenObserve takes records up to 5
// hours old by default), to check the time ranges.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const run = Date.now().toString(36);
const logs = `studio_live_${run}`;
const metric = `studio_live_cpu_${run}`;
// A stream big enough that a self-join runs for seconds, so a query on it
// can be stopped.
const burn = `studio_live_burn_${run}`;

const nowMicros = Date.now() * 1000;
const HOUR = 3600 * 1000 * 1000;
const fresh = nowMicros - 60 * 1000 * 1000;
const old = nowMicros - 3 * HOUR;
const iso = (micros) => new Date(micros / 1000).toISOString();

const records = [
  { _timestamp: fresh, customer: 'ada', amount: 12.5, big: '9007199254740993', level: 'info', ok: true },
  { _timestamp: fresh + 1, customer: 'linus', amount: 7.25, big: '1', level: 'error', ok: false },
  { _timestamp: old, customer: 'grace', amount: 3, big: '2', level: 'info', ok: true },
];
// `big` goes in as a number past 2^53, written out so no digit is lost.
const recordsJson = `[${records
  .map((r) => JSON.stringify({ ...r, big: 0 }).replace('"big":0', `"big":${r.big}`))
  .join(',')}]`;
const burnJson = JSON.stringify(Array.from({ length: 60000 }, (_, n) => ({ _timestamp: fresh - n, n, s: `k${n % 1000}` })));
const slowSql = () =>
  `SELECT COUNT(*) AS c FROM ${burn} a JOIN ${burn} b ON a.n % 100 = b.n % 100 WHERE levenshtein(a.s || '${'x'.repeat(30 + Math.floor(Math.random() * 20))}', b.s) > 3`;

suite({
  name: 'OpenObserve',
  prefix: 'OPENOBSERVE',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'openobserve',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 5080),
    basePath: e.text('BASE_PATH', ''),
    https: e.flag('HTTPS'),
    trustServerCertificate: e.flag('TRUST_CERT'),
    organization: e.text('ORG', 'default'),
    username: e.text('USER', 'root@example.com'),
    password: e.text('PASSWORD', ''),
    timeWindow: '24h',
  }),
  needs: ['PASSWORD'],
  setup: [
    `POST /${logs}/_json\n${recordsJson}`,
    `POST /ingest/metrics/_json
[
  {"__name__": "${metric}", "__type__": "gauge", "host": "web-1", "_timestamp": ${fresh}, "value": 0.42},
  {"__name__": "${metric}", "__type__": "gauge", "host": "web-2", "_timestamp": ${fresh}, "value": 0.77}
]`,
    `POST /${burn}/_json\n${burnJson}`,
  ],
  checkSql: `SELECT customer, amount, big, ok, _timestamp FROM logs.${logs} ORDER BY customer`,
  // Records are searchable once written, but give the server a moment.
  checkRetrySeconds: 20,
  expect: (rows, result) => {
    assert.equal(rows.length, 3);
    const types = Object.fromEntries(result.fields.map((f) => [f.name, f.type]));
    assert.deepEqual(
      ['customer', 'amount', 'big', 'ok'].map((name) => types[name]),
      ['Utf8', 'Float64', 'Int64', 'Boolean'],
    );
    assert.equal(types._timestamp, 'Timestamp');
    assert.deepEqual(
      rows.map((r) => [r.customer, r.amount, r.ok]),
      [
        ['ada', 12.5, true],
        ['grace', 3, true],
        ['linus', 7.25, false],
      ],
    );
    // Past 2^53: kept as text, every digit.
    assert.equal(rows[0].big, '9007199254740993');
    assert.equal(rows[0]._timestamp.slice(0, 19), iso(fresh).slice(0, 19));
    assert.match(rows[0]._timestamp, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/);
  },
  // The inner ORDER BY must hold once the wrapper is taken off.
  notebookSql: `SELECT customer, SUM(amount) AS total FROM ${logs} GROUP BY customer ORDER BY total DESC`,
  expectNotebook: (rows) => {
    assert.deepEqual(rows, [
      { customer: 'ada', total: 12.5 },
      { customer: 'linus', total: 7.25 },
      { customer: 'grace', total: 3 },
    ]);
  },
  badSql: `SELECT no_such_field FROM ${logs}`,
  table: { name: logs, schema: 'logs' },
  pickers: [
    {
      channel: 'openobserve:list-organizations',
      expect: (items) => {
        assert.ok(hasItem(items, process.env.OPENOBSERVE_ORG || 'default'), JSON.stringify(items));
        assert.ok(!hasItem(items, '_meta'));
      },
    },
  ],
  dbt: false,
  extra: ({ it, run: runSql, def, conn, notebook }) => {
    it('a bad statement has a short error that names the valid fields', async () => {
      const bad = await runSql(`SELECT no_such_field FROM ${logs}`);
      assert.equal(bad.success, false);
      assert.match(bad.error, /unknown field 'no_such_field'.*valid fields: .*customer/);
      const parse = await runSql(`SELEC 1 FROM ${logs}`);
      assert.match(parse.error, /^Expected: an SQL statement, found: SELEC/);
      const missing = await runSql('SELECT * FROM studio_live_no_such_stream');
      assert.equal(missing.error, `There is no stream studio_live_no_such_stream in the organization ${conn.organization} (logs, metrics or traces)`);
    });

    it('the time window and time_range comments decide which records a search sees', async () => {
      const count = async (sql, c = conn) => {
        const result = await def.query(c, sql, {});
        assert.equal(result.success, true, result.error);
        return result.data[0].n;
      };
      const sql = `SELECT COUNT(*) AS n FROM ${logs}`;
      assert.equal(await count(sql), 3);
      assert.equal(await count(sql, { ...conn, timeWindow: '1h' }), 2);
      assert.equal(await count(sql, { ...conn, timeWindow: 'all' }), 3);
      assert.equal(await count(`-- time_range: 2h\n${sql}`), 2);
      assert.equal(await count(`-- time_range: 7d\n${sql}`, { ...conn, timeWindow: '15m' }), 3);
      const around = `-- time_range: ${iso(old - HOUR)} .. ${iso(old + HOUR)}\n${sql}`;
      assert.equal(await count(around), 1);
      const wrong = await runSql(`-- time_range: whenever\n${sql}`);
      assert.match(wrong.error, /is not understood/);
    });

    it('finds a metrics stream by its name alone, and joins logs with metrics', async () => {
      const alone = await runSql(`SELECT host, value FROM ${metric} ORDER BY host`);
      assert.equal(alone.success, true, alone.error);
      assert.deepEqual(alone.data, [
        { host: 'web-1', value: 0.42 },
        { host: 'web-2', value: 0.77 },
      ]);
      assert.deepEqual(alone.fields.map((f) => f.type), ['Utf8', 'Float64']);
      // No ORDER BY: OpenObserve 1.2.0 answers a join that has one with no
      // rows (its own API does the same), so the rows are sorted here.
      const joined = await runSql(`SELECT l.customer, m.host FROM logs.${logs} l JOIN metrics.${metric} m ON 1 = 1 WHERE l.customer = 'ada'`);
      assert.equal(joined.success, true, joined.error);
      assert.deepEqual([...joined.data].sort((a, b) => a.host.localeCompare(b.host)), [
        { customer: 'ada', host: 'web-1' },
        { customer: 'ada', host: 'web-2' },
      ]);
    });

    it('an empty result keeps its columns; a notebook cell is capped', async () => {
      const empty = await runSql(`SELECT customer, amount FROM ${logs} WHERE amount > 1000`);
      assert.equal(empty.success, true, empty.error);
      assert.deepEqual(empty.data, []);
      assert.ok(empty.fields.some((f) => f.name === 'customer'), JSON.stringify(empty.fields));
      const capped = await runSql(notebook(`SELECT customer FROM ${logs} ORDER BY customer`, 1));
      assert.equal(capped.success, true, capped.error);
      assert.deepEqual(capped.data, [{ customer: 'ada' }]);
    });

    it('requests list streams and read a schema; others are refused and change nothing', async () => {
      const list = await runSql('GET /streams?type=logs');
      assert.equal(list.success, true, list.error);
      assert.ok(list.data.some((r) => r.name === logs), JSON.stringify(list.data.slice(0, 5)));
      const schema = await runSql(`GET /streams/${logs}/schema?type=logs`);
      assert.ok(schema.data.some((r) => r.name === 'amount' && r.type === 'Float64'), JSON.stringify(schema.data));
      const refused = await runSql(`POST /${logs}/_multi\n{}`);
      assert.match(refused.error, /is not run from Studio/);
      const wild = await runSql('DELETE /streams/studio_live_*?type=logs');
      assert.match(wild.error, /one stream named in full/);
    });

    it('names an organization that does not exist', async () => {
      await assert.rejects(def.test({ ...conn, organization: `studio_no_org_${run}` }), /There is no organization studio_no_org_/);
    });

    it('shows the logs, metrics and traces schemas with their streams and fields', async () => {
      const { tables } = await def.extractSchema(conn);
      const table = tables.find((t) => t.schema === 'logs' && t.name === logs);
      const columns = Object.fromEntries(table.columns.map((c) => [c.name, c]));
      assert.equal(columns._timestamp.typeName, 'Int64');
      assert.equal(columns._timestamp.nullable, false);
      assert.equal(columns.amount.typeName, 'Float64');
      assert.ok(tables.some((t) => t.schema === 'metrics' && t.name === metric));
      assert.ok(tables.every((t) => ['logs', 'metrics', 'traces'].includes(t.schema)));
    });

    it('Stop ends a running search at once', async () => {
      // The server finishes the search after Stop (the open source edition
      // cannot cancel one), so the query timeout bounds it.
      const bounded = { ...conn, queryTimeout: 10 };
      let cancel = null;
      const running = def.query(bounded, slowSql(), { onCancelable: (fn) => (cancel = fn) });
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

    it('the query timeout ends a long search on the server', async () => {
      const result = await def.query({ ...conn, queryTimeout: 1 }, slowSql(), {});
      assert.equal(result.success, false);
      assert.match(result.error, /timed out.*query timeout is 1 s/);
    });
  },
  teardown: [
    `DELETE /streams/${logs}?type=logs`,
    `DELETE /streams/${metric}?type=metrics`,
    `DELETE /streams/${burn}?type=logs`,
  ],
});
