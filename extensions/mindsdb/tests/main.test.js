// The main half against a stand-in for the mysql2 driver: what Studio is
// given, the JDBC URL, results, Stop, errors and the Data tree.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const extension = require('../main.js');
const {
  descriptor,
  rosettaSupport,
  toConfig,
  validate,
  test: testConnection,
  query,
  extractSchema,
  listDatabases,
  sameTarget,
  nameHint,
  agentHint,
  uniqueNames,
  typeLabel,
  toCell,
  kindOf,
  mysqlTypeName,
  quoteName,
  typeCast,
  studioPaging,
  closeAllClients,
  clients,
  messageOf,
  setDriver,
  PROBE_LIMIT,
} = extension.internals;

// ------------------------------------------------- a stand-in driver

// `answer(sql, options, connection)` gives [rows, fields] or throws. A
// statement 'WAIT' never ends on its own (MindsDB has no KILL QUERY).
const makeDriver = (answer, { connectDelay = 0 } = {}) => {
  const created = [];
  let nextThread = 100;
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
        setTimeout(() => {
          if (config.host === 'unreachable') {
            callback(Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:47335'), { code: 'ECONNREFUSED', address: '10.0.0.1', port: 47335 }));
          } else callback(null);
        }, connectDelay);
      },
      query(options, callback) {
        connection.statements.push(options);
        if (options.sql === 'WAIT') return;
        setImmediate(() => {
          try {
            const [rows, fields] = answer(options.sql, options, connection);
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
        connection.destroyed = true;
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
  type: 'mindsdb',
  name: 'local',
  host: 'mdb.example.com',
  port: 47335,
  username: 'mindsdb',
  password: 'secret',
  database: 'mindsdb',
  ssl: false,
  trustServerCertificate: false,
  ...extra,
});

// The catalog of a small MindsDB: a project, a DuckDB integration, files
// and the system databases.
const DATABASES = [
  ['information_schema', 'system', null],
  ['log', 'system', null],
  ['mindsdb', 'project', null],
  ['demo', 'data', 'duckdb'],
  ['files', 'data', 'files'],
];
const catalog = (overrides = {}) => (sql, options) => {
  if (sql === 'SHOW FULL DATABASES') return [DATABASES, [field('Database'), field('TYPE'), field('ENGINE')]];
  if (/FROM information_schema\.TABLES/.test(sql)) {
    const tables = {
      mindsdb: [
        { TABLE_NAME: 'models', TABLE_TYPE: 'BASE TABLE' },
        { TABLE_NAME: 'flights_by_carrier', TABLE_TYPE: 'VIEW' },
        { TABLE_NAME: 'delay_model', TABLE_TYPE: 'MODEL' },
        { TABLE_NAME: 'helper', TABLE_TYPE: 'AGENT' },
        { TABLE_NAME: 'docs_kb', TABLE_TYPE: 'KNOWLEDGE BASE' },
      ],
      demo: [{ TABLE_NAME: 'flights', TABLE_TYPE: 'BASE TABLE' }],
      files: [{ TABLE_NAME: 'flights_csv', TABLE_TYPE: 'BASE TABLE' }],
      ...(overrides.tables || {}),
    };
    if (overrides.failTables === options.values[0]) throw new Error('integration is down');
    return [tables[options.values[0]] || [], undefined];
  }
  if (/FROM information_schema\.COLUMNS/.test(sql)) {
    const columns = {
      mindsdb: [
        { TABLE_NAME: 'flights_by_carrier', COLUMN_NAME: 'avg_delay', ORDINAL_POSITION: 2, DATA_TYPE: 'varchar', COLUMN_TYPE: 'varchar(1024)', IS_NULLABLE: 'YES', ORIGINAL_TYPE: null },
        { TABLE_NAME: 'flights_by_carrier', COLUMN_NAME: 'carrier', ORDINAL_POSITION: 1, DATA_TYPE: 'varchar', COLUMN_TYPE: 'varchar(1024)', IS_NULLABLE: 'YES', ORIGINAL_TYPE: null },
        { TABLE_NAME: 'delay_model', COLUMN_NAME: 'delay_minutes', ORDINAL_POSITION: 1, DATA_TYPE: 'int', COLUMN_TYPE: 'int', IS_NULLABLE: 'YES', ORIGINAL_TYPE: null },
      ],
      files: [
        { TABLE_NAME: 'flights_csv', COLUMN_NAME: 'carrier', ORDINAL_POSITION: 1, DATA_TYPE: 'text', COLUMN_TYPE: 'text', IS_NULLABLE: 'YES', ORIGINAL_TYPE: 'str' },
        { TABLE_NAME: 'flights_csv', COLUMN_NAME: 'departs', ORDINAL_POSITION: 2, DATA_TYPE: 'datetime', COLUMN_TYPE: 'datetime', IS_NULLABLE: 'NO', ORIGINAL_TYPE: 'TIMESTAMP' },
      ],
      ...(overrides.columns || {}),
    };
    return [columns[options.values[0]] || [], undefined];
  }
  const probe = /^SELECT \* FROM `([^`]+)`\.`([^`]+)` LIMIT 1$/.exec(sql);
  if (probe) {
    if (overrides.probe) return overrides.probe(probe[1], probe[2]);
    if (probe[2] === 'models') return [[], [field('NAME', 3), field('ENGINE', 3)]];
    return [[['AA', 100, '2026-12-01 08:00:00']], [field('carrier', 252), field('flight_no', 3), field('departs', 12)]];
  }
  if (sql === 'SELECT 1 AS ok') return [[[1]], [field('ok', 3)]];
  throw new Error(`unexpected ${sql}`);
};

test.afterEach(async () => {
  await closeAllClients();
});

// --------------------------------------------------------- activation

test('registers one connection with Rosetta support, no dbt block, and the database picker', async () => {
  const registered = [];
  const handlers = {};
  extension.activate({
    connections: { register: (connection) => registered.push(connection) },
    ipc: { handle: (channel, fn) => { handlers[channel] = fn; } },
    log: { info() {} },
  });
  assert.equal(registered.length, 1);
  const [connection] = registered;
  assert.equal(connection.descriptor.type, 'mindsdb');
  assert.equal(connection.descriptor.displayName, 'MindsDB');
  assert.equal(connection.descriptor.capabilities.dbt, false);
  assert.equal(connection.integrations['rosetta.dbt'], undefined);
  assert.equal(typeof connection.integrations['rosetta.rosetta-cli'].toJdbcUrl, 'function');
  for (const fn of ['validate', 'test', 'query', 'extractSchema', 'sameTarget', 'nameHint', 'agentHint', 'dispose']) {
    assert.equal(typeof connection[fn], 'function', fn);
  }
  assert.deepEqual(Object.keys(handlers), ['mindsdb:list-databases']);
  const answer = await handlers['mindsdb:list-databases']({}, { host: '' });
  assert.deepEqual(answer, { ok: false, error: 'Host is required' });
});

test('package.json: version, Studio range and entry files', () => {
  const pkg = require('../package.json');
  assert.equal(pkg.version, '0.1.0');
  assert.equal(pkg.engines.rosettaStudio, '>=1.8.1');
  assert.equal(pkg.main, 'main.js');
  assert.equal(pkg.renderer, 'renderer.js');
});

test('the bundled driver loads and has what the extension uses', () => {
  const mysql2 = require(path.join(__dirname, '..', 'vendor', 'mysql2.js'));
  assert.equal(typeof mysql2.createConnection, 'function');
});

test('validate asks for the host, a port in range and the user; the database is optional', async () => {
  await assert.rejects(validate(conn({ host: ' ' })), /Host is required/);
  await assert.rejects(validate(conn({ port: 70000 })), /Port must be/);
  await assert.rejects(validate(conn({ port: 'x' })), /Port must be/);
  await assert.rejects(validate(conn({ username: '' })), /User is required/);
  await validate(conn({ database: '' }));
  await validate(conn({ port: '' }));
});

test('driver settings keep dates and big numbers as text and send one statement at a time', () => {
  const config = toConfig(conn({ host: ' mdb.example.com ', port: '' }));
  assert.equal(config.host, 'mdb.example.com');
  assert.equal(config.port, 47335);
  assert.equal(config.user, 'mindsdb');
  assert.equal(config.password, 'secret');
  assert.equal(config.database, 'mindsdb');
  assert.equal(config.dateStrings, true);
  assert.equal(config.bigNumberStrings, true);
  assert.equal(config.multipleStatements, false);
  assert.equal(config.ssl, undefined);
  assert.equal(toConfig(conn({ database: ' ' })).database, undefined);
  assert.deepEqual(toConfig(conn({ ssl: true })).ssl, { rejectUnauthorized: true });
  assert.deepEqual(toConfig(conn({ ssl: true, trustServerCertificate: true })).ssl, { rejectUnauthorized: false });
});

test('JDBC URLs for MySQL Connector/J against the MySQL API', () => {
  assert.equal(rosettaSupport.toJdbcUrl(conn()), 'jdbc:mysql://mdb.example.com:47335/mindsdb?sslMode=DISABLED');
  assert.equal(rosettaSupport.toJdbcUrl(conn({ database: '', port: '' })), 'jdbc:mysql://mdb.example.com:47335/mindsdb?sslMode=DISABLED');
  assert.equal(rosettaSupport.toJdbcUrl(conn({ ssl: true })), 'jdbc:mysql://mdb.example.com:47335/mindsdb?sslMode=VERIFY_IDENTITY');
  assert.equal(rosettaSupport.toJdbcUrl(conn({ ssl: true, trustServerCertificate: true, database: 'demo' })), 'jdbc:mysql://mdb.example.com:47335/demo?sslMode=REQUIRED');
});

// ------------------------------------------------------------ queries

test('integers beyond 2^53 stay exact: MindsDB labels them LONG', () => {
  const cell = (type, text) => typeCast({ type, string: () => text }, () => 'from-driver');
  assert.equal(cell('LONG', '42'), 42);
  assert.equal(cell('LONG', '9007199254740993'), '9007199254740993');
  assert.equal(cell('LONGLONG', '-9223372036854775808'), '-9223372036854775808');
  assert.equal(cell('LONG', null), null);
  assert.equal(cell('VAR_STRING', 'x'), 'from-driver');
  assert.equal(toConfig(conn()).typeCast, typeCast);
});

test('a result set comes back as rows, with repeated and unnamed columns kept', async () => {
  const fake = makeDriver(() => [
    [['AA', 100, '2026-12-01 08:00:00', Buffer.from([1, 255]), { a: 1 }, null, 'x']],
    [field('carrier', 252), field('flight_no', 3), field('departs', 12), field('raw', 252), field('meta', 245), field('', 252), field('carrier', 252)],
  ]);
  setDriver(fake);
  const result = await query(conn(), 'SELECT * FROM demo.flights');
  assert.equal(result.success, true);
  assert.equal(result.rowCount, 1);
  assert.deepEqual(result.fields.map((f) => f.name), ['carrier', 'flight_no', 'departs', 'raw', 'meta', 'column6', 'carrier_2']);
  assert.deepEqual(result.fields.map((f) => f.type), [252, 3, 12, 252, 245, 252, 252]);
  assert.deepEqual(result.data[0], {
    carrier: 'AA', flight_no: 100, departs: '2026-12-01 08:00:00', raw: '0x01FF', meta: '{"a":1}', column6: null, carrier_2: 'x',
  });
  assert.equal(fake.created[0].statements[0].rowsAsArray, true);
});

test('a command answers with its affected rows and no grid', async () => {
  setDriver(makeDriver(() => [{ affectedRows: 0, fieldCount: 0 }, undefined]));
  const result = await query(conn(), "CREATE DATABASE demo WITH ENGINE = 'duckdb'");
  assert.deepEqual(result, { success: true, data: [], fields: [], rowCount: 0 });
});

test('queries share one connection per setting; the test opens its own', async () => {
  const fake = makeDriver(catalog());
  setDriver(fake);
  await query(conn(), 'SELECT 1 AS ok');
  await query(conn(), 'SELECT 1 AS ok');
  assert.equal(fake.created.length, 1);
  assert.equal(clients.size, 1);
  await query(conn({ database: 'demo' }), 'SELECT 1 AS ok');
  assert.equal(fake.created.length, 2);
  assert.equal(await testConnection(conn()), true);
  assert.equal(fake.created.length, 3);
  assert.equal(fake.created[2].ended, true);
  // The test signs in without a database and looks the database up.
  assert.equal(fake.created[2].config.database, undefined);
  assert.deepEqual(fake.created[2].statements.map((s) => s.sql), ['SELECT 1 AS ok', 'SHOW FULL DATABASES']);
});

test('Test Connection names a default database that MindsDB does not have', async () => {
  setDriver(makeDriver(catalog()));
  await assert.rejects(testConnection(conn({ database: 'warehouse' })), /no project or database named warehouse/);
  assert.equal(await testConnection(conn({ database: 'DEMO' })), true);
  assert.equal(await testConnection(conn({ database: '' })), true);
});

test('a connection the server drops is not reused', async () => {
  const fake = makeDriver(catalog());
  setDriver(fake);
  await query(conn(), 'SELECT 1 AS ok');
  fake.created[0].listeners.end();
  await query(conn(), 'SELECT 1 AS ok');
  assert.equal(fake.created.length, 2);
});

test('Stop closes the connection and gives the grid back at once; the next query opens a new one', async () => {
  const fake = makeDriver(catalog());
  setDriver(fake);
  let cancel = null;
  const running = query(conn(), 'WAIT', { onCancelable: (fn) => { cancel = fn; } });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(typeof cancel, 'function');
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  assert.equal(fake.created[0].destroyed, true);
  assert.equal(clients.size, 0);
  const next = await query(conn(), 'SELECT 1 AS ok');
  assert.equal(next.success, true);
  assert.equal(fake.created.length, 2);
});

test('Stop while the connection is still opening reads as cancelled', async () => {
  const fake = makeDriver(catalog(), { connectDelay: 50 });
  setDriver(fake);
  let cancel = null;
  const running = query(conn(), 'SELECT 1 AS ok', { onCancelable: (fn) => { cancel = fn; } });
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(fake.created[0].destroyed, true);
  assert.equal(fake.created[0].statements.length, 0);
});

test("errors come back with MindsDB's message, network and sign-in errors in plain words", async () => {
  setDriver(
    makeDriver(() => {
      throw Object.assign(new Error("Table 'nothing_here' not found in database: mindsdb"), { errno: 1105 });
    }),
  );
  assert.deepEqual(await query(conn(), 'SELECT * FROM nothing_here'), {
    success: false,
    error: "Table 'nothing_here' not found in database: mindsdb",
  });
  setDriver(makeDriver(catalog()));
  const refused = await query(conn({ host: 'unreachable' }), 'SELECT 1');
  assert.equal(refused.success, false);
  assert.match(refused.error, /Nothing answers at 10\.0\.0\.1:47335\. Is MindsDB running/);
  await assert.rejects(testConnection(conn({ host: 'unreachable' })), /MySQL API port/);

  assert.match(messageOf({ code: 'ENOTFOUND', hostname: 'nohost' }), /The host nohost was not found/);
  assert.match(messageOf({ errno: 1133, message: 'Access denied for user mindsdb' }), /Access denied for user mindsdb\. Use the user and password MindsDB was started with/);
  assert.match(messageOf({ code: 'ETIMEDOUT', message: 'connect ETIMEDOUT' }), /not its HTTP port \(47334\)/);
  assert.equal(messageOf(null), 'Unknown error');
  assert.equal(messageOf({ sqlMessage: 'from server', message: 'other' }), 'from server');
});

// ------------------------------------------------------------ Data tree

test('the Data tree shows projects, integrations and files, without the system databases', async () => {
  const fake = makeDriver(catalog());
  setDriver(fake);
  const { tables } = await extractSchema(conn());
  const names = tables.map((t) => `${t.schema}.${t.name}:${t.type}`);
  assert.deepEqual(names, [
    'mindsdb.models:TABLE',
    'mindsdb.flights_by_carrier:VIEW',
    'mindsdb.delay_model:TABLE',
    'mindsdb.helper:TABLE',
    'mindsdb.docs_kb:TABLE',
    'demo.flights:TABLE',
    'files.flights_csv:TABLE',
  ]);
  const view = tables.find((t) => t.name === 'flights_by_carrier');
  assert.deepEqual(view.columns.map((c) => [c.name, c.typeName, c.ordinalPosition]), [
    ['carrier', 'varchar(1024)', 1],
    ['avg_delay', 'varchar(1024)', 2],
  ]);
  const csv = tables.find((t) => t.name === 'flights_csv');
  // The source's own type when it says more; MindsDB's when it is just str.
  assert.deepEqual(csv.columns.map((c) => [c.name, c.typeName, c.nullable]), [
    ['carrier', 'text', true],
    ['departs', 'timestamp', false],
  ]);
  const scoped = fake.created[0].statements.filter((s) => /information_schema/.test(s.sql)).map((s) => s.values[0]);
  assert.ok(!scoped.includes('information_schema') && !scoped.includes('log'));
  // Its own connection, closed afterwards.
  assert.equal(fake.created[0].ended, true);
  assert.equal(clients.size, 0);
});

test('columns an integration does not describe are read from one row; models, agents and knowledge bases are never read', async () => {
  const fake = makeDriver(catalog());
  setDriver(fake);
  const { tables } = await extractSchema(conn());
  const flights = tables.find((t) => t.name === 'flights');
  assert.deepEqual(flights.columns.map((c) => [c.name, c.typeName, c.ordinalPosition]), [
    ['carrier', 'text', 1],
    ['flight_no', 'int', 2],
    ['departs', 'datetime', 3],
  ]);
  // An empty table gives names without real types.
  const models = tables.find((t) => t.name === 'models');
  assert.deepEqual(models.columns.map((c) => [c.name, c.typeName]), [['NAME', 'unknown'], ['ENGINE', 'unknown']]);
  const probes = fake.created[0].statements.map((s) => s.sql).filter((sql) => /LIMIT 1$/.test(sql));
  assert.deepEqual(probes, ['SELECT * FROM `mindsdb`.`models` LIMIT 1', 'SELECT * FROM `demo`.`flights` LIMIT 1']);
  assert.deepEqual(tables.find((t) => t.name === 'helper').columns, []);
  assert.deepEqual(tables.find((t) => t.name === 'delay_model').columns.map((c) => c.name), ['delay_minutes']);
});

test(`the Data tree reads at most ${PROBE_LIMIT} undescribed tables per database`, async () => {
  const many = Array.from({ length: PROBE_LIMIT + 5 }, (_, i) => ({ TABLE_NAME: `t${i}`, TABLE_TYPE: 'BASE TABLE' }));
  const fake = makeDriver(catalog({ tables: { demo: many } }));
  setDriver(fake);
  const { tables } = await extractSchema(conn());
  const demo = tables.filter((t) => t.schema === 'demo');
  assert.equal(demo.length, PROBE_LIMIT + 5);
  assert.equal(demo.filter((t) => t.columns.length > 0).length, PROBE_LIMIT);
});

test('an integration that cannot be reached does not empty the Data tree', async () => {
  setDriver(makeDriver(catalog({ failTables: 'demo', probe: () => { throw new Error('remote gone'); } })));
  const { tables } = await extractSchema(conn());
  assert.ok(!tables.some((t) => t.schema === 'demo'));
  assert.ok(tables.some((t) => t.schema === 'files' && t.name === 'flights_csv'));
  assert.deepEqual(tables.find((t) => t.name === 'models').columns, []);
});

test('the Data tree reports a sign-in error in plain words', async () => {
  setDriver(makeDriver(catalog()));
  await assert.rejects(extractSchema(conn({ host: 'unreachable' })), /Is MindsDB running/);
});

test('the database picker lists projects and integrations without a database', async () => {
  const fake = makeDriver(catalog());
  setDriver(fake);
  assert.deepEqual(await listDatabases(conn()), ['demo', 'files', 'mindsdb']);
  assert.equal(fake.created[0].config.database, undefined);
  await assert.rejects(listDatabases(conn({ username: '' })), /User is required/);
});

// ------------------------------------------------------------ helpers

test('sameTarget, nameHint and the agent hint', () => {
  assert.equal(sameTarget(conn(), conn({ host: 'MDB.example.com', password: 'other' })), true);
  assert.equal(sameTarget(conn({ database: '' }), conn({ database: 'mindsdb' })), true);
  assert.equal(sameTarget(conn(), conn({ database: 'demo' })), false);
  assert.equal(sameTarget(conn(), conn({ port: 3306 })), false);
  assert.equal(nameHint(conn({ database: 'demo' })), 'demo');
  assert.equal(nameHint(conn({ database: '' })), 'mdb.example.com');
  const hint = agentHint();
  assert.match(hint, /MindsDB/);
  assert.match(hint, /backticks/);
  assert.match(hint, /SELECT \* FROM integration \( native query \)/);
});

test('helpers: kinds, type names, quoting, cells and column names', () => {
  assert.equal(kindOf('VIEW'), 'view');
  assert.equal(kindOf('MODEL'), 'model');
  assert.equal(kindOf('KNOWLEDGE BASE'), 'knowledge base');
  assert.equal(kindOf('BASE TABLE'), 'table');
  assert.equal(kindOf(undefined), 'table');
  assert.equal(mysqlTypeName(3), 'int');
  assert.equal(mysqlTypeName(12), 'datetime');
  assert.equal(mysqlTypeName(999), 'text');
  assert.equal(quoteName('we`ird'), '`we``ird`');
  assert.equal(typeLabel({ DATA_TYPE: 'text', ORIGINAL_TYPE: 'BIGINT' }), 'bigint');
  assert.equal(typeLabel({ DATA_TYPE: 'text', ORIGINAL_TYPE: 'object' }), 'text');
  assert.equal(typeLabel({}), 'text');
  assert.equal(toCell(new Date('2026-01-02T03:04:05Z')), '2026-01-02T03:04:05.000Z');
  assert.equal(toCell('12.50'), '12.50');
  assert.deepEqual(uniqueNames([{ name: 'a' }, { name: 'a' }, {}]), ['a', 'a_2', 'column3']);
});

test("notebooks: Studio's row cap goes on the query itself, so ORDER BY holds", () => {
  const wrapped = (sql) => `SELECT * FROM (\n${sql}\n) AS rs_result LIMIT 500`;
  assert.equal(studioPaging(wrapped('SELECT * FROM demo.flights ORDER BY delay_minutes DESC;')), 'SELECT * FROM demo.flights ORDER BY delay_minutes DESC\nLIMIT 500');
  assert.equal(studioPaging(wrapped('SELECT 1 -- note')), 'SELECT 1 -- note\nLIMIT 500');
  // A query that already limits its rows is left wrapped.
  const limited = wrapped('SELECT * FROM demo.flights LIMIT 3');
  assert.equal(studioPaging(limited), limited);
  // LIMIT inside a subquery or a string does not count.
  assert.equal(
    studioPaging(wrapped("SELECT * FROM (SELECT * FROM t LIMIT 2) x WHERE c = 'LIMIT'")),
    "SELECT * FROM (SELECT * FROM t LIMIT 2) x WHERE c = 'LIMIT'\nLIMIT 500",
  );
  assert.equal(studioPaging('SELECT 1'), 'SELECT 1');
  assert.equal(studioPaging(undefined), undefined);
});
