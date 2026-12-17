const test = require('node:test');
const assert = require('node:assert/strict');
const extension = require('../main.js');

const m = extension.internals;
const { neo4j } = m;
const { Record, Node, Relationship, Path, PathSegment, Point } = neo4j;
const int = (value) => neo4j.int(value);

const summary = (queryType = 'r', updates = {}, system = 0) => ({
  queryType,
  counters: {
    updates: () => ({ nodesCreated: 0, nodesDeleted: 0, relationshipsCreated: 0, propertiesSet: 0, ...updates }),
    systemUpdates: () => system,
  },
});

// A stand-in for the driver. `answer(text, params, call)` gives
// { keys, rows, summary } (or throws, or a promise); every run is recorded
// in `calls` with the session's database and access mode.
const fakeDriver = (answer = () => ({ keys: [], rows: [] })) => {
  const calls = [];
  const sessions = [];
  const driver = {
    calls,
    sessions,
    closed: false,
    close: async () => {
      driver.closed = true;
    },
    session: (options) => {
      const session = {
        options,
        closed: false,
        close: async () => {
          session.closed = true;
        },
        run: (text, params = {}, config = {}) => {
          const call = { text, params, config, database: options.database, mode: options.defaultAccessMode, session };
          calls.push(call);
          const settled = Promise.resolve()
            .then(() => answer(text, params, call))
            .then((value) => {
              const keys = (value && value.keys) || [];
              return {
                keys,
                records: ((value && value.rows) || []).map((row) => new Record(keys, row)),
                summary: (value && value.summary) || summary(keys.length ? 'r' : 'w'),
              };
            });
          settled.catch(() => {});
          return {
            then: (resolve, reject) => settled.then(({ records, summary: s }) => ({ records, summary: s })).then(resolve, reject),
            keys: async () => (await settled).keys,
            [Symbol.asyncIterator]: () => {
              let index = 0;
              return {
                next: async () => {
                  const done = await settled;
                  if (index < done.records.length) {
                    index += 1;
                    return { done: false, value: done.records[index - 1] };
                  }
                  return { done: true, value: done.summary };
                },
                return: async () => {
                  call.discarded = true;
                  return { done: true, value: (await settled).summary };
                },
              };
            },
          };
        },
      };
      sessions.push(session);
      return session;
    },
  };
  return driver;
};

const useDriver = (driver) => {
  m.drivers.clear();
  m.hooks.makeDriver = (uri, auth, config) => {
    driver.made = { uri, auth, config };
    return driver;
  };
  return driver;
};
const conn = { host: 'h', authType: 'none', database: '' };
const node = (id, labels, properties) => new Node(int(id), labels, properties, `4:x:${id}`);
const rel = (id, type, start, end, properties) => new Relationship(int(id), int(start), int(end), type, properties, `5:x:${id}`, `4:x:${start}`, `4:x:${end}`);


const storageRows = [
  ['memory_res', '89.86MiB'],
  ['memory_limit', '14.14GiB'],
  ['global_isolation_level', 'SNAPSHOT_ISOLATION'],
  ['global_storage_mode', 'IN_MEMORY_ANALYTICAL'],
];
const serverAnswer = (text) => {
  if (text === 'SHOW VERSION') return { keys: ['version'], rows: [['3.15.0']] };
  if (text === 'SHOW STORAGE INFO') return { keys: ['storage info', 'value'], rows: storageRows };
  if (text === 'SHOW REPLICATION ROLE') return { keys: ['replication role', 'writeable'], rows: [['main', true]] };
  if (text === 'SHOW DATABASE') return { keys: ['Current'], rows: [['memgraph']] };
  return undefined;
};

test('no dbt and no Rosetta: the descriptor says so; the pickers are registered', () => {
  assert.equal(m.descriptor.type, 'memgraph');
  assert.equal(m.descriptor.capabilities.dbt, false);
  assert.deepEqual(m.descriptor.sql.rules, { quote: 'backtick', folding: 'none', limit: 'limit' });
  let registered;
  const handlers = {};
  extension.activate({
    connections: { register: (item) => { registered = item; } },
    ipc: { handle: (name, fn) => { handlers[name] = fn; } },
    log: { info() {} },
  });
  assert.deepEqual(registered.integrations, {});
  assert.deepEqual(Object.keys(handlers).sort(), ['memgraph:list-databases', 'memgraph:server-info']);
  ['validate', 'test', 'query', 'extractSchema', 'sameTarget', 'nameHint', 'agentHint', 'dispose'].forEach((name) =>
    assert.equal(typeof registered[name], 'function', name),
  );
});

