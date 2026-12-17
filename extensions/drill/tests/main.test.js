const test = require('node:test');
const assert = require('node:assert/strict');
const extension = require('../main.js');
const { start, result } = require('./fakeDrill.js');

const m = extension.internals;
m.hooks.sleep = async () => {};

// The statement without the marker line Stop uses.
const sqlOf = (entry) => String(entry.body.query).replace(/^\/\* rosetta-studio:[^*]+\*\/\n/, '');

test('no dbt: the descriptor says so; the form channels are registered', () => {
  assert.equal(m.descriptor.capabilities.dbt, false);
  assert.equal(m.descriptor.sql.rules.quote, 'backtick');
  let registered;
  const handlers = {};
  extension.activate({
    connections: { register: (item) => { registered = item; } },
    ipc: { handle: (name, fn) => { handlers[name] = fn; } },
    log: { info() {} },
  });
  assert.deepEqual(Object.keys(registered.integrations), ['rosetta.rosetta-cli']);
  assert.deepEqual(Object.keys(handlers).sort(), ['drill:list-schemas', 'drill:server-version']);
});

test('validate: host, ports, sign-in and the default schema', async () => {
  await assert.rejects(m.validate({}), /Host is required/);
  await assert.rejects(m.validate({ host: 'http://h' }), /host name only/);
  await assert.rejects(m.validate({ host: 'h', port: 70000 }), /Port must be/);
  await assert.rejects(m.validate({ host: 'h', jdbcPort: 'x' }), /JDBC port/);
  await assert.rejects(m.validate({ host: 'h', authType: 'basic' }), /User is required/);
  await assert.rejects(m.validate({ host: 'h', authType: 'form', username: 'u' }), /Password is required/);
  await assert.rejects(m.validate({ host: 'h', defaultSchema: 'dfs.tmp; DROP' }), /default schema/);
  await m.validate({ host: 'h', port: 8047, defaultSchema: 'dfs.tmp' });
});

test('the JDBC URL for the Rosetta CLI uses the user port', () => {
  assert.equal(m.rosettaSupport.toJdbcUrl({ host: 'drill.local', port: 8047 }), 'jdbc:drill:drillbit=drill.local:31010');
  assert.equal(
    m.rosettaSupport.toJdbcUrl({ host: 'h', jdbcPort: 31020, defaultSchema: 'dfs.tmp' }),
    'jdbc:drill:drillbit=h:31020;schema=dfs.tmp',
  );
});

test('a query: the request it sends, and typed values', async () => {
  const fake = await start({
    'POST /query.json': (_entry, reply) =>
      reply(
        200,
        '{"queryId":"q-1"\n,"columns":["ok","big","d","dt","ts","t","b","m","arr","n"]\n' +
          ',"metadata":["INT","BIGINT","VARDECIMAL(10, 2)","DATE","TIMESTAMP","TIME","BIT","MAP","BIGINT","VARCHAR(65535)"]\n' +
          ',"attemptedAutoLimit":10000\n,"rows":[\n{"ok":1,"big":9007199254740993,"d":12.50,"dt":1767312000000,"ts":1767348000123,' +
          '"t":36672000,"b":true,"m":{"a":1,"big":9007199254740993},"arr":[1,2],"n":null}\n]\n,"queryState":"COMPLETED"\n}',
      ),
  });
  try {
    const answer = await m.query({ ...fake.conn, defaultSchema: 'dfs.tmp' }, 'SELECT 1');
    assert.equal(answer.success, true, answer.error);
    assert.deepEqual(answer.data, [
      {
        ok: 1,
        big: '9007199254740993',
        d: '12.50',
        dt: '2026-01-02',
        ts: '2026-01-02 10:00:00.123',
        t: '10:11:12',
        b: true,
        m: '{"a":1,"big":9007199254740993}',
        arr: '[1,2]',
        n: null,
      },
    ]);
    assert.deepEqual(answer.fields.map((f) => f.dataTypeName).slice(0, 3), ['INT', 'BIGINT', 'VARDECIMAL(10, 2)']);
    const [sent] = fake.seen;
    assert.equal(sent.url, '/query.json');
    assert.equal(sent.body.queryType, 'SQL');
    assert.equal(sent.body.autoLimit, m.MAX_ROWS);
    assert.equal(sent.body.defaultSchema, 'dfs.tmp');
    assert.match(sent.body.query, /^\/\* rosetta-studio:[0-9a-f-]+ \*\/\nSELECT 1$/);
    assert.equal(sent.headers.authorization, undefined);
  } finally {
    await fake.close();
  }
});

