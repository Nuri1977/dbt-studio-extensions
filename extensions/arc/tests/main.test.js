const test = require('node:test');
const assert = require('node:assert/strict');
const extension = require('../main.js');
const { start, answer } = require('./fakeArc.js');

const m = extension.internals;
m.hooks.sleep = async () => {};

// A fake POST /api/v1/query that answers DESCRIBE with `types` and anything
// else with `result`.
const queryHandler = (result, types) => (entry, reply) => {
  if (/^DESCRIBE /.test(entry.body.sql)) {
    if (!types) reply(500, { success: false, error: 'arrow query failed: Parser Error: cannot describe' });
    else reply(200, answer(['column_name', 'column_type', 'null', 'key', 'default', 'extra'], types.map(([n, t]) => [n, t, 'YES', null, null, null])));
  } else reply(200, typeof result === 'function' ? result(entry) : result);
};

test('no dbt and no Rosetta URL: only the connection and the database picker are registered', () => {
  assert.equal(m.descriptor.capabilities.dbt, false);
  assert.equal(m.descriptor.lineageDialect, 'duckdb');
  let registered;
  const handlers = {};
  extension.activate({
    connections: { register: (item) => { registered = item; } },
    ipc: { handle: (name, fn) => { handlers[name] = fn; } },
    log: { info() {} },
  });
  assert.equal(registered.integrations, undefined);
  assert.equal(typeof registered.query, 'function');
  assert.deepEqual(Object.keys(handlers), ['arc:list-databases']);
});

test('validate: host, port, the token and the database name', async () => {
  await assert.rejects(m.validate({}), /Host is required/);
  await assert.rejects(m.validate({ host: 'http://h', token: 't' }), /host name only/);
  await assert.rejects(m.validate({ host: 'h', port: 70000, token: 't' }), /Port/);
  await assert.rejects(m.validate({ host: 'h' }), /API token is required/);
  await assert.rejects(m.validate({ host: 'h', token: 't', database: 'a b' }), /Database names/);
  await m.validate({ host: 'h', token: 't', database: 'telemetry-1' });
  await m.validate({ host: 'h', authType: 'none' });
});

test('headers: Bearer token and the default database', () => {
  assert.deepEqual(m.headersOf({ token: ' abc ', database: 'telemetry' }), { Authorization: 'Bearer abc', 'x-arc-database': 'telemetry' });
  assert.deepEqual(m.headersOf({ authType: 'none', token: 'abc' }), {});
});

test('a query: exact BIGINT, dates, nested values, repeated names, types from DESCRIBE', async () => {
  const fake = await start({
    'POST /api/v1/query': queryHandler(
      '{"success":true,"columns":["id","id","t","d","arr","dec","n"],"data":[[9007199254740993,1,"2026-01-02T03:04:05Z","2026-01-02T00:00:00Z","[1,2]",10.50,null]],"row_count":1}',
      [['id', 'BIGINT'], ['id', 'INTEGER'], ['t', 'TIMESTAMP WITH TIME ZONE'], ['d', 'DATE'], ['arr', 'INTEGER[]'], ['dec', 'DECIMAL(5,2)'], ['n', 'VARCHAR']],
    ),
  });
  try {
    const result = await m.query({ ...fake.conn, database: 'telemetry' }, 'SELECT * FROM cpu ORDER BY time');
    assert.equal(result.success, true);
    assert.deepEqual(result.data, [{ id: '9007199254740993', id_2: 1, t: '2026-01-02T03:04:05Z', d: '2026-01-02', arr: '[1,2]', dec: 10.5, n: null }]);
    assert.deepEqual(result.fields.map((f) => f.dataTypeName), ['BIGINT', 'INTEGER', 'TIMESTAMP WITH TIME ZONE', 'DATE', 'INTEGER[]', 'DECIMAL(5,2)', 'VARCHAR']);
    const sent = fake.seen.find((entry) => !/^DESCRIBE/.test(entry.body.sql));
    assert.equal(sent.headers.authorization, 'Bearer t0k');
    assert.equal(sent.headers['x-arc-database'], 'telemetry');
    // Without its own LIMIT a query gets one, on the query itself.
    assert.equal(sent.body.sql, `SELECT * FROM cpu ORDER BY time\nLIMIT ${m.MAX_ROWS}`);
    assert.ok(fake.seen.some((entry) => entry.body.sql === `DESCRIBE SELECT * FROM cpu ORDER BY time\nLIMIT ${m.MAX_ROWS}`));
  } finally {
    await fake.close();
  }
});

