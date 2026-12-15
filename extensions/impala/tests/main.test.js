// The main half against a stand-in for hive-driver: what Studio is given,
// the dbt profile, the JDBC URL, results, sessions, cancel and errors.
const test = require('node:test');
const assert = require('node:assert/strict');

const extension = require('../main.js');
const { makeHive } = require('./fakeHive.js');

const {
  descriptor,
  dbtSupport,
  rosettaSupport,
  validate,
  test: testConnection,
  query,
  extractSchema,
  listSchemas,
  sameTarget,
  nameHint,
  agentHint,
  connectArgs,
  splitStatements,
  cleanMessage,
  int64Text,
  toCell,
  withEmptyDefault,
  studioPaging,
  closeAllSessions,
  sessions,
  hooks,
  setDriver,
} = extension.internals;

hooks.sleep = () => new Promise((resolve) => setImmediate(resolve));

const refs = {
  env: (field) => `{{ env_var("db-${field}-local") }}`,
  envInt: (field) => `{{ env_var("db-${field}-local") | int }}`,
  ref: (field) => `\${db-${field}-local}`,
};
const conn = (extra = {}) => ({ type: 'impala', name: 'local', host: 'localhost', port: 21050, username: 'nuri', schema: 'demo', ...extra });

// Types of the protocol (TTypeId).
const BIGINT = 4;
const STRING = 7;
const INT = 3;
const DECIMAL = 15;
const BINARY = 9;
const FLOAT = 5;
const DATE = 17;

const useHive = (options) => {
  const hive = makeHive(options);
  setDriver(hive.driver);
  return hive;
};

test.afterEach(async () => {
  await closeAllSessions();
});

test('the descriptor and what activate registers', () => {
  assert.equal(descriptor.type, 'impala');
  assert.equal(descriptor.displayName, 'Apache Impala');
  assert.deepEqual(descriptor.sql.rules, { quote: 'backtick', folding: 'lower', limit: 'limit' });
  assert.equal(descriptor.lineageDialect, 'hive');
  assert.equal(descriptor.capabilities.dbt, true);
  const registered = [];
  const handlers = {};
  extension.activate({
    connections: { register: (item) => registered.push(item) },
    ipc: { handle: (channel, fn) => { handlers[channel] = fn; } },
    log: { info() {} },
  });
  assert.equal(registered.length, 1);
  const [item] = registered;
  ['validate', 'test', 'query', 'extractSchema', 'sameTarget', 'nameHint', 'agentHint', 'dispose'].forEach((name) =>
    assert.equal(typeof item[name], 'function', name),
  );
  assert.equal(item.integrations['rosetta.dbt'].adapterType, 'impala');
  assert.equal(item.integrations['rosetta.dbt'].adapterPackage, 'dbt-impala');
  assert.equal(typeof item.integrations['rosetta.rosetta-cli'].toJdbcUrl, 'function');
  assert.equal(typeof handlers['impala:list-schemas'], 'function');
  assert.match(agentHint(), /backticks/);
});

test('dbt profile: No sign-in has no auth_type (binary, no SASL)', () => {
  assert.deepEqual(dbtSupport.toProfileOutput(conn(), refs), {
    type: 'impala',
    host: 'localhost',
    port: 21050,
    schema: 'demo',
    threads: 4,
  });
  // An empty schema is Impala's `default`.
  assert.equal(dbtSupport.toProfileOutput(conn({ schema: '' }), refs).schema, 'default');
});

test('dbt profile: LDAP and JWT name the transport and TLS', () => {
  assert.deepEqual(dbtSupport.toProfileOutput(conn({ authType: 'ldap', password: 'x' }), refs), {
    type: 'impala',
    host: 'localhost',
    port: 21050,
    schema: 'demo',
    auth_type: 'ldap',
    user: '{{ env_var("db-user-local") }}',
    password: '{{ env_var("db-password-local", "") }}',
    use_http_transport: false,
    use_ssl: false,
    threads: 4,
  });
  const ldapHttp = dbtSupport.toProfileOutput(conn({ authType: 'ldap', transport: 'http', port: 28000, httpPath: '/gateway/default/impala', ssl: true }), refs);
  assert.equal(ldapHttp.use_http_transport, true);
  assert.equal(ldapHttp.http_path, 'gateway/default/impala');
  const jwt = dbtSupport.toProfileOutput(conn({ transport: 'http', port: 28000, authType: 'jwt', token: 't', ssl: true }), refs);
  assert.equal(jwt.auth_type, 'jwt');
  assert.equal(jwt.jwt, '{{ env_var("db-token-local") }}');
  assert.equal(jwt.use_ssl, true);
  assert.equal(jwt.http_path, 'cliservice');
  assert.equal('user' in jwt, false);
});

