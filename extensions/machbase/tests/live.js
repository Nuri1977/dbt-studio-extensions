// Live tests against a real Machbase Neo (the machbase/machbase-neo Docker
// image, or a server you point them at). Not part of `npm test`: run
// `npm run test:live` at the repository root. Skipped unless MACHBASE_HOST
// is set and the server answers.
//
// The check data is a TAG table, a LOG table and a LOOKUP table made by the
// tests themselves (live_tags, live_orders, live_sites), and a LOG table
// of 4096 rows (live_slow) for a join that runs long enough to be stopped.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite } = require('../../../scripts/live/harness.cjs');

// 1 -> 2 -> 4 ... -> 4096 rows: each insert copies the table into itself.
const doubling = Array.from({ length: 12 }, () => 'INSERT INTO live_slow SELECT id + (SELECT count(*) FROM live_slow), v FROM live_slow');
// A three-way join of 4096 rows on one value: minutes of work.
const slow = () =>
  'SELECT count(*) FROM live_slow a, live_slow b, live_slow c WHERE a.v = b.v AND b.v = c.v ' +
  `AND a.id < ${300 + Math.floor(Math.random() * 50)}`;

suite({
  name: 'Machbase Neo',
  prefix: 'MACHBASE',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'machbase',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 5654),
    https: e.flag('HTTPS'),
    trustServerCertificate: e.flag('TRUST_CERT'),
    authType: e.has('TOKEN') ? 'token' : 'password',
    username: e.text('USER', 'sys'),
    password: e.text('PASSWORD', 'manager'),
    token: e.text('TOKEN', ''),
    timeZone: 'UTC',
  }),
  setup: [
    'DROP TABLE IF EXISTS live_tags',
    'DROP TABLE IF EXISTS live_orders',
    'DROP TABLE IF EXISTS live_sites',
    'DROP TABLE IF EXISTS live_slow',
    'CREATE TAG TABLE live_tags (name VARCHAR(40) PRIMARY KEY, time DATETIME BASETIME, value DOUBLE SUMMARIZED) METADATA (unit VARCHAR(10))',
    "INSERT INTO live_tags (name, time, value) VALUES ('pump.temp', TO_DATE('2026-12-01 10:00:00 123:456:789', 'YYYY-MM-DD HH24:MI:SS mmm:uuu:nnn'), 21.5)",
    "INSERT INTO live_tags (name, time, value) VALUES ('pump.temp', TO_DATE('2026-12-01 10:01:00'), 22.25)",
    "INSERT INTO live_tags (name, time, value) VALUES ('pump.rpm', TO_DATE('2026-12-01 10:00:30'), 1480)",
    'CREATE TABLE live_orders (id LONG, customer VARCHAR(20), amount DOUBLE, ordered DATETIME, address IPV4)',
    "INSERT INTO live_orders VALUES (1, 'ada', 12.5, TO_DATE('2026-01-02 00:00:00'), '10.0.0.1')",
    "INSERT INTO live_orders VALUES (9007199254740993, 'linus', 7.25, TO_DATE('2026-02-03 04:05:06'), NULL)",
    'CREATE LOOKUP TABLE live_sites (id INTEGER PRIMARY KEY, site VARCHAR(20))',
    "INSERT INTO live_sites VALUES (1, 'north')",
    'CREATE TABLE live_slow (id LONG, v DOUBLE)',
    'INSERT INTO live_slow VALUES (1, 1.0)',
    ...doubling,
  ],
  checkSql: 'SELECT id, customer, amount, ordered, address FROM live_orders ORDER BY customer',
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    // Machbase keeps the names as written in the select list (SELECT * gives
    // upper case).
    assert.deepEqual(result.fields.map((f) => f.name), ['id', 'customer', 'amount', 'ordered', 'address']);
    assert.deepEqual(rows[0], { id: 1, customer: 'ada', amount: 12.5, ordered: '2026-01-02 00:00:00', address: '10.0.0.1' });
    // LONG beyond 2^53 stays exact.
    assert.equal(rows[1].id, '9007199254740993');
    assert.equal(rows[1].address, null);
  },
  // The notebook wrapper keeps the ORDER BY of the query inside it.
  notebookSql: 'SELECT name, time, value FROM live_tags ORDER BY time DESC',
  expectNotebook: (rows) => {
    assert.deepEqual(rows, [
      { name: 'pump.temp', time: '2026-12-01 10:01:00', value: 22.25 },
      { name: 'pump.rpm', time: '2026-12-01 10:00:30', value: 1480 },
      { name: 'pump.temp', time: '2026-12-01 10:00:00.123456789', value: 21.5 },
    ]);
  },
  table: { schema: 'SYS', name: 'LIVE_TAGS' },
  dbt: false,
  extra: ({ it, run, def, conn, ext }) => {
    it('shows each kind of table with its Machbase column roles in the Data tree', async () => {
      const { tables } = await def.extractSchema(conn);
      const find = (name) => tables.find((t) => t.schema === 'SYS' && t.name === name);
      const tags = find('LIVE_TAGS');
      assert.equal(tags.type, 'TAG TABLE');
      assert.deepEqual(
        tags.columns.map((c) => [c.name, c.typeName, c.primaryKey, c.nullable]),
        [
          ['NAME', 'VARCHAR(40) TAG NAME', true, false],
          ['TIME', 'DATETIME BASETIME', false, false],
          ['VALUE', 'DOUBLE SUMMARIZED', false, true],
          ['UNIT', 'VARCHAR(10) METADATA', false, true],
        ],
      );
      assert.equal(find('LIVE_ORDERS').type, 'LOG TABLE');
      assert.deepEqual(find('LIVE_ORDERS').columns.map((c) => c.typeName), ['LONG', 'VARCHAR(20)', 'DOUBLE', 'DATETIME', 'IPV4']);
      assert.equal(find('LIVE_SITES').type, 'LOOKUP TABLE');
      assert.equal(find('LIVE_SITES').columns[0].primaryKey, true);
      // A TAG table's partitions and Machbase Neo's own tables are hidden.
      assert.ok(!tables.some((t) => /^_/.test(t.name)), tables.map((t) => t.name).join(', '));
    });

    // Named zones need the server's time zone database (mounted into the
    // Docker image, which has none).
    it('shows date-times in the connection\'s time zone', async () => {
      const result = await def.query({ ...conn, timeZone: 'Asia/Seoul' }, "SELECT time FROM live_tags WHERE name = 'pump.rpm'");
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data, [{ time: '2026-12-01 19:00:30' }]);
    });

    it('runs the statements of a script one by one, with comments in front', async () => {
      const result = await run("-- a note\nUPDATE live_sites SET site = 'south' WHERE id = 1;\n/* then */ SELECT site FROM live_sites");
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data, [{ site: 'south' }]);
      const insert = await run("INSERT INTO live_sites VALUES (2, 'west')");
      assert.deepEqual(insert, { success: true, data: [], fields: [], rowCount: 1 });
    });

    it('gives Machbase\'s error without its code', async () => {
      const result = await run('SELECT nope FROM live_orders');
      assert.deepEqual(result, { success: false, error: 'Column name (NOPE) not found.' });
    });

    it('answers the server version', async () => {
      const answer = await ext.invoke('machbase:server-version', conn);
      assert.equal(answer.ok, true, answer.error);
      assert.match(answer.version, /^\d+\.\d+/);
    });

    it('refuses a wrong password', async () => {
      if (conn.authType !== 'password') return;
      await assert.rejects(def.test({ ...conn, password: `${conn.password}-wrong` }), /refused the sign-in/);
    });

    it('Stop cancels a running statement on the server', async () => {
      let cancel = null;
      const started = Date.now();
      const running = def.query(conn, slow(), { onCancelable: (fn) => (cancel = fn) });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      assert.equal(typeof cancel, 'function');
      await cancel();
      const answer = await running;
      assert.deepEqual(answer, { success: false, error: 'Query cancelled' });
      assert.ok(Date.now() - started < 10000, 'took too long');
      // Nothing of ours is left running, and the connection still works.
      const left = await run("SELECT SESS_ID, STATE, QUERY FROM V$STMT WHERE QUERY LIKE '%live_slow a, live_slow b%'");
      assert.equal(left.success, true, left.error);
      // Our statement is back to "Prepared"; the lookup itself is left out.
      assert.deepEqual(left.data.filter((r) => r.STATE !== 'Prepared' && !/V\$STMT/.test(r.QUERY)), []);
      assert.deepEqual((await run('SELECT count(*) AS n FROM live_sites')).data, [{ n: 2 }]);
    });

    it('signs in with an API token (made and removed by the test)', async () => {
      if (conn.authType !== 'password') return;
      const made = await rpc(conn, 'token.generate', ['studio-live-test']);
      try {
        const tokenConn = { ...conn, authType: 'token', token: made.token, username: '', password: '' };
        assert.equal(await def.test(tokenConn), true);
        const result = await def.query(tokenConn, "SELECT value FROM live_tags WHERE name = 'pump.rpm'");
        assert.deepEqual(result.data, [{ value: 1480 }]);
      } finally {
        await rpc(conn, 'token.delete', [made.id]);
      }
    });
  },
  teardown: ['DROP TABLE live_slow', 'DROP TABLE live_sites', 'DROP TABLE live_orders', 'DROP TABLE live_tags'],
});

// Machbase Neo's JSON-RPC (the web UI's), signed in with the user name and
// password: used here only to make a throwaway API token.
async function rpc(conn, method, params) {
  const base = `${conn.https ? 'https' : 'http'}://${conn.host}:${conn.port}`;
  const login = await (
    await fetch(`${base}/web/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ loginName: conn.username, password: conn.password }),
    })
  ).json();
  const answer = await (
    await fetch(`${base}/web/api/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${login.accessToken}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    })
  ).json();
  if (answer.error) throw new Error(`${method}: ${answer.error.message}`);
  return answer.result;
}
