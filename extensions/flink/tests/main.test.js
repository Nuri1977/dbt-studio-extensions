// The main half against a stand-in for the Flink SQL Gateway's REST API:
// what Studio is given, the dbt profile, the JDBC URL, sessions and their
// init SQL, results (exact numbers, changelogs, pages), Stop and errors.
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
  listCatalogs,
  listDatabases,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  messageFromErrors,
  parseJson,
  rawJson,
  RawNumber,
  toCell,
  typeLabel,
  decimalText,
  applyChangelog,
  uniqueNames,
  splitStatements,
  studioPaging,
  sessionProperties,
  initStatements,
  requestOptions,
  closeAll,
  resetApiVersions,
  setTransport,
} = extension.internals;

const conn = (extra = {}) => ({ type: 'flink', name: 'local', host: 'localhost', port: 8083, ...extra });

const col = (name, type, extra = {}) => ({ name, logicalType: { type, nullable: true, ...extra }, comment: null });
const OK = { columns: [col('result', 'VARCHAR', { length: 2147483647 })], rows: [['OK']], kind: 'SUCCESS', query: false };

// A stand-in gateway. `answer(statement, session)` gives { columns, rows,
// kind, query }, { error }, { pages: [...] } (raw result bodies), or 'WAIT'
// (the result never comes until the operation is cancelled). Every request
// and every statement is kept.
const gateway = (answer = () => OK, { versions = ['V1', 'V2', 'V3'] } = {}) => {
  const log = { requests: [], statements: [], sessions: [], closed: [], cancelled: [], closedOps: [], gone: new Set() };
  let sessionCount = 0;
  let opCount = 0;
  const ops = new Map();
  const reply = (status, body) => ({ status, body: typeof body === 'string' ? body : JSON.stringify(body) });
  const errorBody = (message) =>
    reply(500, {
      errors: [
        'Internal server error.',
        `<Exception on server side:\norg.apache.flink.table.gateway.api.utils.SqlGatewayException: Failed to fetchResults.\n\tat x\nCaused by: org.apache.flink.table.gateway.service.utils.SqlExecutionException: Failed to execute the operation 1.\n\tat y\nCaused by: org.apache.flink.table.api.ValidationException: ${message}\n\tat z\n`,
      ],
    });
  setTransport(async (options, body, signal) => {
    const json = body ? JSON.parse(body) : null;
    log.requests.push({ method: options.method, path: options.path, body: json, headers: options.headers, options });
    const { path, method } = options;
    if (path === '/api_versions') return reply(200, { versions });
    let m = /^\/v(\d+)\/sessions$/.exec(path);
    if (m && method === 'POST') {
      sessionCount += 1;
      const handle = `s${sessionCount}`;
      log.sessions.push({ handle, version: Number(m[1]), properties: json.properties, name: json.sessionName });
      return reply(200, { sessionHandle: handle });
    }
    m = /^\/v\d+\/sessions\/([^/]+)$/.exec(path);
    if (m && method === 'DELETE') {
      log.closed.push(m[1]);
      return reply(200, { status: 'CLOSED' });
    }
    m = /^\/v\d+\/sessions\/([^/]+)\/heartbeat$/.exec(path);
    if (m) return reply(200, {});
    m = /^\/v\d+\/sessions\/([^/]+)\/statements$/.exec(path);
    if (m) {
      if (log.gone.has(m[1])) return errorBody(`Session '${m[1]}' does not exist.`);
      opCount += 1;
      const handle = `o${opCount}`;
      log.statements.push({ session: m[1], statement: json.statement });
      ops.set(handle, { answer: await answer(json.statement, m[1]), statement: json.statement });
      return reply(200, { operationHandle: handle });
    }
    m = /^\/v\d+\/sessions\/([^/]+)\/operations\/([^/]+)\/(cancel|close)$/.exec(path);
    if (m) {
      (m[3] === 'cancel' ? log.cancelled : log.closedOps).push(ops.get(m[2]) && ops.get(m[2]).statement);
      if (ops.get(m[2])) ops.get(m[2]).cancelled = true;
      return reply(200, { status: m[3] === 'cancel' ? 'CANCELED' : 'CLOSED' });
    }
    m = /^(\/v\d+\/sessions\/([^/]+)\/operations\/([^/]+))\/result\/(\d+)\?rowFormat=JSON$/.exec(path);
    if (m) {
      const op = ops.get(m[3]);
      const token = Number(m[4]);
      const a = op.answer;
      if (a === 'WAIT') {
        return new Promise((resolve, reject) => {
          const tick = setInterval(() => {
            if (op.cancelled) {
              clearInterval(tick);
              resolve(reply(200, { resultType: 'EOS', results: { columns: [], data: [] } }));
            }
          }, 5);
          if (signal) {
            signal.addEventListener('abort', () => {
              clearInterval(tick);
              reject(Object.assign(new Error('Query cancelled'), { cancelled: true }));
            });
          }
        });
      }
      if (a.error) return errorBody(a.error);
      const nextUri = (t) => `${m[1]}/result/${t}?rowFormat=JSON`;
      op.reads = (op.reads || 0) + 1;
      if (a.pages) {
        // Served one after another, whatever the token.
        const page = a.pages[op.reads - 1];
        if (typeof page === 'string') {
          return reply(200, op.reads < a.pages.length ? `{"nextResultUri":"${nextUri(op.reads)}",${page.slice(1)}` : page);
        }
        return reply(200, { ...page, nextResultUri: op.reads < a.pages.length ? nextUri(op.reads) : undefined });
      }
      const results = (data) => ({ columns: a.columns || [], rowFormat: 'JSON', data });
      // The first read: the job is not ready yet; the same token again.
      if (op.reads === 1) return reply(200, { resultType: 'NOT_READY', nextResultUri: nextUri(0) });
      const last = token >= 1;
      return reply(200, {
        resultType: last ? 'EOS' : 'PAYLOAD',
        isQueryResult: a.query !== false,
        resultKind: a.kind || 'SUCCESS_WITH_CONTENT',
        jobID: 'j1',
        results: results(last ? [] : (a.rows || []).map((fields) => (Array.isArray(fields) ? { kind: 'INSERT', fields } : fields))),
        nextResultUri: last ? undefined : nextUri(1),
      });
    }
    return reply(404, { errors: ['Not found: ' + path] });
  });
  return log;
};

