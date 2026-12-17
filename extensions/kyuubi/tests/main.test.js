// The main half against a stand-in for hive-driver (Kyuubi's HiveServer2
// frontend): what Studio is given, the dbt profile, the JDBC URL, engine
// settings, results, sessions, cancel and errors.
const test = require('node:test');
const assert = require('node:assert/strict');

const extension = require('../main.js');
const { makeHive, T } = require('./fakeHive.js');

const {
  descriptor,
  dbtSupport,
  rosettaSupport,
  validate,
  test: testConnection,
  query,
  extractSchema,
  listSchemas,
  serverInfo,
  sessionConfOf,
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
const conn = (extra = {}) => ({ type: 'kyuubi', name: 'local', host: 'localhost', port: 10009, username: 'nuri', schema: 'demo', ...extra });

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
  assert.equal(descriptor.type, 'kyuubi');
  assert.equal(descriptor.displayName, 'Apache Kyuubi');
  assert.deepEqual(descriptor.sql.rules, { quote: 'backtick', folding: 'lower', limit: 'limit' });
  assert.equal(descriptor.lineageDialect, 'spark');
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
  assert.equal(item.integrations['rosetta.dbt'].adapterType, 'spark');
  assert.equal(item.integrations['rosetta.dbt'].adapterPackage, 'dbt-spark');
  assert.equal(typeof item.integrations['rosetta.rosetta-cli'].toJdbcUrl, 'function');
  assert.equal(typeof handlers['kyuubi:list-schemas'], 'function');
  assert.equal(typeof handlers['kyuubi:server-info'], 'function');
  assert.match(agentHint(), /connected to Apache Kyuubi/);
  assert.match(agentHint(), /backticks/);
});

test('dbt profile: thrift with the default sign-in, LDAP, NOSASL and TLS', () => {
  assert.deepEqual(dbtSupport.toProfileOutput(conn(), refs), {
    type: 'spark',
    method: 'thrift',
    host: 'localhost',
    port: 10009,
    user: '{{ env_var("db-user-local") }}',
    schema: 'demo',
    threads: 4,
  });
  const ldap = dbtSupport.toProfileOutput(conn({ authType: 'ldap', password: 'x', ssl: true }), refs);
  assert.equal(ldap.auth, 'LDAP');
  assert.equal(ldap.password, '{{ env_var("db-password-local", "") }}');
  assert.equal(ldap.use_ssl, true);
  const nosasl = dbtSupport.toProfileOutput(conn({ authType: 'nosasl' }), refs);
  assert.equal(nosasl.auth, 'NOSASL');
  assert.equal('password' in nosasl, false);
  // An empty schema is Spark's `default`.
  assert.equal(dbtSupport.toProfileOutput(conn({ schema: '' }), refs).schema, 'default');
});

test('dbt profile: engine settings become server_side_parameters', () => {
  const output = dbtSupport.toProfileOutput(
    conn({ sessionConf: 'kyuubi.engine.share.level=USER\n# a comment\n\nspark.sql.shuffle.partitions = 8' }),
    refs,
  );
  assert.deepEqual(output.server_side_parameters, { 'kyuubi.engine.share.level': 'USER', 'spark.sql.shuffle.partitions': '8' });
  assert.equal(output.method, 'thrift');
  // A broken line is left to validate(); the profile is still written.
  assert.equal('server_side_parameters' in dbtSupport.toProfileOutput(conn({ sessionConf: 'oops' }), refs), false);
  // dbt-spark reaches Kyuubi on the binary transport only, also when the form uses HTTP.
  assert.equal(dbtSupport.toProfileOutput(conn({ transport: 'http', port: 10010 }), refs).method, 'thrift');
});

test('dbt profile read back from a cloned project', () => {
  assert.deepEqual(
    dbtSupport.fromProfileOutput({ type: 'spark', method: 'thrift', host: 'h', port: 10009, user: 'etl', schema: 'analytics', auth: 'LDAP' }),
    { transport: 'binary', host: 'h', port: 10009, authType: 'ldap', ssl: false, trustServerCertificate: false, schema: 'analytics', username: 'etl' },
  );
  const templated = dbtSupport.fromProfileOutput({ method: 'thrift', host: 'h', user: '{{ env_var("u") }}', schema: 's' });
  assert.equal('username' in templated, false);
  assert.equal(templated.port, 10009);
  const withConf = dbtSupport.fromProfileOutput({ method: 'thrift', host: 'h', schema: 's', server_side_parameters: { 'spark.executor.memory': '2g', 'kyuubi.engine.share.level': 'USER' } });
  assert.equal(withConf.sessionConf, 'spark.executor.memory=2g\nkyuubi.engine.share.level=USER');
  assert.deepEqual(sessionConfOf(withConf), { 'spark.executor.memory': '2g', 'kyuubi.engine.share.level': 'USER' });
});

