// Live tests against a real InterSystems IRIS (the intersystemsdc/iris-community
// Docker image works; see scripts/live/README.md for the password step).
// Not part of `npm test`: run `npm run test:live` at the repository root.
// Skipped unless IRIS_HOST is set and the superserver answers.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const schema = process.env.IRIS_SCHEMA || 'studio_live';

suite({
  name: 'InterSystems IRIS',
  prefix: 'IRIS',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'iris',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 1972),
    namespace: e.text('NAMESPACE', 'USER'),
    username: e.text('USER', '_SYSTEM'),
    password: e.text('PASSWORD', ''),
    schema,
    ssl: e.flag('SSL'),
    trustServerCertificate: e.flag('TRUST_CERT'),
  }),
  // IRIS makes a schema when its first table is created.
  setup: [
    `DROP VIEW IF EXISTS ${schema}.live_totals`,
    `DROP TABLE IF EXISTS ${schema}.live_orders`,
    `CREATE TABLE ${schema}.live_orders (id BIGINT PRIMARY KEY, customer VARCHAR(40), amount NUMERIC(10,2), ordered DATE, paid BIT)`,
    `INSERT INTO ${schema}.live_orders (id, customer, amount, ordered, paid) VALUES (1, 'ada', 12.50, '2026-01-02', 1)`,
    `INSERT INTO ${schema}.live_orders (id, customer, amount, ordered, paid) VALUES (9007199254740993, 'linus', 7.25, '2026-02-03', 0)`,
    `CREATE VIEW ${schema}.live_totals AS SELECT customer, SUM(amount) AS total FROM ${schema}.live_orders GROUP BY customer`,
  ],
  // Unqualified names resolve to SQLUser in IRIS, so the check names its schema.
  checkSql: `SELECT id, customer, amount, ordered, paid FROM ${schema}.live_orders ORDER BY customer`,
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['id', 'customer', 'amount', 'ordered', 'paid']);
    assert.deepEqual(result.fields.map((f) => f.type), ['BIGINT', 'VARCHAR(40)', 'NUMERIC(10,2)', 'DATE', 'BIT']);
    assert.equal(rows[0].customer, 'ada');
    assert.equal(rows[0].amount, '12.50');
    assert.equal(rows[0].ordered, '2026-01-02');
    assert.equal(rows[0].paid, true);
    assert.equal(String(rows[1].id), '9007199254740993');
  },
  notebookSql: `SELECT customer, total FROM ${schema}.live_totals ORDER BY total DESC`,
  table: { schema, name: 'live_orders' },
  pickers: [
    { channel: 'iris:list-schemas', expect: (items) => assert.ok(hasItem(items, schema), JSON.stringify(items)) },
    { channel: 'iris:list-namespaces', expect: (items) => assert.ok(hasItem(items, 'USER'), JSON.stringify(items)) },
  ],
  extra: ({ it, def, conn }) => {
    it('a CTE and a TIMESTAMP come back', async () => {
      const result = await def.query(
        conn,
        "WITH t AS (SELECT CAST('2026-03-04 05:06:07' AS TIMESTAMP) AS ts) SELECT ts FROM t",
        {},
      );
      assert.equal(result.success, true, result.error);
      assert.equal(String(result.data[0].ts).slice(0, 19), '2026-03-04 05:06:07');
    });
    it('the Data tree keeps the primary key and the view', async () => {
      const { tables } = await def.extractSchema(conn);
      const orders = tables.find((t) => t.schema === schema && t.name === 'live_orders');
      assert.deepEqual(orders.columns.filter((c) => c.primaryKey).map((c) => c.name), ['id']);
      assert.ok(tables.some((t) => t.schema === schema && t.name === 'live_totals'), 'view missing');
      assert.ok(!tables.some((t) => /^%|^INFORMATION_SCHEMA$/.test(t.schema)), 'system schemas shown');
    });
    it('Stop ends a running statement', async () => {
      let cancel = null;
      const started = Date.now();
      // A cross join of the class dictionary, long enough to be stopped.
      const running = def.query(
        conn,
        'SELECT COUNT(*) FROM %Dictionary.CompiledProperty a, %Dictionary.CompiledProperty b, %Dictionary.CompiledProperty c',
        { onCancelable: (fn) => (cancel = fn) },
      );
      await new Promise((resolve) => setTimeout(resolve, 1500));
      assert.equal(typeof cancel, 'function');
      await cancel();
      const answer = await running;
      assert.ok(Date.now() - started < 15000, 'took too long');
      assert.equal(answer.success, false);
      assert.equal(answer.error, 'Query cancelled');
    });
  },
  teardown: [`DROP VIEW IF EXISTS ${schema}.live_totals`, `DROP TABLE IF EXISTS ${schema}.live_orders`],
});
