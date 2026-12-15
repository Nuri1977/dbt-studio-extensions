// The main half against a stand-in for ClickHouse's HTTP interface: what
// Studio is given, the dbt profile, the JDBC URL, results, Stop and errors.
const test = require('node:test');
const assert = require('node:assert/strict');

const extension = require('../main.js');
const {
  descriptor,
  dbtSupport,
  rosettaSupport,
  validate,
  test: testConnection,
  query,
  extractSchema,
  listDatabases,
  sameTarget,
  nameHint,
  agentHint,
  splitStatements,
  uniqueNames,
  toCell,
  typeLabel,
  cleanMessage,
  keepBigIntegers,
  withEmptyDefault,
  studioPaging,
  readOnlyServers,
  setTransport,
} = extension.internals;

// ------------------------------------------------- a stand-in server

const json = (meta, data) => ({ status: 200, headers: {}, body: JSON.stringify({ meta, data, rows: data.length }) });
const fail = (status, message) => ({ status, headers: {}, body: `${message} (version 25.8.1.1 (official build))\n` });

// `answer(sql, request)` gives { status, body } or throws. Every request is
// kept. The statement 'WAIT' runs until KILL QUERY names its query_id.
const server = (answer) => {
  const requests = [];
  const running = new Map();
  setTransport(async (options, body, signal) => {
    const params = new URL(`http://x${options.path}`).searchParams;
    const request = { options, sql: body.toString('utf8'), params, signal };
    requests.push(request);
    if (request.sql === 'WAIT') {
      return new Promise((resolve, reject) => {
        running.set(params.get('query_id'), () => resolve(fail(500, 'Code: 394. DB::Exception: Query was cancelled. (QUERY_WAS_CANCELLED)')));
        if (signal) signal.addEventListener('abort', () => reject(Object.assign(new Error('Query cancelled'), { cancelled: true })));
      });
    }
    const kill = /KILL QUERY WHERE query_id = '([^']+)'/.exec(request.sql);
    if (kill) {
      const stop = running.get(kill[1]);
      if (stop) stop();
      return json([{ name: 'kill_status', type: 'String' }], [['finished']]);
    }
    return answer(request.sql, request);
  });
  return requests;
};

const conn = (extra = {}) => ({ type: 'clickhouse', name: 'local', host: 'localhost', port: 8123, username: 'studio', password: 'pw', database: 'demo', ...extra });
const refs = { env: (field) => `{{ env_var("db-${field}-local") }}`, envInt: (field) => `{{ env_var("db-${field}-local") | as_number }}` };

test.afterEach(() => {
  setTransport(null);
  readOnlyServers.clear();
});

// ------------------------------------------------------------- what Studio is given

test('the descriptor names the type, dialect and quoting', () => {
  assert.equal(descriptor.type, 'clickhouse');
  assert.equal(descriptor.displayName, 'ClickHouse');
  assert.equal(descriptor.capabilities.dbt, true);
  assert.equal(descriptor.sql.rules.quote, 'backtick');
  assert.equal(descriptor.lineageDialect, 'clickhouse');
});

test('activate registers the connection type, the integrations and the database picker', async () => {
  const registered = [];
  const handlers = {};
  const logs = [];
  extension.activate({
    connections: { register: (item) => registered.push(item) },
    ipc: { handle: (channel, fn) => { handlers[channel] = fn; } },
    log: { info: (text) => logs.push(text) },
  });
  assert.equal(registered.length, 1);
  const [item] = registered;
  assert.equal(item.descriptor, descriptor);
  ['validate', 'test', 'query', 'extractSchema', 'sameTarget', 'nameHint', 'agentHint', 'dispose'].forEach((name) =>
    assert.equal(typeof item[name], 'function', name),
  );
  assert.equal(item.integrations['rosetta.dbt'], dbtSupport);
  assert.equal(item.integrations['rosetta.rosetta-cli'], rosettaSupport);
  assert.equal(typeof handlers['clickhouse:list-databases'], 'function');
  assert.equal(logs.length, 1);

  server(() => json([{ name: 'name', type: 'String' }], [['analytics'], ['demo']]));
  assert.deepEqual(await handlers['clickhouse:list-databases'](null, conn()), { ok: true, items: ['analytics', 'demo'] });
  assert.deepEqual(await handlers['clickhouse:list-databases'](null, { host: '' }), { ok: false, error: 'Host is required' });
  extension.deactivate();
});

// ------------------------------------------------------------------- dbt

