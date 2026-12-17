// The main half against a stand-in for the mysql2 driver: what Studio is
// given, results, Stop with KILL, the Data tree and errors.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const extension = require('../main.js');
const {
  descriptor,
  toConfig,
  validate,
  query,
  extractSchema,
  listTables,
  sameTarget,
  nameHint,
  agentHint,
  uniqueNames,
  lastResult,
  toColumn,
  toCell,
  studioPaging,
  killStatement,
  quoteName,
  closeAllClients,
  clients,
  messageOf,
  setDriver,
  DATABASE,
} = extension.internals;

// ------------------------------------------------- a stand-in driver

// `answer(sql, options, connection)` gives [rows, fields] or throws. A
// statement 'WAIT' runs until `KILL <threadId>` names its connection (or the
// connection is destroyed); as Manticore does, a killed statement answers
// with the rows found so far and no error. With `kill: false` the server
// has no KILL (a syntax error).
const makeDriver = (answer, { kill = true } = {}) => {
  const created = [];
  let nextThread = 100;
  const createConnection = (config) => {
    const connection = {
      config,
      threadId: (nextThread += 1),
      ended: false,
      destroyed: false,
      statements: [],
      listeners: {},
      on(event, fn) {
        connection.listeners[event] = fn;
        return connection;
      },
      connect(callback) {
        setImmediate(() => {
          if (config.host === 'unreachable') {
            callback(Object.assign(new Error('connect ECONNREFUSED unreachable:9306'), { code: 'ECONNREFUSED', fatal: true }));
          } else callback(null);
        });
      },
      query(options, callback) {
        connection.statements.push(options);
        const { sql } = options;
        if (sql === 'WAIT') {
          connection.current = () => callback(null, [['partial']], [{ name: 'n', columnType: 8 }]);
          return;
        }
        setImmediate(() => {
          const killing = /^KILL (\d+)$/.exec(sql);
          if (killing) {
            if (!kill) {
              callback(Object.assign(new Error("P01: syntax error, unexpected identifier near 'KILL'"), { errno: 1064 }));
              return;
            }
            const target = created.find((c) => c.threadId === Number(killing[1]));
            if (!target) {
              callback(Object.assign(new Error(`Unknown connection id: ${killing[1]}`), { errno: 1064 }));
              return;
            }
            target.killedBy = connection;
            if (target.current) {
              const done = target.current;
              target.current = null;
              setImmediate(done);
            }
            callback(null, { affectedRows: 1 }, undefined);
            return;
          }
          try {
            const [rows, fields] = answer(sql, options, connection);
            callback(null, rows, fields);
          } catch (error) {
            callback(error);
          }
        });
      },
      end(callback) {
        connection.ended = true;
        if (callback) setImmediate(callback);
      },
      destroy() {
        connection.ended = true;
        connection.destroyed = true;
        // mysql2 ends a running query without an error when its connection
        // is destroyed.
        if (connection.current) {
          const done = connection.current;
          connection.current = null;
          setImmediate(() => done.call(null));
        }
      },
    };
    created.push(connection);
    return connection;
  };
  return { createConnection, created, Types: { 3: 'LONG', 8: 'LONGLONG', 253: 'VAR_STRING' } };
};

const field = (name, columnType = 253) => ({ name, columnType });

const conn = (extra) => ({
  type: 'manticore',
  name: 'search',
  host: 'search.example.com',
  port: 9306,
  username: '',
  password: '',
  ssl: false,
  trustServerCertificate: false,
  ...extra,
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 20));

test.afterEach(async () => {
  await closeAllClients();
});

// --------------------------------------------------------- activation