test("Rosetta JDBC URL: Kyuubi's JDBC driver, engine settings after #", () => {
  assert.equal(rosettaSupport.toJdbcUrl(conn(), refs), 'jdbc:kyuubi://localhost:10009/demo');
  assert.equal(
    rosettaSupport.toJdbcUrl(conn({ transport: 'http', port: 10010, ssl: true, httpPath: '/cliservice' }), refs),
    'jdbc:kyuubi://localhost:10010/demo;ssl=true;transportMode=http;httpPath=cliservice',
  );
  assert.equal(rosettaSupport.toJdbcUrl(conn({ authType: 'nosasl' }), refs), 'jdbc:kyuubi://localhost:10009/demo;auth=noSasl');
  assert.equal(
    rosettaSupport.toJdbcUrl(conn({ schema: '', sessionConf: 'kyuubi.engine.share.level=USER; spark.executor.memory=2g' }), refs),
    'jdbc:kyuubi://localhost:10009/default#kyuubi.engine.share.level=USER;spark.executor.memory=2g',
  );
  // No password in the URL: Studio writes it to main.conf.
  assert.doesNotMatch(rosettaSupport.toJdbcUrl(conn({ authType: 'ldap', password: 'secret' }), refs), /secret|password/);
});

test('validate', async () => {
  await validate(conn());
  await assert.rejects(validate(conn({ host: '' })), /Host is required/);
  await assert.rejects(validate(conn({ host: 'http://x' })), /host name only/);
  await assert.rejects(validate(conn({ port: 'abc' })), /Port must be/);
  await assert.rejects(validate(conn({ username: '' })), /User is required/);
  await assert.rejects(validate(conn({ authType: 'ldap', password: '' })), /password is required/);
  await assert.rejects(validate(conn({ sessionConf: 'spark.executor.memory' })), /Engine settings: "spark.executor.memory" is not key=value/);
  await assert.rejects(validate(conn({ catalog: 'my lake' })), /catalog name/);
  // NOSASL needs no user; an unknown sign-in (a token from another form) falls back to NONE.
  await validate(conn({ authType: 'nosasl', username: '' }));
  await assert.rejects(validate(conn({ authType: 'token', username: '' })), /User is required/);
});

test('connectArgs picks the transport and the sign-in', () => {
  useHive({ answer: () => ({}) });
  const plain = connectArgs(conn());
  assert.equal(plain.authentication.kind, 'PlainTcpAuthentication');
  // HiveServer2 refuses an empty password even when it checks nothing.
  assert.deepEqual(plain.authentication.options, { username: 'nuri', password: 'anonymous' });
  assert.equal(plain.connection.constructor.name, 'TcpConnection');
  assert.equal(plain.options.options.ssl, undefined);
  const ldap = connectArgs(conn({ authType: 'ldap', password: 'secret', ssl: true, trustServerCertificate: true }));
  assert.deepEqual(ldap.authentication.options, { username: 'nuri', password: 'secret' });
  assert.equal(ldap.options.options.ssl, true);
  assert.equal(ldap.options.options.rejectUnauthorized, false);
  assert.equal(connectArgs(conn({ authType: 'nosasl' })).authentication.kind, 'NoSaslAuthentication');
  const http = connectArgs(conn({ transport: 'http', httpPath: 'gateway/cliservice', ssl: true }));
  assert.equal(http.connection.constructor.name, 'HttpConnection');
  assert.equal(http.options.options.path, '/gateway/cliservice');
  assert.equal(http.options.options.https, true);
  assert.equal(http.options.options.nodeOptions.rejectUnauthorized, true);
  assert.equal(http.authentication.kind, 'PlainHttpAuthentication');
  assert.deepEqual(http.authentication.options, { username: 'nuri', password: 'anonymous' });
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
  const result = await query(conn({ catalog: 'iceberg' }), "SET a=1;\nINSERT INTO t VALUES ('x;y'); -- done;\nSELECT 4 AS n;");
  assert.deepEqual(result.data, [{ n: 4 }]);
  assert.deepEqual(hive.log.statements, ['USE `iceberg`.`demo`', 'SET a=1', "INSERT INTO t VALUES ('x;y')", '-- done;\nSELECT 4 AS n']);
  const ddl = await query(conn({ catalog: 'iceberg' }), 'CREATE TABLE t (a INT)');
  assert.deepEqual(ddl, { success: true, data: [], fields: [], rowCount: 0 });
  assert.deepEqual(await query(conn(), '  ;  -- nothing\n'), { success: true, data: [], fields: [], rowCount: 0 });
});

