// The main half against a stand-in for Firebolt's HTTP API (Firebolt Core
// and Firebolt Cloud): what Studio is given, the dbt profile, the JDBC URL,
// results, Stop and errors.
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
  sameTarget,
  nameHint,
  agentHint,
  splitStatements,
  uniqueNames,
  toCell,
  typeLabel,
  errorText,
  studioPaging,
  sessions,
  setTransport,
} = extension.internals;

const json = (meta, data, headers = {}) => ({ status: 200, headers, body: JSON.stringify({ meta, data, rows: data.length }) });
const fail = (status, description) => ({ status, headers: {}, body: JSON.stringify({ errors: [{ description }] }) });

// `answer(sql, request)` gives { status, headers, body }. Every request is
// kept. The statement 'WAIT' runs until CANCEL QUERY names its query id
// (the stand-in uses the query label as the id).
const server = (answer) => {
  const requests = [];
  const running = new Map();
  setTransport(async (options, body, signal) => {
    const url = new URL(`${options.protocol}//${options.hostname}:${options.port}${options.path}`);
    const request = { options, url, sql: body ? body.toString('utf8') : '', params: url.searchParams, signal };
    requests.push(request);
    if (request.sql === 'WAIT') {
      return new Promise((resolve, reject) => {
        running.set(url.searchParams.get('query_label'), () => resolve(fail(500, 'Query was cancelled')));
        if (signal) signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { code: 'ABORT_ERR' })));
      });
    }
    const lookup = /engine_running_queries WHERE query_label = '([^']+)'/.exec(request.sql);
    if (lookup) return json([{ name: 'query_id', type: 'text' }], running.has(lookup[1]) ? [[lookup[1]]] : []);
    const cancel = /CANCEL QUERY WHERE query_id = '([^']+)'/.exec(request.sql);
    if (cancel) {
      const stop = running.get(cancel[1]);
      if (stop) stop();
      return { status: 200, headers: {}, body: '' };
    }
    return answer(request.sql, request);
  });
  return requests;
};

const core = (extra = {}) => ({ type: 'firebolt', name: 'local', mode: 'core', host: 'localhost', port: 3473, database: 'firebolt', schema: 'public', ...extra });
const cloud = (extra = {}) => ({
  type: 'firebolt',
  name: 'prod',
  mode: 'cloud',
  account: 'acme',
  engine: 'analytics',
  database: 'sales',
  schema: 'public',
  username: 'client-id',
  password: 'client-secret',
  ...extra,
});
const refs = { env: (field) => `{{ env_var("db-${field}-local") }}` };

test.afterEach(() => {
  setTransport(null);
  sessions.clear();
});

test('the descriptor names the type, dialect and quoting', () => {
  assert.equal(descriptor.type, 'firebolt');
  assert.equal(descriptor.displayName, 'Firebolt');
  assert.equal(descriptor.capabilities.dbt, true);
  assert.equal(descriptor.sql.rules.quote, 'double');
  assert.equal(descriptor.lineageDialect, 'postgres');
});

test('activate registers the connection type, the integrations and the pickers', async () => {
  const registered = [];
  const handlers = {};
  extension.activate({
    connections: { register: (item) => registered.push(item) },
    ipc: { handle: (channel, fn) => { handlers[channel] = fn; } },
    log: { info: () => {} },
  });
  const [item] = registered;
  ['validate', 'test', 'query', 'extractSchema', 'sameTarget', 'nameHint', 'agentHint', 'dispose'].forEach((name) =>
    assert.equal(typeof item[name], 'function', name),
  );
  assert.equal(item.integrations['rosetta.dbt'], dbtSupport);
  assert.equal(item.integrations['rosetta.rosetta-cli'], rosettaSupport);
  server((sql) =>
    /catalogs/.test(sql)
      ? json([{ name: 'catalog_name', type: 'text' }], [['firebolt'], ['sales'], ['system']])
      : json([{ name: 'schema_name', type: 'text' }], [['marts'], ['public']]),
  );
  assert.deepEqual(await handlers['firebolt:list-databases'](null, core()), { ok: true, items: ['firebolt', 'sales'] });
  assert.deepEqual(await handlers['firebolt:list-schemas'](null, core()), { ok: true, items: ['marts', 'public'] });
  assert.deepEqual(await handlers['firebolt:list-databases'](null, { host: '' }), { ok: false, error: 'Host is required' });
  extension.deactivate();
});

