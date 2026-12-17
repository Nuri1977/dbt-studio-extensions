// Live tests against Azure Cosmos DB for NoSQL: the Linux emulator
// (mcr.microsoft.com/cosmosdb/linux/azure-cosmos-emulator:vnext-preview,
// started with --protocol http), or an account you point them at. Not part
// of `npm test`: run `npm run test:live` at the repository root. Skipped
// unless COSMOSDB_HOST is set and the endpoint answers.
//
// Cosmos DB SQL only reads, so the check data is made through the REST API
// (the extension's own signed requests): a database `studio_live` with a
// container `live_orders` (partition key /customer) and a container `burn`
// whose query runs long enough to be stopped. The database is deleted at
// the end.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem, env, reachable } = require('../../../scripts/live/harness.cjs');

const { internals } = require('../main.js');

const e = env('COSMOSDB');
const db = 'studio_live';

const connOf = (v) => ({
  type: 'cosmosdb',
  name: 'live',
  endpoint: `${v.flag('SSL') ? 'https' : 'http'}://${v.text('HOST')}:${v.number('PORT', 8081)}/`,
  accountKey: v.text('KEY', internals.EMULATOR_KEY),
  trustServerCertificate: v.flag('TRUST_CERT'),
  port: v.number('PORT', 8081),
});

const rest = (conn, verb, pathName, type, link, body, headers = {}) =>
  internals.call(conn, {
    verb,
    path: pathName,
    type,
    link,
    // A string body is sent as written (a number past 2^53 keeps its digits).
    body: body === undefined || typeof body === 'string' ? body : JSON.stringify(body),
    headers: body === undefined ? headers : { 'Content-Type': 'application/json', ...headers },
  });

const live = async () => {
  const conn = connOf(e);
  return e.text('HOST') && (await reachable(e.text('HOST'), conn.port)) ? conn : null;
};

test.before(async () => {
  const conn = await live();
  if (!conn) return;
  await rest(conn, 'DELETE', `/dbs/${db}`, 'dbs', `dbs/${db}`).catch(() => {});
  await rest(conn, 'POST', '/dbs', 'dbs', '', { id: db });
  await rest(conn, 'POST', `/dbs/${db}/colls`, 'colls', `dbs/${db}`, { id: 'live_orders', partitionKey: { paths: ['/customer'], kind: 'Hash' } });
  await rest(conn, 'POST', `/dbs/${db}/colls`, 'colls', `dbs/${db}`, { id: 'burn', partitionKey: { paths: ['/id'], kind: 'Hash' } });
  const docs = [
    { id: '1', customer: 'ada', amount: 12.5, ordered: '2026-01-02', address: { city: 'London' } },
    { id: '9007199254740993', customer: 'linus', amount: 7.25, ordered: '2026-02-03', address: { city: 'Helsinki' }, tags: ['vip'], big: 9007199254740992 },
  ];
  for (const doc of docs) {
    const text = JSON.stringify(doc).replace('"big":9007199254740992', '"big":9007199254740993');
    await rest(conn, 'POST', `/dbs/${db}/colls/live_orders/docs`, 'docs', `dbs/${db}/colls/live_orders`, text, {
      'x-ms-documentdb-partitionkey': JSON.stringify([doc.customer]),
    });
  }
  await rest(conn, 'POST', `/dbs/${db}/colls/burn/docs`, 'docs', `dbs/${db}/colls/burn`, { id: 'big', arr: Array.from({ length: 400 }, (_, n) => n) }, {
    'x-ms-documentdb-partitionkey': '["big"]',
  });
});

test.after(async () => {
  const conn = await live();
  if (conn) await rest(conn, 'DELETE', `/dbs/${db}`, 'dbs', `dbs/${db}`).catch(() => {});
});