test('query: errors come back without the Java noise', async () => {
  useHive({
    answer: (sql) => {
      if (sql.startsWith('USE')) return { columns: [], rows: [] };
      if (sql === 'BAD SYNC') return { syncError: 'org.apache.hive.service.cli.HiveSQLException: Error running query: [PARSE_SYNTAX_ERROR] Syntax error at or near \'BAD\'' };
      return {
        error:
          "org.apache.hive.service.cli.HiveSQLException: Error running query: [TABLE_OR_VIEW_NOT_FOUND] org.apache.spark.sql.AnalysisException: [TABLE_OR_VIEW_NOT_FOUND] The table or view `nope` cannot be found.; line 1 pos 14;\n'Project [*]\n+- 'UnresolvedRelation [nope]\n\n\tat org.apache.spark.sql.hive.thriftserver.HiveThriftServerErrors$.runningQueryError(HiveThriftServerErrors.scala:46)",
      };
    },
  });
  const result = await query(conn(), 'SELECT * FROM nope');
  assert.deepEqual(result, { success: false, error: '[TABLE_OR_VIEW_NOT_FOUND] The table or view `nope` cannot be found.; line 1 pos 14' });
  const sync = await query(conn(), 'BAD SYNC');
  assert.equal(sync.error, "[PARSE_SYNTAX_ERROR] Syntax error at or near 'BAD'");
});

test("query: Kyuubi's wrapped errors come back as the engine's message", async () => {
  useHive({
    answer: (sql) => {
      if (sql.startsWith('USE')) return { columns: [], rows: [] };
      return {
        error:
          "org.apache.kyuubi.KyuubiSQLException: org.apache.kyuubi.KyuubiSQLException: Error operating ExecuteStatement: org.apache.spark.sql.AnalysisException: [TABLE_OR_VIEW_NOT_FOUND] The table or view `demo`.`nope` cannot be found. Verify the spelling.; line 1 pos 14;\n'Project [*]\n+- 'UnresolvedRelation [demo, nope], [], false\n\n\tat org.apache.spark.sql.errors.QueryCompilationErrors$.tableOrViewNotFound(QueryCompilationErrors.scala:1)",
      };
    },
  });
  const result = await query(conn(), 'SELECT * FROM demo.nope');
  assert.deepEqual(result, {
    success: false,
    error: '[TABLE_OR_VIEW_NOT_FOUND] The table or view `demo`.`nope` cannot be found. Verify the spelling.; line 1 pos 14',
  });
  assert.equal(
    cleanMessage('org.apache.kyuubi.KyuubiSQLException: Error operating ExecuteStatement: [PARSE_SYNTAX_ERROR] Syntax error at or near \'SELEC\'.(line 1, pos 0)'),
    "[PARSE_SYNTAX_ERROR] Syntax error at or near 'SELEC'.(line 1, pos 0)",
  );
});

test('engine settings go into OpenSession; a change opens a new session', async () => {
  const hive = useHive({ answer: (sql) => (sql.startsWith('USE') ? { columns: [], rows: [] } : { columns: [{ name: 'n', type: INT }], rows: [[1]] }) });
  await query(conn({ sessionConf: 'spark.sql.shuffle.partitions=7\nkyuubi.engine.share.level=SERVER' }), 'SELECT 1');
  assert.deepEqual(hive.log.sessions[0].configuration, { 'spark.sql.shuffle.partitions': '7', 'kyuubi.engine.share.level': 'SERVER' });
  await query(conn({ sessionConf: 'spark.sql.shuffle.partitions=7\nkyuubi.engine.share.level=SERVER' }), 'SELECT 1');
  assert.equal(hive.log.sessions.length, 1);
  await query(conn({ sessionConf: 'spark.sql.shuffle.partitions=9' }), 'SELECT 1');
  assert.equal(hive.log.sessions.length, 2);
  assert.deepEqual(hive.log.sessions[1].configuration, { 'spark.sql.shuffle.partitions': '9' });
  await query(conn(), 'SELECT 1');
  assert.deepEqual(hive.log.sessions[2].configuration, {});
  const broken = await query(conn({ sessionConf: 'nope' }), 'SELECT 1');
  assert.equal(broken.success, false);
  assert.match(broken.error, /not key=value/);
});

