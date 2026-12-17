// Live tests against a real TDengine 3.x server through taosAdapter's REST
// API (the tdengine service in scripts/live/compose.yml, or a server you
// point them at). Not part of `npm test`: run `npm run test:live` at the
// repository root. Skipped unless TDENGINE_HOST is set and the REST port
// answers.
//
// The check data is a database of its own, studio_live, dropped at the end:
// a super table of two orders in two subtables, and two plain tables of
// 100,000 rows each for a query slow enough to stop.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const DB = 'studio_live';
const ROWS = 100000;
const BASE = 1767225600000; // 2026-01-01T00:00:00Z
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A window join of every row with the rows 600 seconds around it: many
// seconds of work on 100,000 rows.
const SLOW = `SELECT SUM(n) AS total FROM (SELECT SUM(b.v) AS n FROM ${DB}.big_a a LEFT WINDOW JOIN ${DB}.big_b b WINDOW_OFFSET(-600s, 600s))`;

const bulk = (table) => {
  const statements = [];
  for (let start = 0; start < ROWS; start += 10000) {
    const values = [];
    for (let i = start; i < start + 10000; i += 1) values.push(`(${BASE + i * 10},${i % 97})`);
    statements.push(`INSERT INTO ${DB}.${table} VALUES ${values.join(' ')}`);
  }
  return statements;
};

const main = require('../main.js');

const { hooks } = main.internals;

