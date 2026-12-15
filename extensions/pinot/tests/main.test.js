const test = require('node:test');
const assert = require('node:assert/strict');
const extension = require('../main.js');
const { start } = require('./fakePinot.js');

const m = extension.internals;
m.hooks.sleep = async () => {};
m.hooks.newId = () => 'studio-q1';

const table = (names, types, rows) => ({ resultTable: { dataSchema: { columnNames: names, columnDataTypes: types }, rows }, exceptions: [] });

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
  assert.equal(typeof handlers['pinot:list-tables'], 'function');
});

test('validate: hosts, ports and each sign-in', async () => {
  await assert.rejects(m.validate({}), /Host is required/);
  await assert.rejects(m.validate({ host: 'http://h' }), /host name only/);
  await assert.rejects(m.validate({ host: 'h', controllerHost: 'h/x' }), /Controller host/);
  await assert.rejects(m.validate({ host: 'h', port: 0 }), /Port/);
  await assert.rejects(m.validate({ host: 'h', controllerPort: 'x' }), /Controller port/);
  await assert.rejects(m.validate({ host: 'h', authType: 'basic' }), /User is required/);
  await assert.rejects(m.validate({ host: 'h', authType: 'basic', username: 'u' }), /Password is required/);
  await assert.rejects(m.validate({ host: 'h', authType: 'token' }), /token is required/);
  await m.validate({ host: 'h', authType: 'token', token: 't' });
});

test('the JDBC URL points at the Controller', () => {
  assert.equal(m.rosettaSupport.toJdbcUrl({ host: 'b', controllerHost: 'c', controllerPort: 9000 }), 'jdbc:pinot://c:9000?useMultistageEngine=true');
  assert.equal(m.rosettaSupport.toJdbcUrl({ host: 'b', https: true, multistage: false }), 'jdbc:pinot://b:9000?scheme=https&useMultistageEngine=false');
});

test('query: rows, exact LONG values, repeated names and the query options', async () => {
  const fake = await start({
    'POST /query/sql': (entry, reply) =>
      reply(200, '{"resultTable":{"dataSchema":{"columnNames":["big","small","d","bd","a","a","arr"],"columnDataTypes":["LONG","LONG","DOUBLE","BIG_DECIMAL","INT","INT","INT_ARRAY"]},"rows":[[9007199254740993,5,1.5,12.50,1,2,[1,2]]]},"exceptions":[]}'),
  });
  try {
    const result = await m.query({ ...fake.conn, authType: 'basic', username: 'u', password: 'p' }, 'SELECT 1');
    assert.equal(result.success, true);
    assert.deepEqual(result.data, [{ big: '9007199254740993', small: 5, d: 1.5, bd: '12.50', a: 1, a_2: 2, arr: '[1,2]' }]);
    assert.deepEqual(result.fields.map((f) => f.dataTypeName), ['LONG', 'LONG', 'DOUBLE', 'BIG_DECIMAL', 'INT', 'INT', 'INT_ARRAY']);
    const sent = fake.seen[0];
    assert.equal(sent.body.sql, 'SELECT 1\nLIMIT 10000');
    assert.equal(sent.body.queryOptions, 'useMultistageEngine=true;timeoutMs=120000;clientQueryId=studio-q1');
    assert.equal(sent.headers.authorization, `Basic ${Buffer.from('u:p').toString('base64')}`);
  } finally {
    await fake.close();
  }
});

test('query: the bearer token, the single-stage engine and a timeout', async () => {
  const fake = await start({ 'POST /query/sql': (entry, reply) => reply(200, table(['x'], ['INT'], [[1]])) });
  try {
    await m.query({ ...fake.conn, authType: 'token', token: 'abc', multistage: false, timeoutMs: 5000 }, 'SELECT x FROM t LIMIT 5');
    assert.equal(fake.seen[0].headers.authorization, 'Bearer abc');
    assert.equal(fake.seen[0].body.sql, 'SELECT x FROM t LIMIT 5');
    assert.match(fake.seen[0].body.queryOptions, /^useMultistageEngine=false;timeoutMs=5000;/);
  } finally {
    await fake.close();
  }
});

test('query: Pinot errors come back without Java class names', async () => {
  const fake = await start({
    'POST /query/sql': (entry, reply) =>
      reply(200, {
        exceptions: [{ errorCode: 710, message: "UnknownColumnError:\norg.apache.pinot.spi.exception.BadQueryRequestException: Unknown columnName 'nope' found in the query\n\tat org.apache.pinot.broker.X.y(X.java:1)" }],
      }),
  });
  try {
    const result = await m.query(fake.conn, 'SELECT nope FROM t');
    assert.deepEqual(result, { success: false, error: "Unknown columnName 'nope' found in the query" });
  } finally {
    await fake.close();
  }
});

test('cleanMessage keeps the Calcite position', () => {
  assert.equal(
    m.cleanMessage("QueryPlanningError:\nError composing query plan for 'SELECT nope FROM t': From line 1, column 8 to line 1, column 11: Column 'nope' not found in any table'"),
    "From line 1, column 8 to line 1, column 11: Column 'nope' not found in any table",
  );
});