test('dbt profile read back from a cloned project', () => {
  assert.deepEqual(dbtSupport.fromProfileOutput({ type: 'impala', host: 'h', port: 21050, schema: 'analytics' }), {
    host: 'h',
    port: 21050,
    trustServerCertificate: false,
    schema: 'analytics',
    authType: 'nosasl',
    transport: 'binary',
    ssl: false,
  });
  // dbt-impala turns HTTP and TLS on by default for LDAP.
  const ldap = dbtSupport.fromProfileOutput({ host: 'h', auth_type: 'LDAP', user: 'etl', schema: 's', http_path: 'cliservice' });
  assert.equal(ldap.transport, 'http');
  assert.equal(ldap.ssl, true);
  assert.equal(ldap.authType, 'ldap');
  assert.equal(ldap.username, 'etl');
  const plain = dbtSupport.fromProfileOutput({ host: 'h', auth_type: 'plain', user: 'etl', use_ssl: false, dbname: 'sales' });
  assert.equal(plain.transport, 'binary');
  assert.equal(plain.authType, 'ldap');
  assert.equal(plain.schema, 'sales');
  const templated = dbtSupport.fromProfileOutput({ host: 'h', auth_type: 'ldap', user: '{{ env_var("u") }}', schema: 's' });
  assert.equal('username' in templated, false);
  assert.equal(dbtSupport.fromProfileOutput({ host: 'h', auth_type: 'jwt', use_ssl: false, schema: 's' }).authType, 'jwt');
});

test('Rosetta JDBC URL: the Hive JDBC driver on the HiveServer2 port', () => {
  assert.equal(rosettaSupport.toJdbcUrl(conn(), refs), 'jdbc:hive2://localhost:21050/demo;auth=noSasl');
  assert.equal(rosettaSupport.toJdbcUrl(conn({ authType: 'ldap' }), refs), 'jdbc:hive2://localhost:21050/demo');
  assert.equal(
    rosettaSupport.toJdbcUrl(conn({ transport: 'http', port: 28000, ssl: true, httpPath: '/cliservice', authType: 'ldap' }), refs),
    'jdbc:hive2://localhost:28000/demo;ssl=true;transportMode=http;httpPath=cliservice',
  );
  assert.equal(
    rosettaSupport.toJdbcUrl(conn({ transport: 'http', port: 28000, authType: 'jwt', token: 't' }), refs),
    'jdbc:hive2://localhost:28000/demo;transportMode=http;httpPath=cliservice;auth=jwt;jwt=${db-token-local}',
  );
});

test('validate', async () => {
  await validate(conn());
  await validate(conn({ username: '' }));
  await assert.rejects(validate(conn({ host: '' })), /Host is required/);
  await assert.rejects(validate(conn({ host: 'http://x' })), /host name only/);
  await assert.rejects(validate(conn({ port: 'abc' })), /Port must be/);
  await assert.rejects(validate(conn({ authType: 'ldap', username: '' })), /User is required/);
  await assert.rejects(validate(conn({ authType: 'ldap', password: '' })), /password is required/);
  await assert.rejects(validate(conn({ transport: 'http', authType: 'jwt', token: '' })), /JSON Web Token/);
  // A JWT over the binary transport falls back to No sign-in.
  await validate(conn({ authType: 'jwt', token: '' }));
});