test('validate: host or URI, port, and user and password when signing in', async () => {
  await assert.rejects(m.validate({ host: ' ' }), /Host is required/);
  await assert.rejects(m.validate({ host: 'bolt://h' }), /host name only/);
  await assert.rejects(m.validate({ host: 'h', port: 70000 }), /Port/);
  await assert.rejects(m.validate({ connectionString: 'http://h' }), /bolt:\/\//);
  await assert.rejects(m.validate({ host: 'h', authType: 'password', password: 'p' }), /User is required/);
  await assert.rejects(m.validate({ host: 'h', authType: 'password', username: 'u' }), /Password is required/);
  await m.validate({ host: 'h' });
  await m.validate({ host: 'h', authType: 'password', username: 'u', password: 'p' });
  await m.validate({ connectionString: 'bolt+s://abc.memgraph.cloud:7687' });
  await m.validate({ connectionString: 'neo4j://coordinator:7690' });
});

test('the URI: bolt:// from host and port, +s and +ssc for TLS; a URI is used as given, without a login', () => {
  assert.equal(m.uriFor({ host: 'h' }), 'bolt://h:7687');
  assert.equal(m.uriFor({ host: 'h', port: 27687 }), 'bolt://h:27687');
  assert.equal(m.uriFor({ host: 'h', ssl: true }), 'bolt+s://h:7687');
  assert.equal(m.uriFor({ host: 'h', ssl: true, trustServerCertificate: true }), 'bolt+ssc://h:7687');
  assert.equal(m.uriFor({ host: 'h:7999', port: 1 }), 'bolt://h:7999');
  assert.equal(m.uriFor({ host: '::1' }), 'bolt://[::1]:7687');
  assert.equal(m.uriFor({ connectionString: 'neo4j+s://ada:pw@coord.example:7690', host: 'x' }), 'neo4j+s://coord.example:7690');
  assert.deepEqual(m.authFor({ authType: 'password', username: ' ada ', password: 'pw' }), { scheme: 'basic', principal: 'ada', credentials: 'pw' });
  assert.equal(m.authFor({ authType: 'none', username: 'x' }), undefined);
  assert.equal(m.authFor({}), undefined);
});

test('values: integers exact, nodes, edges and paths as JSON, temporal and spatial as text', () => {
  assert.equal(m.toCell(int(42)), 42);
  assert.equal(m.toCell(int('9223372036854775807')), '9223372036854775807');
  assert.equal(m.toCell(1.5), 1.5);
  assert.equal(m.toCell(NaN), 'NaN');
  assert.equal(m.toCell(new neo4j.types.LocalDateTime(int(2026), int(12), int(18), int(6), int(10), int(0), int(0))), '2026-12-18T06:10:00');
  assert.equal(m.toCell(new neo4j.types.Duration(int(0), int(0), int(5400), int(0))), 'PT1H30M');
  assert.equal(m.toCell(['a', int(2)]), '["a",2]');
  assert.equal(m.toCell({ a: int(1) }), '{"a":1}');
  const n = JSON.parse(m.toCell(node(1, ['Airport'], { code: 'SKP' })));
  assert.deepEqual(n, { labels: ['Airport'], properties: { code: 'SKP' }, elementId: '4:x:1' });
  const r = JSON.parse(m.toCell(rel(7, 'FLIGHT', 1, 2, { seats: int(120) })));
  assert.deepEqual([r.type, r.properties.seats, r.startNodeElementId], ['FLIGHT', 120, '4:x:1']);
  assert.equal(m.cypherType(int(1)), 'INTEGER');
  assert.equal(m.cypherType(node(1, [], {})), 'NODE');
  assert.equal(m.cypherType(new neo4j.types.LocalDateTime(int(2026), int(1), int(1), int(0), int(0), int(0), int(0))), 'LOCAL DATETIME');
});

test('a script splits on ; outside strings, comments and brackets', () => {
  assert.deepEqual(m.splitStatements("MATCH (n) RETURN n;\nRETURN 'a;b' AS x; // c;\n/* d; */ RETURN {k: ';'} AS y;"), [
    'MATCH (n) RETURN n',
    "RETURN 'a;b' AS x",
    "// c;\n/* d; */ RETURN {k: ';'} AS y",
  ]);
  assert.deepEqual(m.splitStatements(' ; // only a comment\n'), []);
  assert.deepEqual(m.splitStatements('USE DATABASE tenant1; MATCH (n) RETURN count(n)'), ['USE DATABASE tenant1', 'MATCH (n) RETURN count(n)']);
});

test('the row cap: a LIMIT on a statement that ends in RETURN without one; notebook wrapper taken off', () => {
  assert.equal(m.withRowCap('MATCH (n) RETURN n', 5), 'MATCH (n) RETURN n\nLIMIT 5');
  assert.equal(m.withRowCap('MATCH (n) RETURN n LIMIT 2', 5), 'MATCH (n) RETURN n LIMIT 2');
  assert.equal(m.withRowCap('MATCH (n) RETURN n.limit AS limit', 5), 'MATCH (n) RETURN n.limit AS limit\nLIMIT 5');
  assert.equal(m.withRowCap('RETURN 1 AS x UNION RETURN 2 AS x', 5), 'RETURN 1 AS x UNION RETURN 2 AS x');
  assert.equal(m.withRowCap('CREATE (n:X)', 5), 'CREATE (n:X)');
  assert.deepEqual(m.studioPaging('SELECT * FROM (\nMATCH (n) RETURN n;\n) AS rs_result LIMIT 500'), { text: 'MATCH (n) RETURN n', cap: 500 });
  assert.deepEqual(m.studioPaging('MATCH (n) RETURN n'), { text: 'MATCH (n) RETURN n', cap: null });
});

test('the Data tree\'s SQL becomes Cypher for labels and edge types, and a listing for the other schemas', () => {
  assert.deepEqual(m.fromTreeSql('SELECT *\nFROM nodes.Airport\nLIMIT 100;'), { cypher: 'MATCH (n:`Airport`)\nRETURN n LIMIT 100', flatten: true });
  assert.deepEqual(m.fromTreeSql('SELECT COUNT(*) AS total_rows\nFROM relationships.FLIGHT;'), { cypher: 'MATCH ()-[r:`FLIGHT`]->()\nRETURN count(*) AS total_rows' });
  assert.equal(
    m.fromTreeSql('SELECT\n  carrier,\n  COUNT(*) AS total_rows\nFROM relationships.FLIGHT\nGROUP BY carrier\nORDER BY total_rows DESC;').cypher,
    'MATCH ()-[r:`FLIGHT`]->()\nRETURN r.`carrier` AS `carrier`, count(*) AS total_rows\nORDER BY total_rows DESC',
  );
  assert.equal(m.fromTreeSql('SELECT DISTINCT city FROM nodes.Airport LIMIT 10').cypher, 'MATCH (n:`Airport`)\nRETURN DISTINCT n.`city` AS `city` LIMIT 10');
  assert.deepEqual(m.fromTreeSql('SELECT *\nFROM indexes.`:Airport(code)`\nLIMIT 100;'), {
    cypher: 'SHOW INDEX INFO',
    meta: { schema: 'indexes', name: ':Airport(code)' },
  });
  assert.equal(m.fromTreeSql('SELECT * FROM triggers.flight_created').cypher, 'SHOW TRIGGERS');
  assert.equal(m.fromTreeSql('SELECT * FROM streams.s1').cypher, 'SHOW STREAMS');
  assert.equal(m.fromTreeSql('SELECT * FROM constraints.x').cypher, 'SHOW CONSTRAINT INFO');
  assert.equal(m.fromTreeSql('SELECT * FROM other.Airport'), null);
  assert.equal(m.fromTreeSql('MATCH (n) RETURN n'), null);
});

test('index and constraint names: labels, edge types and their properties', () => {
  assert.equal(m.indexName({ 'index type': 'label', label: 'Airport', property: null }), ':Airport');
  assert.equal(m.indexName({ 'index type': 'label+property', label: 'Airport', property: ['code'] }), ':Airport(code)');
  assert.equal(m.indexName({ 'index type': 'edge-type', label: 'FLIGHT', property: null }), '[:FLIGHT]');
  assert.equal(m.indexName({ 'index type': 'edge-type+property', label: 'FLIGHT', property: 'flight_no' }), '[:FLIGHT](flight_no)');
  assert.equal(m.indexName({ 'index type': 'point', label: 'Airport', property: ['loc'] }), ':Airport(loc) point');
  assert.equal(m.constraintName({ 'constraint type': 'unique', label: 'Airport', properties: ['code'], data_type: '' }), ':Airport(code) UNIQUE');
  assert.equal(m.constraintName({ 'constraint type': 'exists', label: 'Airport', properties: 'name', data_type: '' }), ':Airport(name) EXISTS');
  assert.equal(m.constraintName({ 'constraint type': 'data_type', label: 'Airport', properties: 'code', data_type: 'STRING' }), ':Airport(code) DATA_TYPE STRING');
});

test('query: statements run in order in one session with the query id; the last result is shown', async () => {
  const driver = useDriver(
    fakeDriver((text) => {
      if (/^CREATE/.test(text)) return { keys: [], rows: [], summary: summary('rw', { nodesCreated: 1, propertiesSet: 2 }) };
      return { keys: ['code', 'n'], rows: [['SKP', int(3)]] };
    }),
  );
  const result = await m.query(conn, "CREATE (:Airport {code: 'OHD', name: 'Ohrid'});\nMATCH (a:Airport) RETURN a.code AS code, count(*) AS n");
  assert.deepEqual(result.data, [{ code: 'SKP', n: 3 }]);
  assert.deepEqual(result.fields.map((f) => [f.name, f.dataTypeName]), [['code', 'STRING'], ['n', 'INTEGER']]);
  assert.equal(driver.calls.length, 2);
  assert.equal(driver.calls[0].session, driver.calls[1].session);
  assert.match(driver.calls[0].config.metadata.studioQueryId, /^rosetta-studio-/);
  assert.equal(driver.calls[0].config.metadata.studioQueryId, driver.calls[1].config.metadata.studioQueryId);
  assert.equal(driver.made.uri, 'bolt://h:7687');
  assert.equal(driver.calls[0].database, undefined);
  assert.equal(driver.calls[0].session.closed, true);
});

test('query: a write answers with its counts; the database goes to the session', async () => {
  const driver = useDriver(fakeDriver(() => ({ keys: [], rows: [], summary: summary('rw', { nodesCreated: 2, propertiesSet: 4 }) })));
  const result = await m.query({ ...conn, database: 'tenant1' }, 'CREATE (:A {x: 1}), (:A {x: 2})');
  assert.deepEqual(result.data, [{ nodesCreated: 2, propertiesSet: 4 }]);
  assert.equal(driver.calls[0].database, 'tenant1');
  const none = useDriver(fakeDriver(() => ({ keys: [], rows: [], summary: summary('rw') })));
  assert.deepEqual((await m.query(conn, 'MATCH (n:Nothing) DELETE n')).data, [{ changes: 0 }]);
  assert.equal(none.calls.length, 1);
});

test('query: the notebook cap becomes a LIMIT, and rows past 10,000 are discarded', async () => {
  const driver = useDriver(fakeDriver(() => ({ keys: ['x'], rows: Array.from({ length: 12000 }, (_v, i) => [int(i)]) })));
  const capped = await m.query(conn, 'SELECT * FROM (\nUNWIND range(1, 5) AS x RETURN x\n) AS rs_result LIMIT 3');
  assert.equal(driver.calls[0].text, 'UNWIND range(1, 5) AS x RETURN x\nLIMIT 3');
  assert.equal(capped.rowCount, 3);
  const all = await m.query(conn, 'UNWIND range(1, 20000) AS x RETURN x');
  assert.equal(all.rowCount, 10000);
  assert.equal(driver.calls[1].discarded, true);
});

test('query: one column of nodes or edges is flattened to their properties; mixed columns stay JSON', async () => {
  useDriver(
    fakeDriver((text) => {
      if (/RETURN a$/.test(text)) return { keys: ['a'], rows: [[node(1, ['Airport'], { code: 'SKP', name: 'Skopje' })], [node(2, ['Airport'], { code: 'VIE', city: 'Vienna' })]] };
      if (/RETURN f$/.test(text)) return { keys: ['f'], rows: [[rel(9, 'FLIGHT', 1, 2, { flight_no: 'OS774' })]] };
      return { keys: ['a', 'f'], rows: [[node(1, ['Airport'], { code: 'SKP' }), rel(9, 'FLIGHT', 1, 2, {})]] };
    }),
  );
  const nodes = await m.query(conn, 'MATCH (a:Airport) RETURN a');
  assert.deepEqual(nodes.fields.map((f) => f.name), ['_id', '_labels', 'code', 'name', 'city']);
  assert.deepEqual(nodes.data[1], { _id: '4:x:2', _labels: 'Airport', code: 'VIE', name: null, city: 'Vienna' });
  const edges = await m.query(conn, 'MATCH ()-[f:FLIGHT]->() RETURN f');
  assert.deepEqual(edges.data[0], { _id: '5:x:9', _type: 'FLIGHT', _start: '4:x:1', _end: '4:x:2', flight_no: 'OS774' });
  const mixed = await m.query(conn, 'MATCH (a)-[f]->() RETURN a, f');
  assert.deepEqual(mixed.fields.map((f) => f.dataTypeName), ['NODE', 'RELATIONSHIP']);
  assert.equal(JSON.parse(mixed.data[0].a).properties.code, 'SKP');
});

test('query: the tree\'s "select rows" on an index shows that index\'s row of SHOW INDEX INFO', async () => {
  const driver = useDriver(
    fakeDriver(() => ({
      keys: ['index type', 'label', 'property', 'count'],
      rows: [
        ['label', 'Airport', null, int(5)],
        ['label+property', 'Airport', ['code'], int(5)],
        ['edge-type', 'FLIGHT', null, int(8)],
      ],
    })),
  );
  const result = await m.query(conn, 'SELECT *\nFROM indexes.`:Airport(code)`\nLIMIT 100;');
  assert.equal(driver.calls[0].text, 'SHOW INDEX INFO');
  assert.deepEqual(result.data, [{ 'index type': 'label+property', label: 'Airport', property: '["code"]', count: 5 }]);
});

test('query: SQL and syntax errors read plainly, with Memgraph\'s long token list cut', async () => {
  const long = `Error on line 1 position 1. The underlying parsing error is mismatched input 'SELECT' expecting {${'ADD, ALTER, '.repeat(30)}YIELD}`;
  useDriver(fakeDriver(() => { throw Object.assign(new Error(long), { code: 'Memgraph.ClientError.MemgraphError.MemgraphError' }); }));
  const result = await m.query(conn, 'SELECT 1');
  assert.equal(result.success, false);
  assert.match(result.error, /^Memgraph runs Cypher, not SQL/);
  assert.match(result.error, /expecting a Cypher clause or expression$/);
  assert.ok(result.error.length < 260);
});

test('Stop answers at once, ends the server transaction with TERMINATE TRANSACTIONS and drops the session', async () => {
  let release;
  const driver = useDriver(
    fakeDriver((text, _params, call) => {
      if (/^UNWIND/.test(text)) return new Promise((resolve) => { release = resolve; });
      if (text === 'SHOW TRANSACTIONS') {
        const id = driver.calls[0].config.metadata.studioQueryId;
        return {
          keys: ['transaction_id', 'metadata'],
          rows: [['9223372036854775821', { studioQueryId: 'someone-else' }], ['9223372036854775841', { studioQueryId: id }]],
        };
      }
      call.terminated = true;
      return { keys: ['transaction_id', 'killed'], rows: [['9223372036854775841', true]] };
    }),
  );
  let cancel;
  const running = m.query(conn, 'UNWIND range(1, 20000) AS x UNWIND range(1, 20000) AS y RETURN count(*)', { onCancelable: (fn) => { cancel = fn; } });
  while (!release) await new Promise((resolve) => setTimeout(resolve, 2));
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  const terminate = driver.calls.find((c) => /^TERMINATE/.test(c.text));
  assert.equal(terminate.text, 'TERMINATE TRANSACTIONS "9223372036854775841"');
  assert.equal(driver.calls[0].session.closed, true);
  release({ keys: ['count(*)'], rows: [] });
});

test('terminateById: nothing to end answers 0; a refused listing answers 0', async () => {
  const empty = fakeDriver(() => ({ keys: ['transaction_id', 'metadata'], rows: [] }));
  assert.equal(await m.terminateById(empty, '', 'x', 2), 0);
  assert.equal(empty.calls.length, 2);
  const refused = fakeDriver(() => { throw new Error('not allowed'); });
  assert.equal(await m.terminateById(refused, '', 'x'), 0);
});

test('Test Connection: SHOW VERSION and SHOW STORAGE INFO; a server that is not Memgraph is refused', async () => {
  const driver = useDriver(fakeDriver((text) => serverAnswer(text) || { keys: [], rows: [] }));
  assert.equal(await m.test(conn), true);
  assert.ok(driver.calls.some((c) => c.text === 'SHOW VERSION'));
  assert.ok(driver.calls.some((c) => c.text === 'SHOW STORAGE INFO'));
  assert.equal(driver.closed, true);
  useDriver(fakeDriver(() => { throw Object.assign(new Error("Invalid input 'VERSION'"), { code: 'Neo.ClientError.Statement.SyntaxError' }); }));
  await assert.rejects(m.test(conn), /not Memgraph/);
  useDriver(fakeDriver(() => { throw Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:7687'), { code: 'ServiceUnavailable' }); }));
  await assert.rejects(m.test(conn), /Nothing answers at h:7687/);
  useDriver(fakeDriver(() => { throw Object.assign(new Error('Authentication failure'), { code: 'Memgraph.ClientError.Security.Unauthorized' }); }));
  await assert.rejects(m.test({ ...conn, authType: 'password', username: 'u', password: 'p' }), /refused the sign-in/);
});

test('TLS errors say which way the encryption setting is wrong', () => {
  const plain = m.messageOf(Object.assign(new Error('Failed to connect. Caused by: SSL routines:tls_validate_record_header:wrong version number'), { code: 'ServiceUnavailable' }), { host: 'h', ssl: true });
  assert.match(plain, /does not speak TLS on this port: turn off "Use encryption"/);
  const closed = m.messageOf(new Error('Connection was closed by server'), { host: 'h' });
  assert.match(closed, /may require TLS: turn on "Use encryption"/);
  assert.equal(m.messageOf(new Error('Connection was closed by server'), { host: 'h', ssl: true }), 'Connection was closed by server');
  const selfSigned = m.messageOf(Object.assign(new Error('self-signed certificate'), { code: 'ServiceUnavailable' }), { host: 'h', ssl: true });
  assert.match(selfSigned, /Trust the server certificate/);
});

test('server info: version, database, storage mode, isolation, role and memory in one line', async () => {
  useDriver(fakeDriver((text) => serverAnswer(text) || { keys: [], rows: [] }));
  const info = await m.serverInfo(conn);
  assert.equal(info.version, '3.15.0');
  assert.equal(info.storageMode, 'IN_MEMORY_ANALYTICAL');
  assert.equal(info.replicationRole, 'main');
  assert.equal(
    info.summary,
    'Memgraph 3.15.0 · database memgraph · storage in-memory analytical (no transactions, no rollback) · snapshot isolation · main · memory 89.86MiB of 14.14GiB',
  );
  // A replica, and a user who may not ask for the role.
  assert.match(m.summarize({ version: '2.1', database: 'memgraph', replicationRole: 'replica', writeable: false }), /replica \(read-only\)/);
  assert.equal(m.summarize({ version: '2.1', database: 'memgraph' }), 'Memgraph 2.1 · database memgraph');
});

const schemaInfo = {
  nodes: [
    { count: 5, labels: ['Airport'], properties: [
      { key: 'code', filling_factor: 100.0, types: [{ type: 'String' }] },
      { key: 'opened', filling_factor: 40.0, types: [{ type: 'Date' }] },
    ] },
    { count: 2, labels: ['Airport', 'Hub'], properties: [{ key: 'code', filling_factor: 100.0, types: [{ type: 'String' }] }] },
    { count: 3, labels: ['Carrier'], properties: [{ key: 'code', filling_factor: 100.0, types: [{ type: 'String' }] }, { key: 'fleet', filling_factor: 100.0, types: [{ type: 'Integer' }, { type: 'Float' }] }] },
  ],
  edges: [
    { count: 8, type: 'FLIGHT', start_node_labels: ['Airport'], end_node_labels: ['Airport'], properties: [{ key: 'dep_time', filling_factor: 100.0, types: [{ type: 'LocalDateTime' }] }] },
  ],
};

test('the Data tree from SHOW SCHEMA INFO: labels, edge types, typed properties, counts, plus indexes, constraints, triggers and streams', async () => {
  const driver = useDriver(
    fakeDriver((text) => {
      if (text === 'SHOW SCHEMA INFO') return { keys: ['schema'], rows: [[JSON.stringify(schemaInfo)]] };
      if (text === 'SHOW INDEX INFO') return { keys: ['index type', 'label', 'property', 'count'], rows: [['label+property', 'Airport', ['code'], int(7)], ['edge-type', 'FLIGHT', null, int(8)]] };
      if (text === 'SHOW CONSTRAINT INFO') return { keys: ['constraint type', 'label', 'properties', 'data_type'], rows: [['unique', 'Airport', ['code'], ''], ['exists', 'Carrier', 'fleet', '']] };
      if (text === 'SHOW TRIGGERS') return { keys: ['trigger name', 'statement', 'privilege context', 'event type', 'phase', 'owner'], rows: [['flight_created', 'RETURN 1', 'DEFINER', '--> CREATE', 'AFTER COMMIT', null]] };
      if (text === 'SHOW STREAMS') return { keys: ['name', 'type', 'topics', 'transformation', 'is running'], rows: [['flights_in', 'kafka', ['flights'], 'flights.parse', false]] };
      throw new Error(`unexpected ${text}`);
    }),
  );
  const { tables } = await m.extractSchema(conn);
  assert.deepEqual(tables.map((t) => [t.schema, t.name, t.type, t.rowCount]), [
    ['nodes', 'Airport', 'TABLE', 7],
    ['nodes', 'Carrier', 'TABLE', 3],
    ['nodes', 'Hub', 'TABLE', 2],
    ['relationships', 'FLIGHT', 'TABLE', 8],
    ['indexes', ':Airport(code)', 'VIEW', 7],
    ['indexes', '[:FLIGHT]', 'VIEW', 8],
    ['constraints', ':Airport(code) UNIQUE', 'VIEW', undefined],
    ['constraints', ':Carrier(fleet) EXISTS', 'VIEW', undefined],
    ['triggers', 'flight_created', 'VIEW', undefined],
    ['streams', 'flights_in', 'VIEW', undefined],
  ]);
  const airport = tables.find((t) => t.name === 'Airport');
  assert.deepEqual(airport.columns.map((c) => [c.name, c.typeName, c.primaryKey, c.nullable]), [['code', 'STRING', true, false], ['opened', 'DATE', false, true]]);
  const carrier = tables.find((t) => t.name === 'Carrier');
  assert.deepEqual(carrier.columns.map((c) => [c.name, c.typeName, c.nullable]), [['code', 'STRING', false], ['fleet', 'INTEGER | FLOAT', false]]);
  assert.deepEqual(tables.find((t) => t.schema === 'indexes' && t.name === ':Airport(code)').columns.map((c) => [c.name, c.typeName]), [['code', 'STRING']]);
  assert.deepEqual(tables.find((t) => t.schema === 'triggers').columns.map((c) => [c.name, c.typeName]), [['event', '--> CREATE'], ['phase', 'AFTER COMMIT'], ['runs as', 'DEFINER']]);
  assert.deepEqual(tables.find((t) => t.schema === 'streams').columns.map((c) => [c.name, c.typeName]), [['source', 'kafka'], ['topics', 'flights'], ['transform', 'flights.parse'], ['status', 'stopped']]);
  assert.ok(!driver.calls.some((c) => /count\(/.test(c.text)), 'counts come from the schema info');
});

test('the Data tree without SHOW SCHEMA INFO: labels and edge types from the data, properties from a sample, counted', async () => {
  useDriver(
    fakeDriver((text) => {
      if (text === 'SHOW SCHEMA INFO') throw new Error('SchemaInfo query is disabled. To enable it, start Memgraph with the --schema-info-enabled flag.');
      if (/UNWIND labels\(n\)/.test(text)) return { keys: ['label'], rows: [['City']] };
      if (/DISTINCT type\(r\)/.test(text)) return { keys: ['type'], rows: [['ROAD']] };
      if (/MATCH \(n:`City`\) RETURN n LIMIT 100/.test(text)) return { keys: ['n'], rows: [[node(1, ['City'], { name: 'A', pop: int(5) })], [node(2, ['City'], { name: 'B' })]] };
      if (/MATCH \(\)-\[r:`ROAD`\]->\(\) RETURN r LIMIT 100/.test(text)) return { keys: ['r'], rows: [[rel(1, 'ROAD', 1, 2, { km: 1.5 })]] };
      if (/count\(n\)/.test(text)) return { keys: ['c'], rows: [[int(2)]] };
      if (/count\(r\)/.test(text)) return { keys: ['c'], rows: [[int(1)]] };
      if (/^SHOW/.test(text)) return { keys: [], rows: [] };
      throw new Error(`unexpected ${text}`);
    }),
  );
  const { tables } = await m.extractSchema(conn);
  assert.deepEqual(tables.map((t) => [t.schema, t.name, t.rowCount]), [['nodes', 'City', 2], ['relationships', 'ROAD', 1]]);
  assert.deepEqual(tables[0].columns.map((c) => [c.name, c.typeName, c.nullable]), [['name', 'STRING', false], ['pop', 'INTEGER', true]]);
  assert.deepEqual(tables[1].columns.map((c) => [c.name, c.typeName]), [['km', 'FLOAT']]);
});

test('property types: Memgraph\'s names as Cypher types', () => {
  assert.equal(m.propertyTypeName(['String']), 'STRING');
  assert.equal(m.propertyTypeName(['Integer', 'Float']), 'INTEGER | FLOAT');
  assert.equal(m.propertyTypeName(['LocalDateTime']), 'LOCAL DATETIME');
  assert.equal(m.propertyTypeName(['List']), 'LIST');
  assert.equal(m.propertyTypeName(['Map[Any]']), 'MAP');
  assert.equal(m.propertyTypeName(['Point2d', 'Null']), 'POINT');
  assert.equal(m.propertyTypeName([]), 'ANY');
});

test('the database picker reads SHOW DATABASES', async () => {
  const driver = useDriver(fakeDriver(() => ({ keys: ['Name', 'State', 'Health'], rows: [['tenant1', 'HOT', 'ready'], ['memgraph', 'HOT', 'ready']] })));
  assert.deepEqual(await m.listDatabases(conn), ['memgraph', 'tenant1']);
  assert.equal(driver.calls[0].text, 'SHOW DATABASES');
});

test('the agent hint says Memgraph Cypher, with its own path syntax; target and name hints', () => {
  const hint = m.agentHint();
  assert.match(hint, /Memgraph/);
  assert.match(hint, /NOT SQL/);
  assert.match(hint, /\*BFS/);
  assert.match(hint, /SHOW INDEX INFO/);
  assert.equal(m.sameTarget({ host: 'h' }, { host: 'h', port: 7687, database: 'memgraph' }), true);
  assert.equal(m.sameTarget({ host: 'h' }, { host: 'h', database: 'tenant1' }), false);
  assert.equal(m.nameHint({ host: 'db.example', database: '' }), 'db.example');
  assert.equal(m.nameHint({ host: 'db.example', database: 'tenant1' }), 'tenant1');
});
