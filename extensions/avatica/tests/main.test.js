// The main half against a stand-in Avatica server: a transport that answers
// Avatica requests the way a server does, in JSON or in Protobuf.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const extension = require('../main.js');
const protobuf = require('../protobuf.js');

const {
  descriptor,
  rosettaSupport,
  validate,
  test: testConnection,
  query,
  extractSchema,
  listSchemas,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  cleanError,
  parseJson,
  parseChallenge,
  toCell,
  toTable,
  splitStatements,
  studioPaging,
  requestOptions,
  urlOf,
  MAX_ROWS,
  digestState,
  setTransport,
} = extension.internals;

const conn = { type: 'avatica', name: 'local', host: 'localhost', port: 28765, username: 'SCOTT', password: 'TIGER' };
const pbConn = { ...conn, serialization: 'protobuf' };

// A column of an Avatica signature.
const col = (name, type, extra = {}) => ({
  columnName: name,
  label: name,
  type: { name: type, id: extra.id || 0, rep: extra.rep || 'OBJECT' },
  scale: extra.scale || 0,
  precision: extra.precision || 0,
});

const rowsetSignature = (columns) => ({ columns, sql: null, parameters: [], cursorFactory: { style: 'LIST' } });

// ------------------------------------------- the stand-in's Protobuf side

const REP_NUMBER = Object.fromEntries(Object.entries(protobuf.REP).map(([n, name]) => [name, Number(n)]));
const PROTO_REQUEST = {
  OpenConnectionRequest: 'openConnection',
  CloseConnectionRequest: 'closeConnection',
  ConnectionSyncRequest: 'connectionSync',
  CreateStatementRequest: 'createStatement',
  CloseStatementRequest: 'closeStatement',
  PrepareAndExecuteRequest: 'prepareAndExecute',
  FetchRequest: 'fetch',
  DatabasePropertyRequest: 'databaseProperties',
  SchemasRequest: 'getSchemas',
  CatalogsRequest: 'getCatalogs',
  TablesRequest: 'getTables',
  ColumnsRequest: 'getColumns',
};

// A Protobuf request read back into the JSON shape the stand-in works with.
const readProtoRequest = (body) => {
  const wire = protobuf.decode('WireMessage', body);
  const short = wire.name.slice(protobuf.REQUEST_PACKAGE.length);
  const fields = protobuf.decode(short, wire.wrappedMessage || Buffer.alloc(0));
  const request = { request: PROTO_REQUEST[short], ...fields, proto: short };
  if (short === 'OpenConnectionRequest') request.info = Object.fromEntries((fields.info || []).map((e) => [e.key, e.value]));
  if (short === 'PrepareAndExecuteRequest') request.maxRowsInFirstFrame = fields.firstFrameMaxSize;
  if (short === 'ConnectionSyncRequest') request.connProps = fields.connProps;
  if (short === 'FetchRequest') request.offset = fields.offset || 0;
  if (request.statementId === undefined && /Statement|Execute|Fetch/.test(short)) request.statementId = 0;
  return request;
};

// A value as a TypedValue, the way a server writes it for its column.
const typed = (value, rep = 'OBJECT') => {
  if (value === null || value === undefined) return { type: REP_NUMBER.NULL, null: true };
  if (Array.isArray(value)) return { type: REP_NUMBER.ARRAY, arrayValue: value.map((v) => typed(v)) };
  if (rep === 'BYTE_STRING') return { type: REP_NUMBER.BYTE_STRING, bytesValue: Buffer.from(value, 'base64') };
  if (rep === 'NUMBER') return { type: REP_NUMBER.NUMBER, stringValue: String(value) };
  if (typeof value === 'boolean') return { type: REP_NUMBER.BOOLEAN, boolValue: value };
  if (typeof value === 'number' && !Number.isInteger(value)) return { type: REP_NUMBER.DOUBLE, doubleValue: value };
  if (typeof value === 'number' || (/^-?\d+$/.test(value) && /LONG|INT|SHORT|BYTE|DATE|TIME/.test(rep))) {
    return { type: REP_NUMBER[rep] !== undefined && rep !== 'OBJECT' ? REP_NUMBER[rep] : REP_NUMBER.LONG, numberValue: value };
  }
  return { type: REP_NUMBER.STRING, stringValue: String(value) };
};

const protoColumn = (c) => ({
  label: c.label,
  columnName: c.columnName,
  scale: c.scale,
  precision: c.precision,
  type: { id: c.type.id >>> 0, name: c.type.name, rep: REP_NUMBER[c.type.rep] || 0 },
});
const protoFrame = (frame, columns) =>
  frame && {
    offset: frame.offset,
    done: frame.done,
    rows: frame.rows.map((row) => ({
      value: row.map((v, i) => {
        const rep = columns[i] ? columns[i].type.rep : 'OBJECT';
        return Array.isArray(v) ? { hasArrayValue: true, arrayValue: v.map((x) => typed(x)) } : { scalarValue: typed(v, rep) };
      }),
    })),
  };
const protoResultSet = (r) => ({
  connectionId: r.connectionId,
  statementId: r.statementId,
  ownStatement: r.ownStatement,
  signature: r.signature ? { columns: r.signature.columns.map(protoColumn) } : undefined,
  firstFrame: protoFrame(r.firstFrame, r.signature ? r.signature.columns : []),
  updateCount: r.updateCount < 0 ? 2n ** 64n - 1n : r.updateCount,
});

