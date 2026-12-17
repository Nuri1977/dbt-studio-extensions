// The main half against a stand-in for Hrana over HTTP (sqld's and Turso's
// /v2/pipeline): what Studio is given, URLs and the auth token, statements
// and the batch, values, the row caps, errors, Stop and the Data tree.
const test = require('node:test');
const assert = require('node:assert/strict');

const extension = require('../main.js');
const {
  descriptor,
  validate,
  test: testConnection,
  query,
  extractSchema,
  listTables,
  serverVersion,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  toCell,
  splitStatements,
  isQuery,
  studioPaging,
  baseOf,
  MAX_ROWS,
  setTransport,
} = extension.internals;

const conn = (extra = {}) => ({ type: 'libsql', name: 'local', url: 'http://localhost:8080', token: '', ...extra });

const int = (n) => ({ type: 'integer', value: String(n) });
const text = (value) => ({ type: 'text', value });
const result = (cols, rows, affected = 0) => ({
  cols: cols.map(([name, decltype]) => ({ name, decltype: decltype || null })),
  rows,
  affected_row_count: affected,
  last_insert_rowid: null,
});
// A pipeline answer to one batch request: one result a step (null for a
// step that did not run), and its errors.
const batchAnswer = (stepResults, stepErrors = stepResults.map(() => null)) =>
  JSON.stringify({
    baton: null,
    base_url: null,
    results: [
      { type: 'ok', response: { type: 'batch', result: { step_results: stepResults, step_errors: stepErrors } } },
      { type: 'ok', response: { type: 'close' } },
    ],
  });
const executeAnswer = (res) =>
  JSON.stringify({ baton: null, results: [{ type: 'ok', response: { type: 'execute', result: res } }, { type: 'ok', response: { type: 'close' } }] });

// `answer(request)` gives { status, body } (or a body) for { url, method,
// headers, body }. Every request is kept. A statement with WAIT runs until
// the request is dropped.
const server = (answer) => {
  const requests = [];
  setTransport(async (url, options, signal) => {
    const request = { url, method: options.method, headers: options.headers, body: options.body ? JSON.parse(options.body) : undefined, signal };
    requests.push(request);
    if (options.body && options.body.includes('WAIT')) {
      return new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(Object.assign(new Error('Query cancelled'), { cancelled: true })));
      });
    }
    const response = await answer(request);
    return typeof response === 'string' ? { status: 200, body: response } : response;
  });
  return requests;
};
const stepsOf = (request) => request.body.requests[0].batch.steps;

test.afterEach(() => setTransport(null));

test('activate registers the connection type and the table list, with no dbt profile', () => {
  const registered = [];
  const handlers = new Map();
  extension.activate({
    connections: { register: (d) => registered.push(d) },
    ipc: { handle: (channel, fn) => handlers.set(channel, fn) },
    log: { info: () => {} },
  });
  assert.equal(registered.length, 1);
  assert.equal(registered[0].descriptor.type, 'libsql');
  assert.equal(registered[0].descriptor.displayName, 'libSQL and Turso');
  assert.equal(registered[0].descriptor.capabilities.dbt, false);
  assert.equal(registered[0].integrations, undefined);
  assert.ok(handlers.has('libsql:list-tables'));
  ['validate', 'test', 'query', 'extractSchema', 'sameTarget', 'nameHint', 'agentHint'].forEach((name) =>
    assert.equal(typeof registered[0][name], 'function', name),
  );
});

