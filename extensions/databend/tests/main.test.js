// The main half against a stand-in for Databend's HTTP query API: what
// Studio is given, the dbt profile, the JDBC URL, results, sessions, Stop
// and errors.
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
  messageOf,
  uniqueNames,
  toCell,
  typeLabel,
  splitStatements,
  withEmptyDefault,
  studioPaging,
  requestOptions,
  SYSTEM_DATABASES,
  setTransport,
} = extension.internals;

const conn = (extra = {}) => ({
  type: 'databend',
  name: 'local',
  host: 'localhost',
  port: 8000,
  username: 'databend',
  password: 'pw',
  database: 'demo',
  ssl: false,
  ...extra,
});
const refs = { env: (field) => `{{ env_var("db-${field}-local") }}` };

const page = (fields) => ({
  status: 200,
  body: JSON.stringify({ id: 'q1', node_id: 'n1', state: 'Succeeded', error: null, schema: [], data: [], ...fields }),
});

// `answer(sql, request)` gives a page (or a promise of one). Every request
// is kept; `sql` is null for a GET of a later page. A kill page answers
// empty. The statement 'WAIT' runs until the request is dropped.
const server = (answer) => {
  const requests = [];
  setTransport(async (options, body, signal) => {
    const request = { options, body: body ? JSON.parse(body) : null, signal };
    requests.push(request);
    if (options.method === 'GET' && /\/kill$/.test(options.path)) return { status: 200, body: '' };
    const sql = request.body ? request.body.sql : null;
    if (sql === 'WAIT' || (sql === null && /\/wait$/.test(options.path))) {
      return new Promise((resolve, reject) => {
        if (signal) signal.addEventListener('abort', () => reject(Object.assign(new Error('Query cancelled'), { cancelled: true })));
      });
    }
    return answer(sql, request);
  });
  return requests;
};

test.afterEach(() => setTransport(null));

test('activate registers the connection type and the database picker', () => {
  const registered = [];
  const handlers = new Map();
  extension.activate({
    connections: { register: (d) => registered.push(d) },
    ipc: { handle: (channel, fn) => handlers.set(channel, fn) },
    log: { info: () => {} },
  });
  assert.equal(registered.length, 1);
  assert.equal(registered[0].descriptor.type, 'databend');
  assert.ok(registered[0].integrations['rosetta.dbt']);
  assert.ok(registered[0].integrations['rosetta.rosetta-cli']);
  assert.ok(handlers.has('databend:list-databases'));
});

test('the descriptor names Databend and its SQL rules', () => {
  assert.equal(descriptor.displayName, 'Databend');
  assert.deepEqual(descriptor.sql.rules, { quote: 'double', folding: 'lower', limit: 'limit' });
  assert.ok(descriptor.aliases.includes('databend-cloud'));
});

test('the dbt profile is dbt-databend-cloud with the database as the schema', () => {
  assert.equal(dbtSupport.adapterType, 'databend');
  assert.equal(dbtSupport.adapterPackage, 'dbt-databend-cloud');
  assert.deepEqual(dbtSupport.toProfileOutput(conn(), refs), {
    type: 'databend',
    host: 'localhost',
    port: 8000,
    username: '{{ env_var("db-user-local") }}',
    password: '{{ env_var("db-password-local", "") }}',
    schema: 'demo',
    secure: false,
    threads: 4,
  });
  const cloud = dbtSupport.toProfileOutput(conn({ host: 't--w.gw.aws-us-east-2.default.databend.com', port: '', ssl: true }), refs);
  assert.equal(cloud.port, 443);
  assert.equal(cloud.secure, true);
});