// A JSON-shaped answer as the bytes a Protobuf server sends.
const protoAnswer = (answer, request) => {
  switch (answer.response) {
    case 'executeResults':
      return protobuf.encodeResponse('ExecuteResponse', { results: answer.results.map(protoResultSet), missingStatement: answer.missingStatement });
    case 'resultSet':
      return protobuf.encodeResponse('ResultSetResponse', protoResultSet(answer));
    case 'fetch':
      return protobuf.encodeResponse('FetchResponse', { frame: protoFrame(answer.frame, answer.columns || []) });
    case 'createStatement':
      return protobuf.encodeResponse('CreateStatementResponse', { connectionId: answer.connectionId, statementId: answer.statementId });
    case 'databaseProperties':
      return protobuf.encodeResponse('DatabasePropertyResponse', {
        props: Object.entries(answer.map).map(([name, value]) => ({ key: { name }, value: typed(value) })),
      });
    case 'error':
      return protobuf.encodeResponse('ErrorResponse', {
        errorMessage: answer.errorMessage,
        exceptions: answer.exceptions,
        errorCode: answer.errorCode,
        sqlState: answer.sqlState,
      });
    default:
      return protobuf.encodeResponse(request.proto.replace('Request', 'Response').replace('DatabasePropertyResponse', 'DatabasePropertyResponse'), {});
  }
};

// A stand-in Avatica server. `answer(sql)` gives { columns, rows } for a
// result set, { updateCount } for a write, or { error }. Metadata requests
// answer from `meta`. Every request is kept in `log`.
const fakeServer = ({ answer = () => ({ updateCount: 0 }), meta = {}, status, raw, headers = {}, hold, gate } = {}) => {
  const log = [];
  const results = new Map();
  let nextStatement = 1;
  const resultSet = (connectionId, statementId, { columns, rows }, first) => ({
    response: 'resultSet',
    connectionId,
    statementId,
    ownStatement: true,
    signature: rowsetSignature(columns),
    firstFrame: { offset: 0, done: rows.length <= first, rows: rows.slice(0, first) },
    updateCount: -1,
  });
  const transport = (options, body, signal) => {
    const isProto = Buffer.isBuffer(body);
    const request = isProto ? readProtoRequest(body) : JSON.parse(body);
    log.push({ options, request });
    if (gate) {
      const gated = gate(options, request);
      if (gated) return Promise.resolve(gated);
    }
    if (status) return Promise.resolve({ status, headers, body: Buffer.from(raw || '') });
    if (raw !== undefined) return Promise.resolve({ status: 200, headers, body: Buffer.isBuffer(raw) ? raw : Buffer.from(raw) });
    const reply = (value, code = 200) =>
      Promise.resolve(
        isProto
          ? { status: code, headers: {}, body: protoAnswer(value, request) }
          : { status: code, headers: { 'content-type': 'application/json' }, body: Buffer.from(JSON.stringify(value)) },
      );
    switch (request.request) {
      case 'openConnection':
      case 'closeConnection':
      case 'closeStatement':
        return reply({ response: request.request });
      case 'connectionSync':
        return reply({ response: 'connectionSync', connProps: request.connProps });
      case 'createStatement':
        return reply({ response: 'createStatement', connectionId: request.connectionId, statementId: nextStatement++ });
      case 'databaseProperties':
        return reply({
          response: 'databaseProperties',
          map: { GET_DATABASE_PRODUCT_NAME: 'HSQL Database Engine', GET_DATABASE_PRODUCT_VERSION: '2.7.4', AVATICA_VERSION: '1.30.0' },
        });
      case 'prepareAndExecute': {
        const run = () => {
          const outcome = answer(request.sql);
          if (outcome.error) {
            return reply({ response: 'error', errorMessage: outcome.error, errorCode: -1, sqlState: '00000', exceptions: [] }, 500);
          }
          if (outcome.missingStatement) return reply({ response: 'executeResults', missingStatement: true, results: [] });
          if (outcome.columns) {
            results.set(`${request.connectionId}/${request.statementId}`, outcome);
            return reply({ response: 'executeResults', results: [resultSet(request.connectionId, request.statementId, outcome, request.maxRowsInFirstFrame)] });
          }
          return reply({
            response: 'executeResults',
            results: [{ response: 'resultSet', connectionId: request.connectionId, statementId: request.statementId, ownStatement: true, signature: null, firstFrame: null, updateCount: outcome.updateCount }],
          });
        };
        if (hold && hold(request.sql)) {
          // A query that runs until Stop drops the request.
          return new Promise((_resolve, reject) => {
            signal.addEventListener('abort', () => reject(Object.assign(new Error('Query cancelled'), { cancelled: true })), { once: true });
          });
        }
        return run();
      }
      case 'fetch': {
        const outcome = results.get(`${request.connectionId}/${request.statementId}`) || { rows: [], columns: [] };
        const size = request.frameMaxSize || request.fetchMaxRowCount;
        const slice = outcome.rows.slice(request.offset, request.offset + size);
        return reply({ response: 'fetch', columns: outcome.columns, frame: { offset: request.offset, done: request.offset + slice.length >= outcome.rows.length, rows: slice } });
      }
      case 'getSchemas':
      case 'getCatalogs':
      case 'getTables':
      case 'getColumns': {
        const set = meta[request.request] || { columns: [], rows: [] };
        return reply({ response: 'resultSet', connectionId: request.connectionId, statementId: 99, ownStatement: true, signature: rowsetSignature(set.columns), firstFrame: { offset: 0, done: true, rows: set.rows }, updateCount: -1 });
      }
      default:
        return reply({ response: 'error', errorMessage: `unknown request ${request.request}` }, 500);
    }
  };
  return { transport, log, requests: () => log.map((entry) => entry.request) };
};