test('the dbt profile for Firebolt Core is its URL with no login', () => {
  assert.deepEqual(dbtSupport.toProfileOutput(core({ database: 'demo', schema: 'marts' }), refs), {
    type: 'firebolt',
    url: 'http://localhost:3473',
    database: 'demo',
    schema: 'marts',
    threads: 4,
  });
  assert.equal(dbtSupport.adapterType, 'firebolt');
  assert.equal(dbtSupport.adapterPackage, 'dbt-firebolt');
  assert.equal(dbtSupport.toProfileOutput(core({ host: 'fb', secure: true, port: 443, database: '' }), refs).url, 'https://fb:443');
});

test('the dbt profile for Firebolt Cloud uses the service account from the keystore', () => {
  assert.deepEqual(dbtSupport.toProfileOutput(cloud(), refs), {
    type: 'firebolt',
    client_id: '{{ env_var("db-user-local") }}',
    client_secret: '{{ env_var("db-password-local") }}',
    account_name: 'acme',
    engine_name: 'analytics',
    database: 'sales',
    schema: 'public',
    threads: 4,
  });
  assert.equal(dbtSupport.toProfileOutput(cloud({ apiEndpoint: 'api.staging.firebolt.io' }), refs).api_endpoint, 'api.staging.firebolt.io');
});

test('an imported profile becomes a Core or Cloud connection', () => {
  assert.deepEqual(dbtSupport.fromProfileOutput({ url: 'http://fb-core:3473', database: 'demo', schema: 'marts' }), {
    mode: 'core',
    host: 'fb-core',
    port: 3473,
    secure: false,
    database: 'demo',
    schema: 'marts',
  });
  assert.deepEqual(
    dbtSupport.fromProfileOutput({ client_id: '{{ env_var("ID") }}', account_name: 'acme', engine_name: 'e', database: 'd', schema: 's' }),
    { mode: 'cloud', account: 'acme', engine: 'e', database: 'd', schema: 's' },
  );
  assert.equal(dbtSupport.fromProfileOutput({ client_id: 'abc', account_name: 'a', database: 'd' }).username, 'abc');
});

test('the JDBC URL names the database and the account or Core URL', () => {
  assert.equal(rosettaSupport.toJdbcUrl(cloud()), 'jdbc:firebolt:sales?account=acme&engine=analytics');
  assert.equal(rosettaSupport.toJdbcUrl(cloud({ engine: '' })), 'jdbc:firebolt:sales?account=acme');
  assert.equal(rosettaSupport.toJdbcUrl(core()), 'jdbc:firebolt:firebolt?url=http%3A%2F%2Flocalhost%3A3473');
});

test('validate asks for what each kind needs', async () => {
  await assert.rejects(validate(core({ host: '' })), /Host is required/);
  await assert.rejects(validate(core({ host: 'http://x' })), /name only/);
  await assert.rejects(validate(core({ port: 70000 })), /Port must be/);
  await assert.rejects(validate(cloud({ account: '' })), /Account is required/);
  await assert.rejects(validate(cloud({ username: ' ' })), /Client ID is required/);
  await validate(core());
  await validate(cloud());
});

test('a Core query posts the SQL with the database, the format and a label', async () => {
  const requests = server(() => json([{ name: 'ok', type: 'int' }], [[1]]));
  assert.equal(await testConnection(core()), true);
  const [request] = requests;
  assert.equal(request.options.hostname, 'localhost');
  assert.equal(request.options.port, 3473);
  assert.equal(request.options.method, 'POST');
  assert.equal(request.sql, 'SELECT 1 AS ok');
  assert.equal(request.params.get('database'), 'firebolt');
  assert.equal(request.params.get('output_format'), 'JSON_Compact');
  assert.equal(request.options.headers.Authorization, undefined);
});

