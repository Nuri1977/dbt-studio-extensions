const test = require('node:test');
const assert = require('node:assert/strict');
const extension = require('../main.js');
const { start, rows, sqlOf } = require('./fakeMachbase.js');

const m = extension.internals;
m.hooks.sleep = async () => {};

const LOGIN = { authType: 'password', username: 'sys', password: 'manager' };

// A web login that hands out numbered tokens.
const loginHandler = (counter = { n: 0 }) => (entry, reply) => {
  if (entry.body.loginName === 'sys' && entry.body.password === 'manager') {
    counter.n += 1;
    reply(200, { success: true, accessToken: `jwt-${counter.n}`, refreshToken: 'r', reason: 'success' });
  } else {
    reply(404, { success: false, accessToken: '', reason: 'MACHCLI-ERR-2081, Invalid username/password.' });
  }
};

test.afterEach(() => m.logins.clear());

test('no dbt: the descriptor says so; the version channel is registered', () => {
  assert.equal(m.descriptor.capabilities.dbt, false);
  assert.deepEqual(m.descriptor.sql.rules, { quote: 'double', folding: 'upper', limit: 'limit' });
  let registered;
  const handlers = {};
  extension.activate({
    connections: { register: (item) => { registered = item; } },
    ipc: { handle: (name, fn) => { handlers[name] = fn; } },
    log: { info() {} },
  });
  assert.deepEqual(Object.keys(registered.integrations), ['rosetta.rosetta-cli']);
  assert.deepEqual(Object.keys(handlers), ['machbase:server-version']);
  assert.equal(typeof registered.agentHint(), 'string');
  assert.match(registered.agentHint(), /TAG tables/);
});

test('validate: host, ports, sign-in and the time zone', async () => {
  await assert.rejects(m.validate({}), /Host is required/);
  await assert.rejects(m.validate({ host: 'http://h' }), /host name only/);
  await assert.rejects(m.validate({ host: 'h', port: 70000, ...LOGIN }), /Port must be/);
  await assert.rejects(m.validate({ host: 'h', jdbcPort: 'x', ...LOGIN }), /JDBC port/);
  await assert.rejects(m.validate({ host: 'h' }), /User is required/);
  await assert.rejects(m.validate({ host: 'h', username: 'sys' }), /Password is required/);
  await assert.rejects(m.validate({ host: 'h', authType: 'token' }), /API token is required/);
  await assert.rejects(m.validate({ host: 'h', authType: 'none', timeZone: "UTC'; x" }), /Time zone/);
  await m.validate({ host: 'h', port: 5654, ...LOGIN, timeZone: 'Asia/Seoul' });
  await m.validate({ host: 'h', authType: 'token', token: 'abc' });
  await m.validate({ host: 'h', authType: 'none', timeZone: 'Local' });
});

test('the JDBC URL for the Rosetta CLI uses the native port', () => {
  assert.equal(m.rosettaSupport.toJdbcUrl({ host: 'mb.local', port: 5654 }), 'jdbc:machbase://mb.local:5656/mhdb');
  assert.equal(m.rosettaSupport.toJdbcUrl({ host: 'h', jdbcPort: 15656 }), 'jdbc:machbase://h:15656/mhdb');
});