test('registers one connection without a dbt profile, and the table list', async () => {
  const registered = [];
  const handlers = {};
  extension.activate({
    connections: { register: (connection) => registered.push(connection) },
    ipc: { handle: (channel, fn) => { handlers[channel] = fn; } },
    log: { info() {} },
  });
  assert.equal(registered.length, 1);
  const [connection] = registered;
  assert.equal(connection.descriptor.type, 'manticore');
  assert.equal(connection.descriptor.displayName, 'Manticore Search');
  assert.equal(connection.descriptor.capabilities.dbt, false);
  assert.equal(connection.descriptor.lineageDialect, 'mysql');
  assert.deepEqual(connection.descriptor.sql.rules, { quote: 'backtick', folding: 'lower', limit: 'limit' });
  assert.deepEqual(connection.integrations, {});
  ['validate', 'test', 'query', 'extractSchema', 'sameTarget', 'nameHint', 'agentHint', 'dispose'].forEach(
    (name) => assert.equal(typeof connection[name], 'function', name),
  );

  setDriver(makeDriver(() => [[{ Table: 'products', Type: 'rt' }, { Table: 'alerts', Type: 'percolate' }], [field('Table'), field('Type')]]));
  assert.deepEqual(await handlers['manticore:list-tables']({}, conn()), {
    ok: true,
    items: [{ name: 'products', kind: 'rt' }, { name: 'alerts', kind: 'percolate' }],
  });
  assert.deepEqual(await handlers['manticore:list-tables']({}, conn({ host: '' })), { ok: false, error: 'Host is required' });
  assert.deepEqual(await handlers['manticore:list-tables']({}, undefined), { ok: false, error: 'Host is required' });
});

test('the bundled driver loads and has what the extension uses', () => {
  const mysql = require(path.join(__dirname, '..', 'vendor', 'mysql2.js'));
  assert.equal(typeof mysql.createConnection, 'function');
  const connection = mysql.createConnection({ ...toConfig(conn({ host: '127.0.0.1', port: 1 })) });
  ['connect', 'query', 'end', 'destroy', 'on'].forEach((name) => assert.equal(typeof connection[name], 'function', name));
  connection.on('error', () => {});
  connection.destroy();
});

// ----------------------------------------------------------- validate

test('validate asks for the host and a port in range; the user may be empty', async () => {
  await validate(conn());
  await validate(conn({ port: '' }));
  await validate(conn({ username: 'reader', password: 'pw' }));
  await assert.rejects(validate(conn({ host: ' ' })), /Host is required/);
  await assert.rejects(validate(conn({ port: 0 })), /between 1 and 65535/);
  await assert.rejects(validate(conn({ port: 'abc' })), /between 1 and 65535/);
  await assert.rejects(validate(conn({ port: 70000 })), /between 1 and 65535/);
});

test('driver settings: always the Manticore database, big integers as text', () => {
  const config = toConfig(conn({ host: ' search.example.com ', username: ' reader ', database: 'ignored' }));
  assert.equal(config.host, 'search.example.com');
  assert.equal(config.port, 9306);
  assert.equal(config.user, 'reader');
  // Manticore refuses a sign-in without a database, and has only this one.
  assert.equal(config.database, 'Manticore');
  assert.equal(DATABASE, 'Manticore');
  assert.equal(config.dateStrings, true);
  assert.equal(config.bigNumberStrings, true);
  assert.equal(config.supportBigNumbers, true);
  assert.equal(config.multipleStatements, true);
  assert.equal(config.ssl, undefined);
  assert.equal(toConfig(conn({ port: '' })).port, 9306);
  assert.equal(toConfig(conn({ username: undefined })).user, '');
  assert.deepEqual(toConfig(conn({ ssl: true })).ssl, { rejectUnauthorized: true });
  assert.deepEqual(toConfig(conn({ ssl: true, trustServerCertificate: true })).ssl, { rejectUnauthorized: false });
});

// ------------------------------------------------------------- queries

test('a result set comes back as rows, with repeated columns kept', async () => {
  setDriver(
    makeDriver((sql) => {
      assert.equal(sql, "SELECT id, title, WEIGHT(), WEIGHT() FROM products WHERE MATCH('lamp')");
      return [
        [['9007199254740993', 'Desk lamp', 1500, 1500], ['2', 'Floor lamp', 1319, 1319]],
        [field('id', 8), field('title'), field('weight()', 3), field('weight()', 3)],
      ];
    }),
  );
  const result = await query(conn(), "SELECT id, title, WEIGHT(), WEIGHT() FROM products WHERE MATCH('lamp')", {});
  assert.equal(result.success, true);
  assert.equal(result.rowCount, 2);
  assert.deepEqual(result.fields, [
    { name: 'id', type: 8 },
    { name: 'title', type: 253 },
    { name: 'weight()', type: 3 },
    { name: 'weight()_2', type: 3 },
  ]);
  assert.deepEqual(result.data[0], { id: '9007199254740993', title: 'Desk lamp', 'weight()': 1500, 'weight()_2': 1500 });
});