test('a failed query: the error comes from its profile, positions as the user wrote them', async () => {
  let reads = 0;
  const fake = await start({
    'POST /query.json': (_entry, reply) => reply(200, '{"queryId":"q-9"\n,"queryState":"FAILED"\n}'),
    'GET /profiles/q-9.json': (_entry, reply) => {
      reads += 1;
      // The profile gets its error a moment after the answer.
      if (reads === 1) reply(200, { state: 0, query: 'x' });
      else {
        reply(200, {
          state: 4,
          error: "VALIDATION ERROR: From line 2, column 15 to line 2, column 22: Object 'nope' not found\n\n",
          verboseError: 'long text',
        });
      }
    },
  });
  try {
    const answer = await m.query(fake.conn, 'SELECT * FROM nope');
    assert.deepEqual(answer, {
      success: false,
      error: "VALIDATION ERROR: From line 1, column 15 to line 1, column 22: Object 'nope' not found",
    });
    assert.equal(reads, 2);
  } finally {
    await fake.close();
  }
});

test('an older Drillbit that answers errorMessage directly', async () => {
  const fake = await start({
    'POST /query.json': (_entry, reply) =>
      reply(500, { errorMessage: 'PARSE ERROR: Encountered "SELEC"\n\n[Error Id: 1-2-3 ]\n\n  (org.apache.calcite.sql.parser.SqlParseException) x\n    at a.b()' }),
  });
  try {
    const answer = await m.query(fake.conn, 'SELEC 1');
    assert.deepEqual(answer, { success: false, error: 'PARSE ERROR: Encountered "SELEC"' });
  } finally {
    await fake.close();
  }
});

test('cleanError drops the error id, the log hint and the Java stack', () => {
  assert.equal(
    m.cleanError('DATA READ ERROR: bad file\n\nFile /tmp/x.csv\n[Error Id: abc on host:31010]\nPlease, refer to logs for more information.\n\n  (java.io.IOException) boom\n    org.apache.drill.X.y():12'),
    'DATA READ ERROR: bad file\nFile /tmp/x.csv',
  );
  assert.equal(m.cleanError(''), 'The query failed');
});

test("the notebook cap goes to Drill's autoLimit and the wrapper comes off", async () => {
  assert.deepEqual(m.studioPaging('SELECT * FROM (\nSELECT a FROM t ORDER BY a;\n) AS rs_result LIMIT 5'), { sql: 'SELECT a FROM t ORDER BY a', cap: 5 });
  assert.deepEqual(m.studioPaging('SELECT 1'), { sql: 'SELECT 1', cap: null });
  const fake = await start({ 'POST /query.json': (_entry, reply) => reply(200, result(['a'], ['INT'], [{ a: 1 }])) });
  try {
    await m.query(fake.conn, 'SELECT * FROM (\nSELECT a FROM t ORDER BY a DESC\n) AS rs_result LIMIT 7');
    assert.equal(fake.seen[0].body.autoLimit, 7);
    assert.equal(sqlOf(fake.seen[0]), 'SELECT a FROM t ORDER BY a DESC');
  } finally {
    await fake.close();
  }
});

test('several statements run one by one; USE carries on to the next ones', async () => {
  const fake = await start({ 'POST /query.json': (_entry, reply) => reply(200, result(['n'], ['BIGINT'], [{ n: 8 }])) });
  try {
    const answer = await m.query(fake.conn, "USE `dfs`.`tmp`; -- a comment; here\nSELECT ';' AS s; SELECT count(*) n FROM flights;");
    assert.deepEqual(answer.data, [{ n: 8 }]);
    assert.deepEqual(fake.seen.map(sqlOf), ['USE `dfs`.`tmp`', "-- a comment; here\nSELECT ';' AS s", 'SELECT count(*) n FROM flights']);
    assert.equal(fake.seen[0].body.defaultSchema, undefined);
    assert.equal(fake.seen[2].body.defaultSchema, 'dfs.tmp');
  } finally {
    await fake.close();
  }
  assert.equal(m.usedSchema('use dfs.tmp'), 'dfs.tmp');
  assert.equal(m.usedSchema('SELECT 1'), null);
  assert.deepEqual(m.splitStatements('/* only */ ; -- nothing'), []);
});

test('repeated column names and an empty run', async () => {
  assert.deepEqual(m.uniqueNames(['a', 'a', '', 'a']), ['a', 'a_2', 'column3', 'a_3']);
  assert.deepEqual(await m.query({ host: 'h' }, ' -- nothing\n'), { success: true, data: [], fields: [], rowCount: 0 });
});

