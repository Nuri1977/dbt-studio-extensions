// The main half against a stand-in for taosAdapter's REST API: each test
// answers the requests the extension makes, as TDengine 3.3 answers them.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const ext = require('../main.js');

const m = ext.internals;

const conn = { type: 'tdengine', name: 't', host: 'td.local', port: 6041, username: 'root', password: 'taosdata', database: 'demo' };

const ok = (columns, data) => ({
  status: 200,
  body: JSON.stringify({ code: 0, column_meta: columns, data, rows: data.length }),
});
const fail = (code, desc) => ({ status: 200, body: JSON.stringify({ code, desc }) });

// Answers each request with `answer(sql, request)`; keeps what was asked.
const fake = (answer) => {
  const seen = [];
  m.setTransport(async (options, body, signal) => {
    const request = { options, sql: body.toString('utf8'), signal };
    seen.push(request);
    const result = await answer(request.sql, request);
    return typeof result.body === 'string' ? result : { status: 200, body: result.body };
  });
  return seen;
};

test.afterEach(() => m.setTransport(null));

test('the descriptor names TDengine with backtick quoting and no dbt', () => {
  assert.equal(m.descriptor.type, 'tdengine');
  assert.equal(m.descriptor.displayName, 'TDengine');
  assert.equal(m.descriptor.capabilities.dbt, false);
  assert.deepEqual(m.descriptor.sql.rules, { quote: 'backtick', folding: 'none', limit: 'limit' });
});

test('activate registers the connection and the database picker', async () => {
  const registered = [];
  const handlers = {};
  ext.activate({
    connections: { register: (item) => registered.push(item) },
    ipc: { handle: (channel, fn) => (handlers[channel] = fn) },
    log: { info() {} },
  });
  assert.equal(registered.length, 1);
  const item = registered[0];
  ['validate', 'test', 'query', 'extractSchema', 'sameTarget', 'nameHint', 'agentHint'].forEach((key) => assert.equal(typeof item[key], 'function', key));
  fake(() => ok([['name', 'VARCHAR', 64]], [['demo'], ['information_schema'], ['log'], ['performance_schema']]));
  assert.deepEqual(await handlers['tdengine:list-databases'](null, conn), { ok: true, items: ['demo', 'log'] });
  const bad = await handlers['tdengine:list-databases'](null, { host: '' });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /Host is required/);
});

test('requests go to /rest/sql/<database> with basic auth and a request id', () => {
  const options = m.requestOptions(conn, 'demo', 42);
  assert.equal(options.method, 'POST');
  assert.equal(options.protocol, 'http:');
  assert.equal(options.hostname, 'td.local');
  assert.equal(options.port, 6041);
  assert.equal(options.path, '/rest/sql/demo?req_id=42');
  assert.equal(options.headers.Authorization, `Basic ${Buffer.from('root:taosdata').toString('base64')}`);
  const bare = m.requestOptions({ host: 'https://cloud.example/', ssl: true, trustServerCertificate: true, authType: 'token', token: 'abc' });
  assert.equal(bare.protocol, 'https:');
  assert.equal(bare.hostname, 'cloud.example');
  assert.equal(bare.path, '/rest/sql?token=abc');
  assert.equal(bare.headers.Authorization, undefined);
  assert.equal(bare.rejectUnauthorized, false);
});

test('validate asks for a host, a sane port and a token when one is used', async () => {
  await assert.rejects(m.validate({}), /Host is required/);
  await assert.rejects(m.validate({ host: 'a/b' }), /host name only/);
  await assert.rejects(m.validate({ host: 'a', port: 70000 }), /Port must be/);
  await assert.rejects(m.validate({ host: 'a', authType: 'token' }), /Token is required/);
  await m.validate({ host: 'a', port: '6041' });
});

