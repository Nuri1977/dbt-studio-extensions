// Live tests against a real Couchbase Server (the couchbase/server Docker
// image, or a cluster you point them at). Not part of `npm test`: run
// `npm run test:live` at the repository root. Skipped unless COUCHBASE_HOST
// is set and the Query service answers.
//
// The check data lives in the scope `studio_live` of the bucket
// COUCHBASE_BUCKET (default `demo`, which must exist): a collection
// `live_orders` with two documents and a primary index. The scope is
// dropped at the end.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem, env, reachable } = require('../../../scripts/live/harness.cjs');

const e = env('COUCHBASE');
const bucket = e.text('BUCKET', 'demo');
const scope = 'studio_live';
const keyspace = `\`${bucket}\`.${scope}.live_orders`;

const connOf = (v) => ({
  type: 'couchbase',
  name: 'live',
  host: v.text('HOST'),
  ssl: v.flag('SSL'),
  trustServerCertificate: v.flag('TRUST_CERT'),
  managementPort: v.number('MANAGEMENT_PORT', v.flag('SSL') ? 18091 : 8091),
  queryPort: v.number('PORT', v.flag('SSL') ? 18093 : 8093),
  username: v.text('USER', 'Administrator'),
  password: v.text('PASSWORD', ''),
  requestPlus: true,
});

