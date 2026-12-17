// The main half against a stand-in for the mysql2 driver: what Studio is
// given, results, Stop through the process list, the Data tree and errors.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const extension = require('../main.js');
const {
  descriptor,
  toConfig,
  validate,
  query,
  extractSchema,
  listDatabases,
  sameTarget,
  nameHint,
  agentHint,
  uniqueNames,
  lastResult,
  roleOf,
  typeLabel,
  toCell,
  studioPaging,
  killStatement,
  closeAllClients,
  clients,
  messageOf,
  setDriver,
  SYSTEM_DATABASES,
} = extension.internals;

// ------------------------------------------------- a stand-in driver

// `answer(sql, options, connection)` gives [rows, fields] or throws. A
// statement 'WAIT' runs until KILL '<id>' names it (or its connection is
// destroyed). The process list is kept the way GreptimeDB keeps it: one
// row per running statement, with the client address of its connection.
const makeDriver = (answer, { processList = true } = {}) => {
  const created = [];
  const running = new Map(); // process id -> { client, stop }
  let nextThread = 100;
  let nextProcess = 1;
  const createConnection = (config) => {
    const connection = {
      config,
      threadId: (nextThread += 1),
      ended: false,
      destroyed: false,
      statements: [],
      listeners: {},
      on(event, fn) {
        connection.listeners[event] = fn;
        return connection;
      },
      connect(callback) {
        setImmediate(() => {
          if (config.host === 'unreachable') {
            callback(Object.assign(new Error('connect ECONNREFUSED unreachable:4002'), { code: 'ECONNREFUSED', fatal: true }));
          } else callback(null);
        });
      },
      query(options, callback) {
        connection.statements.push(options);
        const { sql } = options;
        const address = `mysql[10.0.0.9:${connection.threadId}]`;
        if (sql === 'WAIT') {
          const id = `10.0.0.5:4001/${(nextProcess += 1)}`;
          connection.current = () =>
            callback(Object.assign(new Error('(Cancelled): Stream has been cancelled'), { code: 'ER_QUERY_INTERRUPTED', errno: 1317 }));
          running.set(id, { client: address, stop: connection.current });
          connection.processId = id;
          return;
        }
        setImmediate(() => {
          if (/information_schema\.process_list/.test(sql) && !processList) {
            callback(Object.assign(new Error('Table not found: greptime.information_schema.process_list'), { errno: 1146 }));
            return;
          }
          const whoami = /query LIKE '%(studio-whoami-[0-9a-f]+)%'/.exec(sql);
          if (whoami) {
            callback(null, [{ client: address }], [{ name: 'client' }]);
            return;
          }
          if (/FROM information_schema\.process_list WHERE client = \?/.test(sql)) {
            const rows = Array.from(running.entries())
              .filter(([, item]) => item.client === options.values[0])
              .map(([id]) => ({ id }));
            callback(null, rows, [{ name: 'id' }]);
            return;
          }
          const kill = /^KILL '([^']+)'$/.exec(sql);
          if (kill) {
            const item = running.get(kill[1]);
            running.delete(kill[1]);
            if (item) item.stop();
            callback(null, { affectedRows: item ? 1 : 0 }, undefined);
            return;
          }
          try {
            const [rows, fields] = answer(sql, options, connection);
            callback(null, rows, fields);
          } catch (error) {
            callback(error);
          }
        });
      },
      end(callback) {
        connection.ended = true;
        if (callback) setImmediate(callback);
      },
      destroy() {
        connection.ended = true;
        connection.destroyed = true;
        // mysql2 ends a running query without an error when its connection
        // is destroyed.
        if (connection.current) {
          const done = connection.current;
          connection.current = null;
          if (connection.processId) running.delete(connection.processId);
          setImmediate(() => done.call(null));
        }
      },
    };
    created.push(connection);
    return connection;
  };
  return { createConnection, created, running, Types: { 5: 'DOUBLE', 15: 'VARCHAR', 253: 'VAR_STRING' } };
};

const field = (name, columnType = 253) => ({ name, columnType });

const conn = (extra) => ({
  type: 'greptimedb',
  name: 'metrics',
  host: 'db.example.com',
  port: 4002,
  username: 'analyst',
  password: 'secret',
  database: 'demo',
  ssl: false,
  trustServerCertificate: false,
  ...extra,
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 20));

test.afterEach(async () => {
  await closeAllClients();
});

// --------------------------------------------------------- activation

