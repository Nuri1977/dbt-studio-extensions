// The main half: what Studio is given, the Thrift calls (against a stand-in
// HeavyDB server that answers with the generated processor), values and
// types, statements and the row cap, Stop and the query timeout, errors and
// the Data tree.
const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');

const extension = require('../main.js');
const { start, fail, col, result } = require('./fakeHeavy.js');

const {
  descriptor,
  hooks,
  validate,
  test: testConnection,
  query,
  extractSchema,
  listDatabases,
  toResult,
  typeLabel,
  integerOf,
  timestampText,
  splitStatements,
  uniqueNames,
  cleanMessage,
  messageOf,
  sameTarget,
  nameHint,
  agentHint,
  studioPaging,
  MAX_ROWS,
} = extension.internals;

const conn = (port, extra) => ({
  type: 'heavyai',
  name: 'demo',
  host: '127.0.0.1',
  port,
  database: 'heavyai',
  username: 'admin',
  password: 'HyperInteractive',
  ...extra,
});

const one = result([col('EXPR$0', 1)], [{ data: { int_col: [1] }, nulls: [false] }]);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A server that signs in with any login and counts sessions.
const basic = (extra = {}) => {
  let sessions = 0;
  return {
    connect: async (user, password, database) => {
      if (password === 'wrong') throw fail('Authentication failure');
      if (database === 'nope') throw fail('Database name nope does not exist.');
      sessions += 1;
      return `session-${sessions}`;
    },
    disconnect: async () => {},
    sql_execute: async () => one,
    ...extra,
  };
};

test('the descriptor: HEAVY.AI, no dbt, double quotes, names as written', () => {
  assert.equal(descriptor.type, 'heavyai');
  assert.equal(descriptor.displayName, 'HEAVY.AI');
  assert.deepEqual(descriptor.capabilities, { dbt: false });
  assert.deepEqual(descriptor.sql.rules, { quote: 'double', folding: 'none', limit: 'limit' });
  assert.ok(descriptor.aliases.includes('omnisci'));
});

test('activate registers the connection and the database picker, nothing else', () => {
  const registered = [];
  const handlers = new Map();
  const logs = [];
  extension.activate({
    connections: { register: (item) => registered.push(item) },
    ipc: { handle: (channel, handler) => handlers.set(channel, handler) },
    log: { info: (text) => logs.push(text) },
  });
  assert.equal(registered.length, 1);
  const def = registered[0];
  assert.equal(def.descriptor, descriptor);
  ['validate', 'test', 'query', 'extractSchema', 'sameTarget', 'nameHint', 'agentHint'].forEach((key) =>
    assert.equal(typeof def[key], 'function', key),
  );
  assert.deepEqual(def.integrations, {});
  assert.deepEqual([...handlers.keys()], ['heavyai:list-databases']);
  assert.equal(logs.length, 1);
});

test('validate: host without scheme, port and query timeout', async () => {
  await assert.rejects(validate({}), /Host is required/);
  await assert.rejects(validate({ host: 'http://h' }), /host name only/);
  await assert.rejects(validate({ host: 'h', port: 70000 }), /Port must be/);
  await assert.rejects(validate({ host: 'h', port: 'x' }), /Port must be/);
  await assert.rejects(validate({ host: 'h', queryTimeout: '1.5' }), /whole number of seconds/);
  await validate({ host: 'h' });
  await validate({ host: 'h', port: '', database: '', queryTimeout: '' });
  await validate({ host: 'h', port: 6278, queryTimeout: 0 });
});

test('splitStatements keeps semicolons in strings, names and comments', () => {
  assert.deepEqual(splitStatements("SELECT 'a;b' AS \"x;y\"; -- c;\nSELECT 2;"), ["SELECT 'a;b' AS \"x;y\"", '-- c;\nSELECT 2']);
  assert.deepEqual(splitStatements('  ;  -- only a comment\n; /* x; */ '), []);
  assert.deepEqual(splitStatements("SELECT 'it''s'; SELECT 3"), ["SELECT 'it''s'", 'SELECT 3']);
});

