// Live tests against a real CUBRID server (the cubrid/cubrid Docker image, or
// a server you point them at) through its broker port. Not part of
// `npm test`: run `npm run test:live` at the repository root. Skipped unless
// CUBRID_HOST is set and the port answers.
//
// The check table is made and dropped with CUBRID SQL through the
// extension's own query.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const table = 'studio_live_orders';

suite({
  name: 'CUBRID',
  prefix: 'CUBRID',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'cubrid',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 33000),
    database: e.text('DATABASE', 'demodb'),
    username: e.text('USER', 'dba'),
    password: e.text('PASSWORD', ''),
    owners: '',
    queryTimeout: '',
  }),
  setup: [
    `DROP TABLE IF EXISTS ${table}`,
    `CREATE TABLE ${table} (
  order_id BIGINT PRIMARY KEY,
  customer VARCHAR(20) NOT NULL,
  amount NUMERIC(10, 2),
  ordered DATE,
  paid_at DATETIME,
  tags SET(VARCHAR(10)),
  flags BIT VARYING(16),
  note CLOB
)`,
    `INSERT INTO ${table} VALUES
  (1, 'ada', 12.50, DATE '2026-01-02', DATETIME '2026-01-02 10:11:12.345', {'b', 'a'}, X'cafe', 'first order'),
  (9007199254740993, 'linus', 7.25, DATE '2026-02-03', NULL, NULL, NULL, NULL)`,
  ],
  checkSql: `SELECT order_id, customer, amount, ordered, paid_at, tags, flags, note FROM ${table} ORDER BY customer`,
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['order_id', 'customer', 'amount', 'ordered', 'paid_at', 'tags', 'flags', 'note']);
    assert.deepEqual(result.fields.map((f) => f.type), ['BIGINT', 'VARCHAR', 'NUMERIC', 'DATE', 'DATETIME', 'SET', 'BIT VARYING', 'CLOB']);
    assert.deepEqual(rows[0], {
      order_id: 1,
      customer: 'ada',
      amount: '12.50',
      ordered: '2026-01-02',
      paid_at: '2026-01-02 10:11:12.345',
      tags: "{'a', 'b'}",
      flags: '0xcafe',
      note: 'first order',
    });
    // Past 2^53: kept as text, every digit.
    assert.equal(rows[1].order_id, '9007199254740993');
    assert.equal(rows[1].paid_at, null);
    assert.equal(rows[1].tags, null);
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
  table: { name: table, schema: 'dba' },
  pickers: [
    {
      channel: 'cubrid:list-owners',
      expect: (items) => assert.ok(hasItem(items, 'dba') && hasItem(items, 'public'), JSON.stringify(items)),
    },
  ],
  dbt: false,
  extra: ({ it, run, def, conn, notebook }) => {
    it('a bad statement shows the server message and its CUBRID error code', async () => {
      const bad = await run(`SELECT no_such_column FROM ${table}`);
      assert.match(bad.error, /no_such_column[\s\S]*\(CUBRID error -\d+\)$/);
      const missing = await run('SELECT * FROM studio_live_no_such_table');
      assert.match(missing.error, /Unknown class "dba\.studio_live_no_such_table"[\s\S]*\(CUBRID error -493\)/);
    });

    it('a wrong password and an unknown database get a hint', async () => {
      await assert.rejects(def.test({ ...conn, password: 'studio-live-wrong' }), /CUBRID error -171\)\nCheck the user and password/);
      await assert.rejects(def.test({ ...conn, database: 'studio_live_nodb' }), /cubrid server start studio_live_nodb/);
    });

    it('a notebook cell is cut to its cap, and DML answers the count', async () => {
      const capped = await run(notebook(`SELECT order_id FROM ${table} ORDER BY order_id`, 1));
      assert.equal(capped.success, true, capped.error);
      assert.deepEqual(capped.data, [{ order_id: 1 }]);
      const updated = await run(`UPDATE ${table} SET customer = customer WHERE order_id > 0`);
      assert.deepEqual(updated, { success: true, data: [], fields: [], rowCount: 2 });
      const shown = await run(notebook('SHOW TABLES', 500));
      assert.ok(shown.data.some((row) => Object.values(row).includes(table)), JSON.stringify(shown.data.slice(0, 5)));
    });

    it('fetches past the first batch and stops at the row cap', async () => {
      const many = await run('SELECT ROWNUM AS n FROM db_class a, db_class b, db_class c LIMIT 2500');
      assert.equal(many.success, true, many.error);
      assert.equal(many.rowCount, 2500);
      assert.equal(many.data[2499].n, 2500);
      const capped = await run('SELECT ROWNUM AS n FROM db_class a, db_class b, db_class c LIMIT 12000');
      assert.equal(capped.rowCount, 10000);
    });

    it('several statements run in turn and the grid shows the last', async () => {
      const result = await run(`UPDATE ${table} SET amount = amount WHERE order_id = 1; SELECT COUNT(*) AS n FROM ${table};`);
      assert.deepEqual(result.data, [{ n: 2 }]);
    });

    it('the Data tree shows the columns in order with CUBRID types and the primary key', async () => {
      const { tables } = await def.extractSchema(conn);
      const found = tables.find((t) => t.schema === 'dba' && t.name === table);
      assert.deepEqual(found.columns.map((c) => c.name), ['order_id', 'customer', 'amount', 'ordered', 'paid_at', 'tags', 'flags', 'note']);
      assert.deepEqual(found.columns.map((c) => c.typeName), [
        'BIGINT',
        'VARCHAR(20)',
        'NUMERIC(10,2)',
        'DATE',
        'DATETIME',
        'SET OF VARCHAR',
        'BIT VARYING(16)',
        'CLOB',
      ]);
      assert.equal(found.columns[0].primaryKey, true);
      assert.equal(found.columns[1].nullable, false);
      assert.ok(!tables.some((t) => t.name === 'db_class'), 'system classes listed');
      const limited = await def.extractSchema({ ...conn, owners: 'public' });
      assert.ok(!limited.tables.some((t) => t.name === table));
    });

    it('the query timeout makes the server end a long statement', async () => {
      const started = Date.now();
      const result = await def.query({ ...conn, queryTimeout: 2 }, 'SELECT COUNT(*) FROM db_attribute a, db_attribute b, db_attribute c, db_attribute d', {});
      assert.equal(result.success, false);
      assert.match(result.error, /interrupted[\s\S]*query timeout \(2 s\)/i);
      assert.ok(Date.now() - started < 10000, 'the timeout did not end it');
    });

    // A cross join of the catalog counts for minutes, so it can be stopped.
    it('Stop frees the grid at once and the broker cancels the statement', async () => {
      let cancel = null;
      const running = def.query(conn, 'SELECT COUNT(*) FROM db_attribute a, db_attribute b, db_attribute c, db_attribute d', {
        onCancelable: (fn) => (cancel = fn),
      });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const early = await Promise.race([running, new Promise((resolve) => setTimeout(() => resolve('running'), 10))]);
      assert.equal(early, 'running', JSON.stringify(early));
      const stopped = Date.now();
      await cancel();
      const answer = await running;
      assert.ok(Date.now() - stopped < 2000, 'Stop took too long');
      assert.deepEqual(answer, { success: false, error: 'Query cancelled' });
      const next = await run('SELECT 1 AS ok FROM db_root');
      assert.deepEqual(next.data, [{ ok: 1 }]);
    });
  },
  teardown: [`DROP TABLE IF EXISTS ${table}`],
});