test.beforeEach(() => {
  resetApiVersions();
});
test.afterEach(async () => {
  await closeAll();
  setTransport(null);
});

test('activate registers the connection type and the pickers', () => {
  const registered = [];
  const handlers = new Map();
  extension.activate({
    connections: { register: (d) => registered.push(d) },
    ipc: { handle: (channel, fn) => handlers.set(channel, fn) },
    log: { info: () => {} },
  });
  assert.equal(registered.length, 1);
  assert.equal(registered[0].descriptor.type, 'flink');
  assert.ok(registered[0].integrations['rosetta.dbt']);
  assert.ok(registered[0].integrations['rosetta.rosetta-cli']);
  assert.ok(handlers.has('flink:list-catalogs'));
  assert.ok(handlers.has('flink:list-databases'));
});

test('the descriptor names Apache Flink and its SQL rules', () => {
  assert.equal(descriptor.displayName, 'Apache Flink');
  assert.deepEqual(descriptor.sql.rules, { quote: 'backtick', folding: 'none', limit: 'limit' });
  assert.equal(descriptor.capabilities.dbt, true);
});

test('the dbt profile is dbt-flink-adapter with the catalog as database and the Flink database as schema', () => {
  assert.equal(dbtSupport.adapterType, 'flink');
  assert.equal(dbtSupport.adapterPackage, 'dbt-flink-adapter');
  assert.deepEqual(dbtSupport.toProfileOutput(conn({ name: 'my flink', database: 'demo' })), {
    type: 'flink',
    host: 'localhost',
    port: 8083,
    session_name: 'studio_my_flink',
    database: 'default_catalog',
    schema: 'demo',
    threads: 1,
  });
  const defaults = dbtSupport.toProfileOutput(conn({ port: '' }));
  assert.equal(defaults.port, 8083);
  assert.equal(defaults.schema, 'default_database');
});

