// The main half against a stand-in for Proton's HTTP port: what Studio is
// given, the dbt profile, the JDBC URL, results, streaming queries, Stop and
// errors.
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
  isNullableType,
  decimalOf,
  kindOf,
  cleanMessage,
  keepBigIntegers,
  repairTruncated,
  isStreaming,
  streamSecondsOf,
  withEmptyDefault,
  studioPaging,
  readOnlyServers,
  setTransport,
} = extension.internals;

// ------------------------------------------------- a stand-in server

const json = (meta, data) => ({ status: 200, headers: {}, body: JSON.stringify({ meta, data, rows: data.length }) });
const fail = (status, message) => ({ status, headers: {}, body: `${message} (version 3.0.34-rc.0)\n` });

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
      return json([{ name: 'kill_status', type: 'string' }], [['finished']]);
    }
    return answer(request.sql, request);
  });
  return requests;
};

const conn = (extra = {}) => ({ type: 'proton', name: 'local', host: 'localhost', port: 8123, username: 'studio', password: 'pw', database: 'demo', ...extra });
const refs = { env: (field) => `{{ env_var("db-${field}-local") }}`, envInt: (field) => `{{ env_var("db-${field}-local") | as_number }}` };
const basic = (user, password) => `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;

test.afterEach(() => {
  setTransport(null);
  readOnlyServers.clear();
});

// ------------------------------------------------------------- what Studio is given

test('the descriptor names the type, dialect and quoting', () => {
  assert.equal(descriptor.type, 'proton');
  assert.equal(descriptor.displayName, 'Timeplus Proton');
  assert.deepEqual(descriptor.aliases, ['timeplus']);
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
  assert.equal(typeof handlers['proton:list-databases'], 'function');
  assert.equal(logs.length, 1);

  server(() => json([{ name: 'name', type: 'string' }], [['dbt_demo'], ['demo']]));
  assert.deepEqual(await handlers['proton:list-databases'](null, conn()), { ok: true, items: ['dbt_demo', 'demo'] });
  assert.deepEqual(await handlers['proton:list-databases'](null, { host: '' }), { ok: false, error: 'Host is required' });
  extension.deactivate();
});

// ------------------------------------------------------------------- dbt

test('the dbt profile uses the native historical port, env references and an empty password default', () => {
  assert.deepEqual(dbtSupport.toProfileOutput(conn(), refs), {
    type: 'timeplus',
    host: 'localhost',
    port: 7587,
    user: '{{ env_var("db-user-local") }}',
    password: '{{ env_var("db-password-local", "") }}',
    schema: 'demo',
    secure: false,
    verify: false,
    threads: 4,
  });
  assert.equal(dbtSupport.adapterType, 'timeplus');
  assert.equal(dbtSupport.adapterPackage, 'dbt-timeplus');
  const tls = dbtSupport.toProfileOutput(conn({ secure: true, nativePort: '9441', database: '' }), refs);
  assert.equal(tls.port, 9441);
  assert.equal(tls.secure, true);
  assert.equal(tls.verify, true);
  assert.equal(tls.schema, 'default');
  assert.equal(dbtSupport.toProfileOutput(conn({ secure: true, trustServerCertificate: true }), refs).verify, false);
});

test('an imported profile becomes a connection: its port is the dbt port', () => {
  assert.deepEqual(dbtSupport.fromProfileOutput({ host: 'tp', port: 8463, user: 'u', schema: 'marts' }), {
    host: 'tp',
    port: 8123,
    nativePort: 8463,
    secure: false,
    trustServerCertificate: false,
    database: 'marts',
    username: 'u',
  });
  const other = dbtSupport.fromProfileOutput({ host: 'tp', secure: 'true', verify: false, user: '{{ env_var("U") }}' });
  assert.equal(other.nativePort, 7587);
  assert.equal(other.trustServerCertificate, true);
  assert.equal(other.username, undefined);
  assert.equal(other.database, 'default');
});

test('withEmptyDefault only touches a bare env_var reference', () => {
  assert.equal(withEmptyDefault('{{ env_var("x") }}'), '{{ env_var("x", "") }}');
  assert.equal(withEmptyDefault("{{ env_var('x') }}"), '{{ env_var("x", "") }}');
  assert.equal(withEmptyDefault('{{ env_var("x", "d") }}'), '{{ env_var("x", "d") }}');
  assert.equal(withEmptyDefault(undefined), undefined);
});

// --------------------------------------------------------------- Rosetta

test('the JDBC URL names the HTTP port, database and TLS check', () => {
  assert.equal(rosettaSupport.toJdbcUrl(conn()), 'jdbc:proton://localhost:8123/demo');
  assert.equal(
    rosettaSupport.toJdbcUrl(conn({ port: 8443, secure: true, database: '' })),
    'jdbc:proton://localhost:8443/default?ssl=true&sslmode=strict',
  );
  assert.equal(rosettaSupport.toJdbcUrl(conn({ secure: true, trustServerCertificate: true })), 'jdbc:proton://localhost:8123/demo?ssl=true&sslmode=none');
});

// --------------------------------------------------------------- the form's checks

test('validate wants a host name, the HTTP port and a sane streaming window', async () => {
  await validate(conn());
  await validate(conn({ port: '', nativePort: 8463, streamSeconds: '0' }));
  await assert.rejects(validate(conn({ host: ' ' })), /Host is required/);
  await assert.rejects(validate(conn({ host: 'http://localhost' })), /without http/);
  await assert.rejects(validate(conn({ host: 'tp/db' })), /without http/);
  await assert.rejects(validate(conn({ port: 70000 })), /between 1 and 65535/);
  await assert.rejects(validate(conn({ port: 3218 })), /REST API port.*8123/);
  await assert.rejects(validate(conn({ port: 8463 })), /native \(streaming\) port/);
  await assert.rejects(validate(conn({ port: 7587 })), /native port/);
  await assert.rejects(validate(conn({ nativePort: 'x' })), /dbt port/);
  await assert.rejects(validate(conn({ streamSeconds: -1 })), /seconds from 0 to 3600/);
});

// --------------------------------------------------------------- requests

test('test sends SELECT 1 with basic auth, the database and exact settings', async () => {
  const requests = server(() => json([{ name: 'ok', type: 'uint8' }], [[1]]));
  assert.equal(await testConnection(conn()), true);
  const [{ options, sql, params }] = requests;
  assert.equal(sql, 'SELECT 1 AS ok');
  assert.equal(options.method, 'POST');
  assert.equal(options.protocol, 'http:');
  assert.equal(options.hostname, 'localhost');
  assert.equal(options.port, 8123);
  // Proton ignores X-ClickHouse-User and would run the query as `default`.
  assert.equal(options.headers.Authorization, basic('studio', 'pw'));
  assert.equal('X-ClickHouse-User' in options.headers, false);
  assert.equal(params.get('database'), 'demo');
  assert.equal(params.get('default_format'), 'JSONCompact');
  assert.equal(params.get('output_format_json_quote_64bit_integers'), '1');
  assert.equal(params.get('output_format_json_quote_decimals'), '1');
  assert.equal(params.has('session_id'), false);
  assert.equal(params.has('max_execution_time'), false);
});

test('the default user without a password; TLS checks the certificate unless trusted', async () => {
  const requests = server(() => json([{ name: 'ok', type: 'uint8' }], [[1]]));
  await testConnection(conn({ username: '', password: undefined, database: '', secure: true, port: 8443 }));
  await testConnection(conn({ secure: true, trustServerCertificate: true }));
  const [first, second] = requests.map((r) => r.options);
  assert.equal(first.headers.Authorization, basic('default', ''));
  assert.equal(first.protocol, 'https:');
  assert.equal(first.port, 8443);
  assert.equal(first.rejectUnauthorized, true);
  assert.equal(first.servername, 'localhost');
  assert.equal(requests[0].params.get('database'), 'default');
  assert.equal(second.rejectUnauthorized, false);
});

test('test turns network and grant errors into words a user can act on', async () => {
  const error = (code, message = code) => () => {
    throw Object.assign(new Error(message), { code });
  };
  server(error('ECONNREFUSED'));
  await assert.rejects(testConnection(conn()), /Nothing answers at localhost:8123.*8123/);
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
  server(() => fail(500, 'Code: 497. DB::Exception: default: Not enough privileges. (ACCESS_DENIED)'));
  assert.match((await query(conn(), 'SELECT * FROM demo.flights')).error, /may use only the `default` database/);
});

// --------------------------------------------------------------- results

test('a SELECT on a stream gives row objects, field types and exact numbers', async () => {
  server(() => ({
    status: 200,
    headers: {},
    body:
      '{"meta":[{"name":"id","type":"int64"},{"name":"x","type":"decimal(10, 2)"},{"name":"tags","type":"array(string)"},' +
      '{"name":"x","type":"nullable(string)"},{"name":"_tp_time","type":"datetime64(3, \'UTC\')"}],' +
      '"data":[["9007199254740993","1.50",["a","b"],null,"2026-12-16 23:36:28.858"]],"rows":1}',
  }));
  const result = await query(conn(), 'SELECT id, x, tags, x, _tp_time FROM flights');
  assert.deepEqual(result, {
    success: true,
    data: [{ id: '9007199254740993', x: '1.50', tags: '["a","b"]', x_2: null, _tp_time: '2026-12-16 23:36:28.858' }],
    fields: [
      { name: 'id', type: -1, dataTypeName: 'int64' },
      { name: 'x', type: -1, dataTypeName: 'decimal(10, 2)' },
      { name: 'tags', type: -1, dataTypeName: 'array(string)' },
      { name: 'x_2', type: -1, dataTypeName: 'nullable(string)' },
      { name: '_tp_time', type: -1, dataTypeName: "datetime64(3, 'UTC')" },
    ],
    rowCount: 1,
  });
});

test('a statement without rows, and an empty run, give an empty result', async () => {
  server(() => ({ status: 200, headers: {}, body: '' }));
  assert.deepEqual(await query(conn(), 'CREATE STREAM t (id int64)'), { success: true, data: [], fields: [], rowCount: 0 });
  assert.deepEqual(await query(conn(), ' ; -- nothing\n'), { success: true, data: [], fields: [], rowCount: 0 });
});

test('several statements share one session and show the last result', async () => {
  const requests = server((sql) => (sql.startsWith('SELECT') ? json([{ name: 'v', type: 'string' }], [['3']]) : { status: 200, headers: {}, body: '' }));
  const result = await query(conn(), "SET max_threads = 3;\nSELECT get_setting('max_threads') AS v; ");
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
  server(() => fail(404, "Code: 60. DB::Exception: Stream demo.nope doesn't exist. (UNKNOWN_STREAM)"));
  assert.deepEqual(await query(conn(), 'SELECT * FROM nope'), {
    success: false,
    error: "Code: 60. DB::Exception: Stream demo.nope doesn't exist. (UNKNOWN_STREAM)",
  });
  server(() => ({ status: 200, headers: {}, body: '{"meta":[{"name":"x","type":"uint8"}],"data":[[0],[0]],"rows":2,"exception":"Code: 395. DB::Exception: boom. (FUNCTION_THROW_IF_VALUE_IS_NON_ZERO) (version 3.0.34-rc.0)"}' }));
  assert.equal((await query(conn(), "SELECT throw_if(number = 3, 'boom') FROM numbers(10)")).error, 'Code: 395. DB::Exception: boom. (FUNCTION_THROW_IF_VALUE_IS_NON_ZERO)');
  server(() => ({ status: 502, headers: {}, body: '' }));
  assert.equal((await query(conn(), 'SELECT 1')).error, 'Proton answered HTTP 502');
});

test('a read-only user gets the query again without settings, with big integers kept as text', async () => {
  const requests = server((_sql, request) =>
    request.params.has('output_format_json_quote_64bit_integers')
      ? fail(500, "Code: 164. DB::Exception: Cannot modify 'output_format_json_quote_64bit_integers' setting in readonly mode. (READONLY)")
      : { status: 200, headers: {}, body: '{"meta":[{"name":"u","type":"uint64"},{"name":"s","type":"uint8"}],"data":[[18446744073709551615, 7]]}' },
  );
  const result = await query(conn({ username: 'reader', password: '' }), 'SELECT u, s');
  assert.deepEqual(result.data, [{ u: '18446744073709551615', s: 7 }]);
  assert.equal(requests.length, 2);
  await query(conn({ username: 'reader', password: '' }), 'SELECT u, s');
  assert.equal(requests.length, 3);
  assert.equal(requests[2].params.has('output_format_json_quote_decimals'), false);
});

// --------------------------------------------------------------- streaming queries

test('a streaming query gets the time window and keeps the rows of a cut-off answer', async () => {
  const requests = server(() => ({ status: 200, headers: {}, body: '{\n\t"meta":\n\t[\n\t\t{"name": "flight_id", "type": "int64"}\n\t],\n\n\t"data":\n\t[\n\t\t["1"],\n\t\t["2"]' }));
  const result = await query(conn({ streamSeconds: 3 }), "SELECT flight_id FROM flights SETTINGS query_mode = 'streaming', seek_to = 'earliest'");
  assert.deepEqual(result.data, [{ flight_id: '1' }, { flight_id: '2' }]);
  assert.equal(requests[0].params.get('max_execution_time'), '3');
  assert.equal(requests[0].params.get('timeout_overflow_mode'), 'break');
});

test('a streaming query with no rows yet, the default window, and a session SET', async () => {
  const requests = server((sql) =>
    sql.startsWith('SET') ? { status: 200, headers: {}, body: '' } : { status: 200, headers: {}, body: '{"meta":[{"name":"n","type":"int64"}],\n"data":\n[\n' },
  );
  const result = await query(conn(), "SET query_mode='streaming'; SELECT n FROM s");
  assert.deepEqual(result, { success: true, data: [], fields: [{ name: 'n', type: -1, dataTypeName: 'int64' }], rowCount: 0 });
  assert.equal(requests[1].params.get('max_execution_time'), '10');
  // A historical query has no window: a long scan is not cut short.
  await query(conn(), 'SELECT count() FROM numbers(1e12)');
  assert.equal(requests[2].params.has('max_execution_time'), false);
  // Window 0: the streaming query runs until Stop.
  await query(conn({ streamSeconds: 0 }), "SELECT n FROM s SETTINGS query_mode='streaming'");
  assert.equal(requests[3].params.has('max_execution_time'), false);
});

test('Stop kills the query on the server by its query_id, then drops the request', async () => {
  const requests = server(() => json([], []));
  let stop = null;
  const running = query(conn(), 'WAIT', { onCancelable: (fn) => { stop = fn; } });
  await new Promise((resolve) => setImmediate(resolve));
  await stop();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  const kill = requests.find((r) => r.sql.startsWith('KILL QUERY'));
  assert.equal(kill.sql, `KILL QUERY WHERE query_id = '${requests[0].params.get('query_id')}' ASYNC`);
  assert.equal(kill.params.has('output_format_json_quote_decimals'), false);
  assert.equal(requests[0].signal.aborted, true);
});

test('Stop between statements ends the run before the next one', async () => {
  let stop = null;
  const requests = server(async () => {
    await stop();
    return { status: 200, headers: {}, body: '' };
  });
  const result = await query(conn(), 'INSERT INTO t (id) VALUES (1); INSERT INTO t (id) VALUES (2)', { onCancelable: (fn) => { stop = fn; } });
  assert.deepEqual(result, { success: false, error: 'Query cancelled' });
  assert.equal(requests.filter((r) => r.sql.startsWith('INSERT')).length, 1);
});

// --------------------------------------------------------------- the Data tree

test('extractSchema shows streams, views and columns, without _tp_sn', async () => {
  const requests = server(() =>
    json(
      [],
      [
        ['demo', 'flights', 'flight_id', 'int64', '1', 0, 'Stream'],
        ['demo', 'flights', 'fare', 'decimal(12, 2)', '2', 0, 'Stream'],
        ['demo', 'flights', 'note', 'low_cardinality(nullable(string))', '3', 0, 'Stream'],
        ['demo', 'flights', '_tp_time', "datetime64(3, 'UTC')", '4', 1, 'Stream'],
        ['demo', 'carrier_delays', 'carrier', 'string', '1', 0, 'View'],
        ['demo', 'live', 'n', 'uint64', '1', 0, 'MaterializedView'],
        ['demo', 'kafka_in', 'raw', 'string', '1', 0, 'ExternalStream'],
      ],
    ),
  );
  const { tables } = await extractSchema(conn());
  assert.match(requests[0].sql, /FROM system\.columns/);
  assert.match(requests[0].sql, /NOT IN \('system', 'INFORMATION_SCHEMA', 'information_schema', 'neutron'\)/);
  assert.match(requests[0].sql, /c\.name != '_tp_sn'/);
  assert.deepEqual(tables.map((t) => [t.schema, t.name, t.type]), [
    ['demo', 'flights', 'TABLE'],
    ['demo', 'carrier_delays', 'VIEW'],
    ['demo', 'live', 'VIEW'],
    ['demo', 'kafka_in', 'TABLE'],
  ]);
  const [flights] = tables;
  assert.deepEqual(flights.columns.map((c) => [c.name, c.typeName, c.primaryKey, c.primaryKeySequenceId, c.nullable]), [
    ['flight_id', 'int64', false, 0, false],
    ['fare', 'decimal(12, 2)', false, 0, false],
    ['note', 'string', false, 0, true],
    ['_tp_time', "datetime64(3, 'UTC')", true, 1, false],
  ]);
  assert.equal(flights.columns[1].precision, 12);
  assert.equal(flights.columns[1].scale, 2);
  assert.deepEqual(flights.columns[0].foreignKeys, []);
  assert.equal('keys' in flights, false);
});

test('listDatabases asks in the default database, without system databases', async () => {
  const requests = server(() => json([{ name: 'name', type: 'string' }], [['default'], ['demo']]));
  assert.deepEqual(await listDatabases(conn({ database: 'missing' })), ['default', 'demo']);
  assert.equal(requests[0].params.get('database'), 'default');
  assert.match(requests[0].sql, /FROM system\.databases/);
  assert.match(requests[0].sql, /'neutron'/);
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

test('the notebook row cap goes on the query, in front of EMIT and SETTINGS', () => {
  const wrap = (sql) => `SELECT * FROM (\n${sql}\n) AS rs_result LIMIT 100`;
  assert.equal(studioPaging(wrap('SELECT * FROM t ORDER BY x;')), 'SELECT * FROM t ORDER BY x\nLIMIT 100');
  assert.equal(studioPaging(wrap('SELECT * FROM t -- note')), 'SELECT * FROM t -- note\nLIMIT 100');
  assert.equal(studioPaging(wrap('SELECT * FROM (SELECT 1 LIMIT 5) AS s')), 'SELECT * FROM (SELECT 1 LIMIT 5) AS s\nLIMIT 100');
  assert.equal(
    studioPaging(wrap("SELECT id FROM s SETTINGS query_mode='streaming', seek_to='earliest'")),
    "SELECT id FROM s\nLIMIT 100\nSETTINGS query_mode='streaming', seek_to='earliest'",
  );
  assert.equal(studioPaging(wrap('SELECT count() FROM s EMIT PERIODIC 1s')), 'SELECT count() FROM s\nLIMIT 100\nEMIT PERIODIC 1s');
  assert.equal(studioPaging(wrap("SELECT 'SETTINGS' AS w FROM s")), "SELECT 'SETTINGS' AS w FROM s\nLIMIT 100");
  ['SELECT * FROM t LIMIT 5', 'SELECT 1 FORMAT CSV', 'SELECT 1 OFFSET 2 ROWS'].forEach((sql) => assert.equal(studioPaging(wrap(sql)), wrap(sql)));
  assert.equal(studioPaging('SELECT 1'), 'SELECT 1');
});

test('streaming helpers: detection, window and repair of a cut-off answer', () => {
  assert.equal(isStreaming("SELECT * FROM s SETTINGS query_mode = 'streaming'"), true);
  assert.equal(isStreaming("SET QUERY_MODE='streaming'"), true);
  assert.equal(isStreaming('SELECT * FROM table(s)'), false);
  assert.equal(streamSecondsOf({}), 10);
  assert.equal(streamSecondsOf({ streamSeconds: '0' }), 0);
  assert.equal(streamSecondsOf({ streamSeconds: 'x' }), 10);
  assert.deepEqual(repairTruncated('{"meta":[{"name":"a","type":"int64"}],"data":[["1"],'), { meta: [{ name: 'a', type: 'int64' }], data: [['1']] });
  assert.deepEqual(repairTruncated('{"meta":[],"data":[\n').data, []);
  assert.equal(repairTruncated('not json'), null);
});

test('small helpers: names, cells, types, messages, big integers', () => {
  assert.deepEqual(uniqueNames([{ name: 'a' }, { name: 'a' }, {}, { name: 'a' }]), ['a', 'a_2', 'column3', 'a_3']);
  assert.equal(toCell({ a: 1 }), '{"a":1}');
  assert.equal(toCell(null), null);
  assert.equal(toCell(5), 5);
  assert.equal(typeLabel('low_cardinality(nullable(string))'), 'string');
  assert.equal(typeLabel('LowCardinality(Nullable(String))'), 'String');
  assert.equal(typeLabel('array(nullable(int8))'), 'array(nullable(int8))');
  assert.equal(isNullableType('nullable(int8)'), true);
  assert.equal(isNullableType('array(nullable(int8))'), false);
  assert.deepEqual(decimalOf('decimal64(4)'), { precision: 18, scale: 4 });
  assert.deepEqual(decimalOf('nullable(decimal(9, 2))'), { precision: 9, scale: 2 });
  assert.equal(kindOf('MaterializedView'), 'VIEW');
  assert.equal(kindOf('Random'), 'TABLE');
  assert.equal(cleanMessage('Code: 1. X (version 3.0.34-rc.0)'), 'Code: 1. X');
  assert.equal(cleanMessage('{"exception":"Code: 2. Y (version 1.6.10)"}'), 'Code: 2. Y');
  assert.equal(cleanMessage('{not json'), '{not json');
  assert.deepEqual(JSON.parse('[9007199254740993, 5, 1.5e300]', keepBigIntegers), ['9007199254740993', 5, 1.5e300]);
});

test('sameTarget, nameHint and agentHint', () => {
  assert.equal(sameTarget(conn({ host: 'TP' }), conn({ host: 'tp' })), true);
  assert.equal(sameTarget(conn(), conn({ database: 'other' })), false);
  assert.equal(sameTarget(conn({ port: undefined }), conn({ port: 8123 })), true);
  assert.equal(nameHint(conn()), 'demo');
  assert.equal(nameHint(conn({ database: 'default' })), 'localhost');
  assert.match(agentHint(), /Timeplus Proton/);
  assert.match(agentHint(), /table\(stream\)/);
});
