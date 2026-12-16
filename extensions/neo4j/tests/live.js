// Live tests against a real Neo4j (or another server that speaks Bolt, such
// as Memgraph). Not part of `npm test`: run `npm run test:live` at the
// repository root. Skipped unless NEO4J_HOST is set and the server answers.
// With NEO4J_PASSWORD set, it signs in as NEO4J_USER (default neo4j);
// without it, with no sign-in (Memgraph). NEO4J_DATABASE picks the database
// (default neo4j; set it empty for the server's default). NEO4J_DIRECT=1
// connects with bolt:// (one server, no routing; needed for Memgraph),
// NEO4J_TLS=1 with encryption. NEO4J_URI, when set, is used as the
// connection URI instead of host and port (HOST is still needed for the
// reachability check).
//
// NEO4J_PUBLIC=1 adds a read-only run against Neo4j's public demo server
// (neo4j+s://demo.neo4jlabs.com:7687, user, password and database movies,
// no sign-up), which writes nothing.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const database = process.env.NEO4J_DATABASE === undefined ? 'neo4j' : process.env.NEO4J_DATABASE;
// Long enough to be running when Stop is pressed (about 30 s on a laptop).
// Memgraph builds the whole list of a range() first, so two smaller ones.
const slowQuery = (memgraph) =>
  memgraph ? 'UNWIND range(1, 100000) AS a UNWIND range(1, 100000) AS b RETURN count(*)' : 'UNWIND range(1, 1000000000) AS x RETURN count(x)';

