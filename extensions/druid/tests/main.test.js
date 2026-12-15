const test = require('node:test');
const assert = require('node:assert/strict');
const extension = require('../main.js');
const { start } = require('./fakeDruid.js');

const m = extension.internals;
m.hooks.sleep = async () => {};

const header = (names, druid, sql) => [names, druid, sql];

test('no dbt: the descriptor says so and no rosetta.dbt block is registered', () => {
  assert.equal(m.descriptor.capabilities.dbt, false);
  let registered;
  const handlers = {};
  extension.activate({
    connections: { register: (item) => { registered = item; } },
    ipc: { handle: (name, fn) => { handlers[name] = fn; } },
    log: { info() {} },
  });
  assert.deepEqual(Object.keys(registered.integrations), ['rosetta.rosetta-cli']);
  assert.equal(typeof handlers['druid:list-datasources'], 'function');
});

test('validate: host, port and the basic login', async () => {
  await assert.rejects(m.validate({}), /Host is required/);
  await assert.rejects(m.validate({ host: 'http://h' }), /host name only/);
  await assert.rejects(m.validate({ host: 'h', port: 70000 }), /Port/);
  await assert.rejects(m.validate({ host: 'h', authType: 'basic' }), /User is required/);
  await assert.rejects(m.validate({ host: 'h', authType: 'basic', username: 'u' }), /Password is required/);
  await m.validate({ host: 'h' });
});