test('the dbt profile uses the HTTP driver, env references and an empty password default', () => {
  assert.deepEqual(dbtSupport.toProfileOutput(conn(), refs), {
    type: 'clickhouse',
    driver: 'http',
    host: 'localhost',
    port: 8123,
    user: '{{ env_var("db-user-local") }}',
    password: '{{ env_var("db-password-local", "") }}',
    schema: 'demo',
    secure: false,
    verify: true,
    threads: 4,
  });
  assert.equal(dbtSupport.adapterType, 'clickhouse');
  assert.equal(dbtSupport.adapterPackage, 'dbt-clickhouse');
  const tls = dbtSupport.toProfileOutput(conn({ secure: true, port: undefined, trustServerCertificate: true, database: '' }), refs);
  assert.equal(tls.port, 8443);
  assert.equal(tls.secure, true);
  assert.equal(tls.verify, false);
  assert.equal(tls.schema, 'default');
});

test('an imported profile becomes a connection on the HTTP ports', () => {
  assert.deepEqual(dbtSupport.fromProfileOutput({ host: 'ch', port: 8123, user: 'u', schema: 'marts' }), {
    host: 'ch',
    port: 8123,
    secure: false,
    trustServerCertificate: false,
    database: 'marts',
    username: 'u',
  });
  const native = dbtSupport.fromProfileOutput({ host: 'ch', port: 9440, secure: true, verify: false, user: '{{ env_var("U") }}', driver: 'native' });
  assert.equal(native.port, 8443);
  assert.equal(native.trustServerCertificate, true);
  assert.equal(native.username, undefined);
  assert.equal(native.database, 'default');
  assert.equal(dbtSupport.fromProfileOutput({ host: 'ch', port: 9000 }).port, 8123);
});

test('withEmptyDefault only touches a bare env_var reference', () => {
  assert.equal(withEmptyDefault('{{ env_var("x") }}'), '{{ env_var("x", "") }}');
  assert.equal(withEmptyDefault("{{ env_var('x') }}"), '{{ env_var("x", "") }}');
  assert.equal(withEmptyDefault('{{ env_var("x", "d") }}'), '{{ env_var("x", "d") }}');
  assert.equal(withEmptyDefault(undefined), undefined);
});

// --------------------------------------------------------------- Rosetta

test('the JDBC URL names the protocol, port, database and TLS check', () => {
  assert.equal(rosettaSupport.toJdbcUrl(conn()), 'jdbc:clickhouse:http://localhost:8123/demo');
  assert.equal(
    rosettaSupport.toJdbcUrl(conn({ host: 'play.clickhouse.com', port: 443, secure: true, database: '' })),
    'jdbc:clickhouse:https://play.clickhouse.com:443/default?ssl=true&sslmode=strict',
  );
  assert.equal(
    rosettaSupport.toJdbcUrl(conn({ secure: true, port: undefined, trustServerCertificate: true })),
    'jdbc:clickhouse:https://localhost:8443/demo?ssl=true&sslmode=none',
  );
});

// --------------------------------------------------------------- the form's checks

test('validate wants a host name, a real port and not the native protocol', async () => {
  await validate(conn());
  await validate(conn({ port: '' }));
  await assert.rejects(validate(conn({ host: ' ' })), /Host is required/);
  await assert.rejects(validate(conn({ host: 'https://play.clickhouse.com' })), /without https/);
  await assert.rejects(validate(conn({ host: 'ch/db' })), /without https/);
  await assert.rejects(validate(conn({ port: 70000 })), /between 1 and 65535/);
  await assert.rejects(validate(conn({ port: 9000 })), /native protocol/);
  await assert.rejects(validate(conn({ port: 9440 })), /native protocol/);
});

// --------------------------------------------------------------- requests

test('test sends SELECT 1 with the login headers, database and exact settings', async () => {
  const requests = server(() => json([{ name: 'ok', type: 'UInt8' }], [[1]]));
  assert.equal(await testConnection(conn()), true);
  const [{ options, sql, params }] = requests;
  assert.equal(sql, 'SELECT 1 AS ok');
  assert.equal(options.method, 'POST');
  assert.equal(options.protocol, 'http:');
  assert.equal(options.hostname, 'localhost');
  assert.equal(options.port, 8123);
  assert.equal(options.headers['X-ClickHouse-User'], 'studio');
  assert.equal(options.headers['X-ClickHouse-Key'], 'pw');
  assert.equal(params.get('database'), 'demo');
  assert.equal(params.get('default_format'), 'JSONCompact');
  assert.equal(params.get('output_format_json_quote_64bit_integers'), '1');
  assert.equal(params.get('output_format_json_quote_decimals'), '1');
  assert.equal(params.has('session_id'), false);
});

