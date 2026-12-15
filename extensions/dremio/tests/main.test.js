// The main half against a stand-in Dremio REST API: what Studio is given,
// the dbt profile, the JDBC URL, results, paging, sign-in, cancel and
// errors.
const test = require('node:test');
const assert = require('node:assert/strict');

const extension = require('../main.js');
const { startFakeDremio } = require('./fakeDremio.js');

const {
  descriptor,
  dbtSupport,
  rosettaSupport,
  validate,
  test: testConnection,
  query,
  extractSchema,
  listContainers,
  splitStatements,
  splitPath,
  parseJsonKeepingNumbers,
  RawNumber,
  toCell,
  typeLabel,
  sameTarget,
  nameHint,
  agentHint,
  studioPaging,
  sessionTokens,
  hooks,
  apiRoot,
} = extension.internals;

hooks.sleep = () => new Promise((resolve) => setImmediate(resolve));

const refs = {
  env: (field) => `{{ env_var("db-${field}-local") }}`,
  envInt: (field) => `{{ env_var("db-${field}-local") | int }}`,
  ref: (field) => `\${db-${field}-local}`,
};
const conn = (extra = {}) => ({
  type: 'dremio',
  name: 'local',
  host: 'localhost',
  port: 9047,
  authType: 'password',
  username: 'dremio',
  password: 'secret',
  ...extra,
});