test('test checks the server and the chosen database', async () => {
  const seen = fake((sql) => {
    if (/SERVER_VERSION/.test(sql)) return ok([['server_version()', 'VARCHAR', 72]], [['3.3.6.13']]);
    return ok([['name', 'VARCHAR', 64]], /'demo'/.test(sql) ? [['demo']] : []);
  });
  assert.equal(await m.test(conn), true);
  assert.equal(seen.length, 2);
  await assert.rejects(m.test({ ...conn, database: 'nope' }), /Database nope does not exist/);
});

test('a wrong password reads as a refused sign-in', async () => {
  fake(() => fail(855, 'Authentication failure'));
  await assert.rejects(m.test(conn), /refused the sign-in: Authentication failure.*root \/ taosdata/);
  const answer = await m.query(conn, 'SELECT 1', {});
  assert.equal(answer.success, false);
  assert.match(answer.error, /refused the sign-in/);
});

test('rows come back typed, with timestamps as ISO text and big integers exact', async () => {
  fake(() => ({
    status: 200,
    body:
      '{"code":0,"column_meta":[["ts","TIMESTAMP",8],["msg","NCHAR",50],["big","BIGINT",8],["ok","BOOL",1],["raw","VARBINARY",16],["v","FLOAT",4],["j","JSON",4095]],' +
      '"data":[["2026-12-17T08:00:00.000Z","hi",9007199254740993,true,"0102",10.5,{"a":1}],["2026-12-17T08:05:00.000Z",null,-5,false,null,null,null]],"rows":2}',
  }));
  const answer = await m.query(conn, 'SELECT * FROM notes', {});
  assert.equal(answer.success, true);
  assert.equal(answer.rowCount, 2);
  assert.deepEqual(answer.data[0], { ts: '2026-12-17T08:00:00.000Z', msg: 'hi', big: '9007199254740993', ok: true, raw: '0102', v: 10.5, j: '{"a":1}' });
  assert.deepEqual(answer.data[1].big, -5);
  assert.deepEqual(
    answer.fields.map((field) => field.dataTypeName),
    ['TIMESTAMP', 'NCHAR(50)', 'BIGINT', 'BOOL', 'VARBINARY(16)', 'FLOAT', 'JSON'],
  );
  assert.ok(answer.fields.every((field) => field.type === -1));
});

test('repeated column names stay apart', () => {
  const table = m.toTable({ columns: [{ name: 'a', type: 'INT' }, { name: 'a', type: 'INT' }, { name: '', type: 'INT' }], rows: [[1, 2, 3]] });
  assert.deepEqual(table.data[0], { a: 1, a_2: 2, column3: 3 });
});

test('parseJson keeps every digit of 64-bit integers', () => {
  assert.deepEqual(m.parseJson('{"a":[18446744073709551615,12,-9223372036854775808,"9007199254740993x",1.5e300]}'), {
    a: ['18446744073709551615', 12, '-9223372036854775808', '9007199254740993x', 1.5e300],
  });
});

test('a SELECT without a LIMIT gets the row cap; others are left alone', () => {
  assert.equal(m.withLimit('SELECT * FROM meters', 100), 'SELECT * FROM meters\nLIMIT 100');
  assert.equal(m.withLimit('SELECT * FROM meters -- note', 5), 'SELECT * FROM meters -- note\nLIMIT 5');
  assert.equal(m.withLimit('SELECT * FROM meters LIMIT 3', 100), 'SELECT * FROM meters LIMIT 3');
  assert.equal(m.withLimit('SELECT * FROM (SELECT * FROM meters LIMIT 3)', 9), 'SELECT * FROM (SELECT * FROM meters LIMIT 3)\nLIMIT 9');
  assert.equal(m.withLimit('SELECT ts FROM a UNION ALL SELECT ts FROM b', 9), 'SELECT ts FROM a UNION ALL SELECT ts FROM b');
  assert.equal(m.withLimit('SELECT _wstart, AVG(v) FROM meters PARTITION BY tbname INTERVAL(1m)', 9), 'SELECT _wstart, AVG(v) FROM meters PARTITION BY tbname INTERVAL(1m)');
  assert.equal(m.withLimit('SHOW TABLES', 9), 'SHOW TABLES');
  assert.equal(m.withLimit("SELECT 'LIMIT' FROM t", 9), "SELECT 'LIMIT' FROM t\nLIMIT 9");
});

