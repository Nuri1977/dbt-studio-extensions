// Live tests against a real Apache Solr in SolrCloud mode with the sql
// module (the solr Docker image, `solr-foreground -c` with
// SOLR_MODULES=sql, or a server you point them at). Not part of `npm test`:
// run `npm run test:live` at the repository root. Skipped unless SOLR_HOST
// is set and the server answers.
//
// Solr SQL only reads, so the check data is made with requests, which the
// extension's query also runs: a collection is created, given fields and
// filled through /update, and deleted at the end.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const collection = 'studio_live_orders';
// A collection big enough that an edit-distance filter runs for seconds,
// so a query on it can be stopped.
const slow = 'studio_live_burn';
const slowDocs = JSON.stringify(Array.from({ length: 100000 }, (_, n) => ({ id: String(n), s: `k${n % 1000}` })));
const create = (name) => `GET /admin/collections?action=CREATE&name=${name}&numShards=1&replicationFactor=1`;
const drop = (name) => `GET /admin/collections?action=DELETE&name=${name}`;

suite({
  name: 'Apache Solr',
  prefix: 'SOLR',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'solr',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 8983),
    basePath: e.text('BASE_PATH', '/solr'),
    ssl: e.flag('SSL'),
    trustServerCertificate: e.flag('TRUST_CERT'),
    authType: e.has('PASSWORD') ? 'basic' : 'none',
    username: e.text('USER', 'solr'),
    password: e.text('PASSWORD', ''),
  }),
  // The first two drop what an interrupted run left, and fail when there
  // is nothing to drop; the checks below find any other failure.
  ignoreSetupErrors: true,
  setup: [
    drop(collection),
    drop(slow),
    create(collection),
    `POST /${collection}/schema
{"add-field": [
  {"name": "order_id", "type": "plong"},
  {"name": "customer", "type": "string"},
  {"name": "amount", "type": "pdouble"},
  {"name": "ordered", "type": "pdate"},
  {"name": "tags", "type": "string", "multiValued": true}
]}`,
    `POST /${collection}/update?commit=true
[
  {"id": "1", "order_id": 1, "customer": "ada", "amount": 12.5, "ordered": "2026-01-02T00:00:00Z", "tags": ["new", "web"]},
  {"id": "2", "order_id": 9007199254740993, "customer": "linus", "amount": 7.25, "ordered": "2026-02-03T00:00:00Z", "tags": ["shop"]}
]`,
    create(slow),
    `POST /${slow}/schema
{"add-field": {"name": "s", "type": "string"}}`,
    `POST /${slow}/update?commit=true\n${slowDocs}`,
  ],
  checkSql: `SELECT order_id, customer, amount, ordered FROM ${collection} ORDER BY customer`,
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['order_id', 'customer', 'amount', 'ordered']);
    assert.deepEqual(result.fields.map((f) => f.type), ['plong', 'string', 'pdouble', 'pdate']);
    assert.deepEqual(rows[0], { order_id: 1, customer: 'ada', amount: 12.5, ordered: '2026-01-02T00:00:00Z' });
    // Past 2^53: kept as text, every digit.
    assert.equal(rows[1].order_id, '9007199254740993');
  },
  // The inner ORDER BY must hold once the wrapper is taken off.
  notebookSql: `SELECT customer, SUM(amount) AS total FROM ${collection} GROUP BY customer ORDER BY total DESC`,
  expectNotebook: (rows) => {
    assert.deepEqual(rows, [
      { customer: 'ada', total: 12.5 },
      { customer: 'linus', total: 7.25 },
    ]);
  },
  badSql: `SELECT no_such_field FROM ${collection}`,
  table: { name: collection, schema: 'collections' },
  pickers: [
    {
      channel: 'solr:list-collections',
      expect: (items) => {
        assert.ok(hasItem(items, collection), JSON.stringify(items));
      },
    },
  ],
  dbt: false,
  extra: ({ it, run, def, conn, notebook }) => {
    it('a bad statement has a short error, and a notebook cell is capped', async () => {
      const bad = await run(`SELECT no_such_field FROM ${collection}`);
      assert.match(bad.error, /Column 'no_such_field' not found/);
      assert.ok(!/Was expecting/.test(bad.error));
      const parse = await run(`SELEC 1 FROM ${collection}`);
      assert.equal(parse.success, false);
      assert.ok(parse.error.length < 300, parse.error);
      const capped = await run(notebook(`SELECT order_id FROM ${collection} ORDER BY order_id`, 1));
      assert.equal(capped.success, true, capped.error);
      assert.deepEqual(capped.data, [{ order_id: 1 }]);
    });

    it('Solr SQL takes WHERE, COUNT(DISTINCT), backtick names and the _query_ pass-through', async () => {
      const result = await run(
        `SELECT COUNT(*) AS n, COUNT(DISTINCT customer) AS customers FROM \`${collection}\` WHERE amount > 5 AND _query_ = 'tags:(web OR shop)'`,
      );
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data, [{ n: 2, customers: 2 }]);
    });

    it('runs a /select request, keeps the fl order and shows multi-valued fields as JSON', async () => {
      const result = await run(`GET /${collection}/select?q=customer:linus OR customer:ada&fl=customer,id,tags&sort=id asc`);
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.fields.map((f) => f.name), ['customer', 'id', 'tags']);
      assert.deepEqual(result.data[0], { customer: 'ada', id: '1', tags: '["new","web"]' });
    });

    it('runs a JSON Facet API request and shows its buckets as rows', async () => {
      const result = await run(`POST /${collection}/query
{"query": "*:*", "limit": 0, "facet": {"customers": {"type": "terms", "field": "customer", "sort": "index", "facet": {"total": "sum(amount)"}}}}`);
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data, [
        { customers: 'ada', count: 1, total: 12.5 },
        { customers: 'linus', count: 1, total: 7.25 },
      ]);
    });

    it('refuses a write that is not run from Studio and leaves the data', async () => {
      const reload = await run(`GET /admin/collections?action=RELOAD&name=${collection}`);
      assert.equal(reload.success, false);
      assert.match(reload.error, /is not run from Studio/);
      const stream = await run(`POST /${collection}/stream\n{}`);
      assert.match(stream.error, /is not run from Studio/);
      const count = await run(`SELECT COUNT(*) AS n FROM ${collection}`);
      assert.deepEqual(count.data, [{ n: 2 }]);
    });

    it('shows the fields of the collection, the unique key first as the primary key', async () => {
      const { tables } = await def.extractSchema(conn);
      const table = tables.find((t) => t.name === collection);
      assert.equal(table.type, 'TABLE');
      const columns = Object.fromEntries(table.columns.map((c) => [c.name, c]));
      assert.equal(columns.id.primaryKey, true);
      assert.equal(columns.order_id.typeName, 'plong');
      assert.equal(columns.tags.typeName, 'string[]');
      assert.ok(!table.columns.some((c) => /^_.*_$/.test(c.name)), 'an internal field is shown');
    });

    // Solr has no way to stop a SQL statement or a running /select from
    // outside, so Stop drops the request: the grid must be free at once.
    const stops = [
      [
        'a SQL query',
        () =>
          `SELECT COUNT(*) AS c FROM ${slow} WHERE _query_ = '{!frange l=0 incl=false v=''strdist(s,"${'k'.repeat(3000 + Math.floor(Math.random() * 500))}",edit)''}'`,
      ],
      ['a /select request', () => `GET /${slow}/select?q=*:*&rows=1&sort=strdist(s,"${'q'.repeat(6000 + Math.floor(Math.random() * 500))}",edit) desc`],
    ];
    for (const [kind, sql] of stops) {
      it(`Stop ends ${kind} while it runs`, async () => {
        let cancel = null;
        const running = def.query(conn, sql(), { onCancelable: (fn) => (cancel = fn) });
        await new Promise((resolve) => setTimeout(resolve, 1500));
        assert.equal(typeof cancel, 'function');
        const early = await Promise.race([running, new Promise((resolve) => setTimeout(() => resolve('running'), 10))]);
        assert.equal(early, 'running', JSON.stringify(early));
        const stopped = Date.now();
        await cancel();
        const answer = await running;
        assert.ok(Date.now() - stopped < 1000, 'Stop took too long');
        assert.deepEqual(answer, { success: false, error: 'Query cancelled' });
      });
    }
  },
  teardown: [drop(collection), drop(slow)],
});
