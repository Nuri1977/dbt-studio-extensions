// Live tests against the Datastore emulator (the google/cloud-sdk:emulators
// Docker image running `gcloud beta emulators datastore start`). Not part of
// `npm test`: run `npm run test:live` at the repository root. Skipped unless
// DATASTORE_HOST is set and the emulator answers on DATASTORE_PORT (default
// 8081). DATASTORE_PROJECT is the project the emulator was started with
// (default studio-demo). Datastore itself (with Application Default
// Credentials or a key file) was not tested.
//
// GQL only reads, so the check data is written and deleted with the
// Datastore API's own commit call, through the extension's client: the kind
// `live_orders` (two entities) and the kind `live_bulk` (4,000 entities, for
// Stop) in the namespace `studio_live`. They are deleted at the end.
//
// The emulator answers queries with eventual consistency (by default 90% of
// new writes show at once), so the setup reads the kinds until every entity
// shows.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem, env, reachable } = require('../../../scripts/live/harness.cjs');

const m = require('../main.js').internals;

const e = env('DATASTORE');
const host = e.text('HOST');
const port = e.number('PORT', 8081);
const projectId = e.text('PROJECT', 'studio-demo');
const namespace = 'studio_live';
const BULK = 4000;

const connOf = (v) => ({
  type: 'datastore',
  name: 'live',
  projectId: v.text('PROJECT', 'studio-demo'),
  databaseId: '',
  namespace: '',
  authType: 'emulator',
  keyFile: '',
  emulatorHost: `${v.text('HOST')}:${v.number('PORT', 8081)}`,
  // For the harness's reachability check only.
  port: v.number('PORT', 8081),
});
const conn = connOf(e);

let ready = null;
const up = async () => {
  if (ready === null) ready = Boolean(host) && (await reachable(host, port));
  return ready;
};

const keyOf = (kind, name) => ({ partitionId: { projectId, namespaceId: namespace }, path: [{ kind, name }] });
const s = (v) => ({ stringValue: v });
const i = (v) => ({ integerValue: String(v) });
const d = (v) => ({ doubleValue: v });
const b = (v) => ({ booleanValue: v });
const ts = (iso) => ({ timestampValue: { seconds: String(Math.floor(Date.parse(iso) / 1000)), nanos: 0 } });

const orders = [
  {
    key: keyOf('live_orders', 'o1'),
    properties: {
      customer: s('ada'), amount: d(12.5), qty: i(1), paid: b(true), ordered: ts('2026-01-02T00:00:00Z'),
      address: { entityValue: { properties: { city: s('London') } } }, tags: { arrayValue: { values: [s('new'), s('web')] } },
    },
  },
  {
    key: keyOf('live_orders', 'o2'),
    properties: { customer: s('linus'), amount: d(7.25), qty: i('9007199254740993'), paid: b(false), ordered: ts('2026-02-03T00:00:00Z') },
  },
];
const bulkKeys = Array.from({ length: BULK }, (_, n) => keyOf('live_bulk', `b${String(n).padStart(5, '0')}`));

// Commits mutations in pieces of 500 (the API's limit per commit).
const commit = async (mutations) => {
  const config = m.toConfig(conn);
  const client = await m.connectNew(config);
  try {
    for (let at = 0; at < mutations.length; at += 500) {
      await m.call(client, config, 'commit', { projectId, mode: 'NON_TRANSACTIONAL', mutations: mutations.slice(at, at + 500) });
    }
  } finally {
    await client.close();
  }
};

const count = async (kind) => {
  const answer = await m.query({ ...conn, namespace }, `SELECT COUNT(*) AS n FROM ${kind}`, {});
  return answer.success ? answer.data[0].n : -1;
};
const waitFor = async (kind, n) => {
  for (let tries = 0; tries < 60; tries += 1) {
    if ((await count(kind)) === n) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`${kind} did not show ${n} entities`);
};

const deleteAll = () => commit([...orders.map((o) => ({ delete: o.key })), ...bulkKeys.map((key) => ({ delete: key }))]);

test.before(async () => {
  if (!(await up())) return;
  await deleteAll();
  const pad = 'x'.repeat(1000);
  await commit([
    ...orders.map((entity) => ({ upsert: entity })),
    ...bulkKeys.map((key, n) => ({ upsert: { key, properties: { n: i(n), pad: { stringValue: pad, excludeFromIndexes: true } } } })),
  ]);
  await waitFor('live_orders', orders.length);
  await waitFor('live_bulk', BULK);
});

test.after(async () => {
  if (await up()) await deleteAll().catch(() => {});
  await m.closeAllClients();
});

