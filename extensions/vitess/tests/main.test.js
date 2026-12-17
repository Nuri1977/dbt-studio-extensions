// The main half against a stand-in for the mysql2 driver: what Studio is
// given, the session settings, the dbt profile, the JDBC URL, results,
// Stop (KILL QUERY, or closing the connection where vtgate refuses KILL),
// the keyspace tree with vindexes, and the topology panel.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const extension = require('../main.js');
const {
  descriptor,
  dbtSupport,
  rosettaSupport,
  toConfig,
  sessionStatements,
  targetOf,
  validate,
  query,
  extractSchema,
  listKeyspaces,
  topology,
  shardOrder,
  vindexProperties,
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
  isSystemDatabase,
  setDriver,
  CANCELLED,
  CANCELLED_NO_KILL,
} = extension.internals;

// ------------------------------------------------- a stand-in driver

// `answer(sql, options, connection)` gives [rows, fields] or throws. A
// statement 'SLEEP' runs until KILL QUERY names its connection (and then
// ends with a result, as MySQL's SLEEP does), or until its socket is
// closed. With `refuseKill`, KILL fails as on a default vtgate.
const makeDriver = (answer, { refuseKill = false } = {}) => {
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
      stream: {
        destroyed: false,
        destroy() {
          connection.stream.destroyed = true;
          connection.ended = true;
          const stop = running.get(connection.threadId);
          running.delete(connection.threadId);
          if (stop) stop(Object.assign(new Error('Connection lost: The server closed the connection.'), { code: 'PROTOCOL_CONNECTION_LOST' }));
        },
      },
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
          running.set(connection.threadId, (error) =>
            error ? callback(error) : callback(null, [[0]], [{ name: 'SLEEP(20)', columnType: 8 }]),
          );
          return;
        }
        const kill = /^KILL QUERY (\d+)$/.exec(sql);
        setImmediate(() => {
          if (kill) {
            if (refuseKill) {
              callback(Object.assign(new Error('VT07001: kill statement execution not permitted.'), { errno: 1095 }));
              return;
            }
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
const ok = () => [{ affectedRows: 0 }, undefined];

const conn = (extra) => ({
  type: 'vitess',
  name: 'shop',
  flavor: 'vitess',
  host: 'vtgate.example.com',
  port: 3306,
  username: 'analyst',
  password: 'secret',
  keyspace: 'commerce',
  tabletType: 'primary',
  workload: 'oltp',
  queryTimeoutMs: 0,
  ssl: false,
  trustServerCertificate: false,
  ...extra,
});

const refs = {
  env: (name) => `{{ env_var("db-${name}-shop") }}`,
  envInt: (name) => `{{ env_var("db-${name}-shop") | int }}`,
};

// A small Vitess: a sharded keyspace `commerce` (two shards) and an
// unsharded `lookup`, as vtgate answers through information_schema (with
// the shard's own database name).
const cluster = (overrides = {}) => (sql, options) => {
  if (overrides[sql]) return overrides[sql](sql, options);
  if (sql === 'SHOW VITESS_SHARDS') return [[{ Shards: 'commerce/80-' }, { Shards: 'commerce/-80' }, { Shards: 'lookup/0' }], [field('Shards')]];
  if (sql === 'SHOW VSCHEMA KEYSPACES') {
    return [[{ Keyspace: 'commerce', Sharded: 'true' }, { Keyspace: 'lookup', Sharded: 'false' }], [field('Keyspace')]];
  }
  if (sql === 'SHOW VITESS_TABLETS') {
    const tablets = [];
    [['commerce', '-80'], ['commerce', '80-'], ['lookup', '0']].forEach(([keyspace, shard]) =>
      ['PRIMARY', 'REPLICA', 'RDONLY'].forEach((type) =>
        tablets.push({ Cell: 'zone1', Keyspace: keyspace, Shard: shard, TabletType: type, State: 'SERVING', Alias: `zone1-${tablets.length}` }),
      ),
    );
    return [tablets, [field('Keyspace')]];
  }
  if (sql === 'SELECT @@version AS version') return [[{ version: '8.0.40-Vitess' }], [field('version')]];
  if (sql.startsWith('USE ')) return ok();
  if (sql === 'SHOW VSCHEMA TABLES') return [[{ Tables: 'customers' }, { Tables: 'orders' }, { Tables: 'tracked_only' }], [field('Tables')]];
  if (sql.startsWith('SHOW VSCHEMA VINDEXES ON `commerce`.`customers`')) {
    return [[{ Columns: 'customer_id', Name: 'hash', Type: 'hash' }, { Columns: 'email', Name: 'email_lookup', Type: 'consistent_lookup_unique' }], [field('Columns')]];
  }
  if (sql.startsWith('SHOW VSCHEMA VINDEXES ON `commerce`.`orders`')) return [[{ Columns: 'customer_id', Name: 'hash', Type: 'hash' }], [field('Columns')]];
  if (sql.startsWith('SHOW VSCHEMA VINDEXES ON')) {
    throw Object.assign(new Error("VT05005: table 'tracked_only' does not exist in keyspace 'commerce'"), { errno: 1146 });
  }
  if (/FROM information_schema\.TABLES/.test(sql)) {
    if (options.values[0] === 'commerce') {
      return [[{ TABLE_NAME: 'customers', TABLE_TYPE: 'BASE TABLE' }, { TABLE_NAME: 'orders', TABLE_TYPE: 'BASE TABLE' }, { TABLE_NAME: 'big_orders', TABLE_TYPE: 'VIEW' }], []];
    }
    return [[{ TABLE_NAME: 'countries', TABLE_TYPE: 'BASE TABLE' }], []];
  }
  if (/FROM information_schema\.COLUMNS/.test(sql)) {
    const column = (table, name, position, type, key = '') => ({
      TABLE_NAME: table, COLUMN_NAME: name, ORDINAL_POSITION: position, DATA_TYPE: type.split('(')[0], COLUMN_TYPE: type,
      IS_NULLABLE: key === 'PRI' ? 'NO' : 'YES', COLUMN_KEY: key, EXTRA: '', NUMERIC_PRECISION: null, NUMERIC_SCALE: null, CHARACTER_MAXIMUM_LENGTH: null,
    });
    if (options.values[0] === 'commerce') {
      return [[
        column('big_orders', 'order_id', 1, 'bigint'),
        column('customers', 'customer_id', 1, 'bigint(20)', 'PRI'),
        column('customers', 'email', 2, 'varchar(120)'),
        column('orders', 'order_id', 1, 'bigint', 'PRI'),
        column('orders', 'customer_id', 2, 'bigint', 'PRI'),
        column('orders', 'total', 3, 'decimal(10, 2)'),
      ], []];
    }
    return [[column('countries', 'code', 1, 'char(2)', 'PRI')], []];
  }
  throw new Error(`unexpected statement: ${sql}`);
};

test.afterEach(async () => {
  await closeAllClients();
});

// --------------------------------------------------------- activation

test('registers one connection with dbt and Rosetta support, the keyspace picker and the topology panel', async () => {
  const registered = [];
  const handlers = {};
  extension.activate({
    connections: { register: (connection) => registered.push(connection) },
    ipc: { handle: (channel, fn) => { handlers[channel] = fn; } },
    log: { info() {} },
  });
  assert.equal(registered.length, 1);
  const [connection] = registered;
  assert.equal(connection.descriptor.type, 'vitess');
  assert.equal(connection.descriptor.displayName, 'Vitess / PlanetScale');
  assert.ok(connection.descriptor.aliases.includes('planetscale'));
  assert.equal(connection.descriptor.capabilities.dbt, true);
  assert.equal(connection.descriptor.lineageDialect, 'mysql');
  assert.deepEqual(connection.descriptor.sql.rules, { quote: 'backtick', folding: 'none', limit: 'limit' });
  assert.equal(connection.integrations['rosetta.dbt'].adapterType, 'mysql');
  assert.equal(connection.integrations['rosetta.dbt'].adapterPackage, 'dbt-mysql');
  assert.equal(typeof connection.integrations['rosetta.rosetta-cli'].toJdbcUrl, 'function');
  ['validate', 'test', 'query', 'extractSchema', 'sameTarget', 'nameHint', 'agentHint', 'dispose'].forEach(
    (name) => assert.equal(typeof connection[name], 'function', name),
  );
  assert.deepEqual(Object.keys(handlers).sort(), ['vitess:list-keyspaces', 'vitess:topology']);

  setDriver(makeDriver(cluster()));
  assert.deepEqual(await handlers['vitess:list-keyspaces']({}, conn()), {
    ok: true,
    items: [
      { name: 'commerce', sharded: true, shards: ['-80', '80-'] },
      { name: 'lookup', sharded: false, shards: ['0'] },
    ],
  });
  assert.deepEqual(await handlers['vitess:list-keyspaces']({}, conn({ host: '' })), { ok: false, error: 'Host is required' });
  assert.deepEqual(await handlers['vitess:topology']({}, undefined), { ok: false, error: 'Host is required' });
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

test('validate asks for the host, a port in range, the user, the keyspace and known settings', async () => {
  await validate(conn());
  await validate(conn({ port: '', tabletType: undefined, workload: undefined, queryTimeoutMs: '' }));
  await assert.rejects(validate(conn({ host: ' ' })), /Host is required/);
  await assert.rejects(validate(conn({ port: 'abc' })), /Port must be a number/);
  await assert.rejects(validate(conn({ port: 70000 })), /Port must be a number/);
  await assert.rejects(validate(conn({ username: '' })), /User is required/);
  await assert.rejects(validate(conn({ keyspace: '  ' })), /Keyspace is required/);
  await assert.rejects(validate(conn({ keyspace: 'commerce@replica' })), /tablet type in its own field/);
  await assert.rejects(validate(conn({ tabletType: 'spare' })), /primary, replica or rdonly/);
  await assert.rejects(validate(conn({ workload: 'dss' })), /OLTP or OLAP/);
  await assert.rejects(validate(conn({ queryTimeoutMs: -5 })), /Query timeout/);
});

// ------------------------------------------------------ driver config

test('driver settings: keyspace@tablet type as the database, text for dates and big numbers', () => {
  const config = toConfig(conn());
  assert.equal(config.host, 'vtgate.example.com');
  assert.equal(config.port, 3306);
  assert.equal(config.user, 'analyst');
  assert.equal(config.database, 'commerce');
  assert.equal(config.ssl, undefined);
  assert.equal(config.multipleStatements, true);
  assert.equal(config.dateStrings, true);
  assert.equal(config.bigNumberStrings, true);
  assert.equal(config.decimalNumbers, false);

  assert.equal(toConfig(conn({ tabletType: 'replica' })).database, 'commerce@replica');
  assert.equal(toConfig(conn({ tabletType: 'rdonly' })).database, 'commerce@rdonly');
  assert.equal(targetOf(conn({ keyspace: '', tabletType: 'replica' })), '@replica');
  assert.equal(targetOf(conn({ keyspace: '' })), undefined);
  assert.equal(toConfig(conn({ port: '' })).port, 3306);
  assert.deepEqual(toConfig(conn({ ssl: true })).ssl, { rejectUnauthorized: true });
  assert.deepEqual(toConfig(conn({ ssl: true, trustServerCertificate: true })).ssl, { rejectUnauthorized: false });
  // PlanetScale: always TLS, always a checked certificate.
  assert.deepEqual(toConfig(conn({ flavor: 'planetscale', ssl: false, trustServerCertificate: true })).ssl, { rejectUnauthorized: true });
});

test('session settings: OLAP workload and the query timeout', () => {
  assert.deepEqual(sessionStatements(conn()), []);
  assert.deepEqual(sessionStatements(conn({ workload: 'olap' })), ["SET workload = 'olap'"]);
  assert.deepEqual(sessionStatements(conn({ queryTimeoutMs: '2500.7' })), ['SET query_timeout = 2500']);
  assert.deepEqual(sessionStatements(conn({ workload: 'olap', queryTimeoutMs: 1000 })), ["SET workload = 'olap'", 'SET query_timeout = 1000']);
});

test('a new query connection runs the session settings first, and settings make separate connections', async () => {
  const driver = makeDriver((sql) => (sql.startsWith('SET') ? ok() : [[[1]], [field('n', 8)]]));
  setDriver(driver);
  await query(conn({ workload: 'olap', queryTimeoutMs: 1500 }), 'SELECT 1 AS n');
  await query(conn({ workload: 'olap', queryTimeoutMs: 1500 }), 'SELECT 1 AS n');
  await query(conn(), 'SELECT 1 AS n');
  assert.equal(driver.created.length, 2);
  assert.deepEqual(driver.created[0].statements.map((s) => s.sql), ["SET workload = 'olap'", 'SET query_timeout = 1500', 'SELECT 1 AS n', 'SELECT 1 AS n']);
  assert.deepEqual(driver.created[1].statements.map((s) => s.sql), ['SELECT 1 AS n']);
});

// ---------------------------------------------------------------- dbt

test('dbt profile: dbt-mysql on the primary keyspace, secrets kept out of the file', () => {
  assert.deepEqual(dbtSupport.toProfileOutput(conn({ tabletType: 'replica', workload: 'olap' }), refs), {
    type: 'mysql',
    server: 'vtgate.example.com',
    port: 3306,
    username: '{{ env_var("db-user-shop") }}',
    password: '{{ env_var("db-password-shop", "") }}',
    schema: 'commerce',
    ssl_disabled: true,
    threads: 4,
  });
  assert.equal(dbtSupport.toProfileOutput(conn({ flavor: 'planetscale' }), refs).ssl_disabled, false);
  assert.equal(dbtSupport.toProfileOutput(conn({ ssl: true }), refs).ssl_disabled, false);
  assert.doesNotMatch(JSON.stringify(dbtSupport.toProfileOutput(conn(), refs)), /secret|analyst/);
});

test('a dbt profile reads back into a connection, PlanetScale recognised by its host', () => {
  assert.deepEqual(
    dbtSupport.fromProfileOutput({ type: 'mysql', server: 'vtgate.local', port: 15306, schema: 'commerce', username: 'dbt', ssl_disabled: true }),
    {
      flavor: 'vitess',
      host: 'vtgate.local',
      port: 15306,
      keyspace: 'commerce',
      tabletType: 'primary',
      workload: 'oltp',
      ssl: false,
      trustServerCertificate: false,
      username: 'dbt',
    },
  );
  const planetscale = dbtSupport.fromProfileOutput({ server: 'aws.connect.psdb.cloud', schema: 'shop@replica', username: '{{ env_var("U") }}' });
  assert.equal(planetscale.flavor, 'planetscale');
  assert.equal(planetscale.keyspace, 'shop');
  assert.equal(planetscale.ssl, true);
  assert.equal(planetscale.port, 3306);
  assert.equal(planetscale.username, undefined);
});

test('the password reference gets an empty default, other text is left alone', () => {
  assert.equal(withEmptyDefault('{{ env_var("db-password-x") }}'), '{{ env_var("db-password-x", "") }}');
  assert.equal(withEmptyDefault("{{ env_var('db-password-x') }}"), '{{ env_var("db-password-x", "") }}');
  assert.equal(withEmptyDefault('plain'), 'plain');
  assert.equal(withEmptyDefault(undefined), undefined);
});

test('JDBC URLs for MySQL Connector/J through vtgate', () => {
  assert.equal(rosettaSupport.toJdbcUrl(conn()), 'jdbc:mysql://vtgate.example.com:3306/commerce?sslMode=DISABLED');
  assert.equal(rosettaSupport.toJdbcUrl(conn({ ssl: true })), 'jdbc:mysql://vtgate.example.com:3306/commerce?sslMode=VERIFY_IDENTITY');
  assert.equal(rosettaSupport.toJdbcUrl(conn({ ssl: true, trustServerCertificate: true })), 'jdbc:mysql://vtgate.example.com:3306/commerce?sslMode=REQUIRED');
  assert.equal(
    rosettaSupport.toJdbcUrl(conn({ flavor: 'planetscale', host: 'aws.connect.psdb.cloud', keyspace: 'shop', trustServerCertificate: true })),
    'jdbc:mysql://aws.connect.psdb.cloud:3306/shop?sslMode=VERIFY_IDENTITY',
  );
});

// ------------------------------------------------------------- queries

test("a result set comes back as rows; vtgate's literal names lose their type note", async () => {
  setDriver(
    makeDriver(() => [
      [[1, '9007199254740993', '12.50', '2026-03-01 07:15:00', Buffer.from([0xab]), { a: 1 }, null]],
      [field(':vtg1 /* INT64 */', 8), field('id', 8), field('fare', 246), field('dep_time', 12), field('raw', 252), field('doc', 245), field('id', 8)],
    ]),
  );
  const result = await query(conn(), 'SELECT 1, id, fare, dep_time, raw, doc, id FROM flights');
  assert.equal(result.success, true);
  assert.deepEqual(result.fields.map((f) => f.name), [':vtg1', 'id', 'fare', 'dep_time', 'raw', 'doc', 'id_2']);
  assert.deepEqual(result.data[0], {
    ':vtg1': 1, id: '9007199254740993', fare: '12.50', dep_time: '2026-03-01 07:15:00', raw: '0xAB', doc: '{"a":1}', id_2: null,
  });
  assert.equal(result.rowCount, 1);
});

test('several statements show the last result; a command its affected rows', async () => {
  setDriver(
    makeDriver((sql) => {
      if (sql.startsWith('INSERT')) return [{ affectedRows: 3 }, undefined];
      return [[[[1]], [[2]]], [[field('a', 8)], [field('b', 8)]]];
    }),
  );
  assert.deepEqual((await query(conn(), 'SELECT 1 AS a; SELECT 2 AS b')).data, [{ b: 2 }]);
  const insert = await query(conn(), 'INSERT INTO t (id) VALUES (1), (2), (3)');
  assert.deepEqual(insert, { success: true, data: [], fields: [], rowCount: 3 });
});

test('Stop kills the running statement with KILL QUERY and the connection is kept', async () => {
  const driver = makeDriver(() => [[[1]], [field('n', 8)]]);
  setDriver(driver);
  let cancel = null;
  const running = query(conn(), 'SLEEP', { onCancelable: (fn) => (cancel = fn) });
  while (!cancel) await new Promise((resolve) => setImmediate(resolve));
  await cancel();
  assert.deepEqual(await running, { success: false, error: CANCELLED });
  const killer = driver.created[1];
  assert.equal(killer.statements[0].sql, `KILL QUERY ${driver.created[0].threadId}`);
  assert.equal(killer.config.database, undefined);
  assert.equal(driver.created[0].stream.destroyed, false);
  // The same connection runs the next statement.
  assert.equal((await query(conn(), 'SELECT 1 AS n')).success, true);
  assert.equal(driver.created.length, 2);
});

test('Stop on a vtgate that refuses KILL closes the connection and says so; the next query reconnects', async () => {
  const driver = makeDriver(() => [[[1]], [field('n', 8)]], { refuseKill: true });
  setDriver(driver);
  let cancel = null;
  const running = query(conn(), 'SLEEP', { onCancelable: (fn) => (cancel = fn) });
  while (!cancel) await new Promise((resolve) => setImmediate(resolve));
  await cancel();
  const answer = await running;
  assert.equal(answer.success, false);
  assert.equal(answer.error, CANCELLED_NO_KILL);
  assert.match(answer.error, /--allow-kill-statement/);
  assert.equal(driver.created[0].stream.destroyed, true);
  assert.equal(clients.size, 0);
  assert.equal((await query(conn(), 'SELECT 1 AS n')).success, true);
  assert.equal(driver.created.length, 3);
});

test("errors: vtgate's text, with what to do about the row limit, the timeout and replica writes", async () => {
  const fail = (message, extra = {}) => () => {
    throw Object.assign(new Error(message), extra);
  };
  setDriver(makeDriver(fail('target: demo.0.primary: vttablet: rpc error: code = Aborted desc = Row count exceeded 10000', { errno: 1317 })));
  const rows = await query(conn(), 'SELECT * FROM big');
  assert.equal(rows.success, false);
  // 1317 is not read as a Stop: only Stop is.
  assert.doesNotMatch(rows.error, /^Query cancelled/);
  assert.match(rows.error, /Workload to OLAP/);
  await closeAllClients();
  setDriver(makeDriver(fail('Query execution was interrupted, maximum statement execution time exceeded', { errno: 3024 })));
  assert.match((await query(conn(), 'SELECT SLEEP(9)')).error, /query timeout/);
  await closeAllClients();
  setDriver(makeDriver(fail('supported only for primary tablet type, current type: replica', { errno: 1105 })));
  assert.match((await query(conn({ tabletType: 'replica' }), 'INSERT INTO t VALUES (1)')).error, /writes need Tablet type primary/);
  assert.equal(messageOf({ code: 'ECONNREFUSED', address: '127.0.0.1', port: 15306 }), 'Nothing answers at 127.0.0.1:15306. Is vtgate listening on this port?');
  assert.equal(messageOf({ code: 'ENOTFOUND', hostname: 'nope' }), 'The host nope was not found');
  assert.equal(messageOf({ sqlMessage: "VT05005: table 'x' does not exist" }), "VT05005: table 'x' does not exist");
  assert.equal(messageOf(null), 'Unknown error');
});

test('Test Connection opens its own connection with the session settings and reports failures in words', async () => {
  const driver = makeDriver((sql) => (sql.startsWith('SET') ? ok() : [[{ ok: 1 }], [field('ok', 8)]]));
  setDriver(driver);
  const registered = [];
  extension.activate({ connections: { register: (c) => registered.push(c) }, ipc: { handle() {} }, log: { info() {} } });
  assert.equal(await registered[0].test(conn({ workload: 'olap' })), true);
  assert.deepEqual(driver.created[0].statements.map((s) => s.sql), ["SET workload = 'olap'", 'SELECT 1 AS ok']);
  assert.equal(driver.created[0].ended, true);
  await assert.rejects(registered[0].test(conn({ host: 'unreachable' })), /Nothing answers/);
});

// ------------------------------------------------------- the Data tree

test('the Data tree: keyspaces on top, shard database names put back, vindexes on sharded columns', async () => {
  const driver = makeDriver(cluster());
  setDriver(driver);
  const { tables } = await extractSchema(conn({ tabletType: 'replica' }));
  assert.deepEqual(tables.map((t) => `${t.schema}.${t.name}:${t.type}`), [
    'commerce.big_orders:VIEW',
    'commerce.customers:TABLE',
    'commerce.orders:TABLE',
    'lookup.countries:TABLE',
  ]);
  const customers = tables.find((t) => t.name === 'customers');
  assert.equal(customers.columns[0].typeName, 'bigint');
  assert.equal(customers.columns[0].primaryKey, true);
  assert.deepEqual(customers.columns[0].columnProperties, [{ key: 'primary_vindex', value: 'hash (hash)' }]);
  assert.deepEqual(customers.columns[1].columnProperties, [{ key: 'vindex', value: 'email_lookup (consistent_lookup_unique)' }]);
  const orders = tables.find((t) => t.name === 'orders');
  assert.deepEqual(orders.columns.map((c) => c.primaryKeySequenceId), [1, 2, 0]);
  assert.equal(orders.columns[2].typeName, 'decimal(10,2)');
  // Unsharded keyspaces have no vindexes, and none is asked for.
  assert.deepEqual(tables.find((t) => t.name === 'countries').columns[0].columnProperties, []);
  const side = driver.created[0];
  assert.equal(side.config.database, undefined);
  assert.ok(side.statements.some((s) => s.sql === 'USE `commerce`'));
  assert.ok(!side.statements.some((s) => /VINDEXES ON `lookup`/.test(s.sql)));
  assert.equal(side.ended, true);
});

test('keyspaces come from SHOW DATABASES and the shard names where SHOW VSCHEMA KEYSPACES is refused', async () => {
  setDriver(
    makeDriver(
      cluster({
        'SHOW VSCHEMA KEYSPACES': () => {
          throw new Error('syntax error');
        },
        'SHOW DATABASES': () => [[['commerce'], ['information_schema'], ['lookup'], ['mysql'], ['_vt'], ['vt_commerce']], [field('Database')]],
      }),
    ),
  );
  assert.deepEqual(await listKeyspaces(conn()), [
    { name: 'commerce', sharded: true, shards: ['-80', '80-'] },
    { name: 'lookup', sharded: false, shards: ['0'] },
  ]);
});

test('the topology panel: version, shards and tablets; refused parts come back empty', async () => {
  setDriver(makeDriver(cluster()));
  const found = await topology(conn());
  assert.equal(found.version, '8.0.40-Vitess');
  assert.equal(found.tabletsListed, true);
  const commerce = found.keyspaces.find((k) => k.name === 'commerce');
  assert.deepEqual(commerce.shards, ['-80', '80-']);
  assert.equal(commerce.tablets.length, 6);
  assert.deepEqual(commerce.tablets[0], { keyspace: 'commerce', shard: '-80', type: 'primary', state: 'SERVING', alias: 'zone1-0', cell: 'zone1' });
  await closeAllClients();
  setDriver(
    makeDriver(
      cluster({
        'SHOW VITESS_TABLETS': () => {
          throw new Error('VT05006: not allowed');
        },
      }),
    ),
  );
  const partial = await topology(conn({ flavor: 'planetscale' }));
  assert.equal(partial.tabletsListed, false);
  assert.equal(partial.keyspaces[0].tablets, null);
});

// ------------------------------------------------------------- helpers

test('helpers', () => {
  assert.deepEqual(['80-', '-40', '40-80', 'c0-'].sort(shardOrder), ['-40', '40-80', '80-', 'c0-']);
  assert.deepEqual(vindexProperties({ sharded: false }, [{ columns: ['id'], name: 'hash', type: 'hash' }], 'id'), []);
  assert.deepEqual(vindexProperties({ sharded: true }, undefined, 'id'), []);
  ['information_schema', 'mysql', 'sys', 'performance_schema', '_vt', 'vt_commerce_-80'].forEach((name) => assert.ok(isSystemDatabase(name), name));
  assert.equal(isSystemDatabase('commerce'), false);
  assert.ok(sameTarget(conn(), conn({ host: 'VTGATE.example.com ', password: 'other' })));
  assert.ok(!sameTarget(conn(), conn({ tabletType: 'replica' })));
  assert.ok(!sameTarget(conn(), conn({ keyspace: 'lookup' })));
  assert.equal(nameHint(conn()), 'commerce');
  assert.equal(nameHint(conn({ keyspace: '' })), 'vtgate.example.com');
  assert.match(agentHint(), /vindex/);
  assert.match(agentHint(), /workload = 'olap'/);
  assert.deepEqual(uniqueNames([{ name: 'a' }, { name: 'a' }, {}]), ['a', 'a_2', 'column3']);
  assert.deepEqual(lastResult([1], [field('x')]), { rows: [1], fields: [field('x')] });
  assert.equal(typeLabel({ COLUMN_TYPE: 'int(11) unsigned' }), 'int unsigned');
  assert.equal(toCell(new Date('2026-01-02T03:04:05Z')), '2026-01-02T03:04:05.000Z');
  assert.equal(descriptor.type, 'vitess');
});

test("notebooks: Studio's row cap goes on the query itself, so ORDER BY holds", () => {
  const wrap = (sql) => `SELECT * FROM (\n${sql}\n) AS rs_result LIMIT 500`;
  assert.equal(studioPaging(wrap('SELECT * FROM flights ORDER BY fare DESC;')), 'SELECT * FROM flights ORDER BY fare DESC\nLIMIT 500');
  assert.equal(studioPaging(wrap('SELECT * FROM flights LIMIT 3')), wrap('SELECT * FROM flights LIMIT 3'));
  assert.equal(studioPaging(wrap("SELECT 'LIMIT' AS x, (SELECT 1 LIMIT 1) AS y -- note")), "SELECT 'LIMIT' AS x, (SELECT 1 LIMIT 1) AS y -- note\nLIMIT 500");
  assert.equal(studioPaging('SELECT 1'), 'SELECT 1');
});
