// The main half against a stand-in for the mysql2 driver: what Studio is
// given, the dbt profile and macros, the JDBC URL, results, statement
// splitting, Stop, errors, the Data tree with PolarDB-X table layouts and
// Check server.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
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
  checkServer,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  cleanMessage,
  wasCancelled,
  uniqueNames,
  typeLabel,
  toCell,
  withEmptyDefault,
  studioPaging,
  splitStatements,
  partitionLine,
  expressionColumns,
  autoLayouts,
  drdsLayout,
  layoutProperties,
  keepDbtMacro,
  makeDbtParticipant,
  dbtMacro,
  MACRO_PATH,
  closeAllClients,
  clients,
  SYSTEM_DATABASES,
  setDriver,
} = extension.internals;

// ------------------------------------------------- a stand-in driver

// `answer(sql, options, connection)` gives [rows, fields] or throws. The
// connection remembers the database of its last USE. A statement 'SLEEP'
// ends with a result when KILL QUERY names its connection, 'WAIT' with the
// compute node's cancel error (8002).
const makeDriver = (answer) => {
  const created = [];
  const running = new Map();
  let nextThread = 100;
  const createConnection = (config) => {
    const connection = {
      config,
      database: config.database,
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
            callback(Object.assign(new Error('connect ECONNREFUSED unreachable:3306'), { code: 'ECONNREFUSED', fatal: true }));
          } else callback(null);
        });
      },
      query(options, callback) {
        connection.statements.push(options);
        const sql = options.sql;
        if (sql === 'SLEEP') {
          running.set(connection.threadId, () => callback(null, [[1]], [{ name: 'SLEEP(20)', columnType: 8 }]));
          return;
        }
        if (sql === 'WAIT') {
          running.set(connection.threadId, () =>
            callback(Object.assign(new Error('[1c][10.0.0.5:3306][demo]ERR-CODE: [PXC-8002][ERR_USER_CANCELED] Query was canceled '), { errno: 8002 })),
          );
          return;
        }
        const kill = /^KILL QUERY (\d+)$/.exec(sql);
        setImmediate(() => {
          if (kill) {
            const stop = running.get(Number(kill[1]));
            running.delete(Number(kill[1]));
            if (stop) stop();
            callback(null, { affectedRows: 1 }, undefined);
            return;
          }
          const use = /^USE `([^`]+)`$/.exec(sql);
          if (use) connection.database = use[1];
          try {
            const [rows, fields] = use ? [{ affectedRows: 0 }, undefined] : answer(sql, options, connection);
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
  type: 'polardbx',
  name: 'warehouse',
  host: 'pxc.example.com',
  port: 3306,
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

test('registers one connection with dbt and Rosetta support, the database picker and Check server', async () => {
  const registered = [];
  const handlers = {};
  extension.activate({
    connections: { register: (connection) => registered.push(connection) },
    ipc: { handle: (channel, fn) => { handlers[channel] = fn; } },
    log: { info() {}, warn() {} },
  });
  assert.equal(registered.length, 1);
  const [connection] = registered;
  assert.equal(connection.descriptor.type, 'polardbx');
  assert.equal(connection.descriptor.displayName, 'PolarDB-X');
  assert.equal(connection.descriptor.capabilities.dbt, true);
  assert.equal(connection.descriptor.lineageDialect, 'mysql');
  assert.deepEqual(connection.descriptor.sql.rules, { quote: 'backtick', folding: 'none', limit: 'limit' });
  assert.equal(connection.integrations['rosetta.dbt'].adapterType, 'mysql');
  assert.equal(connection.integrations['rosetta.dbt'].adapterPackage, 'dbt-mysql');
  assert.equal(typeof connection.integrations['rosetta.rosetta-cli'].toJdbcUrl, 'function');
  ['validate', 'test', 'query', 'extractSchema', 'sameTarget', 'nameHint', 'agentHint', 'dispose'].forEach(
    (name) => assert.equal(typeof connection[name], 'function', name),
  );
  assert.deepEqual(Object.keys(handlers).sort(), ['polardbx:check', 'polardbx:list-databases']);

  setDriver(
    makeDriver(() => [
      [
        { DATABASE: 'demo', MODE: 'auto' },
        { DATABASE: 'information_schema', MODE: 'drds' },
        { DATABASE: 'legacy', MODE: 'drds' },
      ],
    ]),
  );
  assert.deepEqual(await handlers['polardbx:list-databases']({}, conn()), {
    ok: true,
    items: ['demo', 'legacy'],
    modes: { demo: 'auto', legacy: 'drds' },
  });
  assert.deepEqual(await handlers['polardbx:list-databases']({}, conn({ host: '' })), { ok: false, error: 'Host is required' });
  assert.deepEqual(await handlers['polardbx:check']({}, undefined), { ok: false, error: 'Host is required' });
  await extension.deactivate();
});

test('a dbt project on a PolarDB-X connection gets the fix macros through the project steps', async () => {
  let participant = null;
  const disposed = [];
  extension.activate({
    connections: { register() {} },
    ipc: { handle() {} },
    log: { info() {}, warn() {} },
    subscriptions: [],
    extensions: {
      getExports: (id) =>
        id === 'rosetta.dbt'
          ? {
              addProjectParticipant: (p) => {
                participant = p;
                return { dispose: () => disposed.push(true) };
              },
            }
          : undefined,
    },
  });
  assert.equal(typeof participant.connectionChanged, 'function');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pdx-'));
  const file = path.join(dir, MACRO_PATH);
  await participant.connectionChanged({ path: dir }, { type: 'polardbx' });
  assert.equal(fs.readFileSync(file, 'utf8'), dbtMacro());
  // Another kind of connection takes the unchanged file out again.
  await participant.connectionChanged({ path: dir }, { type: 'postgres' });
  assert.equal(fs.existsSync(file), false);
  // A file the user changed is left alone.
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '-- mine');
  await keepDbtMacro({ path: dir }, { type: 'polardbx' });
  await keepDbtMacro({ path: dir }, { type: 'mysql' });
  assert.equal(fs.readFileSync(file, 'utf8'), '-- mine');
  await keepDbtMacro(null, { type: 'polardbx' });
  await extension.deactivate();
  assert.deepEqual(disposed, [true]);
  fs.rmSync(dir, { recursive: true, force: true });

  // A failure is logged, not thrown.
  const warnings = [];
  const blocker = path.join(os.tmpdir(), `pdx-file-${process.pid}`);
  fs.writeFileSync(blocker, 'x');
  await makeDbtParticipant({ warn: (m) => warnings.push(m) }).connectionChanged({ path: blocker }, { type: 'polardbx' });
  fs.rmSync(blocker, { force: true });
  assert.match(warnings[0], /Could not write macros/);
});

test('the fix macros cover views, CREATE TABLE AS and incremental models', () => {
  const macro = dbtMacro();
  assert.match(macro, /macro mysql__create_table_as/);
  assert.match(macro, /select \* from \(/);
  assert.match(macro, /materialization view, adapter='mysql'/);
  assert.match(macro, /create or replace view/);
  assert.match(macro, /materialization incremental, adapter='mysql'/);
  assert.doesNotMatch(macro, /create_table_as\(True/);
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

test('driver settings keep dates, decimals and big integers as text, one statement at a time', () => {
  const config = toConfig(conn());
  assert.equal(config.host, 'pxc.example.com');
  assert.equal(config.port, 3306);
  assert.equal(config.database, 'sales');
  assert.equal(config.ssl, undefined);
  assert.equal(config.multipleStatements, false);
  assert.equal(config.dateStrings, true);
  assert.equal(config.bigNumberStrings, true);
  assert.equal(config.decimalNumbers, false);
  assert.equal(toConfig(conn({ port: '' })).port, 3306);
  assert.equal(toConfig(conn({ database: '' })).database, undefined);
  assert.deepEqual(toConfig(conn({ ssl: true })).ssl, { rejectUnauthorized: true });
  assert.deepEqual(toConfig(conn({ ssl: true, trustServerCertificate: true })).ssl, { rejectUnauthorized: false });
});

// ---------------------------------------------------------------- dbt

test('dbt profile (dbt-mysql) keeps secrets out of the file', () => {
  assert.deepEqual(dbtSupport.toProfileOutput(conn(), refs), {
    type: 'mysql',
    server: 'pxc.example.com',
    port: 3306,
    username: '{{ env_var("db-user-warehouse") }}',
    password: '{{ env_var("db-password-warehouse", "") }}',
    schema: 'sales',
    ssl_disabled: true,
    threads: 4,
  });
  assert.equal(dbtSupport.toProfileOutput(conn({ ssl: true, port: 8527 }), refs).ssl_disabled, false);
  assert.equal(dbtSupport.toProfileOutput(conn({ ssl: true, port: 8527 }), refs).port, 8527);
  assert.doesNotMatch(JSON.stringify(dbtSupport.toProfileOutput(conn(), refs)), /secret|analyst/);
});

test('a dbt profile reads back into a connection', () => {
  assert.deepEqual(
    dbtSupport.fromProfileOutput({ type: 'mysql', server: 'h', port: 8527, schema: 'demo', username: 'polardbx_root', ssl_disabled: false }),
    { host: 'h', port: 8527, database: 'demo', ssl: true, trustServerCertificate: false, username: 'polardbx_root' },
  );
  const templated = dbtSupport.fromProfileOutput({ host: 'h', database: 's', user: '{{ env_var("U") }}' });
  assert.equal(templated.username, undefined);
  assert.equal(templated.port, 3306);
  assert.equal(templated.ssl, false);
  assert.equal(withEmptyDefault("{{ env_var('db-password-x') }}"), '{{ env_var("db-password-x", "") }}');
  assert.equal(withEmptyDefault('plain'), 'plain');
});

test('JDBC URLs for MySQL Connector/J', () => {
  assert.equal(rosettaSupport.toJdbcUrl(conn()), 'jdbc:mysql://pxc.example.com:3306/sales?sslMode=DISABLED');
  assert.equal(rosettaSupport.toJdbcUrl(conn({ ssl: true, port: '' })), 'jdbc:mysql://pxc.example.com:3306/sales?sslMode=VERIFY_IDENTITY');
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
  const answer = await query(conn(), 'SELECT ...', {});
  assert.equal(answer.success, true);
  assert.deepEqual(answer.data, [
    { id: '9007199254740993', amount: '10.50', placed: '2024-02-29', note: 'a', note_2: 'b', raw: '0xCAFE', column7: 7, j: '{"k":1}' },
  ]);
  assert.deepEqual(answer.fields.map((f) => f.name), ['id', 'amount', 'placed', 'note', 'note_2', 'raw', 'column7', 'j']);
  assert.equal(answer.rowCount, 1);
});

test('several statements run one by one on one connection and show the last result', async () => {
  const driver = makeDriver((sql) => {
    if (sql.startsWith('INSERT')) return [{ affectedRows: 3 }, undefined];
    if (sql.startsWith('SET')) return [{ affectedRows: 0 }, undefined];
    return [[[sql.slice(-1)]], [field('n')]];
  });
  setDriver(driver);
  assert.deepEqual((await query(conn(), "SELECT 1; SELECT ';' -- ;\n;SELECT 2", {})).data, [{ n: '2' }]);
  assert.deepEqual(driver.created[0].statements.map((s) => s.sql), ['SELECT 1', "SELECT ';' -- ;", 'SELECT 2']);
  assert.deepEqual(await query(conn(), 'INSERT INTO t VALUES (1), (2), (3);', {}), { success: true, data: [], fields: [], rowCount: 3 });
  assert.deepEqual(await query(conn(), 'SELECT 1; SET @x = 1', {}), { success: true, data: [], fields: [], rowCount: 0 });
  assert.equal(driver.created.length, 1);
});

test('statements split at semicolons outside strings, names, comments, hints and parentheses', () => {
  assert.deepEqual(splitStatements('SELECT 1'), ['SELECT 1']);
  assert.deepEqual(splitStatements("SELECT 'a;b', `c;d`, \"e;f\"; SELECT 2;"), ["SELECT 'a;b', `c;d`, \"e;f\"", 'SELECT 2']);
  assert.deepEqual(splitStatements("SELECT 'it\\'s; ok'; SELECT 'x''; y'"), ["SELECT 'it\\'s; ok'", "SELECT 'x''; y'"]);
  assert.deepEqual(splitStatements('/*+TDDL: node(0); */ SELECT 1; # a;b\nSELECT 2'), ['/*+TDDL: node(0); */ SELECT 1', 'SELECT 2']);
  // Line comments before a statement are left out (PolarDB-X refuses
  // "-- note\nUSE demo"); hints and trailing comments stay.
  assert.deepEqual(splitStatements('-- a\n# b\n--\nUSE demo; SELECT 1 -- t\n'), ['USE demo', 'SELECT 1 -- t']);
  assert.deepEqual(splitStatements('SELECT 1; -- only a comment;\n ;  '), ['SELECT 1']);
  assert.deepEqual(splitStatements('SELECT 5--3; SELECT 2'), ['SELECT 5--3', 'SELECT 2']);
  assert.deepEqual(splitStatements(''), ['']);
});

test('queries share one connection per setting; the test opens its own', async () => {
  const driver = makeDriver(() => [[[1]], [field('ok', 8)]]);
  setDriver(driver);
  await query(conn(), 'SELECT 1', {});
  await query(conn(), 'SELECT 2', {});
  assert.equal(driver.created.length, 1);
  assert.equal(clients.size, 1);
  setDriver(makeDriver(() => [[{ ok: 1 }], [field('ok', 8)]]));
  assert.equal(await extension.internals.test(conn()), true);
  setDriver(makeDriver(() => [[], []]));
  await assert.rejects(extension.internals.test(conn({ host: 'unreachable' })), /Nothing answers at/);
});

test('Stop kills the running statement from a second connection', async () => {
  const driver = makeDriver(() => [[[1]], [field('x')]]);
  setDriver(driver);
  let cancel = null;
  const running = query(conn(), 'WAIT', { onCancelable: (fn) => (cancel = fn) });
  await new Promise((resolve) => setTimeout(resolve, 20));
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  const [first, second] = driver.created;
  assert.equal(second.statements[0].sql, `KILL QUERY ${first.threadId}`);
  assert.equal(second.config.database, undefined);
  assert.equal(second.ended, true);
  assert.equal(first.ended, false);
});

test('a stopped SLEEP() that ends with a result still reads as cancelled, and later statements do not run', async () => {
  const driver = makeDriver(() => [[[2]], [field('x')]]);
  setDriver(driver);
  let cancel = null;
  const running = query(conn(), 'SLEEP; SELECT 2', { onCancelable: (fn) => (cancel = fn) });
  await new Promise((resolve) => setTimeout(resolve, 20));
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  assert.deepEqual(driver.created[0].statements.map((s) => s.sql), ['SLEEP']);
  assert.equal(wasCancelled({ errno: 1317 }), true);
  assert.equal(wasCancelled({ errno: 8002 }), true);
  assert.equal(wasCancelled({ message: 'ERR_USER_CANCELED' }), true);
  assert.equal(wasCancelled({ errno: 1146 }), false);
});

test("errors come back with PolarDB-X's message, without trace ids; network errors in plain words", async () => {
  setDriver(
    makeDriver(() => {
      throw Object.assign(new Error('x'), {
        errno: 4006,
        sqlMessage: "[1cbad91199400000-2][172.17.0.15:8527][demo]ERR-CODE: [PXC-4006][ERR_TABLE_NOT_EXIST] Table 'nope' doesn't exist. ",
      });
    }),
  );
  assert.deepEqual(await query(conn(), 'SELECT * FROM nope', {}), { success: false, error: "Table 'nope' doesn't exist." });
  assert.equal(cleanMessage('[1c][10.0.0.1:3306][polardbx]No database selected'), 'No database selected');
  assert.equal(cleanMessage('plain'), 'plain');
  assert.match(messageOf({ code: 'ECONNREFUSED', address: 'h', port: 3306 }), /Nothing answers at h:3306/);
  assert.match(messageOf({ code: 'ENOTFOUND', hostname: 'nohost' }), /nohost was not found/);
  assert.match(messageOf({ code: 'PROTOCOL_CONNECTION_LOST', message: 'lost' }), /closed the connection/);
  assert.equal(messageOf(null), 'Unknown error');
});

// ---------------------------------------------------------- Data tree

const columnRow = (schema, table, name, position, columnType, extra = {}) => ({
  TABLE_SCHEMA: schema,
  TABLE_NAME: table,
  COLUMN_NAME: name,
  ORDINAL_POSITION: position,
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

const metaRow = (schema, table, type, method, expr, part, extra = {}) => ({
  TABLE_SCHEMA: schema,
  TABLE_NAME: table,
  INDEX_NAME: '',
  TABLE_TYPE: type,
  TG_NAME: `${table}_tg`,
  PART_METHOD: method,
  PART_EXPR: expr,
  PART_NAME: part,
  SUBPART_METHOD: null,
  SUBPART_EXPR: null,
  ...extra,
});

const clusterDriver = (seen = []) =>
  makeDriver((sql, options, connection) => {
    seen.push({ sql, values: options.values, database: connection.database });
    if (sql === 'SHOW FULL DATABASES') {
      return [[{ DATABASE: 'demo', MODE: 'auto' }, { DATABASE: 'legacy', MODE: 'drds' }, { DATABASE: 'information_schema', MODE: 'drds' }]];
    }
    if (/information_schema\.TABLES /.test(sql)) {
      return [
        [
          { TABLE_SCHEMA: 'demo', TABLE_NAME: 'flights', TABLE_TYPE: 'BASE TABLE' },
          { TABLE_SCHEMA: 'demo', TABLE_NAME: 'carriers', TABLE_TYPE: 'BASE TABLE' },
          { TABLE_SCHEMA: 'legacy', TABLE_NAME: 'orders', TABLE_TYPE: 'BASE TABLE' },
        ],
      ];
    }
    if (/information_schema\.VIEWS/.test(sql)) return [[{ TABLE_SCHEMA: 'demo', TABLE_NAME: 'late' }]];
    if (/KEY_COLUMN_USAGE/.test(sql)) {
      return [[{ TABLE_SCHEMA: 'demo', TABLE_NAME: 'flights', COLUMN_NAME: 'id', CONSTRAINT_NAME: 'PRIMARY', ORDINAL_POSITION: 1 }]];
    }
    if (/information_schema\.COLUMNS/.test(sql)) {
      return [
        [
          columnRow('demo', 'flights', 'id', 1, 'bigint(20)', { IS_NULLABLE: 'NO', COLUMN_KEY: 'PRI', NUMERIC_PRECISION: 19 }),
          columnRow('demo', 'flights', 'carrier', 2, 'varchar(8)', { CHARACTER_MAXIMUM_LENGTH: 8 }),
          columnRow('demo', 'carriers', 'code', 1, 'varchar(8)', { IS_NULLABLE: 'NO', COLUMN_KEY: 'PRI' }),
          columnRow('legacy', 'orders', 'id', 1, 'bigint', { IS_NULLABLE: 'NO', COLUMN_KEY: 'PRI', EXTRA: 'auto_increment' }),
          columnRow('legacy', 'orders', 'amount', 2, 'decimal(8,2)', { NUMERIC_PRECISION: 8, NUMERIC_SCALE: 2 }),
        ],
      ];
    }
    if (/PARTITIONS_META/.test(sql)) {
      return [
        [
          metaRow('demo', 'flights', 'PARTITION_TABLE', 'KEY', 'id', 'p1'),
          metaRow('demo', 'flights', 'PARTITION_TABLE', 'KEY', 'id', 'p2'),
          metaRow('demo', 'g_carrier_$9344', 'GSI', 'KEY', 'carrier', 'p1', { INDEX_NAME: 'g_carrier' }),
          metaRow('demo', 'carriers', 'BROADCAST_TABLE', 'KEY', 'code', 'p1'),
        ],
      ];
    }
    if (sql === 'SHOW RULE') {
      assert.equal(connection.database, 'legacy');
      return [
        [
          {
            TABLE_NAME: 'orders',
            BROADCAST: 0,
            DB_PARTITION_KEY: 'id',
            DB_PARTITION_POLICY: 'hash',
            DB_PARTITION_COUNT: '8',
            TB_PARTITION_KEY: 'id',
            TB_PARTITION_POLICY: 'hash',
            TB_PARTITION_COUNT: '2',
          },
        ],
      ];
    }
    if (sql === 'SHOW GLOBAL INDEX') {
      return connection.database === 'demo' ? [[{ SCHEMA: 'demo', TABLE: 'flights', KEY_NAME: 'g_carrier_$9344', INDEX_NAMES: 'carrier' }]] : [[]];
    }
    if (sql === 'DESC `late`') {
      assert.equal(connection.database, 'demo');
      return [[{ Field: 'carrier', Type: 'varchar(8)', Null: 'YES' }, { Field: 'delay', Type: 'integer', Null: 'NO' }]];
    }
    throw new Error(`unexpected ${sql}`);
  });

test('the Data tree gets tables, views (columns from DESC), keys and how each table is partitioned', async () => {
  const seen = [];
  const driver = clusterDriver(seen);
  setDriver(driver);
  const { tables } = await extractSchema(conn());
  assert.deepEqual(
    tables.map((t) => [t.schema, t.name, t.type, t.columns.map((c) => `${c.name}:${c.typeName}`)]),
    [
      ['demo', 'flights', 'TABLE', ['id:bigint', 'carrier:varchar(8)']],
      ['demo', 'carriers', 'TABLE', ['code:varchar(8)']],
      ['legacy', 'orders', 'TABLE', ['id:bigint', 'amount:decimal(8,2)']],
      ['demo', 'late', 'VIEW', ['carrier:varchar(8)', 'delay:integer']],
    ],
  );
  const [flights, carriers, orders, late] = tables;
  assert.deepEqual(flights.columns[0].columnProperties, [
    { key: 'database_mode', value: 'auto' },
    { key: 'polardbx_table', value: 'partitioned' },
    { key: 'partition_by', value: 'KEY(id), 2 partitions' },
    { key: 'partition_key', value: 'true' },
    { key: 'table_group', value: 'flights_tg' },
  ]);
  assert.deepEqual(flights.columns[1].columnProperties.slice(-1), [{ key: 'global_index', value: 'g_carrier' }]);
  assert.equal(flights.columns[0].primaryKey, true);
  assert.equal(flights.columns[1].columnDisplaySize, 8);
  assert.deepEqual(carriers.columns[0].columnProperties, [
    { key: 'database_mode', value: 'auto' },
    { key: 'polardbx_table', value: 'broadcast' },
    { key: 'table_group', value: 'carriers_tg' },
  ]);
  assert.deepEqual(orders.columns[0].columnProperties, [
    { key: 'database_mode', value: 'drds' },
    { key: 'polardbx_table', value: 'partitioned' },
    { key: 'partition_by', value: 'DBPARTITION BY HASH(id), 8 databases; TBPARTITION BY HASH(id), 2 tables each' },
    { key: 'partition_key', value: 'true' },
  ]);
  assert.equal(orders.columns[0].autoincrement, true);
  assert.equal(orders.columns[0].primaryKey, true);
  assert.equal(orders.columns[1].scale, 2);
  assert.equal(late.columns[1].nullable, false);
  // System databases stay out; the extraction has its own connection.
  assert.deepEqual(seen.find((s) => /information_schema\.TABLES /.test(s.sql)).values, ['demo', 'legacy']);
  assert.equal(driver.created.length, 1);
  assert.equal(driver.created[0].ended, true);
});

test('a build without PARTITIONS_META, SHOW RULE or views still gives its tables', async () => {
  setDriver(
    makeDriver((sql) => {
      if (sql === 'SHOW FULL DATABASES') throw new Error('no MODE');
      if (sql === 'SHOW DATABASES') return [[{ Database: 'shop' }, { Database: 'mysql' }]];
      if (/information_schema\.TABLES /.test(sql)) return [[{ TABLE_SCHEMA: 'shop', TABLE_NAME: 't', TABLE_TYPE: 'BASE TABLE' }]];
      if (/information_schema\.COLUMNS/.test(sql)) {
        return [[columnRow('shop', 't', 'a', 1, 'int(11)', { COLUMN_KEY: 'PRI' }), columnRow('shop', 't', 'b', 2, 'int(11)', { COLUMN_KEY: 'PRI' })]];
      }
      throw new Error('not here');
    }),
  );
  const { tables } = await extractSchema(conn());
  assert.equal(tables.length, 1);
  assert.deepEqual(tables[0].columns.map((c) => c.primaryKeySequenceId), [1, 2]);
  assert.deepEqual(tables[0].columns[0].columnProperties, []);
});

test('table layouts read from PARTITIONS_META and SHOW RULE', () => {
  const layouts = autoLayouts([
    metaRow('d', 't', 'PARTITION_TABLE', 'RANGE COLUMNS', 'dep_date', 'p1', { SUBPART_METHOD: 'KEY', SUBPART_EXPR: 'id' }),
    metaRow('d', 't', 'PARTITION_TABLE', 'RANGE COLUMNS', 'dep_date', 'p1'),
    metaRow('d', 't', 'PARTITION_TABLE', 'RANGE COLUMNS', 'dep_date', 'p2'),
    metaRow('d', 's', 'SINGLE_TABLE', 'KEY', 'id', 'p1'),
  ]);
  assert.equal(layouts.get('d.t').partitions, 2);
  assert.equal(layouts.get('d.s').kind, 'single');
  assert.equal(
    partitionLine('range columns', 'dep_date', 2, { method: 'key', expression: 'id' }),
    'RANGE COLUMNS(dep_date), 2 partitions, subpartitioned by KEY(id)',
  );
  assert.equal(partitionLine('KEY', '_drds_implicit_id_', 8), 'KEY(hidden row id), 8 partitions');
  assert.equal(partitionLine('HASH', 'YEAR(d)', 1), 'HASH(YEAR(d)), 1 partition');
  assert.deepEqual(expressionColumns('YEAR(`dep_date`), id'), ['year', 'dep_date', 'id']);
  assert.deepEqual(drdsLayout({ BROADCAST: 1 }), { kind: 'broadcast', keys: [] });
  assert.deepEqual(drdsLayout({ BROADCAST: 0, DB_PARTITION_KEY: '', TB_PARTITION_KEY: '' }), { kind: 'single', keys: [] });
  assert.equal(
    drdsLayout({ BROADCAST: 0, DB_PARTITION_KEY: 'uid', DB_PARTITION_POLICY: 'hash', DB_PARTITION_COUNT: '4', TB_PARTITION_KEY: 'uid', TB_PARTITION_COUNT: '1' }).line,
    'DBPARTITION BY HASH(uid), 4 databases',
  );
  assert.deepEqual(layoutProperties({ mode: '', layout: undefined, column: 'a' }), []);
});

test('the database picker lists the server without a database, with modes', async () => {
  const driver = makeDriver(() => [
    [{ DATABASE: 'b', MODE: 'drds' }, { DATABASE: 'a', MODE: 'auto' }, { DATABASE: '__cdc__', MODE: 'auto' }, { DATABASE: 'polardbx', MODE: 'drds' }],
  ]);
  setDriver(driver);
  assert.deepEqual(await listDatabases(conn({ database: '' })), [
    { name: 'a', mode: 'auto' },
    { name: 'b', mode: 'drds' },
  ]);
  assert.equal(driver.created[0].config.database, undefined);
  assert.equal(driver.created[0].statements[0].sql, 'SHOW FULL DATABASES');
  assert.equal(driver.created[0].ended, true);
  ['information_schema', 'performance_schema', 'mysql', 'sys', 'polardbx', '__cdc__'].forEach((n) => assert.ok(SYSTEM_DATABASES.includes(n), n));
});

test('Check server gives versions, compute and storage nodes and the database mode', async () => {
  setDriver(
    makeDriver((sql) => {
      if (sql === 'SELECT POLARDB_VERSION()') {
        return [
          [
            { TYPE: 'Product', VERSION: 'PolarDB V2.0', RELEASE_DATE: 'Distributed Edition' },
            { TYPE: 'CN', VERSION: '2.4.0.5.4.19', RELEASE_DATE: 'SNAPSHOT' },
            { TYPE: 'DN', VERSION: '2.4.0.8.4.19', RELEASE_DATE: '20240430' },
          ],
        ];
      }
      if (sql === 'SHOW MPP') {
        return [[{ ID: 'x', NODE: '10.0.0.5:3306', ROLE: 'W', LEADER: 'Y' }, { ID: 'y', NODE: '10.0.0.6:3306', ROLE: 'R', LEADER: 'N' }]];
      }
      if (sql === 'SHOW STORAGE') {
        return [
          [
            { STORAGE_INST_ID: 'dn_0', INST_KIND: 'MASTER', IS_HEALTHY: 'true' },
            { STORAGE_INST_ID: 'dn_1', INST_KIND: 'MASTER', IS_HEALTHY: 'false' },
            { STORAGE_INST_ID: 'meta', INST_KIND: 'META_DB', IS_HEALTHY: 'true' },
          ],
        ];
      }
      if (sql === 'SHOW FULL DATABASES') return [[{ DATABASE: 'sales', MODE: 'auto' }]];
      throw new Error('?');
    }),
  );
  assert.deepEqual((await checkServer(conn())).lines, [
    'PolarDB V2.0 Distributed Edition',
    'Versions: CN 2.4.0.5.4.19, DN 2.4.0.8.4.19',
    'Compute nodes: 2 (10.0.0.5:3306, leader; 10.0.0.6:3306, read-only)',
    'Storage nodes: 2 data nodes (dn_0, dn_1) and the metadata store; 1 not healthy',
    'Database sales: AUTO mode (PARTITION BY ..., BROADCAST, SINGLE)',
  ]);
  // A server that hides the cluster statements still answers.
  setDriver(
    makeDriver((sql) => {
      if (sql === 'SELECT VERSION() AS version') return [[{ version: '8.0.32-X' }]];
      if (sql === 'SHOW FULL DATABASES') return [[{ DATABASE: 'other', MODE: 'drds' }]];
      throw new Error('denied');
    }),
  );
  assert.deepEqual((await checkServer(conn())).lines, ['Server version 8.0.32-X', 'Database sales: not found on this server']);
});

// ------------------------------------------------------------ helpers

test('helpers', () => {
  assert.deepEqual(uniqueNames([{ name: 'a' }, { name: 'a' }, {}]), ['a', 'a_2', 'column3']);
  assert.equal(typeLabel({ COLUMN_TYPE: 'bigint(20) unsigned' }), 'bigint unsigned');
  assert.equal(typeLabel({ Type: 'int(11)' }), 'int');
  assert.equal(toCell(new Date('2024-01-01T00:00:00Z')), '2024-01-01T00:00:00.000Z');
  assert.equal(sameTarget(conn(), conn({ host: 'PXC.example.com', port: '3306', name: 'x' })), true);
  assert.equal(sameTarget(conn(), conn({ database: 'other' })), false);
  assert.equal(nameHint(conn()), 'sales');
  assert.equal(nameHint(conn({ database: '' })), 'pxc.example.com');
  assert.match(agentHint(), /PolarDB-X/);
  assert.match(agentHint(), /BROADCAST/);
  assert.match(agentHint(), /DBPARTITION BY/);
  assert.match(agentHint(), /no temporary tables/);
  assert.equal(descriptor.sql.rules.quote, 'backtick');
});

test("notebooks: Studio's row cap goes on the query itself, so ORDER BY holds", () => {
  const wrap = (q) => `SELECT * FROM (\n${q}\n) AS rs_result LIMIT 5`;
  assert.equal(studioPaging(wrap('SELECT a FROM t ORDER BY a DESC')), 'SELECT a FROM t ORDER BY a DESC\nLIMIT 5');
  assert.equal(studioPaging(wrap('SELECT a FROM t;  ')), 'SELECT a FROM t\nLIMIT 5');
  assert.equal(studioPaging(wrap('SELECT a FROM t -- note')), 'SELECT a FROM t -- note\nLIMIT 5');
  assert.equal(studioPaging(wrap('SELECT a FROM t LIMIT 2')), wrap('SELECT a FROM t LIMIT 2'));
  assert.equal(
    studioPaging(wrap("SELECT `limit`, 'LIMIT' AS s FROM (SELECT a FROM t LIMIT 3) q # LIMIT")),
    "SELECT `limit`, 'LIMIT' AS s FROM (SELECT a FROM t LIMIT 3) q # LIMIT\nLIMIT 5",
  );
  assert.equal(studioPaging('SELECT a FROM t'), 'SELECT a FROM t');
  assert.equal(studioPaging(undefined), undefined);
});