test('a user without a password sends no key header; TLS checks the certificate unless trusted', async () => {
  const requests = server(() => json([{ name: 'ok', type: 'UInt8' }], [[1]]));
  await testConnection(conn({ username: '', password: '', database: '', secure: true, port: 443 }));
  await testConnection(conn({ secure: true, port: undefined, trustServerCertificate: true }));
  const [first, second] = requests.map((r) => r.options);
  assert.equal(first.headers['X-ClickHouse-User'], 'default');
  assert.equal('X-ClickHouse-Key' in first.headers, false);
  assert.equal(first.protocol, 'https:');
  assert.equal(first.port, 443);
  assert.equal(first.rejectUnauthorized, true);
  assert.equal(first.servername, 'localhost');
  assert.equal(requests[0].params.get('database'), 'default');
  assert.equal(second.port, 8443);
  assert.equal(second.rejectUnauthorized, false);
});

test('test turns network errors into words a user can act on', async () => {
  const error = (code, message = code) => () => {
    throw Object.assign(new Error(message), { code });
  };
  server(error('ECONNREFUSED'));
  await assert.rejects(testConnection(conn()), /Nothing answers at localhost:8123/);
  server(error('ENOTFOUND'));
  await assert.rejects(testConnection(conn()), /host localhost was not found/);
  server(error('ECONNRESET'));
  await assert.rejects(testConnection(conn()), /need TLS/);
  server(error('EPROTO', 'wrong version number'));
  await assert.rejects(testConnection(conn({ secure: true })), /take plain HTTP/);
  server(error(undefined, 'self-signed certificate'));
  await assert.rejects(testConnection(conn({ secure: true })), /Trust the server certificate/);
  server(() => fail(516, 'Code: 516. DB::Exception: studio: Authentication failed. (AUTHENTICATION_FAILED)'));
  await assert.rejects(testConnection(conn()), /^Error: Code: 516\. DB::Exception: studio: Authentication failed\. \(AUTHENTICATION_FAILED\)$/);
});

// --------------------------------------------------------------- results

test('a SELECT gives row objects, field types and exact numbers', async () => {
  server(() => ({
    status: 200,
    headers: {},
    body:
      '{"meta":[{"name":"id","type":"Int64"},{"name":"x","type":"Decimal(10, 2)"},{"name":"tags","type":"Array(String)"},' +
      '{"name":"x","type":"Nullable(String)"}],"data":[["9007199254740993","1.50",["a","b"],null]],"rows":1}',
  }));
  const result = await query(conn(), 'SELECT id, x, tags, x FROM t');
  assert.deepEqual(result, {
    success: true,
    data: [{ id: '9007199254740993', x: '1.50', tags: '["a","b"]', x_2: null }],
    fields: [
      { name: 'id', type: -1, dataTypeName: 'Int64' },
      { name: 'x', type: -1, dataTypeName: 'Decimal(10, 2)' },
      { name: 'tags', type: -1, dataTypeName: 'Array(String)' },
      { name: 'x_2', type: -1, dataTypeName: 'Nullable(String)' },
    ],
    rowCount: 1,
  });
});

test('a statement without rows, and an empty run, give an empty result', async () => {
  server(() => ({ status: 200, headers: {}, body: '' }));
  assert.deepEqual(await query(conn(), 'CREATE TABLE t (id UInt8) ENGINE = Memory'), { success: true, data: [], fields: [], rowCount: 0 });
  assert.deepEqual(await query(conn(), ' ; -- nothing\n'), { success: true, data: [], fields: [], rowCount: 0 });
});

test('several statements share one session and show the last result', async () => {
  const requests = server((sql) => (sql.startsWith('SELECT') ? json([{ name: 'v', type: 'String' }], [['3']]) : { status: 200, headers: {}, body: '' }));
  const result = await query(conn(), "SET max_threads = 3;\nSELECT getSetting('max_threads') AS v; ");
  assert.deepEqual(result.data, [{ v: '3' }]);
  assert.equal(requests.length, 2);
  const sessions = requests.map((r) => r.params.get('session_id'));
  assert.ok(sessions[0] && sessions[0] === sessions[1]);
  assert.equal(requests[0].params.get('session_timeout'), '60');
  assert.notEqual(requests[0].params.get('query_id'), requests[1].params.get('query_id'));
});

test('a statement with its own FORMAT clause shows the text in one cell', async () => {
  server(() => ({ status: 200, headers: {}, body: '1,"a"\n2,"b"\n' }));
  const result = await query(conn(), 'SELECT 1 FORMAT CSV');
  assert.deepEqual(result.data, [{ result: '1,"a"\n2,"b"' }]);
});

