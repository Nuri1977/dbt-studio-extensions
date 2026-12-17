// The main half against a stand-in Phoenix Query Server: a transport that
// answers Avatica JSON requests the way PQS does.
const test = require('node:test');
const assert = require('node:assert/strict');

const extension = require('../main.js');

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
  toCell,
  toTable,
  splitStatements,
  studioPaging,
  requestOptions,
  urlOf,
  MAX_ROWS,
  setTransport,
} = extension.internals;

const conn = { type: 'phoenix', name: 'local', host: 'localhost', port: 28765 };

// A column of an Avatica signature.
const col = (name, type, extra = {}) => ({
  columnName: name,
  label: name,
  type: { name: type, id: 0, rep: extra.rep || 'OBJECT' },
  scale: extra.scale || 0,
  precision: extra.precision || 0,
});

const rowsetSignature = (columns) => ({ columns, sql: null, parameters: [], cursorFactory: { style: 'LIST' } });

// A stand-in PQS. `answer(sql)` gives { columns, rows } for a result set,
// { updateCount } for a write, or { error }. Metadata requests answer from
// `meta`. Every request is kept in `log`.
const fakeServer = ({ answer = () => ({ updateCount: 0 }), meta = {}, status, raw, hold } = {}) => {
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
    const request = JSON.parse(body);
    log.push({ options, request });
    if (status) return Promise.resolve({ status, headers: {}, body: raw || '' });
    if (raw !== undefined) return Promise.resolve({ status: 200, headers: {}, body: raw });
    const json = (value) => Promise.resolve({ status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) });
    switch (request.request) {
      case 'openConnection':
      case 'closeConnection':
      case 'closeStatement':
        return json({ response: request.request });
      case 'connectionSync':
        return json({ response: 'connectionSync', connProps: request.connProps });
      case 'createStatement':
        return json({ response: 'createStatement', connectionId: request.connectionId, statementId: nextStatement++ });
      case 'databaseProperties':
        return json({ response: 'databaseProperties', map: { GET_DATABASE_PRODUCT_NAME: 'Phoenix', GET_DATABASE_PRODUCT_VERSION: '5.2', AVATICA_VERSION: '1.18.0' } });
      case 'prepareAndExecute': {
        const run = () => {
          const outcome = answer(request.sql);
          if (outcome.error) {
            return json({ response: 'error', errorMessage: outcome.error, errorCode: 1012, sqlState: '42M03', exceptions: [] });
          }
          if (outcome.missingStatement) return json({ response: 'executeResults', missingStatement: true, results: [] });
          if (outcome.columns) {
            results.set(`${request.connectionId}/${request.statementId}`, outcome.rows);
            return json({ response: 'executeResults', results: [resultSet(request.connectionId, request.statementId, outcome, request.maxRowsInFirstFrame)] });
          }
          return json({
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
        const rows = results.get(`${request.connectionId}/${request.statementId}`) || [];
        const slice = rows.slice(request.offset, request.offset + request.fetchMaxRowCount);
        return json({ response: 'fetch', frame: { offset: request.offset, done: request.offset + slice.length >= rows.length, rows: slice } });
      }
      case 'getTables':
      case 'getColumns': {
        const set = meta[request.request] || { columns: [], rows: [] };
        return json({ response: 'resultSet', connectionId: request.connectionId, statementId: 99, ownStatement: true, signature: rowsetSignature(set.columns), firstFrame: { offset: 0, done: true, rows: set.rows }, updateCount: -1 });
      }
      default:
        return json({ response: 'error', errorMessage: `unknown request ${request.request}` });
    }
  };
  return { transport, log, requests: () => log.map((entry) => entry.request) };
};

const use = (server) => {
  setTransport(server.transport);
  return server;
};

test.afterEach(() => setTransport(null));

test('activate registers the connection type and the schema list', () => {
  const registered = [];
  const channels = [];
  extension.activate({
    connections: { register: (item) => registered.push(item) },
    ipc: { handle: (channel) => channels.push(channel) },
    log: { info() {} },
  });
  assert.equal(registered.length, 1);
  assert.equal(registered[0].descriptor.type, 'phoenix');
  assert.equal(registered[0].descriptor.capabilities.dbt, false);
  assert.deepEqual(registered[0].descriptor.sql.rules, { quote: 'double', folding: 'upper', limit: 'limit' });
  assert.ok(registered[0].integrations['rosetta.rosetta-cli']);
  assert.ok(!registered[0].integrations['rosetta.dbt']);
  assert.deepEqual(channels, ['phoenix:list-schemas']);
  assert.equal(descriptor.displayName, 'Apache Phoenix');
});

test('validate checks the host, the port and the user', async () => {
  await assert.rejects(validate({}), /Host is required/);
  await assert.rejects(validate({ host: 'h', port: 'x' }), /Port must be a number/);
  await assert.rejects(validate({ host: 'h', port: 70000 }), /Port must be a number/);
  await assert.rejects(validate({ host: 'h', authType: 'basic' }), /User is required/);
  await validate({ host: 'h' });
  await validate({ host: 'h', port: '8765', authType: 'basic', username: 'u' });
});

test('the URL keeps the scheme, port and base path; the Rosetta CLI gets a thin driver URL', () => {
  assert.equal(urlOf({ host: 'pqs.local' }), 'http://pqs.local:8765/');
  assert.equal(urlOf({ host: 'http://pqs.local:1/x', port: 28765 }), 'http://pqs.local:28765/');
  assert.equal(urlOf({ host: 'h', ssl: true, basePath: '/phoenix/' }), 'https://h:8765/phoenix/');
  assert.equal(rosettaSupport.toJdbcUrl(conn), 'jdbc:phoenix:thin:url=http://localhost:28765;serialization=JSON');
  assert.equal(rosettaSupport.toJdbcUrl({ host: 'h', ssl: true, basePath: 'pqs' }), 'jdbc:phoenix:thin:url=https://h:8765/pqs;serialization=JSON');
});

test('requests are JSON POSTs to the base path, with Basic sign-in and TLS settings only when chosen', () => {
  const plain = requestOptions(conn, '{}');
  assert.equal(plain.method, 'POST');
  assert.equal(plain.protocol, 'http:');
  assert.equal(plain.path, '/');
  assert.equal(plain.port, 28765);
  assert.match(plain.headers['Content-Type'], /^application\/json/);
  assert.equal(plain.headers['Content-Length'], 2);
  assert.equal(plain.headers.Authorization, undefined);
  assert.equal(plain.rejectUnauthorized, undefined);

  const signed = requestOptions({ ...conn, authType: 'basic', username: ' analyst ', password: 'pw' }, '{}');
  assert.equal(signed.headers.Authorization, `Basic ${Buffer.from('analyst:pw').toString('base64')}`);

  const secure = requestOptions({ host: 'pqs.example.com', ssl: true, trustServerCertificate: true, basePath: 'pqs' }, '');
  assert.equal(secure.protocol, 'https:');
  assert.equal(secure.path, '/pqs/');
  assert.equal(secure.rejectUnauthorized, false);
  assert.equal(secure.servername, 'pqs.example.com');
  const byIp = requestOptions({ host: '10.0.0.5', ssl: true }, '');
  assert.equal(byIp.rejectUnauthorized, true);
  assert.equal(byIp.servername, undefined);
});

test('Test Connection opens a connection with autoCommit, runs SELECT 1 and closes everything', async () => {
  const server = use(fakeServer({ answer: () => ({ columns: [col('1', 'INTEGER')], rows: [[1]] }) }));
  assert.equal(await testConnection(conn), true);
  const requests = server.requests();
  assert.deepEqual(requests.map((r) => r.request), ['openConnection', 'connectionSync', 'createStatement', 'prepareAndExecute', 'closeStatement', 'closeConnection']);
  assert.deepEqual(requests[0].info, {});
  assert.equal(requests[1].connProps.autoCommit, true);
  assert.equal(requests[3].sql, 'SELECT 1 FROM SYSTEM.CATALOG LIMIT 1');
  assert.equal(requests[3].statementId, 1);
  assert.ok(requests[3].maxRowsInFirstFrame > 0);
  assert.equal(new Set(requests.map((r) => r.connectionId)).size, 1);
});

test('with a user and password, they go in the Avatica connection info too', async () => {
  const server = use(fakeServer({ answer: () => ({ columns: [col('1', 'INTEGER')], rows: [[1]] }) }));
  await testConnection({ ...conn, authType: 'basic', username: 'analyst', password: 'pw' });
  assert.deepEqual(server.requests()[0].info, { user: 'analyst', password: 'pw' });
});

test('a query answers typed rows for the Phoenix types', async () => {
  use(
    fakeServer({
      answer: () => ({
        columns: [
          col('ID', 'BIGINT'),
          col('NAME', 'VARCHAR'),
          col('D', 'DATE'),
          col('T', 'TIME'),
          col('TS', 'TIMESTAMP'),
          col('PRICE', 'DECIMAL', { scale: 2, precision: 10 }),
          col('OK', 'BOOLEAN'),
          col('RAW', 'VARBINARY', { rep: 'BYTE_STRING' }),
          col('TAGS', 'VARCHAR ARRAY'),
          col('U', 'UNSIGNED_DATE'),
          col('N', 'INTEGER'),
        ],
        rows: [[1, 'a', 20454, 37230000, 1767225600123, 12.5, true, 'AQL/', ['x', 'y'], 0, null]],
      }),
    }),
  );
  const result = await query(conn, 'SELECT * FROM T');
  assert.equal(result.success, true);
  assert.deepEqual(result.fields.map((f) => f.type), ['BIGINT', 'VARCHAR', 'DATE', 'TIME', 'TIMESTAMP', 'DECIMAL', 'BOOLEAN', 'VARBINARY', 'VARCHAR ARRAY', 'UNSIGNED_DATE', 'INTEGER']);
  assert.deepEqual(result.data[0], {
    ID: 1,
    NAME: 'a',
    D: '2026-01-01',
    T: '10:20:30',
    TS: '2026-01-01 00:00:00.123',
    PRICE: '12.50',
    OK: true,
    RAW: '0x0102ff',
    TAGS: '["x","y"]',
    U: '1970-01-01',
    N: null,
  });
  assert.equal(result.rowCount, 1);
});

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

test('rows come in frames: fetch asks from the next offset until the result is done', async () => {
  const rows = Array.from({ length: 2500 }, (_, i) => [i]);
  const server = use(fakeServer({ answer: () => ({ columns: [col('N', 'INTEGER')], rows }) }));
  const result = await query(conn, 'SELECT N FROM T');
  assert.equal(result.rowCount, 2500);
  assert.equal(result.data[2499].N, 2499);
  const fetches = server.requests().filter((r) => r.request === 'fetch');
  assert.deepEqual(fetches.map((r) => r.offset), [1000, 2000]);
  assert.ok(fetches.every((r) => r.fetchMaxRowCount === 1000 && r.statementId === 1));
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

test('an UPSERT shows how many rows it wrote', async () => {
  use(fakeServer({ answer: () => ({ updateCount: 3 }) }));
  const result = await query(conn, "UPSERT INTO T VALUES (1, 'a')");
  assert.deepEqual(result, { success: true, data: [{ UPDATED: 3 }], fields: [{ name: 'UPDATED', type: 'BIGINT' }], rowCount: 1 });
});

test('several statements run in turn on one connection, and the grid shows the last', async () => {
  const server = use(
    fakeServer({ answer: (sql) => (/^SELECT/.test(sql) ? { columns: [col('C', 'BIGINT')], rows: [[2]] } : { updateCount: 1 }) }),
  );
  const result = await query(conn, "UPSERT INTO T VALUES (1); UPSERT INTO T VALUES (2);\nSELECT COUNT(*) AS C FROM T; -- done");
  assert.deepEqual(result.data, [{ C: 2 }]);
  const runs = server.requests().filter((r) => r.request === 'prepareAndExecute');
  assert.deepEqual(runs.map((r) => r.sql), ['UPSERT INTO T VALUES (1)', 'UPSERT INTO T VALUES (2)', 'SELECT COUNT(*) AS C FROM T']);
  assert.equal(server.requests().filter((r) => r.request === 'openConnection').length, 1);
  assert.deepEqual(await query(conn, '  -- nothing\n'), { success: true, data: [], fields: [], rowCount: 0 });
});

test('splitStatements keeps strings, quoted names and comments whole', () => {
  assert.deepEqual(splitStatements("SELECT ';' FROM \"A;B\"; /* x; y */ SELECT 'it''s'"), ["SELECT ';' FROM \"A;B\"", "/* x; y */ SELECT 'it''s'"]);
  assert.deepEqual(splitStatements('SELECT 1 -- a; b\n;'), ['SELECT 1 -- a; b']);
  assert.deepEqual(splitStatements(';;'), []);
});

test('a SQL error shows the useful part of the message and the connection is still closed', async () => {
  const server = use(
    fakeServer({
      answer: () => ({
        error:
          'RuntimeException: org.apache.phoenix.schema.TableNotFoundException: ERROR 1012 (42M03): Table undefined. tableName=NOPE -> TableNotFoundException: ERROR 1012 (42M03): Table undefined. tableName=NOPE',
      }),
    }),
  );
  const result = await query(conn, 'SELECT * FROM NOPE');
  assert.deepEqual(result, { success: false, error: 'Table undefined. tableName=NOPE (ERROR 1012)' });
  assert.deepEqual(server.requests().slice(-2).map((r) => r.request), ['closeStatement', 'closeConnection']);
});

test('cleanError keeps the Phoenix error and drops Java class names', () => {
  assert.equal(cleanError('RuntimeException: org.apache.phoenix.exception.PhoenixParserException: ERROR 601 (42P00): Syntax error. Encountered "FORM" at line 1, column 10. -> x'), 'Syntax error. Encountered "FORM" at line 1, column 10. (ERROR 601)');
  assert.equal(cleanError('java.lang.RuntimeException: java.io.IOException: disk full'), 'disk full');
  assert.equal(cleanError('RuntimeException: (null exception message) -> SQLException: no table'), 'no table');
});

test('a refused sign-in tells a missing sign-in from a wrong one', async () => {
  use(fakeServer({ status: 401 }));
  await assert.rejects(testConnection(conn), /asks for a sign-in: choose "User name and password"/);
  await assert.rejects(testConnection({ ...conn, authType: 'basic', username: 'u', password: 'x' }), /The sign-in was not accepted/);
  use(fakeServer({ status: 403 }));
  assert.deepEqual(await query(conn, 'SELECT 1'), { success: false, error: 'The Query Server refused the request (HTTP 403 Forbidden)' });
});

test('a Query Server in protobuf mode, and a server that is not one, get clear errors', async () => {
  use(fakeServer({ raw: '\n\x2aorg.apache.calcite.avatica.proto.Responses$ErrorResponse' }));
  await assert.rejects(testConnection(conn), /answers in protobuf\. Set phoenix\.queryserver\.serialization=JSON/);
  use(fakeServer({ status: 404, raw: '<html><body><h1>Not Found</h1></body></html>' }));
  await assert.rejects(testConnection(conn), /did not answer as a Phoenix Query Server \(HTTP 404: Not Found\)/);
});

test('network errors read as something to check', () => {
  assert.match(messageOf({ code: 'ECONNREFUSED', address: '127.0.0.1', port: 8765 }), /Nothing answers at 127\.0\.0\.1:8765\. Is the Phoenix Query Server running/);
  assert.equal(messageOf({ code: 'ENOTFOUND', hostname: 'nope' }), 'The host nope was not found');
  assert.match(messageOf({ code: 'ETIMEDOUT', address: 'h', port: 1 }), /within 30 seconds/);
  assert.match(messageOf({ message: 'write EPROTO ... wrong version number' }), /does not answer HTTPS on this port/);
  assert.match(messageOf({ code: 'ECONNRESET', message: 'socket hang up' }), /socket hang up\. Is "Use HTTPS" set/);
  assert.match(messageOf({ message: 'self-signed certificate' }), /tick "Trust the server certificate"/);
  assert.match(messageOf({ message: 'NoSuchConnectionException' }), /lost the connection/);
  assert.equal(messageOf(null), 'Unknown error');
});

test('Test Connection reports a closed port in words', async () => {
  await assert.rejects(testConnection({ host: '127.0.0.1', port: 1 }), /Nothing answers at 127\.0\.0\.1:1/);
});

test('a lost statement asks to run the query again', async () => {
  use(fakeServer({ answer: () => ({ missingStatement: true }) }));
  assert.deepEqual(await query(conn, 'SELECT 1 FROM T'), { success: false, error: 'The Query Server lost the statement (it may have restarted). Run the query again.' });
});

test('Stop drops the running request at once, then closes the statement and the connection', async () => {
  const server = use(fakeServer({ hold: (sql) => /SLOW/.test(sql) }));
  let cancel = null;
  const running = query(conn, 'SELECT * FROM SLOW', { onCancelable: (fn) => { cancel = fn; } });
  while (!server.requests().some((r) => r.request === 'prepareAndExecute')) await new Promise((r) => setImmediate(r));
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  const after = server.requests().map((r) => r.request);
  assert.deepEqual(after.slice(after.indexOf('prepareAndExecute') + 1), ['closeStatement', 'closeConnection']);
  const closed = server.requests().find((r) => r.request === 'closeStatement');
  assert.equal(closed.statementId, 1);
});

test('Stop before the connection is made answers Query cancelled and closes what was opened', async () => {
  const server = use(fakeServer({ answer: () => ({ columns: [col('N', 'INTEGER')], rows: [[1]] }) }));
  let cancel = null;
  const running = query(conn, 'SELECT 1 FROM T', { onCancelable: (fn) => { cancel = fn; } });
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  assert.ok(!server.requests().some((r) => r.request === 'prepareAndExecute'));
});

// getTables and getColumns as Phoenix answers them.
const metaFixture = () => ({
  getTables: {
    columns: [col('TABLE_CAT', 'VARCHAR'), col('TABLE_SCHEM', 'VARCHAR'), col('TABLE_NAME', 'VARCHAR'), col('SQLTableType(TABLE_TYPE)', 'VARCHAR')],
    rows: [
      [null, 'SYSTEM', 'CATALOG', 'SYSTEM TABLE'],
      [null, 'DEMO', 'FLIGHTS', 'TABLE'],
      [null, 'DEMO', 'FLIGHTS_BY_CARRIER', 'VIEW'],
      [null, 'DEMO', 'IDX_CARRIER', 'INDEX'],
      [null, null, 'LOOSE', 'TABLE'],
    ],
  },
  getColumns: {
    columns: ['TABLE_SCHEM', 'TABLE_NAME', 'COLUMN_NAME', 'TYPE_NAME', 'COLUMN_SIZE', 'DECIMAL_DIGITS', 'NULLABLE', 'ORDINAL_POSITION', 'KEY_SEQ', 'COLUMN_FAMILY'].map((n) => col(n, 'VARCHAR')),
    rows: [
      ['DEMO', 'FLIGHTS', 'CARRIER', 'CHAR', 3, null, 1, 2, null, '0'],
      ['DEMO', 'FLIGHTS', 'FLIGHT_ID', 'BIGINT', null, null, 0, 1, 1, null],
      ['DEMO', 'FLIGHTS', 'DEP_DELAY', 'DECIMAL', 6, 2, 1, 3, null, '0'],
      ['DEMO', 'FLIGHTS_BY_CARRIER', 'CARRIER', 'CHAR', 3, null, 1, 1, null, null],
      [null, 'LOOSE', 'K', 'VARCHAR', null, null, 0, 1, 1, null],
      ['SYSTEM', 'CATALOG', 'TENANT_ID', 'VARCHAR', null, null, 1, 1, 1, null],
    ],
  },
});

test('the Data tree shows tables and views under their schemas, columns in order, primary keys marked', async () => {
  use(fakeServer({ meta: metaFixture() }));
  const { tables } = await extractSchema(conn);
  assert.deepEqual(tables.map((t) => `${t.schema}.${t.name}:${t.type}`), ['(default).LOOSE:TABLE', 'DEMO.FLIGHTS:TABLE', 'DEMO.FLIGHTS_BY_CARRIER:VIEW']);
  const flights = tables.find((t) => t.name === 'FLIGHTS');
  assert.deepEqual(flights.columns.map((c) => c.name), ['FLIGHT_ID', 'CARRIER', 'DEP_DELAY']);
  assert.equal(flights.columns[0].primaryKey, true);
  assert.equal(flights.columns[0].primaryKeySequenceId, 1);
  assert.equal(flights.columns[0].nullable, false);
  assert.equal(flights.columns[1].primaryKey, false);
  assert.equal(flights.columns[1].precision, 3);
  assert.deepEqual(flights.columns[1].columnProperties, [{ name: 'columnFamily', value: '0' }]);
  assert.equal(flights.columns[2].scale, 2);
  assert.equal(flights.columns[2].typeName, 'DECIMAL');
});

test('with "Show the SYSTEM tables" the SYSTEM tables are listed too', async () => {
  use(fakeServer({ meta: metaFixture() }));
  const { tables } = await extractSchema({ ...conn, showSystemTables: true });
  const catalog = tables.find((t) => t.schema === 'SYSTEM');
  assert.equal(catalog.name, 'CATALOG');
  assert.equal(catalog.type, 'TABLE');
  assert.equal(catalog.columns[0].name, 'TENANT_ID');
});

test('the schema list leaves SYSTEM out unless asked, and gives the server version', async () => {
  use(fakeServer({ meta: metaFixture() }));
  assert.deepEqual(await listSchemas(conn), { schemas: ['(default)', 'DEMO'], version: 'Phoenix 5.2 (Avatica 1.18.0)' });
  assert.deepEqual((await listSchemas({ ...conn, showSystemTables: true })).schemas, ['(default)', 'DEMO', 'SYSTEM']);
  let handler = null;
  extension.activate({
    connections: { register() {} },
    ipc: { handle: (_channel, fn) => { handler = fn; } },
    log: { info() {} },
  });
  assert.deepEqual(await handler(null, conn), { ok: true, items: ['(default)', 'DEMO'], version: 'Phoenix 5.2 (Avatica 1.18.0)' });
  assert.deepEqual(await handler(null, {}), { ok: false, error: 'Host is required' });
});

test('toTable names empty and repeated columns', () => {
  const table = toTable(rowsetSignature([col('A', 'INTEGER'), col('A', 'INTEGER'), { type: { name: 'INTEGER' } }]), [[1, 2, 3]]);
  assert.deepEqual(table.fields.map((f) => f.name), ['A', 'A_2', 'COLUMN_3']);
  assert.deepEqual(table.data, [{ A: 1, A_2: 2, COLUMN_3: 3 }]);
});

test('sameTarget, nameHint and agentHint', () => {
  assert.equal(sameTarget({ host: 'H', port: 8765 }, { host: 'h' }), true);
  assert.equal(sameTarget({ host: 'h' }, { host: 'h', ssl: true }), false);
  assert.equal(sameTarget({ host: 'h' }, { host: 'h', basePath: 'pqs' }), false);
  assert.equal(nameHint({ host: 'pqs.prod.example.com' }), 'pqs');
  assert.match(agentHint(), /UPSERT INTO/);
  assert.match(agentHint(), /PRIMARY KEY/);
});