const use = (server) => {
  setTransport(server.transport);
  return server;
};

test.afterEach(() => {
  setTransport(null);
  digestState.clear();
});

// ------------------------------------------------------------- the tests

test('activate registers the connection type and the schema list', () => {
  const registered = [];
  const channels = [];
  extension.activate({
    connections: { register: (item) => registered.push(item) },
    ipc: { handle: (channel) => channels.push(channel) },
    log: { info() {} },
  });
  assert.equal(registered.length, 1);
  assert.equal(registered[0].descriptor.type, 'avatica');
  assert.equal(registered[0].descriptor.capabilities.dbt, false);
  assert.deepEqual(registered[0].descriptor.sql.rules, { quote: 'double', folding: 'upper', limit: 'limit' });
  assert.ok(registered[0].integrations['rosetta.rosetta-cli']);
  assert.ok(!registered[0].integrations['rosetta.dbt']);
  assert.deepEqual(channels, ['avatica:list-schemas']);
  assert.equal(descriptor.displayName, 'Apache Calcite Avatica');
});

test('validate checks the host, the port, the serialization and the HTTP user', async () => {
  await assert.rejects(validate({}), /Host is required/);
  await assert.rejects(validate({ host: 'h', port: 'x' }), /Port must be a number/);
  await assert.rejects(validate({ host: 'h', port: 70000 }), /Port must be a number/);
  await assert.rejects(validate({ host: 'h', serialization: 'xml' }), /JSON or Protobuf/);
  await assert.rejects(validate({ host: 'h', authType: 'basic' }), /HTTP user is required/);
  await assert.rejects(validate({ host: 'h', authType: 'digest', httpUser: ' ' }), /HTTP user is required/);
  await validate({ host: 'h' });
  await validate({ host: 'h', port: '8765', serialization: 'protobuf', authType: 'digest', httpUser: 'u' });
});

test('the URL keeps the scheme, port and base path; the Rosetta CLI gets an Avatica remote driver URL', () => {
  assert.equal(urlOf({ host: 'avatica.local' }), 'http://avatica.local:8765/');
  assert.equal(urlOf({ host: 'http://avatica.local:1/x', port: 28765 }), 'http://avatica.local:28765/');
  assert.equal(urlOf({ host: 'h', ssl: true, basePath: '/druid/v2/sql/avatica/' }), 'https://h:8765/druid/v2/sql/avatica/');
  assert.equal(rosettaSupport.toJdbcUrl(conn), 'jdbc:avatica:remote:url=http://localhost:28765;serialization=JSON');
  assert.equal(
    rosettaSupport.toJdbcUrl({ host: 'h', ssl: true, basePath: 'avatica', serialization: 'protobuf', authType: 'digest', httpUser: 'u' }),
    'jdbc:avatica:remote:url=https://h:8765/avatica;serialization=PROTOBUF;authentication=DIGEST',
  );
});

test('requests are POSTs to the base path in the chosen serialization, with Basic sign-in and TLS settings only when chosen', () => {
  const plain = requestOptions(conn, '{}');
  assert.equal(plain.method, 'POST');
  assert.equal(plain.protocol, 'http:');
  assert.equal(plain.path, '/');
  assert.equal(plain.port, 28765);
  assert.match(plain.headers['Content-Type'], /^application\/json/);
  assert.equal(plain.headers['Content-Length'], 2);
  assert.equal(plain.headers.Authorization, undefined);
  assert.equal(plain.rejectUnauthorized, undefined);

  const binary = requestOptions(pbConn, Buffer.from([1, 2, 3]));
  assert.equal(binary.headers['Content-Type'], 'application/octet-stream');
  assert.equal(binary.headers['Content-Length'], 3);

  const signed = requestOptions({ ...conn, authType: 'basic', httpUser: ' studio ', httpPassword: 'pw' }, '{}');
  assert.equal(signed.headers.Authorization, `Basic ${Buffer.from('studio:pw').toString('base64')}`);
  // The database login never goes into the HTTP header.
  assert.ok(!Buffer.from(signed.headers.Authorization.slice(6), 'base64').toString().includes('TIGER'));

  const secure = requestOptions({ host: 'avatica.example.com', ssl: true, trustServerCertificate: true, basePath: 'avatica' }, '');
  assert.equal(secure.protocol, 'https:');
  assert.equal(secure.path, '/avatica/');
  assert.equal(secure.rejectUnauthorized, false);
  assert.equal(secure.servername, 'avatica.example.com');
  const byIp = requestOptions({ host: '10.0.0.5', ssl: true }, '');
  assert.equal(byIp.rejectUnauthorized, true);
  assert.equal(byIp.servername, undefined);
});

