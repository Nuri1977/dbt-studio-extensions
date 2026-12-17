// The main half: what Studio is given, the dbt profile, settings, statements
// and the row cap, the client pool, Stop, errors and the Data tree, with a
// stand-in client in place of the gRPC one.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const extension = require('../main.js');
const flight = require('../flight.js');
const { tableOf, commandOf, text } = require('./helpers.js');

const {
  descriptor,
  dbtSupport,
  clientOptions,
  sessionOf,
  applySession,
  closeAllClients,
  pools,
  splitStatements,
  answersRows,
  studioPaging,
  columnsOf,
  validate,
  messageOf,
  makeConnector,
  sameTarget,
  nameHint,
  agentHint,
  withEmptyDefault,
  MAX_ROWS,
} = extension.internals;
const { grpc, Writer } = flight;

const conn = (extra) => ({
  type: 'flightsql',
  name: 'demo',
  host: 'flight.example.com',
  port: 31337,
  authType: 'password',
  username: 'ada',
  password: 'secret',
  ...extra,
});

const grpcError = (code, message) => Object.assign(new Error(message), { code });

// A stand-in for FlightSqlClient. `answer(name, body, sql)` gives what fetch
// answers for a command: a fixture name, a table, or a thrown error.
const fakeClients = (answer, options = {}) => {
  const made = [];
  const makeClient = (settings) => {
    const client = {
      settings,
      log: [],
      closed: false,
      open: async () => {
        if (options.openError) throw options.openError;
        client.log.push('open');
      },
      action: async (type, body) => {
        client.log.push(`action:${type}`);
        if (options.action) return options.action(type, body);
        return [];
      },
      fetch: async (cmd, fetchOptions = {}) => {
        const any = flight.decode(cmd);
        const name = String(any.get(1)[0]).replace(/^.*\./, '');
        const body = any.get(2) ? flight.decode(any.get(2)[0]) : new Map();
        const sql = text(body, 1);
        client.log.push(name === 'CommandStatementQuery' ? `query:${sql}` : name);
        if (fetchOptions.track) fetchOptions.track({ info: Buffer.from('info') });
        const result = await answer(name, body, sql, client, fetchOptions);
        if (result instanceof Error) throw result;
        const table = typeof result === 'string' ? tableOf(result) : result;
        return { table, more: false, info: {} };
      },
      update: async (sql) => {
        client.log.push(`update:${sql}`);
        if (options.update) return options.update(sql);
        return 2;
      },
      cancel: async () => client.log.push('cancel'),
      close: () => {
        client.closed = true;
      },
    };
    made.push(client);
    return client;
  };
  return { made, makeClient };
};

test.afterEach(() => closeAllClients());

// ------------------------------------------------------- descriptor

test('describes Arrow Flight SQL to Studio, with dbt through dbt-gizmosql', () => {
  assert.equal(descriptor.type, 'flightsql');
  assert.equal(descriptor.displayName, 'Arrow Flight SQL');
  assert.deepEqual(descriptor.sql.rules, { quote: 'double', folding: 'none', limit: 'limit' });
  assert.equal(descriptor.capabilities.dbt, true);
  assert.ok(descriptor.aliases.includes('gizmosql'));
  assert.equal(dbtSupport.adapterType, 'gizmosql');
  assert.equal(dbtSupport.adapterPackage, 'dbt-gizmosql');
});

test('activate registers the connection with the dbt block, and the two pickers', async () => {
  const registered = [];
  const handlers = {};
  const logged = [];
  extension.activate({
    connections: { register: (item) => registered.push(item) },
    ipc: { handle: (name, fn) => (handlers[name] = fn) },
    log: { info: (text) => logged.push(text) },
  });
  assert.equal(registered.length, 1);
  const item = registered[0];
  ['validate', 'test', 'query', 'extractSchema', 'sameTarget', 'nameHint', 'agentHint', 'dispose'].forEach((key) =>
    assert.equal(typeof item[key], 'function', key),
  );
  assert.deepEqual(Object.keys(item.integrations), ['rosetta.dbt']);
  assert.deepEqual(Object.keys(handlers), ['flightsql:list-catalogs', 'flightsql:list-schemas']);
  assert.deepEqual(await handlers['flightsql:list-catalogs']({}, {}), { ok: false, error: 'Host is required' });
  assert.deepEqual(logged, ['Arrow Flight SQL connections are available']);
  extension.deactivate();
});