test("studioPaging puts the notebook's row cap on the query itself", () => {
  const wrap = (sql) => `SELECT * FROM (\n${sql}\n) AS rs_result LIMIT 500`;
  assert.equal(studioPaging(wrap('SELECT * FROM t ORDER BY a;')), 'SELECT * FROM t ORDER BY a\nLIMIT 500');
  assert.equal(studioPaging(wrap('SELECT * FROM t -- note')), 'SELECT * FROM t -- note\nLIMIT 500');
  assert.equal(studioPaging(wrap('SELECT * FROM t LIMIT 5')), wrap('SELECT * FROM t LIMIT 5'));
  assert.equal(studioPaging(wrap('SELECT * FROM (SELECT * FROM t LIMIT 5) s')), 'SELECT * FROM (SELECT * FROM t LIMIT 5) s\nLIMIT 500');
  assert.equal(studioPaging('SELECT 1'), 'SELECT 1');
});

test('uniqueNames and cleanMessage', () => {
  assert.deepEqual(uniqueNames(['a', 'a', '', 'b', 'a']), ['a', 'a_2', 'column3', 'b', 'a_3']);
  assert.equal(
    cleanMessage('SQL Error: Encountered "one" at line 1, column 13.\nWas expecting one of:\n    <IDENTIFIER> ...\n'),
    'SQL Error: Encountered "one" at line 1, column 13.',
  );
  assert.equal(cleanMessage(''), 'Unknown error');
});

test('typeLabel writes the DDL type', () => {
  assert.equal(typeLabel({ type: 1 }), 'INTEGER');
  assert.equal(typeLabel({ type: 17 }), 'TINYINT');
  assert.equal(typeLabel({ type: 4, precision: 10, scale: 2 }), 'DECIMAL(10,2)');
  assert.equal(typeLabel({ type: 8, precision: 0 }), 'TIMESTAMP');
  assert.equal(typeLabel({ type: 8, precision: 6 }), 'TIMESTAMP(6)');
  assert.equal(typeLabel({ type: 6, encoding: 4 }), 'TEXT');
  assert.equal(typeLabel({ type: 6, encoding: 0 }), 'TEXT ENCODING NONE');
  assert.equal(typeLabel({ type: 13, scale: 4326 }), 'GEOMETRY(POINT, 4326)');
  assert.equal(typeLabel({ type: 16, scale: 0 }), 'MULTIPOLYGON');
  assert.equal(typeLabel({ type: 21, scale: 4326 }), 'GEOMETRY(MULTIPOINT, 4326)');
  assert.equal(typeLabel({ type: 1, is_array: true }), 'INTEGER[]');
  assert.equal(typeLabel({ type: 99 }), 'TYPE_99');
  assert.equal(typeLabel(null), '');
});

test('integers stay exact and timestamps keep their precision', () => {
  assert.equal(integerOf(42), 42);
  assert.equal(integerOf('9007199254740993'), '9007199254740993');
  assert.equal(integerOf('-9223372036854775808'), '-9223372036854775808');
  assert.equal(timestampText(1704190272, 0), '2024-01-02 10:11:12');
  assert.equal(timestampText('1704190272123', 3), '2024-01-02 10:11:12.123');
  assert.equal(timestampText('1704190272000001', 6), '2024-01-02 10:11:12.000001');
  assert.equal(timestampText('1704190272000000005', 9), '2024-01-02 10:11:12.000000005');
  assert.equal(timestampText(-1, 0), '1969-12-31 23:59:59');
  assert.equal(timestampText('-1', 3), '1969-12-31 23:59:59.999');
});