for (const [label, base] of [
  ['JSON', conn],
  ['Protobuf', pbConn],
]) {
  test(`${label}: Test Connection opens a connection with the database login and autoCommit, asks for databaseProperties and closes everything`, async () => {
    const server = use(fakeServer());
    assert.equal(await testConnection(base), true);
    const requests = server.requests();
    assert.deepEqual(requests.map((r) => r.request), ['openConnection', 'connectionSync', 'createStatement', 'databaseProperties', 'closeStatement', 'closeConnection']);
    assert.deepEqual({ ...requests[0].info }, { user: 'SCOTT', password: 'TIGER' });
    assert.equal(requests[1].connProps.autoCommit, true);
    if (label === 'Protobuf') assert.equal(requests[1].connProps.hasAutoCommit, true);
    assert.equal(new Set(requests.map((r) => r.connectionId)).size, 1);
    assert.equal(requests[4].statementId, 1);
  });

  test(`${label}: a query answers typed rows`, async () => {
    use(
      fakeServer({
        answer: () => ({
          columns: [
            col('ID', 'BIGINT', { id: -5, rep: 'PRIMITIVE_LONG' }),
            col('NAME', 'VARCHAR', { id: 12, rep: 'STRING' }),
            col('D', 'DATE', { id: 91, rep: 'PRIMITIVE_INT' }),
            col('T', 'TIME', { id: 92, rep: 'PRIMITIVE_INT' }),
            col('TS', 'TIMESTAMP', { id: 93, rep: 'PRIMITIVE_LONG' }),
            col('PRICE', 'DECIMAL', { id: 3, rep: 'NUMBER', scale: 2, precision: 10 }),
            col('OK', 'BOOLEAN', { id: 16, rep: 'PRIMITIVE_BOOLEAN' }),
            col('RAW', 'VARBINARY', { id: -3, rep: 'BYTE_STRING' }),
            col('TAGS', 'INTEGER ARRAY', { id: 2003, rep: 'ARRAY' }),
            col('F', 'DOUBLE', { id: 8, rep: 'PRIMITIVE_DOUBLE' }),
            col('N', 'INTEGER', { id: 4, rep: 'INTEGER' }),
          ],
          rows: [['9007199254740993', 'a', 20454, 37230000, 1767225600123, '12.5', true, 'AQL/', [1, 2], 1.5, null]],
        }),
      }),
    );
    const result = await query(base, 'SELECT * FROM T');
    assert.equal(result.success, true, result.error);
    assert.deepEqual(result.fields.map((f) => f.type), ['BIGINT', 'VARCHAR', 'DATE', 'TIME', 'TIMESTAMP', 'DECIMAL', 'BOOLEAN', 'VARBINARY', 'INTEGER ARRAY', 'DOUBLE', 'INTEGER']);
    assert.deepEqual(result.data[0], {
      ID: '9007199254740993',
      NAME: 'a',
      D: '2026-01-01',
      T: '10:20:30',
      TS: '2026-01-01 00:00:00.123',
      PRICE: '12.50',
      OK: true,
      RAW: '0x0102ff',
      TAGS: '[1,2]',
      F: 1.5,
      N: null,
    });
    assert.equal(result.rowCount, 1);
  });

  test(`${label}: rows come in frames: fetch asks from the next offset until the result is done`, async () => {
    const rows = Array.from({ length: 2500 }, (_, i) => [i]);
    const server = use(fakeServer({ answer: () => ({ columns: [col('N', 'INTEGER', { rep: 'INTEGER' })], rows }) }));
    const result = await query(base, 'SELECT N FROM T');
    assert.equal(result.rowCount, 2500);
    assert.equal(result.data[2499].N, 2499);
    const fetches = server.requests().filter((r) => r.request === 'fetch');
    assert.deepEqual(fetches.map((r) => r.offset), [1000, 2000]);
    assert.ok(fetches.every((r) => r.fetchMaxRowCount === 1000 && r.statementId === 1));
    // JSON servers refuse a frameMaxSize field; Protobuf carries both.
    assert.ok(fetches.every((r) => (label === 'JSON' ? !('frameMaxSize' in r) : r.frameMaxSize === 1000)));
  });

  test(`${label}: a SQL error shows the useful part of the message and the connection is still closed`, async () => {
    const server = use(
      fakeServer({
        answer: () => ({
          error:
            'RuntimeException: java.sql.SQLSyntaxErrorException: user lacks privilege or object not found: NOPE -> SQLSyntaxErrorException: user lacks privilege or object not found: NOPE -> HsqlException: user lacks privilege or object not found: NOPE',
        }),
      }),
    );
    const result = await query(base, 'SELECT * FROM NOPE');
    assert.deepEqual(result, { success: false, error: 'user lacks privilege or object not found: NOPE' });
    assert.deepEqual(server.requests().slice(-2).map((r) => r.request), ['closeStatement', 'closeConnection']);
  });

  test(`${label}: the Data tree comes from getTables and getColumns`, async () => {
    const server = use(fakeServer({ meta: metaFixture() }));
    const { tables } = await extractSchema({ ...base, schema: 'DEMO_1' });
    assert.deepEqual(tables.map((t) => `${t.schema}.${t.name}:${t.type}`), ['DEMO.CUSTOMER_TOTALS:VIEW', 'DEMO.CUSTOMERS:TABLE', 'DEMO.ORDERS:TABLE', 'druid.wiki:TABLE']);
    const getTables = server.requests().find((r) => r.request === 'getTables');
    // The schema is a pattern: _ is escaped.
    assert.equal(getTables.schemaPattern, 'DEMO\\_1');
    if (label === 'Protobuf') {
      assert.equal(getTables.hasSchemaPattern, true);
      assert.ok(!getTables.hasCatalog && !getTables.hasTableNamePattern && !getTables.hasTypeList);
    }
  });
}

test('numbers past what JavaScript holds exactly come through as text', () => {
  const parsed = parseJson('{"a":9007199254740993,"b":12,"c":-1.50,"d":12345678901234567.25,"e":"9007199254740993","f":[1e3]}');
  assert.equal(parsed.a, '9007199254740993');
  assert.equal(parsed.b, 12);
  assert.equal(parsed.c, -1.5);
  assert.equal(parsed.d, '12345678901234567.25');
  assert.equal(parsed.e, '9007199254740993');
  assert.equal(parsed.f[0], 1000);
  assert.equal(toCell('12345678901234567.25', col('X', 'DECIMAL', { scale: 4 })), '12345678901234567.2500');
  assert.equal(toCell(1e21, col('X', 'DECIMAL')), '1000000000000000000000');
  assert.equal(toCell({ a: 1 }, col('X', 'JSON')), '{"a":1}');
});