test('a query with a password: login, the request it sends, typed values', async () => {
  const fake = await start({
    'POST /web/api/login': loginHandler(),
    'POST /web/api/query': (_entry, reply) =>
      reply(
        200,
        '{"data":{"columns":["NAME","TIME","VALUE","BIG","ULONG","J","A","A"],' +
          '"types":["string","datetime","double","int64","uint64","json","int32","int32"],' +
          '"rows":[["sensor.temp","2026-12-01 10:00:00.5",21.5,9007199254740993,null,"{\\"a\\":1}",1,2]]},' +
          '"success":true,"reason":"success","elapse":"1ms"}',
      ),
  });
  try {
    const answer = await m.query({ ...fake.conn, ...LOGIN, timeZone: 'Asia/Seoul' }, 'SELECT * FROM studio_demo');
    assert.equal(answer.success, true, answer.error);
    assert.deepEqual(answer.data, [
      {
        NAME: 'sensor.temp',
        TIME: '2026-12-01 10:00:00.5',
        VALUE: 21.5,
        BIG: '9007199254740993',
        ULONG: null,
        J: '{"a":1}',
        A: 1,
        A_2: 2,
      },
    ]);
    assert.deepEqual(answer.fields.map((f) => f.dataTypeName).slice(0, 4), ['string', 'datetime', 'double', 'int64']);
    const [loginCall, sent] = fake.seen;
    assert.equal(loginCall.url, '/web/api/login');
    assert.deepEqual(loginCall.body, { loginName: 'sys', password: 'manager' });
    assert.equal(sent.url, '/web/api/query');
    assert.equal(sent.headers.authorization, 'Bearer jwt-1');
    assert.equal(sent.body.timeformat, m.TIME_FORMAT);
    assert.equal(sent.body.tz, 'Asia/Seoul');
    assert.match(sent.body.q, /^SELECT \* FROM studio_demo\n\/\* rosetta-studio:[0-9a-f-]+ \*\/$/);
  } finally {
    await fake.close();
  }
});

test('the login token is reused, then renewed when the server answers 401', async () => {
  const counter = { n: 0 };
  let refuse = false;
  const fake = await start({
    'POST /web/api/login': loginHandler(counter),
    'POST /web/api/query': (entry, reply) => {
      if (refuse && entry.headers.authorization === 'Bearer jwt-1') reply(401, { success: false, reason: 'token is expired' });
      else reply(200, rows(['ok'], ['int32'], [[1]]));
    },
  });
  try {
    const conn = { ...fake.conn, ...LOGIN };
    assert.equal((await m.query(conn, 'SELECT 1 AS ok')).success, true);
    assert.equal((await m.query(conn, 'SELECT 1 AS ok')).success, true);
    assert.equal(counter.n, 1);
    refuse = true;
    const answer = await m.query(conn, 'SELECT 1 AS ok');
    assert.equal(answer.success, true, answer.error);
    assert.equal(counter.n, 2);
    // A token older than four minutes is not used.
    const realNow = m.hooks.now;
    m.hooks.now = () => realNow() + 5 * 60 * 1000;
    try {
      await m.query(conn, 'SELECT 1 AS ok');
      assert.equal(counter.n, 3);
    } finally {
      m.hooks.now = realNow;
    }
  } finally {
    await fake.close();
  }
});

test('a wrong password, a refused API token and a missing sign-in say so', async () => {
  const fake = await start({
    'POST /web/api/login': loginHandler(),
    'POST /db/query': (entry, reply) =>
      reply(401, { success: false, reason: entry.headers.authorization ? 'missing valid token' : 'missing authorization token' }),
  });
  try {
    const wrong = await m.query({ ...fake.conn, ...LOGIN, password: 'nope' }, 'SELECT 1');
    assert.equal(wrong.success, false);
    assert.equal(wrong.error, 'Machbase Neo refused the sign-in: Invalid username/password.');
    const token = await m.query({ ...fake.conn, authType: 'token', token: 'bad' }, 'SELECT 1');
    assert.match(token.error, /refused the API token.*missing valid token/);
    const none = await m.query({ ...fake.conn, authType: 'none' }, 'SELECT 1');
    assert.match(none.error, /asks for a sign-in/);
    await assert.rejects(m.test({ ...fake.conn, authType: 'none' }), /asks for a sign-in/);
  } finally {
    await fake.close();
  }
});

test('an API token goes to /db/query as a bearer token; no sign-in sends none', async () => {
  const fake = await start({ 'POST /db/query': (_entry, reply) => reply(200, rows(['ok'], ['int32'], [[1]])) });
  try {
    assert.equal(await m.test({ ...fake.conn, authType: 'token', token: ' tok-123 ' }), true);
    assert.equal(fake.seen[0].headers.authorization, 'Bearer tok-123');
    assert.equal(fake.seen[0].body.tz, 'UTC');
    assert.equal(sqlOf(fake.seen[0]), 'SELECT 1 AS ok');
    assert.equal(await m.test({ ...fake.conn, authType: 'none' }), true);
    assert.equal(fake.seen[1].headers.authorization, undefined);
  } finally {
    await fake.close();
  }
});