test("Studio's notebook wrapper is taken off and its cap becomes the LIMIT", async () => {
  assert.deepEqual(m.studioPaging('SELECT * FROM (\nSELECT * FROM meters ORDER BY ts;\n) AS rs_result LIMIT 50'), {
    sql: 'SELECT * FROM meters ORDER BY ts',
    cap: 50,
  });
  assert.deepEqual(m.studioPaging('SELECT 1'), { sql: 'SELECT 1', cap: null });
  const seen = fake(() => ok([['x', 'INT', 4]], [[1], [2], [3]]));
  const answer = await m.query(conn, 'SELECT * FROM (\nSELECT x FROM t\n) AS rs_result LIMIT 2', {});
  assert.equal(seen[0].sql, 'SELECT x FROM t\nLIMIT 2');
  // Rows past the cap are cut even where the LIMIT could not be added.
  assert.equal(answer.rowCount, 2);
});

test('statements are split on semicolons outside strings and comments', () => {
  assert.deepEqual(m.splitStatements("SELECT ';' FROM t; -- a;b\nSELECT `x;y` FROM u;\n/* c; */ ;"), ["SELECT ';' FROM t", '-- a;b\nSELECT `x;y` FROM u']);
  assert.deepEqual(m.splitStatements('  ;; '), []);
});

test('several statements run one by one; USE switches the database of the next', async () => {
  const seen = fake((sql) => {
    if (/ins_databases/.test(sql)) return ok([['name', 'VARCHAR', 64]], [['other']]);
    if (/^INSERT/.test(sql)) return ok([['affected_rows', 'INT', 4]], [[1]]);
    return ok([['n', 'BIGINT', 8]], [[7]]);
  });
  const answer = await m.query(conn, 'INSERT INTO t VALUES (NOW, 1);\nUSE `other`;\nSELECT COUNT(*) AS n FROM t', {});
  assert.deepEqual(answer.data, [{ n: 7 }]);
  assert.equal(seen[0].options.path.split('?')[0], '/rest/sql/demo');
  assert.equal(seen[0].sql, 'INSERT INTO t VALUES (NOW, 1)');
  assert.equal(seen[2].options.path.split('?')[0], '/rest/sql/other');
  assert.match(seen[2].options.path, /req_id=\d+/);
  assert.equal(seen[2].sql, `SELECT COUNT(*) AS n FROM t\nLIMIT ${m.MAX_ROWS}`);
});

test('an empty run answers no rows without asking the server', async () => {
  const seen = fake(() => ok([], []));
  assert.deepEqual(await m.query(conn, ' -- nothing\n', {}), { success: true, data: [], fields: [], rowCount: 0 });
  assert.equal(seen.length, 0);
});

test('errors carry TDengine\'s message, with hints for a missing database and graph syntax', async () => {
  fake((sql) => (/MATCH/.test(sql) ? fail(9728, 'syntax error near "match (n:x) return n"') : fail(9750, 'Database not specified')));
  const noDb = await m.query({ ...conn, database: '' }, 'SELECT * FROM meters', {});
  assert.equal(noDb.success, false);
  assert.match(noDb.error, /Database not specified \(set Database on the connection/);
  const graph = await m.query(conn, 'MATCH (n:x) RETURN n', {});
  assert.match(graph.error, /TDengine runs SQL, not a graph query language/);
});

test('connection failures read plainly', () => {
  assert.match(m.messageOf(Object.assign(new Error('x'), { code: 'ECONNREFUSED' }), conn), /Nothing answers at td\.local:6041.*taosAdapter/);
  assert.match(m.messageOf(Object.assign(new Error('x'), { code: 'ENOTFOUND' }), conn), /td\.local was not found/);
  assert.match(m.messageOf(Object.assign(new Error('No REST API at this address (HTTP 404)'), { status: 404 }), conn), /not the native port \(6030\)/);
  assert.match(m.messageOf(new Error('self-signed certificate'), conn), /Trust the server certificate/);
  assert.match(m.messageOf(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }), conn), /Use HTTPS/);
});