test('cells are typed by the java.sql.Types id, the representation or the type name', () => {
  // A Protobuf id of BIGINT (-5) arrives unsigned and is still not a date.
  assert.equal(toCell(5, { type: { id: 4294967291, name: 'BIGINT', rep: 'PRIMITIVE_LONG' } }), 5);
  assert.equal(toCell(1, { type: { id: 0, name: 'X', rep: 'JAVA_SQL_DATE' } }), '1970-01-02');
  assert.equal(toCell(1500, { type: { id: 0, name: 'TIME(3)', rep: 'OBJECT' } }), '00:00:01.500');
  assert.equal(toCell(0, { type: { id: 2014, name: 'TIMESTAMP WITH TIME ZONE', rep: 'OBJECT' } }), '1970-01-01 00:00:00');
  assert.equal(toCell('2026-01-02', { type: { id: 91, name: 'DATE', rep: 'STRING' } }), '2026-01-02');
  assert.equal(toCell('AQI=', { type: { id: 0, name: 'BYTEA', rep: 'OBJECT' } }), '0x0102');
  assert.equal(toCell('7', { type: { id: 2, name: 'NUMERIC', rep: 'NUMBER' }, scale: 1 }), '7.0');
});

test(`a result stops at ${MAX_ROWS} rows`, async () => {
  const rows = Array.from({ length: MAX_ROWS + 500 }, (_, i) => [i]);
  const server = use(fakeServer({ answer: () => ({ columns: [col('N', 'INTEGER')], rows }) }));
  const result = await query(conn, 'SELECT N FROM BIG');
  assert.equal(result.rowCount, MAX_ROWS);
  assert.equal(server.requests().filter((r) => r.request === 'fetch').length, MAX_ROWS / 1000 - 1);
});

test('a notebook cell is unwrapped: the cell runs as written and is cut to the cap', async () => {
  const rows = Array.from({ length: 50 }, (_, i) => [i]);
  const server = use(fakeServer({ answer: () => ({ columns: [col('N', 'INTEGER')], rows }) }));
  const result = await query(conn, 'SELECT * FROM (\nSELECT N FROM T ORDER BY N DESC;\n) AS rs_result LIMIT 10');
  assert.equal(result.rowCount, 10);
  const run = server.requests().find((r) => r.request === 'prepareAndExecute');
  assert.equal(run.sql, 'SELECT N FROM T ORDER BY N DESC');
  assert.equal(run.maxRowsInFirstFrame, 10);
  assert.deepEqual(studioPaging('SELECT 1'), { sql: 'SELECT 1', cap: null });
});

test('a write shows how many rows it changed; DDL shows 0', async () => {
  use(fakeServer({ answer: (sql) => ({ updateCount: /^INSERT/.test(sql) ? 3 : 0 }) }));
  assert.deepEqual(await query(conn, "INSERT INTO T VALUES (1, 'a')"), { success: true, data: [{ UPDATED: 3 }], fields: [{ name: 'UPDATED', type: 'BIGINT' }], rowCount: 1 });
  use(fakeServer({ answer: () => ({ updateCount: 0 }) }));
  assert.deepEqual((await query(pbConn, 'CREATE TABLE T (A INT)')).data, [{ UPDATED: 0 }]);
});

test('several statements run in turn on one connection, and the grid shows the last', async () => {
  const server = use(
    fakeServer({ answer: (sql) => (/^SELECT/.test(sql) ? { columns: [col('C', 'BIGINT')], rows: [[2]] } : { updateCount: 1 }) }),
  );
  const result = await query(conn, "INSERT INTO T VALUES (1); INSERT INTO T VALUES (2);\nSELECT COUNT(*) AS C FROM T; -- done");
  assert.deepEqual(result.data, [{ C: 2 }]);
  const runs = server.requests().filter((r) => r.request === 'prepareAndExecute');
  assert.deepEqual(runs.map((r) => r.sql), ['INSERT INTO T VALUES (1)', 'INSERT INTO T VALUES (2)', 'SELECT COUNT(*) AS C FROM T']);
  assert.equal(server.requests().filter((r) => r.request === 'openConnection').length, 1);
  assert.deepEqual(await query(conn, '  -- nothing\n'), { success: true, data: [], fields: [], rowCount: 0 });
});

test('splitStatements keeps strings, quoted names and comments whole', () => {
  assert.deepEqual(splitStatements("SELECT ';' FROM \"A;B\"; /* x; y */ SELECT 'it''s'"), ["SELECT ';' FROM \"A;B\"", "/* x; y */ SELECT 'it''s'"]);
  assert.deepEqual(splitStatements('SELECT `a;b` FROM t'), ['SELECT `a;b` FROM t']);
  assert.deepEqual(splitStatements('SELECT 1 -- a; b\n;'), ['SELECT 1 -- a; b']);
  assert.deepEqual(splitStatements(';;'), []);
});

