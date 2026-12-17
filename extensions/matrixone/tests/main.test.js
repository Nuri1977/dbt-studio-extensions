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
  loginOf,
  splitLogin,
  serverInfo,
  tableKind,
  isHidden,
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
            callback(Object.assign(new Error('connect ECONNREFUSED unreachable:6001'), { code: 'ECONNREFUSED', fatal: true }));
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
  type: 'matrixone',
  name: 'warehouse',
  host: 'db.example.com',
  port: 6001,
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
  assert.equal(connection.descriptor.type, 'matrixone');
  assert.equal(connection.descriptor.displayName, 'MatrixOne');
  assert.equal(connection.descriptor.capabilities.dbt, true);
  assert.equal(connection.descriptor.lineageDialect, 'mysql');
  assert.deepEqual(connection.descriptor.sql.rules, { quote: 'backtick', folding: 'none', limit: 'limit' });
  assert.equal(connection.integrations['rosetta.dbt'].adapterType, 'mysql');
  assert.equal(connection.integrations['rosetta.dbt'].adapterPackage, 'dbt-mysql');
  assert.equal(typeof connection.integrations['rosetta.rosetta-cli'].toJdbcUrl, 'function');
  ['validate', 'test', 'query', 'extractSchema', 'sameTarget', 'nameHint', 'agentHint', 'dispose'].forEach(
    (name) => assert.equal(typeof connection[name], 'function', name),
  );

  setDriver(makeDriver(() => [[['demo'], ['information_schema'], ['mo_catalog'], ['mo_debug'], ['mo_task'], ['mysql'], ['system'], ['system_metrics'], ['analytics']], [field('Database')]]));
  assert.deepEqual(await handlers['matrixone:list-databases']({}, conn()), { ok: true, items: ['analytics', 'demo'] });
  assert.deepEqual(await handlers['matrixone:list-databases']({}, conn({ host: '' })), {
    ok: false,
    error: 'Host is required',
  });
  assert.deepEqual(await handlers['matrixone:list-databases']({}, undefined), { ok: false, error: 'Host is required' });
  assert.equal(typeof handlers['matrixone:server-info'], 'function');
  assert.deepEqual(await handlers['matrixone:server-info']({}, conn({ username: '' })), { ok: false, error: 'User is required' });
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
  // A login typed in full must name account and user.
  await validate(conn({ username: 'acc1:admin' }));
  await validate(conn({ username: 'acc1#admin#reader' }));
  await assert.rejects(validate(conn({ username: 'acc1:' })), /account:user or account:user:role/);
  await assert.rejects(validate(conn({ username: 'a:b:c:d' })), /account:user or account:user:role/);
});

// ------------------------------------------------------------- login

test('account, user and role are joined into the MatrixOne login', () => {
  assert.equal(loginOf(conn()), 'analyst');
  assert.equal(loginOf(conn({ account: 'acc1' })), 'acc1:analyst');
  assert.equal(loginOf(conn({ account: ' acc1 ', role: 'reader' })), 'acc1:analyst:reader');
  // A role with no account signs in to sys.
  assert.equal(loginOf(conn({ role: 'moadmin' })), 'sys:analyst:moadmin');
  // A full login typed as the user is used as it is.
  assert.equal(loginOf(conn({ account: 'ignored', username: 'acc2#bob' })), 'acc2#bob');
  assert.equal(loginOf(conn({ username: '' })), '');
  assert.equal(toConfig(conn({ account: 'acc1', role: 'reader' })).user, 'acc1:analyst:reader');
  assert.deepEqual(splitLogin('acc1:admin:reader'), { account: 'acc1', username: 'admin', role: 'reader' });
  assert.deepEqual(splitLogin('acc1#admin'), { account: 'acc1', username: 'admin', role: '' });
  assert.deepEqual(splitLogin('root'), { account: '', username: 'root', role: '' });
});

// ------------------------------------------------------ driver config