test('the notebook wrapper is put on the query itself, and SET goes with the next statement', async () => {
  const fake = await start({ 'POST /query/sql': (entry, reply) => reply(200, table(['x'], ['INT'], [[1]])) });
  try {
    await m.query(fake.conn, 'SELECT * FROM (\nSELECT x FROM t ORDER BY x\n) AS rs_result LIMIT 50');
    assert.equal(fake.seen[0].body.sql, 'SELECT x FROM t ORDER BY x\nLIMIT 50');
    await m.query(fake.conn, 'SET timeoutMs = 5; SELECT x FROM t');
    assert.equal(fake.seen[1].body.sql, 'SET timeoutMs = 5;\nSELECT x FROM t\nLIMIT 10000');
    assert.equal(fake.seen.length, 2);
  } finally {
    await fake.close();
  }
});

test('the row cap leaves statements with a LIMIT, and a trailing comment cannot swallow it', () => {
  assert.equal(m.withRowCap('SELECT x FROM t LIMIT 3'), 'SELECT x FROM t LIMIT 3');
  assert.equal(m.withRowCap('SELECT x FROM t -- c'), 'SELECT x FROM t -- c\nLIMIT 10000');
  assert.equal(m.withRowCap("SELECT 'LIMIT' FROM t"), "SELECT 'LIMIT' FROM t\nLIMIT 10000");
});

test('Stop cancels the query on the Broker', async () => {
  let release;
  const fake = await start({
    'POST /query/sql': () => { /* never answers until released */ },
    'DELETE /clientQuery/*': (entry, reply) => { reply(200, 'ok'); if (release) release(); },
  });
  try {
    let stop;
    const running = m.query(fake.conn, 'SELECT x FROM t', { onCancelable: (fn) => { stop = fn; } });
    await new Promise((resolve) => setTimeout(resolve, 100));
    await stop();
    const result = await running;
    assert.deepEqual(result, { success: false, error: 'Query cancelled' });
    assert.ok(fake.seen.some((entry) => entry.method === 'DELETE' && entry.url === '/clientQuery/studio-q1'));
  } finally {
    fake.close();
  }
});

test('busy answers are retried', async () => {
  let calls = 0;
  const fake = await start({
    'POST /query/sql': (entry, reply) => { calls += 1; if (calls < 3) reply(503, 'busy'); else reply(200, table(['ok'], ['INT'], [[1]])); },
  });
  try {
    assert.equal(await m.test(fake.conn), true);
    assert.equal(calls, 3);
  } finally {
    await fake.close();
  }
});

test('a refused sign-in reads as such', async () => {
  const fake = await start({ 'POST /query/sql': (entry, reply) => reply(401, '') });
  try {
    await assert.rejects(m.test({ ...fake.conn, authType: 'basic', username: 'u', password: 'bad' }), /refused the sign-in/);
  } finally {
    await fake.close();
  }
});

test('extractSchema reads tables and schemas from the Controller', async () => {
  const fake = await start({
    'GET /tables': (entry, reply) => reply(200, { tables: ['orders', 'dim'] }),
    'GET /tables/orders/schema': (entry, reply) =>
      reply(200, {
        schemaName: 'orders',
        primaryKeyColumns: ['id'],
        dimensionFieldSpecs: [{ name: 'id', dataType: 'LONG', notNull: true }, { name: 'tags', dataType: 'STRING', singleValueField: false }],
        metricFieldSpecs: [{ name: 'amount', dataType: 'DOUBLE' }],
        dateTimeFieldSpecs: [{ name: 'ts', dataType: 'TIMESTAMP' }],
        complexFieldSpecs: [{ name: 'm', dataType: 'MAP' }],
      }),
    'GET /tables/dim/schema': (entry, reply) => reply(404, { code: 404, error: 'Schema not found' }),
  });
  try {
    const conn = { host: 'unused', port: 1, controllerHost: fake.conn.host, controllerPort: fake.conn.port };
    const { tables } = await m.extractSchema(conn);
    assert.deepEqual(tables.map((t) => t.name), ['dim', 'orders']);
    assert.deepEqual(tables[0].columns, []);
    const cols = tables[1].columns;
    assert.deepEqual(cols.map((c) => `${c.ordinalPosition}:${c.name}:${c.typeName}`), ['1:id:LONG', '2:tags:STRING_ARRAY', '3:amount:DOUBLE', '4:ts:TIMESTAMP', '5:m:MAP']);
    assert.equal(cols[0].primaryKey, true);
    assert.equal(cols[0].primaryKeySequenceId, 1);
    assert.equal(cols[0].nullable, false);
    assert.equal(cols[1].primaryKey, false);
    assert.equal(tables[1].schema, 'default');
  } finally {
    await fake.close();
  }
});

test('the table list comes through the ipc handler', async () => {
  const fake = await start({ 'GET /tables': (entry, reply) => reply(200, { tables: ['b', 'a'] }) });
  const handlers = {};
  extension.activate({ connections: { register() {} }, ipc: { handle: (name, fn) => { handlers[name] = fn; } }, log: { info() {} } });
  try {
    const conn = { host: fake.conn.host, controllerPort: fake.conn.port };
    assert.deepEqual(await handlers['pinot:list-tables'](null, conn), { ok: true, items: ['a', 'b'] });
    assert.equal((await handlers['pinot:list-tables'](null, { host: '127.0.0.1', controllerPort: 1 })).ok, false);
  } finally {
    await fake.close();
  }
});

test('sameTarget compares the Broker and the Controller', () => {
  assert.equal(m.sameTarget({ host: 'H', port: 8099 }, { host: 'h' }), true);
  assert.equal(m.sameTarget({ host: 'h', controllerPort: 9001 }, { host: 'h' }), false);
});