test('the bundled gRPC and Arrow code is in the extension', () => {
  const vendor = path.join(__dirname, '..', 'vendor');
  assert.ok(fs.existsSync(path.join(vendor, 'flight.js')));
  assert.ok(fs.existsSync(path.join(vendor, 'LICENSES.md')));
  assert.equal(typeof flight.grpc.Client, 'function');
  assert.equal(typeof flight.arrow.tableFromIPC, 'function');
});

// -------------------------------------------------------------- dbt

const refs = { env: (field) => `{{ env_var('db-${field}-demo') }}` };

test('the dbt profile: host, port, TLS, the login from the keystore, catalog and schema', () => {
  assert.deepEqual(dbtSupport.toProfileOutput(conn({ tls: true, skipVerify: true, catalog: 'tpch', schema: 'sales' }), refs), {
    type: 'gizmosql',
    host: 'flight.example.com',
    port: 31337,
    use_encryption: true,
    tls_skip_verify: true,
    username: "{{ env_var('db-user-demo') }}",
    password: '{{ env_var("db-password-demo", "") }}',
    database: 'tpch',
    schema: 'sales',
    threads: 4,
  });
  const plain = dbtSupport.toProfileOutput(conn({ tls: false, skipVerify: true, port: '' }), refs);
  assert.equal(plain.use_encryption, false);
  assert.equal(plain.tls_skip_verify, false);
  assert.equal(plain.port, 31337);
  assert.equal('database' in plain, false);
  assert.equal('schema' in plain, false);
  assert.equal('username' in dbtSupport.toProfileOutput(conn({ authType: 'token', token: 't' }), refs), false);
  assert.equal(withEmptyDefault("{{ env_var('x') }}"), '{{ env_var("x", "") }}');
});

test('a profiles.yml read back: TLS by default, aliases, no templated values', () => {
  assert.deepEqual(
    dbtSupport.fromProfileOutput({ host: 'g', port: 31337, username: 'ada', database: 'tpch', schema: 'main' }),
    { host: 'g', port: 31337, tls: true, skipVerify: false, authType: 'password', catalog: 'tpch', schema: 'main', username: 'ada' },
  );
  const read = dbtSupport.fromProfileOutput({ host: 'g', use_tls: false, user: "{{ env_var('u') }}", catalog: 'lake', disable_certificate_verification: true });
  assert.equal(read.tls, false);
  assert.equal(read.skipVerify, false);
  assert.equal(read.catalog, 'lake');
  assert.equal(read.username, undefined);
  assert.equal(read.port, 31337);
});

// --------------------------------------------------------- settings

test('what the client is told: only the chosen sign-in, TLS settings only with TLS', () => {
  assert.deepEqual(clientOptions(conn({ host: ' h ', port: '', tls: false, skipVerify: true, caFile: '/ca.pem', token: 'x' })), {
    host: 'h',
    port: 31337,
    tls: false,
    skipVerify: false,
    caFile: '',
    authType: 'password',
    username: 'ada',
    password: 'secret',
    token: '',
    connectTimeoutMs: 20000,
  });
  const token = clientOptions(conn({ authType: 'token', token: ' t ', tls: true, skipVerify: true }));
  assert.equal(token.username, '');
  assert.equal(token.password, '');
  assert.equal(token.token, 't');
  assert.equal(token.skipVerify, true);
  assert.equal(clientOptions(conn({ authType: 'odd' })).authType, 'password');
  assert.deepEqual(sessionOf(conn({ catalog: ' tpch ', schema: '' })), { catalog: 'tpch', schema: '' });
});

test('validate: host, port, sign-in, CA file and the timeout', async () => {
  await validate(conn());
  await assert.rejects(validate(conn({ host: '' })), /Host is required/);
  await assert.rejects(validate(conn({ host: 'grpc://h' })), /no grpc:\/\//);
  await assert.rejects(validate(conn({ port: '70000' })), /Port must be/);
  await assert.rejects(validate(conn({ authType: 'kerberos' })), /Sign-in must be one of/);
  await assert.rejects(validate(conn({ username: ' ' })), /User is required/);
  await assert.rejects(validate(conn({ authType: 'token', token: '' })), /token is required/);
  await validate(conn({ authType: 'none', username: '' }));
  await assert.rejects(validate(conn({ tls: true, caFile: '/no/such/ca.pem' })), /does not exist/);
  await validate(conn({ tls: false, caFile: '/no/such/ca.pem' }));
  const ca = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'flightsql-ca-')), 'ca.pem');
  fs.writeFileSync(ca, 'x');
  await validate(conn({ tls: true, caFile: ca }));
  await assert.rejects(validate(conn({ queryTimeout: '2.5' })), /whole number of seconds/);
});