test('a profiles.yml output becomes a connection', () => {
  assert.deepEqual(dbtSupport.fromProfileOutput({ type: 'flink', host: 'h', port: 9083, session_name: 's', database: 'hive', schema: 'sales' }), {
    host: 'h',
    port: 9083,
    catalog: 'hive',
    database: 'sales',
    ssl: false,
    mode: 'batch',
  });
  assert.equal(dbtSupport.fromProfileOutput({ host: 'h' }).catalog, 'default_catalog');
});

test('the JDBC URL is the Flink JDBC driver URL', () => {
  assert.equal(rosettaSupport.toJdbcUrl(conn({ catalog: 'hive', database: 'sales' })), 'jdbc:flink://localhost:8083/hive/sales');
});

test('validate asks for a host, a sane port, mode and limits', async () => {
  await assert.rejects(validate(conn({ host: '' })), /Host is required/);
  await assert.rejects(validate(conn({ port: 'x' })), /Port must be/);
  await assert.rejects(validate(conn({ mode: 'turbo' })), /batch or streaming/);
  await assert.rejects(validate(conn({ maxRows: 0 })), /Row limit/);
  await assert.rejects(validate(conn({ streamSeconds: -1 })), /time limit/);
  await validate(conn({ mode: 'streaming', maxRows: '50', streamSeconds: '10' }));
});

test('requests are plain HTTP by default, HTTPS and Basic auth when asked', () => {
  const plainOptions = requestOptions(conn(), 'GET', '/api_versions');
  assert.equal(plainOptions.protocol, 'http:');
  assert.equal(plainOptions.headers.Authorization, undefined);
  const tls = requestOptions(conn({ ssl: true, port: '', username: 'u', password: 'p', trustServerCertificate: true }), 'POST', '/x');
  assert.equal(tls.protocol, 'https:');
  assert.equal(tls.port, 443);
  assert.equal(tls.rejectUnauthorized, false);
  assert.equal(tls.headers.Authorization, `Basic ${Buffer.from('u:p').toString('base64')}`);
  assert.equal(tls.headers['Content-Type'], 'application/json');
});

test('sessions run in batch mode with synchronous INSERT unless streaming is asked', () => {
  assert.deepEqual(sessionProperties(conn()), { 'execution.runtime-mode': 'batch', 'table.dml-sync': 'true' });
  assert.deepEqual(sessionProperties(conn({ mode: 'streaming' })), { 'execution.runtime-mode': 'streaming' });
});

test('init SQL runs first, then USE CATALOG and USE for a non-default database', () => {
  assert.deepEqual(initStatements(conn()), []);
  assert.deepEqual(initStatements(conn({ initSql: 'CREATE DATABASE IF NOT EXISTS demo;\n-- note\n', database: 'demo' })), [
    'CREATE DATABASE IF NOT EXISTS demo',
    'USE CATALOG `default_catalog`',
    'USE `demo`',
  ]);
});

test('Test Connection opens its own session with the API version, runs init SQL and SELECT 1, then closes it', async () => {
  const log = gateway((sql) => (/^SELECT 1/.test(sql) ? { columns: [col('ok', 'INTEGER')], rows: [[1]] } : OK));
  assert.equal(await testConnection(conn({ initSql: 'CREATE DATABASE d', database: 'd' })), true);
  assert.equal(log.sessions[0].version, 3);
  assert.equal(log.sessions[0].properties['execution.runtime-mode'], 'batch');
  assert.deepEqual(log.statements.map((s) => s.statement), ['CREATE DATABASE d', 'USE CATALOG `default_catalog`', 'USE `d`', 'SELECT 1 AS ok']);
  assert.deepEqual(log.closed, ['s1']);
});

test('a gateway without API v2 is refused in plain words', async () => {
  gateway(undefined, { versions: ['V1'] });
  await assert.rejects(testConnection(conn()), /needs v2 or later/);
});

test('a failing init statement names its number and closes the session', async () => {
  const log = gateway((sql) => (/BROKEN/.test(sql) ? { error: "Object 'x' not found" } : OK));
  await assert.rejects(testConnection(conn({ initSql: 'CREATE DATABASE a; BROKEN' })), /Session init SQL, statement 2, failed: Object 'x' not found/);
  assert.deepEqual(log.closed, ['s1']);
});