test('toResult reads columns of every type, nulls and arrays', () => {
  const answer = {
    row_set: {
      row_desc: [
        col('id', 1),
        col('big', 2),
        col('name', 6, { encoding: 4 }),
        col('signup', 9),
        col('ts', 8, { precision: 3 }),
        col('tm', 7),
        col('score', 5),
        col('amount', 4, { precision: 10, scale: 2 }),
        col('flag', 10),
        col('tags', 1, { is_array: true }),
        col('pt', 13, { scale: 4326 }),
      ],
      rows: [],
      columns: [
        { data: { int_col: [1, 2] }, nulls: [false, false] },
        { data: { int_col: ['9007199254740993', 0] }, nulls: [false, true] },
        { data: { str_col: ['Ana', ''] }, nulls: [false, true] },
        { data: { int_col: [1704153600, 0] }, nulls: [false, true] },
        { data: { int_col: ['1704190272123', 0] }, nulls: [false, true] },
        { data: { int_col: [36672, 0] }, nulls: [false, true] },
        { data: { real_col: [9.5, 0] }, nulls: [false, true] },
        { data: { real_col: [12.5, 0] }, nulls: [false, true] },
        { data: { int_col: [1, 0] }, nulls: [false, false] },
        {
          data: { arr_col: [{ data: { int_col: [1, 2, 0] }, nulls: [false, false, true] }, { data: {}, nulls: [] }] },
          nulls: [false, true],
        },
        { data: { str_col: ['POINT (21.4 41.99)', ''] }, nulls: [false, true] },
      ],
      is_columnar: true,
    },
  };
  const { columns, rows } = toResult(answer);
  assert.deepEqual(
    columns.map((c) => c.type),
    ['INTEGER', 'BIGINT', 'TEXT', 'DATE', 'TIMESTAMP(3)', 'TIME', 'DOUBLE', 'DECIMAL(10,2)', 'BOOLEAN', 'INTEGER[]', 'GEOMETRY(POINT, 4326)'],
  );
  assert.deepEqual(rows[0], [1, '9007199254740993', 'Ana', '2024-01-02', '2024-01-02 10:11:12.123', '10:11:12', 9.5, '12.50', true, [1, 2, null], 'POINT (21.4 41.99)']);
  assert.deepEqual(rows[1], [2, null, null, null, null, null, null, null, false, null, null]);
});

test('toResult reads a row-wise answer too, and an answer without rows', () => {
  const answer = {
    row_set: {
      row_desc: [col('id', 1), col('name', 6), col('tags', 6, { is_array: true })],
      rows: [
        {
          cols: [
            { val: { int_val: 7, real_val: 0, str_val: '', arr_val: [] }, is_null: false },
            { val: { str_val: 'x' }, is_null: false },
            { val: { arr_val: [{ str_val: 'a' }, { str_val: 'b' }] }, is_null: false },
          ],
        },
        { cols: [{ val: { int_val: 0 }, is_null: true }, { val: {}, is_null: true }, { val: {}, is_null: true }] },
      ],
      columns: [],
    },
  };
  assert.deepEqual(toResult(answer).rows, [[7, 'x', ['a', 'b']], [null, null, null]]);
  assert.deepEqual(toResult({ row_set: { row_desc: [], rows: [], columns: [] } }), { columns: [], rows: [] });
});

test('Test Connection signs in, runs SELECT 1 in columns and signs out', async () => {
  const server = await start(basic());
  try {
    assert.equal(await testConnection(conn(server.port, { username: '' })), true);
    assert.deepEqual(server.methods(), ['connect', 'sql_execute', 'disconnect']);
    assert.deepEqual(server.calls[0].args, ['admin', 'HyperInteractive', 'heavyai']);
    const [session, sql, columnar, , firstN, atMostN] = server.calls[1].args;
    assert.equal(session, 'session-1');
    assert.equal(sql, 'SELECT 1');
    assert.equal(columnar, true);
    assert.equal(firstN, MAX_ROWS);
    assert.equal(atMostN, -1);
    assert.deepEqual(server.calls[2].args, ['session-1']);
    assert.equal(server.requests[0].url, '/');
    assert.equal(server.requests[0].headers['content-type'], 'application/vnd.apache.thrift.json');
  } finally {
    await server.close();
  }
});

test('the HTTP path and HTTPS settings reach the request', async () => {
  const server = await start(basic());
  try {
    await testConnection(conn(server.port, { httpPath: 'heavy/api' }));
    assert.equal(server.requests[0].url, '/heavy/api');
  } finally {
    await server.close();
  }
  const seen = [];
  const original = hooks.request;
  hooks.request = (options) => {
    seen.push(options);
    const { EventEmitter } = require('node:events');
    const request = new EventEmitter();
    request.setTimeout = () => {};
    request.destroy = (error) => request.emit('error', error);
    request.end = () => setImmediate(() => request.emit('error', Object.assign(new Error('refused'), { code: 'ECONNREFUSED' })));
    return request;
  };
  try {
    await assert.rejects(testConnection(conn(443, { https: true, trustServerCertificate: true })), /Nothing answers at 127.0.0.1:443/);
    assert.equal(seen[0].https, true);
    assert.equal(seen[0].target.protocol, 'https:');
    assert.equal(seen[0].node.rejectUnauthorized, false);
    await assert.rejects(testConnection(conn(443, { https: true })), /Nothing answers/);
    assert.equal(seen[1].node.rejectUnauthorized, true);
    await assert.rejects(testConnection(conn(80)), /Nothing answers/);
    assert.equal(seen[2].https, false);
    assert.equal(seen[2].node.rejectUnauthorized, undefined);
  } finally {
    hooks.request = original;
  }
});