test('Firebolt Cloud gets a token and the engine URL, then follows USE ENGINE', async () => {
  const requests = server((sql, request) => {
    if (request.url.pathname === '/oauth/token') return { status: 200, headers: {}, body: JSON.stringify({ access_token: 'tok', expires_in: 3600 }) };
    if (request.url.pathname.endsWith('/engineUrl')) return { status: 200, headers: {}, body: JSON.stringify({ engineUrl: 'sys.acme.firebolt.app?account_id=42' }) };
    if (sql.startsWith('USE DATABASE')) return { status: 200, headers: { 'firebolt-update-parameters': 'database=sales' }, body: '' };
    if (sql.startsWith('USE ENGINE')) return { status: 200, headers: { 'firebolt-update-endpoint': 'https://eng.acme.firebolt.app?engine=analytics' }, body: '' };
    return json([{ name: 'ok', type: 'int' }], [[1]]);
  });
  assert.equal(await testConnection(cloud()), true);
  const [token, engineUrl, useDb, useEngine, select] = requests;
  assert.equal(token.options.hostname, 'id.app.firebolt.io');
  assert.match(token.sql, /client_id=client-id/);
  assert.match(token.sql, /grant_type=client_credentials/);
  assert.equal(engineUrl.options.hostname, 'api.app.firebolt.io');
  assert.equal(engineUrl.url.pathname, '/web/v3/account/acme/engineUrl');
  assert.equal(engineUrl.options.headers.Authorization, 'Bearer tok');
  assert.equal(useDb.options.hostname, 'sys.acme.firebolt.app');
  assert.equal(useDb.sql, 'USE DATABASE "sales"');
  assert.equal(useEngine.params.get('database'), 'sales');
  assert.equal(select.options.hostname, 'eng.acme.firebolt.app');
  assert.equal(select.params.get('engine'), 'analytics');
  assert.equal(select.params.get('account_id'), '42');
  assert.equal(select.params.get('database'), 'sales');
  assert.equal(select.options.headers.Authorization, 'Bearer tok');
});

test('a refused client secret is reported in words', async () => {
  server((sql, request) => (request.url.pathname === '/oauth/token' ? { status: 401, headers: {}, body: '{"error":"access_denied"}' } : json([], [])));
  await assert.rejects(testConnection(cloud()), /did not accept the client ID and secret: access_denied/);
});

test('results come back as rows and fields, big integers kept exact', async () => {
  server(() => ({
    status: 200,
    headers: {},
    body: '{"meta":[{"name":"id","type":"bigint"},{"name":"tags","type":"array(text)"},{"name":"id","type":"int"}],"data":[[9007199254740993,["a","b"],1]],"rows":1}',
  }));
  const result = await query(core(), 'SELECT id, tags, 1 AS id FROM t');
  assert.equal(result.success, true);
  assert.deepEqual(result.fields.map((f) => f.name), ['id', 'tags', 'id_2']);
  assert.equal(String(result.data[0].id), '9007199254740993');
  assert.equal(result.data[0].tags, '["a","b"]');
  assert.equal(result.fields[0].dataTypeName, 'bigint');
});

test('a run of statements runs each and shows the last result', async () => {
  const requests = server((sql) => (sql.startsWith('SELECT') ? json([{ name: 'n', type: 'int' }], [[2]]) : { status: 200, headers: {}, body: '' }));
  const result = await query(core(), "CREATE TABLE t (n int); INSERT INTO t VALUES (2); SELECT n FROM t;");
  assert.equal(requests.length, 3);
  assert.deepEqual(result.data, [{ n: 2 }]);
});

test("Studio's notebook wrapper is turned into a LIMIT", async () => {
  const requests = server(() => json([{ name: 'n', type: 'int' }], [[1]]));
  await query(core(), 'SELECT * FROM (\nSELECT n FROM t\n) AS rs_result LIMIT 500');
  assert.equal(requests[0].sql, 'SELECT n FROM t\nLIMIT 500');
  assert.equal(studioPaging('SELECT * FROM (\nSELECT n FROM t LIMIT 3\n) AS rs_result LIMIT 500'), 'SELECT * FROM (\nSELECT n FROM t LIMIT 3\n) AS rs_result LIMIT 500');
});