const servers = [];
const fake = async (options) => {
  const server = await startFakeDremio(options);
  servers.push(server);
  return server;
};
test.afterEach(async () => {
  sessionTokens.clear();
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

test('the descriptor and what activate registers', () => {
  assert.equal(descriptor.type, 'dremio');
  assert.equal(descriptor.displayName, 'Dremio');
  assert.deepEqual(descriptor.sql.rules, { quote: 'double', folding: 'none', limit: 'limit' });
  assert.equal(descriptor.lineageDialect, 'dremio');
  const registered = [];
  const handlers = {};
  extension.activate({
    connections: { register: (item) => registered.push(item) },
    ipc: { handle: (channel, fn) => { handlers[channel] = fn; } },
    log: { info() {} },
  });
  const [item] = registered;
  ['validate', 'test', 'query', 'extractSchema', 'sameTarget', 'nameHint', 'agentHint', 'dispose'].forEach((name) =>
    assert.equal(typeof item[name], 'function', name),
  );
  assert.equal(item.integrations['rosetta.dbt'].adapterType, 'dremio');
  assert.equal(item.integrations['rosetta.dbt'].adapterPackage, 'dbt-dremio');
  assert.equal(typeof handlers['dremio:list-containers'], 'function');
  assert.match(agentHint(), /INFORMATION_SCHEMA/);
});

test('dbt profile: Dremio Software with a password', () => {
  assert.deepEqual(dbtSupport.toProfileOutput(conn({ dremioSpace: 'demo', dremioSpaceFolder: 'marts', objectStoragePath: 'dbt' }), refs), {
    type: 'dremio',
    software_host: 'localhost',
    port: 9047,
    use_ssl: false,
    user: '{{ env_var("db-user-local") }}',
    password: '{{ env_var("db-password-local", "") }}',
    object_storage_source: '$scratch',
    object_storage_path: 'dbt',
    dremio_space: 'demo',
    dremio_space_folder: 'marts',
    threads: 4,
  });
  // dbt-dremio's defaults, and TLS without certificate checks.
  const defaults = dbtSupport.toProfileOutput(conn({ https: true, trustServerCertificate: true }), refs);
  assert.equal(defaults.use_ssl, true);
  assert.equal(defaults.verify_ssl, false);
  assert.equal(defaults.dremio_space, '@user');
  assert.equal(defaults.dremio_space_folder, 'no_schema');
  assert.equal(defaults.object_storage_path, 'no_schema');
});

test('dbt profile: a personal access token writes `pat` and no password', () => {
  const output = dbtSupport.toProfileOutput(conn({ authType: 'token', token: 't', username: '' }), refs);
  assert.equal(output.pat, '{{ env_var("db-token-local") }}');
  assert.equal('password' in output, false);
  assert.equal('user' in output, false);
  const cloud = dbtSupport.toProfileOutput(
    { type: 'dremio', name: 'local', edition: 'cloud', projectId: 'p-1', token: 't', username: 'me@example.com' },
    refs,
  );
  assert.equal(cloud.cloud_host, 'api.dremio.cloud');
  assert.equal(cloud.cloud_project_id, 'p-1');
  assert.equal(cloud.use_ssl, true);
  assert.equal(cloud.pat, '{{ env_var("db-token-local") }}');
  assert.equal(cloud.user, '{{ env_var("db-user-local") }}');
  assert.equal('software_host' in cloud, false);
});

test('dbt profile read back from a cloned project', () => {
  assert.deepEqual(
    dbtSupport.fromProfileOutput({
      type: 'dremio',
      software_host: 'dremio.internal',
      port: 9047,
      use_ssl: false,
      user: 'etl',
      password: '{{ env_var("P") }}',
      dremio_space: 'analytics',
      dremio_space_folder: 'marts',
      object_storage_source: 'lake',
      object_storage_path: 'dbt',
    }),
    {
      edition: 'software',
      host: 'dremio.internal',
      port: 9047,
      https: false,
      trustServerCertificate: false,
      authType: 'password',
      projectId: '',
      objectStorageSource: 'lake',
      objectStoragePath: 'dbt',
      dremioSpace: 'analytics',
      dremioSpaceFolder: 'marts',
      username: 'etl',
    },
  );
  const cloud = dbtSupport.fromProfileOutput({ cloud_host: 'api.eu.dremio.cloud', cloud_project_id: 'p', pat: '{{ x }}', database: 's' });
  assert.equal(cloud.edition, 'cloud');
  assert.equal(cloud.authType, 'token');
  assert.equal(cloud.dremioSpace, 's');
  // use_ssl defaults to true in dbt-dremio.
  assert.equal(dbtSupport.fromProfileOutput({ software_host: 'h', pat: 'x' }).https, true);
});

test('Rosetta JDBC URL: Arrow Flight SQL', () => {
  assert.equal(rosettaSupport.toJdbcUrl(conn(), refs), 'jdbc:arrow-flight-sql://localhost:32010/?useEncryption=false');
  assert.equal(
    rosettaSupport.toJdbcUrl(conn({ https: true, trustServerCertificate: true, flightPort: 32011, context: 'demo.marts' }), refs),
    'jdbc:arrow-flight-sql://localhost:32011/?useEncryption=true&disableCertificateVerification=true&schema=demo.marts',
  );
  assert.equal(
    rosettaSupport.toJdbcUrl({ type: 'dremio', name: 'local', edition: 'cloud', projectId: 'p-1', token: 't' }, refs),
    'jdbc:arrow-flight-sql://data.dremio.cloud:443/?useEncryption=true&catalog=p-1&token=${db-token-local}',
  );
});

test('validate', async () => {
  await validate(conn());
  await assert.rejects(validate(conn({ host: '' })), /Host is required/);
  await assert.rejects(validate(conn({ host: 'https://x' })), /host name only/);
  await assert.rejects(validate(conn({ port: 'x' })), /Port must be/);
  await assert.rejects(validate(conn({ flightPort: 70000 })), /Arrow Flight port must be/);
  await assert.rejects(validate(conn({ username: '' })), /User is required/);
  await assert.rejects(validate(conn({ password: '' })), /Password is required/);
  await assert.rejects(validate(conn({ authType: 'token', token: '' })), /personal access token/);
  await assert.rejects(validate({ type: 'dremio', edition: 'cloud', token: 't' }), /project ID/);
  await validate({ type: 'dremio', edition: 'cloud', token: 't', projectId: 'p' });
});

const ROWS_SCHEMA = [
  { name: 'id', type: { name: 'BIGINT' } },
  { name: 'amount', type: { name: 'DECIMAL', precision: 10, scale: 2 } },
  { name: 'n', type: { name: 'INTEGER' } },
  { name: 'f', type: { name: 'DOUBLE' } },
  { name: 'bin', type: { name: 'VARBINARY' } },
  { name: 'arr', type: { name: 'LIST', subSchema: [{ type: { name: 'BIGINT' } }] } },
  { name: 'note', type: { name: 'VARCHAR' } },
];

test('query: exact numbers, types, the context and the sign-in kept', async () => {
  const server = await fake({
    answer: () => ({
      schema: ROWS_SCHEMA,
      rows: [
        '{"id":9007199254740993,"amount":10.50,"n":1,"f":1.5e0,"bin":"YWJj","arr":[9007199254740993,2],"note":"a"}',
        '{"id":-1,"amount":null,"n":null,"f":null,"bin":null,"arr":null}',
      ],
    }),
  });
  const c = conn({ port: server.port, context: 'demo."my folder"' });
  const result = await query(c, 'SELECT ...');
  assert.equal(result.success, true);
  assert.deepEqual(result.data, [
    { id: '9007199254740993', amount: '10.50', n: 1, f: 1.5, bin: '0x616263', arr: '[9007199254740993,2]', note: 'a' },
    { id: '-1', amount: null, n: null, f: null, bin: null, arr: null, note: null },
  ]);
  assert.deepEqual(result.fields.map((field) => field.dataTypeName), ['BIGINT', 'DECIMAL(10,2)', 'INTEGER', 'DOUBLE', 'VARBINARY', 'LIST<BIGINT>', 'VARCHAR']);
  assert.deepEqual(server.log.submitted[0].context, ['demo', 'my folder']);
  await query(c, 'SELECT 2');
  assert.equal(server.log.logins, 1);
  assert.ok(server.log.authorizations.every((value) => value === '_dremiotok1'));
});

test('query: results are paged by 500 and capped at 10000 rows', async () => {
  const many = Array.from({ length: 10250 }, (_, i) => `{"i":${i}}`);
  const server = await fake({ answer: (sql) => ({ schema: [{ name: 'i', type: { name: 'INTEGER' } }], rows: sql === 'BIG' ? many : many.slice(0, 1200) }) });
  const mid = await query(conn({ port: server.port }), 'MID');
  assert.equal(mid.rowCount, 1200);
  assert.deepEqual(mid.data[1199], { i: 1199 });
  const pages = server.log.requests.filter((line) => line.includes('/results'));
  assert.deepEqual(pages, [
    'GET /api/v3/job/job-1/results?offset=0&limit=500',
    'GET /api/v3/job/job-1/results?offset=500&limit=500',
    'GET /api/v3/job/job-1/results?offset=1000&limit=500',
  ]);
  const big = await query(conn({ port: server.port }), 'BIG');
  assert.equal(big.rowCount, 10000);
});

test('query: several statements show the last; DDL answers its summary', async () => {
  const server = await fake({
    answer: (sql) =>
      sql.startsWith('CREATE')
        ? { schema: [{ name: 'ok', type: { name: 'BOOLEAN' } }, { name: 'summary', type: { name: 'VARCHAR' } }], rows: ['{"ok":true,"summary":"View created"}'], rowCount: 0 }
        : { schema: [{ name: 'n', type: { name: 'BIGINT' } }], rows: ['{"n":4}'] },
  });
  const result = await query(conn({ port: server.port }), "CREATE VIEW v AS SELECT ';' AS s;\nSELECT count(*) AS n FROM v;");
  assert.deepEqual(result.data, [{ n: '4' }]);
  assert.deepEqual(server.log.submitted.map((s) => s.sql), ["CREATE VIEW v AS SELECT ';' AS s", 'SELECT count(*) AS n FROM v']);
  const ddl = await query(conn({ port: server.port }), 'CREATE VIEW w AS SELECT 1');
  assert.deepEqual(ddl.data, [{ ok: true, summary: 'View created' }]);
});

test('query: a failed job answers its message', async () => {
  const server = await fake({ answer: () => ({ error: "Object 'nope' not found." }) });
  assert.deepEqual(await query(conn({ port: server.port }), 'SELECT * FROM nope'), { success: false, error: "Object 'nope' not found." });
});

test('query: Stop cancels the job on the server', async () => {
  const server = await fake({ answer: () => ({ wait: true }) });
  let stop = null;
  const running = query(conn({ port: server.port }), 'SLOW', { onCancelable: (fn) => { stop = fn; } });
  while (!server.log.submitted.length) await new Promise((resolve) => setTimeout(resolve, 5));
  await new Promise((resolve) => setTimeout(resolve, 20));
  await stop();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  assert.deepEqual(server.log.cancels, ['job-1']);
});

test('sign-in: a wrong password, an expired session token, a personal access token', async () => {
  const server = await fake({ answer: () => ({ schema: [{ name: 'ok', type: { name: 'INTEGER' } }], rows: ['{"ok":1}'] }) });
  await assert.rejects(testConnection(conn({ port: server.port, password: 'wrong' })), /refused the sign-in: Login failed/);
  assert.equal(await testConnection(conn({ port: server.port })), true);
  // The server forgets the token: the extension signs in again, once.
  server.tokens.clear();
  assert.equal((await query(conn({ port: server.port }), 'SELECT 1')).success, true);
  assert.equal(server.log.logins, 3);
  const token = conn({ port: server.port, authType: 'token', token: 'pat-1', password: '' });
  assert.equal(await testConnection(token), true);
  assert.equal(server.log.authorizations.at(-1), 'Bearer pat-1');
  await assert.rejects(testConnection({ ...token, token: 'nope' }), /refused the request \(401\)/);
});

test('Dremio Cloud paths', async () => {
  const server = await fake({ answer: () => ({ schema: [{ name: 'ok', type: { name: 'INTEGER' } }], rows: ['{"ok":1}'] }) });
  // Plain http here only because the stand-in has no TLS.
  const cloud = { type: 'dremio', name: 'c', edition: 'cloud', host: '127.0.0.1', port: server.port, projectId: 'p-1', token: 'pat-1' };
  assert.equal(apiRoot(cloud), `https://127.0.0.1:${server.port}/v0/projects/p-1`);
  assert.equal(apiRoot({ ...cloud, port: undefined, host: '' }), 'https://api.dremio.cloud:443/v0/projects/p-1');
});

test('extractSchema: INFORMATION_SCHEMA without system tables, and the schema filter', async () => {
  const server = await fake({
    answer: (sql) => {
      if (sql.includes('"TABLES"')) {
        return {
          schema: [],
          rows: [
            '{"TABLE_SCHEMA":"$scratch","TABLE_NAME":"orders","TABLE_TYPE":"TABLE"}',
            '{"TABLE_SCHEMA":"demo","TABLE_NAME":"big_orders","TABLE_TYPE":"VIEW"}',
          ],
        };
      }
      return {
        schema: [],
        rows: [
          '{"TABLE_SCHEMA":"$scratch","TABLE_NAME":"orders","COLUMN_NAME":"id","ORDINAL_POSITION":1,"IS_NULLABLE":"YES","DATA_TYPE":"BIGINT","NUMERIC_PRECISION":64,"NUMERIC_SCALE":0}',
          '{"TABLE_SCHEMA":"$scratch","TABLE_NAME":"orders","COLUMN_NAME":"amount","ORDINAL_POSITION":2,"IS_NULLABLE":"NO","DATA_TYPE":"DECIMAL","NUMERIC_PRECISION":10,"NUMERIC_SCALE":2}',
          '{"TABLE_SCHEMA":"demo","TABLE_NAME":"big_orders","COLUMN_NAME":"id","ORDINAL_POSITION":1,"IS_NULLABLE":"YES","DATA_TYPE":"BIGINT"}',
          '{"TABLE_SCHEMA":"sys","TABLE_NAME":"jobs","COLUMN_NAME":"x","ORDINAL_POSITION":1,"IS_NULLABLE":"YES","DATA_TYPE":"VARCHAR"}',
        ],
      };
    },
  });
  const { tables } = await extractSchema(conn({ port: server.port, context: 'demo' }));
  assert.deepEqual(tables.map((t) => `${t.schema}.${t.name} ${t.type} ${t.columns.map((c) => `${c.name}:${c.typeName}:${c.nullable}`).join(',')}`), [
    '$scratch.orders TABLE id:BIGINT:true,amount:DECIMAL(10,2):false',
    'demo.big_orders VIEW id:BIGINT:true',
  ]);
  assert.match(server.log.submitted[0].sql, /TABLE_TYPE <> 'SYSTEM_TABLE' AND TABLE_SCHEMA NOT IN \('INFORMATION_SCHEMA', 'sys'\)/);
  // INFORMATION_SCHEMA is read without the connection's context.
  assert.equal(server.log.submitted[0].context, undefined);
  await extractSchema(conn({ port: server.port, schemaFilter: 'demo, my_source' }));
  assert.match(server.log.submitted[2].sql, /TABLE_SCHEMA = 'demo' OR TABLE_SCHEMA LIKE 'demo\.%' ESCAPE '\\' OR TABLE_SCHEMA = 'my_source' OR TABLE_SCHEMA LIKE 'my\\_source\.%'/);
});

test('listContainers: spaces, sources and home spaces, with $scratch', async () => {
  const server = await fake({
    answer: () => ({}),
    catalog: [
      { path: ['demo'], type: 'CONTAINER', containerType: 'SPACE' },
      { path: ['@dremio'], type: 'CONTAINER', containerType: 'HOME' },
      { path: ['lake'], type: 'CONTAINER', containerType: 'SOURCE' },
    ],
  });
  assert.deepEqual(await listContainers(conn({ port: server.port })), [
    { name: '@dremio', kind: 'home' },
    { name: '$scratch', kind: 'source' },
    { name: 'lake', kind: 'source' },
    { name: 'demo', kind: 'space' },
  ]);
});

test('errors without a server', async () => {
  const server = await fake({ answer: () => ({}) });
  const port = server.port;
  await server.close();
  servers.length = 0;
  await assert.rejects(testConnection(conn({ port })), /Nothing answers at/);
});

test('parseJsonKeepingNumbers, toCell, typeLabel, splitPath, splitStatements', () => {
  const parsed = parseJsonKeepingNumbers('{"a":[1,-2.50e3,{"b":"x\\"y"}],"c":true,"d":null,"e":12345678901234567890}');
  assert.ok(parsed.a[0] instanceof RawNumber);
  assert.equal(parsed.a[1].text, '-2.50e3');
  assert.equal(parsed.a[2].b, 'x"y');
  assert.equal(parsed.e.text, '12345678901234567890');
  assert.throws(() => parseJsonKeepingNumbers('{"a":}'), /did not answer with JSON/);
  assert.equal(toCell('INTEGER', new RawNumber('7')), 7);
  assert.equal(toCell('BIGINT', new RawNumber('7')), '7');
  assert.equal(toCell('DECIMAL', new RawNumber('1.10')), '1.10');
  assert.equal(toCell('STRUCT', { a: new RawNumber('1.0') }), '{"a":1.0}');
  assert.equal(typeLabel({ name: 'DECIMAL', precision: new RawNumber('38'), scale: new RawNumber('3') }), 'DECIMAL(38,3)');
  assert.deepEqual(splitPath('"my source".folder."a.b"'), ['my source', 'folder', 'a.b']);
  assert.deepEqual(splitPath(''), []);
  assert.deepEqual(splitStatements('SELECT \'a;\'\'b\' FROM "x;y"; -- c;\n'), ["SELECT 'a;''b' FROM \"x;y\""]);
});

test('sameTarget, nameHint and the notebook row cap', () => {
  assert.equal(sameTarget(conn(), conn({ host: 'LOCALHOST', password: 'x' })), true);
  assert.equal(sameTarget(conn(), conn({ context: 'demo' })), false);
  assert.equal(nameHint(conn({ context: 'demo' })), 'demo');
  assert.equal(nameHint(conn()), 'localhost');
  assert.equal(nameHint(conn({ dremioSpace: 'analytics' })), 'analytics');
  assert.equal(
    studioPaging('SELECT * FROM (\nSELECT * FROM t ORDER BY a DESC\n) AS rs_result LIMIT 100'),
    'SELECT * FROM t ORDER BY a DESC\nLIMIT 100',
  );
  const fetched = 'SELECT * FROM (\nSELECT * FROM t FETCH FIRST 5 ROWS ONLY\n) AS rs_result LIMIT 100';
  assert.equal(studioPaging(fetched), fetched);
});