test('a profiles.yml output becomes a connection without secrets', () => {
  assert.deepEqual(
    dbtSupport.fromProfileOutput({ type: 'databend', host: 'h', port: 443, username: 'cloudapp', password: 'x', schema: 'sales', secure: true }),
    { host: 'h', port: 443, database: 'sales', ssl: true, trustServerCertificate: false, username: 'cloudapp' },
  );
  const templated = dbtSupport.fromProfileOutput({ host: 'h', username: '{{ env_var("U") }}' });
  assert.equal(templated.username, undefined);
  assert.equal(templated.port, 8000);
  assert.equal(templated.database, 'default');
});

test('the JDBC URL is the Databend driver URL', () => {
  assert.equal(rosettaSupport.toJdbcUrl(conn()), 'jdbc:databend://localhost:8000/demo?ssl=false');
  assert.equal(rosettaSupport.toJdbcUrl(conn({ ssl: true, port: undefined })), 'jdbc:databend://localhost:443/demo?ssl=true');
});

test('validate asks for a host, a user and a database, and a sane port', async () => {
  await validate(conn());
  await assert.rejects(validate(conn({ host: ' ' })), /Host is required/);
  await assert.rejects(validate(conn({ username: '' })), /User is required/);
  await assert.rejects(validate(conn({ database: '' })), /Database is required/);
  await assert.rejects(validate(conn({ port: 70000 })), /Port must be/);
});

test('requests use basic auth, HTTP by default and HTTPS when asked', () => {
  const plain = requestOptions(conn(), 'POST', '/v1/query/');
  assert.equal(plain.protocol, 'http:');
  assert.equal(plain.port, 8000);
  assert.equal(plain.headers.Authorization, `Basic ${Buffer.from('databend:pw').toString('base64')}`);
  const secure = requestOptions(conn({ ssl: true, port: '' }), 'POST', '/v1/query/');
  assert.equal(secure.protocol, 'https:');
  assert.equal(secure.port, 443);
  assert.equal(secure.rejectUnauthorized, true);
  assert.equal(requestOptions(conn({ ssl: true, trustServerCertificate: true }), 'GET', '/').rejectUnauthorized, false);
});

test('Test Connection runs SELECT 1 in the database', async () => {
  const requests = server(() => page({ schema: [{ name: 'ok', type: 'UInt8' }], data: [['1']] }));
  assert.equal(await testConnection(conn()), true);
  assert.equal(requests[0].body.sql, 'SELECT 1 AS ok');
  assert.deepEqual(requests[0].body.session, { database: 'demo' });
});

test('a wrong password reads as such', async () => {
  server(() => ({ status: 401, body: '{"error":{"code":401,"message":"wrong password"}}' }));
  await assert.rejects(testConnection(conn()), /not accepted/);
});

test('a query returns typed rows and fields, following every page', async () => {
  const requests = server((sql, request) => {
    if (sql) {
      return page({
        state: 'Running',
        schema: [
          { name: 'id', type: 'Int64' },
          { name: 'name', type: 'Nullable(String)' },
          { name: 'big', type: 'Int64' },
          { name: 'price', type: 'Decimal(10, 2)' },
          { name: 'ok', type: 'Boolean' },
          { name: 'f', type: 'Float64' },
        ],
        data: [['1', 'a', '9007199254740993', '1.50', 'true', '1.25']],
        next_uri: '/v1/query/q1/page/1',
        kill_uri: '/v1/query/q1/kill',
      });
    }
    assert.equal(request.options.headers['X-DATABEND-STICKY-NODE'], 'n1');
    return page({ data: [['2', null, '5', '2.00', 'false', null]] });
  });
  const result = await query(conn(), 'SELECT * FROM t');
  assert.equal(result.success, true);
  assert.equal(result.rowCount, 2);
  assert.deepEqual(result.data[0], { id: 1, name: 'a', big: '9007199254740993', price: '1.50', ok: true, f: 1.25 });
  assert.deepEqual(result.data[1], { id: 2, name: null, big: 5, price: '2.00', ok: false, f: null });
  assert.deepEqual(result.fields.map((f) => f.type), ['Int64', 'String', 'Int64', 'Decimal(10, 2)', 'Boolean', 'Float64']);
  assert.equal(requests.length, 2);
});