test('queries share one session per connection, so a CREATE TABLE stays for the next query', async () => {
  const log = gateway((sql) => (/^SELECT/.test(sql) ? { columns: [col('n', 'BIGINT')], rows: [[1]] } : OK));
  const created = await query(conn(), 'CREATE TABLE t (n BIGINT)');
  assert.deepEqual(created, { success: true, data: [], fields: [], rowCount: 0 });
  await query(conn(), 'SELECT n FROM t');
  assert.equal(log.sessions.length, 1);
  assert.deepEqual(new Set(log.statements.map((s) => s.session)), new Set(['s1']));
  // Every operation is closed on the gateway after it is read.
  assert.equal(log.closedOps.length, 2);
});

test('a query returns typed rows and fields with nothing rounded', async () => {
  const body = (data) =>
    `{"resultType":"PAYLOAD","isQueryResult":true,"resultKind":"SUCCESS_WITH_CONTENT","results":{"columns":${JSON.stringify([
      col('id', 'BIGINT'),
      col('amount', 'DECIMAL', { precision: 10, scale: 2 }),
      col('who', 'VARCHAR', { length: 2147483647 }),
      col('at', 'TIMESTAMP_WITHOUT_TIME_ZONE', { precision: 3 }),
      col('tags', 'ARRAY', { elementType: { type: 'BIGINT' } }),
      col('ok', 'BOOLEAN'),
      col('d', 'DOUBLE'),
    ])},"rowFormat":"JSON","data":${data}}}`;
  gateway(() => ({
    pages: [
      { resultType: 'NOT_READY' },
      body('[{"kind":"INSERT","fields":[9007199254740993,12.5,"ada","2026-01-02T03:04:05.123",[9007199254740993],true,1.5]}]'),
      body('[{"kind":"INSERT","fields":[2,7,"linus",null,[],false,2]}]').replace('PAYLOAD', 'EOS'),
    ],
  }));
  const result = await query(conn(), 'SELECT * FROM t');
  assert.equal(result.success, true, result.error);
  assert.deepEqual(result.fields.map((f) => f.type), ['BIGINT', 'DECIMAL(10, 2)', 'STRING', 'TIMESTAMP(3)', 'ARRAY<BIGINT>', 'BOOLEAN', 'DOUBLE']);
  assert.deepEqual(result.data[0], {
    id: '9007199254740993',
    amount: '12.50',
    who: 'ada',
    at: '2026-01-02 03:04:05.123',
    tags: '[9007199254740993]',
    ok: true,
    d: 1.5,
  });
  assert.equal(result.data[1].id, 2);
  assert.equal(result.data[1].amount, '7.00');
  assert.equal(result.data[1].at, null);
  assert.equal(result.rowCount, 2);
});

test('a streaming changelog is shown as the table it describes', async () => {
  gateway(() => ({
    columns: [col('k', 'INTEGER'), col('n', 'BIGINT')],
    rows: [
      { kind: 'INSERT', fields: [1, 1] },
      { kind: 'INSERT', fields: [2, 1] },
      { kind: 'UPDATE_BEFORE', fields: [1, 1] },
      { kind: 'UPDATE_AFTER', fields: [1, 2] },
      { kind: 'DELETE', fields: [2, 1] },
    ],
  }));
  const result = await query(conn({ mode: 'streaming' }), 'SELECT k, count(*) AS n FROM s GROUP BY k');
  assert.deepEqual(result.data, [{ k: 1, n: 2 }]);
});

test('the row limit cuts a result and cancels its job', async () => {
  const log = gateway(() => ({ columns: [col('n', 'INTEGER')], rows: [[1], [2], [3], [4]] }));
  const result = await query(conn({ maxRows: 2 }), 'SELECT n FROM big');
  assert.deepEqual(result.data, [{ n: 1 }, { n: 2 }]);
  assert.deepEqual(log.cancelled, ['SELECT n FROM big']);
});