test('cleanError drops Java class names and Avatica prefixes, and keeps a Phoenix code', () => {
  assert.equal(cleanError('RuntimeException: java.sql.SQLSyntaxErrorException: unexpected token: SELEC -> SQLSyntaxErrorException: unexpected token: SELEC'), 'unexpected token: SELEC');
  assert.equal(cleanError('Error -1 (00000) : Error while executing SQL "SELECT x": From line 1, column 8 to line 1, column 8: Column \'X\' not found in any table'), "From line 1, column 8 to line 1, column 8: Column 'X' not found in any table");
  assert.equal(cleanError('RuntimeException: org.apache.phoenix.exception.PhoenixParserException: ERROR 601 (42P00): Syntax error. -> x'), 'Syntax error. (ERROR 601)');
  assert.equal(cleanError('java.lang.RuntimeException: java.io.IOException: disk full'), 'disk full');
  assert.equal(cleanError('RuntimeException: (null exception message) -> SQLException: no table'), 'no table');
});

test('a wrong database login reads as the database says it', async () => {
  use(
    fakeServer({
      gate: (_options, request) =>
        request.request === 'openConnection'
          ? {
              status: 500,
              headers: {},
              body: Buffer.from(
                JSON.stringify({
                  response: 'error',
                  errorMessage: 'RuntimeException: java.sql.SQLInvalidAuthorizationSpecException: invalid authorization specification: SCOTT -> HsqlException: x',
                  exceptions: [],
                }),
              ),
            }
          : null,
    }),
  );
  await assert.rejects(testConnection(conn), /^Error: invalid authorization specification: SCOTT$/);
});

test('HTTP 401: a missing sign-in names the scheme the server asks for; a wrong one says so', async () => {
  use(fakeServer({ status: 401, headers: { 'www-authenticate': 'Basic realm="Avatica"' } }));
  await assert.rejects(testConnection(conn), /asks for an HTTP sign-in: choose "HTTP Basic" under "HTTP sign-in"/);
  await assert.rejects(testConnection({ ...conn, authType: 'basic', httpUser: 'u', httpPassword: 'x' }), /The sign-in was not accepted \(check the HTTP user and password\)/);
  use(fakeServer({ status: 401, headers: { 'www-authenticate': 'Digest realm="Avatica", nonce="n1", qop="auth"' } }));
  await assert.rejects(testConnection({ ...conn, authType: 'basic', httpUser: 'u' }), /asks for HTTP Digest, not HTTP Basic/);
  use(fakeServer({ status: 403 }));
  assert.deepEqual(await query(conn, 'SELECT 1'), { success: false, error: 'The Avatica server refused the request (HTTP 403 Forbidden)' });
});

test('HTTP Digest answers the challenge, then signs each request with the next nonce count', async () => {
  const password = 'studiopass';
  const seen = [];
  const md5 = (text) => crypto.createHash('md5').update(text).digest('hex');
  const server = use(
    fakeServer({
      gate: (options) => {
        const header = options.headers.Authorization;
        seen.push(header);
        const challenge = { status: 401, headers: { 'www-authenticate': 'Digest realm="Avatica", domain="/", nonce="abc", algorithm=MD5, qop="auth", stale=false' }, body: Buffer.alloc(0) };
        if (!header) return challenge;
        const p = parseChallenge(header, 'Digest');
        const ha1 = md5(`${p.username}:${p.realm}:${password}`);
        const ha2 = md5(`POST:${p.uri}`);
        const expected = md5(`${ha1}:${p.nonce}:${p.nc}:${p.cnonce}:${p.qop}:${ha2}`);
        return p.response === expected && p.uri === options.path ? null : challenge;
      },
    }),
  );
  assert.equal(await testConnection({ ...pbConn, authType: 'digest', httpUser: 'studio', httpPassword: password, basePath: 'av' }), true);
  // One 401 for the first request only; the nonce count goes up.
  assert.equal(seen.filter((h) => !h).length, 1);
  const counts = seen.filter(Boolean).map((h) => parseChallenge(h, 'Digest').nc);
  assert.deepEqual(counts.slice(0, 3), ['00000001', '00000002', '00000003']);
  assert.equal(server.requests().filter((r) => r.request === 'openConnection').length, 2);
  // A wrong password gets one retry with the new challenge, then an error.
  digestState.clear();
  await assert.rejects(testConnection({ ...pbConn, authType: 'digest', httpUser: 'studio', httpPassword: 'bad' }), /The sign-in was not accepted/);
});

test('a server in the other serialization, and a server that is not Avatica, get clear errors', async () => {
  use(fakeServer({ status: 500, raw: protobuf.encodeResponse('ErrorResponse', { errorMessage: 'Unexpected character' }) }));
  await assert.rejects(testConnection(conn), /speaks Protobuf: choose "Protobuf" under Serialization/);
  use(fakeServer({ status: 500, raw: '{"response":"error","errorMessage":"JsonParseException: Unexpected character"}' }));
  await assert.rejects(testConnection(pbConn), /speaks JSON: choose "JSON" under Serialization/);
  use(fakeServer({ status: 404, raw: '<html><body><h1>Not Found</h1></body></html>' }));
  await assert.rejects(testConnection(conn), /did not answer as an Avatica server \(HTTP 404: Not Found\)$/);
  use(fakeServer({ status: 500, raw: 'oops' }));
  await assert.rejects(testConnection(pbConn), /HTTP 500: oops\)\. If this is an Avatica server, it may speak JSON/);
});