test('database URLs: libsql:// and wss:// go over https, ws:// over http, no query string', async () => {
  assert.equal(baseOf(conn({ url: 'libsql://mydb-acme.turso.io' })), 'https://mydb-acme.turso.io');
  assert.equal(baseOf(conn({ url: 'wss://mydb-acme.aws-eu-west-1.turso.io/' })), 'https://mydb-acme.aws-eu-west-1.turso.io');
  assert.equal(baseOf(conn({ url: 'ws://127.0.0.1:28085' })), 'http://127.0.0.1:28085');
  assert.equal(baseOf(conn({ url: 'localhost:8080' })), 'http://localhost:8080');
  assert.equal(baseOf(conn({ url: 'mydb-acme.turso.io?authToken=x' })), 'https://mydb-acme.turso.io');
  await assert.rejects(validate(conn({ url: '' })), /Database URL is required/);
  await assert.rejects(validate(conn({ url: 'file:local.db' })), /libsql:\/\/, https:\/\//);
  await validate(conn({ url: 'libsql://mydb-acme.turso.io' }));
});

test('Test Connection posts SELECT 1 to /v2/pipeline with the auth token, and closes the stream', async () => {
  const requests = server(() => batchAnswer([result([['ok']], [[int(1)]])]));
  assert.equal(await testConnection(conn({ url: 'libsql://mydb-acme.turso.io', token: 'Bearer eyJ.abc' })), true);
  assert.equal(requests[0].url, 'https://mydb-acme.turso.io/v2/pipeline');
  assert.equal(requests[0].method, 'POST');
  assert.equal(requests[0].headers.Authorization, 'Bearer eyJ.abc');
  assert.equal(requests[0].body.baton, null);
  assert.equal(requests[0].body.requests[0].type, 'batch');
  assert.match(stepsOf(requests[0])[0].stmt.sql, /SELECT 1 AS ok/);
  assert.deepEqual(requests[0].body.requests[1], { type: 'close' });
  await testConnection(conn());
  assert.equal(requests[1].headers.Authorization, undefined);
});

test('a run is split into statements; triggers, strings, quoted names and comments stay whole', () => {
  assert.deepEqual(splitStatements("SELECT 'a;b'; SELECT \"x;y\" FROM [t;1] -- c;\n; /* ; */ SELECT 3;"), [
    "SELECT 'a;b'",
    'SELECT "x;y" FROM [t;1] -- c;',
    '/* ; */ SELECT 3',
  ]);
  const trigger = "CREATE TRIGGER t1 AFTER INSERT ON a BEGIN UPDATE b SET n = CASE WHEN n > 1 THEN 0 ELSE 1 END; INSERT INTO c VALUES (1); END";
  assert.deepEqual(splitStatements(`${trigger}; SELECT 1`), [trigger, 'SELECT 1']);
  assert.deepEqual(splitStatements("SELECT 'it''s'; ; -- only a comment"), ["SELECT 'it''s'"]);
});

test('the statements run in one batch, each after the one before succeeded; the last one is shown', async () => {
  const requests = server(() =>
    batchAnswer([result([], [], 0), result([], [], 2), result([['n', 'INTEGER']], [[int(2)]])]),
  );
  const answer = await query(conn(), 'CREATE TABLE t (n INTEGER); INSERT INTO t VALUES (1), (2); SELECT count(*) AS n FROM t', {});
  assert.equal(answer.success, true, answer.error);
  assert.deepEqual(answer.data, [{ n: 2 }]);
  const steps = stepsOf(requests[0]);
  assert.equal(steps.length, 3);
  assert.equal(steps[0].condition, undefined);
  assert.deepEqual(steps[1].condition, { type: 'ok', step: 0 });
  assert.deepEqual(steps[2].condition, { type: 'ok', step: 1 });
  assert.equal(steps[0].stmt.want_rows, false);
  assert.equal(steps[2].stmt.want_rows, true);
  assert.equal(steps[1].stmt.sql, 'INSERT INTO t VALUES (1), (2)');
});

test('values: exact integers past 2^53, floats, text, blobs as hex; types from decltype or the value', async () => {
  server(() =>
    batchAnswer([
      result(
        [['id', 'INTEGER'], ['amount', 'NUMERIC(10,2)'], ['name', 'TEXT'], ['data', 'BLOB'], ['expr'], ['nothing']],
        [
          [int('9007199254740993'), { type: 'float', value: 12.5 }, text('ada'), { type: 'blob', base64: 'AQI=' }, { type: 'float', value: 0.5 }, { type: 'null' }],
          [int(1), { type: 'null' }, text('x'), { type: 'null' }, { type: 'float', value: 1 }, { type: 'null' }],
        ],
      ),
    ]),
  );
  const answer = await query(conn(), 'SELECT * FROM t', {});
  assert.deepEqual(answer.fields.map((f) => f.type), ['INTEGER', 'NUMERIC(10,2)', 'TEXT', 'BLOB', 'REAL', '']);
  assert.deepEqual(answer.data[0], { id: '9007199254740993', amount: 12.5, name: 'ada', data: '0x0102', expr: 0.5, nothing: null });
  assert.equal(answer.data[1].id, 1);
  assert.equal(toCell({ type: 'integer', value: '-9007199254740993' }), '-9007199254740993');
  assert.equal(toCell(undefined), null);
});

test('a query is read through a LIMIT of 10,000 rows (plus one); a write or PRAGMA is not wrapped', async () => {
  const requests = server(() => batchAnswer([result([['n']], [])]));
  await query(conn(), 'WITH x AS (SELECT 1 AS n) SELECT n FROM x', {});
  assert.equal(stepsOf(requests[0])[0].stmt.sql, `SELECT * FROM (\nWITH x AS (SELECT 1 AS n) SELECT n FROM x\n) LIMIT ${MAX_ROWS + 1}`);
  await query(conn(), 'PRAGMA table_info(t)', {});
  assert.equal(stepsOf(requests[1])[0].stmt.sql, 'PRAGMA table_info(t)');
  assert.equal(isQuery('VALUES (1), (2)'), true);
  assert.equal(isQuery('WITH x AS (SELECT 1) INSERT INTO t SELECT * FROM x'), false);
  assert.equal(isQuery('INSERT INTO t SELECT 1'), false);
  server(() => batchAnswer([result([['n']], Array.from({ length: MAX_ROWS + 1 }, (_, i) => [int(i)]))]));
  assert.equal((await query(conn(), 'SELECT n FROM big', {})).rowCount, MAX_ROWS);
});

test('a notebook cell is unwrapped and its LIMIT caps the last statement', async () => {
  assert.deepEqual(studioPaging('SELECT * FROM (\nSELECT 1;\n) AS rs_result LIMIT 5'), { sql: 'SELECT 1', cap: 5 });
  assert.deepEqual(studioPaging('SELECT 1'), { sql: 'SELECT 1', cap: null });
  const requests = server(() => batchAnswer([result([['n']], [[int(1)], [int(2)], [int(3)]])]));
  const answer = await query(conn(), 'SELECT * FROM (\nSELECT n FROM t ORDER BY n DESC\n) AS rs_result LIMIT 2', {});
  assert.equal(stepsOf(requests[0])[0].stmt.sql, 'SELECT * FROM (\nSELECT n FROM t ORDER BY n DESC\n) LIMIT 3');
  assert.deepEqual(answer.data, [{ n: 1 }, { n: 2 }]);
});

test('errors: SQLite\'s message, the failing statement of several, the token, a wrong URL', async () => {
  server((request) => {
    const sql = request.body.requests[0].batch.steps.map((s) => s.stmt.sql).join(' | ');
    if (sql.includes('nope')) return batchAnswer([null], [{ message: 'SQLite error: no such table: nope', code: 'SQLITE_UNKNOWN' }]);
    if (sql.includes('two')) return batchAnswer([result([], []), null, null], [null, { message: 'SQLite error: near "SELEC": syntax error' }, null]);
    if (sql.includes('token')) return { status: 401, body: '{"error":"Authorization failed: JWT is invalid"}' };
    if (sql.includes('route')) return { status: 404, body: '' };
    if (sql.includes('busy')) return batchAnswer([null], [{ message: 'SQLite error: database is locked', code: 'SQLITE_BUSY' }]);
    if (sql.includes('html')) return '<html></html>';
    return JSON.stringify({ results: [{ type: 'error', error: { message: 'SQL string could not be parsed: syntax error around L1:1' } }] });
  });
  assert.equal((await query(conn(), 'SELECT * FROM nope', {})).error, 'SQLite error: no such table: nope');
  assert.equal((await query(conn(), 'SELECT 1 AS two; SELEC 2; SELECT 3', {})).error, 'Statement 2 of 3: SQLite error: near "SELEC": syntax error');
  assert.match((await query(conn(), 'SELECT 1 AS token', {})).error, /did not accept the auth token \(HTTP 401: Authorization failed: JWT is invalid\)\. Turso needs a database token/);
  assert.match((await query(conn(), 'SELECT 1 AS route', {})).error, /no Hrana HTTP API at this URL/);
  assert.match((await query(conn(), 'SELECT 1 AS busy', {})).error, /database is locked\. Another write is running/);
  assert.match((await query(conn(), 'SELECT 1 AS html', {})).error, /did not answer with JSON/);
  assert.match((await query(conn(), 'SELEC', {})).error, /could not be parsed/);
  assert.match(messageOf(Object.assign(new Error('x'), { code: 'ECONNREFUSED' }), conn()), /Nothing answers at http:\/\/localhost:8080/);
  assert.match(messageOf(Object.assign(new Error('wrong version number'), { code: 'EPROTO' }), conn()), /right scheme/);
});

test('Stop drops the running request and frees the grid', async () => {
  server(() => batchAnswer([result([], [])]));
  let cancel = null;
  const running = query(conn(), "SELECT 'WAIT'", { onCancelable: (fn) => (cancel = fn) });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(typeof cancel, 'function');
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
});

test('an empty run answers no rows without a request', async () => {
  const requests = server(() => batchAnswer([]));
  assert.deepEqual(await query(conn(), ' -- nothing\n ; ', {}), { success: true, data: [], fields: [], rowCount: 0 });
  assert.equal(requests.length, 0);
});

test('the Data tree: schemas from PRAGMA database_list, tables and views, columns with keys, system tables left out', async () => {
  const requests = server((request) => {
    const { sql } = request.body.requests[0].stmt;
    if (sql === 'PRAGMA database_list') return executeAnswer(result([['seq'], ['name'], ['file']], [[int(0), text('main'), text('')], [int(1), text('temp'), text('')]]));
    if (/FROM "main"\.sqlite_master WHERE/.test(sql)) {
      return executeAnswer(result([['name'], ['type']], [[text('carrier_delays'), text('view')], [text('flights'), text('table')], [text('libsql_wasm_func_table'), text('table')], [text('lines'), text('table')]]));
    }
    if (/FROM "temp"\.sqlite_temp_master WHERE/.test(sql)) return executeAnswer(result([['name'], ['type']], []));
    if (/pragma_table_xinfo/.test(sql)) {
      return executeAnswer(
        result([['table_name'], ['cid'], ['name'], ['type'], ['not_null'], ['pk'], ['hidden']], [
          [text('carrier_delays'), int(0), text('carrier'), text('TEXT'), int(0), int(0), int(0)],
          [text('flights'), int(0), text('id'), text('INTEGER'), int(0), int(1), int(0)],
          [text('flights'), int(1), text('carrier'), text('TEXT'), int(1), int(0), int(0)],
          [text('flights'), int(2), text('secret'), text(''), int(0), int(0), int(1)],
          [text('lines'), int(0), text('flight_id'), text('INTEGER'), int(1), int(1), int(0)],
          [text('lines'), int(1), text('line_no'), text('INT'), int(1), int(2), int(0)],
        ]),
      );
    }
    if (/pragma_foreign_key_list/.test(sql)) return executeAnswer(result([['table_name'], ['ref_table'], ['from_column'], ['to_column']], [[text('lines'), text('flights'), text('flight_id'), text('id')]]));
    throw new Error(`unexpected ${sql}`);
  });
  const { tables } = await extractSchema(conn());
  assert.deepEqual(tables.map((t) => `${t.schema}.${t.name}:${t.type}`), ['main.carrier_delays:VIEW', 'main.flights:TABLE', 'main.lines:TABLE']);
  const flights = tables[1];
  assert.deepEqual(flights.columns.map((c) => [c.name, c.typeName, c.primaryKey, c.nullable, c.autoincrement]), [
    ['id', 'INTEGER', true, false, true],
    ['carrier', 'TEXT', false, false, false],
  ]);
  const lines = tables[2];
  assert.equal(lines.columns[1].primaryKeySequenceId, 2);
  assert.deepEqual(lines.columns[0].foreignKeys, [{ table: 'flights', column: 'id', schema: 'main' }]);
  assert.ok(requests.some((r) => /pragma_table_xinfo\(m\.name, 'main'\)/.test(r.body.requests[0].stmt.sql)));

  const withSystem = await extractSchema(conn({ showSystemTables: true }));
  assert.ok(withSystem.tables.some((t) => t.name === 'libsql_wasm_func_table'));
});

test('the table list leaves system tables out, and the server version is read when there is one', async () => {
  server((request) => {
    if (request.method === 'GET') return { status: 200, body: 'sqld 0.24.33 (6f451a1f 2026-07-01)\n' };
    return executeAnswer(result([['name']], [[text('flights')], [text('sqlite_sequence')], [text('carrier_delays')]]));
  });
  assert.deepEqual(await listTables(conn()), ['flights', 'carrier_delays']);
  assert.equal(await serverVersion(conn()), 'sqld 0.24.33 (6f451a1f 2026-07-01)');
  setTransport(async () => ({ status: 404, body: 'not found' }));
  assert.equal(await serverVersion(conn()), '');
  setTransport(async () => {
    throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
  });
  await assert.rejects(listTables(conn()), /Nothing answers/);
  assert.equal(await serverVersion(conn()), '');
});

test('same target, name hint and the agent hint', () => {
  assert.equal(sameTarget(conn({ url: 'libsql://db-acme.turso.io' }), conn({ url: 'https://DB-acme.turso.io/' })), true);
  assert.equal(sameTarget(conn(), conn({ url: 'http://localhost:8081' })), false);
  assert.equal(nameHint(conn({ url: 'libsql://flights-acme.turso.io' })), 'flights-acme');
  const hint = agentHint();
  assert.match(hint, /SQLite SQL/);
  assert.match(hint, /vector_distance_cos/);
  assert.match(hint, /sqlite_master/);
  assert.equal(descriptor.lineageDialect, 'sqlite');
  assert.deepEqual(descriptor.sql.rules, { quote: 'double', folding: 'none', limit: 'limit' });
});

test('a write as the last statement answers the rows it changed', async () => {
  server(() => batchAnswer([result([], [], 0), result([], [], 3)]));
  const answer = await query(conn(), "BEGIN; UPDATE flights SET delay_minutes = 0 WHERE carrier = 'AA'", {});
  assert.deepEqual(answer.fields, [{ name: 'rows_affected', type: 'INTEGER' }]);
  assert.deepEqual(answer.data, [{ rows_affected: 3 }]);
  server(() => batchAnswer([result([], [], 0)]));
  const ddl = await query(conn(), 'CREATE TABLE x (a)', {});
  assert.deepEqual(ddl.data, []);
});

test('a RETURNING write shows its rows', async () => {
  const requests = server(() => batchAnswer([result([['id', 'INTEGER']], [[int(7)]], 1)]));
  const answer = await query(conn(), "INSERT INTO t (name) VALUES ('x') RETURNING id", {});
  assert.deepEqual(answer.data, [{ id: 7 }]);
  assert.equal(stepsOf(requests[0])[0].stmt.sql, "INSERT INTO t (name) VALUES ('x') RETURNING id");
});

test('a notebook cell that is not a query is cut to its LIMIT as it is read', async () => {
  const requests = server(() => batchAnswer([result([['cid'], ['name']], [[int(0), text('a')], [int(1), text('b')], [int(2), text('c')]])]));
  const answer = await query(conn(), 'SELECT * FROM (\nPRAGMA table_info(t)\n) AS rs_result LIMIT 2', {});
  assert.equal(stepsOf(requests[0])[0].stmt.sql, 'PRAGMA table_info(t)');
  assert.equal(answer.rowCount, 2);
});

test('an HTTP error with plain text keeps the server\'s words', async () => {
  server(() => ({ status: 500, body: 'Internal error: namespace not found' }));
  assert.equal((await query(conn(), 'SELECT 1', {})).error, 'Internal error: namespace not found (HTTP 500)');
  server(() => ({ status: 400, body: '{"error":{"message":"Invalid request"}}' }));
  assert.equal((await query(conn(), 'SELECT 1', {})).error, 'Invalid request (HTTP 400)');
});

test('the form\'s table list answers through IPC with the server version, or the error', async () => {
  const handlers = new Map();
  extension.activate({ connections: { register: () => {} }, ipc: { handle: (c, fn) => handlers.set(c, fn) }, log: { info: () => {} } });
  server((request) => (request.method === 'GET' ? { status: 200, body: 'sqld 0.24.33' } : executeAnswer(result([['name']], [[text('flights')]]))));
  assert.deepEqual(await handlers.get('libsql:list-tables')({}, conn()), { ok: true, items: ['flights'], version: 'sqld 0.24.33' });
  const failed = await handlers.get('libsql:list-tables')({}, conn({ url: '' }));
  assert.equal(failed.ok, false);
  assert.match(failed.error, /Database URL is required/);
});

test('a Data tree that cannot be read says why', async () => {
  server(() => ({ status: 401, body: '' }));
  await assert.rejects(extractSchema(conn({ url: 'libsql://db-acme.turso.io' })), /did not accept the auth token \(HTTP 401\)/);
});