suite({
  name: 'TDengine',
  prefix: 'TDENGINE',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'tdengine',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 6041),
    ssl: e.flag('SSL'),
    trustServerCertificate: e.flag('TRUST_CERT'),
    authType: e.text('TOKEN') ? 'token' : 'basic',
    username: e.text('USER', 'root'),
    password: e.text('PASSWORD', 'taosdata'),
    token: e.text('TOKEN'),
    database: DB,
  }),
  // The database does not exist yet when the setup starts.
  setupConn: (conn) => ({ ...conn, database: '' }),
  setup: [
    `DROP DATABASE IF EXISTS ${DB}`,
    `CREATE DATABASE ${DB} PRECISION 'ms'`,
    `CREATE STABLE ${DB}.live_orders (ts TIMESTAMP, amount DOUBLE, qty BIGINT, note NCHAR(20)) TAGS (customer VARCHAR(32), region INT)`,
    `INSERT INTO ${DB}.o_ada USING ${DB}.live_orders TAGS ('ada', 1) VALUES (${BASE + 86400000}, 12.5, 1, 'first') ${DB}.o_linus USING ${DB}.live_orders TAGS ('linus', 2) VALUES (${BASE + 33 * 86400000}, 7.25, 9007199254740993, NULL)`,
    `CREATE TABLE ${DB}.big_a (ts TIMESTAMP, v INT)`,
    `CREATE TABLE ${DB}.big_b (ts TIMESTAMP, v INT)`,
    ...bulk('big_a'),
    ...bulk('big_b'),
  ],
  checkSql: 'SELECT ts, amount, qty, note, customer, region FROM live_orders ORDER BY ts',
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.dataTypeName), ['TIMESTAMP', 'DOUBLE', 'BIGINT', 'NCHAR(20)', 'VARCHAR(32)', 'INT']);
    // Timestamps as ISO text (in the server's time zone).
    assert.equal(Date.parse(rows[0].ts), BASE + 86400000);
    assert.deepEqual({ ...rows[0], ts: undefined }, { ts: undefined, amount: 12.5, qty: 1, note: 'first', customer: 'ada', region: 1 });
    // Past 2^53: kept as text, every digit.
    assert.equal(rows[1].qty, '9007199254740993');
    assert.equal(rows[1].note, null);
  },
  // The inner ORDER BY must hold once the wrapper is taken off.
  notebookSql: 'SELECT customer, amount FROM live_orders ORDER BY amount DESC',
  expectNotebook: (rows) => {
    assert.deepEqual(rows, [
      { customer: 'ada', amount: 12.5 },
      { customer: 'linus', amount: 7.25 },
    ]);
  },
  badSql: 'SELECT * FROM studio_live_no_such_table_x',
  table: { name: 'live_orders', schema: DB },
  pickers: [
    {
      channel: 'tdengine:list-databases',
      expect: (items) => {
        assert.ok(hasItem(items, DB), JSON.stringify(items));
        assert.ok(!items.includes('information_schema'));
      },
    },
  ],
  dbt: false,
  extra: ({ it, run, def, conn, notebook }) => {
    it('runs time-series SQL: INTERVAL windows and PARTITION BY, capped in a notebook cell', async () => {
      const windows = await run('SELECT _wstart, COUNT(*) AS n FROM live_orders INTERVAL(30d) ORDER BY _wstart');
      assert.equal(windows.success, true, windows.error);
      assert.equal(windows.fields[0].dataTypeName, 'TIMESTAMP');
      assert.deepEqual(windows.data.map((row) => row.n), [1, 1]);
      const partitions = await run(notebook('SELECT tbname, LAST(amount) AS amount FROM live_orders PARTITION BY tbname', 1));
      assert.equal(partitions.success, true, partitions.error);
      assert.equal(partitions.data.length, 1);
    });

    it('a batch runs statement by statement, and USE picks the database', async () => {
      const answer = await def.query({ ...conn, database: '' }, `USE ${DB};\nSELECT COUNT(*) AS n FROM big_a`, {});
      assert.equal(answer.success, true, answer.error);
      assert.deepEqual(answer.data, [{ n: ROWS }]);
      const write = await run(`INSERT INTO o_ada VALUES (${BASE + 86400000}, 12.5, 1, 'first')`);
      assert.equal(write.success, true, write.error);
      assert.deepEqual(write.data, [{ affected_rows: 1 }]);
      const missing = await def.query({ ...conn, database: '' }, 'SELECT * FROM live_orders', {});
      assert.equal(missing.success, false);
      assert.match(missing.error, /set Database on the connection/);
    });

    it('a wrong password is refused', async () => {
      if (conn.authType === 'token') return;
      await assert.rejects(def.test({ ...conn, password: `${conn.password}-wrong` }), /refused the sign-in/);
    });

    it('shows the super table with its tags and time key, the tables, and subtables on request', async () => {
      const { tables } = await def.extractSchema(conn);
      const orders = tables.find((t) => t.schema === DB && t.name === 'live_orders');
      assert.deepEqual(orders.columns.map((c) => `${c.name}:${c.typeName}`), [
        'ts:TIMESTAMP',
        'amount:DOUBLE',
        'qty:BIGINT',
        'note:NCHAR(20)',
        'customer:VARCHAR(32) (tag)',
        'region:INT (tag)',
      ]);
      assert.equal(orders.columns[0].primaryKey, true);
      assert.deepEqual(orders.columns.map((c) => c.columnProperties[0].value), ['timestamp', 'column', 'column', 'column', 'tag', 'tag']);
      assert.ok(tables.some((t) => t.schema === DB && t.name === 'big_a'));
      assert.ok(!tables.some((t) => t.schema === DB && t.name === 'o_ada'));
      const all = await def.extractSchema({ ...conn, showSubtables: true });
      const child = all.tables.find((t) => t.schema === DB && t.name === 'o_ada');
      assert.equal(child.type, 'VIEW');
      assert.equal(child.columns.length, 6);
    });

    it("runs the Data tree menu's SQL on a super table", async () => {
      const rows = await run(`SELECT * FROM \`${DB}\`.\`live_orders\` LIMIT 100`);
      assert.equal(rows.success, true, rows.error);
      assert.deepEqual(Object.keys(rows.data[0]), ['ts', 'amount', 'qty', 'note', 'customer', 'region']);
      const count = await run(`SELECT COUNT(*) AS total_rows FROM \`${DB}\`.\`live_orders\``);
      assert.deepEqual(count.data, [{ total_rows: 2 }]);
      const byValue = await run(`SELECT \`customer\`, COUNT(*) AS total_rows FROM \`${DB}\`.\`live_orders\` GROUP BY \`customer\` ORDER BY total_rows DESC LIMIT 10`);
      assert.equal(byValue.data.length, 2);
    });

    it('Stop answers at once and KILL QUERY ends the server query', async () => {
      let cancel = null;
      let reqId;
      const original = hooks.newRequestId;
      hooks.newRequestId = () => {
        const id = original();
        if (reqId === undefined) reqId = id;
        return id;
      };
      const running = def.query(conn, SLOW, { onCancelable: (fn) => (cancel = fn) });
      hooks.newRequestId = original;
      await sleep(1500);
      assert.equal(typeof cancel, 'function');
      const early = await Promise.race([running, sleep(10).then(() => 'running')]);
      assert.equal(early, 'running', JSON.stringify(early));
      const listed = async () => (await run('SHOW QUERIES')).data.some((row) => String(row.query_id) === String(reqId));
      assert.equal(await listed(), true, 'the query is not listed in SHOW QUERIES');
      const stopped = Date.now();
      await cancel();
      const answer = await running;
      assert.ok(Date.now() - stopped < 1000, 'Stop took too long');
      assert.deepEqual(answer, { success: false, error: 'Query cancelled' });
      // The server ends a killed query at its next data block.
      let gone = false;
      for (let i = 0; i < 20 && !gone; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        gone = !(await listed());
        // eslint-disable-next-line no-await-in-loop
        if (!gone) await sleep(500);
      }
      assert.equal(gone, true, 'the server query still runs 10 seconds after KILL QUERY');
    });
  },
  teardown: [`DROP DATABASE IF EXISTS ${DB}`],
});