suite({
  name: 'Neo4j',
  prefix: 'NEO4J',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'neo4j',
    name: 'live',
    connectionString: e.text('URI', ''),
    host: e.text('HOST'),
    port: e.number('PORT', 7687),
    authType: e.has('PASSWORD') ? 'password' : 'none',
    username: e.text('USER', 'neo4j'),
    password: e.text('PASSWORD'),
    database,
    ssl: e.flag('TLS'),
    trustServerCertificate: e.flag('TRUST_CERT'),
    directConnection: e.flag('DIRECT'),
  }),
  // Cypher, not SQL.
  setup: [
    'MATCH (n) WHERE n:LiveOrder OR n:LiveCustomer DETACH DELETE n',
    `CREATE (ada:LiveCustomer {name: 'ada', city: 'London'}),
            (linus:LiveCustomer {name: 'linus'}),
            (o1:LiveOrder {id: 1, amount: 12.5, ordered: date('2026-01-02'), qty: 9007199254740993, tags: ['new', 'vip'],
                           at: datetime('2026-01-02T10:00:00Z'), spot: point({latitude: 51.5, longitude: -0.12}), took: duration('PT1H30M')}),
            (o2:LiveOrder {id: 2, amount: 7.25, ordered: date('2026-02-03')}),
            (ada)-[:PLACED {channel: 'web'}]->(o1),
            (linus)-[:PLACED {channel: 'shop'}]->(o2)`,
  ],
  checkSql:
    'MATCH (c:LiveCustomer)-[p:PLACED]->(o:LiveOrder) RETURN o.id AS id, c.name AS customer, o.amount AS amount, o.ordered AS ordered, ' +
    'o.qty AS qty, o.tags AS tags, o.at AS at, o.took AS took, o.spot AS spot, o AS node, p AS placed ORDER BY id',
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['id', 'customer', 'amount', 'ordered', 'qty', 'tags', 'at', 'took', 'spot', 'node', 'placed']);
    assert.deepEqual(result.fields.map((f) => f.dataTypeName).slice(0, 9), [
      'INTEGER', 'STRING', 'FLOAT', 'DATE', 'INTEGER', 'LIST', 'ZONED DATETIME', 'DURATION', 'POINT',
    ]);
    assert.deepEqual(result.fields.map((f) => f.dataTypeName).slice(9), ['NODE', 'RELATIONSHIP']);
    const [first, second] = rows;
    assert.deepEqual(
      { ...first, node: undefined, placed: undefined, at: undefined, spot: undefined },
      { id: 1, customer: 'ada', amount: 12.5, ordered: '2026-01-02', qty: '9007199254740993', tags: '["new","vip"]', took: 'PT1H30M', node: undefined, placed: undefined, at: undefined, spot: undefined },
    );
    assert.match(first.at, /^2026-01-02T10:00(:00)?Z/);
    assert.match(first.spot, /^Point\{srid=4326, x=-0\.12, y=51\.5\}$/);
    const node = JSON.parse(first.node);
    assert.deepEqual(node.labels, ['LiveOrder']);
    assert.equal(node.properties.qty, '9007199254740993');
    assert.equal(node.properties.ordered, '2026-01-02');
    assert.ok(node.elementId);
    const placed = JSON.parse(first.placed);
    assert.equal(placed.type, 'PLACED');
    assert.deepEqual(placed.properties, { channel: 'web' });
    assert.equal(placed.endNodeElementId, node.elementId);
    assert.equal(second.qty, null);
  },
  notebookSql: 'MATCH (o:LiveOrder) RETURN o.id AS id ORDER BY id',
  expectNotebook: (rows) => assert.deepEqual(rows, [{ id: 1 }, { id: 2 }]),
  badSql: 'MATCH (n:LiveOrder RETURN n',
  table: { schema: 'nodes', name: 'LiveOrder' },
  pickers: [
    {
      channel: 'neo4j:list-databases',
      expect: (items) => assert.ok(!database || hasItem(items, database), JSON.stringify(items)),
    },
  ],
  teardown: ['MATCH (n) WHERE n:LiveOrder OR n:LiveCustomer OR n:LiveSlow DETACH DELETE n'],
  dbt: false,
  extra: ({ it, run, def, conn, notebook }) => {
    let memgraph = null;
    const isMemgraph = async () => {
      if (memgraph === null) memgraph = (await run("SHOW TRANSACTIONS YIELD transactionId RETURN 1 AS x LIMIT 0")).success === false;
      return memgraph;
    };

    it('notebook cap: one row of two, with and without RETURN at the end', async () => {
      const result = await run(notebook('MATCH (o:LiveOrder) RETURN o.id AS id ORDER BY id', 1));
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data, [{ id: 1 }]);
      const union = await run(notebook('MATCH (o:LiveOrder) RETURN o.id AS id UNION MATCH (c:LiveCustomer) RETURN 99 AS id', 1));
      assert.equal(union.rowCount, 1);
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

    it('a path comes back as JSON with its nodes and relationships', async () => {
      const result = await run("MATCH p = (:LiveCustomer {name: 'ada'})-[:PLACED]->(:LiveOrder) RETURN p");
      assert.equal(result.fields[0].dataTypeName, 'PATH');
      const value = JSON.parse(result.data[0].p);
      assert.equal(value.length, 1);
      assert.deepEqual(value.nodes.map((n) => n.labels[0]), ['LiveCustomer', 'LiveOrder']);
      assert.deepEqual(value.relationships.map((r) => r.type), ['PLACED']);
    });

    it('the Data tree: labels and relationship types with typed properties and counts; its SQL menu runs as Cypher', async () => {
      const { tables } = await def.extractSchema(conn);
      const orders = tables.find((t) => t.schema === 'nodes' && t.name === 'LiveOrder');
      const placed = tables.find((t) => t.schema === 'relationships' && t.name === 'PLACED');
      assert.ok(placed, 'PLACED not in the Data tree');
      const byName = Object.fromEntries(orders.columns.map((c) => [c.name, c]));
      assert.equal(byName.id.typeName, 'INTEGER');
      assert.equal(byName.amount.typeName, 'FLOAT');
      assert.equal(byName.ordered.typeName, 'DATE');
      assert.match(byName.tags.typeName, /^LIST/);
      assert.equal(orders.rowCount, 2);
      assert.equal(placed.rowCount, 2);
      assert.deepEqual(placed.columns.map((c) => [c.name, c.typeName]), [['channel', 'STRING']]);

      const rows = await run('SELECT *\nFROM nodes.LiveOrder\nLIMIT 100;');
      assert.equal(rows.success, true, rows.error);
      assert.equal(rows.fields[0].name, 'elementId');
      assert.ok(rows.fields.some((f) => f.name === 'amount'));
      assert.equal(rows.rowCount, 2);
      assert.deepEqual((await run('SELECT COUNT(*) AS total_rows\nFROM relationships.PLACED;')).data, [{ total_rows: 2 }]);
      const byChannel = await run('SELECT\n  channel,\n  COUNT(*) AS total_rows\nFROM relationships.PLACED\nGROUP BY channel\nORDER BY total_rows DESC;');
      assert.equal(byChannel.rowCount, 2);
    });

    it('Stop answers "Query cancelled" and ends the transaction on the server', async () => {
      const memgraphServer = await isMemgraph();
      const listing = memgraphServer ? 'SHOW TRANSACTIONS' : 'SHOW TRANSACTIONS YIELD currentQuery RETURN currentQuery AS query';
      const running = () => run(listing).then((result) => result.data.map((row) => String(row.query)).filter((text) => /range\(1, 100000/.test(text)));
      let cancel;
      const started = Date.now();
      const pending = def.query(conn, slowQuery(memgraphServer), { onCancelable: (fn) => { cancel = fn; } });
      await new Promise((resolve) => setTimeout(resolve, 1000));
      assert.equal((await running()).length, 1, 'the query is not running on the server');
      await cancel();
      assert.deepEqual(await pending, { success: false, error: 'Query cancelled' });
      assert.ok(Date.now() - started < 8000, 'Stop took too long');
      await new Promise((resolve) => setTimeout(resolve, 500));
      assert.deepEqual(await running(), [], 'the query still runs on the server');
    });

    it('a connection URI, and :use', async () => {
      if (conn.connectionString) return;
      const scheme = conn.directConnection ? 'bolt' : 'neo4j';
      const fromUri = { ...conn, connectionString: `${scheme}://${conn.host}:${conn.port || 7687}`, host: '' };
      assert.equal(await def.test(fromUri), true);
      const result = await def.query(fromUri, 'MATCH (o:LiveOrder) RETURN count(o) AS n');
      assert.deepEqual(result.data, [{ n: 2 }]);
      if (database && !(await isMemgraph())) {
        const used = await run(`:use system\nSHOW DATABASES YIELD name WHERE name = '${database}' RETURN name`);
        assert.deepEqual(used.data, [{ name: database }]);
      }
    });

    it('a wrong password reads plainly', async () => {
      if (conn.authType !== 'password') return;
      await assert.rejects(def.test({ ...conn, password: `${conn.password}-wrong` }), /refused the sign-in/);
    });
  },
});