test('driver settings keep dates, decimals and big integers as text', () => {
  const config = toConfig(conn());
  assert.equal(config.host, 'db.example.com');
  assert.equal(config.port, 6001);
  assert.equal(config.user, 'analyst');
  assert.equal(config.password, 'secret');
  assert.equal(config.database, 'sales');
  assert.equal(config.ssl, undefined);
  assert.equal(config.multipleStatements, true);
  assert.equal(config.dateStrings, true);
  assert.equal(config.supportBigNumbers, true);
  assert.equal(config.bigNumberStrings, true);
  assert.equal(config.decimalNumbers, false);

  assert.equal(toConfig(conn({ port: '' })).port, 6001);
  assert.equal(toConfig(conn({ database: ' sales ' })).database, 'sales');
  assert.equal(toConfig(conn({ database: '' })).database, undefined);
  assert.deepEqual(toConfig(conn({ ssl: true })).ssl, { rejectUnauthorized: true });
  assert.deepEqual(toConfig(conn({ ssl: true, trustServerCertificate: true })).ssl, { rejectUnauthorized: false });
});

// ---------------------------------------------------------------- dbt

test('dbt profile keeps secrets out of the file', () => {
  assert.deepEqual(dbtSupport.toProfileOutput(conn(), refs), {
    type: 'mysql',
    server: 'db.example.com',
    port: 6001,
    // The keystore holds the full login (account:user:role).
    username: '{{ env_var("db-user-warehouse") }}',
    // An empty default: Studio sets no variable for an empty password.
    password: '{{ env_var("db-password-warehouse", "") }}',
    // dbt's schema is the database; dbt-mysql writes no database.
    schema: 'sales',
    ssl_disabled: true,
    threads: 4,
  });
  const other = dbtSupport.toProfileOutput(conn({ port: '', ssl: true, account: 'acc1' }), refs);
  assert.equal(other.port, 6001);
  assert.equal(other.ssl_disabled, false);
  assert.doesNotMatch(JSON.stringify(dbtSupport.toProfileOutput(conn(), refs)), /secret|analyst/);
});

test('a dbt profile reads back into a connection', () => {
  assert.deepEqual(
    dbtSupport.fromProfileOutput({
      type: 'mysql',
      server: 'db.example.com',
      port: 3333,
      schema: 'analytics',
      username: 'acc1:dbt:reader',
      password: '{{ env_var("MO_PASSWORD") }}',
      ssl_disabled: false,
    }),
    {
      host: 'db.example.com',
      port: 3333,
      database: 'analytics',
      ssl: true,
      trustServerCertificate: false,
      account: 'acc1',
      username: 'dbt',
      role: 'reader',
    },
  );
  const plain = dbtSupport.fromProfileOutput({ host: 'h', database: 's', user: 'root' });
  assert.equal(plain.database, 's');
  assert.equal(plain.username, 'root');
  assert.equal(plain.account, '');
  const templated = dbtSupport.fromProfileOutput({ server: 'h', schema: 's', username: '{{ env_var("U") }}' });
  assert.equal(templated.username, undefined);
  assert.equal(templated.port, 6001);
  assert.equal(templated.ssl, false);
});

test('the password reference gets an empty default, other text is left alone', () => {
  assert.equal(withEmptyDefault('{{ env_var("db-password-x") }}'), '{{ env_var("db-password-x", "") }}');
  assert.equal(withEmptyDefault("{{ env_var('db-password-x') }}"), '{{ env_var("db-password-x", "") }}');
  assert.equal(withEmptyDefault('plain'), 'plain');
  assert.equal(withEmptyDefault(undefined), undefined);
});

// ------------------------------------------------------------ Rosetta