test('network errors read as something to check', () => {
  assert.match(messageOf({ code: 'ECONNREFUSED', address: '127.0.0.1', port: 8765 }), /Nothing answers at 127\.0\.0\.1:8765\. Is the Avatica server running/);
  assert.equal(messageOf({ code: 'ENOTFOUND', hostname: 'nope' }), 'The host nope was not found');
  assert.match(messageOf({ code: 'ETIMEDOUT', address: 'h', port: 1 }), /within 30 seconds/);
  assert.match(messageOf({ message: 'write EPROTO ... wrong version number' }), /does not answer HTTPS on this port/);
  assert.match(messageOf({ code: 'ECONNRESET', message: 'socket hang up' }), /socket hang up\. Is "Use HTTPS" set/);
  assert.match(messageOf({ message: 'self-signed certificate' }), /tick "Trust the server certificate"/);
  assert.match(messageOf({ message: 'x', raw: 'org.apache.calcite.avatica.NoSuchConnectionException' }), /lost the connection/);
  assert.equal(messageOf(null), 'Unknown error');
});

test('Test Connection reports a closed port in words', async () => {
  await assert.rejects(testConnection({ host: '127.0.0.1', port: 1 }), /Nothing answers at 127\.0\.0\.1:1/);
});

test('a lost statement asks to run the query again', async () => {
  use(fakeServer({ answer: () => ({ missingStatement: true }) }));
  assert.deepEqual(await query(conn, 'SELECT 1'), { success: false, error: 'The Avatica server lost the statement (it may have restarted). Run the query again.' });
});

test('Stop drops the running request at once, then closes the statement and the connection', async () => {
  const server = use(fakeServer({ hold: (sql) => /SLOW/.test(sql) }));
  let cancel = null;
  const running = query(pbConn, 'SELECT * FROM SLOW', { onCancelable: (fn) => { cancel = fn; } });
  while (!server.requests().some((r) => r.request === 'prepareAndExecute')) await new Promise((r) => setImmediate(r));
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  while (!server.requests().some((r) => r.request === 'closeConnection')) await new Promise((r) => setImmediate(r));
  const after = server.requests().map((r) => r.request);
  assert.deepEqual(after.slice(after.indexOf('prepareAndExecute') + 1), ['closeStatement', 'closeConnection']);
  assert.equal(server.requests().find((r) => r.request === 'closeStatement').statementId, 1);
});

test('Stop does not wait for a server that closes the statement only when the query ends', async () => {
  let release = null;
  const server = use(
    fakeServer({
      hold: (sql) => /SLOW/.test(sql),
      gate: (_options, request) => (request.request === 'closeStatement' ? new Promise((resolve) => { release = resolve; }) : null),
    }),
  );
  let cancel = null;
  const running = query(conn, 'SELECT * FROM SLOW', { onCancelable: (fn) => { cancel = fn; } });
  while (!server.requests().some((r) => r.request === 'prepareAndExecute')) await new Promise((r) => setImmediate(r));
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  assert.ok(release, 'closeStatement was sent');
  release({ status: 200, headers: {}, body: Buffer.from('{"response":"closeStatement"}') });
});

test('Stop before the connection is made answers Query cancelled and runs nothing', async () => {
  const server = use(fakeServer({ answer: () => ({ columns: [col('N', 'INTEGER')], rows: [[1]] }) }));
  let cancel = null;
  const running = query(conn, 'SELECT 1', { onCancelable: (fn) => { cancel = fn; } });
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  assert.ok(!server.requests().some((r) => r.request === 'prepareAndExecute'));
});

// getSchemas, getTables and getColumns as HSQLDB and Apache Druid answer
// them.
function metaFixture() {
  return {
    getSchemas: {
      columns: [col('TABLE_SCHEM', 'VARCHAR'), col('TABLE_CATALOG', 'VARCHAR'), col('IS_DEFAULT', 'BOOLEAN')],
      rows: [
        ['DEMO', 'PUBLIC', false],
        ['INFORMATION_SCHEMA', 'PUBLIC', false],
        ['SCOTT', 'PUBLIC', true],
        ['SYSTEM_LOBS', 'PUBLIC', false],
      ],
    },
    getCatalogs: { columns: [col('TABLE_CAT', 'VARCHAR')], rows: [['druid']] },
    getTables: {
      columns: [col('TABLE_CAT', 'VARCHAR'), col('TABLE_SCHEM', 'VARCHAR'), col('TABLE_NAME', 'VARCHAR'), col('TABLE_TYPE', 'VARCHAR')],
      rows: [
        ['PUBLIC', 'INFORMATION_SCHEMA', 'COLUMNS', 'SYSTEM TABLE'],
        ['PUBLIC', 'DEMO', 'CUSTOMERS', 'TABLE'],
        ['PUBLIC', 'DEMO', 'ORDERS', 'TABLE'],
        ['PUBLIC', 'DEMO', 'CUSTOMER_TOTALS', 'VIEW'],
        ['PUBLIC', 'DEMO', 'SEQ', 'SEQUENCE'],
        ['druid', null, 'wiki', 'TABLE'],
        ['druid', 'sys', 'segments', 'SYSTEM_TABLE'],
      ],
    },
    getColumns: {
      columns: ['TABLE_CAT', 'TABLE_SCHEM', 'TABLE_NAME', 'COLUMN_NAME', 'TYPE_NAME', 'COLUMN_SIZE', 'DECIMAL_DIGITS', 'NULLABLE', 'ORDINAL_POSITION', 'IS_AUTOINCREMENT'].map((n) => col(n, 'VARCHAR')),
      rows: [
        ['PUBLIC', 'DEMO', 'ORDERS', 'AMOUNT', 'DECIMAL', 10, 2, 1, 3, 'NO'],
        ['PUBLIC', 'DEMO', 'ORDERS', 'ORDER_ID', 'BIGINT', 64, 0, 0, 1, 'YES'],
        ['PUBLIC', 'DEMO', 'ORDERS', 'CUSTOMER_ID', 'INTEGER', 32, 0, 0, 2, 'NO'],
        ['PUBLIC', 'DEMO', 'CUSTOMERS', 'NAME', 'VARCHAR', 40, null, 0, 1, 'NO'],
        ['druid', null, 'wiki', '__time', 'TIMESTAMP', null, null, 0, 1, 'NO'],
        ['PUBLIC', 'INFORMATION_SCHEMA', 'COLUMNS', 'TABLE_NAME', 'VARCHAR', 128, null, 1, 1, 'NO'],
      ],
    },
  };
}

