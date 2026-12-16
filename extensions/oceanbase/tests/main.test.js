// The main half against a stand-in for the mysql2 driver: what Studio is
// given, the dbt profile, the JDBC URL, results, cancel and errors.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const extension = require('../main.js');
const {
  descriptor,
  dbtSupport,
  rosettaSupport,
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
  typeLabel,
  toCell,
  withEmptyDefault,
  studioPaging,
  closeAllClients,
  clients,
  messageOf,
  setDriver,
  SYSTEM_DATABASES,
} = extension.internals;

// ------------------------------------------------- a stand-in driver

// `answer(sql, options, connection)` gives [rows, fields] or throws. A
// statement 'WAIT' runs until KILL QUERY names its connection.
const makeDriver = (answer) => {
  const created = [];
  const running = new Map();
  let nextThread = 100;
  const createConnection = (config) => {
    const connection = {
      config,
      threadId: (nextThread += 1),
      ended: false,
      statements: [],
      listeners: {},
      on(event, fn) {
        connection.listeners[event] = fn;
        return connection;
      },
      connect(callback) {
        setImmediate(() => {
          if (config.host === 'unreachable') {
            callback(Object.assign(new Error('connect ECONNREFUSED unreachable:2881'), { code: 'ECONNREFUSED', fatal: true }));
          } else callback(null);
        });
      },
      query(options, callback) {
        connection.statements.push(options);
        const sql = options.sql;
        if (sql === 'SLEEP') {
          // SLEEP() stopped by KILL QUERY ends with a result, not an error.
          running.set(connection.threadId, () => callback(null, [[1]], [{ name: 'SLEEP(20)', columnType: 8 }]));
          return;
        }
        if (sql === 'WAIT') {
          running.set(connection.threadId, () =>
            callback(Object.assign(new Error('Query execution was interrupted'), { code: 'ER_QUERY_INTERRUPTED', errno: 1317 })),
          );
          return;
        }
        const kill = /^KILL QUERY (\d+)$/.exec(sql);
        setImmediate(() => {
          if (kill) {
            const stop = running.get(Number(kill[1]));
            running.delete(Number(kill[1]));
            if (stop) stop();
            callback(null, { affectedRows: 0 }, undefined);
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
      },
    };
    created.push(connection);
    return connection;
  };
  return { createConnection, created };
};

const field = (name, columnType = 253) => ({ name, columnType });

const conn = (extra) => ({
  type: 'oceanbase',
  name: 'warehouse',
  host: 'db.example.com',
  port: 2881,
  username: 'analyst',
  password: 'secret',
  database: 'sales',
  ssl: false,
  trustServerCertificate: false,
  ...extra,
});

const refs = {
  env: (name) => `{{ env_var("db-${name}-warehouse") }}`,
  envInt: (name) => `{{ env_var("db-${name}-warehouse") | int }}`,
};

test.afterEach(async () => {
  await closeAllClients();
});

// --------------------------------------------------------- activation

test('registers one connection with dbt and Rosetta support, and the database picker', async () => {
  const registered = [];
  const handlers = {};
  extension.activate({
    connections: { register: (connection) => registered.push(connection) },
    ipc: { handle: (channel, fn) => { handlers[channel] = fn; } },
    log: { info() {} },
  });
  assert.equal(registered.length, 1);
  const [connection] = registered;
  assert.equal(connection.descriptor.type, 'oceanbase');
  assert.equal(connection.descriptor.displayName, 'OceanBase');
  assert.equal(connection.descriptor.capabilities.dbt, true);
  assert.equal(connection.descriptor.lineageDialect, 'mysql');
  assert.deepEqual(connection.descriptor.sql.rules, { quote: 'backtick', folding: 'none', limit: 'limit' });
  assert.equal(connection.integrations['rosetta.dbt'].adapterType, 'obmysql');
  assert.equal(connection.integrations['rosetta.dbt'].adapterPackage, 'dbt-oceanbase');
  assert.equal(typeof connection.integrations['rosetta.rosetta-cli'].toJdbcUrl, 'function');
  ['validate', 'test', 'query', 'extractSchema', 'sameTarget', 'nameHint', 'agentHint', 'dispose'].forEach(
    (name) => assert.equal(typeof connection[name], 'function', name),
  );

  setDriver(makeDriver(() => [[['demo'], ['information_schema'], ['oceanbase'], ['mysql'], ['LBACSYS'], ['__recyclebin'], ['analytics'], ['test']], [field('Database')]]));
  assert.deepEqual(await handlers['oceanbase:list-databases']({}, conn()), { ok: true, items: ['analytics', 'demo', 'test'] });
  assert.deepEqual(await handlers['oceanbase:list-databases']({}, conn({ host: '' })), {
    ok: false,
    error: 'Host is required',
  });
  assert.deepEqual(await handlers['oceanbase:list-databases']({}, undefined), { ok: false, error: 'Host is required' });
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

test('validate asks for the host, a port in range, the user and the database', async () => {
  await validate(conn());
  await validate(conn({ port: '' }));
  await assert.rejects(validate(conn({ host: ' ' })), /Host is required/);
  await assert.rejects(validate(conn({ port: 'abc' })), /Port must be a number/);
  await assert.rejects(validate(conn({ port: 70000 })), /Port must be a number/);
  await assert.rejects(validate(conn({ username: '' })), /User is required/);
  await assert.rejects(validate(conn({ database: '  ' })), /Database is required/);
});

// ------------------------------------------------------ driver config

test('driver settings keep dates, decimals and big integers as text', () => {
  const config = toConfig(conn());
  assert.equal(config.host, 'db.example.com');
  assert.equal(config.port, 2881);
  assert.equal(config.user, 'analyst');
  assert.equal(config.password, 'secret');
  assert.equal(config.database, 'sales');
  assert.equal(config.ssl, undefined);
  assert.equal(config.multipleStatements, true);
  assert.equal(config.dateStrings, true);
  assert.equal(config.supportBigNumbers, true);
  assert.equal(config.bigNumberStrings, true);
  assert.equal(config.decimalNumbers, false);

  assert.equal(toConfig(conn({ port: '' })).port, 2881);
  assert.equal(toConfig(conn({ database: ' sales ' })).database, 'sales');
  assert.equal(toConfig(conn({ database: '' })).database, undefined);
  assert.deepEqual(toConfig(conn({ ssl: true })).ssl, { rejectUnauthorized: true });
  assert.deepEqual(toConfig(conn({ ssl: true, trustServerCertificate: true })).ssl, { rejectUnauthorized: false });
});

// ---------------------------------------------------------------- dbt

test('dbt profile keeps secrets out of the file', () => {
  assert.deepEqual(dbtSupport.toProfileOutput(conn(), refs), {
    type: 'obmysql',
    host: 'db.example.com',
    port: 2881,
    user: '{{ env_var("db-user-warehouse") }}',
    // An empty default: Studio sets no variable for an empty password.
    password: '{{ env_var("db-password-warehouse", "") }}',
    database: 'sales',
    schema: 'sales',
    threads: 4,
  });
  const other = dbtSupport.toProfileOutput(conn({ port: '', ssl: true }), refs);
  assert.equal(other.port, 2881);
  assert.doesNotMatch(JSON.stringify(dbtSupport.toProfileOutput(conn(), refs)), /secret|analyst/);
});

test('a dbt profile reads back into a connection', () => {
  assert.deepEqual(
    dbtSupport.fromProfileOutput({
      type: 'oceanbase',
      host: 'db.example.com',
      port: 3333,
      database: 'analytics',
      user: 'dbt',
      password: '{{ env_var("OCEANBASE_PASSWORD") }}',
    }),
    {
      host: 'db.example.com',
      port: 3333,
      database: 'analytics',
      ssl: false,
      trustServerCertificate: false,
      username: 'dbt',
    },
  );
  // The adapter's aliases: db for database, username for user.
  const aliased = dbtSupport.fromProfileOutput({ host: 'h', db: 's', username: 'u' });
  assert.equal(aliased.database, 's');
  assert.equal(aliased.username, 'u');
  const templated = dbtSupport.fromProfileOutput({ host: 'h', database: 's', user: '{{ env_var("U") }}' });
  assert.equal(templated.username, undefined);
  assert.equal(templated.port, 2881);
  assert.equal(templated.ssl, false);
});

test('the password reference gets an empty default, other text is left alone', () => {
  assert.equal(withEmptyDefault('{{ env_var("db-password-x") }}'), '{{ env_var("db-password-x", "") }}');
  assert.equal(withEmptyDefault("{{ env_var('db-password-x') }}"), '{{ env_var("db-password-x", "") }}');
  assert.equal(withEmptyDefault('plain'), 'plain');
  assert.equal(withEmptyDefault(undefined), undefined);
});

// ------------------------------------------------------------ Rosetta

test('JDBC URLs for the OceanBase driver', () => {
  assert.equal(rosettaSupport.toJdbcUrl(conn()), 'jdbc:oceanbase://db.example.com:2881/sales?useSSL=false');
  assert.equal(rosettaSupport.toJdbcUrl(conn({ ssl: true, port: '' })), 'jdbc:oceanbase://db.example.com:2881/sales?useSSL=true&verifyServerCertificate=true');
  assert.match(rosettaSupport.toJdbcUrl(conn({ ssl: true, trustServerCertificate: true })), /verifyServerCertificate=false$/);
  assert.doesNotMatch(rosettaSupport.toJdbcUrl(conn()), /secret|analyst/);
});

// ------------------------------------------------------------- query

test('a result set comes back as rows, with repeated and unnamed columns kept', async () => {
  setDriver(
    makeDriver((sql, options) => {
      assert.equal(options.rowsAsArray, true);
      return [
        [['9007199254740993', '10.50', '2024-02-29', 'a', 'b', Buffer.from([0xca, 0xfe]), 7, { k: 1 }]],
        [field('id', 8), field('amount', 246), field('placed', 10), field('note'), field('note'), field('raw', 252), field(''), field('j', 245)],
      ];
    }),
  );
  assert.deepEqual(await query(conn(), 'SELECT ...', {}), {
    success: true,
    data: [
      {
        id: '9007199254740993',
        amount: '10.50',
        placed: '2024-02-29',
        note: 'a',
        note_2: 'b',
        raw: '0xCAFE',
        column7: 7,
        j: '{"k":1}',
      },
    ],
    fields: [
      { name: 'id', type: 8 },
      { name: 'amount', type: 246 },
      { name: 'placed', type: 10 },
      { name: 'note', type: 253 },
      { name: 'note_2', type: 253 },
      { name: 'raw', type: 252 },
      { name: 'column7', type: 253 },
      { name: 'j', type: 245 },
    ],
    rowCount: 1,
  });
});

test('several statements show the last result; a command its affected rows', async () => {
  setDriver(
    makeDriver((sql) => {
      if (sql.startsWith('INSERT')) return [{ affectedRows: 3 }, undefined];
      if (sql.includes('SET')) return [[[[1]], { affectedRows: 0 }], [[field('a')], undefined]];
      return [
        [[[1]], [[2], [3]]],
        [[field('first')], [field('second')]],
      ];
    }),
  );
  const several = await query(conn(), 'SELECT 1; SELECT 2', {});
  assert.deepEqual(several.data, [{ second: 2 }, { second: 3 }]);
  assert.deepEqual(await query(conn(), 'INSERT INTO t VALUES (1), (2), (3)', {}), {
    success: true,
    data: [],
    fields: [],
    rowCount: 3,
  });
  assert.deepEqual(await query(conn(), 'SELECT 1; SET @x = 1', {}), { success: true, data: [], fields: [], rowCount: 0 });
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

test('Stop kills the running statement from a second connection', async () => {
  const driver = makeDriver(() => [[[42]], [field('answer')]]);
  setDriver(driver);
  let cancel;
  const running = query(conn(), 'WAIT', { onCancelable: (fn) => { cancel = fn; } });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(typeof cancel, 'function');
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  const [first, killer] = driver.created;
  assert.equal(killer.statements[0].sql, `KILL QUERY ${first.threadId}`);
  assert.equal(killer.config.database, undefined);
  // The first connection stays for the next statement.
  assert.equal((await query(conn(), 'SELECT 42', {})).data[0].answer, 42);
  assert.equal(driver.created.length, 2);
});

test('a stopped SLEEP() that ends with a result still reads as cancelled', async () => {
  setDriver(makeDriver(() => [[], []]));
  let cancel;
  const running = query(conn(), 'SLEEP', { onCancelable: (fn) => { cancel = fn; } });
  await new Promise((resolve) => setTimeout(resolve, 20));
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
});

test("errors come back with OceanBase's message, network errors in plain words", async () => {
  setDriver(
    makeDriver(() => {
      throw Object.assign(new Error("Table 'sales.nope' doesn't exist"), {
        code: 'ER_NO_SUCH_TABLE',
        errno: 1146,
        sqlMessage: "Table 'sales.nope' doesn't exist",
      });
    }),
  );
  const result = await query(conn(), 'SELECT * FROM nope', {});
  assert.deepEqual(result, { success: false, error: "Table 'sales.nope' doesn't exist" });
  assert.equal(
    messageOf(Object.assign(new Error('x'), { code: 'ECONNREFUSED', address: '127.0.0.1', port: 3307 })),
    'Nothing answers at 127.0.0.1:3307. Is OceanBase running on this port?',
  );
  assert.equal(messageOf(Object.assign(new Error('x'), { code: 'ENOTFOUND', hostname: 'nohost' })), 'The host nohost was not found');
  assert.match(messageOf(new Error('Server requests authentication using unknown plugin client_ed25519')), /mysql_native_password/);
  assert.equal(messageOf(null), 'Unknown error');

  // A connection that could not open is not kept for the next query.
  const before = clients.size;
  const unreachable = await query(conn({ host: 'unreachable' }), 'SELECT 1', {});
  assert.equal(unreachable.success, false);
  assert.match(unreachable.error, /Nothing answers at/);
  assert.equal(clients.size, before);

  await assert.rejects(extension.internals.test(conn({ host: 'unreachable' })), /Nothing answers at/);
  await assert.rejects(extension.internals.test(conn({ host: '' })), /Host is required/);
});

// ------------------------------------------------------ extractSchema

const tableRow = (schema, name, type) => ({ TABLE_SCHEMA: schema, TABLE_NAME: name, TABLE_TYPE: type });
const columnRow = (schema, table, name, position, columnType, extra) => ({
  TABLE_SCHEMA: schema,
  TABLE_NAME: table,
  COLUMN_NAME: name,
  ORDINAL_POSITION: String(position),
  DATA_TYPE: columnType.replace(/\(.*$/, ''),
  COLUMN_TYPE: columnType,
  IS_NULLABLE: 'YES',
  COLUMN_KEY: '',
  EXTRA: '',
  NUMERIC_PRECISION: null,
  NUMERIC_SCALE: null,
  CHARACTER_MAXIMUM_LENGTH: null,
  ...extra,
});
const keyRow = (schema, table, column, constraint, position, ref) => ({
  TABLE_SCHEMA: schema,
  TABLE_NAME: table,
  COLUMN_NAME: column,
  CONSTRAINT_NAME: constraint,
  ORDINAL_POSITION: position,
  REFERENCED_TABLE_SCHEMA: ref ? ref[0] : null,
  REFERENCED_TABLE_NAME: ref ? ref[1] : null,
  REFERENCED_COLUMN_NAME: ref ? ref[2] : null,
});

test('the Data tree gets tables, views, primary keys and auto_increment', async () => {
  const seen = [];
  setDriver(
    makeDriver((sql, options) => {
      seen.push({ sql, values: options.values });
      if (/information_schema\.TABLES /.test(sql)) {
        return [
          [
            tableRow('sales', 'orders', 'BASE TABLE'),
            tableRow('sales', 'order_items', 'BASE TABLE'),
            tableRow('sales', 'big_orders', 'VIEW'),
            tableRow('sales', 'history', 'SYSTEM VERSIONED'),
          ],
        ];
      }
      if (/KEY_COLUMN_USAGE/.test(sql)) {
        return [
          [
            keyRow('sales', 'orders', 'id', 'PRIMARY', 1),
            keyRow('sales', 'order_items', 'order_id', 'PRIMARY', 1),
            keyRow('sales', 'order_items', 'line', 'PRIMARY', 2),
            keyRow('sales', 'order_items', 'order_id', 'fk_order', 1, ['sales', 'orders', 'id']),
          ],
        ];
      }
      return [
        [
          columnRow('sales', 'orders', 'id', 1, 'bigint(20)', { IS_NULLABLE: 'NO', COLUMN_KEY: 'PRI', EXTRA: 'auto_increment', NUMERIC_PRECISION: '19', NUMERIC_SCALE: '0' }),
          columnRow('sales', 'orders', 'amount', 2, 'decimal(10,2)', { NUMERIC_PRECISION: '10', NUMERIC_SCALE: '2' }),
          columnRow('sales', 'orders', 'note', 3, 'varchar(20)', { CHARACTER_MAXIMUM_LENGTH: '20' }),
          columnRow('sales', 'order_items', 'order_id', 1, 'bigint(20)', { IS_NULLABLE: 'NO', COLUMN_KEY: 'PRI' }),
          columnRow('sales', 'order_items', 'line', 2, 'int(11)', { IS_NULLABLE: 'NO', COLUMN_KEY: 'PRI' }),
          columnRow('sales', 'order_items', 'sku', 3, 'varchar(10)', { IS_NULLABLE: 'NO', COLUMN_KEY: 'UNI' }),
          columnRow('sales', 'big_orders', 'id', 1, 'bigint(20)'),
          columnRow('sales', 'history', 'x', 1, 'int(11)'),
        ],
      ];
    }),
  );
  const { tables } = await extractSchema(conn());
  assert.deepEqual(
    tables.map((table) => [table.schema, table.name, table.type, table.columns.map((c) => c.typeName)]),
    [
      ['sales', 'orders', 'TABLE', ['bigint', 'decimal(10,2)', 'varchar(20)']],
      ['sales', 'order_items', 'TABLE', ['bigint', 'int', 'varchar(10)']],
      ['sales', 'big_orders', 'VIEW', ['bigint']],
      ['sales', 'history', 'TABLE', ['int']],
    ],
  );
  const [id, amount, note] = tables[0].columns;
  assert.equal(id.primaryKey, true);
  assert.equal(id.primaryKeySequenceId, 1);
  assert.equal(id.autoincrement, true);
  assert.equal(id.nullable, false);
  assert.equal(amount.precision, 10);
  assert.equal(amount.scale, 2);
  assert.equal(note.columnDisplaySize, 20);
  assert.equal(note.primaryKey, false);
  assert.equal(note.nullable, true);
  const [orderId, line, sku] = tables[1].columns;
  assert.equal(orderId.primaryKeySequenceId, 1);
  assert.equal(line.primaryKeySequenceId, 2);
  // A unique key is not the primary key.
  assert.equal(sku.primaryKey, false);
  assert.deepEqual(orderId.foreignKeys, [{ name: 'fk_order', schema: 'sales', tableName: 'orders', columnName: 'id', keySeq: 1 }]);
  assert.deepEqual(line.foreignKeys, []);

  assert.match(seen[0].sql, /FROM information_schema\.TABLES WHERE TABLE_SCHEMA NOT IN \((\?, )+\?\)/);
  assert.deepEqual(seen[0].values, SYSTEM_DATABASES);
  ['information_schema', 'mysql', 'oceanbase', 'performance_schema', 'sys', 'LBACSYS', 'ORAAUDITOR', '__public', '__recyclebin'].forEach((n) => assert.ok(SYSTEM_DATABASES.includes(n) && SYSTEM_DATABASES.includes(n.toUpperCase()), n));
  assert.match(seen[2].sql, /CONSTRAINT_NAME = 'PRIMARY' OR REFERENCED_TABLE_NAME IS NOT NULL/);
});

test('COLUMN_KEY marks the primary key when KEY_COLUMN_USAGE lists none', async () => {
  setDriver(
    makeDriver((sql) => {
      if (/information_schema\.TABLES /.test(sql)) return [[tableRow('sales', 'events', 'BASE TABLE')]];
      if (/KEY_COLUMN_USAGE/.test(sql)) return [[]];
      return [
        [
          columnRow('sales', 'events', 'tenant', 1, 'int(11)', { IS_NULLABLE: 'NO', COLUMN_KEY: 'PRI' }),
          columnRow('sales', 'events', 'note', 2, 'text'),
          columnRow('sales', 'events', 'id', 3, 'bigint(20)', { IS_NULLABLE: 'NO', COLUMN_KEY: 'PRI' }),
        ],
      ];
    }),
  );
  const [events] = (await extractSchema(conn())).tables;
  assert.deepEqual(events.columns.map((c) => c.primaryKeySequenceId), [1, 0, 2]);
});

test('the database picker lists the server without a database', async () => {
  const driver = makeDriver(() => [[['b'], ['a'], ['sys'], ['performance_schema']], [field('Database')]]);
  setDriver(driver);
  assert.deepEqual(await listDatabases(conn({ database: '' })), ['a', 'b']);
  assert.equal(driver.created[0].config.database, undefined);
  assert.equal(driver.created[0].statements[0].sql, 'SHOW DATABASES');
  assert.equal(driver.created[0].ended, true);
});

// ------------------------------------------------------------ helpers

test('helpers', () => {
  assert.deepEqual(uniqueNames([{ name: 'a' }, { name: 'a' }, { name: 'a' }, {}]), ['a', 'a_2', 'a_3', 'column4']);
  assert.deepEqual(lastResult([[1]], [field('a')]), { rows: [[1]], fields: [field('a')] });
  assert.equal(typeLabel({ COLUMN_TYPE: 'mediumint(9)' }), 'mediumint');
  assert.equal(typeLabel({ COLUMN_TYPE: 'bigint(20) unsigned' }), 'bigint unsigned');
  assert.equal(typeLabel({ DATA_TYPE: 'json' }), 'json');
  assert.equal(toCell(null), null);
  assert.equal(toCell(new Date('2024-01-01T00:00:00Z')), '2024-01-01T00:00:00.000Z');
  assert.equal(sameTarget(conn(), conn({ host: 'DB.example.com', port: '2881', name: 'x' })), true);
  assert.equal(sameTarget(conn(), conn({ database: 'other' })), false);
  assert.equal(sameTarget(conn(), conn({ port: 3307 })), false);
  assert.equal(nameHint(conn()), 'sales');
  assert.equal(nameHint(conn({ database: '' })), 'db.example.com');
  assert.match(agentHint(), /OceanBase/);
  assert.match(agentHint(), /backticks/);
  assert.equal(descriptor.sql.rules.quote, 'backtick');
});

test("notebooks: Studio's row cap goes on the query itself, so ORDER BY holds", () => {
  const wrap = (q) => `SELECT * FROM (\n${q}\n) AS rs_result LIMIT 5`;
  assert.equal(studioPaging(wrap('SELECT a FROM t ORDER BY a DESC')), 'SELECT a FROM t ORDER BY a DESC\nLIMIT 5');
  assert.equal(studioPaging(wrap('SELECT a FROM t;  ')), 'SELECT a FROM t\nLIMIT 5');
  assert.equal(studioPaging(wrap('SELECT a FROM t -- note')), 'SELECT a FROM t -- note\nLIMIT 5');
  // A query that limits itself keeps the wrapper.
  assert.equal(studioPaging(wrap('SELECT a FROM t LIMIT 2')), wrap('SELECT a FROM t LIMIT 2'));
  // LIMIT inside a subquery, a string, a backtick name or a comment is not the query's own.
  assert.equal(
    studioPaging(wrap("SELECT `limit`, 'LIMIT' AS s FROM (SELECT a FROM t LIMIT 3) q # LIMIT")),
    "SELECT `limit`, 'LIMIT' AS s FROM (SELECT a FROM t LIMIT 3) q # LIMIT\nLIMIT 5",
  );
  assert.equal(studioPaging(wrap("SELECT 'it\\'s LIMIT' AS s FROM t")), "SELECT 'it\\'s LIMIT' AS s FROM t\nLIMIT 5");
  assert.equal(studioPaging('SELECT a FROM t'), 'SELECT a FROM t');
  assert.equal(studioPaging(undefined), undefined);
});