test('statements: split at semicolons, leading comments taken off, the last result shown', async () => {
  const fake = await start({
    'POST /db/query': (entry, reply) => {
      const sql = sqlOf(entry);
      if (/^INSERT/i.test(sql)) reply(200, { success: true, reason: '2 rows inserted from select.', elapse: '1ms' });
      else reply(200, rows(['N'], ['int64'], [[2]]));
    },
  });
  try {
    const answer = await m.query(
      { ...fake.conn, authType: 'none' },
      "-- copy\nINSERT INTO t SELECT * FROM s WHERE x = 'a;b';\n/* count */ SELECT count(*) AS n FROM t; -- done\n",
    );
    assert.equal(answer.success, true, answer.error);
    assert.deepEqual(answer.data, [{ N: 2 }]);
    assert.deepEqual(fake.seen.map(sqlOf), ["INSERT INTO t SELECT * FROM s WHERE x = 'a;b'", 'SELECT count(*) AS n FROM t']);
    const only = await m.query({ ...fake.conn, authType: 'none' }, 'INSERT INTO t SELECT * FROM s');
    assert.deepEqual(only, { success: true, data: [], fields: [], rowCount: 2 });
    assert.deepEqual(await m.query({ ...fake.conn, authType: 'none' }, '-- nothing\n'), { success: true, data: [], fields: [], rowCount: 0 });
  } finally {
    await fake.close();
  }
});

test('the helpers: comments, markers, row counts, errors, date-times', () => {
  assert.equal(m.stripLeadingComments('  -- a\n/* b */\n  SELECT 1 -- c'), 'SELECT 1 -- c');
  assert.equal(m.stripLeadingComments('/* only'), '');
  assert.deepEqual(m.splitStatements("SELECT ';' FROM t; ;  -- x\n"), ["SELECT ';' FROM t"]);
  assert.equal(m.withMarker('SELECT 1 -- note', 'rosetta-studio:x'), 'SELECT 1 -- note\n/* rosetta-studio:x */');
  assert.equal(m.rowCountOf('a row inserted.'), 1);
  assert.equal(m.rowCountOf('1,024 rows inserted from select.'), 1024);
  assert.equal(m.rowCountOf('no rows deleted.'), 0);
  assert.equal(m.rowCountOf('table created.'), 0);
  assert.equal(m.cleanError('MACHCLI-ERR-2056, Column name (NOPE) not found.'), 'Column name (NOPE) not found.');
  assert.equal(m.nanosText(1796119200000000000), '2026-12-01 10:00:00');
  assert.equal(m.nanosText('1796119200123456789'), '2026-12-01 10:00:00.123456789');
  assert.equal(m.toCell('datetime', 1796119200000000000), '2026-12-01 10:00:00');
  assert.equal(m.toCell('datetime', '2026-12-01 10:00:00'), '2026-12-01 10:00:00');
  assert.equal(m.toCell('json', { a: 1 }), '{"a":1}');
  assert.deepEqual(m.parseJson('{"a":9007199254740993,"b":12,"c":1.5,"d":-9007199254740995}'), {
    a: '9007199254740993',
    b: 12,
    c: 1.5,
    d: '-9007199254740995',
  });
  assert.equal(m.columnTypeName({ TYPE: 5, LENGTH: 80, FLAG: 134217728 }), 'VARCHAR(80) TAG NAME');
  assert.equal(m.columnTypeName({ TYPE: 6, FLAG: 16777216 }), 'DATETIME BASETIME');
  assert.equal(m.columnTypeName({ TYPE: 20, FLAG: 33554432 }), 'DOUBLE SUMMARIZED');
  assert.equal(m.columnTypeName({ TYPE: 5, LENGTH: 10, FLAG: 67108864 }), 'VARCHAR(10) METADATA');
  assert.equal(m.columnTypeName({ TYPE: 999, FLAG: 0 }), 'TYPE 999');
  assert.equal(m.schemaOf({ USER_NAME: 'SYS', DATABASE_NAME: 'MACHBASEDB' }), 'SYS');
  assert.equal(m.schemaOf({ USER_NAME: 'SYS', DATABASE_NAME: 'BACKUP1' }), 'BACKUP1.SYS');
  assert.match(m.messageOf({ code: 'ECONNREFUSED', address: 'h', port: 5654 }), /HTTP port \(5654\)/);
});