test('in streaming mode a query is read until the time limit, then its job is cancelled', async () => {
  const log = gateway(() => ({
    pages: Array.from({ length: 400 }, () => ({
      resultType: 'PAYLOAD',
      isQueryResult: true,
      resultKind: 'SUCCESS_WITH_CONTENT',
      results: { columns: [col('n', 'INTEGER')], data: [] },
    })),
  }));
  const started = Date.now();
  const result = await query(conn({ mode: 'streaming', streamSeconds: 0.3 }), 'SELECT n FROM endless');
  assert.equal(result.success, true);
  assert.deepEqual(result.data, []);
  assert.ok(Date.now() - started < 3000);
  assert.deepEqual(log.cancelled, ['SELECT n FROM endless']);
});

test('several statements run one after another in the session; the last result is shown', async () => {
  const log = gateway((sql) => (/^SELECT/.test(sql) ? { columns: [col('n', 'INTEGER')], rows: [[7]] } : OK));
  const result = await query(conn(), "SET 'parallelism.default' = '1';\nCREATE VIEW v AS SELECT 7 AS n;\nSELECT n FROM v;");
  assert.deepEqual(log.statements.map((s) => s.statement), ["SET 'parallelism.default' = '1'", 'CREATE VIEW v AS SELECT 7 AS n', 'SELECT n FROM v']);
  assert.deepEqual(result.data, [{ n: 7 }]);
});

test('an error is shown as Flink words it, without the gateway wrappers', async () => {
  gateway(() => ({ error: "SQL validation failed. From line 1, column 15 to line 1, column 18: Object 'nope' not found" }));
  const result = await query(conn(), 'SELECT * FROM nope');
  assert.deepEqual(result, { success: false, error: "SQL validation failed. From line 1, column 15 to line 1, column 18: Object 'nope' not found" });
});

test('a session the gateway dropped is opened again, init SQL included', async () => {
  const log = gateway((sql) => (/^SELECT/.test(sql) ? { columns: [col('n', 'INTEGER')], rows: [[1]] } : OK));
  const c = conn({ initSql: 'CREATE DATABASE IF NOT EXISTS demo' });
  await query(c, 'SELECT 1 AS n');
  log.gone.add('s1');
  const result = await query(c, 'SELECT 1 AS n');
  assert.equal(result.success, true, result.error);
  assert.equal(log.sessions.length, 2);
  assert.deepEqual(
    log.statements.filter((s) => s.session === 's2').map((s) => s.statement),
    ['CREATE DATABASE IF NOT EXISTS demo', 'SELECT 1 AS n'],
  );
});

test('Stop cancels the operation on the gateway and reads as cancelled', async () => {
  const log = gateway((sql) => (/^SELECT/.test(sql) ? 'WAIT' : OK));
  let cancel = null;
  const running = query(conn(), 'SELECT count(*) FROM gen', { onCancelable: (fn) => (cancel = fn) });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(typeof cancel, 'function');
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  assert.ok(log.cancelled.includes('SELECT count(*) FROM gen'));
});

test("Studio's notebook row cap is put on the query itself; SHOW and DESCRIBE are unwrapped", () => {
  const wrap = (sql) => `SELECT * FROM (\n${sql}\n) AS rs_result LIMIT 500`;
  assert.equal(studioPaging(wrap('SELECT a FROM t ORDER BY a;')), 'SELECT a FROM t ORDER BY a\nLIMIT 500');
  assert.equal(studioPaging(wrap('SELECT a FROM t LIMIT 3')), wrap('SELECT a FROM t LIMIT 3'));
  assert.equal(studioPaging(wrap('SELECT a FROM (SELECT a FROM t LIMIT 3) x')), 'SELECT a FROM (SELECT a FROM t LIMIT 3) x\nLIMIT 500');
  assert.equal(studioPaging(wrap('SHOW TABLES')), 'SHOW TABLES');
  assert.equal(studioPaging(wrap('DESCRIBE t')), 'DESCRIBE t');
  assert.equal(studioPaging('SELECT 1'), 'SELECT 1');
});