test('connectArgs picks the transport and the sign-in', async () => {
  useHive({ answer: () => ({}) });
  const plain = connectArgs(conn());
  assert.equal(plain.authentication.kind, 'NoSaslAuthentication');
  assert.equal(plain.connection.constructor.name, 'TcpConnection');
  assert.equal(plain.options.port, 21050);
  const ldap = connectArgs(conn({ authType: 'ldap', password: 'secret', ssl: true, trustServerCertificate: true }));
  assert.equal(ldap.authentication.kind, 'PlainTcpAuthentication');
  assert.deepEqual(ldap.authentication.options, { username: 'nuri', password: 'secret' });
  assert.equal(ldap.options.options.ssl, true);
  assert.equal(ldap.options.options.rejectUnauthorized, false);
  const http = connectArgs(conn({ transport: 'http', port: 28000, httpPath: 'gateway/cliservice', ssl: true }));
  assert.equal(http.connection.constructor.name, 'HttpConnection');
  assert.equal(http.options.options.path, '/gateway/cliservice');
  assert.equal(http.options.options.https, true);
  assert.equal(http.authentication.kind, 'PlainHttpAuthentication');
  const jwt = connectArgs(conn({ transport: 'http', authType: 'jwt', token: 'eyJ.x.y' }));
  const headers = {};
  await jwt.authentication.authenticate({ setOptions: (key, value) => Object.assign(headers, value) });
  assert.deepEqual(headers, { Authorization: 'Bearer eyJ.x.y' });
});

test('query: values, types, repeated names and the session reused', async () => {
  const hive = useHive({
    answer: (sql) => {
      if (sql.startsWith('USE')) return { columns: [], rows: [] };
      return {
        columns: [
          { name: 'big', type: BIGINT },
          { name: 'amount', type: DECIMAL, qualifiers: { precision: { i32Value: 10 }, scale: { i32Value: 2 } } },
          { name: 'day', type: DATE },
          { name: 'note', type: STRING },
          { name: 'bin', type: BINARY },
          { name: 'f', type: FLOAT },
          { name: 'x', type: INT },
          { name: 'x', type: INT },
        ],
        rows: [
          ['9007199254740993', '10.50', '2024-01-02', null, Buffer.from([0xca, 0xfe]), 1.100000023841858, 1, 2],
          ['-1', null, null, 'b', null, null, null, 3],
        ],
      };
    },
  });
  const result = await query(conn(), 'SELECT ...');
  assert.equal(result.success, true);
  assert.deepEqual(result.data[0], {
    big: '9007199254740993',
    amount: '10.50',
    day: '2024-01-02',
    note: null,
    bin: '0xCAFE',
    f: 1.1,
    x: 1,
    x_2: 2,
  });
  assert.deepEqual(result.data[1], { big: '-1', amount: null, day: null, note: 'b', bin: null, f: null, x: null, x_2: 3 });
  assert.equal(result.rowCount, 2);
  assert.deepEqual(result.fields.map((field) => field.dataTypeName), ['bigint', 'decimal(10,2)', 'date', 'string', 'binary', 'float', 'int', 'int']);
  await query(conn(), 'SELECT 2');
  // One session for both, opened with USE on the schema.
  assert.equal(hive.log.sessions.length, 1);
  assert.equal(hive.log.sessions[0].username, 'nuri');
  assert.deepEqual(hive.log.statements, ['USE `demo`', 'SELECT ...', 'SELECT 2']);
  assert.equal(sessions.size, 1);
});

test('query: several statements show the last result; statements without rows', async () => {
  const hive = useHive({
    answer: (sql) => (/SELECT 4/.test(sql) ? { columns: [{ name: 'n', type: INT }], rows: [[4]] } : { columns: [], rows: [] }),
  });
  const result = await query(conn(), "SET a=1;\nINSERT INTO t VALUES ('x;y'); -- done;\nSELECT 4 AS n;");
  assert.deepEqual(result.data, [{ n: 4 }]);
  assert.deepEqual(hive.log.statements, ['USE `demo`', 'SET a=1', "INSERT INTO t VALUES ('x;y')", '-- done;\nSELECT 4 AS n']);
  const ddl = await query(conn(), 'CREATE TABLE t (a INT)');
  assert.deepEqual(ddl, { success: true, data: [], fields: [], rowCount: 0 });
  assert.deepEqual(await query(conn(), '  ;  -- nothing\n'), { success: true, data: [], fields: [], rowCount: 0 });
});