test('a non-JSON answer reports its HTTP status', async () => {
  fake(() => ({ status: 502, body: 'Bad Gateway' }));
  const answer = await m.query(conn, 'SELECT 1', {});
  assert.equal(answer.success, false);
  assert.match(answer.error, /HTTP 502: Bad Gateway/);
});

test('Stop drops the request and kills the server query by its request id', async () => {
  let cancel;
  let release;
  const seen = fake((sql, request) => {
    if (sql === 'SHOW QUERIES') {
      return ok(
        [['kill_id', 'VARCHAR', 26], ['query_id', 'BIGINT', 8], ['sql', 'VARCHAR', 1024]],
        [['1a:1', 1, 'SELECT other'], ['1a:2', Number(new URL(`http://x${seen[0].options.path}`).searchParams.get('req_id')), 'SELECT slow']],
      );
    }
    if (/^KILL/.test(sql)) return ok([], []);
    return new Promise((resolve, reject) => {
      release = resolve;
      request.signal.addEventListener('abort', () => reject(Object.assign(new Error('Query cancelled'), { cancelled: true })));
    });
  });
  const running = m.query(conn, 'SELECT slow', { onCancelable: (fn) => (cancel = fn) });
  await new Promise((resolve) => setImmediate(resolve));
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  assert.deepEqual(seen.map((item) => item.sql), ['SELECT slow\nLIMIT 10000', 'SHOW QUERIES', "KILL QUERY '1a:2'"]);
  assert.equal(typeof release, 'function');
});

test('Stop before the next statement starts runs no more of the batch', async () => {
  let cancel;
  const seen = fake(async (sql) => {
    if (sql === 'SHOW QUERIES') return ok([['kill_id', 'VARCHAR', 26], ['query_id', 'BIGINT', 8]], []);
    if (sql.startsWith('INSERT')) await cancel();
    return ok([['affected_rows', 'INT', 4]], [[1]]);
  });
  const answer = await m.query(conn, 'INSERT INTO t VALUES (NOW, 1); SELECT 2', { onCancelable: (fn) => (cancel = fn) });
  assert.deepEqual(answer, { success: false, error: 'Query cancelled' });
  assert.ok(!seen.some((item) => item.sql.startsWith('SELECT 2')));
});

