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
  setDriver,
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
            callback(Object.assign(new Error('connect ECONNREFUSED unreachable:9030'), { code: 'ECONNREFUSED', fatal: true }));
          } else callback(null);
        });
      },
      query(options, callback) {
        connection.statements.push(options);
        const sql = options.sql;
        if (sql === 'WAIT') {
          running.set(connection.threadId, () =>
            callback(Object.assign(new Error('killed by kill statement'), { code: 'ER_QUERY_INTERRUPTED' })),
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
  type: 'starrocks',
  name: 'warehouse',
  host: 'fe.example.com',
  port: 9030,
  username: 'analyst',
  password: 'secret',
  catalog: 'default_catalog',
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
  assert.equal(connection.descriptor.type, 'starrocks');
  assert.equal(connection.descriptor.displayName, 'StarRocks');
  assert.equal(connection.descriptor.capabilities.dbt, true);
  assert.equal(connection.descriptor.lineageDialect, 'starrocks');
  assert.deepEqual(connection.descriptor.sql.rules, { quote: 'backtick', folding: 'none', limit: 'limit' });
  assert.equal(connection.integrations['rosetta.dbt'].adapterType, 'starrocks');
  assert.equal(connection.integrations['rosetta.dbt'].adapterPackage, 'dbt-starrocks');
  assert.equal(typeof connection.integrations['rosetta.rosetta-cli'].toJdbcUrl, 'function');
  ['validate', 'test', 'query', 'extractSchema', 'sameTarget', 'nameHint', 'agentHint', 'dispose'].forEach(
    (name) => assert.equal(typeof connection[name], 'function', name),
  );

  setDriver(makeDriver(() => [[['demo'], ['information_schema'], ['_statistics_'], ['analytics']], [field('Database')]]));
  assert.deepEqual(await handlers['starrocks:list-databases']({}, conn()), { ok: true, items: ['analytics', 'demo'] });
  assert.deepEqual(await handlers['starrocks:list-databases']({}, conn({ host: '' })), {
    ok: false,
    error: 'Host is required',
  });
  assert.deepEqual(await handlers['starrocks:list-databases']({}, undefined), { ok: false, error: 'Host is required' });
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
  await assert.rejects(validate(conn({ catalog: 'hive.x' })), /catalog name/);
});

// ------------------------------------------------------ driver config

test('driver settings keep dates, decimals and big integers as text', () => {
  const config = toConfig(conn());
  assert.equal(config.host, 'fe.example.com');
  assert.equal(config.port, 9030);
  assert.equal(config.user, 'analyst');
  assert.equal(config.password, 'secret');
  assert.equal(config.database, 'sales');
  assert.equal(config.ssl, undefined);
  assert.equal(config.multipleStatements, true);
  assert.equal(config.dateStrings, true);
  assert.equal(config.supportBigNumbers, true);
  assert.equal(config.bigNumberStrings, true);
  assert.equal(config.decimalNumbers, false);

  assert.equal(toConfig(conn({ port: '', catalog: '' })).port, 9030);
  assert.equal(toConfig(conn({ catalog: '' })).database, 'sales');
  // An external catalog is named in the handshake as <catalog>.<database>.
  assert.equal(toConfig(conn({ catalog: 'hive' })).database, 'hive.sales');
  assert.equal(toConfig(conn({ database: '' })).database, undefined);
  assert.deepEqual(toConfig(conn({ ssl: true })).ssl, { rejectUnauthorized: true });
  assert.deepEqual(toConfig(conn({ ssl: true, trustServerCertificate: true })).ssl, { rejectUnauthorized: false });
});

// ---------------------------------------------------------------- dbt

test('dbt profile keeps secrets out of the file', () => {
  assert.deepEqual(dbtSupport.toProfileOutput(conn(), refs), {
    type: 'starrocks',
    host: 'fe.example.com',
    port: 9030,
    username: '{{ env_var("db-user-warehouse") }}',
    // An empty default: Studio sets no variable for an empty password.
    password: '{{ env_var("db-password-warehouse", "") }}',
    catalog: 'default_catalog',
    schema: 'sales',
    threads: 4,
  });
  const external = dbtSupport.toProfileOutput(conn({ catalog: 'iceberg', port: '' }), refs);
  assert.equal(external.catalog, 'iceberg');
  assert.equal(external.port, 9030);
  const tls = dbtSupport.toProfileOutput(conn({ ssl: true }), refs);
  assert.equal(tls.ssl_verify_cert, true);
  assert.equal(tls.ssl_verify_identity, true);
  const trusted = dbtSupport.toProfileOutput(conn({ ssl: true, trustServerCertificate: true }), refs);
  assert.equal(trusted.ssl_verify_cert, undefined);
  assert.doesNotMatch(JSON.stringify(dbtSupport.toProfileOutput(conn(), refs)), /secret|analyst/);
});

test('a dbt profile reads back into a connection', () => {
  assert.deepEqual(
    dbtSupport.fromProfileOutput({
      type: 'starrocks',
      host: 'fe.example.com',
      port: 9030,
      catalog: 'default_catalog',
      schema: 'analytics',
      username: 'dbt',
      password: '{{ env_var("SR_PASSWORD") }}',
    }),
    {
      host: 'fe.example.com',
      port: 9030,
      catalog: 'default_catalog',
      database: 'analytics',
      ssl: false,
      trustServerCertificate: false,
      username: 'dbt',
    },
  );
  const templated = dbtSupport.fromProfileOutput({ host: 'h', schema: 's', username: '{{ env_var("U") }}', ssl_verify_cert: true });
  assert.equal(templated.username, undefined);
  assert.equal(templated.catalog, 'default_catalog');
  assert.equal(templated.port, 9030);
  assert.equal(templated.ssl, true);
});

test('the password reference gets an empty default, other text is left alone', () => {
  assert.equal(withEmptyDefault('{{ env_var("db-password-x") }}'), '{{ env_var("db-password-x", "") }}');
  assert.equal(withEmptyDefault("{{ env_var('db-password-x') }}"), '{{ env_var("db-password-x", "") }}');
  assert.equal(withEmptyDefault('plain'), 'plain');
  assert.equal(withEmptyDefault(undefined), undefined);
});

// ------------------------------------------------------------ Rosetta

test('JDBC URLs for the MySQL driver', () => {
  assert.equal(rosettaSupport.toJdbcUrl(conn()), 'jdbc:mysql://fe.example.com:9030/sales?sslMode=DISABLED');
  assert.equal(
    rosettaSupport.toJdbcUrl(conn({ catalog: 'hive', ssl: true })),
    'jdbc:mysql://fe.example.com:9030/hive.sales?sslMode=VERIFY_IDENTITY',
  );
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

test("errors come back with StarRocks' message", async () => {
  setDriver(
    makeDriver(() => {
      throw Object.assign(new Error("Getting analyzing error. Detail message: Unknown table 'sales.nope'."), {
        code: 'ER_UNKNOWN_ERROR',
        sqlMessage: "Getting analyzing error. Detail message: Unknown table 'sales.nope'.",
      });
    }),
  );
  const result = await query(conn(), 'SELECT * FROM nope', {});
  assert.deepEqual(result, { success: false, error: "Getting analyzing error. Detail message: Unknown table 'sales.nope'." });

  // A connection that could not open is not kept for the next query.
  const before = clients.size;
  const unreachable = await query(conn({ host: 'unreachable' }), 'SELECT 1', {});
  assert.equal(unreachable.success, false);
  assert.match(unreachable.error, /ECONNREFUSED/);
  assert.equal(clients.size, before);

  await assert.rejects(extension.internals.test(conn({ host: 'unreachable' })), /ECONNREFUSED/);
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
  NUMERIC_PRECISION: null,
  NUMERIC_SCALE: null,
  CHARACTER_MAXIMUM_LENGTH: null,
  ...extra,
});

test('the Data tree gets tables, views, materialized views and key columns', async () => {
  const seen = [];
  setDriver(
    makeDriver((sql, options) => {
      seen.push({ sql, values: options.values });
      if (/\.tables /.test(sql)) {
        return [
          [
            tableRow('sales', 'orders', 'BASE TABLE'),
            tableRow('sales', 'customers', 'BASE TABLE'),
            tableRow('sales', 'big_orders', 'VIEW'),
            tableRow('sales', 'order_totals', 'MATERIALIZED VIEW'),
          ],
        ];
      }
      return [
        [
          columnRow('sales', 'customers', 'region', 1, 'varchar(8)', { IS_NULLABLE: 'NO', COLUMN_KEY: 'PRI', CHARACTER_MAXIMUM_LENGTH: '8' }),
          columnRow('sales', 'customers', 'id', 2, 'int(11)', { IS_NULLABLE: 'NO', COLUMN_KEY: 'PRI', NUMERIC_PRECISION: '10' }),
          columnRow('sales', 'customers', 'name', 3, 'varchar(50)', { CHARACTER_MAXIMUM_LENGTH: '50' }),
          columnRow('sales', 'orders', 'id', 1, 'bigint(20)', { COLUMN_KEY: 'DUP', NUMERIC_PRECISION: '19', NUMERIC_SCALE: '0' }),
          columnRow('sales', 'orders', 'amount', 2, 'decimal(10, 2)', { NUMERIC_PRECISION: '10', NUMERIC_SCALE: '2' }),
          columnRow('sales', 'big_orders', 'id', 1, 'bigint(20)'),
          columnRow('sales', 'order_totals', 'total', 1, 'decimal(38, 2)'),
        ],
      ];
    }),
  );
  const { tables } = await extractSchema(conn());
  assert.deepEqual(
    tables.map((table) => [table.schema, table.name, table.type, table.columns.map((c) => c.typeName)]),
    [
      ['sales', 'customers', 'TABLE', ['varchar(8)', 'int', 'varchar(50)']],
      ['sales', 'orders', 'TABLE', ['bigint', 'decimal(10,2)']],
      ['sales', 'big_orders', 'VIEW', ['bigint']],
      ['sales', 'order_totals', 'VIEW', ['decimal(38,2)']],
    ],
  );
  const [region, id, name] = tables[0].columns;
  assert.equal(region.primaryKey, true);
  assert.equal(region.primaryKeySequenceId, 1);
  assert.equal(id.primaryKey, true);
  assert.equal(id.primaryKeySequenceId, 2);
  assert.equal(id.nullable, false);
  assert.equal(id.ordinalPosition, 2);
  assert.equal(name.primaryKey, false);
  assert.equal(name.nullable, true);
  assert.equal(name.columnDisplaySize, 50);
  // A duplicate key only sorts; it is not shown as a key.
  assert.equal(tables[1].columns[0].primaryKey, false);
  assert.equal(tables[1].columns[1].precision, 10);
  assert.equal(tables[1].columns[1].scale, 2);
  assert.deepEqual(tables[1].columns[0].foreignKeys, []);
  assert.equal('keys' in tables[0], false);

  // default_catalog: every user database, from the catalog's own
  // information_schema.
  assert.match(seen[0].sql, /FROM `default_catalog`\.information_schema\.tables WHERE TABLE_SCHEMA NOT IN/);
  assert.deepEqual(seen[0].values, ['information_schema', '_statistics_', 'sys', '__internal_schema', 'mysql']);
});

test('in an external catalog the Data tree reads only the connection database', async () => {
  const seen = [];
  setDriver(
    makeDriver((sql, options) => {
      seen.push({ sql, values: options.values });
      return [[]];
    }),
  );
  assert.deepEqual(await extractSchema(conn({ catalog: 'hive' })), { tables: [] });
  assert.match(seen[0].sql, /FROM `hive`\.information_schema\.tables WHERE TABLE_SCHEMA = \?/);
  assert.deepEqual(seen[1].values, ['sales']);
});

test('the database picker lists the catalog without a database', async () => {
  const driver = makeDriver(() => [[['a'], ['sys']], [field('Database')]]);
  setDriver(driver);
  assert.deepEqual(await listDatabases(conn({ database: '', catalog: 'iceberg' })), ['a']);
  assert.equal(driver.created[0].config.database, undefined);
  assert.equal(driver.created[0].statements[0].sql, 'SHOW DATABASES FROM `iceberg`');
  assert.equal(driver.created[0].ended, true);
});

// ------------------------------------------------------------ helpers

test('helpers', () => {
  assert.deepEqual(uniqueNames([{ name: 'a' }, { name: 'a' }, { name: 'a' }, {}]), ['a', 'a_2', 'a_3', 'column4']);
  assert.deepEqual(lastResult([[1]], [field('a')]), { rows: [[1]], fields: [field('a')] });
  assert.equal(typeLabel({ COLUMN_TYPE: 'largeint(40)' }), 'largeint');
  assert.equal(typeLabel({ DATA_TYPE: 'json' }), 'json');
  assert.equal(toCell(null), null);
  assert.equal(toCell(new Date('2024-01-01T00:00:00Z')), '2024-01-01T00:00:00.000Z');
  assert.equal(sameTarget(conn(), conn({ host: 'FE.example.com', port: '9030', name: 'x' })), true);
  assert.equal(sameTarget(conn(), conn({ database: 'other' })), false);
  assert.equal(sameTarget(conn(), conn({ catalog: 'hive' })), false);
  assert.equal(nameHint(conn()), 'sales');
  assert.equal(nameHint(conn({ database: '' })), 'fe.example.com');
  assert.match(agentHint(), /StarRocks/);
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