test('registers one connection without a dbt profile, and the database picker', async () => {
  const registered = [];
  const handlers = {};
  extension.activate({
    connections: { register: (connection) => registered.push(connection) },
    ipc: { handle: (channel, fn) => { handlers[channel] = fn; } },
    log: { info() {} },
  });
  assert.equal(registered.length, 1);
  const [connection] = registered;
  assert.equal(connection.descriptor.type, 'greptimedb');
  assert.equal(connection.descriptor.displayName, 'GreptimeDB');
  assert.equal(connection.descriptor.capabilities.dbt, false);
  assert.equal(connection.descriptor.lineageDialect, 'mysql');
  assert.deepEqual(connection.descriptor.sql.rules, { quote: 'backtick', folding: 'lower', limit: 'limit' });
  assert.deepEqual(connection.integrations, {});
  ['validate', 'test', 'query', 'extractSchema', 'sameTarget', 'nameHint', 'agentHint', 'dispose'].forEach(
    (name) => assert.equal(typeof connection[name], 'function', name),
  );

  setDriver(makeDriver(() => [[['public'], ['information_schema'], ['greptime_private'], ['demo']], [field('Database')]]));
  assert.deepEqual(await handlers['greptimedb:list-databases']({}, conn()), { ok: true, items: ['demo', 'public'] });
  assert.deepEqual(await handlers['greptimedb:list-databases']({}, conn({ host: '' })), { ok: false, error: 'Host is required' });
  assert.deepEqual(await handlers['greptimedb:list-databases']({}, undefined), { ok: false, error: 'Host is required' });
});

test('the bundled driver loads and has what the extension uses', () => {
  const mysql = require(path.join(__dirname, '..', 'vendor', 'mysql2.js'));
  assert.equal(typeof mysql.createConnection, 'function');
  const connection = mysql.createConnection({ ...toConfig(conn({ host: '127.0.0.1', port: 1 })) });
  ['connect', 'query', 'end', 'destroy', 'on'].forEach((name) => assert.equal(typeof connection[name], 'function', name));
  connection.on('error', () => {});
  connection.destroy();
});

// ----------------------------------------------------------- validate

test('validate asks for the host and a port in range; user and database may be empty', async () => {
  await validate(conn());
  await validate(conn({ port: '' }));
  await validate(conn({ username: '', password: '' }));
  await validate(conn({ database: '' }));
  await assert.rejects(validate(conn({ host: ' ' })), /Host is required/);
  await assert.rejects(validate(conn({ port: 0 })), /between 1 and 65535/);
  await assert.rejects(validate(conn({ port: 'abc' })), /between 1 and 65535/);
  await assert.rejects(validate(conn({ port: 70000 })), /between 1 and 65535/);
});

test('driver settings keep timestamps, decimals and big integers as text; public by default', () => {
  const config = toConfig(conn({ host: ' db.example.com ', username: ' analyst ' }));
  assert.equal(config.host, 'db.example.com');
  assert.equal(config.port, 4002);
  assert.equal(config.user, 'analyst');
  assert.equal(config.database, 'demo');
  assert.equal(config.dateStrings, true);
  assert.equal(config.bigNumberStrings, true);
  assert.equal(config.supportBigNumbers, true);
  assert.equal(config.decimalNumbers, false);
  assert.equal(config.multipleStatements, true);
  assert.equal(config.ssl, undefined);
  assert.equal(toConfig(conn({ database: '', port: '' })).database, 'public');
  assert.equal(toConfig(conn({ port: '' })).port, 4002);
  assert.equal(toConfig(conn({ username: undefined })).user, '');
  assert.deepEqual(toConfig(conn({ ssl: true })).ssl, { rejectUnauthorized: true });
  assert.deepEqual(toConfig(conn({ ssl: true, trustServerCertificate: true })).ssl, { rejectUnauthorized: false });
});

// ------------------------------------------------------------- queries

test('a result set comes back as rows, with repeated and unnamed columns kept', async () => {
  setDriver(
    makeDriver((sql) => {
      assert.equal(sql, 'SELECT host, ts, cpu_user, cpu_user FROM cpu_metrics');
      return [
        [['web-1', '2026-12-16 10:00:00.123', 21.5, 21.5], ['db-1', '2026-12-16 10:05:00', null, null]],
        [field('host'), field('ts', 7), field('cpu_user', 5), field('cpu_user', 5)],
      ];
    }),
  );
  const result = await query(conn(), 'SELECT host, ts, cpu_user, cpu_user FROM cpu_metrics', {});
  assert.equal(result.success, true);
  assert.equal(result.rowCount, 2);
  assert.deepEqual(result.fields, [
    { name: 'host', type: 253 },
    { name: 'ts', type: 7 },
    { name: 'cpu_user', type: 5 },
    { name: 'cpu_user_2', type: 5 },
  ]);
  assert.deepEqual(result.data[0], { host: 'web-1', ts: '2026-12-16 10:00:00.123', cpu_user: 21.5, cpu_user_2: 21.5 });
  assert.equal(result.data[1].cpu_user, null);
});