// -------------------------------------------- statements and row cap

test('statements split at semicolons outside strings, names, dollar quotes and comments', () => {
  assert.deepEqual(splitStatements("SELECT 'a;b'; SELECT \"x;y\" -- c;\n; /* d; */ SELECT $$e;f$$;;"), [
    "SELECT 'a;b'",
    'SELECT "x;y" -- c;',
    '/* d; */ SELECT $$e;f$$',
  ]);
  assert.deepEqual(splitStatements("SELECT 'it''s; fine'"), ["SELECT 'it''s; fine'"]);
  assert.deepEqual(splitStatements('  -- only a comment\n'), []);
  assert.deepEqual(splitStatements('SELECT `a;b` FROM t'), ['SELECT `a;b` FROM t']);
});

test('which statements answer rows (the rest go through DoPut)', () => {
  ['SELECT 1', 'with x as (select 1) select * from x', 'VALUES (1)', 'SHOW TABLES', 'DESCRIBE t', 'FROM t', 'PRAGMA version', 'EXPLAIN SELECT 1', '-- c\n(SELECT 1)', 'SUMMARIZE t'].forEach((sql) =>
    assert.equal(answersRows(sql), true, sql),
  );
  ['CREATE TABLE t (a INT)', 'INSERT INTO t VALUES (1)', 'UPDATE t SET a = 1', 'DROP TABLE t', 'SET threads = 2', 'USE tpch'].forEach((sql) =>
    assert.equal(answersRows(sql), false, sql),
  );
  assert.equal(answersRows('INSERT INTO t VALUES (1) RETURNING a'), true);
  assert.equal(answersRows("INSERT INTO t SELECT 'RETURNING'"), false);
});

test("the notebook's row cap goes on the query itself, or stays a wrapper", () => {
  const wrap = (sql, n = 500) => `SELECT * FROM (\n${sql}\n) AS rs_result LIMIT ${n}`;
  assert.deepEqual(studioPaging('SELECT 1'), { sql: 'SELECT 1', maxRows: MAX_ROWS });
  assert.deepEqual(studioPaging(wrap('SELECT * FROM t ORDER BY a;')), { sql: 'SELECT * FROM t ORDER BY a\nLIMIT 500', maxRows: 500 });
  assert.deepEqual(studioPaging(wrap('SELECT * FROM t LIMIT 3')), { sql: wrap('SELECT * FROM t LIMIT 3'), maxRows: 500 });
  assert.deepEqual(studioPaging(wrap('VALUES (1)', 20)), { sql: wrap('VALUES (1)', 20), maxRows: 20 });
  assert.deepEqual(studioPaging(wrap('CREATE TABLE t (a INT)')), { sql: 'CREATE TABLE t (a INT)', maxRows: 500 });
  assert.deepEqual(studioPaging(wrap('SELECT 1; SELECT 2')), { sql: 'SELECT 1; SELECT 2', maxRows: 500 });
  assert.deepEqual(studioPaging(wrap('SELECT 1', 50000)).maxRows, MAX_ROWS);
});

// ------------------------------------------------------------ queries