suite({
  name: 'Azure Cosmos DB',
  prefix: 'COSMOSDB',
  dir: path.join(__dirname, '..'),
  conn: connOf,
  checkSql: `SELECT o.id, o.customer, o.amount, o.ordered, o.address.city AS city FROM ${db}.live_orders o ORDER BY o.customer`,
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['id', 'customer', 'amount', 'ordered', 'city']);
    assert.deepEqual(result.fields.map((f) => f.type), ['string', 'string', 'number', 'string', 'string']);
    assert.deepEqual(rows[0], { id: '1', customer: 'ada', amount: 12.5, ordered: '2026-01-02', city: 'London' });
    // A 64-bit id is a string in Cosmos DB, and comes back exact.
    assert.equal(rows[1].id, '9007199254740993');
  },
  notebookSql: `SELECT o.customer, SUM(o.amount) AS total FROM ${db}.live_orders o GROUP BY o.customer`,
  expectNotebook: (rows) => {
    assert.deepEqual(
      [...rows].sort((a, b) => a.customer.localeCompare(b.customer)),
      [
        { customer: 'ada', total: 12.5 },
        { customer: 'linus', total: 7.25 },
      ],
    );
  },
  table: { schema: db, name: 'live_orders' },
  pickers: [{ channel: 'cosmosdb:list-databases', expect: (items) => assert.ok(hasItem(items, db), JSON.stringify(items)) }],
  dbt: false,
  extra: ({ it, run, def, conn, notebook }) => {
    it('SELECT * shows each document\'s properties as columns, nested ones as JSON, without system properties', async () => {
      const result = await run(`SELECT * FROM ${db}.live_orders o WHERE o.customer = "linus"`);
      assert.equal(result.success, true, result.error);
      assert.equal(result.data.length, 1);
      const row = result.data[0];
      assert.equal(row.address, '{"city":"Helsinki"}');
      assert.equal(row.tags, '["vip"]');
      // Cosmos DB keeps numbers as 64-bit floats; one past 2^53 comes back
      // as text, so whatever digits the server keeps are shown as sent.
      assert.match(String(row.big), /^900719925474099[23]$/);
      assert.equal(typeof row.big, 'string');
      assert.equal(typeof row._ts, 'number');
      assert.ok(!result.fields.some((f) => ['_rid', '_self', '_etag', '_attachments'].includes(f.name)));
    });

    it('names a container alone with the database of the connection, quoted the way the Data tree does', async () => {
      const result = await def.query({ ...conn, database: db }, 'SELECT VALUE o.customer FROM "live_orders" o ORDER BY o.customer', {});
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data, [{ value: 'ada' }, { value: 'linus' }]);
    });

    it('follows continuation pages and stops at the notebook cap', async () => {
      // 1,200 rows: two pages of at most 1,000.
      const capped = await run(notebook(`SELECT a, b FROM ${db}.burn c JOIN a IN c.arr JOIN b IN c.arr WHERE b < 3`, 1500));
      assert.equal(capped.success, true, capped.error);
      assert.equal(capped.data.length, 1200);
      const few = await run(notebook(`SELECT VALUE a FROM ${db}.burn c JOIN a IN c.arr`, 7));
      assert.deepEqual(few.data.map((r) => r.value), [0, 1, 2, 3, 4, 5, 6]);
    });

    it('a syntax error comes back in Cosmos DB\'s words', async () => {
      const result = await run(`SELEC * FROM ${db}.live_orders`);
      assert.equal(result.success, false);
      assert.match(result.error, /syntax/i);
    });

    it('the Data tree shows id and the partition key as key columns, and the sampled properties', async () => {
      const { tables } = await def.extractSchema(conn);
      const table = tables.find((t) => t.schema === db && t.name === 'live_orders');
      assert.deepEqual(table.columns.slice(0, 2).map((c) => [c.name, c.primaryKey]), [
        ['id', true],
        ['customer', true],
      ]);
      const columns = Object.fromEntries(table.columns.map((c) => [c.name, c]));
      assert.equal(columns.address.typeName, 'object');
      assert.equal(columns.tags.nullable, true);
      assert.ok(!columns._rid);
    });

    it('Stop drops a running query at once', async () => {
      let cancel = null;
      const started = Date.now();
      const running = def.query(conn, `SELECT VALUE COUNT(1) FROM ${db}.burn c JOIN a IN c.arr JOIN b IN c.arr JOIN d IN c.arr WHERE a + b + d > 3`, {
        onCancelable: (fn) => (cancel = fn),
      });
      await new Promise((resolve) => setTimeout(resolve, 700));
      assert.equal(typeof cancel, 'function');
      await cancel();
      const answer = await running;
      assert.ok(Date.now() - started < 3000, 'took too long');
      assert.deepEqual(answer, { success: false, error: 'Query cancelled' });
      // The emulator finishes the statement on its own; wait for it so the
      // tests after this one are not slowed by it.
      const after = await run(`SELECT VALUE COUNT(1) FROM ${db}.live_orders o`);
      assert.deepEqual(after.data, [{ value: 2 }]);
    });
  },
});