test('parseJsonKeepingNumbers keeps digits and reads NaN and Infinity', () => {
  const parsed = m.parseJsonKeepingNumbers('{"a":[1.50,-2e3,NaN,-Infinity],"b":"x\\"y"}');
  assert.equal(parsed.a[0].text, '1.50');
  assert.equal(parsed.a[1].text, '-2e3');
  assert.deepEqual(parsed.a.slice(2), ['NaN', '-Infinity']);
  assert.equal(parsed.b, 'x"y');
  assert.throws(() => m.parseJsonKeepingNumbers('<html>'), /did not answer with JSON/);
  assert.equal(m.toCell('FLOAT8', new m.RawNumber('1.25')), 1.25);
  assert.equal(m.toCell('BIGINT', new m.RawNumber('-9223372036854775808')), '-9223372036854775808');
  assert.equal(m.toCell('DATE', new m.RawNumber('-86400000')), '1969-12-31');
});

test('Stop finds the running query by its marker and cancels it', async () => {
  let held = null;
  let marker = null;
  const fake = await start({
    'POST /query.json': (entry, _reply, response) => {
      marker = /rosetta-studio:[0-9a-f-]+/.exec(entry.body.query)[0];
      held = response;
    },
    'GET /profiles/running.json': (_entry, reply) =>
      reply(200, {
        runningQueries: [
          { queryId: 'other', query: 'SELECT 2' },
          { queryId: 'q-7', query: `/* ${marker} */\nSELECT slow` },
        ],
      }),
    'GET /profiles/cancel/q-7': (entry, reply) => {
      assert.match(entry.headers.accept, /text\/plain/);
      reply(200, 'Cancelled query q-7 on locally running node.', { 'Content-Type': 'text/plain' });
      held.writeHead(200, { 'Content-Type': 'application/json' });
      held.end('{"queryId":"q-7"\n,"columns":["c"]\n,"metadata":["BIGINT"]\n,"rows":[]\n,"queryState":"CANCELED"\n}');
    },
  });
  try {
    let cancel;
    const running = m.query(fake.conn, 'SELECT slow', { onCancelable: (fn) => { cancel = fn; } });
    while (!held) await new Promise((resolve) => setTimeout(resolve, 5));
    await cancel();
    assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
    assert.ok(fake.seen.some((entry) => entry.url === '/profiles/cancel/q-7'));
    assert.ok(!fake.seen.some((entry) => entry.url === '/profiles/cancel/other'));
  } finally {
    await fake.close();
  }
});

test('Stop on an older Drillbit reads /profiles.json', async () => {
  const fake = await start({
    'GET /profiles.json': (_entry, reply) => reply(200, { runningQueries: [{ queryId: 'q-3', query: '/* rosetta-studio:abc */\nSELECT 1' }] }),
    'GET /profiles/cancel/q-3': (_entry, reply) => reply(200, 'Cancelled', { 'Content-Type': 'text/plain' }),
  });
  try {
    assert.equal(await m.cancelByMarker(fake.conn, 'rosetta-studio:abc'), true);
    assert.equal(await m.cancelByMarker(fake.conn, 'rosetta-studio:zzz'), false);
  } finally {
    await fake.close();
  }
});

test('basic sign-in sends Authorization: Basic', async () => {
  const fake = await start({ 'POST /query.json': (_entry, reply) => reply(200, result(['ok'], ['INT'], [{ ok: 1 }])) });
  try {
    assert.equal(await m.test({ ...fake.conn, authType: 'basic', username: 'ada', password: 'pw' }), true);
    assert.equal(fake.seen[0].headers.authorization, `Basic ${Buffer.from('ada:pw').toString('base64')}`);
  } finally {
    await fake.close();
  }
});

test('form sign-in logs in once, keeps the cookie and logs in again when it expires', async () => {
  let logins = 0;
  let valid = null;
  const fake = await start({
    'POST /j_security_check': (entry, reply) => {
      logins += 1;
      assert.equal(entry.body, 'j_username=ada&j_password=p%26w');
      valid = `Drill-Session-Id=s${logins}`;
      reply(303, '', { Location: `/;jsessionid=s${logins}`, 'Set-Cookie': `${valid}; Path=/; HttpOnly; SameSite=Strict` });
    },
    'POST /query.json': (entry, reply) => {
      if (entry.headers.cookie !== valid) reply(303, '', { Location: '/login' });
      else reply(200, result(['ok'], ['INT'], [{ ok: 1 }]));
    },
  });
  const conn = { ...fake.conn, authType: 'form', username: 'ada', password: 'p&w' };
  try {
    assert.equal(await m.test(conn), true);
    assert.equal(await m.test(conn), true);
    assert.equal(logins, 1);
    valid = 'Drill-Session-Id=expired';
    assert.equal(await m.test(conn), true);
    assert.equal(logins, 2);
  } finally {
    m.cookies.clear();
    await fake.close();
  }
});