test('a run: the statements in order on one session, the last one shown', async () => {
  const { made, makeClient } = fakeClients((name, body, sql) => (sql === 'SELECT n' ? 'numbers.arrows' : 'types.arrows'));
  const connector = makeConnector({ makeClient });
  const result = await connector.query(conn(), 'CREATE TABLE t (a INT); SELECT n', {});
  assert.equal(result.success, true, result.error);
  assert.deepEqual(result.data.map((row) => row.n), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(result.fields, [{ name: 'n', type: -1, dataTypeName: 'INT32' }]);
  assert.equal(result.rowCount, 6);
  assert.deepEqual(made[0].log, ['open', 'update:CREATE TABLE t (a INT)', 'query:SELECT n']);
  const update = await connector.query(conn(), 'DELETE FROM t', {});
  assert.deepEqual(update, { success: true, data: [], fields: [], rowCount: 2 });
  // The same signed-in client was used again.
  assert.equal(made.length, 1);
  assert.deepEqual(await connector.query(conn(), ' -- nothing\n', {}), { success: true, data: [], fields: [], rowCount: 0 });
});

test('the session options are sent once, when the client signs in', async () => {
  const sent = [];
  const { made, makeClient } = fakeClients(() => 'numbers.arrows', {
    action: (type, body) => {
      sent.push(type);
      const entries = flight.decode(body).get(1).map((entry) => {
        const fields = flight.decode(entry);
        return [String(fields.get(1)[0]), String(flight.decode(fields.get(2)[0]).get(1)[0])];
      });
      assert.deepEqual(entries, [
        ['catalog', 'tpch'],
        ['schema', 'sales'],
      ]);
      return [];
    },
  });
  const connector = makeConnector({ makeClient });
  await connector.query(conn({ catalog: 'tpch', schema: 'sales' }), 'SELECT n', {});
  await connector.query(conn({ catalog: 'tpch', schema: 'sales' }), 'SELECT n', {});
  assert.deepEqual(sent, ['SetSessionOptions']);
  assert.equal(made.length, 1);
});

test('session options: a server without them is fine, a refused value is an error', async () => {
  const client = (action) => ({ action: async () => action() });
  await applySession(client(() => Promise.reject(grpcError(grpc.status.UNIMPLEMENTED, 'no'))), { catalog: 'x', schema: '' });
  await applySession({ action: () => assert.fail('not called') }, { catalog: '', schema: '' });
  await assert.rejects(
    applySession(client(() => Promise.reject(grpcError(grpc.status.INVALID_ARGUMENT, 'No catalog named nope'))), { catalog: 'nope', schema: '' }),
    /refused the catalog or schema \(catalog nope\): No catalog named nope/,
  );
  // SetSessionOptionsResult.errors: catalog -> INVALID_NAME (1) is ignored,
  // schema -> INVALID_VALUE (2) is not.
  const errorEntry = (name, value) =>
    new Writer().string(1, name).bytes(2, new Writer().uint(1, value).finish()).finish();
  await applySession(client(async () => [new Writer().bytes(1, errorEntry('catalog', 1)).finish()]), { catalog: 'x', schema: '' });
  await assert.rejects(
    applySession(client(async () => [new Writer().bytes(1, errorEntry('schema', 2)).finish()]), { catalog: '', schema: 'bad' }),
    /refused the schema bad/,
  );
});

test('a server without DoPut updates runs the statement as a query', async () => {
  const { made, makeClient } = fakeClients(() => 'numbers.arrows', {
    update: () => Promise.reject(grpcError(grpc.status.UNIMPLEMENTED, 'DoPut')),
  });
  const result = await makeConnector({ makeClient }).query(conn(), 'CREATE TABLE t AS SELECT 1', {});
  assert.equal(result.success, true);
  assert.deepEqual(made[0].log.slice(1), ['update:CREATE TABLE t AS SELECT 1', 'query:CREATE TABLE t AS SELECT 1']);
});

test('errors come back as the result, with hints', async () => {
  const { makeClient } = fakeClients(() => grpcError(grpc.status.INVALID_ARGUMENT, 'Table nope does not exist (INVALID_ARGUMENT)'));
  const result = await makeConnector({ makeClient }).query(conn(), 'SELECT * FROM nope', {});
  assert.deepEqual(result, { success: false, error: 'Table nope does not exist (INVALID_ARGUMENT)' });
});

test('a reused client whose session ended is replaced once', async () => {
  let calls = 0;
  const { made, makeClient } = fakeClients(() => {
    calls += 1;
    return calls === 2 ? grpcError(grpc.status.UNAUTHENTICATED, 'Session not found') : 'numbers.arrows';
  });
  const connector = makeConnector({ makeClient });
  assert.equal((await connector.query(conn(), 'SELECT n', {})).success, true);
  const second = await connector.query(conn(), 'SELECT n', {});
  assert.equal(second.success, true, second.error);
  assert.equal(made.length, 2);
  assert.equal(made[0].closed || made[0].log.includes('action:CloseSession'), true);
});

test('two runs at the same time use two sessions', async () => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const { made, makeClient } = fakeClients(async (name, body, sql) => {
    if (sql === 'SELECT slow') await gate;
    return 'numbers.arrows';
  });
  const connector = makeConnector({ makeClient });
  const slow = connector.query(conn(), 'SELECT slow', {});
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal((await connector.query(conn(), 'SELECT n', {})).success, true);
  release();
  assert.equal((await slow).success, true);
  assert.equal(made.length, 2);
  assert.equal(pools.get([...pools.keys()][0]).length, 2);
});