test('query: errors come back without the query id and Java noise', async () => {
  useHive({
    answer: (sql) => {
      if (sql.startsWith('USE')) return { columns: [], rows: [] };
      if (sql === 'BAD SYNC') return { syncError: 'ParseException: Syntax error in line 1:\nBAD SYNC\n^\nEncountered: IDENTIFIER' };
      return { error: "Query 7b406bc338849f38:18bdad7200000000 failed:\nAnalysisException: Could not resolve table reference: 'nope'" };
    },
  });
  const result = await query(conn(), 'SELECT * FROM nope');
  assert.deepEqual(result, { success: false, error: "AnalysisException: Could not resolve table reference: 'nope'" });
  const sync = await query(conn(), 'BAD SYNC');
  assert.match(sync.error, /^ParseException: Syntax error in line 1/);
});

test('query: Stop cancels the operation on the server; the session stays', async () => {
  const hive = useHive({
    answer: (sql) => (sql === 'SLOW' ? { wait: true, columns: [{ name: 'n', type: INT }], rows: [] } : { columns: [{ name: 'n', type: INT }], rows: [[1]] }),
  });
  let stop = null;
  const running = query(conn(), 'SLOW', { onCancelable: (fn) => { stop = fn; } });
  await new Promise((resolve) => setTimeout(resolve, 20));
  await stop();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  assert.equal(hive.log.cancels, 1);
  assert.equal((await query(conn(), 'SELECT 1')).success, true);
  assert.equal(hive.log.sessions.length, 1);
});

test('a lost connection fails the waiting query; the next query opens a new session', async () => {
  const hive = useHive({
    answer: (sql) => (sql === 'SLOW' ? { wait: true, columns: [], rows: [] } : { columns: [{ name: 'n', type: INT }], rows: [[1]] }),
  });
  const running = query(conn(), 'SLOW');
  await new Promise((resolve) => setTimeout(resolve, 20));
  hive.log.clients[0].emit('close');
  const lost = await running;
  assert.equal(lost.success, false);
  assert.match(lost.error, /closed the connection/);
  assert.equal((await query(conn(), 'SELECT 1')).success, true);
  assert.equal(hive.log.sessions.length, 2);
});

test('test opens its own session and closes it', async () => {
  const hive = useHive({ answer: (sql) => (sql.startsWith('USE') ? { columns: [], rows: [] } : { columns: [{ name: 'ok', type: INT }], rows: [[1]] }) });
  assert.equal(await testConnection(conn()), true);
  assert.equal(hive.log.closedSessions, 1);
  assert.equal(sessions.size, 0);
  useHive({
    answer: () => ({}),
    onConnect: () => {
      throw new Error('Authentication error: Error validating the login');
    },
  });
  await assert.rejects(testConnection(conn()), /refused the sign-in/);
});

const META_TABLES = [
  { name: 'TABLE_CAT', type: STRING },
  { name: 'TABLE_SCHEM', type: STRING },
  { name: 'TABLE_NAME', type: STRING },
  { name: 'TABLE_TYPE', type: STRING },
];
const META_COLUMNS = [
  { name: 'TABLE_MD', type: STRING },
  { name: 'TABLE_NAME', type: STRING },
  { name: 'COLUMN_NAME', type: STRING },
  { name: 'TYPE_NAME', type: STRING },
  { name: 'COLUMN_SIZE', type: INT },
  { name: 'DECIMAL_DIGITS', type: INT },
  { name: 'ORDINAL_POSITION', type: INT },
  { name: 'IS_NULLABLE', type: STRING },
];