test('a failed statement gives Machbase\'s message without its code', async () => {
  const fake = await start({
    'POST /db/query': (_entry, reply) =>
      reply(500, { success: false, reason: 'MACHCLI-ERR-2025, Table NOPE does not exist.', elapse: '1ms' }),
  });
  try {
    const answer = await m.query({ ...fake.conn, authType: 'none' }, 'SELECT * FROM nope');
    assert.deepEqual(answer, { success: false, error: 'Table NOPE does not exist.' });
  } finally {
    await fake.close();
  }
});

test('Stop finds the statement in V$STMT and cancels its session', async () => {
  let release = null;
  let marker = null;
  const fake = await start({
    'POST /db/query': (entry, reply) => {
      const sql = String(entry.body.q);
      if (/FROM V\$STMT/.test(sql)) {
        reply(
          200,
          rows(
            ['SESS_ID', 'STATE', 'QUERY'],
            ['int32', 'string', 'string'],
            [
              [9, 'Fetch prepared', sql],
              [4, 'Prepared', `SELECT old\n/* ${marker} */`],
              [2, 'Fetch prepared', `SELECT slow\n/* ${marker} */`],
            ],
          ),
        );
      } else if (/^ALTER SYSTEM CANCEL SESSION/.test(sql)) {
        reply(200, { success: true, reason: 'session canceled.' });
        if (release) release();
      } else {
        marker = /\/\* (rosetta-studio:[^ ]+) \*\/$/.exec(sql)[1];
        release = () => reply(500, { success: false, reason: 'MACHCLI-ERR-3027, This statement has been canceled.' });
      }
    },
  });
  try {
    let cancel = null;
    const running = m.query({ ...fake.conn, authType: 'none' }, 'SELECT slow', { onCancelable: (fn) => { cancel = fn; } });
    while (!marker) await new Promise((resolve) => setTimeout(resolve, 5));
    await cancel();
    assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
    const sent = fake.seen.map((entry) => String(entry.body.q));
    assert.ok(sent.some((sql) => sql === 'ALTER SYSTEM CANCEL SESSION 2'), sent.join('\n'));
    // The statement that had already ended, and the lookup itself, are left alone.
    assert.ok(!sent.some((sql) => /CANCEL SESSION (4|9)/.test(sql)));
  } finally {
    await fake.close();
  }
});

test('a statement Machbase cancelled reads as cancelled', async () => {
  const fake = await start({
    'POST /db/query': (_entry, reply) =>
      reply(500, { success: false, reason: 'MACHCLI-ERR-3027, This statement has been canceled.' }),
  });
  try {
    assert.deepEqual(await m.query({ ...fake.conn, authType: 'none' }, 'SELECT 1'), { success: false, error: 'Query cancelled' });
  } finally {
    await fake.close();
  }
});

