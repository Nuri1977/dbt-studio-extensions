// Live tests against a real OpenSearch (the opensearchproject/opensearch
// Docker image, or a cluster you point them at). Not part of `npm test`:
// run `npm run test:live` at the repository root. Skipped unless
// OPENSEARCH_HOST is set and the server answers.
//
// OpenSearch SQL and PPL only read, so the check data is made with requests
// in the Dev Tools form, which the extension's query also runs.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const index = 'studio_live_orders';
const alias = 'studio_live_current';
// An index big enough that a string-heavy filter runs for many seconds, so
// a query on it can be stopped. The SQL and PPL plugins evaluate the nested
// REPLACE in their own script engine on every document.
const slow = 'studio_live_burn';
const slowDocs = Array.from({ length: 40000 }, (_, n) => `{"index":{}}\n{"n":${n},"s":"k${n % 1000}"}`).join('\n');
let heavy = 's';
for (let i = 0; i < 5; i += 1) heavy = `REPLACE(${heavy}, 'k', 'kkkkkkkkkk')`;

suite({
  name: 'OpenSearch',
  prefix: 'OPENSEARCH',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'opensearch',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 9200),
    ssl: e.flag('SSL'),
    trustServerCertificate: e.flag('TRUST_CERT'),
    authType: e.has('PASSWORD') ? 'basic' : 'none',
    username: e.text('USER', 'admin'),
    password: e.text('PASSWORD', ''),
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
{"settings":{"number_of_replicas":0},"mappings":{"properties":{"n":{"type":"long"},"s":{"type":"keyword"}}}}`,
    `POST /${slow}/_bulk?refresh=true\n${slowDocs}`,
  ],
  checkSql: `SELECT id, customer, amount, ordered, address.city FROM ${index} ORDER BY customer`,
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['id', 'customer', 'amount', 'ordered', 'address.city']);
    assert.deepEqual(result.fields.map((f) => f.type), ['long', 'text', 'double', 'timestamp', 'keyword']);
    assert.deepEqual(rows[0], { id: 1, customer: 'ada', amount: 12.5, ordered: '2026-01-02 00:00:00', 'address.city': 'London' });
    assert.equal(rows[1].id, '9007199254740993');
  },
  // GROUP BY on a text field uses its keyword sub-field by itself.
  notebookSql: `SELECT customer, SUM(amount) AS total FROM ${index} GROUP BY customer ORDER BY total DESC`,
  expectNotebook: (rows) => {
    assert.deepEqual(rows, [
      { customer: 'ada', total: 12.5 },
      { customer: 'linus', total: 7.25 },
    ]);
  },
  table: { name: index },
  pickers: [
    {
      channel: 'opensearch:list-indices',
      expect: (items) => {
        assert.ok(hasItem(items, index), JSON.stringify(items));
        assert.ok(hasItem(items, alias), JSON.stringify(items));
        assert.ok(!items.some((item) => String(item).startsWith('.')), JSON.stringify(items));
      },
    },
  ],
  dbt: false,
  extra: ({ it, run, def, conn, notebook }) => {
    it('runs PPL and a PPL notebook cell (| head n)', async () => {
      const result = await run(`-- PPL\nsource=${index} | where amount > 10 | fields id, customer, amount`);
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data, [{ id: 1, customer: 'ada', amount: 12.5 }]);
      const stats = await run(`source=${alias} | stats count() as n, sum(amount) as total`);
      assert.equal(stats.success, true, stats.error);
      assert.deepEqual(stats.data, [{ n: 2, total: 19.75 }]);
      const capped = await run(notebook(`source=${index} | sort id | fields id`, 1));
      assert.equal(capped.success, true, capped.error);
      assert.deepEqual(capped.data, [{ id: 1 }]);
    });

    it('EXPLAIN shows the plan of SQL and PPL', async () => {
      const sql = await run(`EXPLAIN SELECT customer FROM ${index} WHERE amount > 10`);
      assert.equal(sql.success, true, sql.error);
      assert.match(sql.data[0].plan, /OpenSearchIndexScan/);
      const ppl = await run(`EXPLAIN source=${index} | head 1`);
      assert.equal(ppl.success, true, ppl.error);
      assert.match(ppl.data[0].plan, /root/);
    });

    it('full-text MATCH works in SQL, and a bad PPL query has a clear error', async () => {
      const result = await run(`SELECT id FROM ${index} WHERE MATCH(customer, 'linus')`);
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data, [{ id: '9007199254740993' }]);
      const bad = await run(`source=${index} | wher amount > 1`);
      assert.equal(bad.success, false);
      assert.match(bad.error, /offending symbol/);
      const missing = await run('SELECT * FROM studio_live_no_such_index');
      assert.equal(missing.error, 'no such index [studio_live_no_such_index]');
    });

    it('runs a Dev Tools search and shows its hits as rows', async () => {
      const result = await run(`GET /${index}/_search\n{"query": {"match": {"customer": "linus"}}}`);
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.fields.slice(0, 3).map((f) => f.name), ['_id', '_index', '_score']);
      assert.equal(result.data.length, 1);
      assert.equal(result.data[0]._id, '2');
      assert.equal(result.data[0].id, '9007199254740993');
      assert.equal(result.data[0].address, '{"city":"Helsinki"}');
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
      assert.ok(view.columns.some((c) => c.name === 'customer' && c.typeName === 'text'));
      assert.ok(!view.columns.some((c) => c.name === 'customer.keyword'));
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
      // A random bound keeps any cache from answering at once.
      ['a SQL query', () => `SELECT COUNT(*) AS c FROM ${slow} WHERE n < ${30000 + Math.floor(Math.random() * 1000)} AND LENGTH(${heavy}) > 5`],
      ['a PPL query', () => `source=${slow} | where n < ${30000 + Math.floor(Math.random() * 1000)} and length(${heavy.toLowerCase()}) > 5 | stats count() as c`],
      [
        'a Dev Tools search',
        () => `GET /${slow}/_search\n{"size": 0, "query": {"script": {"script": {"source": "long x = 0; for (int i = 0; i < 400000; i++) { x += i % 7; } return x > ${Math.floor(Math.random() * 1000)};"}}}}`,
      ],
    ];
    for (const [kind, sql] of stops) {
      it(`Stop ends ${kind} while it runs`, async () => {
        let cancel = null;
        const started = Date.now();
        const running = def.query(conn, sql(), { onCancelable: (fn) => (cancel = fn) });
        await new Promise((resolve) => setTimeout(resolve, 1500));
        assert.equal(typeof cancel, 'function');
        // Still running: the query did not answer within 1.5 s.
        const early = await Promise.race([running, new Promise((resolve) => setTimeout(() => resolve('running'), 10))]);
        assert.equal(early, 'running', JSON.stringify(early));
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