test('several statements show the last result; a command its affected rows', async () => {
  setDriver(
    makeDriver((sql) => {
      if (sql.startsWith('INSERT')) return [{ affectedRows: 8 }, undefined];
      return [
        [[{ fieldCount: 0, affectedRows: 0 }], [[2]]],
        [undefined, [field('b', 8)]],
      ];
    }),
  );
  const several = await query(conn(), 'CREATE DATABASE x; SELECT 2 AS b', {});
  assert.deepEqual(several.data, [{ b: 2 }]);
  const insert = await query(conn(), 'INSERT INTO cpu_metrics VALUES (1)', {});
  assert.deepEqual(insert, { success: true, data: [], fields: [], rowCount: 8 });
});

test('queries share one connection per setting; the test opens its own', async () => {
  const driver = makeDriver(() => [[[1]], [field('ok', 3)]]);
  setDriver(driver);
  await query(conn(), 'SELECT 1', {});
  await query(conn({ name: 'renamed' }), 'SELECT 2', {});
  assert.equal(driver.created.length, 1);
  assert.equal(clients.size, 1);
  await query(conn({ database: 'other' }), 'SELECT 3', {});
  assert.equal(driver.created.length, 2);

  setDriver(makeDriver(() => [[{ ok: 1 }], [field('ok', 3)]]));
  assert.equal(await extension.internals.test(conn()), true);

  await closeAllClients();
  assert.equal(clients.size, 0);
  assert.equal(driver.created[0].ended, true);
});

test('a connection the server drops is not reused', async () => {
  const driver = makeDriver(() => [[[1]], [field('a')]]);
  setDriver(driver);
  await query(conn(), 'SELECT 1', {});
  driver.created[0].listeners.end();
  assert.equal(clients.size, 0);
  await query(conn(), 'SELECT 1', {});
  assert.equal(driver.created.length, 2);
});

// ---------------------------------------------------------------- Stop

test("Stop finds the statement in the process list and sends KILL '<id>' from a second connection", async () => {
  const driver = makeDriver(() => [[[42]], [field('answer')]]);
  setDriver(driver);
  let cancel;
  const running = query(conn(), 'WAIT', { onCancelable: (fn) => { cancel = fn; } });
  await tick();
  assert.equal(typeof cancel, 'function');
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  const [first, killer] = driver.created;
  // The first connection learned its own client address once, by a tag.
  assert.match(first.statements[0].sql, /^SELECT client FROM information_schema\.process_list WHERE query LIKE '%studio-whoami-[0-9a-f]{12}%'$/);
  // GreptimeDB refuses a sign-in without a database.
  assert.equal(killer.config.database, 'demo');
  assert.equal(killer.statements[0].sql, 'SELECT id FROM information_schema.process_list WHERE client = ?');
  assert.deepEqual(killer.statements[0].values, [`mysql[10.0.0.9:${first.threadId}]`]);
  assert.equal(killer.statements[1].sql, `KILL '${first.processId}'`);
  assert.equal(first.destroyed, false);
  // The first connection stays for the next statement, and does not ask
  // who it is again.
  assert.equal((await query(conn(), 'SELECT 42', { onCancelable() {} })).data[0].answer, 42);
  assert.equal(driver.created.length, 2);
  assert.equal(first.statements.filter((s) => /studio-whoami/.test(s.sql)).length, 1);
});

test('without a process list, Stop closes the connection; the next query opens a new one', async () => {
  const driver = makeDriver(() => [[[1]], [field('a')]], { processList: false });
  setDriver(driver);
  let cancel;
  const running = query(conn(), 'WAIT', { onCancelable: (fn) => { cancel = fn; } });
  await tick();
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  assert.equal(driver.created[0].destroyed, true);
  assert.equal(clients.size, 0);
  assert.equal((await query(conn(), 'SELECT 1', {})).success, true);
  assert.equal(driver.created.length, 2);
});