test('the Data tree: tables by owner and kind, hidden parts left out', async () => {
  const fake = await start({
    'POST /db/query': (entry, reply) => {
      const sql = sqlOf(entry);
      if (/FROM M\$SYS_TABLES/.test(sql)) {
        reply(
          200,
          rows(
            ['NAME', 'TYPE', 'ID', 'DATABASE_ID', 'DATABASE_NAME', 'USER_NAME'],
            ['string', 'int32', 'int64', 'int64', 'string', 'string'],
            [
              ['STUDIO_DEMO', 6, 16, 1, 'MACHBASEDB', 'SYS'],
              ['_NEO_STATZ', 8, 7, 1, 'MACHBASEDB', 'SYS'],
              ['SENSORS', 4, 20, 1, 'MACHBASEDB', 'SYS'],
              ['EVENTS', 8, 25, 1, 'MACHBASEDB', 'DEMO'],
              ['CACHE', 3, 30, 1, 'MACHBASEDB', 'DEMO'],
            ],
          ),
        );
      } else {
        reply(
          200,
          rows(
            ['DATABASE_ID', 'TABLE_ID', 'ID', 'NAME', 'TYPE', 'LENGTH', 'PRECISION', 'SCALE', 'FLAG'],
            ['int64', 'int64', 'int32', 'string', 'int32', 'int32', 'int32', 'int32', 'int32'],
            [
              [1, 16, 0, 'NAME', 5, 80, 80, 0, 134217728],
              [1, 16, 1, 'TIME', 6, 8, 0, 0, 16777216],
              [1, 16, 2, 'VALUE', 20, 8, 0, 0, 33554432],
              [1, 16, 65534, '_RID', 12, 8, 0, 0, 0],
              [1, 20, 0, 'ID', 8, 4, 0, 0, 4194304],
              [1, 20, 1, 'LOCATION', 5, 40, 40, 0, 0],
              [1, 25, 0, 'MSG', 49, 67108864, 0, 0, 0],
              [1, 7, 0, 'NAME', 5, 100, 0, 0, 0],
            ],
          ),
        );
      }
    },
  });
  try {
    const { tables } = await m.extractSchema({ ...fake.conn, authType: 'none' });
    assert.deepEqual(
      tables.map((t) => [t.schema, t.name, t.type, t.columns.map((c) => c.name).join(',')]),
      [
        ['SYS', 'STUDIO_DEMO', 'TAG TABLE', 'NAME,TIME,VALUE'],
        ['SYS', 'SENSORS', 'LOOKUP TABLE', 'ID,LOCATION'],
        ['DEMO', 'EVENTS', 'LOG TABLE', 'MSG'],
        ['DEMO', 'CACHE', 'VOLATILE TABLE', ''],
      ],
    );
    const [name, time, value] = tables[0].columns;
    assert.equal(name.typeName, 'VARCHAR(80) TAG NAME');
    assert.equal(name.primaryKey, true);
    assert.equal(name.nullable, false);
    assert.equal(name.columnDisplaySize, 80);
    assert.equal(time.typeName, 'DATETIME BASETIME');
    assert.equal(time.nullable, false);
    assert.equal(value.nullable, true);
    assert.equal(tables[1].columns[0].primaryKey, true);
    assert.equal(tables[2].columns[0].typeName, 'TEXT');
  } finally {
    await fake.close();
  }
});

test('the server version from V$VERSION', async () => {
  const fake = await start({
    'POST /db/query': (_entry, reply) =>
      reply(200, rows(['BINARY_SIGNATURE', 'EDITION'], ['string', 'string'], [['8.7.4.official-LINUX-X86-64-release-standard', 'STANDARD']])),
  });
  try {
    assert.equal(await m.serverVersion({ ...fake.conn, authType: 'none' }), '8.7.4 (standard edition)');
  } finally {
    await fake.close();
  }
});

test('sameTarget and nameHint', () => {
  const a = { host: 'H', port: 5654, ...LOGIN };
  assert.equal(m.sameTarget(a, { host: 'h', port: 5654, ...LOGIN, username: 'SYS' }), true);
  assert.equal(m.sameTarget(a, { host: 'h', port: 5654, ...LOGIN, username: 'demo' }), false);
  assert.equal(m.sameTarget(a, { host: 'h', port: 5655, ...LOGIN }), false);
  assert.equal(m.sameTarget({ host: 'h', authType: 'token', token: 'a' }, { host: 'h', authType: 'token', token: 'b' }), true);
  assert.equal(m.nameHint({ host: 'mb.local', name: 'x' }), 'mb.local');
});

test('an unknown time zone says how to fix it', async () => {
  const fake = await start({
    'POST /db/query': (_entry, reply) => reply(200, { success: false, reason: 'unknown time zone Asia/Seoul' }),
  });
  try {
    const answer = await m.query({ ...fake.conn, authType: 'none', timeZone: 'Asia/Seoul' }, 'SELECT 1');
    assert.equal(answer.success, false);
    assert.match(answer.error, /^unknown time zone Asia\/Seoul\. .*pick UTC or Local/);
  } finally {
    await fake.close();
  }
});
