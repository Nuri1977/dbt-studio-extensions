// Live tests against a real YDB (local-ydb in Docker: see
// scripts/live/compose.yml; or a cluster with YDB_SSL=1 and a sign-in).
// Not part of `npm test`: run `npm run test:live` at the repository root.
// Skipped unless YDB_HOST is set and the server answers.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

// The folder the check tables go in. YQL cannot remove a folder, so an
// empty studio_live folder stays after the run (`ydb scheme rmdir` removes it).
const folder = 'studio_live';

suite({
  name: 'YDB',
  prefix: 'YDB',
  dir: path.join(__dirname, '..'),
  conn: (e) => {
    const authType = e.text('AUTH', e.has('TOKEN') ? 'token' : e.has('USER') ? 'static' : 'anonymous');
    return {
      type: 'ydb',
      name: 'live',
      host: e.text('HOST'),
      port: e.number('PORT', e.flag('SSL') ? 2135 : 2136),
      database: e.text('DATABASE', '/local'),
      ssl: e.flag('SSL'),
      caFile: e.text('CA_FILE', ''),
      authType,
      username: e.text('USER', ''),
      password: e.text('PASSWORD', ''),
      token: e.text('TOKEN', ''),
      schema: e.text('SCHEMA', ''),
      skipDiscovery: e.flag('SKIP_DISCOVERY'),
    };
  },
  // Schema and data statements cannot share a query in YQL: one each.
  setup: [
    `DROP VIEW IF EXISTS \`${folder}/live_totals\``,
    `DROP TABLE IF EXISTS \`${folder}/live_orders\``,
    `CREATE TABLE \`${folder}/live_orders\` (id Int64 NOT NULL, customer Utf8, amount Decimal(10,2), ordered Date, PRIMARY KEY (id))`,
    `UPSERT INTO \`${folder}/live_orders\` (id, customer, amount, ordered) VALUES
      (1, 'ada'u, CAST('12.50' AS Decimal(10,2)), Date('2026-01-02')),
      (9007199254740993, 'linus'u, CAST('7.25' AS Decimal(10,2)), Date('2026-02-03'))`,
    `CREATE VIEW \`${folder}/live_totals\` WITH (security_invoker = TRUE) AS
      SELECT customer, SUM(amount) AS total FROM \`${folder}/live_orders\` GROUP BY customer`,
  ],
  checkSql: `SELECT id, customer, amount, ordered FROM \`${folder}/live_orders\` ORDER BY customer`,
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['id', 'customer', 'amount', 'ordered']);
    assert.equal(rows[0].customer, 'ada');
    assert.equal(rows[0].amount, '12.50');
    assert.equal(rows[0].ordered, '2026-01-02');
    assert.equal(rows[1].id, '9007199254740993');
  },
  notebookSql: `SELECT customer, total FROM \`${folder}/live_totals\` ORDER BY total DESC`,
  expectNotebook: (rows) => {
    assert.deepEqual(rows.map((r) => [r.customer, r.total]), [['ada', '12.50'], ['linus', '7.25']]);
  },
  table: { schema: folder, name: 'live_orders' },
  pickers: [{ channel: 'ydb:list-directories', expect: (items) => assert.ok(hasItem(items, folder), JSON.stringify(items)) }],
  extra: ({ it, def, conn }) => {
    it('the Data tree shows the view with its columns', async () => {
      const { tables } = await def.extractSchema(conn);
      const view = tables.find((t) => t.schema === folder && t.name === 'live_totals');
      assert.ok(view, 'view not found');
      assert.equal(view.type, 'VIEW');
      assert.deepEqual(view.columns.map((c) => c.name), ['customer', 'total']);
    });

    it('PRAGMA and named expressions run before a capped notebook SELECT', async () => {
      const sql = `PRAGMA TablePathPrefix("${conn.database}/${folder}");\n$big = 1000;\nSELECT id FROM live_orders WHERE id > $big`;
      const result = await def.query(conn, `SELECT * FROM (\n${sql}\n) AS rs_result LIMIT 500`, {});
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data, [{ id: '9007199254740993' }]);
    });

    it('Stop ends a running query', async () => {
      let cancel = null;
      const started = Date.now();
      const running = def.query(
        conn,
        'SELECT SUM(x) AS s FROM AS_TABLE(ListMap(ListFromRange(0ul, 2000000000ul), ($x) -> (AsStruct($x AS x))))',
        { onCancelable: (fn) => (cancel = fn) },
      );
      await new Promise((resolve) => setTimeout(resolve, 1500));
      assert.equal(typeof cancel, 'function');
      await cancel();
      const answer = await running;
      assert.ok(Date.now() - started < 15000, 'took too long');
      assert.equal(answer.success, false);
      assert.equal(answer.error, 'Query cancelled');
      // The connection is still usable.
      const after = await def.query(conn, 'SELECT 1 AS ok', {});
      assert.equal(after.success, true, after.error);
    });
  },
  teardown: [`DROP VIEW IF EXISTS \`${folder}/live_totals\``, `DROP TABLE IF EXISTS \`${folder}/live_orders\``],
});