test('a script runs statement by statement in one session and shows the last result', async () => {
  const server = await start(
    basic({
      sql_execute: async (session, sql) => {
        if (/^INSERT/.test(sql)) return { row_set: { row_desc: [], rows: [], columns: [] }, query_type: 2 };
        return result(
          [col('a', 1), col('a', 6)],
          [
            { data: { int_col: [1, 2] }, nulls: [false, false] },
            { data: { str_col: ['x', 'y;z'] }, nulls: [false, false] },
          ],
        );
      },
    }),
  );
  try {
    const answer = await query(conn(server.port), "INSERT INTO t VALUES (1, 'y;z'); SELECT a, b AS a FROM t;", {});
    assert.deepEqual(answer, {
      success: true,
      data: [
        { a: 1, a_2: 'x' },
        { a: 2, a_2: 'y;z' },
      ],
      fields: [
        { name: 'a', type: -1, dataTypeName: 'INTEGER' },
        { name: 'a_2', type: -1, dataTypeName: 'TEXT ENCODING NONE' },
      ],
      rowCount: 2,
    });
    assert.deepEqual(server.methods(), ['connect', 'sql_execute', 'sql_execute', 'disconnect']);
    assert.deepEqual(
      server.calls.filter((c) => c.method === 'sql_execute').map((c) => [c.args[0], c.args[1]]),
      [
        ['session-1', "INSERT INTO t VALUES (1, 'y;z')"],
        ['session-1', 'SELECT a, b AS a FROM t'],
      ],
    );
    const statement = await query(conn(server.port), 'INSERT INTO t VALUES (2)', {});
    assert.deepEqual(statement, { success: true, data: [], fields: [], rowCount: 0 });
    assert.deepEqual(await query(conn(server.port), ' ; -- nothing', {}), { success: true, data: [], fields: [], rowCount: 0 });
  } finally {
    await server.close();
  }
});

test("a notebook cell gets its row cap as LIMIT on the query", async () => {
  const server = await start(basic());
  try {
    await query(conn(server.port), 'SELECT * FROM (\nSELECT * FROM t ORDER BY a\n) AS rs_result LIMIT 500', {});
    assert.equal(server.calls[1].args[1], 'SELECT * FROM t ORDER BY a\nLIMIT 500');
  } finally {
    await server.close();
  }
});

test('server errors come back as words a user can act on', async () => {
  const server = await start(
    basic({
      sql_execute: async (session, sql) => {
        throw fail(`SQL Error: Encountered "${sql}" at line 1, column 1.\nWas expecting one of:\n    "SELECT" ...\n`);
      },
    }),
  );
  try {
    assert.deepEqual(await query(conn(server.port), 'SELEC', {}), {
      success: false,
      error: 'SQL Error: Encountered "SELEC" at line 1, column 1.',
    });
    assert.deepEqual(server.methods(), ['connect', 'sql_execute', 'disconnect']);
    await assert.rejects(testConnection(conn(server.port, { password: 'wrong' })), /^Error: Authentication failure: check the user name and password$/);
    await assert.rejects(testConnection(conn(server.port, { database: 'nope' })), /does not exist\. Leave Database empty .*List databases/);
    const answer = await query(conn(server.port, { password: 'wrong' }), 'SELECT 1', {});
    assert.equal(answer.success, false);
    assert.match(answer.error, /Authentication failure/);
  } finally {
    await server.close();
  }
});

