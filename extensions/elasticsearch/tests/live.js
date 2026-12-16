// Live tests against a real Elasticsearch (the elasticsearch Docker image,
// or a cluster you point them at). Not part of `npm test`: run
// `npm run test:live` at the repository root. Skipped unless
// ELASTICSEARCH_HOST is set and the server answers.
//
// Elasticsearch SQL only reads, so the check data is made with requests in
// the Dev Tools form, which the extension's query also runs.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const index = 'studio_live_orders';
const alias = 'studio_live_current';
// An index whose runtime field burns CPU on every document, so a query on
// it runs long enough to be stopped.
const slow = 'studio_live_burn';
const slowDocs = Array.from({ length: 20000 }, (_, n) => `{"index":{}}\n{"n":${n}}`).join('\n');

suite({
  name: 'Elasticsearch',
  prefix: 'ELASTICSEARCH',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'elasticsearch',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 9200),
    ssl: e.flag('SSL'),
    trustServerCertificate: e.flag('TRUST_CERT'),
    authType: e.has('API_KEY') ? 'apikey' : e.has('PASSWORD') ? 'basic' : 'none',
    username: e.text('USER', 'elastic'),
    password: e.text('PASSWORD', ''),
    apiKey: e.text('API_KEY', ''),
  }),
  setup: [
    `DELETE /${index}?ignore_unavailable=true`,
    `DELETE /${slow}?ignore_unavailable=true`,
    `PUT /${index}
{
  "mappings": {
    "properties": {
      "id": { "type": "long" },
      "customer": { "type": "text", "fields": { "keyword": { "type": "keyword" } } },
      "amount": { "type": "double" },
      "ordered": { "type": "date" },
      "address": { "properties": { "city": { "type": "keyword" } } }
    }
  }
}`,
    `POST /${index}/_bulk?refresh=true
{"index":{"_id":"1"}}
{"id":1,"customer":"ada","amount":12.5,"ordered":"2026-01-02","address":{"city":"London"}}
{"index":{"_id":"2"}}
{"id":9007199254740993,"customer":"linus","amount":7.25,"ordered":"2026-02-03","address":{"city":"Helsinki"}}`,
    `POST /_aliases
{"actions":[{"add":{"index":"${index}","alias":"${alias}"}}]}`,
    `PUT /${slow}
{"mappings":{"properties":{"n":{"type":"long"}},"runtime":{"burn":{"type":"long","script":{"source":"long x = 0; for (int i = 0; i < 900000; i++) { x += i % 7; } emit(x + doc['n'].value);"}}}}}`,
    `POST /${slow}/_bulk?refresh=true\n${slowDocs}`,
  ],
  checkSql: `SELECT id, customer, amount, ordered, address.city FROM ${index} ORDER BY customer.keyword`,
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['id', 'customer', 'amount', 'ordered', 'address.city']);
    assert.deepEqual(result.fields.map((f) => f.type), ['long', 'text', 'double', 'datetime', 'keyword']);
    assert.deepEqual(rows[0], { id: 1, customer: 'ada', amount: 12.5, ordered: '2026-01-02T00:00:00.000Z', 'address.city': 'London' });
    assert.equal(rows[1].id, '9007199254740993');
  },
  // ORDER BY an aggregate needs a LIMIT in Elasticsearch SQL: the unwrapped
  // row cap gives it one.
  notebookSql: `SELECT customer.keyword AS customer, SUM(amount) AS total FROM ${index} GROUP BY customer.keyword ORDER BY total DESC`,
  expectNotebook: (rows) => {
    assert.deepEqual(rows, [
      { customer: 'ada', total: 12.5 },
      { customer: 'linus', total: 7.25 },
    ]);
  },
  table: { name: index },
  pickers: [
    {
      channel: 'elasticsearch:list-indices',
      expect: (items) => {
        assert.ok(hasItem(items, index), JSON.stringify(items));
        assert.ok(hasItem(items, alias), JSON.stringify(items));
        assert.ok(!items.some((item) => String(item).startsWith('.')), JSON.stringify(items));
      },
    },
  ],
  dbt: false,
  extra: ({ it, run, def, conn, notebook }) => {
    it('runs a Dev Tools search and shows its hits as rows', async () => {
      const result = await run(`GET /${index}/_search\n{"query": {"match": {"customer": "linus"}}}`);
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.fields.slice(0, 3).map((f) => f.name), ['_id', '_index', '_score']);
      assert.equal(result.data.length, 1);
      assert.equal(result.data[0]._id, '2');
      assert.equal(result.data[0].id, '9007199254740993');
      assert.equal(result.data[0].address, '{"city":"Helsinki"}');
    });

    it('runs a Dev Tools aggregation and a notebook cell in the Dev Tools form', async () => {
      const result = await run(
        `GET /${alias}/_search\n{"size": 0, "aggs": {"by_customer": {"terms": {"field": "customer.keyword"}, "aggs": {"total": {"sum": {"field": "amount"}}}}}}`,
      );
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data, [
        { by_customer: 'ada', doc_count: 1, total: 12.5 },
        { by_customer: 'linus', doc_count: 1, total: 7.25 },
      ]);
      const capped = await run(notebook(`GET /${index}/_search\n{"sort": ["id"]}`, 1));
      assert.equal(capped.success, true, capped.error);
      assert.equal(capped.data.length, 1);
    });

    it('refuses a DELETE on an index pattern and leaves the data', async () => {
      const refused = await run('DELETE /studio_live_*');
      assert.equal(refused.success, false);
      assert.match(refused.error, /one index named in full/);
      const count = await run(`GET /${index}/_count`);
      assert.equal(count.data[0].count, 2);
    });

    it('shows the alias as a view with the index columns', async () => {
      const { tables } = await def.extractSchema(conn);
      const view = tables.find((t) => t.name === alias);
      assert.ok(view, 'alias not in the Data tree');
      assert.equal(view.type, 'VIEW');
      assert.ok(view.columns.some((c) => c.name === 'customer.keyword' && c.typeName === 'keyword'));
      assert.ok(view.columns.some((c) => c.name === 'address.city'));
      assert.ok(!tables.some((t) => t.name.startsWith('.')), 'a dot index is shown');
    });

    // Our tasks still running on the cluster after a Stop.
    const leftOver = async () => {
      const answer = await run('GET /_tasks?actions=indices:data/read/*&detailed=true&group_by=none');
      assert.equal(answer.success, true, answer.error);
      const tasks = JSON.parse(answer.data[0].tasks);
      return tasks.filter((task) => task.headers && /^rosetta-studio-/.test(task.headers['X-Opaque-Id'] || ''));
    };

    const stops = [
      // A random bound keeps the request cache from answering at once.
      ['a SQL query', () => `SELECT count(*) FROM ${slow} WHERE burn > ${Math.floor(Math.random() * 1e6)}`],
      ['a Dev Tools search', () => `GET /${slow}/_search\n{"size": 0, "query": {"range": {"burn": {"gt": ${Math.floor(Math.random() * 1e6)}}}}}`],
    ];
    for (const [kind, sql] of stops) {
      it(`Stop ends ${kind} while it runs`, async () => {
        let cancel = null;
        const started = Date.now();
        const running = def.query(conn, sql(), { onCancelable: (fn) => (cancel = fn) });
        await new Promise((resolve) => setTimeout(resolve, 1500));
        assert.equal(typeof cancel, 'function');
        await cancel();
        const answer = await running;
        assert.ok(Date.now() - started < 15000, 'took too long');
        assert.equal(answer.success, false);
        assert.equal(answer.error, 'Query cancelled');
        // The task is gone from the cluster within a few seconds.
        let tasks = await leftOver();
        for (let i = 0; i < 10 && tasks.length; i += 1) {
          await new Promise((resolve) => setTimeout(resolve, 500));
          tasks = await leftOver();
        }
        assert.deepEqual(tasks.map((t) => t.action), []);
      });
    }
  },
  teardown: [`DELETE /${index}?ignore_unavailable=true`, `DELETE /${slow}?ignore_unavailable=true`],
});