test('several statements run one by one, the session carried from each to the next', async () => {
  const requests = server((sql) => {
    if (sql === 'USE other') return page({ session: { database: 'other' }, next_uri: '/v1/query/q1/final' });
    if (sql === null) return page({ session: null });
    return page({ schema: [{ name: 'x', type: 'UInt8' }], data: [['1']] });
  });
  const result = await query(conn(), "USE other; SELECT 'a;b' AS x; -- done");
  assert.equal(result.success, true);
  const posts = requests.filter((r) => r.options.method === 'POST');
  assert.deepEqual(posts.map((r) => r.body.sql), ['USE other', "SELECT 'a;b' AS x"]);
  assert.deepEqual(posts[1].body.session, { database: 'other' });
});

test('a statement without rows answers with no data', async () => {
  server(() => page({ stats: { write_progress: { rows: 3 } } }));
  assert.deepEqual(await query(conn(), 'DELETE FROM t'), { success: true, data: [], fields: [], rowCount: 3 });
});

test('an error from Databend is shown in its own words', async () => {
  server(() => page({ state: 'Failed', error: { code: 1025, message: 'error: \n  --> SQL:1:15\nUnknown table nope' } }));
  const result = await query(conn(), 'SELECT * FROM nope');
  assert.equal(result.success, false);
  assert.equal(result.error, '--> SQL:1:15\nUnknown table nope');
});

test('Stop kills the running statement and reads as cancelled', async () => {
  let cancel = null;
  const requests = server(() => page({ state: 'Running', next_uri: '/v1/query/q9/wait', kill_uri: '/v1/query/q9/kill' }));
  const running = query(conn(), 'SELECT slow()', { onCancelable: (fn) => (cancel = fn) });
  await new Promise((resolve) => setTimeout(resolve, 20));
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  const kill = requests.find((r) => r.options.path === '/v1/query/q9/kill');
  assert.ok(kill, 'the kill page was asked for');
  assert.equal(kill.options.headers['X-DATABEND-STICKY-NODE'], 'n1');
});

test('Stop during the first request drops it', async () => {
  let cancel = null;
  server(() => page({}));
  const running = query(conn(), 'WAIT', { onCancelable: (fn) => (cancel = fn) });
  await new Promise((resolve) => setTimeout(resolve, 10));
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
});

test("Studio's notebook row cap is put on the query itself", () => {
  assert.equal(studioPaging('SELECT * FROM (\nSELECT a FROM t ORDER BY a\n) AS rs_result LIMIT 5'), 'SELECT a FROM t ORDER BY a\nLIMIT 5');
  const limited = 'SELECT * FROM (\nSELECT a FROM t LIMIT 2\n) AS rs_result LIMIT 5';
  assert.equal(studioPaging(limited), limited);
  assert.equal(studioPaging('SELECT 1'), 'SELECT 1');
});

test('splitStatements keeps strings, quoted names and comments whole', () => {
  assert.deepEqual(splitStatements("SELECT ';'; SELECT \"a;b\" FROM t;\n-- c;\n/* d; */ SELECT 2;"), [
    "SELECT ';'",
    'SELECT "a;b" FROM t',
    '-- c;\n/* d; */ SELECT 2',
  ]);
  assert.deepEqual(splitStatements('  ;  ; '), []);
  assert.deepEqual(splitStatements('CREATE FUNCTION f AS $$ a; b $$; SELECT 1'), ['CREATE FUNCTION f AS $$ a; b $$', 'SELECT 1']);
});