test('several result sets (statements or FACET) show the last; a command its affected rows', async () => {
  setDriver(
    makeDriver((sql) => {
      if (sql.startsWith('INSERT')) return [{ affectedRows: 3 }, undefined];
      return [
        [[['1', 'a']], [['total', '1']]],
        [[field('id', 8), field('title')], [field('Variable_name'), field('Value')]],
      ];
    }),
  );
  const several = await query(conn(), 'SELECT id, title FROM products; SHOW META', {});
  assert.deepEqual(several.data, [{ Variable_name: 'total', Value: '1' }]);
  const insert = await query(conn(), "INSERT INTO products (id, title) VALUES (1, 'a'), (2, 'b'), (3, 'c')", {});
  assert.deepEqual(insert, { success: true, data: [], fields: [], rowCount: 3 });
});

test('queries share one connection per setting; the test opens its own', async () => {
  const driver = makeDriver(() => [[[1]], [field('ok', 3)]]);
  setDriver(driver);
  await query(conn(), 'SELECT 1', {});
  await query(conn({ name: 'renamed' }), 'SELECT 2', {});
  assert.equal(driver.created.length, 1);
  assert.equal(clients.size, 1);
  await query(conn({ port: 19306 }), 'SELECT 3', {});
  assert.equal(driver.created.length, 2);

  setDriver(makeDriver(() => [[{ ok: 1 }], [field('ok', 3)]]));
  assert.equal(await extension.internals.test(conn()), true);

  await closeAllClients();
  assert.equal(clients.size, 0);
  assert.equal(driver.created[0].ended, true);
});

test('a connection the server drops is not reused', async () => {
  const driver = makeDriver(() => [[[1]], [field('a')]]);
  setDriver(driver);
  await query(conn(), 'SELECT 1', {});
  driver.created[0].listeners.end();
  assert.equal(clients.size, 0);
  await query(conn(), 'SELECT 1', {});
  assert.equal(driver.created.length, 2);
});

// ---------------------------------------------------------------- Stop

test('Stop sends KILL <connection id> from a second connection; the killed connection is not reused', async () => {
  const driver = makeDriver(() => [[[42]], [field('answer')]]);
  setDriver(driver);
  let cancel;
  const running = query(conn(), 'WAIT', { onCancelable: (fn) => { cancel = fn; } });
  await tick();
  assert.equal(typeof cancel, 'function');
  await cancel();
  // Manticore answers a killed statement with partial rows and no error.
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  const [first, killer] = driver.created;
  assert.equal(killer.config.database, 'Manticore');
  assert.deepEqual(killer.statements.map((s) => s.sql), [`KILL ${first.threadId}`]);
  assert.equal(killer.ended, true);
  assert.equal(first.killedBy, killer);
  // A late KILL would cut short the next statement, so the connection is
  // closed and the next query opens a new one.
  assert.equal(first.ended, true);
  assert.equal(first.destroyed, false);
  assert.equal(clients.size, 0);
  assert.equal((await query(conn(), 'SELECT 42', { onCancelable() {} })).data[0].answer, 42);
  assert.equal(driver.created.length, 3);
});

test('without KILL (an older server), Stop closes the connection; the next query opens a new one', async () => {
  const driver = makeDriver(() => [[[1]], [field('a')]], { kill: false });
  setDriver(driver);
  let cancel;
  const running = query(conn(), 'WAIT', { onCancelable: (fn) => { cancel = fn; } });
  await tick();
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  assert.equal(driver.created[0].destroyed, true);
  assert.equal(clients.size, 0);
  assert.equal((await query(conn(), 'SELECT 1', {})).success, true);
});

test('a query that ends normally keeps its connection; a late Stop sends no KILL', async () => {
  const driver = makeDriver(() => [[[1]], [field('a')]]);
  setDriver(driver);
  let late;
  await query(conn(), 'SELECT 1', { onCancelable: (fn) => { late = fn; } });
  // Manticore keeps a KILL that reaches an idle connection for its next
  // statement, so Stop after the answer does nothing.
  await late();
  await query(conn(), 'SELECT 1');
  assert.equal(driver.created.length, 1);
  assert.deepEqual(driver.created[0].statements.map((s) => s.sql), ['SELECT 1', 'SELECT 1']);
  assert.equal(driver.created[0].ended, false);
});