test('extractSchema: GetTables and GetColumns (TABLE_MD); _impala_builtins left out', async () => {
  const requests = [];
  useHive({
    answer: () => ({ columns: [], rows: [] }),
    metadata: (method, request) => {
      requests.push([method, request.schemaName]);
      if (method === 'getTables') {
        return {
          columns: META_TABLES,
          rows: [
            ['', 'demo', 'orders', 'TABLE'],
            ['', 'demo', 'big_orders', 'VIEW'],
            ['', '_impala_builtins', 'g', 'VIEW'],
            ['', null, 'tv', 'VIEW'],
          ],
        };
      }
      return {
        columns: META_COLUMNS,
        rows: [
          ['demo', 'orders', 'amount', 'DECIMAL(10,2)', 10, 2, 1, 'YES'],
          ['demo', 'orders', 'id', 'BIGINT', 19, 0, 0, 'NO'],
          ['demo', 'big_orders', 'id', 'BIGINT', 19, 0, 0, 'YES'],
          ['_impala_builtins', 'g', 'a', 'INT', 10, 0, 0, 'YES'],
        ],
      };
    },
  });
  const { tables } = await extractSchema(conn());
  assert.deepEqual(requests, [['getTables', '%'], ['getColumns', '%']]);
  assert.deepEqual(tables.map((t) => `${t.schema}.${t.name} ${t.type}`), ['demo.orders TABLE', 'demo.big_orders VIEW']);
  assert.deepEqual(tables[0].columns.map((c) => [c.name, c.typeName, c.ordinalPosition, c.nullable, c.precision, c.scale]), [
    ['id', 'bigint', 1, false, 19, 0],
    ['amount', 'decimal(10,2)', 2, true, 10, 2],
  ]);
  requests.length = 0;
  await extractSchema(conn({ schemaFilter: 'demo, sales' }));
  assert.deepEqual(requests, [['getTables', 'demo'], ['getColumns', 'demo'], ['getTables', 'sales'], ['getColumns', 'sales']]);
});

test('listSchemas: SHOW DATABASES without USE, _impala_builtins left out', async () => {
  const hive = useHive({
    answer: () => ({
      columns: [{ name: 'name', type: STRING }, { name: 'comment', type: STRING }],
      rows: [['_impala_builtins', 'System database'], ['default', 'Default Hive database'], ['demo', '']],
    }),
  });
  assert.deepEqual(await listSchemas(conn({ schema: '' })), ['default', 'demo']);
  assert.deepEqual(hive.log.statements, ['SHOW DATABASES']);
});

test('sameTarget and nameHint', () => {
  assert.equal(sameTarget(conn(), conn({ host: 'LOCALHOST', password: 'x' })), true);
  assert.equal(sameTarget(conn(), conn({ schema: 'other' })), false);
  assert.equal(sameTarget(conn({ transport: 'http' }), conn({ transport: 'http', httpPath: 'other' })), false);
  assert.equal(nameHint(conn()), 'demo');
  assert.equal(nameHint(conn({ schema: '' })), 'localhost');
});

test('splitStatements keeps semicolons in strings, names and comments', () => {
  assert.deepEqual(splitStatements("SELECT 'a;b', `c;d` FROM t; /* x; */ SELECT \"e\\\";f\";\n-- only a comment;"), [
    "SELECT 'a;b', `c;d` FROM t",
    '/* x; */ SELECT "e\\";f"',
  ]);
});

test('cleanMessage, int64Text, toCell, withEmptyDefault', () => {
  assert.equal(cleanMessage('Query 1:2 failed:\nAnalysisException: Database does not exist: x'), 'AnalysisException: Database does not exist: x');
  assert.equal(cleanMessage(''), 'The query failed');
  const buffer = Buffer.alloc(8);
  buffer.writeBigInt64BE(-9223372036854775808n);
  assert.equal(int64Text({ buffer, offset: 0 }), '-9223372036854775808');
  assert.equal(toCell(6, Number.NaN), 'NaN');
  assert.equal(toCell(7, 'text'), 'text');
  assert.equal(withEmptyDefault('{{ env_var("db-password-x") }}'), '{{ env_var("db-password-x", "") }}');
});

test("Studio's notebook row cap goes on the query itself", () => {
  assert.equal(
    studioPaging('SELECT * FROM (\nSELECT * FROM t ORDER BY a DESC;\n) AS rs_result LIMIT 100'),
    'SELECT * FROM t ORDER BY a DESC\nLIMIT 100',
  );
  const limited = 'SELECT * FROM (\nSELECT * FROM t LIMIT 5\n) AS rs_result LIMIT 100';
  assert.equal(studioPaging(limited), limited);
  assert.equal(studioPaging("SELECT * FROM (\nSELECT 'limit' AS s -- limit\n) AS rs_result LIMIT 10"), "SELECT 'limit' AS s -- limit\nLIMIT 10");
  assert.equal(studioPaging('SELECT 1'), 'SELECT 1');
});