suite({
  name: 'Google Cloud Datastore',
  prefix: 'DATASTORE',
  dir: path.join(__dirname, '..'),
  conn: connOf,
  checkSql: `SELECT * FROM ${namespace}.live_orders ORDER BY customer`,
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    const types = Object.fromEntries(result.fields.map((f) => [f.name, f.type]));
    assert.deepEqual(types, {
      __key__: 'key', address: 'entity', amount: 'double', customer: 'string', ordered: 'timestamp', paid: 'boolean', qty: 'integer', tags: 'array',
    });
    assert.deepEqual(rows[0], {
      __key__: "KEY(live_orders, 'o1')", address: '{"city":"London"}', amount: 12.5, customer: 'ada', ordered: '2026-01-02T00:00:00Z',
      paid: true, qty: 1, tags: '["new","web"]',
    });
    // Past 2^53 an integer stays exact, as text.
    assert.equal(rows[1].qty, '9007199254740993');
    assert.equal(rows[1].address, null);
  },
  notebookSql: `SELECT customer, amount FROM ${namespace}.live_orders WHERE paid = true`,
  expectNotebook: (rows) => assert.deepEqual(rows, [{ customer: 'ada', amount: 12.5 }]),
  badSql: `SELEC * FROM ${namespace}.live_orders`,
  table: { schema: namespace, name: 'live_orders' },
  pickers: [
    {
      channel: 'datastore:list-namespaces',
      expect: (items) => {
        assert.ok(hasItem(items, namespace), JSON.stringify(items));
        assert.ok(!items.includes(''), 'the default namespace is listed as a name');
      },
    },
  ],
  dbt: false,
  extra: ({ it, run, def, notebook }) => {
    it('a plain FROM reads the namespace of the connection', async () => {
      const result = await def.query({ ...conn, namespace }, "SELECT customer FROM live_orders WHERE __key__ = KEY(live_orders, 'o2')", {});
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data, [{ customer: 'linus' }]);
      const outside = await run('SELECT * FROM live_orders');
      assert.equal(outside.success, true, outside.error);
      assert.equal(outside.data.length, 0, 'the default namespace has no live_orders');
    });

    it('reads every batch of a large kind, and LIMIT and OFFSET across batches', async () => {
      const all = await run(`SELECT __key__ FROM ${namespace}.live_bulk`);
      assert.equal(all.success, true, all.error);
      assert.equal(all.data.length, BULK);
      const page = await run(`SELECT n FROM ${namespace}.live_bulk ORDER BY n LIMIT 1500 OFFSET 700`);
      assert.equal(page.success, true, page.error);
      assert.equal(page.data.length, 1500);
      assert.equal(page.data[0].n, 700);
      assert.equal(page.data[1499].n, 2199);
    });

    it('a notebook cell stops at its row cap', async () => {
      const capped = await run(notebook(`SELECT __key__ FROM ${namespace}.live_bulk`, 25));
      assert.equal(capped.success, true, capped.error);
      assert.equal(capped.data.length, 25);
    });

    it('COUNT(*) is counted from keys where the emulator runs no aggregation queries; SUM says why it cannot run', async () => {
      const counted = await run(`SELECT COUNT(*) AS n FROM ${namespace}.live_orders WHERE paid = false`);
      assert.equal(counted.success, true, counted.error);
      assert.deepEqual(counted.data, [{ n: 1 }]);
      const sum = await run(`AGGREGATE SUM(amount) AS s OVER (SELECT * FROM ${namespace}.live_orders)`);
      assert.equal(sum.success, false);
      assert.match(sum.error, /aggregation/);
    });

    it('the Data tree shows __key__ and the properties with their types', async () => {
      const { tables } = await def.extractSchema(conn);
      const table = tables.find((t) => t.schema === namespace && t.name === 'live_orders');
      const columns = Object.fromEntries(table.columns.map((c) => [c.name, c]));
      assert.equal(columns.__key__.primaryKey, true);
      assert.equal(columns.amount.typeName, 'double');
      assert.equal(columns.ordered.typeName, 'timestamp');
      assert.equal(columns.address.typeName, 'entity');
      assert.ok(!tables.some((t) => t.name.startsWith('__')), 'metadata kinds are shown');
      const only = await def.extractSchema({ ...conn, namespace });
      assert.deepEqual([...new Set(only.tables.map((t) => t.schema))], [namespace]);
    });

    it('Test Connection says when nothing answers at the emulator host', async () => {
      await assert.rejects(def.test({ ...conn, emulatorHost: `${host}:1` }), /Nothing answers at the Datastore emulator/);
    });

    it('Stop cancels a running query and answers Query cancelled', async () => {
      let cancel = null;
      const started = Date.now();
      const running = def.query(conn, `SELECT * FROM ${namespace}.live_bulk`, { onCancelable: (fn) => (cancel = fn) });
      await new Promise((resolve) => setTimeout(resolve, 100));
      assert.equal(typeof cancel, 'function');
      await cancel();
      assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
      assert.ok(Date.now() - started < 5000, 'took too long');
      // The connection still works after a Stop.
      const after = await run(`SELECT customer FROM ${namespace}.live_orders ORDER BY customer LIMIT 1`);
      assert.equal(after.success, true, after.error);
      assert.deepEqual(after.data, [{ customer: 'ada' }]);
    });
  },
});