test('a refused form login and a server that wants a sign-in give plain messages', async () => {
  const fake = await start({
    // Drill answers a refused login with its error page (200) and a cookie.
    'POST /j_security_check': (_entry, reply) =>
      reply(200, '<html>Invalid user</html>', { 'Content-Type': 'text/html', 'Set-Cookie': 'Drill-Session-Id=x; Path=/' }),
    'POST /query.json': (_entry, reply) => reply(303, '', { Location: '/login' }),
  });
  try {
    await assert.rejects(m.test({ ...fake.conn, authType: 'form', username: 'u', password: 'bad' }), /refused the sign-in/);
    await assert.rejects(m.test(fake.conn), /asks for a sign-in/);
  } finally {
    m.cookies.clear();
    await fake.close();
  }
});

test('the Data tree: views from INFORMATION_SCHEMA and readable files of the writable workspace', async () => {
  const probes = [];
  const fake = await start({
    'POST /query.json': (entry, reply) => {
      const sql = sqlOf(entry);
      if (/INFORMATION_SCHEMA\.`TABLES`/.test(sql)) {
        assert.match(sql, /NOT IN \('information_schema', 'sys'\)/);
        reply(200, result(['TABLE_SCHEMA', 'TABLE_NAME', 'TABLE_TYPE'], [], [{ TABLE_SCHEMA: 'dfs.tmp', TABLE_NAME: 'v', TABLE_TYPE: 'VIEW' }]));
      } else if (/INFORMATION_SCHEMA\.COLUMNS/.test(sql)) {
        reply(200, result(
          ['TABLE_SCHEMA', 'TABLE_NAME', 'COLUMN_NAME', 'ORDINAL_POSITION', 'IS_NULLABLE', 'DATA_TYPE', 'NUMERIC_PRECISION', 'NUMERIC_SCALE'],
          [],
          [
            { TABLE_SCHEMA: 'dfs.tmp', TABLE_NAME: 'v', COLUMN_NAME: 'id', ORDINAL_POSITION: 1, IS_NULLABLE: 'YES', DATA_TYPE: 'ANY', NUMERIC_PRECISION: null, NUMERIC_SCALE: null },
            { TABLE_SCHEMA: 'dfs.tmp', TABLE_NAME: 'v', COLUMN_NAME: 'fare', ORDINAL_POSITION: 2, IS_NULLABLE: 'NO', DATA_TYPE: 'DECIMAL', NUMERIC_PRECISION: 10, NUMERIC_SCALE: 2 },
          ],
        ));
      } else if (/INFORMATION_SCHEMA\.SCHEMATA/.test(sql)) {
        reply(200, result(['SCHEMA_NAME', 'TYPE', 'IS_MUTABLE'], [], [
          { SCHEMA_NAME: 'dfs.root', TYPE: 'file', IS_MUTABLE: 'NO' },
          { SCHEMA_NAME: 'dfs.tmp', TYPE: 'file', IS_MUTABLE: 'YES' },
          { SCHEMA_NAME: 'sys', TYPE: 'system-tables', IS_MUTABLE: 'NO' },
        ]));
      } else if (/INFORMATION_SCHEMA\.`FILES`/.test(sql)) {
        assert.match(sql, /SCHEMA_NAME IN \('dfs\.tmp'\)/);
        reply(200, result(['SCHEMA_NAME', 'FILE_NAME', 'IS_DIRECTORY'], [], [
          { SCHEMA_NAME: 'dfs.tmp', FILE_NAME: 'flights', IS_DIRECTORY: true },
          { SCHEMA_NAME: 'dfs.tmp', FILE_NAME: 'v.view.drill', IS_DIRECTORY: false },
          { SCHEMA_NAME: 'dfs.tmp', FILE_NAME: 'hsperfdata_drill', IS_DIRECTORY: true },
          { SCHEMA_NAME: 'dfs.tmp', FILE_NAME: '.hidden', IS_DIRECTORY: true },
          { SCHEMA_NAME: 'dfs.tmp', FILE_NAME: 'notes.bin', IS_DIRECTORY: false },
          { SCHEMA_NAME: 'dfs.tmp', FILE_NAME: 'orders.csvh', IS_DIRECTORY: false },
          { SCHEMA_NAME: 'dfs.tmp', FILE_NAME: 'junk', IS_DIRECTORY: true },
        ]));
      } else if (/LIMIT 0$/.test(sql)) {
        probes.push(sql);
        if (/junk/.test(sql)) reply(200, '{"queryId":"q-x","queryState":"FAILED","errorMessage":"no"}');
        else reply(200, result(['flight_id', 'carrier'], ['INT', 'VARCHAR'], []));
      } else reply(400, { errorMessage: `unexpected ${sql}` });
    },
  });
  try {
    const { tables } = await m.extractSchema(fake.conn);
    assert.deepEqual(tables.map((t) => [t.schema, t.name, t.type]), [
      ['dfs.tmp', 'v', 'VIEW'],
      ['dfs.tmp', 'flights', 'TABLE'],
      ['dfs.tmp', 'orders.csvh', 'TABLE'],
    ]);
    assert.deepEqual(tables[0].columns.map((c) => [c.name, c.typeName, c.nullable, c.precision, c.scale]), [
      ['id', 'ANY', true, 0, 0],
      ['fare', 'DECIMAL', false, 10, 2],
    ]);
    assert.deepEqual(tables[1].columns.map((c) => [c.name, c.typeName, c.ordinalPosition]), [['flight_id', 'INT', 1], ['carrier', 'VARCHAR', 2]]);
    assert.deepEqual(probes, [
      'SELECT * FROM `dfs`.`tmp`.`flights` LIMIT 0',
      'SELECT * FROM `dfs`.`tmp`.`orders.csvh` LIMIT 0',
      'SELECT * FROM `dfs`.`tmp`.`junk` LIMIT 0',
    ]);
  } finally {
    await fake.close();
  }
});