test('JDBC URLs for MySQL Connector/J', () => {
  assert.equal(rosettaSupport.toJdbcUrl(conn()), 'jdbc:mysql://db.example.com:6001/sales?sslMode=DISABLED');
  assert.equal(rosettaSupport.toJdbcUrl(conn({ ssl: true, port: '' })), 'jdbc:mysql://db.example.com:6001/sales?sslMode=VERIFY_IDENTITY');
  assert.match(rosettaSupport.toJdbcUrl(conn({ ssl: true, trustServerCertificate: true })), /sslMode=REQUIRED$/);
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

test("errors come back with MatrixOne's message, network errors in plain words", async () => {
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
    'Nothing answers at 127.0.0.1:3307. Is MatrixOne running on this port?',
  );
  assert.equal(messageOf(Object.assign(new Error('x'), { code: 'ENOTFOUND', hostname: 'nohost' })), 'The host nohost was not found');
  // A wrong login gets a hint on the account:user form.
  assert.match(
    messageOf(Object.assign(new Error('x'), { sqlMessage: 'Access denied for user root. internal error: check password failed' })),
    /check password failed\. A user outside the sys account signs in as account:user/,
  );
  assert.match(messageOf(new Error('internal error: there is no tenant acc9')), /no tenant acc9\. A user outside the sys account/);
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
            tableRow('sales', 'raw_files', 'EXTERNAL TABLE'),
            tableRow('sales', '__mo_index_secondary_0193', 'BASE TABLE'),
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
          columnRow('sales', 'raw_files', 'line', 1, 'VARCHAR(200)'),
          columnRow('sales', 'raw_files', '__mo_fake_pk_col', 2, 'BIGINT UNSIGNED(0)', { COLUMN_KEY: 'PRI', EXTRA: 'auto_increment' }),
          columnRow('sales', '__mo_index_secondary_0193', '__mo_index_idx_col', 1, 'VECF32(3)'),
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
      // External tables keep their kind; hidden __mo_ tables and columns are left out.
      ['sales', 'raw_files', 'EXTERNAL TABLE', ['varchar(200)']],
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
  ['information_schema', 'mo_catalog', 'mo_debug', 'mo_task', 'mysql', 'system', 'system_metrics'].forEach((n) => assert.ok(SYSTEM_DATABASES.includes(n) && SYSTEM_DATABASES.includes(n.toUpperCase()), n));
  assert.match(seen[2].sql, /CONSTRAINT_NAME = 'PRIMARY' OR REFERENCED_TABLE_NAME IS NOT NULL/);
});

test('COLUMN_KEY marks the primary key when KEY_COLUMN_USAGE lists none', async () => {
  setDriver(
    makeDriver((sql) => {
      if (/information_schema\.TABLES /.test(sql)) return [[tableRow('sales', 'events', 'BASE TABLE')]];
      if (/KEY_COLUMN_USAGE/.test(sql)) return [[]];
      return [
        [
          // As MatrixOne reports them: upper case, with display widths.
          columnRow('sales', 'events', 'tenant', 1, 'INT(32)', { IS_NULLABLE: 'NO', COLUMN_KEY: 'PRI' }),
          columnRow('sales', 'events', 'note', 2, 'TEXT'),
          columnRow('sales', 'events', 'id', 3, 'BIGINT(64)', { IS_NULLABLE: 'NO', COLUMN_KEY: 'PRI' }),
          columnRow('sales', 'events', 'emb', 4, 'VECF32(3)'),
        ],
      ];
    }),
  );
  const [events] = (await extractSchema(conn())).tables;
  assert.deepEqual(events.columns.map((c) => c.primaryKeySequenceId), [1, 0, 2, 0]);
  assert.deepEqual(events.columns.map((c) => c.typeName), ['int', 'text', 'bigint', 'vecf32(3)']);
});

test('the database picker lists the server without a database', async () => {
  const driver = makeDriver(() => [[['b'], ['a'], ['mo_catalog'], ['system_metrics']], [field('Database')]]);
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
  assert.equal(typeLabel({ COLUMN_TYPE: 'BIGINT UNSIGNED(0)' }), 'bigint unsigned');
  assert.equal(typeLabel({ COLUMN_TYPE: 'DOUBLE(0)' }), 'double');
  assert.equal(typeLabel({ COLUMN_TYPE: 'DATE(0)' }), 'date');
  assert.equal(typeLabel({ COLUMN_TYPE: 'DECIMAL(10, 2)' }), 'decimal(10,2)');
  assert.equal(typeLabel({ COLUMN_TYPE: 'VECF64(128)' }), 'vecf64(128)');
  assert.equal(tableKind('EXTERNAL TABLE'), 'EXTERNAL TABLE');
  assert.equal(tableKind('VIEW'), 'VIEW');
  assert.equal(tableKind('BASE TABLE'), 'TABLE');
  assert.equal(isHidden('__mo_fake_pk_col'), true);
  assert.equal(isHidden('mo_flights'), false);
  assert.equal(toCell(null), null);
  assert.equal(toCell(new Date('2024-01-01T00:00:00Z')), '2024-01-01T00:00:00.000Z');
  assert.equal(sameTarget(conn(), conn({ host: 'DB.example.com', port: '6001', name: 'x' })), true);
  assert.equal(sameTarget(conn(), conn({ database: 'other' })), false);
  assert.equal(sameTarget(conn(), conn({ port: 3307 })), false);
  assert.equal(nameHint(conn()), 'sales');
  assert.equal(nameHint(conn({ database: '' })), 'db.example.com');
  assert.match(agentHint(), /MatrixOne/);
  assert.match(agentHint(), /vecf32/);
  assert.match(agentHint(), /l2_distance/);
  assert.match(agentHint(), /snapshot = /);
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

// --------------------------------------------------- Check account

test('Check account reads version, login, snapshots and stages', async () => {
  const driver = makeDriver((sql) => {
    if (/current_account_name/.test(sql)) {
      return [[{ version: '8.0.30-MatrixOne-v4.2.9', account: 'acc1', user: 'admin', role: 'accountadmin' }], [field('version')]];
    }
    if (sql === 'SELECT git_version()') return [[['6c05e42']], [field('git_version()')]];
    if (sql === 'SHOW SNAPSHOTS') return [[['nightly', '2026-12-17 01:10:14', 'account', 'acc1', '', '']], [field('SNAPSHOT_NAME')]];
    if (sql === 'SHOW STAGES') {
      throw Object.assign(new Error('do not have privilege to execute the statement'), { errno: 20101 });
    }
    throw new Error(`unexpected ${sql}`);
  });
  setDriver(driver);
  assert.deepEqual(await serverInfo(conn({ account: 'acc1', username: 'admin' })), {
    version: '8.0.30-MatrixOne-v4.2.9',
    release: 'v4.2.9',
    build: '6c05e42',
    account: 'acc1',
    user: 'admin',
    role: 'accountadmin',
    snapshots: ['nightly'],
    // No privilege for one part: null, the rest still comes back.
    stages: null,
  });
  assert.equal(driver.created[0].config.user, 'acc1:admin');
  assert.equal(driver.created[0].config.database, undefined);
  assert.equal(driver.created[0].ended, true);

  setDriver(makeDriver(() => { throw Object.assign(new Error('x'), { sqlMessage: 'Access denied for user admin' }); }));
  await assert.rejects(serverInfo(conn()), /Access denied for user admin\. A user outside the sys account/);
});

test('a closed connection is destroyed even when the server keeps the socket open', async () => {
  let destroyed = 0;
  const driver = makeDriver(() => [[{ ok: 1 }], [field('ok', 3)]]);
  const create = driver.createConnection;
  driver.createConnection = (config) => {
    const connection = create(config);
    const destroy = connection.destroy;
    connection.destroy = () => { destroyed += 1; destroy(); };
    // The quit message is never answered.
    connection.end = () => {};
    return connection;
  };
  setDriver(driver);
  const started = Date.now();
  assert.equal(await extension.internals.test(conn()), true);
  assert.equal(destroyed, 1);
  assert.ok(Date.now() - started < 4000);
});
