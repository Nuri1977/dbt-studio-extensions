// The main half against a stand-in for node-postgres: what Studio is given,
// results, the row cap, Stop (cancel request, CANCEL_SESSION, closing),
// errors and the Data tree.
const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');

const extension = require('../main.js');
const {
  descriptor,
  toConfig,
  toSessionConfig,
  quoteIdent,
  validate,
  test: testConnection,
  query,
  extractSchema,
  listSchemas,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  typeLabel,
  uniqueNames,
  toCell,
  studioPaging,
  sendCancelRequest,
  columnsSql,
  keysSql,
  closeAllClients,
  clients,
  SYSTEM_SCHEMAS,
  CANCEL_REQUEST_CODE,
  setDriver,
} = extension.internals;

// ------------------------------------------------- a stand-in driver

// `answer(sql, values, client, options)` gives a pg result or throws. The
// statement 'WAIT' runs until it is cancelled: by stop(processID) (what the
// fake cancel server calls), or by CANCEL_SESSION(<session id>) when
// `sessionCancels` is on.
const makeDriver = (answer, behaviour = {}) => {
  const created = [];
  const running = new Map();
  let next = 100;
  class Client {
    constructor(config) {
      this.config = config;
      this.processID = (next += 1);
      this.secretKey = this.processID * 7;
      this.sessionId = this.processID + 1000;
      this.ended = false;
      this.statements = [];
      this.listeners = {};
      created.push(this);
    }
    on(event, fn) {
      this.listeners[event] = fn;
      return this;
    }
    async connect() {
      if (this.config.host === 'unreachable') {
        throw Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:5435'), { code: 'ECONNREFUSED', address: '10.0.0.1', port: 5435 });
      }
      if (this.config.password === 'wrong') throw new Error('Connection terminated unexpectedly');
    }
    query(textOrOptions, values) {
      const sql = typeof textOrOptions === 'string' ? textOrOptions : textOrOptions.text;
      this.statements.push(sql);
      if (sql === 'SELECT SESSION_ID() AS sid') return Promise.resolve({ rows: [{ sid: this.sessionId }], fields: [] });
      if (sql === 'WAIT') {
        return new Promise((_resolve, reject) => {
          running.set(this.processID, () =>
            reject(Object.assign(new Error('canceling statement due to user request'), { code: '57014' })),
          );
          running.set(`session:${this.sessionId}`, running.get(this.processID));
        });
      }
      if (/CANCEL_SESSION/.test(sql)) {
        if (behaviour.sessionCancels) {
          const stop = running.get(`session:${values[0]}`);
          if (stop) stop();
        }
        return Promise.resolve({ rows: [], fields: [] });
      }
      return new Promise((resolve, reject) =>
        setImmediate(() => {
          try {
            resolve(answer(sql, values, this, textOrOptions));
          } catch (error) {
            reject(error);
          }
        }),
      );
    }
    async end() {
      this.ended = true;
    }
  }
  const types = { getTypeParser: () => (value) => `parsed:${value}` };
  return { Client, types, created, running, stop: (pid) => running.get(pid) && running.get(pid)() };
};

