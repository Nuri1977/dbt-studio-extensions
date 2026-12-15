const test = require('node:test');
const assert = require('node:assert/strict');
const extension = require('../main.js');
const { start } = require('./fakeKylin.js');

const m = extension.internals;
m.hooks.sleep = async () => {};

const login = { project: 'learn_kylin', username: 'ADMIN', password: 'secret' };
const answer = (data) => ({ code: '000', data, msg: '' });
const result = (metas, results) =>
  answer({ columnMetas: metas.map(([label, columnTypeName]) => ({ label, name: label, columnTypeName })), results, exceptionMessage: null, isException: false, queryId: 'q1' });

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
  assert.equal(typeof handlers['kylin:list-projects'], 'function');
});

test('validate: host, port, project and the login', async () => {
  await assert.rejects(m.validate({}), /Host is required/);
  await assert.rejects(m.validate({ host: 'https://h' }), /host name only/);
  await assert.rejects(m.validate({ host: 'h', port: 'x' }), /Port/);
  await assert.rejects(m.validate({ host: 'h' }), /Project is required/);
  await assert.rejects(m.validate({ host: 'h', project: 'p' }), /User is required/);
  await assert.rejects(m.validate({ host: 'h', project: 'p', username: 'u' }), /Password is required/);
  await m.validate({ host: 'h', ...login });
});

test('the JDBC URL names the project', () => {
  assert.equal(m.rosettaSupport.toJdbcUrl({ host: 'k', project: 'learn_kylin' }), 'jdbc:kylin://k:7070/learn_kylin');
  assert.equal(m.rosettaSupport.toJdbcUrl({ host: 'k', port: 443, project: 'p', https: true }), 'jdbc:kylin://k:443/p?ssl=true');
});

test('query: values from text, exact BIGINT and DECIMAL, repeated names, the request', async () => {
  const fake = await start({
    'POST /kylin/api/query': (entry, reply) =>
      reply(200, result(
        [['OK', 'INTEGER'], ['BIG', 'BIGINT'], ['D', 'DECIMAL'], ['DT', 'DATE'], ['A', 'INTEGER'], ['A', 'INTEGER'], ['B', 'BOOLEAN'], ['F', 'DOUBLE'], ['N', 'VARCHAR']],
        [['1', '9007199254740993', '12.50', '2026-01-02', '1', '2', 'true', '1.5', null]],
      )),
  });
  try {
    const out = await m.query({ ...fake.conn, ...login }, 'SELECT 1');
    assert.equal(out.success, true);
    assert.deepEqual(out.data, [{ OK: 1, BIG: '9007199254740993', D: '12.50', DT: '2026-01-02', A: 1, A_2: 2, B: true, F: 1.5, N: null }]);
    assert.deepEqual(out.fields.map((f) => f.name), ['OK', 'BIG', 'D', 'DT', 'A', 'A_2', 'B', 'F', 'N']);
    const sent = fake.seen[0];
    assert.deepEqual(sent.body, { sql: 'SELECT 1', project: 'learn_kylin', offset: 0, limit: 10000, acceptPartial: false });
    assert.equal(sent.headers.authorization, `Basic ${Buffer.from('ADMIN:secret').toString('base64')}`);
    assert.match(sent.headers.accept, /kylin-v4-public/);
  } finally {
    await fake.close();
  }
});

test('query: an exception message comes back without the SQL and class names', async () => {
  const fake = await start({
    'POST /kylin/api/query': (entry, reply) =>
      reply(200, answer({ columnMetas: null, results: null, isException: true, exceptionMessage: "From line 1, column 8 to line 1, column 11: Column 'NOPE' not found in any table\nwhile executing SQL: \"select nope from t\"" })),
  });
  try {
    const out = await m.query({ ...fake.conn, ...login }, 'select nope from t');
    assert.deepEqual(out, { success: false, error: "From line 1, column 8 to line 1, column 11: Column 'NOPE' not found in any table" });
  } finally {
    await fake.close();
  }
});

test('cleanMessage drops Java class names and Gluten tags', () => {
  assert.equal(m.cleanMessage('org.apache.kylin.common.exception.KylinException: Table SSB.T is not an internal table.\n\tat a.b.C.d(C.java:1)'), 'Table SSB.T is not an internal table.');
  assert.equal(m.cleanMessage('[GLUTEN Exception] Table SSB.T is not an internal table.'), 'Table SSB.T is not an internal table.');
});

test('a refused login and an error code read as such', async () => {
  const fake = await start({
    'POST /kylin/api/query': (entry, reply) => reply(401, { code: '999', data: null, msg: 'Invalid username or password.' }),
    'GET /kylin/api/projects?page_offset=0&page_size=1000': (entry, reply) => reply(200, { code: '999', data: null, msg: 'Access denied.' }),
  });
  try {
    await assert.rejects(m.test({ ...fake.conn, ...login, password: 'bad' }), /Invalid username or password/);
    await assert.rejects(m.listProjects({ ...fake.conn, ...login }), /Access denied/);
  } finally {
    await fake.close();
  }
});