test('database.measurement with a default database: sent again without x-arc-database', async () => {
  const fake = await start({
    'POST /api/v1/query': (entry, reply) => {
      if (entry.headers['x-arc-database']) {
        reply(400, { success: false, error: 'Cross-database queries (db.table syntax) not allowed when x-arc-database header is set' });
      } else if (/^DESCRIBE /.test(entry.body.sql)) reply(200, answer(['column_name', 'column_type'], [['n', 'BIGINT']]));
      else reply(200, answer(['n'], [[2]]));
    },
  });
  try {
    const result = await m.query({ ...fake.conn, database: 'telemetry' }, 'SELECT count(*) AS n FROM "app"."requests"');
    assert.deepEqual(result.data, [{ n: 2 }]);
    assert.equal(fake.seen.filter((entry) => !entry.headers['x-arc-database']).length, 2);
  } finally {
    await fake.close();
  }
});

test('SHOW statements are not described: the types are guessed from the values', async () => {
  const fake = await start({
    'POST /api/v1/query': queryHandler(answer(['database', 'n', 'x', 'ok', 'at'], [['telemetry', 3, 1.5, true, '2026-01-02T00:00:00Z']])),
  });
  try {
    const result = await m.query(fake.conn, 'SHOW DATABASES');
    assert.deepEqual(result.fields.map((f) => f.dataTypeName), ['VARCHAR', 'BIGINT', 'DOUBLE', 'BOOLEAN', 'TIMESTAMP']);
    assert.equal(fake.seen.length, 1);
    assert.equal(fake.seen[0].body.sql, 'SHOW DATABASES');
  } finally {
    await fake.close();
  }
});

test('a script runs statement by statement (Arc takes one a request); the last result shows', async () => {
  const fake = await start({
    'POST /api/v1/query': queryHandler((entry) => answer(['v'], [[entry.body.sql.includes("'a;b'") ? 1 : 2]]), [['v', 'INTEGER']]),
  });
  try {
    const result = await m.query(fake.conn, "SELECT 'a;b' AS v LIMIT 1; -- note\nSELECT 2 AS v LIMIT 1;");
    assert.deepEqual(result.data, [{ v: 2 }]);
    const run = fake.seen.filter((entry) => !/^DESCRIBE/.test(entry.body.sql)).map((entry) => entry.body.sql);
    assert.deepEqual(run, ["SELECT 'a;b' AS v LIMIT 1", '-- note\nSELECT 2 AS v LIMIT 1']);
  } finally {
    await fake.close();
  }
});

test("Arc's error message is passed on without its wrapper; 401 names the token", async () => {
  const fake = await start({
    'POST /api/v1/query': (_entry, reply) =>
      reply(500, { success: false, columns: null, data: null, error: 'arrow query failed: Parser Error: syntax error at or near "SELEC"' }),
  });
  try {
    const result = await m.query(fake.conn, 'SELEC 1');
    assert.deepEqual(result, { success: false, error: 'Parser Error: syntax error at or near "SELEC"' });
  } finally {
    await fake.close();
  }
  assert.match(m.errorText({ status: 401, body: '{"error":"Invalid or expired token","success":false}' }), /HTTP 401: Invalid or expired token\): check the API token/);
  assert.equal(m.errorText({ status: 400, body: '{"success":false,"error":"Dangerous SQL operation not allowed"}' }), 'Dangerous SQL operation not allowed');
});

test('busy answers are retried', async () => {
  let calls = 0;
  const fake = await start({
    'POST /api/v1/query': (_entry, reply) => {
      calls += 1;
      if (calls === 1) reply(503, { error: 'not ready' });
      else reply(200, answer(['ok'], [[1]]));
    },
  });
  try {
    assert.equal(await m.test(fake.conn), true);
  } finally {
    await fake.close();
  }
});

test('the row caps: notebook wrapper on the query, the grid cap only without a LIMIT', () => {
  assert.equal(m.studioPaging('SELECT * FROM (\nSELECT a FROM t ORDER BY a\n) AS rs_result LIMIT 5'), 'SELECT a FROM t ORDER BY a\nLIMIT 5');
  const wrapped = 'SELECT * FROM (\nSELECT a FROM t LIMIT 3\n) AS rs_result LIMIT 5';
  assert.equal(m.studioPaging(wrapped), wrapped);
  assert.equal(m.capRows('SELECT a FROM t -- end'), `SELECT a FROM t -- end\nLIMIT ${m.MAX_ROWS}`);
  assert.equal(m.capRows('SELECT a FROM (SELECT a FROM t LIMIT 2) s'), `SELECT a FROM (SELECT a FROM t LIMIT 2) s\nLIMIT ${m.MAX_ROWS}`);
  assert.equal(m.capRows('SELECT a FROM t LIMIT 2'), 'SELECT a FROM t LIMIT 2');
  assert.equal(m.capRows('SHOW DATABASES'), 'SHOW DATABASES');
  assert.equal(m.firstWord('/* c */ -- d\n with x as (select 1) select * from x'), 'WITH');
});

