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
const conn = { host: 'h', username: 'neo4j', password: 'pw', authType: 'password', database: 'movies' };
const node = (id, labels, properties) => new Node(int(id), labels, properties, `4:x:${id}`);
const rel = (id, type, start, end, properties) => new Relationship(int(id), int(start), int(end), type, properties, `5:x:${id}`, `4:x:${start}`, `4:x:${end}`);

test('no dbt and no Rosetta: the descriptor says so and no integration is registered', () => {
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
  assert.equal(typeof handlers['neo4j:list-databases'], 'function');
  ['validate', 'test', 'query', 'extractSchema', 'sameTarget', 'nameHint', 'agentHint', 'dispose'].forEach((name) =>
    assert.equal(typeof registered[name], 'function', name),
  );
});

test('validate: host or URI, port and the password', async () => {
  await assert.rejects(m.validate({ host: ' ', password: 'p' }), /Host is required/);
  await assert.rejects(m.validate({ host: 'neo4j://h', password: 'p' }), /host name only/);
  await assert.rejects(m.validate({ host: 'h', port: 70000, password: 'p' }), /Port/);
  await assert.rejects(m.validate({ connectionString: 'http://h', password: 'p' }), /neo4j:\/\//);
  await assert.rejects(m.validate({ host: 'h', authType: 'password' }), /Password is required/);
  await m.validate({ host: 'h', authType: 'none' });
  await m.validate({ connectionString: 'neo4j+s://abc.databases.neo4j.io', password: 'p' });
  await m.validate({ connectionString: 'bolt+ssc://h:7688', password: 'p' });
});

test('the URI: neo4j:// or bolt:// from host and port, +s and +ssc for encryption; a URI is used as given, without a login', () => {
  assert.equal(m.uriFor({ host: 'h' }), 'neo4j://h:7687');
  assert.equal(m.uriFor({ host: 'h', port: 7688, directConnection: true }), 'bolt://h:7688');
  assert.equal(m.uriFor({ host: 'h', ssl: true }), 'neo4j+s://h:7687');
  assert.equal(m.uriFor({ host: 'h', ssl: true, trustServerCertificate: true, directConnection: true }), 'bolt+ssc://h:7687');
  assert.equal(m.uriFor({ host: 'h:7999', port: 1 }), 'neo4j://h:7999');
  assert.equal(m.uriFor({ host: '::1' }), 'neo4j://[::1]:7687');
  assert.equal(m.uriFor({ connectionString: 'neo4j+s://ada:pw@abc.databases.neo4j.io', host: 'ignored', ssl: false }), 'neo4j+s://abc.databases.neo4j.io');
  assert.deepEqual(m.authFor({ username: ' ada ', password: 'pw' }), { scheme: 'basic', principal: 'ada', credentials: 'pw' });
  assert.equal(m.authFor({ authType: 'password', password: 'pw' }).principal, 'neo4j');
  assert.equal(m.authFor({ authType: 'none' }), undefined);
});

test('values: integers exact, nodes, relationships and paths as JSON, temporal and spatial as text', () => {
  assert.equal(m.toCell(int(42)), 42);
  assert.equal(m.toCell(int('9007199254740993')), '9007199254740993');
  assert.equal(m.toCell(int('-9223372036854775808')), '-9223372036854775808');
  assert.equal(m.toCell(1.5), 1.5);
  assert.equal(m.toCell(NaN), 'NaN');
  assert.equal(m.toCell(null), null);
  const ada = node(1, ['Person'], { name: 'ada', born: int(1815), big: int('9007199254740993') });
  assert.equal(m.toCell(ada), '{"labels":["Person"],"properties":{"name":"ada","born":1815,"big":"9007199254740993"},"elementId":"4:x:1"}');
  const knows = rel(7, 'KNOWS', 1, 2, { since: int(2020) });
  assert.equal(
    m.toCell(knows),
    '{"type":"KNOWS","properties":{"since":2020},"elementId":"5:x:7","startNodeElementId":"4:x:1","endNodeElementId":"4:x:2"}',
  );
  const bob = node(2, ['Person'], { name: 'bob' });
  const path = new Path(ada, bob, [new PathSegment(ada, knows, bob)]);
  const asJson = JSON.parse(m.toCell(path));
  assert.equal(asJson.length, 1);
  assert.deepEqual(asJson.nodes.map((n) => n.properties.name), ['ada', 'bob']);
  assert.deepEqual(asJson.relationships.map((r) => r.type), ['KNOWS']);
  assert.equal(m.toCell(new neo4j.types.Date(2026, 1, 2)), '2026-01-02');
  assert.equal(m.toCell(new neo4j.types.DateTime(2026, 1, 2, 3, 4, 5, 0, 0)), '2026-01-02T03:04:05Z');
  assert.equal(m.toCell(new neo4j.types.LocalDateTime(2026, 1, 2, 3, 4, 5, 0)), '2026-01-02T03:04:05');
  assert.equal(m.toCell(new neo4j.types.Duration(0, 1, 7200, 0)), 'P1DT2H');
  assert.match(m.toCell(new Point(int(4326), 2, 1)), /^Point\{srid=4326, x=2(\.0)?, y=1(\.0)?\}$/);
  assert.equal(m.toCell(Int8Array.from([1, 2, 3])), 'AQID');
  assert.equal(m.toCell([int(1), 'a', [true]]), '[1,"a",[true]]');
  assert.equal(m.toCell({ at: new neo4j.types.Date(2026, 1, 2), n: int(3) }), '{"at":"2026-01-02","n":3}');
  assert.equal(m.cypherType(int(1)), 'INTEGER');
  assert.equal(m.cypherType(1.0), 'FLOAT');
  assert.equal(m.cypherType(ada), 'NODE');
  assert.equal(m.cypherType(new neo4j.types.DateTime(2026, 1, 2, 3, 4, 5, 0, 0)), 'ZONED DATETIME');
  assert.equal(m.cypherType({}), 'MAP');
});

test('rows: the result keys in order as columns, the most common type named', () => {
  const result = m.toTable(['name', 'born', 'n'], [
    { name: 'ada', born: int(1815), n: null },
    { name: 'bob', born: null, n: null },
  ]);
  assert.deepEqual(result.fields.map((f) => [f.name, f.dataTypeName]), [['name', 'STRING'], ['born', 'INTEGER'], ['n', 'NULL']]);
  assert.deepEqual(result.data, [{ name: 'ada', born: 1815, n: null }, { name: 'bob', born: null, n: null }]);
  assert.equal(result.rowCount, 2);
  assert.deepEqual(m.summaryRow(summary('w', { nodesCreated: 2, propertiesSet: 3 })).data, [{ queryType: 'write', nodesCreated: 2, propertiesSet: 3 }]);
  assert.deepEqual(m.summaryRow(summary('s', {}, 1)).data, [{ queryType: 'schema', systemUpdates: 1 }]);
  assert.deepEqual(m.summaryRow(summary('r')).data, [{ queryType: 'read', changes: 0 }]);
});

test('a script splits on ; outside strings, comments and brackets; :use lines stand alone', () => {
  assert.deepEqual(m.splitStatements('MATCH (n) RETURN n; RETURN 2;'), ['MATCH (n) RETURN n', 'RETURN 2']);
  assert.deepEqual(m.splitStatements("RETURN 'a;b' AS s; RETURN \"c;\" AS t // x;y\n; RETURN `odd;name`"), [
    "RETURN 'a;b' AS s",
    'RETURN "c;" AS t // x;y',
    'RETURN `odd;name`',
  ]);
  assert.deepEqual(m.splitStatements('/* a; b */ RETURN 1'), ['/* a; b */ RETURN 1']);
  assert.deepEqual(m.splitStatements("RETURN 'it\\'s;' AS s"), ["RETURN 'it\\'s;' AS s"]);
  assert.deepEqual(m.splitStatements(':use movies\nMATCH (n) RETURN n\n:use system;\nSHOW DATABASES'), [
    ':use movies',
    'MATCH (n) RETURN n',
    ':use system;',
    'SHOW DATABASES',
  ]);
  assert.deepEqual(m.splitStatements(':auto CALL { CREATE (:X) } IN TRANSACTIONS\n:param x => 1'), [':auto CALL { CREATE (:X) } IN TRANSACTIONS', ':param x => 1']);
  // A label on a line of its own is Cypher, not a command.
  assert.deepEqual(m.splitStatements('MATCH (n)\nSET n\n:Person'), ['MATCH (n)\nSET n\n:Person']);
  assert.deepEqual(m.splitStatements(' ;; // only a comment\n'), []);
});

test('the row cap: a LIMIT on a statement that ends in RETURN without one', () => {
  assert.equal(m.withRowCap('MATCH (n) RETURN n', 5), 'MATCH (n) RETURN n\nLIMIT 5');
  assert.equal(m.withRowCap('MATCH (n) RETURN n ORDER BY n.name // all of them', 5), 'MATCH (n) RETURN n ORDER BY n.name // all of them\nLIMIT 5');
  assert.equal(m.withRowCap('MATCH (n) RETURN n LIMIT 10', 5), 'MATCH (n) RETURN n LIMIT 10');
  assert.equal(m.withRowCap('MATCH (n) RETURN n.limit, n.return', 5), 'MATCH (n) RETURN n.limit, n.return\nLIMIT 5');
  assert.equal(m.withRowCap('MATCH (n) WITH n LIMIT 3 RETURN n', 5), 'MATCH (n) WITH n LIMIT 3 RETURN n\nLIMIT 5');
  assert.equal(m.withRowCap('CALL { MATCH (n) RETURN n LIMIT 2 } RETURN n', 5), 'CALL { MATCH (n) RETURN n LIMIT 2 } RETURN n\nLIMIT 5');
  assert.equal(m.withRowCap('RETURN 1 AS a UNION RETURN 2 AS a', 5), 'RETURN 1 AS a UNION RETURN 2 AS a');
  assert.equal(m.withRowCap('CALL db.labels()', 5), 'CALL db.labels()');
  assert.equal(m.withRowCap('CREATE (n:X)', 5), 'CREATE (n:X)');
  assert.equal(m.withRowCap("RETURN 'RETURN x LIMIT 1' AS s", 5), "RETURN 'RETURN x LIMIT 1' AS s\nLIMIT 5");
  assert.equal(m.withRowCap('MATCH (n) RETURN n', null), 'MATCH (n) RETURN n');
});

test('notebook cap: the wrapper is taken off and given as a row cap', () => {
  const wrap = (text) => `SELECT * FROM (\n${text}\n) AS rs_result LIMIT 100`;
  assert.deepEqual(m.studioPaging(wrap('MATCH (n) RETURN n;')), { text: 'MATCH (n) RETURN n', cap: 100 });
  assert.deepEqual(m.studioPaging('MATCH (n) RETURN n'), { text: 'MATCH (n) RETURN n', cap: null });
});

test('the Data tree\'s SQL becomes Cypher for labels and relationship types', () => {
  assert.deepEqual(m.fromTreeSql('SELECT *\nFROM nodes.Person\nLIMIT 100;'), { cypher: 'MATCH (n:`Person`)\nRETURN n LIMIT 100', flatten: true });
  assert.deepEqual(m.fromTreeSql('SELECT *\nFROM relationships.`ACTED IN`;'), { cypher: 'MATCH ()-[r:`ACTED IN`]->()\nRETURN r', flatten: true });
  assert.deepEqual(m.fromTreeSql('SELECT COUNT(*) AS total_rows\nFROM nodes.Person;'), { cypher: 'MATCH (n:`Person`)\nRETURN count(*) AS total_rows' });
  assert.deepEqual(m.fromTreeSql('SELECT\n  name,\n  `born year`\nFROM nodes.Person\nLIMIT 10;'), {
    cypher: 'MATCH (n:`Person`)\nRETURN n.`name` AS `name`, n.`born year` AS `born year` LIMIT 10',
  });
  assert.deepEqual(m.fromTreeSql('SELECT DISTINCT roles\nFROM relationships.ACTED_IN\nLIMIT 100;'), {
    cypher: 'MATCH ()-[r:`ACTED_IN`]->()\nRETURN DISTINCT r.`roles` AS `roles` LIMIT 100',
  });
  assert.deepEqual(m.fromTreeSql('SELECT\n  born,\n  COUNT(*) AS total_rows\nFROM nodes.Person\nGROUP BY born\nORDER BY total_rows DESC;'), {
    cypher: 'MATCH (n:`Person`)\nRETURN n.`born` AS `born`, count(*) AS total_rows\nORDER BY total_rows DESC',
  });
  assert.equal(m.fromTreeSql('SELECT * FROM public.orders'), null);
  assert.equal(m.fromTreeSql('MATCH (n) RETURN n'), null);
  assert.equal(m.fromTreeSql('SELECT a + 1 FROM nodes.Person'), null);
});

test('query: statements run in order in one session with the query id; the last result is shown', async () => {
  const driver = useDriver(
    fakeDriver((text) => {
      if (/^MATCH \(p:Person\)/.test(text)) return { keys: ['name', 'p'], rows: [['ada', node(1, ['Person'], { born: int(1815) })]] };
      if (/^CREATE/.test(text)) return { keys: [], rows: [], summary: summary('w', { nodesCreated: 1 }) };
      return { keys: [], rows: [] };
    }),
  );
  const created = await m.query(conn, "CREATE (:Person {name: 'ada'})");
  assert.deepEqual(created.data, [{ queryType: 'write', nodesCreated: 1 }]);
  const result = await m.query(conn, "CREATE (:Person {name: 'bob'});\nMATCH (p:Person) RETURN p.name AS name, p");
  assert.equal(result.success, true, result.error);
  assert.deepEqual(result.fields.map((f) => [f.name, f.dataTypeName]), [['name', 'STRING'], ['p', 'NODE']]);
  assert.deepEqual(result.data, [{ name: 'ada', p: '{"labels":["Person"],"properties":{"born":1815},"elementId":"4:x:1"}' }]);
  const [, first, second] = driver.calls;
  assert.equal(first.session, second.session);
  assert.equal(first.database, 'movies');
  assert.equal(first.mode, 'WRITE');
  assert.equal(first.config.metadata.app, 'rosetta-dbt-studio');
  assert.match(first.config.metadata.studioQueryId, /^rosetta-studio-/);
  assert.equal(first.config.metadata.studioQueryId, second.config.metadata.studioQueryId);
  assert.equal(second.session.closed, true);
  assert.equal(driver.made.uri, 'neo4j://h:7687');
  assert.equal(driver.made.auth.principal, 'neo4j');
});

test('query: the notebook cap becomes a LIMIT, and rows past 10,000 are discarded', async () => {
  const many = Array.from({ length: 10005 }, (_, n) => [int(n)]);
  const driver = useDriver(fakeDriver(() => ({ keys: ['x'], rows: many })));
  await m.query(conn, 'SELECT * FROM (\nUNWIND range(1, 10) AS x RETURN x\n) AS rs_result LIMIT 3');
  assert.equal(driver.calls[0].text, 'UNWIND range(1, 10) AS x RETURN x\nLIMIT 3');
  const capped = await m.query(conn, 'SELECT * FROM (\nCALL db.labels()\n) AS rs_result LIMIT 2');
  assert.equal(driver.calls[1].text, 'CALL db.labels()');
  assert.equal(capped.rowCount, 2);
  assert.equal(driver.calls[1].discarded, true);
  const all = await m.query(conn, 'UNWIND range(1, 20000) AS x RETURN x');
  assert.equal(driver.calls[2].text, 'UNWIND range(1, 20000) AS x RETURN x');
  assert.equal(all.rowCount, 10000);
  assert.equal(driver.calls[2].discarded, true);
});

test('query: :use switches the database; Browser commands and SQL read plainly', async () => {
  const driver = useDriver(
    fakeDriver((text) => {
      if (/^SELECT/.test(text)) throw Object.assign(new Error("Invalid input 'SELECT'"), { code: 'Neo.ClientError.Statement.SyntaxError' });
      return { keys: ['name'], rows: [['neo4j']] };
    }),
  );
  const result = await m.query(conn, ':use system\nSHOW DATABASES YIELD name');
  assert.deepEqual(result.data, [{ name: 'neo4j' }]);
  assert.equal(driver.calls[0].database, 'system');
  assert.deepEqual((await m.query(conn, ':use `my-db`')).data, [{ database: 'my-db' }]);
  const browser = await m.query(conn, ':param x => 1');
  assert.equal(browser.success, false);
  assert.match(browser.error, /Neo4j Browser command/);
  const sql = await m.query(conn, 'SELECT * FROM orders');
  assert.equal(sql.success, false);
  assert.match(sql.error, /Neo4j runs Cypher, not SQL.*Invalid input 'SELECT'/);
});

test('query: the Data tree\'s "select rows" shows nodes with their properties as columns', async () => {
  const driver = useDriver(
    fakeDriver(() => ({
      keys: ['n'],
      rows: [[node(1, ['Person'], { name: 'ada', born: int(1815) })], [node(2, ['Person'], { name: 'bob', city: 'X' })]],
    })),
  );
  const result = await m.query(conn, 'SELECT *\nFROM nodes.Person\nLIMIT 100;');
  assert.equal(driver.calls[0].text, 'MATCH (n:`Person`)\nRETURN n LIMIT 100');
  assert.deepEqual(result.fields.map((f) => f.name), ['elementId', 'name', 'born', 'city']);
  assert.deepEqual(result.data[1], { elementId: '4:x:2', name: 'bob', born: null, city: 'X' });
});

test('Stop answers at once and ends the server transaction with TERMINATE TRANSACTIONS', async () => {
  let release;
  const driver = useDriver(
    fakeDriver((text, params, call) => {
      if (/^UNWIND/.test(text)) return new Promise((resolve) => { release = resolve; });
      if (/^SHOW TRANSACTIONS YIELD/.test(text)) {
        assert.match(params.id, /^rosetta-studio-/);
        return { keys: ['transactionId'], rows: [['neo4j-transaction-42']] };
      }
      call.terminated = params.ids;
      return { keys: ['transactionId'], rows: [] };
    }),
  );
  let cancel;
  const running = m.query(conn, 'UNWIND range(1, 100000000) AS x RETURN count(x)', { onCancelable: (fn) => { cancel = fn; } });
  while (!release) await new Promise((resolve) => setTimeout(resolve, 2));
  const queryId = driver.calls[0].config.metadata.studioQueryId;
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  const show = driver.calls.find((c) => /^SHOW TRANSACTIONS/.test(c.text));
  assert.equal(show.params.id, queryId);
  assert.equal(show.database, 'movies');
  const terminate = driver.calls.find((c) => /^TERMINATE TRANSACTIONS \$ids/.test(c.text));
  assert.deepEqual(terminate.params.ids, ['neo4j-transaction-42']);
  assert.equal(driver.calls[0].session.closed, true);
  release({ keys: ['count(x)'], rows: [] });
});

test('Stop on Memgraph: its SHOW TRANSACTIONS columns, transactions ended by id', async () => {
  const id = 'rosetta-studio-abc';
  const driver = useDriver(
    fakeDriver((text) => {
      if (/^SHOW TRANSACTIONS YIELD/.test(text)) throw Object.assign(new Error('mismatched input'), { code: 'Memgraph.ClientError.MemgraphError.MemgraphError' });
      if (text === 'SHOW TRANSACTIONS') {
        return {
          keys: ['transaction_id', 'metadata'],
          rows: [['9223372036854775821', { studioQueryId: 'other' }], ['9223372036854775822', { studioQueryId: id }]],
        };
      }
      return { keys: [], rows: [] };
    }),
  );
  assert.equal(await m.terminateById(driver, { authType: 'none' }, '', id), 1);
  assert.equal(driver.calls[driver.calls.length - 1].text, 'TERMINATE TRANSACTIONS "9223372036854775822"');
});

test('the Data tree: labels and relationship types with property keys, keys from constraints, counts', async () => {
  const driver = useDriver(
    fakeDriver((text) => {
      if (/nodeTypeProperties/.test(text)) {
        return {
          keys: ['nodeType', 'nodeLabels', 'propertyName', 'propertyTypes', 'mandatory'],
          rows: [
            [':`Person`', ['Person'], 'name', ['String'], true],
            [':`Person`', ['Person'], 'born', ['Long'], false],
            [':`Person`:`Actor`', ['Person', 'Actor'], 'name', ['String'], true],
            [':`Person`:`Actor`', ['Person', 'Actor'], 'awards', ['StringArray'], true],
            [':`Empty`', ['Empty'], null, null, false],
          ],
        };
      }
      if (/relTypeProperties/.test(text)) {
        return {
          keys: ['relType', 'propertyName', 'propertyTypes', 'mandatory'],
          rows: [[':`ACTED_IN`', 'roles', ['StringArray'], true], [':`KNOWS`', null, null, false]],
        };
      }
      if (/^SHOW CONSTRAINTS/.test(text)) {
        return { keys: ['type', 'labelsOrTypes', 'properties'], rows: [['UNIQUENESS', ['Person'], ['name']], ['NODE_PROPERTY_EXISTENCE', ['Actor'], ['name']]] };
      }
      if (/RETURN count/.test(text)) return { keys: ['count(n)'], rows: [[int(/Person/.test(text) ? 133 : 2)]] };
      throw new Error(`unexpected ${text}`);
    }),
  );
  const { tables } = await m.extractSchema(conn);
  assert.deepEqual(tables.map((t) => [t.schema, t.name, t.type, t.rowCount]), [
    ['nodes', 'Actor', 'TABLE', 2],
    ['nodes', 'Empty', 'TABLE', 2],
    ['nodes', 'Person', 'TABLE', 133],
    ['relationships', 'ACTED_IN', 'TABLE', 2],
    ['relationships', 'KNOWS', 'TABLE', 2],
  ]);
  const person = tables.find((t) => t.name === 'Person');
  assert.deepEqual(
    person.columns.map((c) => [c.name, c.typeName, c.ordinalPosition, c.primaryKey, c.nullable]),
    [['awards', 'LIST<STRING>', 1, false, true], ['born', 'INTEGER', 2, false, true], ['name', 'STRING', 3, true, false]],
  );
  const actor = tables.find((t) => t.name === 'Actor');
  assert.deepEqual(actor.columns.map((c) => [c.name, c.nullable]), [['awards', false], ['name', false]]);
  assert.deepEqual(tables.find((t) => t.name === 'Empty').columns, []);
  assert.ok(driver.calls.every((c) => c.database === 'movies' && c.mode === 'READ'));
});

test('the Data tree without the schema procedures: labels from db.labels(), properties from a sample', async () => {
  useDriver(
    fakeDriver((text) => {
      if (/db\.schema/.test(text)) throw Object.assign(new Error('There is no procedure'), { code: 'Neo.ClientError.Procedure.ProcedureNotFound' });
      if (/db\.labels/.test(text)) return { keys: ['label'], rows: [['City']] };
      if (/db\.relationshipTypes/.test(text)) throw new Error('no such procedure');
      if (/RETURN DISTINCT type\(r\)/.test(text)) return { keys: ['type'], rows: [['ROAD']] };
      if (/MATCH \(n:`City`\) RETURN n LIMIT/.test(text)) {
        return { keys: ['n'], rows: [[node(1, ['City'], { name: 'A', pop: int(5) })], [node(2, ['City'], { name: 'B' })]] };
      }
      if (/MATCH \(\)-\[r:`ROAD`\]->\(\) RETURN r LIMIT/.test(text)) return { keys: ['r'], rows: [[rel(1, 'ROAD', 1, 2, { km: 1.5 })]] };
      if (/^SHOW CONSTRAINTS/.test(text)) throw new Error('no');
      if (/count/.test(text)) return { keys: ['c'], rows: [[int(2)]] };
      throw new Error(`unexpected ${text}`);
    }),
  );
  const { tables } = await m.extractSchema({ host: 'h', authType: 'none', directConnection: true });
  assert.deepEqual(
    tables.map((t) => [t.schema, t.name, t.columns.map((c) => `${c.name}:${c.typeName}${c.nullable ? '?' : ''}`)]),
    [['nodes', 'City', ['name:STRING', 'pop:INTEGER?']], ['relationships', 'ROAD', ['km:FLOAT']]],
  );
});

test('property types: Neo4j\'s names as Cypher types', () => {
  assert.equal(m.propertyTypeName(['String']), 'STRING');
  assert.equal(m.propertyTypeName(['Long', 'Double']), 'INTEGER | FLOAT');
  assert.equal(m.propertyTypeName(['DateTimeArray']), 'LIST<ZONED DATETIME>');
  assert.equal(m.propertyTypeName(['Int']), 'INTEGER');
  assert.equal(m.propertyTypeName(['STRING NOT NULL']), 'STRING');
  assert.equal(m.propertyTypeName([]), 'ANY');
  // Memgraph's spelling.
  assert.equal(m.propertyTypeName(['List[Any]']), 'LIST');
  assert.equal(m.propertyTypeName(['List[String]']), 'LIST<STRING>');
  assert.equal(m.propertyTypeName(['Map[Any]']), 'MAP');
  assert.equal(m.propertyTypeName(['Float', 'Bool']), 'FLOAT | BOOLEAN');
});

test('the database picker asks the system database and leaves system out', async () => {
  const driver = useDriver(fakeDriver(() => ({ keys: ['name'], rows: [['system'], ['zoo'], ['neo4j'], ['neo4j']] })));
  assert.deepEqual(await m.listDatabases(conn), ['neo4j', 'zoo']);
  assert.equal(driver.calls[0].database, 'system');
  assert.equal(driver.closed, true);
});

test('Test Connection runs RETURN 1 in the database, and errors read plainly', async () => {
  const driver = useDriver(fakeDriver(() => ({ keys: ['ok'], rows: [[int(1)]] })));
  assert.equal(await m.test(conn), true);
  assert.equal(driver.calls[0].text, 'RETURN 1 AS ok');
  assert.equal(driver.calls[0].database, 'movies');
  useDriver(fakeDriver(() => { throw Object.assign(new Error('The client is unauthorized due to authentication failure.'), { code: 'Neo.ClientError.Security.Unauthorized' }); }));
  await assert.rejects(m.test(conn), /Neo4j refused the sign-in/);
  const refused = Object.assign(new Error('Failed to connect to server'), { code: 'ServiceUnavailable', cause: { code: 'ECONNREFUSED', message: 'connect ECONNREFUSED 127.0.0.1:1' } });
  assert.match(m.messageOf(refused, { host: '127.0.0.1', port: 1 }), /Nothing answers at 127\.0\.0\.1:1\. Is Neo4j running/);
  assert.match(m.messageOf(new Error('getaddrinfo ENOTFOUND nope.example.net'), { host: 'nope.example.net' }), /host was not found: nope\.example\.net:7687/);
  assert.match(m.messageOf(new Error('Could not perform discovery. No routing servers available.'), { host: 'h' }), /Direct connection/);
  assert.doesNotMatch(m.messageOf(new Error('Could not perform discovery.'), { host: 'h', directConnection: true }), /Direct connection/);
  assert.match(m.messageOf(Object.assign(new Error('Database does not exist. Database name: \'nope\'.'), { code: 'Neo.ClientError.Database.DatabaseNotFound' }), {}), /List databases/);
});

test('the agent hint says Cypher, with examples; target and name hints', () => {
  assert.match(m.agentHint(), /Cypher, NOT SQL/);
  assert.match(m.agentHint(), /MATCH \(p:Person\)/);
  assert.match(m.agentHint(), /schema "nodes"/);
  assert.equal(m.sameTarget({ host: 'H', database: 'neo4j' }, { host: 'h', port: 7687, database: 'neo4j' }), true);
  assert.equal(m.sameTarget({ host: 'h', database: 'a' }, { host: 'h', database: 'b' }), false);
  assert.equal(m.sameTarget({ host: 'h' }, { host: 'h', directConnection: true }), false);
  assert.equal(m.nameHint({ host: 'h', database: 'movies' }), 'movies');
  assert.equal(m.nameHint({ connectionString: 'neo4j+s://abc.databases.neo4j.io' }), 'abc.databases.neo4j.io');
});