test('the Data tree shows user tables and views from information_schema', async () => {
  const requests = server((sql) => {
    if (/FROM information_schema\.tables/.test(sql)) {
      return page({
        schema: [{ name: 'table_schema' }, { name: 'table_name' }, { name: 'table_type' }],
        data: [
          ['demo', 'orders', 'BASE TABLE'],
          ['demo', 'totals', 'VIEW'],
        ],
      });
    }
    return page({
      schema: [
        'TABLE_SCHEMA',
        'TABLE_NAME',
        'COLUMN_NAME',
        'ORDINAL_POSITION',
        'DATA_TYPE',
        'IS_NULLABLE',
        'NUMERIC_PRECISION',
        'NUMERIC_SCALE',
        'CHARACTER_MAXIMUM_LENGTH',
      ].map((name) => ({ name })),
      data: [
        ['demo', 'orders', 'id', '1', 'BIGINT', 'NO', '19', '0', null],
        ['demo', 'orders', 'amount', '2', 'DECIMAL(10, 2)', 'YES', '10', '2', null],
        ['demo', 'totals', 'total', '1', 'DECIMAL(38, 2)', 'YES', null, null, null],
      ],
    });
  });
  const { tables } = await extractSchema(conn());
  assert.deepEqual(
    tables.map((t) => [t.schema, t.name, t.type, t.columns.length]),
    [
      ['demo', 'orders', 'TABLE', 2],
      ['demo', 'totals', 'VIEW', 1],
    ],
  );
  assert.equal(tables[0].columns[1].nullable, true);
  assert.equal(tables[0].columns[1].scale, 2);
  SYSTEM_DATABASES.forEach((name) => assert.ok(requests[0].body.sql.includes(`'${name}'`), name));
});

test('the database picker leaves out system databases', async () => {
  const requests = server(() =>
    page({ schema: [{ name: 'Database' }], data: [['system'], ['sales'], ['default'], ['information_schema'], ['system_history']] }),
  );
  assert.deepEqual(await listDatabases(conn({ database: '' })), ['default', 'sales']);
  assert.equal(requests[0].body.session, undefined);
});

test('the picker needs a host and a user, not a database', async () => {
  await assert.rejects(listDatabases({ host: '', username: 'u' }), /Host is required/);
  await assert.rejects(listDatabases({ host: 'h' }), /User is required/);
});

test('values are typed only where nothing is lost', () => {
  assert.equal(toCell('42', 'Nullable(Int32)'), 42);
  assert.equal(toCell('18446744073709551615', 'UInt64'), '18446744073709551615');
  assert.equal(toCell('2.5', 'Float32'), 2.5);
  assert.equal(toCell('1', 'Boolean'), true);
  assert.equal(toCell('0.10', 'Decimal(10, 2)'), '0.10');
  assert.equal(toCell('2024-01-02', 'Date'), '2024-01-02');
  assert.equal(toCell(null, 'Int32'), null);
  assert.equal(typeLabel('Nullable(Array(Int32))'), 'Array(Int32)');
});

test('repeated column names get a number', () => {
  assert.deepEqual(uniqueNames([{ name: 'a' }, { name: 'a' }, {}]), ['a', 'a_2', 'column3']);
});

test('network errors are put in plain words', () => {
  assert.match(messageOf({ code: 'ECONNREFUSED', address: 'h', port: 8000 }), /Nothing answers at h:8000/);
  assert.match(messageOf({ code: 'ENOTFOUND', hostname: 'nope' }), /nope was not found/);
  assert.match(messageOf({ code: 'EPROTO', message: 'wrong version number' }), /Use HTTPS/);
  assert.match(messageOf(new Error('self-signed certificate')), /Trust the server certificate/);
});

test('sameTarget, nameHint, agentHint and the password default', () => {
  assert.equal(sameTarget(conn(), conn({ host: 'LOCALHOST', name: 'other' })), true);
  assert.equal(sameTarget(conn(), conn({ database: 'other' })), false);
  assert.equal(nameHint(conn()), 'demo');
  assert.match(agentHint(), /Databend/);
  assert.equal(withEmptyDefault('{{ env_var("db-password-x") }}'), '{{ env_var("db-password-x", "") }}');
});
