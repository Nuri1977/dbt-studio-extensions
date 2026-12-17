// Live tests against a real ArangoDB. Not part of `npm test`: run
// `npm run test:live` at the repository root. Skipped unless ARANGODB_HOST
// is set and the server answers. Signs in with ARANGODB_USER (root by
// default) and ARANGODB_PASSWORD; with ARANGODB_TOKEN set, with that JWT
// instead; with ARANGODB_NO_AUTH=1, with no sign-in. ARANGODB_DATABASE picks
// the database (empty: _system). ARANGODB_TLS=1 connects with https,
// ARANGODB_TRUST_CERT=1 accepts a self-signed certificate.
//
// The check data lives in collections of its own (live_customers,
// live_orders, the edge collection live_placed), a named graph live_graph and
// an arangosearch view live_view, all removed at the end, so a demo database
// is left alone. AQL cannot create collections, so they are made over the
// HTTP API before the harness's own tests run.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem, env, reachable } = require('../../../scripts/live/harness.cjs');
const { internals } = require('../main.js');

const e = env('ARANGODB');
const database = process.env.ARANGODB_DATABASE || '';
const where = database || '_system';
const conn = {
  type: 'arangodb',
  name: 'live',
  host: e.text('HOST'),
  port: e.number('PORT', 8529),
  ssl: e.flag('TLS'),
  trustServerCertificate: e.flag('TRUST_CERT'),
  authType: e.flag('NO_AUTH') ? 'none' : e.has('TOKEN') ? 'jwt' : 'basic',
  username: e.text('USER', 'root'),
  password: e.text('PASSWORD', ''),
  token: e.text('TOKEN', ''),
  database,
};
const api = (method, route, payload) => internals.call(conn, method, `/_db/${encodeURIComponent(where)}${route}`, payload);
const quiet = (promise) => promise.catch(() => {});
const ready = async () => Boolean(conn.host) && reachable(conn.host, conn.port);

// Long enough to be running when Stop is pressed (a plain count would be
// optimized away).
const SLOW = 'FOR i IN 1..2000000000 FILTER i % 7 == 3 COLLECT WITH COUNT INTO n RETURN n';

const dropAll = async () => {
  await quiet(api('DELETE', '/_api/view/live_view'));
  await quiet(api('DELETE', '/_api/gharial/live_graph'));
  for (const name of ['live_placed', 'live_orders', 'live_customers']) {
    // eslint-disable-next-line no-await-in-loop
    await quiet(api('DELETE', `/_api/collection/${name}`));
  }
};

test('ArangoDB live: creates the check collections, graph and view (HTTP API)', async (t) => {
  if (!(await ready())) return t.skip('ARANGODB_HOST is not set or not reachable');
  await dropAll();
  await api('POST', '/_api/collection', { name: 'live_customers' });
  await api('POST', '/_api/collection', { name: 'live_orders' });
  await api('POST', '/_api/collection', { name: 'live_placed', type: 3 });
  await api('POST', '/_api/gharial', {
    name: 'live_graph',
    edgeDefinitions: [{ collection: 'live_placed', from: ['live_customers'], to: ['live_orders'] }],
  });
  await api('POST', '/_api/view', {
    name: 'live_view',
    type: 'arangosearch',
    links: { live_orders: { analyzers: ['identity'], fields: { status: {} } } },
  });
  return undefined;
});

test.after(async () => {
  if (await ready()) await dropAll();
});