test('the notebook wrapper is put on the query itself; a script runs statement by statement', async () => {
  const fake = await start({ 'POST /kylin/api/query': (entry, reply) => reply(200, result([['X', 'INTEGER']], [['1']])) });
  try {
    await m.query({ ...fake.conn, ...login }, 'SELECT * FROM (\nSELECT x FROM t ORDER BY x\n) AS rs_result LIMIT 50');
    assert.equal(fake.seen[0].body.sql, 'SELECT x FROM t ORDER BY x\nLIMIT 50');
    await m.query({ ...fake.conn, ...login }, "SELECT 1; SELECT ';' AS s");
    assert.deepEqual(fake.seen.slice(1).map((e) => e.body.sql), ['SELECT 1', "SELECT ';' AS s"]);
  } finally {
    await fake.close();
  }
});

test('Stop drops the request', async () => {
  const fake = await start({ 'POST /kylin/api/query': () => { /* never answers */ } });
  try {
    let stop;
    const running = m.query({ ...fake.conn, ...login }, 'SELECT 1', { onCancelable: (fn) => { stop = fn; } });
    await new Promise((resolve) => setTimeout(resolve, 100));
    await stop();
    assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  } finally {
    fake.close();
  }
});

test('busy answers are retried', async () => {
  let calls = 0;
  const fake = await start({
    'POST /kylin/api/query': (entry, reply) => { calls += 1; if (calls < 3) reply(503, 'busy'); else reply(200, result([['EXPR$0', 'INTEGER']], [['1']])); },
  });
  try {
    assert.equal(await m.test({ ...fake.conn, ...login }), true);
    assert.equal(calls, 3);
  } finally {
    await fake.close();
  }
});

test('extractSchema reads tables and columns as the JDBC driver does, with model keys', async () => {
  const fake = await start({
    'GET /kylin/api/query/tables_and_columns?project=learn_kylin': (entry, reply) =>
      reply(200, answer([
        { table_SCHEM: 'SSB', table_NAME: 'PART', table_TYPE: 'TABLE', columns: [
          { column_NAME: 'P_NAME', type_NAME: 'VARCHAR', ordinal_POSITION: 2, column_SIZE: -1, decimal_DIGITS: 0, nullable: 1, type: [] },
          { column_NAME: 'P_PARTKEY', type_NAME: 'INTEGER', ordinal_POSITION: 1, column_SIZE: -1, decimal_DIGITS: 0, nullable: 0, type: ['PK'] },
          { column_NAME: 'P_PRICE', type_NAME: 'DECIMAL', ordinal_POSITION: 3, column_SIZE: 15, decimal_DIGITS: 2, nullable: 1, type: [] },
        ] },
        { table_SCHEM: 'SSB', table_NAME: 'CUSTOMER', columns: [] },
      ])),
  });
  try {
    const { tables } = await m.extractSchema({ ...fake.conn, ...login });
    assert.deepEqual(tables.map((t) => `${t.schema}.${t.name}`), ['SSB.CUSTOMER', 'SSB.PART']);
    const cols = tables[1].columns;
    assert.deepEqual(cols.map((c) => `${c.ordinalPosition}:${c.name}:${c.typeName}`), ['1:P_PARTKEY:INTEGER', '2:P_NAME:VARCHAR', '3:P_PRICE:DECIMAL']);
    assert.equal(cols[0].primaryKey, true);
    assert.equal(cols[0].primaryKeySequenceId, 1);
    assert.equal(cols[0].nullable, false);
    assert.equal(cols[2].precision, 15);
    assert.equal(cols[2].scale, 2);
  } finally {
    await fake.close();
  }
});

test('the project list comes through the ipc handler', async () => {
  const fake = await start({
    'GET /kylin/api/projects?page_offset=0&page_size=1000': (entry, reply) => reply(200, answer({ value: [{ name: 'b' }, { name: 'a' }], total_size: 2 })),
  });
  const handlers = {};
  extension.activate({ connections: { register() {} }, ipc: { handle: (name, fn) => { handlers[name] = fn; } }, log: { info() {} } });
  try {
    assert.deepEqual(await handlers['kylin:list-projects'](null, { ...fake.conn, username: 'u', password: 'p' }), { ok: true, items: ['a', 'b'] });
    assert.equal((await handlers['kylin:list-projects'](null, { host: '127.0.0.1', port: 1 })).ok, false);
  } finally {
    await fake.close();
  }
});

test('sameTarget compares host, port and project', () => {
  assert.equal(m.sameTarget({ host: 'K', project: 'p' }, { host: 'k', port: 7070, project: 'p' }), true);
  assert.equal(m.sameTarget({ host: 'k', project: 'p' }, { host: 'k', project: 'q' }), false);
});