// The public demo server: read-only, so no check data and no writes.
if (/^(1|true|yes|on)$/i.test(process.env.NEO4J_PUBLIC || '')) {
  process.env.NEO4J_PUBLIC_HOST = process.env.NEO4J_PUBLIC_HOST || 'demo.neo4jlabs.com';
  suite({
    name: 'Neo4j public demo',
    prefix: 'NEO4J_PUBLIC',
    dir: path.join(__dirname, '..'),
    conn: (e) => ({
      type: 'neo4j',
      name: 'demo',
      connectionString: e.text('URI', `neo4j+s://${e.text('HOST')}:7687`),
      host: e.text('HOST'),
      port: 7687,
      authType: 'password',
      username: e.text('USER', 'movies'),
      password: e.text('PASSWORD', 'movies'),
      database: e.text('DATABASE', 'movies'),
      readOnly: true,
    }),
    checkSql: "MATCH (m:Movie {title: 'The Matrix'})<-[:ACTED_IN]-(p:Person) RETURN m.title AS title, m.released AS released, count(p) AS actors",
    expect: (rows) => {
      assert.equal(rows.length, 1);
      assert.equal(rows[0].title, 'The Matrix');
      assert.equal(rows[0].released, 1999);
      assert.ok(rows[0].actors > 0);
    },
    notebookSql: 'MATCH (m:Movie) RETURN m.title AS title ORDER BY title',
    expectNotebook: (rows) => assert.ok(rows.length > 0 && rows.length <= 500),
    badSql: 'MATCH (m:Movie RETURN m',
    table: { schema: 'nodes', name: 'Movie' },
    dbt: false,
  });
}