// A local server that takes PostgreSQL cancel requests (16 bytes) and
// hands them to `onCancel(code, pid, key)`.
const cancelServer = (onCancel) =>
  new Promise((resolve) => {
    const server = net.createServer((socket) => {
      let data = Buffer.alloc(0);
      socket.on('data', (chunk) => {
        data = Buffer.concat([data, chunk]);
        if (data.length >= 16) {
          onCancel(data.readInt32BE(4), data.readInt32BE(8), data.readInt32BE(12), data.readInt32BE(0));
          socket.end();
        }
      });
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });

const conn = (extra) => ({
  type: 'h2',
  name: 'demo',
  host: 'h2.example.com',
  port: 5435,
  username: 'sa',
  password: 'secret',
  database: '~/demo',
  ...extra,
});

test.afterEach(async () => {
  await closeAllClients();
});

// ------------------------------------------------------- descriptor

test('describes H2 to Studio, without dbt', () => {
  assert.equal(descriptor.type, 'h2');
  assert.equal(descriptor.displayName, 'H2 Database');
  assert.deepEqual(descriptor.sql.rules, { quote: 'double', folding: 'lower', limit: 'limit' });
  assert.equal(descriptor.capabilities.dbt, false);
  assert.deepEqual(descriptor.aliases, ['h2database', 'h2db']);
  assert.deepEqual(SYSTEM_SCHEMAS, ['information_schema', 'pg_catalog']);
});

test('activate registers the connection without integrations, and the schema list', async () => {
  const registered = [];
  const handlers = {};
  const logged = [];
  extension.activate({
    connections: { register: (item) => registered.push(item) },
    ipc: { handle: (name, fn) => (handlers[name] = fn) },
    log: { info: (text) => logged.push(text) },
  });
  assert.equal(registered.length, 1);
  const item = registered[0];
  ['validate', 'test', 'query', 'extractSchema', 'sameTarget', 'nameHint', 'agentHint', 'dispose'].forEach((key) =>
    assert.equal(typeof item[key], 'function', key),
  );
  assert.deepEqual(item.integrations, {});
  assert.deepEqual(Object.keys(handlers), ['h2:list-schemas']);
  const answer = await handlers['h2:list-schemas']({}, {});
  assert.equal(answer.ok, false);
  assert.match(answer.error, /Host is required/);
  assert.deepEqual(logged, ['H2 connections are available']);
});

// --------------------------------------------------------- settings

test('client settings: defaults, no TLS, the schema set after sign-in', () => {
  assert.deepEqual(toConfig({ host: ' db ', database: '' }), {
    host: 'db',
    port: 5435,
    user: 'sa',
    password: '',
    database: '~/demo',
    ssl: false,
    application_name: 'Rosetta DBT Studio',
    connectionTimeoutMillis: 30000,
  });
  const config = toSessionConfig(conn({ schema: ' sales ', port: '15435', username: ' admin ' }));
  assert.equal(config.port, 15435);
  assert.equal(config.user, 'admin');
  assert.equal(config.database, '~/demo');
  assert.equal(config.schema, 'sales');
  assert.equal(quoteIdent('we"ird'), '"we""ird"');
});

test('validate: host, port, a path and not a JDBC URL', async () => {
  await validate(conn());
  await assert.rejects(validate(conn({ host: ' ' })), /Host is required/);
  await assert.rejects(validate(conn({ port: 'x' })), /Port must be/);
  await assert.rejects(validate(conn({ port: 70000 })), /Port must be/);
  await assert.rejects(validate(conn({ database: '' })), /Database is required/);
  await assert.rejects(validate(conn({ database: 'jdbc:h2:tcp://h/~/demo' })), /not a JDBC URL/);
  await assert.rejects(validate(conn({ database: '~/demo;MODE=MySQL' })), /cannot hold settings/);
  await validate(conn({ port: '' }));
});

// ------------------------------------------------------------- test

test('Test Connection opens its own client, runs SELECT 1 and closes it', async () => {
  const fake = makeDriver(() => ({ rows: [{ ok: 1 }], fields: [] }));
  setDriver(fake);
  assert.equal(await testConnection(conn({ schema: 'sales' })), true);
  assert.equal(fake.created.length, 1);
  const [client] = fake.created;
  assert.deepEqual(client.statements, ['SET SCHEMA "sales"', 'SELECT 1 AS ok']);
  assert.equal(client.ended, true);
  assert.equal(client.config.schema, undefined);
  assert.equal(clients.size, 0);
});

test('Test Connection explains a dropped sign-in and a refused port', async () => {
  setDriver(makeDriver(() => ({ rows: [], fields: [] })));
  await assert.rejects(testConnection(conn({ password: 'wrong' })), (error) => {
    assert.match(error.message, /closed the connection while signing in/);
    assert.match(error.message, /DATABASE_TO_LOWER=TRUE/);
    assert.match(error.message, /-baseDir/);
    return true;
  });
  await assert.rejects(testConnection(conn({ host: 'unreachable' })), /Nothing answers at 10\.0\.0\.1:5435.*-pg/);
});

// ------------------------------------------------------------ query

test('rows come back as objects with typed fields; dates and big numbers as text', async () => {
  const pgTypes = [];
  const fake = makeDriver((sql, _values, _client, options) => {
    pgTypes.push(options.types.getTypeParser(1082)('2026-01-02'), options.types.getTypeParser(20)('9007199254740993'));
    pgTypes.push(options.types.getTypeParser(23)('7'));
    assert.equal(options.rowMode, 'array');
    return {
      fields: [
        { name: 'flight_id', dataTypeID: 23 },
        { name: 'departs', dataTypeID: 1114 },
        { name: 'bin', dataTypeID: 17 },
        { name: 'tags', dataTypeID: 1007 },
      ],
      rows: [[1, '2026-12-01 08:00:00', Buffer.from([0xca, 0xfe]), [1, 2]]],
    };
  });
  setDriver(fake);
  const result = await query(conn(), 'SELECT * FROM flights', {});
  assert.deepEqual(result, {
    success: true,
    data: [{ flight_id: 1, departs: '2026-12-01 08:00:00', bin: '\\xcafe', tags: '[1,2]' }],
    fields: [
      { name: 'flight_id', type: 23 },
      { name: 'departs', type: 1114 },
      { name: 'bin', type: 17 },
      { name: 'tags', type: 1007 },
    ],
    rowCount: 1,
  });
  assert.deepEqual(pgTypes, ['2026-01-02', '9007199254740993', 'parsed:7']);
});

test('one client per settings, with its H2 session id, reused by later queries', async () => {
  const fake = makeDriver(() => ({ fields: [{ name: 'one', dataTypeID: 23 }], rows: [[1]] }));
  setDriver(fake);
  await query(conn(), 'SELECT 1 AS one', {});
  await query(conn(), 'SELECT 1 AS one', {});
  assert.equal(fake.created.length, 1);
  assert.deepEqual(fake.created[0].statements, ['SELECT SESSION_ID() AS sid', 'SELECT 1 AS one', 'SELECT 1 AS one']);
  await query(conn({ schema: 'sales' }), 'SELECT 1 AS one', {});
  assert.equal(fake.created.length, 2);
  assert.equal(fake.created[1].statements[0], 'SET SCHEMA "sales"');
});

test('several statements: the last result is shown; a statement without rows gives a count', async () => {
  setDriver(
    makeDriver((sql) => {
      if (/^INSERT/.test(sql)) return { fields: [], rows: [], rowCount: 3 };
      return [
        { fields: [], rows: [], rowCount: 0 },
        { fields: [{ name: 'two', dataTypeID: 23 }], rows: [[2]] },
      ];
    }),
  );
  assert.deepEqual(await query(conn(), 'CREATE TABLE t(a INT); SELECT 2 AS two', {}), {
    success: true,
    data: [{ two: 2 }],
    fields: [{ name: 'two', type: 23 }],
    rowCount: 1,
  });
  assert.deepEqual(await query(conn(), 'INSERT INTO t VALUES (1),(2),(3)', {}), { success: true, data: [], fields: [], rowCount: 3 });
});

test('repeated column names get a suffix', async () => {
  assert.deepEqual(uniqueNames([{ name: 'a' }, { name: 'a' }, {}]), ['a', 'a_2', 'column3']);
  setDriver(makeDriver(() => ({ fields: [{ name: 'a', dataTypeID: 23 }, { name: 'a', dataTypeID: 23 }], rows: [[1, 2]] })));
  const result = await query(conn(), 'SELECT 1 AS a, 2 AS a', {});
  assert.deepEqual(result.data, [{ a: 1, a_2: 2 }]);
});

test('an H2 error comes back as the result error', async () => {
  setDriver(
    makeDriver(() => {
      throw Object.assign(new Error('Table "nothing" not found; SQL statement:\nSELECT * FROM nothing [42102-232]'), { code: '42S02' });
    }),
  );
  const result = await query(conn(), 'SELECT * FROM nothing', {});
  assert.equal(result.success, false);
  assert.match(result.error, /Table "nothing" not found/);
});

test('notebook cells: the row cap goes onto the query itself', async () => {
  const seen = [];
  setDriver(makeDriver((sql) => (seen.push(sql), { fields: [{ name: 'x', dataTypeID: 23 }], rows: [] })));
  await query(conn(), 'SELECT * FROM (\nSELECT * FROM flights ORDER BY departs -- latest\n) AS rs_result LIMIT 500', {});
  assert.deepEqual(seen, ['SELECT * FROM flights ORDER BY departs -- latest\nLIMIT 500']);
});

test('studioPaging leaves queries alone that are not wrapped or already limited', () => {
  assert.equal(studioPaging('SELECT 1'), 'SELECT 1');
  assert.equal(studioPaging(null), null);
  const limited = 'SELECT * FROM (\nSELECT * FROM flights FETCH FIRST 3 ROWS ONLY\n) AS rs_result LIMIT 500';
  assert.equal(studioPaging(limited), limited);
  const inner = "SELECT * FROM (\nSELECT * FROM (SELECT * FROM t LIMIT 2) s WHERE note = 'limit'\n) AS rs_result LIMIT 10";
  assert.equal(studioPaging(inner), "SELECT * FROM (SELECT * FROM t LIMIT 2) s WHERE note = 'limit'\nLIMIT 10");
  assert.equal(studioPaging('SELECT * FROM (\nSELECT 1;\n) AS rs_result LIMIT 5'), 'SELECT 1\nLIMIT 5');
});

// ------------------------------------------------------------- Stop

test('the cancel request is 16 bytes: length, code, process id, secret key', async () => {
  const got = [];
  const server = await cancelServer((code, pid, key, length) => got.push({ code, pid, key, length }));
  try {
    const ok = await sendCancelRequest({ host: '127.0.0.1', port: server.address().port }, 42, -964200978);
    assert.equal(ok, true);
    assert.deepEqual(got, [{ code: CANCEL_REQUEST_CODE, pid: 42, key: -964200978, length: 16 }]);
    assert.equal(CANCEL_REQUEST_CODE, 80877102);
  } finally {
    server.close();
  }
});

test('Stop sends a cancel request for the running statement, and the client is kept', async () => {
  let fake = null;
  const server = await cancelServer((_code, pid) => fake.stop(pid));
  try {
    fake = makeDriver(() => ({ fields: [{ name: 'one', dataTypeID: 23 }], rows: [[1]] }));
    setDriver(fake);
    const c = conn({ host: '127.0.0.1', port: server.address().port });
    let cancel = null;
    const running = query(c, 'WAIT', { onCancelable: (fn) => (cancel = fn) }, { graceMs: 50 });
    while (!fake.running.size) await new Promise((resolve) => setImmediate(resolve));
    await cancel();
    assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
    assert.equal(fake.created.length, 1);
    assert.equal(fake.created[0].ended, false);
    assert.ok(!fake.created[0].statements.some((sql) => /CANCEL_SESSION/.test(sql)));
    assert.equal((await query(c, 'SELECT 1 AS one', {})).success, true);
    assert.equal(fake.created.length, 1);
  } finally {
    server.close();
  }
});

test('Stop falls back to CANCEL_SESSION from a second connection', async () => {
  const server = await cancelServer(() => {});
  try {
    const fake = makeDriver(() => ({ fields: [], rows: [] }), { sessionCancels: true });
    setDriver(fake);
    const c = conn({ host: '127.0.0.1', port: server.address().port, schema: 'sales' });
    let cancel = null;
    const running = query(c, 'WAIT', { onCancelable: (fn) => (cancel = fn) }, { graceMs: 30 });
    while (!fake.running.size) await new Promise((resolve) => setImmediate(resolve));
    await cancel();
    assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
    const [first, second] = fake.created;
    assert.deepEqual(second.statements, ['CALL CANCEL_SESSION($1)']);
    assert.equal(second.ended, true);
    assert.equal(first.ended, false);
    assert.equal(first.sessionId, 1000 + first.processID);
  } finally {
    server.close();
  }
});

test('Stop closes the connection when nothing else ends the statement', async () => {
  const server = await cancelServer(() => {});
  try {
    const fake = makeDriver(() => ({ fields: [{ name: 'one', dataTypeID: 23 }], rows: [[1]] }));
    setDriver(fake);
    const c = conn({ host: '127.0.0.1', port: server.address().port });
    let cancel = null;
    query(c, 'WAIT', { onCancelable: (fn) => (cancel = fn) }, { graceMs: 20 });
    while (!fake.running.size) await new Promise((resolve) => setImmediate(resolve));
    await cancel();
    assert.equal(fake.created[0].ended, true);
    assert.equal(clients.size, 0);
    await query(c, 'SELECT 1 AS one', {});
    assert.equal(fake.created.length, 3);
  } finally {
    server.close();
  }
});

test('a statement that ended on the server as cancelled (57014) says so', async () => {
  setDriver(
    makeDriver(() => {
      throw Object.assign(new Error('canceling statement due to user request'), { code: '57014' });
    }),
  );
  assert.deepEqual(await query(conn(), 'SELECT 1', {}), { success: false, error: 'Query cancelled' });
});

// ------------------------------------------------------ the Data tree

test('the Data tree: schemas, tables and views, types, keys and foreign keys', async () => {
  const fake = makeDriver((sql) => {
    if (/information_schema\.columns/.test(sql)) {
      return {
        rows: [
          { table_schema: 'public', table_name: 'flights', table_type: 'BASE TABLE', column_name: 'flight_id', ordinal_position: 1, data_type: 'integer', is_nullable: 'NO', column_default: null, is_identity: 'YES', character_maximum_length: null, numeric_precision: 32, numeric_scale: 0 },
          { table_schema: 'public', table_name: 'flights', table_type: 'BASE TABLE', column_name: 'carrier', ordinal_position: 2, data_type: 'character varying', is_nullable: 'NO', column_default: null, is_identity: 'NO', character_maximum_length: '3', numeric_precision: null, numeric_scale: null },
          { table_schema: 'public', table_name: 'flights', table_type: 'BASE TABLE', column_name: 'fare', ordinal_position: 3, data_type: 'numeric', is_nullable: 'YES', column_default: null, is_identity: 'NO', character_maximum_length: null, numeric_precision: 8, numeric_scale: 2 },
          { table_schema: 'sales', table_name: 'legs', table_type: 'BASE TABLE', column_name: 'flight_id', ordinal_position: 1, data_type: 'integer', is_nullable: 'YES', column_default: null, is_identity: 'NO', character_maximum_length: null, numeric_precision: 32, numeric_scale: 0 },
          { table_schema: 'sales', table_name: 'legs', table_type: 'BASE TABLE', column_name: 'tags', ordinal_position: 2, data_type: 'array', element_type: 'CHARACTER VARYING', is_nullable: 'YES', column_default: null, is_identity: 'NO' },
          { table_schema: 'public', table_name: 'delayed_flights', table_type: 'VIEW', column_name: 'carrier', ordinal_position: 1, data_type: 'character varying', is_nullable: 'YES', character_maximum_length: '3' },
        ],
      };
    }
    return {
      rows: [
        { table_schema: 'public', table_name: 'flights', column_name: 'flight_id', ordinal_position: 1, constraint_type: 'PRIMARY KEY', constraint_name: 'CONSTRAINT_D' },
        { table_schema: 'sales', table_name: 'legs', column_name: 'flight_id', ordinal_position: 1, constraint_type: 'FOREIGN KEY', constraint_name: 'FK_1', ref_schema: 'public', ref_table: 'flights', ref_column: 'flight_id' },
      ],
    };
  });
  setDriver(fake);
  const { tables } = await extractSchema(conn());
  assert.deepEqual(tables.map((t) => `${t.schema}.${t.name}:${t.type}`), ['public.flights:TABLE', 'sales.legs:TABLE', 'public.delayed_flights:VIEW']);
  const flights = tables[0];
  assert.deepEqual(flights.columns.map((c) => c.typeName), ['integer', 'character varying(3)', 'numeric(8,2)']);
  assert.equal(flights.columns[0].primaryKey, true);
  assert.equal(flights.columns[0].primaryKeySequenceId, 1);
  assert.equal(flights.columns[0].autoincrement, true);
  assert.equal(flights.columns[0].nullable, false);
  assert.equal(flights.columns[1].columnDisplaySize, 3);
  assert.equal(flights.columns[2].scale, 2);
  const legs = tables[1];
  assert.deepEqual(legs.columns[0].foreignKeys, [{ name: 'FK_1', schema: 'public', tableName: 'flights', columnName: 'flight_id', keySeq: 1 }]);
  assert.equal(legs.columns[1].typeName, 'character varying array');
});

test('the Data tree reads INFORMATION_SCHEMA without the system schemas', () => {
  for (const sql of [columnsSql(), keysSql()]) {
    assert.match(sql, /information_schema\./);
    assert.doesNotMatch(sql, /pg_catalog\.pg_/);
    assert.match(sql, /LOWER\([a-z._]+\) NOT IN \('information_schema', 'pg_catalog'\)/);
  }
  assert.match(columnsSql(), /element_types/);
});

test('type labels', () => {
  assert.equal(typeLabel({ data_type: 'CHARACTER VARYING', character_maximum_length: '20' }), 'character varying(20)');
  assert.equal(typeLabel({ data_type: 'character varying', character_maximum_length: '1000000000' }), 'character varying');
  assert.equal(typeLabel({ data_type: 'character large object', character_maximum_length: '1000' }), 'character large object');
  assert.equal(typeLabel({ data_type: 'binary varying', character_maximum_length: 4 }), 'binary varying(4)');
  assert.equal(typeLabel({ data_type: 'decimal', numeric_precision: 10, numeric_scale: null }), 'decimal(10,0)');
  assert.equal(typeLabel({ data_type: 'array', element_type: 'INTEGER' }), 'integer array');
  assert.equal(typeLabel({ data_type: 'timestamp with time zone' }), 'timestamp with time zone');
});

test('the schema list leaves out the system schemas', async () => {
  const fake = makeDriver((sql) => {
    assert.match(sql, /information_schema\.schemata/);
    return { rows: [{ schema_name: 'public' }, { schema_name: 'sales' }] };
  });
  setDriver(fake);
  assert.deepEqual(await listSchemas(conn({ schema: 'missing' })), ['public', 'sales']);
  // The list is read without the saved schema, which may not exist yet.
  assert.ok(!fake.created[0].statements.some((sql) => /SET SCHEMA/.test(sql)));
  assert.equal(fake.created[0].ended, true);
});

// ------------------------------------------------------------ others

test('sameTarget, nameHint and the agent hint', () => {
  assert.equal(sameTarget(conn(), conn({ host: 'H2.EXAMPLE.COM', name: 'other' })), true);
  assert.equal(sameTarget(conn(), conn({ database: './demo' })), false);
  assert.equal(sameTarget(conn(), conn({ port: 5436 })), false);
  assert.equal(nameHint(conn()), 'demo');
  assert.equal(nameHint(conn({ database: '/var/data/sales' })), 'sales');
  assert.equal(nameHint(conn({ database: 'C:\\data\\shop' })), 'shop');
  const hint = agentHint();
  assert.match(hint, /H2 Database 2\.x/);
  assert.match(hint, /information_schema/);
  assert.match(hint, /lower case/);
});

test('messages, values and an empty error', () => {
  assert.equal(messageOf(null), 'Unknown error');
  assert.match(messageOf({ code: 'ENOTFOUND', hostname: 'nowhere' }), /nowhere was not found/);
  assert.match(messageOf({ code: 'ECONNRESET', message: 'read ECONNRESET' }), /closed the connection/);
  assert.match(messageOf({ message: 'Column "a.x" not found; SQL statement:\nSELECT a.x FROM SYSTEM_RANGE(1, 3) a' }), /"X" \(quoted\)/);
  assert.equal(messageOf({ message: 'bad', detail: 'd', hint: 'h' }), 'bad\nDETAIL: d\nHINT: h');
  assert.equal(toCell(new Date('2026-01-02T00:00:00Z')), '2026-01-02T00:00:00.000Z');
  assert.equal(toCell({ a: 1 }), '{"a":1}');
  assert.equal(toCell(null), null);
  assert.equal(toCell('x'), 'x');
});

test('deactivate closes the open clients', async () => {
  const fake = makeDriver(() => ({ fields: [], rows: [] }));
  setDriver(fake);
  await query(conn(), 'SELECT 1', {});
  assert.equal(clients.size, 1);
  await extension.deactivate();
  assert.equal(clients.size, 0);
  assert.equal(fake.created[0].ended, true);
});