test('Stop drops the running request at once', async () => {
  let held = false;
  const fake = await start({
    'POST /api/v1/query': () => {
      held = true;
    },
  });
  try {
    let cancel;
    const running = m.query(fake.conn, 'SELECT slow()', { onCancelable: (fn) => { cancel = fn; } });
    while (!held) await new Promise((resolve) => setTimeout(resolve, 5));
    await cancel();
    assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  } finally {
    await fake.close();
  }
});

test('the Data tree: databases are schemas, measurements tables, with their columns', async () => {
  const fake = await start({
    'GET /api/v1/databases': (_entry, reply) => reply(200, { databases: [{ name: 'telemetry', measurement_count: 2 }, { name: 'app' }], count: 2 }),
    'GET /api/v1/databases/telemetry/measurements': (_entry, reply) => reply(200, { database: 'telemetry', measurements: [{ name: 'mem' }, { name: 'cpu' }] }),
    'GET /api/v1/databases/app/measurements': (_entry, reply) => reply(200, { database: 'app', measurements: [{ name: 'requests' }] }),
    'GET /api/v1/databases/telemetry/measurements/cpu/schema': (_entry, reply) =>
      reply(200, { database: 'telemetry', measurement: 'cpu', fields: [{ name: 'time', type: 'TIMESTAMP WITH TIME ZONE' }, { name: 'usage', type: 'DECIMAL(10,2)' }] }),
    'GET /api/v1/databases/telemetry/measurements/mem/schema': (_entry, reply) =>
      reply(200, { database: 'telemetry', measurement: 'mem', fields: [{ name: 'time', type: 'TIMESTAMP WITH TIME ZONE' }, { name: 'free', type: 'BIGINT' }] }),
    // An older server without the schema endpoint: DESCRIBE.
    'POST /api/v1/query': (entry, reply) => {
      assert.equal(entry.body.sql, 'DESCRIBE SELECT * FROM "app"."requests"');
      reply(200, answer(['column_name', 'column_type'], [['time', 'TIMESTAMP WITH TIME ZONE'], ['path', 'VARCHAR']]));
    },
  });
  try {
    const { tables } = await m.extractSchema(fake.conn);
    assert.deepEqual(tables.map((t) => [t.schema, t.name, t.type]), [['app', 'requests', 'TABLE'], ['telemetry', 'cpu', 'TABLE'], ['telemetry', 'mem', 'TABLE']]);
    assert.deepEqual(
      tables[1].columns.map((c) => [c.name, c.typeName, c.ordinalPosition, c.nullable, c.precision, c.scale]),
      [['time', 'TIMESTAMP WITH TIME ZONE', 1, false, 0, 0], ['usage', 'DECIMAL(10,2)', 2, true, 10, 2]],
    );
    assert.deepEqual(tables[0].columns.map((c) => c.name), ['time', 'path']);
  } finally {
    await fake.close();
  }
});

test('the database picker; a server without /api/v1/databases answers SHOW DATABASES', async () => {
  const fake = await start({
    'POST /api/v1/query': (entry, reply) => {
      assert.equal(entry.body.sql, 'SHOW DATABASES');
      reply(200, answer(['database'], [['zeta'], ['alpha']]));
    },
  });
  try {
    assert.deepEqual(await m.listDatabases({ ...fake.conn, database: 'whatever' }), ['alpha', 'zeta']);
    // The picker lists every database, whatever the form's database says.
    assert.equal(fake.seen[0].headers['x-arc-database'], undefined);
  } finally {
    await fake.close();
  }
});

test('a wrong token in the Data tree is an error, not an empty tree', async () => {
  const fake = await start({
    'GET /api/v1/databases': (_entry, reply) => reply(401, { error: 'Invalid or expired token', success: false }),
  });
  try {
    await assert.rejects(m.extractSchema(fake.conn), /check the API token/);
  } finally {
    await fake.close();
  }
});

test('nothing listening: a plain message', async () => {
  await assert.rejects(m.test({ host: '127.0.0.1', port: 1, token: 't' }), /Is Arc running/);
});

test('the agent hint names Arc, DuckDB and the time column; sameTarget and nameHint', () => {
  assert.match(m.agentHint(), /Arc/);
  assert.match(m.agentHint(), /DuckDB/);
  assert.match(m.agentHint({ database: 'telemetry' }), /database telemetry/);
  assert.equal(m.sameTarget({ host: 'H', port: 8000 }, { host: 'h' }), true);
  assert.equal(m.sameTarget({ host: 'h', database: 'a' }, { host: 'h', database: 'b' }), false);
  assert.equal(m.nameHint({ host: 'h', database: 'telemetry' }), 'telemetry');
});