test('KILL takes the connection id as a number; names are quoted with backticks', () => {
  assert.equal(killStatement(17), 'KILL 17');
  assert.equal(killStatement('17'), 'KILL 17');
  assert.equal(quoteName('a`b'), '`a``b`');
});

// -------------------------------------------------------------- errors

test("errors come back with Manticore's message, network errors in plain words", async () => {
  setDriver(
    makeDriver(() => {
      throw Object.assign(new Error("unknown local table(s) 'nope' in search request"), {
        errno: 1064,
        sqlMessage: "unknown local table(s) 'nope' in search request",
      });
    }),
  );
  assert.deepEqual(await query(conn(), 'SELECT * FROM nope', {}), {
    success: false,
    error: "unknown local table(s) 'nope' in search request",
  });
  assert.equal(
    messageOf(Object.assign(new Error('x'), { code: 'ECONNREFUSED', address: '127.0.0.1', port: 9306 })),
    'Nothing answers at 127.0.0.1:9306. Is Manticore Search running, with its SQL port (9306 by default) open?',
  );
  assert.equal(messageOf(Object.assign(new Error('x'), { code: 'ENOTFOUND', hostname: 'nohost' })), 'The host nohost was not found');
  assert.equal(
    messageOf(Object.assign(new Error('Connection lost: The server closed the connection.'), { code: 'PROTOCOL_CONNECTION_LOST' }), conn({ port: 9308 })),
    "Port 9308 is Manticore's HTTP (JSON API) port. Studio uses the MySQL protocol: 9306 by default.",
  );
  assert.match(
    messageOf(Object.assign(new Error('denied'), { errno: 1045, sqlMessage: "Access denied for user 'reader'" }), conn()),
    /Check the user and password/,
  );
  assert.equal(messageOf(null), 'Unknown error');
  await assert.rejects(extension.internals.test(conn({ host: 'unreachable' })), /Nothing answers/);
});

// ------------------------------------------------------------ Data tree

const describeRows = {
  products: [
    { Field: 'id', Type: 'bigint', Properties: '' },
    { Field: 'title', Type: 'text', Properties: 'indexed stored' },
    { Field: 'brand', Type: 'string', Properties: 'indexed attribute' },
    { Field: 'price', Type: 'float', Properties: '' },
    { Field: 'tags', Type: 'mva', Properties: '' },
    { Field: 'emb', Type: 'float_vector', Properties: 'knn' },
  ],
  alerts: [
    { Field: 'id', Type: 'bigint', Properties: '' },
    { Field: 'query', Type: 'string', Properties: '' },
    { Field: 'tags', Type: 'string', Properties: '' },
    { Field: 'filters', Type: 'string', Properties: '' },
  ],
  everything: [{ Agent: 'products', Type: 'local' }],
  remote_only: [{ Agent: '10.0.0.7:9312:products', Type: 'remote' }],
};