test('Firebolt errors are shown as their description', async () => {
  server(() => fail(400, 'Line 1, Column 15: relation "nope" does not exist'));
  const result = await query(core(), 'SELECT * FROM nope');
  assert.deepEqual(result, { success: false, error: 'Line 1, Column 15: relation "nope" does not exist' });
  assert.equal(errorText(500, 'plain text\n'), 'plain text');
  assert.equal(errorText(502, ''), 'Firebolt answered HTTP 502');
});

test('nothing answering gives a hint about Firebolt Core', async () => {
  setTransport(async () => {
    throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
  });
  const result = await query(core(), 'SELECT 1');
  assert.equal(result.success, false);
  assert.match(result.error, /Nothing answers at localhost:3473/);
});

test('Stop finds the statement by its label and cancels it', async () => {
  const requests = server(() => json([], []));
  let stop = null;
  const started = Date.now();
  const running = query(core(), 'WAIT', { onCancelable: (fn) => { stop = fn; } });
  await new Promise((resolve) => setTimeout(resolve, 20));
  await stop();
  const result = await running;
  assert.deepEqual(result, { success: false, error: 'Query cancelled' });
  assert.ok(Date.now() - started < 2000);
  const label = requests[0].params.get('query_label');
  assert.match(label, /^rosetta-studio-/);
  assert.ok(requests.some((r) => r.sql.includes(`query_label = '${label}'`)));
  assert.ok(requests.some((r) => r.sql === `CANCEL QUERY WHERE query_id = '${label}'`));
});

test('the Data tree lists tables, views and primary index columns', async () => {
  const requests = server(() =>
    json(
      [],
      [
        ['public', 'orders', 'BASE TABLE', 'id', 1, 'bigint', 'NO', 64, 0, 'YES'],
        ['public', 'orders', 'BASE TABLE', 'amount', 2, 'numeric(10, 2) null', 'YES', 10, 2, 'NO'],
        ['public', 'v_orders', 'VIEW', 'id', 1, 'bigint', 'YES', null, null, 'NO'],
      ],
    ),
  );
  const { tables } = await extractSchema(core());
  assert.match(requests[0].sql, /information_schema\.columns/);
  assert.match(requests[0].sql, /NOT IN \('information_schema'\)/);
  assert.equal(tables.length, 2);
  assert.deepEqual(
    tables.map((t) => [t.schema, t.name, t.type]),
    [['public', 'orders', 'TABLE'], ['public', 'v_orders', 'VIEW']],
  );
  const [id, amount] = tables[0].columns;
  assert.equal(id.primaryKey, true);
  assert.equal(id.primaryKeySequenceId, 1);
  assert.equal(id.nullable, false);
  assert.equal(amount.typeName, 'numeric(10, 2)');
  assert.equal(amount.nullable, true);
  assert.equal(amount.scale, 2);
});

test('the schema goes along as the search path', async () => {
  const requests = server(() => json([], []));
  await query(core({ schema: 'marts' }), 'SELECT 1');
  await query(core(), 'SELECT 1');
  assert.equal(requests[0].params.get('search_path'), 'marts');
  assert.equal(requests[1].params.get('search_path'), null);
});

test('helpers: statements, names, cells, types', () => {
  assert.deepEqual(splitStatements("SELECT ';' ; SELECT 2;"), ["SELECT ';'", 'SELECT 2']);
  assert.deepEqual(uniqueNames([{ name: 'a' }, { name: 'a' }, {}]), ['a', 'a_2', 'column3']);
  assert.equal(toCell({ a: 1 }), '{"a":1}');
  assert.equal(toCell(null), null);
  assert.equal(typeLabel('text null'), 'text');
});

test('sameTarget, nameHint and the agent hint', async () => {
  assert.equal(sameTarget(core(), core({ host: 'LOCALHOST' })), true);
  assert.equal(sameTarget(core(), core({ port: 3474 })), false);
  assert.equal(sameTarget(cloud(), cloud({ username: 'other' })), true);
  assert.equal(sameTarget(cloud(), cloud({ engine: 'other' })), false);
  assert.equal(sameTarget(cloud(), core()), false);
  assert.equal(nameHint(core()), 'localhost');
  assert.equal(nameHint(core({ database: 'demo' })), 'demo');
  assert.equal(nameHint(cloud({ database: '' })), 'acme');
  assert.match(agentHint(), /PRIMARY INDEX/);
});