// A new scope and collection take a moment to show in the Query service,
// so they are made here, with retries, before the suite's own setup.
test.before(async () => {
  const conn = connOf(e);
  if (!conn.host || !(await reachable(conn.host, conn.queryPort))) return;
  const { query } = require('../main.js').internals;
  const retry = async (sql, ok = () => true) => {
    let last = null;
    for (let i = 0; i < 30; i += 1) {
      last = await query(conn, sql, {});
      if (last.success && ok(last)) return last;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    throw new Error(`${sql}\n${last && last.error}`);
  };
  await query(conn, `DROP SCOPE \`${bucket}\`.${scope} IF EXISTS`, {});
  await retry(`CREATE SCOPE \`${bucket}\`.${scope} IF NOT EXISTS`);
  await retry(`CREATE COLLECTION ${keyspace} IF NOT EXISTS`);
  await retry(`CREATE PRIMARY INDEX IF NOT EXISTS ON ${keyspace}`);
  await retry(`SELECT RAW state FROM system:indexes WHERE bucket_id = "${bucket}" AND scope_id = "${scope}" AND keyspace_id = "live_orders"`, (r) =>
    r.data.some((row) => row.value === 'online'),
  );
});

suite({
  name: 'Couchbase',
  prefix: 'COUCHBASE',
  dir: path.join(__dirname, '..'),
  conn: connOf,
  setup: [
    `UPSERT INTO ${keyspace} (KEY, VALUE) VALUES
      ("order::1", {"id": 1, "customer": "ada", "amount": 12.5, "ordered": "2026-01-02", "address": {"city": "London"}}),
      ("order::2", {"id": 9007199254740993, "customer": "linus", "amount": 7.25, "ordered": "2026-02-03", "address": {"city": "Helsinki"}, "tags": ["vip"]})`,
  ],
  checkSql: `SELECT o.id, o.customer, o.amount, o.ordered, o.address.city AS city FROM ${keyspace} AS o ORDER BY o.customer`,
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['id', 'customer', 'amount', 'ordered', 'city']);
    assert.deepEqual(result.fields.map((f) => f.type), ['number', 'string', 'number', 'string', 'string']);
    assert.deepEqual(rows[0], { id: 1, customer: 'ada', amount: 12.5, ordered: '2026-01-02', city: 'London' });
    assert.equal(rows[1].id, '9007199254740993');
  },
  notebookSql: `SELECT o.customer, SUM(o.amount) AS total FROM ${keyspace} AS o GROUP BY o.customer ORDER BY total DESC`,
  expectNotebook: (rows) => {
    assert.deepEqual(rows, [
      { customer: 'ada', total: 12.5 },
      { customer: 'linus', total: 7.25 },
    ]);
  },
  badSql: `SELECT * FROM \`${bucket}\`.${scope}.studio_live_no_such_collection`,
  table: { schema: `${bucket}.${scope}`, name: 'live_orders' },
  pickers: [
    { channel: 'couchbase:list-buckets', expect: (items) => assert.ok(hasItem(items, bucket), JSON.stringify(items)) },
    {
      channel: 'couchbase:list-scopes',
      args: (conn) => [{ ...conn, bucket }],
      expect: (items) => {
        assert.ok(hasItem(items, scope), JSON.stringify(items));
        assert.ok(!hasItem(items, '_system'), JSON.stringify(items));
      },
    },
  ],
  dbt: false,
  extra: ({ it, run, def, conn, notebook }) => {
    it('SELECT * shows each document\'s fields as columns, nested ones as JSON', async () => {
      const result = await run(`SELECT * FROM ${keyspace} AS o WHERE o.customer = "linus"`);
      assert.equal(result.success, true, result.error);
      assert.equal(result.data.length, 1);
      assert.equal(result.data[0].address, '{"city":"Helsinki"}');
      assert.equal(result.data[0].tags, '["vip"]');
      assert.equal(result.data[0].id, '9007199254740993');
    });

    it('runs a Data tree query, where Studio quotes bucket.scope as one name', async () => {
      const result = await run(`SELECT * FROM \`${bucket}.${scope}\`.live_orders LIMIT 100`);
      assert.equal(result.success, true, result.error);
      assert.equal(result.data.length, 2);
    });

    it('names a collection alone with the bucket and scope of the connection', async () => {
      const result = await def.query({ ...conn, bucket, scope }, 'SELECT RAW customer FROM live_orders ORDER BY customer', {});
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data, [{ value: 'ada' }, { value: 'linus' }]);
    });

    it('a notebook cell of a write runs, and a capped cell shows the cap', async () => {
      const write = await run(notebook(`UPDATE ${keyspace} SET seen = true WHERE customer = "ada"`));
      assert.equal(write.success, true, write.error);
      assert.equal(write.data[0].mutationCount, 1);
      const capped = await run(notebook(`SELECT o.id FROM ${keyspace} AS o ORDER BY o.customer`, 1));
      assert.equal(capped.success, true, capped.error);
      assert.equal(capped.data.length, 1);
    });

    it('the Data tree shows the collection\'s inferred fields', async () => {
      const { tables } = await def.extractSchema(conn);
      const table = tables.find((t) => t.schema === `${bucket}.${scope}` && t.name === 'live_orders');
      const columns = Object.fromEntries(table.columns.map((c) => [c.name, c]));
      assert.equal(columns.customer.typeName, 'string');
      assert.equal(columns.address.typeName, 'object');
      assert.equal(columns.tags.nullable, true);
      assert.ok(!tables.some((t) => t.schema.endsWith('._system')), 'the _system scope is shown');
    });

    // Our statements still running after a Stop.
    const leftOver = async () => {
      // (Leaving out this statement itself.)
      const answer = await run('SELECT r.clientContextID AS id, r.statement FROM system:active_requests AS r');
      assert.equal(answer.success, true, answer.error);
      return answer.data
        .filter((row) => /^rosetta-studio-/.test(row.id || '') && !/active_requests/.test(row.statement || ''))
        .map((row) => row.id);
    };

    it('Stop ends a running statement on the server', async () => {
      let cancel = null;
      const started = Date.now();
      const running = def.query(conn, 'SELECT COUNT(*) AS n FROM ARRAY_RANGE(0, 2000000) AS a UNNEST ARRAY_RANGE(0, 20) AS b', {
        onCancelable: (fn) => (cancel = fn),
      });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      assert.equal(typeof cancel, 'function');
      assert.equal((await leftOver()).length, 1, 'the statement is not running');
      await cancel();
      const answer = await running;
      assert.ok(Date.now() - started < 15000, 'took too long');
      assert.deepEqual(answer, { success: false, error: 'Query cancelled' });
      let left = await leftOver();
      for (let i = 0; i < 10 && left.length; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        left = await leftOver();
      }
      assert.deepEqual(left, []);
    });
  },
  teardown: [`DROP SCOPE \`${bucket}\`.${scope} IF EXISTS`],
});