test('the Data tree shows super tables with tags, normal tables, and subtables on request', async () => {
  const describe = {
    meters: [
      ['ts', 'TIMESTAMP', 8, ''],
      ['current', 'FLOAT', 4, ''],
      ['location', 'VARCHAR', 64, 'TAG'],
      ['group_id', 'INT', 4, 'TAG'],
    ],
    notes: [
      ['ts', 'TIMESTAMP', 8, ''],
      ['id', 'INT', 4, 'COMPOSITE KEY'],
      ['msg', 'NCHAR', 50, ''],
    ],
  };
  fake((sql) => {
    if (/ins_databases/.test(sql)) return ok([['name', 'VARCHAR', 64]], [['demo'], ['information_schema'], ['secret']]);
    if (/ins_stables/.test(sql)) {
      if (/'secret'/.test(sql)) return fail(0x2644, 'Permission denied');
      return ok([['stable_name', 'VARCHAR', 192]], [['meters']]);
    }
    if (/NORMAL_TABLE/.test(sql)) return ok([['table_name', 'VARCHAR', 192]], [['notes']]);
    if (/CHILD_TABLE/.test(sql)) return ok([['table_name', 'VARCHAR', 192], ['stable_name', 'VARCHAR', 192]], [['d1001', 'meters']]);
    const name = /`demo`\.`(\w+)`/.exec(sql)[1];
    return ok([['field', 'VARCHAR', 64], ['type', 'VARCHAR', 32], ['length', 'INT', 4], ['note', 'VARCHAR', 16]], describe[name]);
  });
  const { tables } = await m.extractSchema(conn);
  assert.deepEqual(tables.map((t) => `${t.schema}.${t.name}:${t.type}`), ['demo.meters:TABLE', 'demo.notes:TABLE']);
  const meters = tables[0].columns;
  assert.deepEqual(meters.map((c) => c.typeName), ['TIMESTAMP', 'FLOAT', 'VARCHAR(64) (tag)', 'INT (tag)']);
  assert.equal(meters[0].primaryKey, true);
  assert.equal(meters[0].primaryKeySequenceId, 1);
  assert.deepEqual(meters.map((c) => c.columnProperties[0].value), ['timestamp', 'column', 'tag', 'tag']);
  const notes = tables[1].columns;
  assert.equal(notes[2].typeName, 'NCHAR(50)');
  assert.deepEqual(notes.map((c) => c.primaryKeySequenceId), [1, 2, 0]);
  assert.deepEqual(notes[1].columnProperties, [{ key: 'role', value: 'column' }, { key: 'note', value: 'composite key' }]);
  assert.equal(notes[2].nullable, true);

  const withChildren = await m.extractSchema({ ...conn, showSubtables: true });
  const child = withChildren.tables.find((t) => t.name === 'd1001');
  assert.equal(child.type, 'VIEW');
  assert.deepEqual(child.columns.map((c) => c.name), ['ts', 'current', 'location', 'group_id']);
  assert.deepEqual(child.columns[0].columnProperties.at(-1), { key: 'super_table', value: 'meters' });

  await assert.rejects(m.extractSchema({ ...conn, database: 'secret' }), /Permission denied/);
});

test('sameTarget, nameHint and the agent hint', () => {
  assert.equal(m.sameTarget(conn, { ...conn, name: 'other', host: 'TD.local' }), true);
  assert.equal(m.sameTarget(conn, { ...conn, database: 'x' }), false);
  assert.equal(m.sameTarget(conn, { ...conn, port: 6042 }), false);
  assert.equal(m.nameHint(conn), 'demo');
  assert.equal(m.nameHint({ host: 'td.example.com' }), 'td');
  assert.match(m.agentHint(), /TDengine/);
  assert.match(m.agentHint(), /INTERVAL/);
});

test('the real transport posts the statement over HTTP', async () => {
  const server = http.createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      response.setHeader('Content-Type', 'application/json');
      response.end(
        JSON.stringify({
          code: 0,
          column_meta: [['path', 'VARCHAR', 64], ['auth', 'VARCHAR', 64], ['body', 'VARCHAR', 64]],
          data: [[request.url, request.headers.authorization, body]],
          rows: 1,
        }),
      );
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const answer = await m.query({ ...conn, host: '127.0.0.1', port: server.address().port }, 'SELECT 1 FROM t', {});
    assert.equal(answer.success, true);
    assert.match(answer.data[0].path, /^\/rest\/sql\/demo\?req_id=\d+$/);
    assert.equal(answer.data[0].auth, `Basic ${Buffer.from('root:taosdata').toString('base64')}`);
    assert.equal(answer.data[0].body, 'SELECT 1 FROM t\nLIMIT 10000');
  } finally {
    server.close();
  }
});

test('Stop through the real transport ends the HTTP request at once', async () => {
  const server = http.createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      if (body === 'SHOW QUERIES') {
        response.end(JSON.stringify({ code: 0, column_meta: [['kill_id', 'VARCHAR', 26], ['query_id', 'BIGINT', 8]], data: [], rows: 0 }));
      }
      // Anything else never answers.
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    let cancel;
    const started = Date.now();
    const running = m.query({ ...conn, host: '127.0.0.1', port: server.address().port }, 'SELECT slow', { onCancelable: (fn) => (cancel = fn) });
    await new Promise((resolve) => setTimeout(resolve, 50));
    cancel();
    assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
    assert.ok(Date.now() - started < 1000);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