test('a query without Stop does not look itself up', async () => {
  const driver = makeDriver(() => [[[1]], [field('a')]]);
  setDriver(driver);
  await query(conn(), 'SELECT 1', {});
  await query(conn(), 'SELECT 1');
  assert.deepEqual(driver.created[0].statements.map((s) => s.sql), ['SELECT 1', 'SELECT 1']);
});

test("KILL takes the process id as a quoted string; names are quoted with backticks", () => {
  assert.equal(extension.internals.quoteName('a`b'), '`a``b`');
  assert.equal(killStatement('10.0.0.5:4001/17'), "KILL '10.0.0.5:4001/17'");
  assert.equal(killStatement("a'b"), "KILL 'a''b'");
});

// -------------------------------------------------------------- errors

test("errors come back with GreptimeDB's message, network errors in plain words", async () => {
  setDriver(
    makeDriver(() => {
      throw Object.assign(new Error('(TableNotFound): Table not found: greptime.demo.nope'), {
        code: 'ER_NO_SUCH_TABLE',
        errno: 1146,
        sqlMessage: '(TableNotFound): Table not found: greptime.demo.nope',
      });
    }),
  );
  assert.deepEqual(await query(conn(), 'SELECT * FROM nope', {}), {
    success: false,
    error: '(TableNotFound): Table not found: greptime.demo.nope',
  });
  assert.equal(
    messageOf(Object.assign(new Error('x'), { code: 'ECONNREFUSED', address: '127.0.0.1', port: 4002 })),
    'Nothing answers at 127.0.0.1:4002. Is GreptimeDB running, with its MySQL port (4002 by default) open?',
  );
  assert.equal(messageOf(Object.assign(new Error('x'), { code: 'ENOTFOUND', hostname: 'nohost' })), 'The host nohost was not found');
  assert.equal(
    messageOf(Object.assign(new Error('Connection lost: The server closed the connection.'), { code: 'PROTOCOL_CONNECTION_LOST' }), conn({ port: 4000 })),
    "Port 4000 is GreptimeDB's HTTP port. Studio uses the MySQL protocol: 4002 by default.",
  );
  assert.match(
    messageOf(Object.assign(new Error('denied'), { errno: 1045, sqlMessage: 'Access denied for user analyst' }), conn()),
    /Check the user and password/,
  );
  assert.equal(messageOf(null), 'Unknown error');
  await assert.rejects(extension.internals.test(conn({ host: 'unreachable' })), /Nothing answers/);
});

// ------------------------------------------------------------ Data tree

const columnRow = (table, name, position, type, semantic, extra = {}) => ({
  TABLE_SCHEMA: 'demo',
  TABLE_NAME: table,
  COLUMN_NAME: name,
  ORDINAL_POSITION: String(position),
  DATA_TYPE: type,
  COLUMN_TYPE: type,
  IS_NULLABLE: semantic === 'TIMESTAMP' ? 'NO' : 'YES',
  COLUMN_KEY: semantic === 'TAG' ? 'PRI' : semantic === 'TIMESTAMP' ? 'TIME INDEX' : '',
  SEMANTIC_TYPE: semantic,
  NUMERIC_PRECISION: null,
  NUMERIC_SCALE: null,
  ...extra,
});

const schemaDriver = ({ keys = true } = {}) =>
  makeDriver((sql, options) => {
    if (/FROM information_schema\.tables/.test(sql)) {
      assert.deepEqual(options.values, SYSTEM_DATABASES);
      return [
        [
          // GreptimeDB sends information_schema's names in lower case.
          { table_schema: 'demo', table_name: 'cpu_metrics', table_type: 'BASE TABLE', engine: 'mito' },
          { table_schema: 'demo', table_name: 'host_peaks', table_type: 'VIEW', engine: null },
        ],
        [],
      ];
    }
    if (/FROM information_schema\.columns/.test(sql)) {
      return [
        [
          columnRow('cpu_metrics', 'host', 1, 'string', 'TAG'),
          columnRow('cpu_metrics', 'dc', 2, 'string', 'TAG'),
          columnRow('cpu_metrics', 'ts', 3, 'timestamp(3)', 'TIMESTAMP'),
          columnRow('cpu_metrics', 'cpu_user', 4, 'double', 'FIELD'),
        ],
        [],
      ];
    }
    if (/FROM information_schema\.key_column_usage/.test(sql)) {
      if (!keys) throw new Error('no key_column_usage');
      // The key order differs from the column order here.
      return [
        [
          { table_schema: 'demo', table_name: 'cpu_metrics', column_name: 'dc', ordinal_position: 1 },
          { table_schema: 'demo', table_name: 'cpu_metrics', column_name: 'host', ordinal_position: 2 },
        ],
        [],
      ];
    }
    // A view's columns are not in information_schema.columns.
    if (sql === 'SELECT * FROM `demo`.`host_peaks` LIMIT 0') return [[], [field('host', 15), field('peak', 5)]];
    throw new Error(`unexpected: ${sql}`);
  });

