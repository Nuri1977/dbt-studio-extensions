// Live tests against a real Apache Drill (the apache/drill Docker image in
// embedded mode, or a Drillbit you point them at). Not part of `npm test`:
// run `npm run test:live` at the repository root. Skipped unless DRILL_HOST
// is set and the server answers.
//
// The check data is a Parquet table made with CREATE TABLE AS in a writable
// workspace (dfs.tmp by default, DRILL_WORKSPACE to change it).
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const workspace = process.env.DRILL_WORKSPACE || 'dfs.tmp';
const table = 'live_orders';
const view = 'live_orders_view';
// A query that runs long enough to be stopped: a join that multiplies the
// rows of the sample data shipped with Drill.
const slow = () =>
  'SELECT count(*) AS c FROM cp.`employee.json` a JOIN cp.`employee.json` b ON a.gender = b.gender ' +
  'JOIN cp.`employee.json` c ON b.gender = c.gender JOIN cp.`employee.json` d ON c.gender = d.gender ' +
  `WHERE a.employee_id > ${Math.floor(Math.random() * 5)}`;

suite({
  name: 'Apache Drill',
  prefix: 'DRILL',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'drill',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 8047),
    https: e.flag('HTTPS'),
    trustServerCertificate: e.flag('TRUST_CERT'),
    authType: e.has('PASSWORD') ? e.text('AUTH', 'form') : 'none',
    username: e.text('USER', ''),
    password: e.text('PASSWORD', ''),
  }),
  setup: [
    `DROP VIEW IF EXISTS ${workspace}.${view}`,
    `DROP TABLE IF EXISTS ${workspace}.${table}`,
    `CREATE TABLE ${workspace}.${table} AS SELECT * FROM (VALUES
  (CAST(1 AS BIGINT), 'ada', CAST(12.50 AS DECIMAL(10,2)), DATE '2026-01-02'),
  (CAST(9007199254740993 AS BIGINT), 'linus', CAST(7.25 AS DECIMAL(10,2)), DATE '2026-02-03')
) AS t(id, customer, amount, ordered)`,
    `CREATE OR REPLACE VIEW ${workspace}.${view} AS SELECT CAST(id AS BIGINT) AS id, CAST(customer AS VARCHAR(20)) AS customer FROM ${workspace}.${table}`,
  ],
  checkSql: `SELECT id, customer, amount, ordered FROM ${workspace}.${table} ORDER BY customer`,
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['id', 'customer', 'amount', 'ordered']);
    assert.deepEqual(rows[0], { id: 1, customer: 'ada', amount: '12.50', ordered: '2026-01-02' });
    // BIGINT beyond 2^53 stays exact.
    assert.equal(rows[1].id, '9007199254740993');
  },
  // The notebook cap goes to autoLimit: the ORDER BY holds.
  notebookSql: `SELECT customer, amount FROM ${workspace}.${table} ORDER BY amount ASC`,
  expectNotebook: (rows) => {
    assert.deepEqual(rows, [
      { customer: 'linus', amount: '7.25' },
      { customer: 'ada', amount: '12.50' },
    ]);
  },
  table: { schema: workspace, name: table },
  pickers: [
    {
      channel: 'drill:list-schemas',
      expect: (items) => {
        assert.ok(hasItem(items, workspace), JSON.stringify(items));
        assert.ok(!hasItem(items, 'information_schema'), JSON.stringify(items));
      },
    },
  ],
  dbt: false,
  extra: ({ it, run, def, conn, ext, notebook }) => {
    it('shows the view with its typed columns in the Data tree', async () => {
      const { tables } = await def.extractSchema(conn);
      const found = tables.find((t) => t.schema === workspace && t.name === view);
      assert.ok(found, 'view not in the Data tree');
      assert.equal(found.type, 'VIEW');
      assert.deepEqual(found.columns.map((c) => c.name), ['id', 'customer']);
      assert.ok(!tables.some((t) => /^(information_schema|sys)$/i.test(t.schema)), 'a system schema is shown');
    });

    it('reads the sample data on the classpath with a notebook cap of 3', async () => {
      const result = await run(notebook('SELECT employee_id, full_name FROM cp.`employee.json` ORDER BY employee_id', 3));
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data.map((r) => r.employee_id), [1, 2, 4]);
    });

    it('carries USE on to the next statements of a run', async () => {
      const result = await run(`USE ${workspace}; SELECT count(*) AS n FROM ${table}`);
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data, [{ n: 2 }]);
    });

    it('gives the error position as written (the marker line does not count)', async () => {
      const result = await run('SELECT * FROM studio_live_no_such_table_x');
      assert.equal(result.success, false);
      assert.match(result.error, /line 1, column 15/);
      assert.match(result.error, /studio_live_no_such_table_x/);
    });

    it('answers the server version', async () => {
      const answer = await ext.invoke('drill:server-version', conn);
      assert.equal(answer.ok, true, answer.error);
      assert.match(answer.version, /^\d+\.\d+/);
    });

    it('Stop cancels a running query on the Drillbit', async () => {
      let cancel = null;
      const started = Date.now();
      const running = def.query(conn, slow(), { onCancelable: (fn) => (cancel = fn) });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      assert.equal(typeof cancel, 'function');
      await cancel();
      const answer = await running;
      assert.deepEqual(answer, { success: false, error: 'Query cancelled' });
      assert.ok(Date.now() - started < 10000, 'took too long');
      // Nothing of ours is left running.
      const profiles = await fetchRunning(conn);
      assert.deepEqual(profiles.filter((q) => /rosetta-studio:/.test(q.query) && /employee/.test(q.query)), []);
    });
  },
  teardown: [`DROP VIEW IF EXISTS ${workspace}.${view}`, `DROP TABLE IF EXISTS ${workspace}.${table}`],
});

// The running queries, read the way Stop reads them (no sign-in: the local
// test server has none).
async function fetchRunning(conn) {
  if (conn.authType !== 'none') return [];
  const scheme = conn.https ? 'https' : 'http';
  for (let i = 0; i < 10; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    const answer = await fetch(`${scheme}://${conn.host}:${conn.port}/profiles/running.json`);
    // eslint-disable-next-line no-await-in-loop
    const json = await answer.json();
    const mine = (json.runningQueries || []).filter((q) => /rosetta-studio:/.test(q.query) && /employee/.test(q.query));
    if (!mine.length) return [];
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return [{ query: 'rosetta-studio: employee still running' }];
}
