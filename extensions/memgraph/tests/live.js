// Live tests against a real Memgraph. Not part of `npm test`: run
// `npm run test:live` at the repository root. Skipped unless MEMGRAPH_HOST
// is set and the server answers. With MEMGRAPH_PASSWORD set, it signs in as
// MEMGRAPH_USER; without it, with no sign-in (Memgraph's default).
// MEMGRAPH_DATABASE picks the database (empty: memgraph). MEMGRAPH_TLS=1
// connects with bolt+s://, MEMGRAPH_TRUST_CERT=1 with bolt+ssc://.
// MEMGRAPH_URI, when set, is used as the connection URI instead of host and
// port (HOST is still needed for the reachability check).
//
// The check data uses its own labels (LiveOrder, LiveCustomer) and an index,
// constraint and trigger of its own, all removed at the end, so a demo graph
// in the same database is left alone.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const database = process.env.MEMGRAPH_DATABASE || '';
// Long enough to be running when Stop is pressed. Memgraph builds the whole
// list of a range() first, so two smaller ones.
const SLOW = 'UNWIND range(1, 100000) AS a UNWIND range(1, 100000) AS b RETURN count(*)';

suite({
  name: 'Memgraph',
  prefix: 'MEMGRAPH',
  type: 'memgraph',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'memgraph',
    name: 'live',
    connectionString: e.text('URI', ''),
    host: e.text('HOST'),
    port: e.number('PORT', 7687),
    authType: e.has('PASSWORD') ? 'password' : 'none',
    username: e.text('USER', ''),
    password: e.text('PASSWORD'),
    database,
    ssl: e.flag('TLS'),
    trustServerCertificate: e.flag('TRUST_CERT'),
  }),
  setup: [
    'MATCH (n) WHERE n:LiveOrder OR n:LiveCustomer DETACH DELETE n',
    `CREATE (ada:LiveCustomer {name: 'ada', city: 'London'}),
            (linus:LiveCustomer {name: 'linus'}),
            (o1:LiveOrder {id: 1, amount: 12.5, ordered: date('2026-01-02'), qty: 9007199254740993, tags: ['new', 'vip'],
                           at: datetime('2026-01-02T10:00:00Z'), spot: point({latitude: 51.5, longitude: -0.12}), took: duration('PT1H30M')}),
            (o2:LiveOrder {id: 2, amount: 7.25, ordered: date('2026-02-03')}),
            (ada)-[:LIVE_PLACED {channel: 'web'}]->(o1),
            (linus)-[:LIVE_PLACED {channel: 'shop'}]->(o2)`,
    'CREATE INDEX ON :LiveOrder(id)',
    'CREATE EDGE INDEX ON :LIVE_PLACED',
    'CREATE CONSTRAINT ON (o:LiveOrder) ASSERT o.id IS UNIQUE',
    'CREATE TRIGGER live_order_trigger ON () CREATE AFTER COMMIT EXECUTE UNWIND createdVertices AS v SET v.seen = true',
  ],
  ignoreSetupErrors: false,
  checkSql:
    'MATCH (c:LiveCustomer)-[p:LIVE_PLACED]->(o:LiveOrder) RETURN o.id AS id, c.name AS customer, o.amount AS amount, o.ordered AS ordered, ' +
    'o.qty AS qty, o.tags AS tags, o.at AS at, o.took AS took, o.spot AS spot, o AS node, p AS placed ORDER BY id',
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['id', 'customer', 'amount', 'ordered', 'qty', 'tags', 'at', 'took', 'spot', 'node', 'placed']);
    assert.deepEqual(result.fields.map((f) => f.dataTypeName), [
      'INTEGER', 'STRING', 'FLOAT', 'DATE', 'INTEGER', 'LIST', 'ZONED DATETIME', 'DURATION', 'POINT', 'NODE', 'RELATIONSHIP',
    ]);
    const [first, second] = rows;
    assert.deepEqual(
      { id: first.id, customer: first.customer, amount: first.amount, ordered: first.ordered, qty: first.qty, tags: first.tags, took: first.took },
      { id: 1, customer: 'ada', amount: 12.5, ordered: '2026-01-02', qty: '9007199254740993', tags: '["new","vip"]', took: 'PT1H30M' },
    );
    assert.match(first.at, /^2026-01-02T10:00(:00)?Z/);
    assert.equal(first.spot, 'Point{srid=4326, x=-0.12, y=51.5}');
    const node = JSON.parse(first.node);
    assert.deepEqual(node.labels, ['LiveOrder']);
    assert.equal(node.properties.qty, '9007199254740993');
    const placed = JSON.parse(first.placed);
    assert.equal(placed.type, 'LIVE_PLACED');
    assert.equal(placed.properties.channel, 'web');
    assert.equal(placed.endNodeElementId, node.elementId);
    assert.equal(second.qty, null);
  },
  notebookSql: 'MATCH (o:LiveOrder) RETURN o.id AS id ORDER BY id',
  expectNotebook: (rows) => assert.deepEqual(rows, [{ id: 1 }, { id: 2 }]),
  badSql: 'MATCH (n:LiveOrder RETURN n',
  table: { schema: 'nodes', name: 'LiveOrder' },
  pickers: [
    {
      channel: 'memgraph:list-databases',
      expect: (items) => assert.ok(hasItem(items, database || 'memgraph'), JSON.stringify(items)),
    },
  ],
  teardown: [
    'DROP TRIGGER live_order_trigger',
    'DROP CONSTRAINT ON (o:LiveOrder) ASSERT o.id IS UNIQUE',
    'DROP INDEX ON :LiveOrder(id)',
    'DROP EDGE INDEX ON :LIVE_PLACED',
    'MATCH (n) WHERE n:LiveOrder OR n:LiveCustomer DETACH DELETE n',
  ],
  dbt: false,
  extra: ({ it, run, def, conn, ext, notebook }) => {
    it('Server info (the form\'s button): version, storage mode and a one-line summary', async () => {
      const answer = await ext.invoke('memgraph:server-info', conn);
      assert.equal(answer.ok, true, answer.error);
      assert.match(answer.info.version, /^\d+\.\d+/);
      assert.match(answer.info.storageMode, /^(IN_MEMORY_TRANSACTIONAL|IN_MEMORY_ANALYTICAL|ON_DISK_TRANSACTIONAL)$/);
      assert.match(answer.info.summary, /^Memgraph \d+\.\d+.* · storage /);
    });

    it('notebook cap: one row of two, with and without RETURN at the end', async () => {
      const result = await run(notebook('MATCH (o:LiveOrder) RETURN o.id AS id ORDER BY id', 1));
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data, [{ id: 1 }]);
      const many = await run(notebook('UNWIND range(1, 50000) AS x RETURN x', 3));
      assert.deepEqual(many.data, [{ x: 1 }, { x: 2 }, { x: 3 }]);
    });

    it('several statements: they run in order and the last result is shown; writes answer with counts', async () => {
      const result = await run("CREATE (:LiveCustomer {name: 'grace'});\nMATCH (c:LiveCustomer) RETURN count(c) AS customers");
      assert.deepEqual(result.data, [{ customers: 3 }]);
      const changed = await run("MATCH (c:LiveCustomer {name: 'grace'}) SET c.city = 'NYC', c.vip = true");
      assert.equal(changed.success, true, changed.error);
      assert.equal(changed.data[0].propertiesSet, 2);
      const deleted = await run("MATCH (c:LiveCustomer {name: 'grace'}) DETACH DELETE c");
      assert.equal(deleted.data[0].nodesDeleted, 1);
    });

    it('one column of nodes is flattened to their properties; a BFS path comes back as JSON', async () => {
      const nodes = await run('MATCH (c:LiveCustomer) RETURN c ORDER BY c.name');
      assert.deepEqual(nodes.fields.map((f) => f.name).slice(0, 4), ['_id', '_labels', 'city', 'name']);
      assert.deepEqual(nodes.data.map((row) => [row.name, row.city]), [['ada', 'London'], ['linus', null]]);
      const path = await run("MATCH p = (:LiveCustomer {name: 'ada'})-[:LIVE_PLACED *BFS ..2]->(:LiveOrder) RETURN p");
      assert.equal(path.fields[0].dataTypeName, 'PATH');
      const value = JSON.parse(path.data[0].p);
      assert.deepEqual(value.nodes.map((n) => n.labels[0]), ['LiveCustomer', 'LiveOrder']);
    });

    it('the Data tree: labels and edge types with typed properties and counts, keys from constraints, indexes, constraints and triggers', async () => {
      const { tables } = await def.extractSchema(conn);
      const find = (schema, name) => tables.find((t) => t.schema === schema && t.name === name);
      const orders = find('nodes', 'LiveOrder');
      const placed = find('relationships', 'LIVE_PLACED');
      assert.ok(placed, 'LIVE_PLACED not in the Data tree');
      const byName = Object.fromEntries(orders.columns.map((c) => [c.name, c]));
      assert.equal(byName.id.typeName, 'INTEGER');
      assert.equal(byName.id.primaryKey, true);
      assert.equal(byName.amount.typeName, 'FLOAT');
      assert.equal(byName.ordered.typeName, 'DATE');
      assert.match(byName.tags.typeName, /^LIST/);
      assert.equal(orders.rowCount, 2);
      assert.equal(placed.rowCount, 2);
      assert.deepEqual(placed.columns.map((c) => [c.name, c.typeName]), [['channel', 'STRING']]);
      assert.ok(find('indexes', ':LiveOrder(id)'), 'index not listed');
      assert.ok(find('indexes', '[:LIVE_PLACED]'), 'edge index not listed');
      assert.ok(find('constraints', ':LiveOrder(id) UNIQUE'), 'constraint not listed');
      const trigger = find('triggers', 'live_order_trigger');
      assert.ok(trigger, 'trigger not listed');
      assert.deepEqual(trigger.columns.map((c) => c.name), ['event', 'phase', 'runs as']);
    });

    it('the Data tree menu: rows, counts and groups as Cypher; an index\'s row of SHOW INDEX INFO', async () => {
      const rows = await run('SELECT *\nFROM nodes.LiveOrder\nLIMIT 100;');
      assert.equal(rows.success, true, rows.error);
      assert.equal(rows.fields[0].name, '_id');
      assert.ok(rows.fields.some((f) => f.name === 'amount'));
      assert.equal(rows.rowCount, 2);
      assert.deepEqual((await run('SELECT COUNT(*) AS total_rows\nFROM relationships.LIVE_PLACED;')).data, [{ total_rows: 2 }]);
      const byChannel = await run('SELECT\n  channel,\n  COUNT(*) AS total_rows\nFROM relationships.LIVE_PLACED\nGROUP BY channel\nORDER BY total_rows DESC;');
      assert.equal(byChannel.rowCount, 2);
      const index = await run('SELECT *\nFROM indexes.`:LiveOrder(id)`\nLIMIT 100;');
      assert.equal(index.rowCount, 1);
      assert.equal(index.data[0].label, 'LiveOrder');
      const trigger = await run('SELECT *\nFROM triggers.live_order_trigger\nLIMIT 100;');
      assert.match(trigger.data[0].statement, /createdVertices/);
    });

    it('Stop answers "Query cancelled" and ends the transaction on the server (TERMINATE TRANSACTIONS)', async () => {
      const running = () =>
        run('SHOW TRANSACTIONS').then((result) => result.data.filter((row) => /range\(1, 100000\)/.test(String(row.query))));
      let cancel;
      const started = Date.now();
      const pending = def.query(conn, SLOW, { onCancelable: (fn) => { cancel = fn; } });
      await new Promise((resolve) => setTimeout(resolve, 1000));
      assert.equal((await running()).length, 1, 'the query is not running on the server');
      await cancel();
      assert.deepEqual(await pending, { success: false, error: 'Query cancelled' });
      assert.ok(Date.now() - started < 8000, 'Stop took too long');
      await new Promise((resolve) => setTimeout(resolve, 500));
      assert.deepEqual(await running(), [], 'the query still runs on the server');
    });

    it('a connection URI works as host and port do', async () => {
      if (conn.connectionString) return;
      const scheme = `bolt${conn.ssl ? (conn.trustServerCertificate ? '+ssc' : '+s') : ''}`;
      const fromUri = { ...conn, connectionString: `${scheme}://${conn.host}:${conn.port || 7687}`, host: '' };
      assert.equal(await def.test(fromUri), true);
      assert.deepEqual((await def.query(fromUri, 'MATCH (o:LiveOrder) RETURN count(o) AS n')).data, [{ n: 2 }]);
    });

    it('SQL and a wrong password read plainly', async () => {
      const sql = await run('SELECT * FROM LiveOrder');
      assert.equal(sql.success, false);
      assert.match(sql.error, /^Memgraph runs Cypher, not SQL/);
      if (conn.authType === 'password') {
        await assert.rejects(def.test({ ...conn, password: `${conn.password}-wrong` }), /refused the sign-in/);
      }
    });
  },
});