test('the Data tree marks the time index and the tags (the primary key), in key order', async () => {
  setDriver(schemaDriver());
  const { tables } = await extractSchema(conn());
  assert.deepEqual(tables.map((t) => [t.schema, t.name, t.type]), [
    ['demo', 'cpu_metrics', 'TABLE'],
    ['demo', 'host_peaks', 'VIEW'],
  ]);
  const [metrics, view] = tables;
  const byName = Object.fromEntries(metrics.columns.map((c) => [c.name, c]));
  assert.equal(byName.ts.typeName, 'timestamp(3) (time index)');
  assert.deepEqual(byName.ts.columnProperties, [{ key: 'role', value: 'time index' }]);
  assert.equal(byName.ts.nullable, false);
  assert.equal(byName.ts.primaryKey, false);
  assert.equal(byName.host.typeName, 'string (tag)');
  assert.equal(byName.host.primaryKey, true);
  assert.equal(byName.host.primaryKeySequenceId, 2);
  assert.equal(byName.dc.primaryKeySequenceId, 1);
  assert.equal(byName.cpu_user.typeName, 'double');
  assert.deepEqual(byName.cpu_user.columnProperties, [{ key: 'role', value: 'field' }]);
  assert.equal(byName.cpu_user.primaryKey, false);
  assert.equal(byName.cpu_user.nullable, true);
  // The view's columns come from an empty SELECT.
  assert.deepEqual(view.columns.map((c) => [c.name, c.typeName, c.ordinalPosition]), [['host', 'varchar', 1], ['peak', 'double', 2]]);
  assert.ok(view.columns.every((c) => !c.primaryKey && c.foreignKeys.length === 0));
});

test('the tags are numbered in column order when key_column_usage cannot be read', async () => {
  setDriver(schemaDriver({ keys: false }));
  const [metrics] = (await extractSchema(conn())).tables;
  assert.deepEqual(
    metrics.columns.map((c) => [c.name, c.primaryKeySequenceId]),
    [['host', 1], ['dc', 2], ['ts', 0], ['cpu_user', 0]],
  );
});

test('column roles and type labels', () => {
  assert.equal(roleOf({ SEMANTIC_TYPE: 'TIMESTAMP' }), 'time index');
  assert.equal(roleOf({ COLUMN_KEY: 'TIME INDEX' }), 'time index');
  assert.equal(roleOf({ SEMANTIC_TYPE: 'tag' }), 'tag');
  assert.equal(roleOf({ SEMANTIC_TYPE: 'FIELD' }), 'field');
  assert.equal(roleOf({}), 'field');
  assert.equal(typeLabel({ COLUMN_TYPE: 'timestamp(9)', SEMANTIC_TYPE: 'TIMESTAMP' }), 'timestamp(9) (time index)');
  assert.equal(typeLabel({ DATA_TYPE: 'string', SEMANTIC_TYPE: 'TAG' }), 'string (tag)');
  assert.equal(typeLabel({ COLUMN_TYPE: 'Float64', SEMANTIC_TYPE: 'FIELD' }), 'Float64');
});

test('the database picker signs in to the form\'s database (public when empty)', async () => {
  const driver = makeDriver(() => [[['b'], ['a'], ['information_schema'], ['greptime_private'], ['pg_catalog']], [field('Database')]]);
  setDriver(driver);
  assert.deepEqual(await listDatabases(conn({ database: '' })), ['a', 'b']);
  assert.equal(driver.created[0].config.database, 'public');
  assert.equal(driver.created[0].statements[0].sql, 'SHOW DATABASES');
  assert.equal(driver.created[0].ended, true);
  setDriver(makeDriver(() => [[], []]));
  await assert.rejects(listDatabases(conn({ host: 'unreachable' })), /Nothing answers/);
});

// ------------------------------------------------------------ helpers