test('Stop answers at once, cancels on the server and does not reuse the session', async () => {
  const { made, makeClient } = fakeClients(async (name, body, sql) => {
    if (sql === 'SELECT slow') {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      return grpcError(grpc.status.CANCELLED, 'Cancelled on client');
    }
    return 'numbers.arrows';
  });
  const connector = makeConnector({ makeClient });
  let stop = null;
  const started = Date.now();
  const running = connector.query(conn(), 'SELECT slow', { onCancelable: (fn) => (stop = fn) });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(typeof stop, 'function');
  stop();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  assert.ok(Date.now() - started < 500, 'took too long');
  assert.ok(made[0].log.includes('cancel'));
  await new Promise((resolve) => setTimeout(resolve, 1100));
  assert.ok(made[0].log.includes('action:CloseSession'));
  assert.equal((await connector.query(conn(), 'SELECT n', {})).success, true);
  assert.equal(made.length, 2);
});

// ------------------------------------------------------- Test Connection

test('Test Connection: sign-in, SELECT 1 on a new session, closed after', async () => {
  const { made, makeClient } = fakeClients(() => 'numbers.arrows');
  const connector = makeConnector({ makeClient });
  assert.equal(await connector.test(conn()), true);
  assert.deepEqual(made[0].log, ['open', 'query:SELECT 1', 'action:CloseSession']);
  const refused = fakeClients(() => 'numbers.arrows', { openError: grpcError(grpc.status.UNAUTHENTICATED, 'Invalid credentials (UNAUTHENTICATED)') });
  await assert.rejects(makeConnector({ makeClient: refused.makeClient }).test(conn()), /Invalid credentials[\s\S]*Check the user name and password/);
  await assert.rejects(makeConnector({ makeClient }).test(conn({ host: '' })), /Host is required/);
});

test('error hints: not running, TLS mismatch, certificates, sign-in, timeout', () => {
  const unavailable = (text) => grpcError(grpc.status.UNAVAILABLE, text);
  assert.match(messageOf(unavailable('connect ECONNREFUSED 127.0.0.1:1'), conn()), /Is the Flight SQL server running on flight\.example\.com:31337\?/);
  assert.match(messageOf(unavailable('getaddrinfo ENOTFOUND x'), conn()), /was not found/);
  assert.match(messageOf(unavailable('SSL routines:wrong version number'), conn({ tls: true })), /turn TLS off/);
  assert.match(messageOf(unavailable('self-signed certificate in certificate chain'), conn({ tls: true })), /Skip certificate verification/);
  assert.match(messageOf(unavailable('Connection dropped'), conn({ tls: false })), /turn TLS on/);
  assert.match(messageOf(grpcError(grpc.status.UNAUTHENTICATED, 'bad'), conn({ authType: 'token', token: 't' })), /did not accept the token/);
  assert.match(messageOf(grpcError(grpc.status.UNKNOWN, 'Invalid Authorization Header type!'), conn({ authType: 'none' })), /needs a sign-in/);
  assert.match(messageOf(grpcError(grpc.status.DEADLINE_EXCEEDED, 'Deadline exceeded'), conn({ queryTimeout: 5 })), /query timeout \(5 s\) ended it/);
  assert.equal(messageOf(grpcError(grpc.status.INVALID_ARGUMENT, 'syntax'), conn()), 'syntax');
});

// ------------------------------------------------------------ Data tree

const treeAnswers = (name, body) => {
  if (name === 'CommandGetCatalogs') return 'catalogs.arrows';
  if (name === 'CommandGetTables') return text(body, 1) === 'lake' ? 'tables-lake.arrows' : 'tables-tpch.arrows';
  if (name === 'CommandGetPrimaryKeys') {
    return text(body, 3) === 'orders' ? 'pkeys.arrows' : grpcError(grpc.status.NOT_FOUND, 'no keys');
  }
  if (name === 'CommandGetDbSchemas') return 'schemas.arrows';
  return grpcError(grpc.status.UNIMPLEMENTED, name);
};