test('server errors come back clean, also after the first rows', async () => {
  server(() => fail(404, 'Code: 60. DB::Exception: Unknown table expression identifier \'nope\'. (UNKNOWN_TABLE)'));
  assert.deepEqual(await query(conn(), 'SELECT * FROM nope'), {
    success: false,
    error: "Code: 60. DB::Exception: Unknown table expression identifier 'nope'. (UNKNOWN_TABLE)",
  });
  server(() => ({ status: 500, headers: {}, body: '{"exception": "Code: 62. DB::Exception: Syntax error. (SYNTAX_ERROR) (version 25.8.1.1 (official build))"}' }));
  assert.equal((await query(conn(), 'SELEC 1')).error, 'Code: 62. DB::Exception: Syntax error. (SYNTAX_ERROR)');
  server(() => ({ status: 200, headers: {}, body: '{"meta":[{"name":"x","type":"UInt8"}],"data":[[1]],"exception":"Code: 395. DB::Exception: Value passed to \'throwIf\' function is non-zero. (FUNCTION_THROW_IF_VALUE_IS_NON_ZERO)"}' }));
  assert.match((await query(conn(), 'SELECT throwIf(number = 3) FROM numbers(10)')).error, /^Code: 395\./);
  server(() => ({ status: 502, headers: {}, body: '' }));
  assert.equal((await query(conn(), 'SELECT 1')).error, 'ClickHouse answered HTTP 502');
});

test('a read-only user gets the query again without settings, with big integers kept as text', async () => {
  const requests = server((_sql, request) =>
    request.params.has('output_format_json_quote_64bit_integers')
      ? fail(500, 'Code: 164. DB::Exception: Cannot modify \'output_format_json_quote_64bit_integers\' setting in readonly mode. (READONLY)')
      : { status: 200, headers: {}, body: '{"meta":[{"name":"u","type":"UInt64"},{"name":"s","type":"UInt8"}],"data":[[18446744073709551615, 7]]}' },
  );
  const result = await query(conn({ username: 'explorer', password: '' }), 'SELECT u, s');
  assert.deepEqual(result.data, [{ u: '18446744073709551615', s: 7 }]);
  assert.equal(requests.length, 2);
  // The server is remembered: the next query goes without the settings.
  await query(conn({ username: 'explorer', password: '' }), 'SELECT u, s');
  assert.equal(requests.length, 3);
  assert.equal(requests[2].params.has('output_format_json_quote_decimals'), false);
});

test('Stop kills the query on the server by its query_id', async () => {
  const requests = server(() => json([], []));
  let stop = null;
  const running = query(conn(), 'WAIT', { onCancelable: (fn) => { stop = fn; } });
  await new Promise((resolve) => setImmediate(resolve));
  await stop();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  const kill = requests.find((r) => r.sql.startsWith('KILL QUERY'));
  assert.equal(kill.sql, `KILL QUERY WHERE query_id = '${requests[0].params.get('query_id')}' ASYNC`);
  assert.equal(kill.params.has('output_format_json_quote_decimals'), false);
});

test('Stop between statements ends the run before the next one', async () => {
  let stop = null;
  const requests = server(async () => {
    await stop();
    return { status: 200, headers: {}, body: '' };
  });
  const result = await query(conn(), 'INSERT INTO t VALUES (1); INSERT INTO t VALUES (2)', { onCancelable: (fn) => { stop = fn; } });
  assert.deepEqual(result, { success: false, error: 'Query cancelled' });
  assert.equal(requests.filter((r) => r.sql.startsWith('INSERT')).length, 1);
});

// --------------------------------------------------------------- the Data tree

test('extractSchema groups columns by table, with keys, views and nullable columns', async () => {
  const requests = server(() =>
    json(
      [],
      [
        ['demo', 'orders', 'id', 'UInt64', '1', 1, 'MergeTree'],
        ['demo', 'orders', 'amount', 'Decimal(12, 2)', '2', 0, 'MergeTree'],
        ['demo', 'orders', 'note', 'LowCardinality(Nullable(String))', '3', 0, 'MergeTree'],
        ['demo', 'daily', 'day', 'Date', '1', 0, 'MaterializedView'],
      ],
    ),
  );
  const { tables } = await extractSchema(conn());
  assert.match(requests[0].sql, /FROM system\.columns/);
  assert.match(requests[0].sql, /NOT IN \('system', 'INFORMATION_SCHEMA', 'information_schema'\)/);
  assert.equal(tables.length, 2);
  const [orders, daily] = tables;
  assert.deepEqual(
    { name: orders.name, type: orders.type, schema: orders.schema },
    { name: 'orders', type: 'TABLE', schema: 'demo' },
  );
  assert.deepEqual(orders.columns.map((c) => [c.name, c.typeName, c.primaryKey, c.primaryKeySequenceId, c.nullable]), [
    ['id', 'UInt64', true, 1, false],
    ['amount', 'Decimal(12, 2)', false, 0, false],
    ['note', 'String', false, 0, true],
  ]);
  assert.equal(orders.columns[1].precision, 12);
  assert.equal(orders.columns[1].scale, 2);
  assert.deepEqual(orders.columns[0].foreignKeys, []);
  assert.equal(daily.type, 'VIEW');
  assert.equal('keys' in daily, false);
});