test('splitStatements keeps strings, quoted names, comments and statement sets whole', () => {
  assert.deepEqual(splitStatements("SELECT ';' AS a; SELECT `x;y` FROM t -- c;\n; /* ; */ SELECT 2"), [
    "SELECT ';' AS a",
    'SELECT `x;y` FROM t -- c;',
    '/* ; */ SELECT 2',
  ]);
  assert.deepEqual(
    splitStatements('EXECUTE STATEMENT SET BEGIN\nINSERT INTO a SELECT 1;\nINSERT INTO b SELECT 2;\nEND;\nSELECT 3'),
    ['EXECUTE STATEMENT SET BEGIN\nINSERT INTO a SELECT 1;\nINSERT INTO b SELECT 2;\nEND', 'SELECT 3'],
  );
  assert.deepEqual(splitStatements("SELECT 'it''s'"), ["SELECT 'it''s'"]);
  assert.deepEqual(splitStatements(' ;\n-- only a comment\n'), []);
});

test('the Data tree lists catalogs, databases, tables, views and columns', async () => {
  const names = (...values) => ({ columns: [col('name', 'VARCHAR')], rows: values.map((v) => [v]), query: false });
  const describe = {
    columns: ['name', 'type', 'null', 'key', 'extras', 'watermark'].map((n) => col(n, 'VARCHAR')),
    rows: [
      ['id', 'BIGINT NOT NULL', false, 'PRI(id)', null, null],
      ['amount', 'DECIMAL(10, 2)', true, null, null, null],
    ],
    query: false,
  };
  gateway((sql) => {
    if (sql === 'SHOW CATALOGS') return names('hive', 'default_catalog');
    if (sql === 'SHOW CURRENT CATALOG') return names('default_catalog');
    if (sql === 'SHOW CURRENT DATABASE') return names('demo');
    if (sql === 'SHOW DATABASES FROM `default_catalog`') return names('default_database', 'demo');
    if (sql === 'SHOW DATABASES FROM `hive`') return { error: 'metastore down' };
    if (sql === 'SHOW TABLES FROM `default_catalog`.`demo`') return names('flights', 'by_carrier');
    if (sql === 'SHOW TABLES FROM `default_catalog`.`default_database`') return names();
    if (/^SHOW VIEWS FROM/.test(sql)) return { error: 'SQL parse failed. Encountered "FROM"' };
    if (sql === 'SHOW VIEWS') return names('by_carrier');
    if (/^DESCRIBE/.test(sql)) return describe;
    return OK;
  });
  const { tables } = await extractSchema(conn({ database: 'demo' }));
  assert.deepEqual(tables.map((t) => `${t.schema}.${t.name}:${t.type}`), ['demo.by_carrier:VIEW', 'demo.flights:TABLE']);
  const flights = tables[1];
  assert.deepEqual(flights.columns.map((c) => [c.name, c.typeName, c.primaryKey, c.nullable, c.precision, c.scale]), [
    ['id', 'BIGINT NOT NULL', true, false, 0, 0],
    ['amount', 'DECIMAL(10, 2)', false, true, 10, 2],
  ]);
});

test('the pickers list catalogs and databases in a session of their own', async () => {
  const log = gateway((sql) => {
    if (sql === 'SHOW CATALOGS') return { columns: [col('catalog name', 'VARCHAR')], rows: [['paimon'], ['default_catalog']] };
    if (sql === 'SHOW DATABASES FROM `paimon`') return { columns: [col('database name', 'VARCHAR')], rows: [['sales'], ['ods']] };
    return OK;
  });
  assert.deepEqual(await listCatalogs(conn({ database: 'not_yet' })), ['default_catalog', 'paimon']);
  assert.deepEqual(await listDatabases(conn(), 'paimon'), ['ods', 'sales']);
  // No USE of a database that may not exist yet; both sessions closed.
  assert.ok(!log.statements.some((s) => /^USE/.test(s.statement)));
  assert.deepEqual(log.closed, ['s1', 's2']);
  await assert.rejects(listCatalogs({}), /Host is required/);
});

test('the JSON reader keeps numbers exactly as sent', () => {
  const value = parseJson('{"a":[9007199254740993, -1.50e3, 0.10],"b":"x\\"y","c":null,"d":true}');
  assert.ok(value.a[0] instanceof RawNumber);
  assert.equal(value.a[0].text, '9007199254740993');
  assert.equal(value.b, 'x"y');
  assert.equal(rawJson(value), '{"a":[9007199254740993,-1.50e3,0.10],"b":"x\\"y","c":null,"d":true}');
  assert.throws(() => parseJson('{"a":}'), SyntaxError);
});