test('the Data tree: columns in order with sizes, schema-less tables under their catalog, system tables left out', async () => {
  use(fakeServer({ meta: metaFixture() }));
  const { tables } = await extractSchema(conn);
  const orders = tables.find((t) => t.name === 'ORDERS');
  assert.deepEqual(orders.columns.map((c) => c.name), ['ORDER_ID', 'CUSTOMER_ID', 'AMOUNT']);
  assert.equal(orders.columns[0].autoincrement, true);
  assert.equal(orders.columns[0].nullable, false);
  assert.equal(orders.columns[0].primaryKey, false);
  assert.equal(orders.columns[2].precision, 10);
  assert.equal(orders.columns[2].scale, 2);
  assert.equal(orders.columns[2].nullable, true);
  const wiki = tables.find((t) => t.name === 'wiki');
  assert.equal(wiki.schema, 'druid');
  assert.deepEqual(wiki.columns.map((c) => c.name), ['__time']);
  assert.ok(!tables.some((t) => t.name === 'SEQ' || t.name === 'segments' || t.schema === 'INFORMATION_SCHEMA'));
});

test('with "Show the system schemas" system tables and schemas are listed too', async () => {
  use(fakeServer({ meta: metaFixture() }));
  const { tables } = await extractSchema({ ...conn, showSystemSchemas: true });
  const columns = tables.find((t) => t.schema === 'INFORMATION_SCHEMA');
  assert.equal(columns.name, 'COLUMNS');
  assert.equal(columns.type, 'TABLE');
  assert.equal(columns.columns[0].name, 'TABLE_NAME');
  assert.ok(tables.some((t) => t.schema === 'sys' && t.name === 'segments'));
});

test('a Phoenix server marks primary-key columns from KEY_SEQ', async () => {
  const meta = metaFixture();
  meta.getColumns = {
    columns: ['TABLE_SCHEM', 'TABLE_NAME', 'COLUMN_NAME', 'TYPE_NAME', 'NULLABLE', 'ORDINAL_POSITION', 'KEY_SEQ'].map((n) => col(n, 'VARCHAR')),
    rows: [['DEMO', 'ORDERS', 'ORDER_ID', 'BIGINT', 0, 1, 1]],
  };
  use(fakeServer({ meta }));
  const { tables } = await extractSchema(conn);
  const id = tables.find((t) => t.name === 'ORDERS').columns[0];
  assert.equal(id.primaryKey, true);
  assert.equal(id.primaryKeySequenceId, 1);
});

test('the schema list comes from getSchemas without the system ones, with the database and its version', async () => {
  use(fakeServer({ meta: metaFixture() }));
  assert.deepEqual(await listSchemas(conn), { schemas: ['DEMO', 'SCOTT'], version: 'HSQL Database Engine 2.7.4 (Avatica 1.30.0)' });
  assert.deepEqual((await listSchemas({ ...pbConn, showSystemSchemas: true })).schemas, ['DEMO', 'INFORMATION_SCHEMA', 'SCOTT', 'SYSTEM_LOBS']);
  let handler = null;
  extension.activate({
    connections: { register() {} },
    ipc: { handle: (_channel, fn) => { handler = fn; } },
    log: { info() {} },
  });
  assert.deepEqual(await handler(null, conn), { ok: true, items: ['DEMO', 'SCOTT'], version: 'HSQL Database Engine 2.7.4 (Avatica 1.30.0)' });
  assert.deepEqual(await handler(null, {}), { ok: false, error: 'Host is required' });
});

test('a server without schemas lists its catalogs', async () => {
  const meta = metaFixture();
  meta.getSchemas = { columns: [col('TABLE_SCHEM', 'VARCHAR')], rows: [] };
  use(fakeServer({ meta }));
  assert.deepEqual((await listSchemas(conn)).schemas, ['druid']);
});

test('toTable names empty and repeated columns', () => {
  const table = toTable(rowsetSignature([col('A', 'INTEGER'), col('A', 'INTEGER'), { type: { name: 'INTEGER' } }]), [[1, 2, 3]]);
  assert.deepEqual(table.fields.map((f) => f.name), ['A', 'A_2', 'COLUMN_3']);
  assert.deepEqual(table.data, [{ A: 1, A_2: 2, COLUMN_3: 3 }]);
});

test('sameTarget, nameHint and agentHint', () => {
  assert.equal(sameTarget({ host: 'H', port: 8765 }, { host: 'h' }), true);
  assert.equal(sameTarget({ host: 'h' }, { host: 'h', ssl: true }), false);
  assert.equal(sameTarget({ host: 'h' }, { host: 'h', basePath: 'av' }), false);
  assert.equal(sameTarget({ host: 'h', username: 'a' }, { host: 'h', username: 'b' }), false);
  assert.equal(nameHint({ host: 'avatica.prod.example.com' }), 'avatica');
  assert.match(agentHint(), /Avatica server/);
  assert.match(agentHint(), /dialect of that database/);
});