test('listDatabases asks in the default database, without system databases', async () => {
  const requests = server(() => json([{ name: 'name', type: 'String' }], [['default'], ['demo']]));
  assert.deepEqual(await listDatabases(conn({ database: 'missing' })), ['default', 'demo']);
  assert.equal(requests[0].params.get('database'), 'default');
  assert.match(requests[0].sql, /FROM system\.databases/);
});

// --------------------------------------------------------------- helpers

test('splitStatements keeps semicolons in strings, names and comments', () => {
  assert.deepEqual(splitStatements("SELECT 'a;b'; SELECT `c;d`;\n-- x;\nSELECT 1 /* ; */;"), [
    "SELECT 'a;b'",
    'SELECT `c;d`',
    '-- x;\nSELECT 1 /* ; */',
  ]);
  assert.deepEqual(splitStatements("SELECT 'it''s; \\' ;'"), ["SELECT 'it''s; \\' ;'"]);
  assert.deepEqual(splitStatements(';;  -- only a comment\n'), []);
});

test('the notebook row cap is put on the query itself', () => {
  const wrap = (sql) => `SELECT * FROM (\n${sql}\n) AS rs_result LIMIT 100`;
  assert.equal(studioPaging(wrap('SELECT * FROM t ORDER BY x;')), 'SELECT * FROM t ORDER BY x\nLIMIT 100');
  assert.equal(studioPaging(wrap('SELECT * FROM t -- note')), 'SELECT * FROM t -- note\nLIMIT 100');
  assert.equal(studioPaging(wrap('SELECT * FROM (SELECT 1 LIMIT 5) AS s')), 'SELECT * FROM (SELECT 1 LIMIT 5) AS s\nLIMIT 100');
  ['SELECT * FROM t LIMIT 5', 'SELECT 1 FORMAT CSV', 'SELECT 1 SETTINGS max_threads = 1', 'SELECT 1 OFFSET 2 ROWS'].forEach((sql) =>
    assert.equal(studioPaging(wrap(sql)), wrap(sql)),
  );
  assert.equal(studioPaging('SELECT 1'), 'SELECT 1');
});

test('small helpers: names, cells, types, messages, big integers', () => {
  assert.deepEqual(uniqueNames([{ name: 'a' }, { name: 'a' }, {}, { name: 'a' }]), ['a', 'a_2', 'column3', 'a_3']);
  assert.equal(toCell({ a: 1 }), '{"a":1}');
  assert.equal(toCell(null), null);
  assert.equal(toCell(5), 5);
  assert.equal(typeLabel('LowCardinality(Nullable(String))'), 'String');
  assert.equal(typeLabel('Array(Nullable(Int8))'), 'Array(Nullable(Int8))');
  assert.equal(cleanMessage('Code: 1. X (version 24.3.2.23 (official build))'), 'Code: 1. X');
  assert.equal(cleanMessage('{"exception":"Code: 2. Y (version 25.8.1.1)"}'), 'Code: 2. Y');
  assert.equal(cleanMessage('{not json'), '{not json');
  assert.deepEqual(JSON.parse('[9007199254740993, 5, 1.5e300]', keepBigIntegers), ['9007199254740993', 5, 1.5e300]);
});

test('sameTarget, nameHint and agentHint', () => {
  assert.equal(sameTarget(conn({ host: 'CH' }), conn({ host: 'ch' })), true);
  assert.equal(sameTarget(conn(), conn({ database: 'other' })), false);
  assert.equal(sameTarget(conn({ port: undefined }), conn({ port: 8123 })), true);
  assert.equal(nameHint(conn()), 'demo');
  assert.equal(nameHint(conn({ database: 'default' })), 'localhost');
  assert.match(agentHint(), /ClickHouse/);
});
