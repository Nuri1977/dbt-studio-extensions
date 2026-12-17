// Live tests against a real Timeplus Proton (the timeplus/proton Docker
// image). Not part of `npm test`: run `npm run test:live` at the repository
// root. Skipped unless PROTON_HOST is set and the server answers.
//
//   PROTON_HOST=127.0.0.1 PROTON_PORT=28123 PROTON_NATIVE_PORT=27587 \
//   PROTON_USER=studio PROTON_PASSWORD=studio_test npm run test:live -- proton
//
// The image's `default` user may only use the `default` database, so the
// compose service adds a `studio` user (see scripts/live/README.md).
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const database = process.env.PROTON_DATABASE || 'studio_live';

suite({
  name: 'Timeplus Proton',
  prefix: 'PROTON',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'proton',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 8123),
    nativePort: e.number('NATIVE_PORT', 7587),
    secure: e.flag('SECURE'),
    trustServerCertificate: e.flag('TRUST_CERT'),
    username: e.text('USER', 'default'),
    password: e.text('PASSWORD', ''),
    database,
    streamSeconds: 3,
  }),
  setupConn: (conn) => ({ ...conn, database: 'default' }),
  setup: [
    `CREATE DATABASE IF NOT EXISTS ${database}`,
    `DROP VIEW IF EXISTS ${database}.live_totals`,
    `DROP STREAM IF EXISTS ${database}.live_orders`,
    `CREATE STREAM ${database}.live_orders (id uint64, customer string, amount decimal(10, 2), ordered date)`,
    `INSERT INTO ${database}.live_orders (id, customer, amount, ordered) VALUES (1, 'ada', 12.50, '2026-01-02'), (9007199254740993, 'linus', 7.25, '2026-02-03')`,
    `CREATE VIEW ${database}.live_totals AS SELECT customer, sum(amount) AS total FROM table(${database}.live_orders) GROUP BY customer`,
  ],
  // A stream's rows can be read a moment after the insert.
  checkRetrySeconds: 10,
  checkSql: 'SELECT id, customer, amount, ordered FROM live_orders ORDER BY customer',
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['id', 'customer', 'amount', 'ordered']);
    assert.equal(rows[0].customer, 'ada');
    assert.equal(String(rows[1].id), '9007199254740993');
    assert.equal(rows[1].ordered, '2026-02-03');
  },
  notebookSql: 'SELECT customer, total FROM live_totals ORDER BY total DESC',
  expectNotebook: (rows) => assert.equal(rows[0].customer, 'ada'),
  table: { schema: database, name: 'live_orders' },
  pickers: [{ channel: 'proton:list-databases', expect: (items) => assert.ok(hasItem(items, database), JSON.stringify(items)) }],
  extra: ({ it, def, conn, run }) => {
    it('a streaming query returns the rows of its time window', async () => {
      const started = Date.now();
      const result = await run("SELECT id FROM live_orders ORDER BY id SETTINGS query_mode='streaming', seek_to='earliest'");
      assert.equal(result.success, true, result.error);
      assert.equal(result.data.length, 2);
      const took = Date.now() - started;
      assert.ok(took >= 2500 && took < 15000, `took ${took} ms`);
    });

    it('Stop ends a streaming query on the server', async () => {
      let cancel = null;
      const started = Date.now();
      const running = def.query({ ...conn, streamSeconds: 0 }, "SELECT id FROM live_orders SETTINGS query_mode='streaming'", {
        onCancelable: (fn) => (cancel = fn),
      });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      assert.equal(typeof cancel, 'function');
      await cancel();
      const answer = await running;
      assert.ok(Date.now() - started < 15000, 'took too long');
      assert.deepEqual(answer, { success: false, error: 'Query cancelled' });
      await new Promise((resolve) => setTimeout(resolve, 1000));
      const left = await run("SELECT query FROM system.processes WHERE query LIKE '%live_orders SETTINGS query_mode%' AND query NOT LIKE '%system.processes%'");
      assert.equal(left.success, true, left.error);
      assert.equal(left.data.length, 0, JSON.stringify(left.data));
    });
  },
  teardown: [`DROP VIEW IF EXISTS ${database}.live_totals`, `DROP STREAM IF EXISTS ${database}.live_orders`],
});