test('the workspaces whose files are listed: named ones, else the writable file workspaces', () => {
  const rows = [
    { name: 'dfs.tmp', type: 'file', mutable: true },
    { name: 'dfs.root', type: 'file', mutable: false },
    { name: 'mongo.db', type: 'mongo', mutable: true },
  ];
  assert.deepEqual(m.fileSchemasOf({}, rows), ['dfs.tmp']);
  assert.deepEqual(m.fileSchemasOf({ fileSchemas: 'dfs.data, dfs.root' }, rows), ['dfs.data', 'dfs.root']);
});

test('the schema picker and the server version', async () => {
  const fake = await start({
    'POST /query.json': (entry, reply) => {
      assert.equal(entry.body.defaultSchema, undefined);
      if (/sys\.version/.test(sqlOf(entry))) reply(200, result(['version'], ['VARCHAR'], [{ version: '1.22.0' }]));
      else {
        reply(200, result(['SCHEMA_NAME', 'TYPE', 'IS_MUTABLE'], [], [
          { SCHEMA_NAME: 'cp.default', TYPE: 'file', IS_MUTABLE: 'NO' },
          { SCHEMA_NAME: 'dfs.tmp', TYPE: 'file', IS_MUTABLE: 'YES' },
          { SCHEMA_NAME: 'information_schema', TYPE: 'ischema', IS_MUTABLE: 'NO' },
          { SCHEMA_NAME: 'sys', TYPE: 'system-tables', IS_MUTABLE: 'NO' },
        ]));
      }
    },
  });
  try {
    assert.deepEqual(await m.listSchemas({ ...fake.conn, defaultSchema: 'nope' }), ['cp.default', 'dfs.tmp']);
    assert.equal(await m.serverVersion({ ...fake.conn, defaultSchema: 'nope' }), '1.22.0');
  } finally {
    await fake.close();
  }
});

test('nothing listening, HTTPS against plain HTTP: plain messages', async () => {
  await assert.rejects(m.test({ host: '127.0.0.1', port: 1 }), /Is Drill running/);
  assert.match(m.messageOf({ code: 'EPROTO', message: 'wrong version number' }), /does not speak HTTPS/);
  assert.match(m.messageOf({ message: 'self-signed certificate' }), /Trust the server certificate/);
});

test('the agent hint, sameTarget and nameHint', () => {
  assert.match(m.agentHint(), /Apache Drill/);
  assert.match(m.agentHint(), /dfs\.tmp/);
  assert.equal(m.sameTarget({ host: 'H', port: 8047 }, { host: 'h' }), true);
  assert.equal(m.sameTarget({ host: 'h', defaultSchema: 'dfs.tmp' }, { host: 'h' }), false);
  assert.equal(m.nameHint({ host: 'drill.local', defaultSchema: 'dfs.tmp' }), 'dfs.tmp');
});