suite({
  name: 'ArangoDB',
  prefix: 'ARANGODB',
  type: 'arangodb',
  dir: path.join(__dirname, '..'),
  conn: () => conn,
  setup: [
    `INSERT { _key: "ada", name: "ada", city: "London" } INTO live_customers;
     INSERT { _key: "linus", name: "linus" } INTO live_customers;
     INSERT { _key: "1", id: 1, amount: 12.5, ordered: "2026-01-02", qty: 9007199254740993, tags: ["new", "vip"], status: "open", ship: { city: "London" } } INTO live_orders;
     INSERT { _key: "2", id: 2, amount: 7, ordered: "2026-02-03", status: "shipped" } INTO live_orders;
     INSERT { _from: "live_customers/ada", _to: "live_orders/1", channel: "web" } INTO live_placed;
     INSERT { _from: "live_customers/linus", _to: "live_orders/2", channel: "shop" } INTO live_placed`,
  ],
  ignoreSetupErrors: false,
  checkSql:
    'FOR c IN live_customers FOR o, p IN 1..1 OUTBOUND c live_placed SORT o.id ' +
    'RETURN { id: o.id, customer: c.name, amount: o.amount, ordered: o.ordered, qty: o.qty, tags: o.tags, ship: o.ship, vip: "vip" IN (o.tags || []), channel: p.channel }',
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['id', 'customer', 'amount', 'ordered', 'qty', 'tags', 'ship', 'vip', 'channel']);
    assert.deepEqual(result.fields.map((f) => f.dataTypeName), ['INTEGER', 'STRING', 'DOUBLE', 'STRING', 'INTEGER', 'ARRAY', 'OBJECT', 'BOOLEAN', 'STRING']);
    assert.deepEqual(rows[0], {
      id: 1, customer: 'ada', amount: 12.5, ordered: '2026-01-02', qty: '9007199254740993', tags: '["new","vip"]', ship: '{"city":"London"}', vip: true, channel: 'web',
    });
    assert.deepEqual([rows[1].qty, rows[1].tags, rows[1].vip], [null, null, false]);
  },
  notebookSql: 'FOR o IN live_orders SORT o.id RETURN { id: o.id }',
  expectNotebook: (rows) => assert.deepEqual(rows, [{ id: 1 }, { id: 2 }]),
  badSql: 'FOR o IN live_orders RETURN o.',
  table: { schema: where, name: 'live_orders' },
  pickers: [
    {
      channel: 'arangodb:list-databases',
      expect: (items) => assert.ok(hasItem(items, where), JSON.stringify(items)),
    },
  ],
  dbt: false,
  extra: ({ it, run, def, ext, notebook }) => {
    it('Server info (the form\'s button): version, role, engine and a one-line summary', async () => {
      const answer = await ext.invoke('arangodb:server-info', conn);
      assert.equal(answer.ok, true, answer.error);
      assert.match(answer.info.version, /^\d+\.\d+/);
      assert.equal(answer.info.database, where);
      assert.match(answer.info.summary, /^ArangoDB \d+\.\d+.* · database /);
    });

    it('notebook cap: rows past the cap are not read (the cursor is deleted)', async () => {
      const result = await run(notebook('FOR o IN live_orders SORT o.id RETURN { id: o.id }', 1));
      assert.deepEqual(result.data, [{ id: 1 }]);
      const many = await run(notebook('FOR i IN 1..50000 RETURN i', 3));
      assert.deepEqual(many.data, [{ value: 1 }, { value: 2 }, { value: 3 }]);
      const big = await run('FOR i IN 1..2500 RETURN { i }');
      assert.equal(big.rowCount, 2500, 'batches after the first were not read');
    });

    it('several statements run in order and the last result is shown; writes answer with their stats', async () => {
      const result = await run('INSERT { _key: "grace", name: "grace" } INTO live_customers;\nRETURN LENGTH(live_customers)');
      assert.deepEqual(result.data, [{ value: 3 }]);
      const changed = await run('UPDATE "grace" WITH { city: "NYC" } IN live_customers');
      assert.deepEqual(changed.data, [{ writesExecuted: 1, writesIgnored: 0 }]);
      const removed = await run('REMOVE "grace" IN live_customers');
      assert.equal(removed.data[0].writesExecuted, 1);
    });

    it('graph traversal, shortest path and a search view', async () => {
      const path1 = await run('FOR v IN OUTBOUND SHORTEST_PATH "live_customers/ada" TO "live_orders/1" GRAPH "live_graph" RETURN v._key');
      assert.deepEqual(path1.data.map((row) => row.value), ['ada', '1']);
      let found = [];
      for (let tries = 0; tries < 20 && found.length !== 1; tries += 1) {
        // eslint-disable-next-line no-await-in-loop
        found = (await run('FOR d IN live_view SEARCH d.status == "shipped" OPTIONS { waitForSync: true } RETURN d.id')).data;
      }
      assert.deepEqual(found, [{ value: 2 }]);
    });

    it('the Data tree: sampled attributes with types and counts, _key as key, _from/_to referencing vertex collections, view and graph', async () => {
      const { tables } = await def.extractSchema(conn);
      const find = (name) => tables.find((t) => t.schema === where && t.name === name);
      const orders = find('live_orders');
      const byName = Object.fromEntries(orders.columns.map((c) => [c.name, c]));
      assert.equal(byName._key.primaryKey, true);
      assert.equal(byName.id.typeName, 'INTEGER');
      assert.equal(byName.amount.typeName, 'DOUBLE');
      assert.equal(byName.tags.typeName, 'ARRAY');
      assert.equal(byName.ship.typeName, 'OBJECT');
      assert.equal(byName.qty.nullable, true);
      assert.equal(orders.rowCount, 2);
      const placed = find('live_placed');
      const from = placed.columns.find((c) => c.name === '_from');
      assert.equal(from.typeName, 'STRING (edge from: live_customers)');
      assert.equal(from.foreignKeys[0].primaryTableName, 'live_customers');
      assert.equal(find('live_view').type, 'VIEW');
      assert.match(find('live_view').columns.find((c) => c.name === 'status').typeName, /indexed: identity/);
      const graph = find('live_graph (graph)');
      assert.deepEqual(graph.columns.map((c) => [c.name, c.typeName]), [['live_placed', 'EDGES live_customers -> live_orders']]);
    });

    it('the Data tree menu: rows, counts, groups and a graph\'s edges as AQL', async () => {
      const rows = await run(`SELECT *\nFROM ${where}.live_orders\nLIMIT 100;`);
      assert.equal(rows.success, true, rows.error);
      assert.equal(rows.rowCount, 2);
      assert.ok(rows.fields.some((f) => f.name === '_key'));
      assert.deepEqual((await run(`SELECT COUNT(*) AS total_rows\nFROM ${where}.live_placed;`)).data, [{ total_rows: 2 }]);
      const byChannel = await run(`SELECT\n  channel,\n  COUNT(*) AS total_rows\nFROM ${where}.live_placed\nGROUP BY channel\nORDER BY total_rows DESC;`);
      assert.equal(byChannel.rowCount, 2);
      const edges = await run(`SELECT *\nFROM ${where}.\`live_graph (graph)\`\nLIMIT 100;`);
      assert.equal(edges.rowCount, 2);
      assert.ok(edges.fields.some((f) => f.name === '_from'));
    });

    it('Stop answers "Query cancelled" and kills the query on the server', async () => {
      const running = () =>
        internals.call(conn, 'GET', `/_db/${encodeURIComponent(where)}/_api/query/current`).then((list) => list.filter((item) => item.query.includes('i % 7 == 3')));
      let cancel;
      const started = Date.now();
      const pending = def.query(conn, SLOW, { onCancelable: (fn) => { cancel = fn; } });
      await new Promise((resolve) => setTimeout(resolve, 1000));
      assert.equal((await running()).length, 1, 'the query is not running on the server');
      await cancel();
      assert.deepEqual(await pending, { success: false, error: 'Query cancelled' });
      assert.ok(Date.now() - started < 8000, 'Stop took too long');
      let left = await running();
      for (let tries = 0; tries < 10 && left.length; tries += 1) {
        // eslint-disable-next-line no-await-in-loop
        await new Promise((resolve) => setTimeout(resolve, 300));
        // eslint-disable-next-line no-await-in-loop
        left = await running();
      }
      assert.deepEqual(left, [], 'the query still runs on the server');
    });

    it('a JWT from /_open/auth signs in as the user and password do', async () => {
      if (conn.authType !== 'basic') return;
      const answer = await internals.call({ ...conn, authType: 'none' }, 'POST', '/_open/auth', { username: conn.username, password: conn.password });
      const withToken = { ...conn, authType: 'jwt', token: answer.jwt, username: '', password: '' };
      assert.equal(await def.test(withToken), true);
      assert.deepEqual((await def.query(withToken, 'RETURN LENGTH(live_orders)')).data, [{ value: 2 }]);
    });

    it('SQL, a missing collection and a wrong password read plainly', async () => {
      const sql = await run('SELECT * FROM live_orders');
      assert.equal(sql.success, false);
      assert.match(sql.error, /^ArangoDB runs AQL, not SQL/);
      assert.doesNotMatch(sql.error, /rosetta-studio/);
      const missing = await run('FOR d IN live_nope RETURN d');
      assert.match(missing.error, /live_nope.*does not exist in database/);
      if (conn.authType !== 'basic') return;
      await assert.rejects(def.test({ ...conn, password: `${conn.password}-wrong` }), /refused the sign-in/);
    });
  },
});