test('the Avatica JDBC URL for the Rosetta CLI', () => {
  assert.equal(
    m.rosettaSupport.toJdbcUrl({ host: 'druid.local', port: 8888 }),
    'jdbc:avatica:remote:url=http://druid.local:8888/druid/v2/sql/avatica/;transparent_reconnection=true',
  );
  assert.match(m.rosettaSupport.toJdbcUrl({ host: 'h', port: 9088, https: true }), /url=https:\/\/h:9088\//);
});

test('a query: exact BIGINT, dates, arrays, repeated names, and the request it sends', async () => {
  const fake = await start({
    'POST /druid/v2/sql': (_entry, reply) =>
      reply(
        200,
        '[["id","id","d","dt","arr","n"],["LONG","LONG","DOUBLE","LONG","ARRAY<LONG>","STRING"],' +
          '["BIGINT","BIGINT","DOUBLE","DATE","ARRAY","VARCHAR"],' +
          '[9007199254740993,1,12.5,"2026-01-02T00:00:00.000Z",[1,2],null]]',
      ),
  });
  try {
    const result = await m.query({ ...fake.conn, authType: 'basic', username: 'u', password: 'p', timeZone: 'Europe/Skopje' }, 'SELECT 1');
    assert.equal(result.success, true);
    assert.deepEqual(result.data, [{ id: '9007199254740993', id_2: 1, d: 12.5, dt: '2026-01-02', arr: '[1,2]', n: null }]);
    assert.deepEqual(result.fields.map((f) => f.dataTypeName), ['BIGINT', 'BIGINT', 'DOUBLE', 'DATE', 'ARRAY', 'VARCHAR']);
    const [sent] = fake.seen;
    assert.equal(sent.headers.authorization, `Basic ${Buffer.from('u:p').toString('base64')}`);
    assert.equal(sent.body.resultFormat, 'array');
    assert.equal(sent.body.context.sqlTimeZone, 'Europe/Skopje');
    assert.equal(sent.body.context.sqlOuterLimit, 10000);
    assert.match(sent.body.context.sqlQueryId, /^studio-/);
  } finally {
    await fake.close();
  }
});

test("Druid's error message is passed on as it is", async () => {
  const fake = await start({
    'POST /druid/v2/sql': (_entry, reply) =>
      reply(400, { error: 'druidException', errorCode: 'invalidInput', errorMessage: "Column 'nope' not found in any table" }),
  });
  try {
    const result = await m.query(fake.conn, 'SELECT nope FROM t');
    assert.deepEqual(result, { success: false, error: "Column 'nope' not found in any table" });
  } finally {
    await fake.close();
  }
});

test('SET statements go with the statement after them; the notebook cap goes on the query', async () => {
  assert.deepEqual(m.groupStatements(m.splitStatements("SET a = 1; SET b = 'x;y'; SELECT 1; SELECT 2")), [
    { text: "SET a = 1;\nSET b = 'x;y';\nSELECT 1", kind: 'SELECT' },
    { text: 'SELECT 2', kind: 'SELECT' },
  ]);
  assert.equal(m.studioPaging('SELECT * FROM (\nSELECT a FROM t ORDER BY a\n) AS rs_result LIMIT 5'), 'SELECT a FROM t ORDER BY a\nLIMIT 5');
});

test('INSERT runs as an ingestion task and is followed to its end', async () => {
  let polls = 0;
  const fake = await start({
    'POST /druid/v2/sql/task': (_entry, reply) => reply(202, { taskId: 'query-1', state: 'RUNNING' }),
    'GET /druid/indexer/v1/task/query-1/status': (_entry, reply) => {
      polls += 1;
      reply(200, { status: { id: 'query-1', statusCode: polls < 3 ? 'RUNNING' : 'SUCCESS', duration: 1234 } });
    },
  });
  try {
    const result = await m.query(fake.conn, 'INSERT INTO t SELECT * FROM s PARTITIONED BY DAY');
    assert.deepEqual(result.data, [{ task_id: 'query-1', status: 'SUCCESS', duration_ms: 1234 }]);
    assert.equal(fake.seen[0].body.query, 'INSERT INTO t SELECT * FROM s PARTITIONED BY DAY');
  } finally {
    await fake.close();
  }
});

test('a failed ingestion task gives its message', async () => {
  const fake = await start({
    'POST /druid/v2/sql/task': (_entry, reply) =>
      reply(400, { taskId: 'x', state: 'FAILED', error: { error: 'druidException', errorMessage: 'Operation [INSERT] requires a PARTITIONED BY' } }),
  });
  try {
    const result = await m.query(fake.conn, 'INSERT INTO t SELECT 1');
    assert.deepEqual(result, { success: false, error: 'Operation [INSERT] requires a PARTITIONED BY' });
  } finally {
    await fake.close();
  }
});

test('Stop cancels the running query on the server', async () => {
  let held;
  const fake = await start({
    'POST /druid/v2/sql': (_entry, _reply, response) => {
      held = response;
    },
    'DELETE /druid/v2/sql/*': (_entry, reply) => {
      reply(202, '');
      held.writeHead(500, { 'Content-Type': 'application/json' });
      held.end(JSON.stringify({ error: 'Query cancelled', errorMessage: 'Query cancelled' }));
    },
  });
  try {
    let cancel;
    const running = m.query(fake.conn, 'SELECT slow()', { onCancelable: (fn) => { cancel = fn; } });
    while (!held) await new Promise((resolve) => setTimeout(resolve, 5));
    await cancel();
    assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
    const deleted = fake.seen.find((entry) => entry.method === 'DELETE');
    assert.equal(deleted.url, `/druid/v2/sql/${fake.seen[0].body.context.sqlQueryId}`);
  } finally {
    await fake.close();
  }
});

test('Stop shuts down a running ingestion task', async () => {
  const fake = await start({
    'POST /druid/v2/sql/task': (_entry, reply) => reply(202, { taskId: 'query-9', state: 'RUNNING' }),
    'GET /druid/indexer/v1/task/query-9/status': (_entry, reply) => reply(200, { status: { statusCode: 'RUNNING' } }),
    'POST /druid/indexer/v1/task/query-9/shutdown': (_entry, reply) => reply(200, { task: 'query-9' }),
  });
  const realSleep = m.hooks.sleep;
  m.hooks.sleep = () => new Promise((resolve) => setTimeout(resolve, 10));
  try {
    let cancel;
    const running = m.query(fake.conn, 'REPLACE INTO t OVERWRITE ALL SELECT 1 PARTITIONED BY DAY', { onCancelable: (fn) => { cancel = fn; } });
    while (!fake.seen.some((entry) => entry.method === 'GET')) await new Promise((resolve) => setTimeout(resolve, 5));
    await cancel();
    assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
    assert.ok(fake.seen.some((entry) => entry.url === '/druid/indexer/v1/task/query-9/shutdown'));
  } finally {
    m.hooks.sleep = realSleep;
    await fake.close();
  }
});

test('the Data tree: datasources with their columns, system schemas hidden', async () => {
  const fake = await start({
    'POST /druid/v2/sql': (entry, reply) => {
      if (/INFORMATION_SCHEMA\.TABLES/.test(entry.body.query)) {
        assert.match(entry.body.query, /NOT IN \('INFORMATION_SCHEMA', 'sys'\)/);
        reply(200, [
          ['TABLE_SCHEMA', 'TABLE_NAME', 'TABLE_TYPE'], ['STRING', 'STRING', 'STRING'], ['VARCHAR', 'VARCHAR', 'VARCHAR'],
          ['druid', 'orders', 'TABLE'], ['view', 'v', 'VIEW'],
        ]);
      } else {
        reply(200, [
          ['TABLE_SCHEMA', 'TABLE_NAME', 'COLUMN_NAME', 'ORDINAL_POSITION', 'IS_NULLABLE', 'DATA_TYPE', 'NUMERIC_PRECISION', 'NUMERIC_SCALE'],
          [], [],
          ['druid', 'orders', '__time', 1, 'NO', 'TIMESTAMP', null, null],
          ['druid', 'orders', 'amount', 2, 'YES', 'DOUBLE', 15, -2147483648],
        ]);
      }
    },
  });
  try {
    const { tables } = await m.extractSchema(fake.conn);
    assert.deepEqual(tables.map((t) => [t.schema, t.name, t.type]), [['druid', 'orders', 'TABLE'], ['view', 'v', 'VIEW']]);
    assert.deepEqual(
      tables[0].columns.map((c) => [c.name, c.typeName, c.ordinalPosition, c.nullable, c.scale]),
      [['__time', 'TIMESTAMP', 1, false, 0], ['amount', 'DOUBLE', 2, true, 0]],
    );
  } finally {
    await fake.close();
  }
});

test('nothing listening: a plain message', async () => {
  await assert.rejects(m.test({ host: '127.0.0.1', port: 1 }), /Is Druid running/);
});

test('the agent hint names Druid and __time', () => {
  assert.match(m.agentHint(), /Apache Druid/);
  assert.match(m.agentHint(), /__time/);
  assert.equal(m.sameTarget({ host: 'H', port: 8888 }, { host: 'h' }), true);
});