test('helpers', () => {
  assert.deepEqual(uniqueNames([{ name: 'a' }, { name: 'a' }, { name: 'a' }, {}]), ['a', 'a_2', 'a_3', 'column4']);
  assert.deepEqual(lastResult([[1]], [field('a')]), { rows: [[1]], fields: [field('a')] });
  assert.equal(toCell(null), null);
  assert.equal(toCell(Buffer.from([1, 171])), '0x01AB');
  assert.equal(toCell({ a: 1 }), '{"a":1}');
  assert.equal(toCell(new Date('2024-01-01T00:00:00Z')), '2024-01-01T00:00:00.000Z');
  assert.equal(sameTarget(conn(), conn({ host: 'DB.example.com', port: '4002', name: 'x' })), true);
  assert.equal(sameTarget(conn({ database: '' }), conn({ database: 'public' })), true);
  assert.equal(sameTarget(conn(), conn({ database: 'other' })), false);
  assert.equal(sameTarget(conn(), conn({ port: 4003 })), false);
  assert.equal(nameHint(conn()), 'demo');
  assert.equal(nameHint(conn({ database: '' })), 'public');
  assert.equal(descriptor.sql.rules.quote, 'backtick');
});

test('the assistant hint explains the time index, range queries and TQL', () => {
  const hint = agentHint();
  assert.match(hint, /GreptimeDB/);
  assert.match(hint, /TIME INDEX/);
  assert.match(hint, /RANGE '10m'/);
  assert.match(hint, /ALIGN '5m' BY \(host\)/);
  assert.match(hint, /TQL EVAL/);
  assert.match(hint, /__field__/);
  assert.match(hint, /backticks/);
  assert.doesNotMatch(hint, /INTERVAL '5 minutes',/);
});

// ------------------------------------------------------------ notebooks

test("notebooks: Studio's row cap goes on the query itself, so ORDER BY holds", () => {
  const wrap = (q) => `SELECT * FROM (\n${q}\n) AS rs_result LIMIT 5`;
  assert.equal(studioPaging(wrap('SELECT a FROM t ORDER BY a DESC')), 'SELECT a FROM t ORDER BY a DESC\nLIMIT 5');
  assert.equal(studioPaging(wrap('SELECT a FROM t;  ')), 'SELECT a FROM t\nLIMIT 5');
  assert.equal(studioPaging(wrap('SELECT a FROM t -- note')), 'SELECT a FROM t -- note\nLIMIT 5');
  assert.equal(
    studioPaging(wrap("SELECT ts, host, avg(v) RANGE '10m' FROM t ALIGN '5m' BY (host) ORDER BY host, ts")),
    "SELECT ts, host, avg(v) RANGE '10m' FROM t ALIGN '5m' BY (host) ORDER BY host, ts\nLIMIT 5",
  );
  // A query that limits itself keeps the wrapper.
  assert.equal(studioPaging(wrap('SELECT a FROM t LIMIT 2')), wrap('SELECT a FROM t LIMIT 2'));
  // LIMIT inside a subquery, a string, a backtick name or a comment is not the query's own.
  assert.equal(
    studioPaging(wrap("SELECT `limit`, 'LIMIT' AS s FROM (SELECT a FROM t LIMIT 3) q # LIMIT")),
    "SELECT `limit`, 'LIMIT' AS s FROM (SELECT a FROM t LIMIT 3) q # LIMIT\nLIMIT 5",
  );
  assert.equal(studioPaging('SELECT a FROM t'), 'SELECT a FROM t');
  assert.equal(studioPaging(undefined), undefined);
});

test('notebooks: TQL, SHOW and DESCRIBE run unwrapped (they cannot sit in a derived table)', () => {
  const wrap = (q) => `SELECT * FROM (\n${q}\n) AS rs_result LIMIT 5`;
  const tql = "TQL EVAL (0, 600, '5m') avg by (host) (cpu_metrics{__field__=\"cpu_user\"})";
  assert.equal(studioPaging(wrap(tql)), tql);
  assert.equal(studioPaging(wrap('SHOW TABLES;')), 'SHOW TABLES');
  assert.equal(studioPaging(wrap('DESCRIBE TABLE cpu_metrics')), 'DESCRIBE TABLE cpu_metrics');
  assert.equal(studioPaging(wrap('WITH x AS (SELECT 1 AS a) SELECT a FROM x')), 'WITH x AS (SELECT 1 AS a) SELECT a FROM x\nLIMIT 5');
});

test('deactivate closes every connection', async () => {
  const driver = makeDriver(() => [[[1]], [field('a')]]);
  setDriver(driver);
  await query(conn(), 'SELECT 1', {});
  await extension.deactivate();
  assert.equal(clients.size, 0);
  assert.equal(driver.created[0].ended, true);
});