test('a port that is not Thrift over HTTP says which port to use', async () => {
  const server = await start({
    raw: (request, response) => {
      response.writeHead(404, { 'Content-Type': 'text/html' });
      response.end('<html><body>Not Found</body></html>');
    },
  });
  try {
    await assert.rejects(testConnection(conn(server.port)), /HTTP 404: Not Found\. Is \d+ HeavyDB's HTTP port \(6278 by default\)/);
  } finally {
    await server.close();
  }
  const garbage = await start({
    raw: (request, response) => {
      response.writeHead(200);
      response.end('hello');
    },
  });
  try {
    await assert.rejects(testConnection(conn(garbage.port)), /answered with something else than Thrift: hello/);
  } finally {
    await garbage.close();
  }
  // A plain TCP port that closes the connection (as the binary port does).
  const tcp = net.createServer((socket) => socket.destroy());
  await new Promise((resolve) => tcp.listen(0, '127.0.0.1', resolve));
  try {
    await assert.rejects(testConnection(conn(tcp.address().port)), /closed the connection\. Is this HeavyDB's HTTP port/);
  } finally {
    await new Promise((resolve) => tcp.close(resolve));
  }
  const free = net.createServer();
  await new Promise((resolve) => free.listen(0, '127.0.0.1', resolve));
  const freePort = free.address().port;
  await new Promise((resolve) => free.close(resolve));
  await assert.rejects(testConnection(conn(freePort)), /Nothing answers at 127\.0\.0\.1:\d+\. Is HeavyDB running/);
});

test('messageOf names timeouts, unknown hosts and TLS mismatches', () => {
  const c = { host: 'h', port: 6274 };
  assert.match(messageOf(Object.assign(new Error('x'), { timedOut: true }), c), /h:6274 did not answer in time\. Is this HeavyDB's HTTP port/);
  assert.equal(messageOf(Object.assign(new Error('x'), { code: 'ENOTFOUND' }), c), 'The host h was not found');
  assert.match(messageOf(new Error('write EPROTO wrong version number'), c), /does not speak HTTPS/);
  assert.equal(messageOf(Object.assign(new Error('Query cancelled'), { cancelled: true }), c), 'Query cancelled');
  assert.equal(messageOf(null), 'Unknown error');
  assert.match(
    messageOf({ error_msg: 'ERR_COLUMNAR_CONVERSION_NOT_SUPPORTED: Columnar conversion not supported for variable length types' }, c),
    /types\. This HeavyDB version cannot sort \(ORDER BY\).*TEXT ENCODING NONE, array or geometry columns/,
  );
});

// A server whose query runs until interrupted, like a long scan.
const slowServer = (options = {}) => {
  let release = null;
  return basic({
    sql_execute: (session, sql) =>
      new Promise((resolve, reject) => {
        release = () => reject(fail('ERR_INTERRUPTED: Query execution has been interrupted'));
        if (options.never) release = null;
      }),
    interrupt: async (querySession, interruptSession) => {
      if (options.refuse) throw fail('Runtime query interrupt is disabled.');
      setTimeout(() => release && release(), 20);
    },
  });
};

test('Stop asks the server to interrupt the query from a second session', async () => {
  const server = await start(slowServer());
  try {
    let cancel = null;
    const running = query(conn(server.port), 'SELECT COUNT(*) FROM big', { onCancelable: (fn) => (cancel = fn) });
    assert.equal(typeof cancel, 'function');
    await sleep(100);
    await cancel();
    assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
    await sleep(50);
    const interrupt = server.calls.find((c) => c.method === 'interrupt');
    assert.deepEqual(interrupt.args, ['session-1', 'session-2']);
    const signedOut = server.calls.filter((c) => c.method === 'disconnect').map((c) => c.args[0]);
    assert.deepEqual(signedOut.sort(), ['session-1', 'session-2']);
  } finally {
    await server.close();
  }
});

test('Stop answers at once when the server cannot interrupt', async () => {
  const server = await start(slowServer({ refuse: true, never: true }));
  try {
    let cancel = null;
    const running = query(conn(server.port), 'SELECT COUNT(*) FROM big', { onCancelable: (fn) => (cancel = fn) });
    await sleep(100);
    const started = Date.now();
    await cancel();
    assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
    assert.ok(Date.now() - started < 3000);
  } finally {
    server.close();
  }
});

test('the query timeout interrupts a long query and says so', async () => {
  const server = await start(slowServer());
  try {
    const started = Date.now();
    const answer = await query(conn(server.port, { queryTimeout: 1 }), 'SELECT COUNT(*) FROM big', {});
    assert.deepEqual(answer, {
      success: false,
      error: "The query ran longer than this connection's query timeout (1 s) and was stopped",
    });
    assert.ok(Date.now() - started < 4000);
    assert.ok(server.methods().includes('interrupt'));
  } finally {
    await server.close();
  }
});

test('the Data tree: the database, its tables and views, columns with types', async () => {
  const typeInfo = (type, extra = {}) => ({ type, encoding: 0, nullable: true, is_array: false, precision: 0, scale: 0, comp_param: 0, size: -1, ...extra });
  const server = await start(
    basic({
      get_session_info: async () => ({ user: 'admin', database: 'omnisci', is_super: true }),
      get_tables_meta: async () => [
        {
          table_name: 'orders',
          is_view: false,
          col_names: ['id', 'amount', 'note'],
          col_types: [typeInfo(2, { nullable: false }), typeInfo(4, { precision: 10, scale: 2 }), typeInfo(6, { encoding: 4 })],
        },
        { table_name: 'v_orders', is_view: true, col_names: [], col_types: [] },
        { table_name: 'Customers', is_view: false, col_names: ['pt'], col_types: [typeInfo(13, { scale: 4326 })] },
      ],
      get_table_details: async (session, name) => ({
        row_desc: [col('id', 2), col('total', 5)],
        view_sql: `SELECT ... FROM ${name}`,
      }),
    }),
  );
  try {
    const { tables } = await extractSchema(conn(server.port, { database: '' }));
    assert.deepEqual(
      tables.map((t) => [t.schema, t.name, t.type, t.columns.map((c) => `${c.name} ${c.typeName}`)]),
      [
        ['omnisci', 'Customers', 'TABLE', ['pt GEOMETRY(POINT, 4326)']],
        ['omnisci', 'orders', 'TABLE', ['id BIGINT', 'amount DECIMAL(10,2)', 'note TEXT']],
        ['omnisci', 'v_orders', 'VIEW', ['id BIGINT', 'total DOUBLE']],
      ],
    );
    const orders = tables[1];
    assert.deepEqual(orders.columns[0], {
      name: 'id',
      typeName: 'BIGINT',
      ordinalPosition: 1,
      primaryKeySequenceId: 0,
      columnDisplaySize: 0,
      scale: 0,
      precision: 0,
      columnProperties: [],
      autoincrement: false,
      primaryKey: false,
      nullable: false,
      foreignKeys: [],
    });
    assert.equal(orders.columns[1].precision, 10);
    assert.equal(orders.columns[1].scale, 2);
    assert.equal(orders.columns[2].nullable, true);
    assert.deepEqual(
      server.calls.filter((c) => c.method === 'get_table_details').map((c) => c.args[1]),
      ['v_orders'],
    );
    assert.equal(server.methods().at(-1), 'disconnect');
  } finally {
    await server.close();
  }
});

test('the database picker reads in the default database and sorts', async () => {
  const server = await start(
    basic({
      get_databases: async () => [
        { db_name: 'sales', db_owner: 'admin' },
        { db_name: 'heavyai', db_owner: 'admin' },
        { db_name: 'information_schema', db_owner: 'admin' },
      ],
    }),
  );
  try {
    assert.deepEqual(await listDatabases(conn(server.port, { database: 'nope' })), ['heavyai', 'information_schema', 'sales']);
    assert.equal(server.calls[0].args[2], '');
    const handlers = new Map();
    extension.activate({
      connections: { register: () => {} },
      ipc: { handle: (channel, handler) => handlers.set(channel, handler) },
      log: { info: () => {} },
    });
    const handler = handlers.get('heavyai:list-databases');
    assert.deepEqual(await handler({}, conn(server.port)), { ok: true, items: ['heavyai', 'information_schema', 'sales'] });
    assert.deepEqual(await handler({}, conn(server.port, { password: 'wrong' })), {
      ok: false,
      error: 'Authentication failure: check the user name and password',
    });
    assert.deepEqual(await handler({}, undefined), { ok: false, error: 'Host is required' });
  } finally {
    await server.close();
  }
});

test('sameTarget, nameHint and the agent hint', () => {
  assert.equal(sameTarget({ host: 'H', port: 6278, database: 'a' }, { host: 'h', database: 'a' }), true);
  assert.equal(sameTarget({ host: 'h', database: 'a' }, { host: 'h', database: 'b' }), false);
  assert.equal(sameTarget({ host: 'h', port: 1 }, { host: 'h' }), false);
  assert.equal(nameHint({ host: 'h', database: 'sales' }), 'sales');
  assert.equal(nameHint({ host: 'h', database: '' }), 'h');
  assert.match(agentHint(), /HeavyDB/);
  assert.match(agentHint(), /no cross-database queries/);
  assert.match(agentHint(), /LIMIT/);
});