test('values are typed only where nothing is lost', () => {
  const n = (text) => new RawNumber(text);
  assert.equal(toCell(n('42'), { type: 'INTEGER' }), 42);
  assert.equal(toCell(n('9007199254740993'), { type: 'BIGINT' }), '9007199254740993');
  assert.equal(toCell(n('12.5'), { type: 'DECIMAL', scale: 2 }), '12.50');
  assert.equal(toCell(n('3'), { type: 'DECIMAL', scale: 0 }), '3');
  assert.equal(toCell(n('2.5'), { type: 'DOUBLE' }), 2.5);
  assert.equal(toCell('AQI=', { type: 'VARBINARY' }), "x'0102'");
  assert.equal(toCell('1970-01-01T00:00:00Z', { type: 'TIMESTAMP_WITH_LOCAL_TIME_ZONE' }), '1970-01-01T00:00:00Z');
  assert.equal(toCell({ a: n('1') }, { type: 'MAP' }), '{"a":1}');
  assert.equal(toCell(null, { type: 'INTEGER' }), null);
  assert.equal(decimalText('1.234', 2), '1.234');
  assert.equal(typeLabel({ type: 'VARCHAR', length: 40 }), 'VARCHAR(40)');
  assert.equal(typeLabel({ type: 'MAP', keyType: { type: 'VARCHAR', length: 2147483647 }, valueType: { type: 'INTEGER' } }), 'MAP<STRING, INTEGER>');
  assert.deepEqual(applyChangelog([[1]], [{ kind: 'DELETE', fields: [9] }]), [[1]]);
  assert.deepEqual(uniqueNames([{ name: 'a' }, { name: 'a' }, {}]), ['a', 'a_2', 'column3']);
});

test('gateway errors are reduced to the cause a user can act on', () => {
  const stack = (causes) => ['Internal server error.', `<Exception on server side:\n${causes.join('\n\tat x\n')}\n`];
  assert.equal(
    messageFromErrors(
      stack([
        'org.apache.flink.table.gateway.api.utils.SqlGatewayException: Failed to fetchResults.',
        'Caused by: org.apache.flink.table.gateway.service.utils.SqlExecutionException: Failed to execute the operation 1.',
        'Caused by: org.apache.flink.table.api.SqlParserException: SQL parse failed. Encountered "FROM" at line 1, column 12.',
        'Caused by: org.apache.calcite.sql.parser.SqlParseException: Encountered "FROM" at line 1, column 12.',
      ]),
    ),
    'SQL parse failed. Encountered "FROM" at line 1, column 12.',
  );
  assert.equal(
    messageFromErrors(
      stack([
        'Caused by: org.apache.flink.runtime.client.JobExecutionException: Job execution failed.',
        'Caused by: java.io.IOException: Failed to deserialize CSV row \'x\'.',
      ]),
    ),
    "Failed to deserialize CSV row 'x'.",
  );
  assert.equal(messageFromErrors(['Not found: /v9/x']), 'Not found: /v9/x');
});

test('network errors are put in plain words', () => {
  assert.match(messageOf({ code: 'ECONNREFUSED', address: '127.0.0.1', port: 8083 }), /Is the Flink SQL Gateway running/);
  assert.match(messageOf({ code: 'ENOTFOUND', hostname: 'nowhere' }), /nowhere was not found/);
  assert.match(messageOf(new Error('self-signed certificate')), /Trust the server certificate/);
});

test('sameTarget, nameHint and agentHint', () => {
  assert.equal(sameTarget(conn({ database: 'demo' }), conn({ host: 'LOCALHOST', database: 'demo' })), true);
  assert.equal(sameTarget(conn({ database: 'demo' }), conn({ catalog: 'hive', database: 'demo' })), false);
  assert.equal(nameHint(conn({ database: 'demo' })), 'demo');
  assert.equal(nameHint(conn()), 'localhost');
  assert.match(agentHint(), /Flink SQL Gateway/);
  assert.match(agentHint(), /backticks/);
});