const schemaDriver = () =>
  makeDriver((sql) => {
    if (sql === 'SHOW TABLES') {
      return [
        [
          { Table: 'alerts', Type: 'percolate' },
          { Table: 'everything', Type: 'distributed' },
          { Table: 'products', Type: 'rt' },
          { Table: 'remote_only', Type: 'distributed' },
          { Table: 'broken', Type: 'template' },
        ],
        [field('Table'), field('Type')],
      ];
    }
    const described = /^DESCRIBE `([^`]+)`$/.exec(sql);
    if (described) {
      const rows = describeRows[described[1]];
      if (!rows) throw new Error(`no such table '${described[1]}'`);
      return [rows, [field('Field'), field('Type'), field('Properties')]];
    }
    if (sql === 'SELECT * FROM `remote_only` LIMIT 0') return [[], [field('id', 8), field('title', 253), field('price', 3)]];
    throw new Error(`unexpected: ${sql}`);
  });

test('the Data tree lists every table under the Manticore database, with DESCRIBE columns', async () => {
  setDriver(schemaDriver());
  const { tables } = await extractSchema(conn());
  assert.deepEqual(tables.map((t) => [t.schema, t.name, t.type, t.columns.length]), [
    ['Manticore', 'alerts', 'TABLE', 4],
    ['Manticore', 'everything', 'TABLE', 6],
    ['Manticore', 'products', 'TABLE', 6],
    ['Manticore', 'remote_only', 'TABLE', 3],
    ['Manticore', 'broken', 'TABLE', 0],
  ]);
  const products = Object.fromEntries(tables[2].columns.map((c) => [c.name, c]));
  assert.equal(products.id.typeName, 'bigint');
  assert.equal(products.id.primaryKey, true);
  assert.equal(products.id.primaryKeySequenceId, 1);
  assert.equal(products.id.nullable, false);
  assert.equal(products.title.typeName, 'text (indexed stored)');
  assert.deepEqual(products.title.columnProperties, [{ key: 'properties', value: 'indexed stored' }]);
  assert.equal(products.title.primaryKey, false);
  assert.equal(products.brand.typeName, 'string (indexed attribute)');
  assert.equal(products.emb.typeName, 'float_vector (knn)');
  assert.deepEqual(products.price.columnProperties, []);
  assert.deepEqual(tables[2].columns.map((c) => c.ordinalPosition), [1, 2, 3, 4, 5, 6]);
  // A percolate table shows its stored queries' columns, as SELECT does.
  assert.deepEqual(tables[0].columns.map((c) => c.name), ['id', 'query', 'tags', 'filters']);
  // A distributed table shows its first local table's columns, or, with
  // remote agents only, the wire types of an empty SELECT.
  assert.deepEqual(tables[1].columns.map((c) => c.typeName), tables[2].columns.map((c) => c.typeName));
  assert.deepEqual(tables[3].columns.map((c) => [c.name, c.typeName]), [['id', 'longlong'], ['title', 'var_string'], ['price', 'long']]);
});

test('column labels', () => {
  assert.equal(toColumn({ Field: 'id', Type: 'bigint', Properties: '' }, 0).primaryKey, true);
  // Only the first column called id is the document id.
  assert.equal(toColumn({ Field: 'id', Type: 'bigint', Properties: '' }, 3).primaryKey, false);
  assert.equal(toColumn({ Field: 'meta', Type: 'JSON' }, 1).typeName, 'json');
  assert.equal(toColumn({ Field: 'meta', Type: 'json', Properties: '  ' }, 1).typeName, 'json');
});

test('the table list opens its own connection and shows each kind', async () => {
  const driver = makeDriver(() => [[{ Table: 'a', Type: 'plain' }], [field('Table'), field('Type')]]);
  setDriver(driver);
  assert.deepEqual(await listTables(conn()), [{ name: 'a', kind: 'plain' }]);
  assert.equal(driver.created[0].config.database, 'Manticore');
  assert.equal(driver.created[0].statements[0].sql, 'SHOW TABLES');
  assert.equal(driver.created[0].ended, true);
  setDriver(makeDriver(() => [[], []]));
  await assert.rejects(listTables(conn({ host: 'unreachable' })), /Nothing answers/);
});

// ------------------------------------------------------------ helpers

test('helpers', () => {
  assert.deepEqual(uniqueNames([{ name: 'a' }, { name: 'a' }, { name: 'a' }, {}]), ['a', 'a_2', 'a_3', 'column4']);
  assert.deepEqual(lastResult([[1]], [field('a')]), { rows: [[1]], fields: [field('a')] });
  assert.equal(toCell(null), null);
  assert.equal(toCell(Buffer.from([1, 171])), '0x01AB');
  assert.equal(toCell({ a: 1 }), '{"a":1}');
  assert.equal(toCell(new Date('2024-01-01T00:00:00Z')), '2024-01-01T00:00:00.000Z');
  assert.equal(sameTarget(conn(), conn({ host: 'SEARCH.example.com', port: '9306', name: 'x' })), true);
  assert.equal(sameTarget(conn({ port: '' }), conn()), true);
  assert.equal(sameTarget(conn(), conn({ port: 19306 })), false);
  assert.equal(sameTarget(conn(), conn({ host: 'other' })), false);
  assert.equal(nameHint(conn()), 'search.example.com');
  assert.equal(descriptor.sql.rules.quote, 'backtick');
});

test('the assistant hint explains MATCH, the 20-row default, max_matches and the table kinds', () => {
  const hint = agentHint();
  assert.match(hint, /Manticore Search/);
  assert.match(hint, /MATCH\('/);
  assert.match(hint, /20 rows/);
  assert.match(hint, /max_matches/);
  assert.match(hint, /percolate/);
  assert.match(hint, /distributed/);
  assert.match(hint, /FACET/);
  assert.match(hint, /no CTEs/);
  assert.match(hint, /backticks/);
});

// ------------------------------------------------------------ notebooks

test("notebooks: Studio's row cap becomes the query's own LIMIT, with max_matches above 1000", () => {
  const wrap = (q, n = 500) => `SELECT * FROM (\n${q}\n) AS rs_result LIMIT ${n}`;
  assert.equal(studioPaging(wrap('SELECT a FROM t ORDER BY a DESC')), 'SELECT a FROM t ORDER BY a DESC\nLIMIT 500');
  assert.equal(studioPaging(wrap('SELECT a FROM t;  ')), 'SELECT a FROM t\nLIMIT 500');
  assert.equal(studioPaging(wrap('SELECT a FROM t -- note')), 'SELECT a FROM t -- note\nLIMIT 500');
  // Studio asks for 100 001 rows: more than Manticore's default max_matches.
  assert.equal(studioPaging(wrap('SELECT a FROM t', 100001)), 'SELECT a FROM t\nLIMIT 100001 OPTION max_matches=100001');
  // The LIMIT goes before OPTION and FACET; max_matches joins the options.
  assert.equal(
    studioPaging(wrap("SELECT id FROM t WHERE MATCH('x') OPTION ranker=bm25", 100001)),
    "SELECT id FROM t WHERE MATCH('x')\nLIMIT 100001\nOPTION max_matches=100001, ranker=bm25",
  );
  assert.equal(
    studioPaging(wrap('SELECT id FROM t OPTION max_matches=50', 100001)),
    'SELECT id FROM t\nLIMIT 100001\nOPTION max_matches=50',
  );
  assert.equal(studioPaging(wrap('SELECT * FROM t FACET brand FACET price', 300)), 'SELECT * FROM t\nLIMIT 300\nFACET brand FACET price');
  assert.equal(
    studioPaging(wrap('SELECT * FROM t FACET brand', 5000)),
    'SELECT * FROM t\nLIMIT 5000 OPTION max_matches=5000\nFACET brand',
  );
  // A query that limits itself runs as written (Manticore cannot read the wrapper).
  assert.equal(studioPaging(wrap('SELECT a FROM t LIMIT 2')), 'SELECT a FROM t LIMIT 2');
  // LIMIT, OPTION and FACET in a string, a backtick name, a comment or a subquery are not the query's own.
  assert.equal(
    studioPaging(wrap("SELECT `limit`, 'LIMIT OPTION' AS s FROM t WHERE MATCH('facet') # LIMIT")),
    "SELECT `limit`, 'LIMIT OPTION' AS s FROM t WHERE MATCH('facet') # LIMIT\nLIMIT 500",
  );
  assert.equal(studioPaging('SELECT a FROM t'), 'SELECT a FROM t');
  assert.equal(studioPaging(undefined), undefined);
});

test('notebooks: SHOW, DESCRIBE, CALL and the rest run unwrapped', () => {
  const wrap = (q) => `SELECT * FROM (\n${q}\n) AS rs_result LIMIT 5`;
  assert.equal(studioPaging(wrap('SHOW TABLES;')), 'SHOW TABLES');
  assert.equal(studioPaging(wrap('DESCRIBE products')), 'DESCRIBE products');
  assert.equal(studioPaging(wrap("CALL PQ('alerts', 'a new lamp')")), "CALL PQ('alerts', 'a new lamp')");
  assert.equal(studioPaging(wrap('WITH x AS (SELECT 1) SELECT * FROM x')), 'WITH x AS (SELECT 1) SELECT * FROM x');
});

test('deactivate closes every connection', async () => {
  const driver = makeDriver(() => [[[1]], [field('a')]]);
  setDriver(driver);
  await query(conn(), 'SELECT 1', {});
  await extension.deactivate();
  assert.equal(clients.size, 0);
  assert.equal(driver.created[0].ended, true);
});