test("the Data tree of the connection's catalog: tables, views, columns, keys; no system objects", async () => {
  const { made, makeClient } = fakeClients(treeAnswers);
  const { tables } = await makeConnector({ makeClient }).extractSchema(conn({ catalog: 'tpch' }));
  assert.deepEqual(
    tables.map((t) => [t.schema, t.name, t.type]),
    [
      ['main', 'orders', 'TABLE'],
      ['main', 'totals', 'VIEW'],
    ],
  );
  const orders = tables[0];
  assert.deepEqual(
    orders.columns.map((c) => [c.name, c.typeName, c.primaryKey, c.nullable, c.autoincrement, c.precision, c.scale]),
    [
      ['id', 'BIGINT', true, false, false, 0, 0],
      ['customer', 'VARCHAR', false, true, false, 0, 0],
      ['amount', 'DECIMAL(10,2)', false, true, false, 10, 2],
      ['line', 'INTEGER', false, true, true, 0, 0],
    ],
  );
  assert.equal(orders.columns[0].primaryKeySequenceId, 1);
  assert.deepEqual(orders.columns.map((c) => c.ordinalPosition), [1, 2, 3, 4]);
  // Keys are asked for the base tables only, one call at a time.
  assert.deepEqual(made[0].log.filter((entry) => !entry.startsWith('action:')), ['open', 'CommandGetTables', 'CommandGetPrimaryKeys']);
});

test('without a catalog: every catalog but the system ones, shown as catalog.schema', async () => {
  const { makeClient } = fakeClients(treeAnswers);
  const { tables } = await makeConnector({ makeClient }).extractSchema(conn());
  assert.deepEqual(
    tables.map((t) => `${t.schema}.${t.name}`),
    ['lake.main.events', 'tpch.main.orders', 'tpch.main.totals'],
  );
  const events = tables[0];
  assert.deepEqual(events.columns.map((c) => [c.name, c.typeName]), [['ts', 'TIMESTAMP(ms)']]);
});

test('a server without GetPrimaryKeys or table schemas still lists its tables', async () => {
  const asked = [];
  const { makeClient } = fakeClients((name, body) => {
    asked.push(name);
    if (name === 'CommandGetCatalogs') return 'catalogs.arrows';
    if (name === 'CommandGetPrimaryKeys') return grpcError(grpc.status.UNIMPLEMENTED, 'no');
    if (name === 'CommandGetTables' && body.get(5)) return grpcError(grpc.status.UNIMPLEMENTED, 'no include_schema');
    return 'tables-tpch.arrows';
  });
  const { tables } = await makeConnector({ makeClient }).extractSchema(conn({ catalog: 'tpch' }));
  assert.deepEqual(tables.map((t) => t.name), ['orders', 'totals']);
  assert.equal(asked.filter((name) => name === 'CommandGetPrimaryKeys').length, 1);
});

test('columns come from the IPC schema of GetTables', () => {
  const tpch = tableOf('tables-tpch.arrows');
  const schemaBytes = tpch.getChildAt(4).get(1);
  assert.deepEqual(columnsOf(schemaBytes).map((c) => [c.name, c.typeName]), [
    ['customer', 'VARCHAR'],
    ['total', 'DOUBLE'],
  ]);
  assert.deepEqual(columnsOf(null), []);
});

test('the pickers: catalogs and schemas without the system ones', async () => {
  const { made, makeClient } = fakeClients(treeAnswers);
  const connector = makeConnector({ makeClient });
  assert.deepEqual(await connector.listCatalogs(conn({ catalog: 'nope' })), ['lake', 'tpch']);
  assert.deepEqual(await connector.listSchemas(conn(), 'tpch'), ['main', 'sales']);
  // Read without the saved catalog: no session options were sent.
  assert.ok(!made.some((client) => client.log.includes('action:SetSessionOptions')));
  await assert.rejects(connector.listCatalogs(conn({ host: '' })), /Host is required/);
});

// ------------------------------------------------------------ the rest

test('same target, name hint and the agent hint', () => {
  assert.equal(sameTarget(conn({ host: 'A' }), conn({ host: 'a', port: '' })), true);
  assert.equal(sameTarget(conn(), conn({ catalog: 'x' })), false);
  assert.equal(nameHint(conn({ catalog: 'tpch' })), 'tpch');
  assert.equal(nameHint(conn()), 'flight.example.com');
  assert.match(agentHint(), /Arrow Flight SQL/);
  assert.match(agentHint(), /DuckDB SQL/);
});

test('commandOf in the helpers reads what the client writes', () => {
  const { name, body } = commandOf(flight.descriptorOf(flight.getPrimaryKeys('c', 's', 't')));
  assert.equal(name, 'CommandGetPrimaryKeys');
  assert.deepEqual([text(body, 1), text(body, 2), text(body, 3)], ['c', 's', 't']);
});
