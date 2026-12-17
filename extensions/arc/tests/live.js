// Live tests against a real Arc server (the basekicklabs/arc Docker image,
// or a server you point them at). Not part of `npm test`: run
// `npm run test:live` at the repository root. Skipped unless ARC_HOST is set
// and the server answers.
//
// Settings: ARC_HOST, ARC_PORT (8000), ARC_HTTPS, ARC_TOKEN (an admin
// token: the one Arc prints on first start, or ARC_AUTH_BOOTSTRAP_TOKEN of
// the server), ARC_DATABASE (studio_live).
//
// Arc's SQL only reads, so the check data is written here with the line
// protocol (POST /api/v1/write/line-protocol), including an integer past
// 2^53. The check database is deleted first (so the rows are not written
// twice) and again at the end.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const https = require('node:https');
const path = require('node:path');
const { suite, hasItem, env, reachable } = require('../../../scripts/live/harness.cjs');

const e = env('ARC');
const database = e.text('DATABASE', 'studio_live');
const url = `${e.flag('HTTPS') ? 'https' : 'http'}://${e.text('HOST')}:${e.number('PORT', 8000)}`;
const token = e.text('TOKEN', '');

// One measurement, live_orders: tag customer, fields id (integer, one past
// 2^53), amount and paid. Fixed times.
const LINES = [
  'live_orders,customer=ada id=1i,amount=12.5,paid=true 1767225600000000000',
  'live_orders,customer=linus id=9007199254740993i,amount=7.25,paid=false 1767312000000000000',
].join('\n');

const send = (method, target, body, headers = {}) =>
  new Promise((resolve, reject) => {
    const where = new URL(target, url);
    const client = where.protocol === 'https:' ? https : http;
    const request = client.request(
      where,
      {
        method,
        headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
        rejectUnauthorized: !e.flag('TRUST_CERT'),
      },
      (response) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () => resolve({ status: response.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
      },
    );
    request.on('error', reject);
    request.end(body);
  });

const dropDatabase = () => send('DELETE', `/api/v1/databases/${encodeURIComponent(database)}?confirm=true`);

const ready = async () => e.text('HOST') && (await reachable(e.text('HOST'), e.number('PORT', 8000)));

// Declared before the suite, so it runs first.
test('Arc live: writes the check data (line protocol)', async (t) => {
  if (!e.text('HOST')) return t.skip('ARC_HOST is not set (no Arc server configured)');
  if (!(await ready())) return t.skip('Arc is not reachable');
  const dropped = await dropDatabase();
  assert.ok(dropped.status < 300 || dropped.status === 404, `${dropped.status} ${dropped.body}`);
  const answer = await send('POST', '/api/v1/write/line-protocol', LINES, {
    'Content-Type': 'text/plain; charset=utf-8',
    'x-arc-database': database,
  });
  assert.ok(answer.status < 300, `${answer.status} ${answer.body}`);
});

test.after(async () => {
  if (await ready()) await dropDatabase();
});

suite({
  name: 'Arc',
  prefix: 'ARC',
  dir: path.join(__dirname, '..'),
  conn: (env) => ({
    type: 'arc',
    name: 'live',
    host: env.text('HOST'),
    port: env.number('PORT', 8000),
    https: env.flag('HTTPS'),
    trustServerCertificate: env.flag('TRUST_CERT'),
    authType: env.has('TOKEN') ? 'token' : 'none',
    token: env.text('TOKEN', ''),
    database,
  }),
  // Arc writes the buffered rows to Parquet within a moment.
  checkRetrySeconds: 30,
  checkSql: 'SELECT id, customer, amount, paid, time FROM live_orders ORDER BY time',
  expect: (data, result) => {
    assert.equal(data.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['id', 'customer', 'amount', 'paid', 'time']);
    assert.deepEqual(result.fields.map((f) => f.dataTypeName), ['BIGINT', 'VARCHAR', 'DOUBLE', 'BOOLEAN', 'TIMESTAMP WITH TIME ZONE']);
    assert.equal(data[0].customer, 'ada');
    assert.equal(data[0].amount, 12.5);
    assert.equal(data[0].paid, true);
    // An integer past 2^53 stays exact.
    assert.equal(String(data[1].id), '9007199254740993');
    assert.equal(data[1].time, '2026-01-02T00:00:00Z');
  },
  notebookSql: `SELECT customer FROM "${database}"."live_orders" ORDER BY time DESC`,
  expectNotebook: (rows) => assert.deepEqual(rows.map((r) => r.customer), ['linus', 'ada']),
  // A measurement that does not exist answers no rows in Arc, not an error.
  badSql: 'SELEC 1',
  table: { schema: database, name: 'live_orders' },
  pickers: [{ channel: 'arc:list-databases', expect: (items) => assert.ok(hasItem(items, database), JSON.stringify(items)) }],
  dbt: false,
  extra: ({ it, run, def, conn }) => {
    it('runs a script statement by statement and caps the grid', async () => {
      const result = await run("SELECT 'a;b' AS v; SELECT count(*) AS n FROM range(20000)");
      assert.equal(result.success, true, result.error);
      // range(20000) has one row of count; a plain range gets the 10,000 cap.
      assert.deepEqual(result.data, [{ n: 20000 }]);
      const capped = await run('SELECT i FROM range(20000) t(i) ORDER BY i');
      assert.equal(capped.success, true, capped.error);
      assert.equal(capped.data.length, 10000);
    });

    it('a statement that writes is refused with Arc\'s message', async () => {
      const result = await run('CREATE TABLE x (a INTEGER)');
      assert.equal(result.success, false);
      assert.match(result.error, /not allowed/i);
    });

    it('a wrong token is refused with a clear message', async (t) => {
      if (conn.authType !== 'token') return t.skip('the server runs without a token');
      const result = await def.query({ ...conn, token: 'studio-live-wrong-token' }, 'SELECT 1');
      assert.equal(result.success, false);
      assert.match(result.error, /401/);
    });

    it('Stop ends a long query at once', async () => {
      let cancel;
      const started = Date.now();
      // A few seconds of work: big enough to still be running at Stop.
      const running = def.query(conn, 'SELECT count(*) FROM range(3000000000) t(i) WHERE i % 7 = 3', {
        onCancelable: (fn) => {
          cancel = fn;
        },
      });
      await new Promise((resolve) => setTimeout(resolve, 500));
      await cancel();
      const result = await running;
      assert.deepEqual(result, { success: false, error: 'Query cancelled' });
      assert.ok(Date.now() - started < 3000, `took ${Date.now() - started} ms`);
    });
  },
});
