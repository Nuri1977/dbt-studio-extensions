// Live tests against a real MonetDB server (the monetdb/monetdb Docker
// image, or a server you point them at) through monetdbd's port. Not part
// of `npm test`: run `npm run test:live` at the repository root. Skipped
// unless MONETDB_HOST is set and the port answers.
//
// The check schema is made and dropped with MonetDB SQL through the
// extension's own query.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const schema = 'studio_live';
const table = `${schema}.live_orders`;
// A function that counts to n one step at a time: seconds of work with
// almost no memory, for the Stop and query timeout checks.
const spin = `${schema}.spin`;
const SPIN = 'SELECT studio_live.spin(600000000) AS n';

suite({
  name: 'MonetDB',
  prefix: 'MONETDB',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'monetdb',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 50000),
    database: e.text('DATABASE', 'monetdb'),
    username: e.text('USER', 'monetdb'),
    password: e.text('PASSWORD', 'monetdb'),
    schema: '',
    showSystemTables: false,
    queryTimeout: '',
  }),
  setup: [
    `DROP SCHEMA IF EXISTS ${schema} CASCADE`,
    `CREATE SCHEMA ${schema}`,
    `CREATE TABLE ${table} (
  order_id BIGINT PRIMARY KEY,
  customer VARCHAR(20) NOT NULL,
  amount DECIMAL(10, 2),
  order_date DATE,
  paid_at TIMESTAMP,
  ref UUID,
  note CLOB
)`,
    `INSERT INTO ${table} VALUES
  (1, 'ada', 12.50, DATE '2026-01-02', TIMESTAMP '2026-01-02 10:11:12.345', '8f1a2b3c-1111-2222-3333-444455556666', 'first' || E'\\n' || 'order, "quoted"'),
  (9007199254740993, 'linus', 7.25, DATE '2026-02-03', NULL, NULL, NULL)`,
    `CREATE TABLE ${schema}.live_lines (order_id BIGINT REFERENCES ${table} (order_id), line_no INT, PRIMARY KEY (order_id, line_no))`,
    `CREATE VIEW ${schema}.live_totals AS SELECT customer, SUM(amount) AS total FROM ${table} GROUP BY customer`,
    `CREATE FUNCTION ${spin}(n BIGINT) RETURNS BIGINT BEGIN DECLARE i BIGINT; SET i = 0; WHILE i < n DO SET i = i + 1; END WHILE; RETURN i; END`,
  ],
  checkSql: `SELECT order_id, customer, amount, order_date, paid_at, ref, note FROM ${table} ORDER BY customer`,
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['order_id', 'customer', 'amount', 'order_date', 'paid_at', 'ref', 'note']);
    assert.deepEqual(result.fields.map((f) => f.type), ['BIGINT', 'VARCHAR', 'DECIMAL', 'DATE', 'TIMESTAMP', 'UUID', 'CLOB']);
    assert.deepEqual(rows[0], {
      order_id: 1,
      customer: 'ada',
      amount: '12.50',
      order_date: '2026-01-02',
      paid_at: '2026-01-02 10:11:12.345000',
      ref: '8f1a2b3c-1111-2222-3333-444455556666',
      note: 'first\norder, "quoted"',
    });
    // Past 2^53: kept as text, every digit.
    assert.equal(rows[1].order_id, '9007199254740993');
    assert.equal(rows[1].paid_at, null);
  },
  // The inner ORDER BY must hold once the wrapper is taken off.
  notebookSql: `SELECT customer, SUM(amount) AS total FROM ${table} GROUP BY customer ORDER BY total DESC;`,
  expectNotebook: (rows) => {
    assert.deepEqual(rows, [
      { customer: 'ada', total: '12.50' },
      { customer: 'linus', total: '7.25' },
    ]);
  },
  badSql: `SELECT no_such_column FROM ${table}`,
  table: { name: 'live_orders', schema },
  pickers: [
    {
      channel: 'monetdb:list-schemas',
      expect: (items) => assert.ok(hasItem(items, schema) && hasItem(items, 'sys'), JSON.stringify(items)),
    },
  ],
  dbt: false,
  extra: ({ it, run, def, conn, notebook }) => {
    it('a bad statement shows the server message and its SQLSTATE', async () => {
      const bad = await run(`SELECT no_such_column FROM ${table}`);
      assert.match(bad.error, /identifier 'no_such_column' unknown \(SQLSTATE 42000\)$/);
      const parse = await run('SELEC 1');
      assert.match(parse.error, /syntax error[\s\S]*\(SQLSTATE 42000\)/);
    });

    it('a wrong password, a missing database and a missing schema get a clear message', async () => {
      await assert.rejects(def.test({ ...conn, password: 'studio-live-wrong' }), /invalid credentials for user[\s\S]*Check the user and password/);
      await assert.rejects(def.test({ ...conn, database: 'studio_live_nodb' }), /no such database 'studio_live_nodb'/);
      await assert.rejects(def.test({ ...conn, schema: 'studio_live_no_schema' }), /Schema \(studio_live_no_schema\) missing/);
    });

    it('the schema setting resolves unqualified names', async () => {
      const result = await def.query({ ...conn, schema }, 'SELECT COUNT(*) AS n FROM live_orders', {});
      assert.deepEqual(result.data, [{ n: 2 }]);
    });

    it('a notebook cell is cut to its cap, and DML answers the count', async () => {
      const capped = await run(notebook(`SELECT order_id FROM ${table} ORDER BY order_id`, 1));
      assert.equal(capped.success, true, capped.error);
      assert.deepEqual(capped.data, [{ order_id: 1 }]);
      const updated = await run(`UPDATE ${table} SET customer = customer WHERE order_id > 0`);
      assert.deepEqual(updated, { success: true, data: [], fields: [], rowCount: 2 });
    });

    it('reads past the first answer with Xexport and stops at the row cap', async () => {
      const many = await run('SELECT value FROM generate_series(1, 2502)');
      assert.equal(many.success, true, many.error);
      assert.equal(many.rowCount, 2501);
      assert.equal(many.data[2500].value, 2501);
      const capped = await run('SELECT value FROM generate_series(1, 20000)');
      assert.equal(capped.rowCount, 10000);
    });

    it('several statements run in turn and the grid shows the last', async () => {
      const result = await run(`UPDATE ${table} SET amount = amount WHERE order_id = 1; SELECT COUNT(*) AS n FROM ${table};`);
      assert.deepEqual(result.data, [{ n: 2 }]);
    });

    it('typed values: HUGEINT, BOOLEAN, BLOB, JSON, intervals and time zones', async () => {
      const result = await run(
        "SELECT CAST(170141183460469231731687303715884105727 AS HUGEINT) AS h, true AS b, CAST('0102ff' AS BLOB) AS bl, " +
          "CAST('{\"a\": [1, 2]}' AS JSON) AS j, INTERVAL '90' SECOND AS si, TIMESTAMP WITH TIME ZONE '2026-01-02 03:04:05+02:00' AS tz",
      );
      assert.equal(result.success, true, result.error);
      const row = result.data[0];
      assert.equal(row.h, '170141183460469231731687303715884105727');
      assert.equal(row.b, true);
      assert.equal(row.bl, '0x0102ff');
      assert.equal(row.j, '{"a":[1,2]}');
      assert.equal(row.si, '90.000');
      assert.match(row.tz, /^2026-01-0[12] \d\d:04:05\.000000[+-]\d\d:\d\d$/);
    });

    it('the Data tree shows columns in order with MonetDB types, keys and the view', async () => {
      const { tables } = await def.extractSchema(conn);
      const orders = tables.find((t) => t.schema === schema && t.name === 'live_orders');
      assert.deepEqual(orders.columns.map((c) => c.name), ['order_id', 'customer', 'amount', 'order_date', 'paid_at', 'ref', 'note']);
      assert.deepEqual(orders.columns.map((c) => c.typeName), ['BIGINT', 'VARCHAR(20)', 'DECIMAL(10,2)', 'DATE', 'TIMESTAMP', 'UUID', 'CLOB']);
      assert.equal(orders.columns[0].primaryKey, true);
      assert.equal(orders.columns[1].nullable, false);
      const lines = tables.find((t) => t.schema === schema && t.name === 'live_lines');
      assert.deepEqual(lines.columns.map((c) => c.primaryKeySequenceId), [1, 2]);
      assert.equal(lines.columns[0].foreignKeys[0].tableName, 'live_orders');
      assert.equal(lines.columns[0].foreignKeys[0].columnName, 'order_id');
      const view = tables.find((t) => t.schema === schema && t.name === 'live_totals');
      assert.equal(view.type, 'VIEW');
      assert.ok(!tables.some((t) => t.schema === 'sys' && t.name === 'tables'), 'system tables listed');
      const withSystem = await def.extractSchema({ ...conn, showSystemTables: true });
      assert.ok(withSystem.tables.some((t) => t.schema === 'sys' && t.name === 'tables'));
    });

    it('the query timeout makes the server end a long query', async () => {
      const started = Date.now();
      const result = await def.query({ ...conn, queryTimeout: 2 }, SPIN, {});
      assert.equal(result.success, false);
      assert.match(result.error, /aborted due to timeout[\s\S]*query timeout \(2 s\)/);
      assert.ok(Date.now() - started < 10000, 'the timeout did not end it');
    });

    it('Stop frees the grid at once and the server stops the query', async () => {
      let cancel = null;
      const running = def.query(conn, SPIN, { onCancelable: (fn) => (cancel = fn) });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const early = await Promise.race([running, new Promise((resolve) => setTimeout(() => resolve('running'), 10))]);
      assert.equal(early, 'running', JSON.stringify(early));
      const stopped = Date.now();
      await cancel();
      const answer = await running;
      assert.ok(Date.now() - stopped < 2000, 'Stop took too long');
      assert.deepEqual(answer, { success: false, error: 'Query cancelled' });
      await new Promise((resolve) => setTimeout(resolve, 300));
      const left = await run("SELECT tag FROM sys.queue() WHERE status = 'running' AND query LIKE '%studio_live.spin(600000000)%' AND query NOT LIKE '%sys.queue%'");
      assert.deepEqual(left.data, [], 'the server still runs the query');
    });
  },
  teardown: [`DROP SCHEMA IF EXISTS ${schema} CASCADE`],
});