test('serverInfo: GetInfo of the engine and its Spark version', async () => {
  const hive = useHive({
    info: { [T.TGetInfoType.CLI_SERVER_NAME]: 'Spark SQL', [T.TGetInfoType.CLI_DBMS_VER]: '3.5.2' },
    answer: (sql) => (sql === 'SELECT version()' ? { columns: [{ name: 'version()', type: STRING }], rows: [['3.5.2 a1b2c3']] } : { columns: [], rows: [] }),
  });
  assert.deepEqual(await serverInfo(conn()), { server: 'Spark SQL', version: '3.5.2', engine: 'Spark 3.5.2' });
  // No USE: the schema may not exist yet.
  assert.deepEqual(hive.log.statements, ['SELECT version()']);
  assert.equal(hive.log.closedSessions, 1);
  useHive({ answer: () => ({ error: 'Undefined function: version' }) });
  assert.deepEqual(await serverInfo(conn()), { server: '', version: '', engine: '' });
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

test('query: Stop answers at once, without waiting for the server to answer the cancel', async () => {
  let answerCancel = null;
  const hive = useHive({
    cancelWait: new Promise((resolve) => {
      answerCancel = resolve;
    }),
    answer: (sql) => (sql === 'SLOW' ? { wait: true, columns: [{ name: 'n', type: INT }], rows: [] } : { columns: [], rows: [] }),
  });
  let stop = null;
  const running = query(conn(), 'SLOW', { onCancelable: (fn) => { stop = fn; } });
  await new Promise((resolve) => setTimeout(resolve, 20));
  await stop();
  // The cancel is still unanswered, and the query has already ended.
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  assert.equal(hive.log.cancels, 1);
  answerCancel();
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
  { name: 'TABLE_SCHEM', type: STRING },
  { name: 'TABLE_NAME', type: STRING },
  { name: 'COLUMN_NAME', type: STRING },
  { name: 'TYPE_NAME', type: STRING },
  { name: 'COLUMN_SIZE', type: INT },
  { name: 'DECIMAL_DIGITS', type: INT },
  { name: 'ORDINAL_POSITION', type: INT },
  { name: 'IS_NULLABLE', type: STRING },
];

test('extractSchema: GetTables and GetColumns of the session catalog', async () => {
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
            ['', 'global_temp', 'g', 'VIEW'],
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
          ['global_temp', 'g', 'a', 'INT', 10, 0, 0, 'YES'],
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
  await extractSchema(conn({ schemaFilter: 'demo, global_temp' }));
  assert.deepEqual(requests, [['getTables', 'demo'], ['getColumns', 'demo'], ['getTables', 'global_temp'], ['getColumns', 'global_temp']]);
});

test('extractSchema: another catalog through SHOW TABLES, SHOW VIEWS and DESCRIBE', async () => {
  const hive = useHive({
    answer: (sql) => {
      if (sql.startsWith('SHOW TABLES')) {
        return {
          columns: [{ name: 'namespace', type: STRING }, { name: 'tableName', type: STRING }, { name: 'isTemporary', type: 0 }],
          rows: [['sales', 'orders', false], ['sales', 'v', false], ['', 'tmp', true]],
        };
      }
      if (sql.startsWith('SHOW VIEWS')) {
        return { columns: [{ name: 'namespace', type: STRING }, { name: 'viewName', type: STRING }, { name: 'isTemporary', type: 0 }], rows: [['sales', 'v', false]] };
      }
      if (sql.startsWith('DESCRIBE')) {
        return {
          columns: [{ name: 'col_name', type: STRING }, { name: 'data_type', type: STRING }, { name: 'comment', type: STRING }],
          rows: [['id', 'bigint', null], ['day', 'date', null], ['', '', ''], ['# Partitioning', '', ''], ['Part 0', 'day', '']],
        };
      }
      return { columns: [], rows: [] };
    },
  });
  const { tables } = await extractSchema(conn({ catalog: 'lake', schema: 'sales' }));
  assert.deepEqual(tables.map((t) => `${t.schema}.${t.name} ${t.type} ${t.columns.map((c) => `${c.name}:${c.typeName}`).join(',')}`), [
    'sales.orders TABLE id:bigint,day:date',
    'sales.v VIEW id:bigint,day:date',
  ]);
  assert.ok(hive.log.statements.includes('SHOW TABLES IN `lake`.`sales`'));
  assert.ok(hive.log.statements.includes('DESCRIBE TABLE `lake`.`sales`.`orders`'));
});

test('listSchemas: SHOW DATABASES without USE, global_temp left out', async () => {
  const hive = useHive({ answer: () => ({ columns: [{ name: 'namespace', type: STRING }], rows: [['demo'], ['default'], ['global_temp']] }) });
  assert.deepEqual(await listSchemas(conn({ schema: '' })), ['default', 'demo']);
  assert.deepEqual(hive.log.statements, ['SHOW DATABASES']);
  await listSchemas(conn({ catalog: 'lake' }));
  assert.equal(hive.log.statements[1], 'SHOW NAMESPACES IN `lake`');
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
  assert.equal(cleanMessage('org.apache.hive.service.cli.HiveSQLException: Error running query: [SCHEMA_NOT_FOUND] [SCHEMA_NOT_FOUND] The schema `x` cannot be found.'), '[SCHEMA_NOT_FOUND] The schema `x` cannot be found.');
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
