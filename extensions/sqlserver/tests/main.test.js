// The main half against a stand-in for the mssql driver: what Studio is
// given, the dbt profiles, the JDBC URLs, results, cancel and errors.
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
  sameTarget,
  typeLabel,
  uniqueNames,
  closeAllPools,
  pools,
  setDriver,
} = extension.internals;

// ------------------------------------------------- a stand-in driver

const makeDriver = (answer) => {
  const created = [];
  class ConnectionPool {
    constructor(config) {
      this.config = config;
      this.closed = false;
      created.push(this);
    }
    async connect() {
      if (this.config.server === 'unreachable') {
        throw Object.assign(new Error('Failed to connect to unreachable:1433'), { code: 'ESOCKET' });
      }
      return this;
    }
    request() {
      const request = {
        arrayRowMode: false,
        cancelled: false,
        cancel() {
          request.cancelled = true;
          if (request.reject) {
            request.reject(Object.assign(new Error('Canceled.'), { code: 'ECANCEL' }));
          }
        },
        query: (sql) => {
          if (sql === 'WAIT') {
            return new Promise((resolve, reject) => {
              request.reject = reject;
            });
          }
          return Promise.resolve().then(() => answer(sql, request, this));
        },
      };
      return request;
    }
    async close() {
      this.closed = true;
    }
  }
  return { ConnectionPool, created };
};

const conn = (extra) => ({
  type: 'sqlserver',
  name: 'warehouse',
  host: 'sql.example.com',
  port: 1433,
  database: 'sales',
  schema: 'dbo',
  authType: 'sql',
  username: 'studio',
  password: 'secret',
  encrypt: true,
  trustServerCertificate: false,
  ...extra,
});

const refs = {
  env: (field) => `{{ env_var("db-${field}-warehouse") }}`,
  envInt: (field) => `{{ env_var("db-${field}-warehouse") | int }}`,
  ref: (field) => `\${db-${field}-warehouse}`,
};

test.afterEach(async () => {
  await closeAllPools();
});

// --------------------------------------------------------- activation

test('registers one connection with dbt and Rosetta support', () => {
  const registered = [];
  extension.activate({
    connections: { register: (connection) => registered.push(connection) },
    log: { info() {} },
  });
  assert.equal(registered.length, 1);
  const [connection] = registered;
  assert.equal(connection.descriptor.type, 'sqlserver');
  assert.equal(connection.descriptor.capabilities.dbt, true);
  assert.equal(connection.integrations['rosetta.dbt'].adapterType, 'sqlserver');
  assert.equal(connection.integrations['rosetta.dbt'].adapterPackage, 'dbt-sqlserver');
  assert.equal(typeof connection.integrations['rosetta.rosetta-cli'].toJdbcUrl, 'function');
  ['validate', 'test', 'query', 'extractSchema', 'sameTarget', 'nameHint', 'agentHint', 'dispose'].forEach(
    (name) => assert.equal(typeof connection[name], 'function', name),
  );
});

test('the bundled driver loads and has what the extension uses', () => {
  const mssql = require(path.join(__dirname, '..', 'vendor', 'mssql.js'));
  assert.equal(typeof mssql.ConnectionPool, 'function');
  const pool = new mssql.ConnectionPool(toConfig(conn()));
  assert.equal(typeof pool.request, 'function');
  assert.equal(typeof pool.request().cancel, 'function');
});

// ----------------------------------------------------------- validate

test('validate asks for what each sign-in method needs', async () => {
  await validate(conn());
  await assert.rejects(validate(conn({ host: ' ' })), /Host is required/);
  await assert.rejects(validate(conn({ port: 'abc' })), /Port must be a number/);
  await assert.rejects(validate(conn({ port: 70000 })), /Port must be a number/);
  await assert.rejects(validate(conn({ username: '' })), /Username is required/);
  await assert.rejects(validate(conn({ authType: 'kerberos' })), /Unknown sign-in method/);
  await assert.rejects(
    validate(conn({ authType: 'entra-password', clientId: '' })),
    /Client ID is required/,
  );
  await assert.rejects(
    validate(conn({ authType: 'entra-service-principal', tenantId: '' })),
    /Tenant ID is required/,
  );
  await validate(conn({ authType: 'entra-default', username: '', password: '' }));
});

// ------------------------------------------------------ driver config

test('driver config for each sign-in method', () => {
  const sql = toConfig(conn());
  assert.equal(sql.server, 'sql.example.com');
  assert.equal(sql.port, 1433);
  assert.equal(sql.database, 'sales');
  assert.equal(sql.user, 'studio');
  assert.equal(sql.password, 'secret');
  assert.equal(sql.options.encrypt, true);
  assert.equal(sql.options.trustServerCertificate, false);
  assert.equal(sql.authentication, undefined);

  const local = toConfig(conn({ encrypt: false, trustServerCertificate: true, port: '' }));
  assert.equal(local.options.encrypt, false);
  assert.equal(local.options.trustServerCertificate, true);
  assert.equal(local.port, 1433);

  const password = toConfig(conn({ authType: 'entra-password', clientId: 'app-1', tenantId: 't-1' }));
  assert.deepEqual(password.authentication, {
    type: 'azure-active-directory-password',
    options: { userName: 'studio', password: 'secret', clientId: 'app-1', tenantId: 't-1' },
  });
  assert.equal(password.user, undefined);

  const principal = toConfig(
    conn({ authType: 'entra-service-principal', username: 'client-1', password: 's3cret', tenantId: 't-1' }),
  );
  assert.deepEqual(principal.authentication, {
    type: 'azure-active-directory-service-principal-secret',
    options: { clientId: 'client-1', clientSecret: 's3cret', tenantId: 't-1' },
  });

  const fallback = toConfig(conn({ authType: 'entra-default', clientId: '' }));
  assert.deepEqual(fallback.authentication, { type: 'azure-active-directory-default', options: {} });
  const identity = toConfig(conn({ authType: 'entra-default', clientId: 'mi-1' }));
  assert.deepEqual(identity.authentication.options, { clientId: 'mi-1' });
});

// ---------------------------------------------------------------- dbt

test('dbt profile with a SQL Server login keeps secrets out of the file', () => {
  assert.deepEqual(dbtSupport.toProfileOutput(conn(), refs), {
    type: 'sqlserver',
    backend: 'mssql-python',
    server: 'sql.example.com',
    port: 1433,
    database: 'sales',
    schema: 'dbo',
    user: '{{ env_var("db-user-warehouse") }}',
    password: '{{ env_var("db-password-warehouse") }}',
    encrypt: true,
    trust_cert: false,
    threads: 4,
  });
});

test('dbt profile for each Entra ID method', () => {
  const password = dbtSupport.toProfileOutput(conn({ authType: 'entra-password', clientId: 'app-1' }), refs);
  assert.equal(password.authentication, 'ActiveDirectoryPassword');
  assert.equal(password.user, '{{ env_var("db-user-warehouse") }}');

  const principal = dbtSupport.toProfileOutput(
    conn({ authType: 'entra-service-principal', tenantId: 't-1', odbcDriver: 'ODBC Driver 17 for SQL Server' }),
    refs,
  );
  assert.equal(principal.authentication, 'ServicePrincipal');
  assert.equal(principal.tenant_id, 't-1');
  assert.equal(principal.client_id, '{{ env_var("db-user-warehouse") }}');
  assert.equal(principal.client_secret, '{{ env_var("db-password-warehouse") }}');
  assert.equal(principal.backend, 'pyodbc');
  assert.equal(principal.driver, 'ODBC Driver 17 for SQL Server');
  assert.equal(principal.user, undefined);
  assert.equal(principal.password, undefined);

  const fallback = dbtSupport.toProfileOutput(conn({ authType: 'entra-default', schema: '' }), refs);
  assert.equal(fallback.authentication, 'auto');
  assert.equal(fallback.user, undefined);
  assert.equal(fallback.schema, 'dbo');
  assert.equal(fallback.backend, 'mssql-python');
  assert.equal(fallback.driver, undefined);
  assert.equal(dbtSupport.toProfileOutput(conn({ odbcDriver: '  ' }), refs).backend, 'mssql-python');
});

test('a dbt profile reads back into a connection', () => {
  assert.deepEqual(
    dbtSupport.fromProfileOutput({
      type: 'sqlserver',
      driver: 'ODBC Driver 18 for SQL Server',
      server: 'sql.example.com',
      port: 1433,
      database: 'sales',
      schema: 'analytics',
      user: '{{ env_var("DBT_USER") }}',
      password: '{{ env_var("DBT_PASSWORD") }}',
      trust_cert: true,
    }),
    {
      host: 'sql.example.com',
      port: 1433,
      database: 'sales',
      schema: 'analytics',
      authType: 'sql',
      encrypt: true,
      trustServerCertificate: true,
      odbcDriver: 'ODBC Driver 18 for SQL Server',
    },
  );
  const principal = dbtSupport.fromProfileOutput({
    server: 'x.database.windows.net',
    database: 'db',
    schema: 'dbo',
    authentication: 'ServicePrincipal',
    tenant_id: 't-1',
    client_id: 'client-1',
    client_secret: '{{ env_var("SECRET") }}',
    encrypt: false,
  });
  assert.equal(principal.authType, 'entra-service-principal');
  assert.equal(principal.username, 'client-1');
  assert.equal(principal.tenantId, 't-1');
  assert.equal(principal.encrypt, false);
  assert.equal(principal.port, 1433);
  assert.equal(dbtSupport.fromProfileOutput({ server: 'h', authentication: 'CLI' }).authType, 'entra-default');
  // No backend means pyodbc to dbt-sqlserver, so the driver is kept.
  assert.equal(dbtSupport.fromProfileOutput({ server: 'h' }).odbcDriver, 'ODBC Driver 18 for SQL Server');
  assert.equal(dbtSupport.fromProfileOutput({ server: 'h', backend: 'mssql-python', driver: 'x' }).odbcDriver, '');
  assert.equal(
    dbtSupport.fromProfileOutput({ server: 'h', authentication: 'ActiveDirectoryPassword' }).authType,
    'entra-password',
  );
});

// ------------------------------------------------------------ Rosetta

test('JDBC URLs for the Microsoft driver', () => {
  assert.equal(
    rosettaSupport.toJdbcUrl(conn(), refs),
    'jdbc:sqlserver://sql.example.com:1433;databaseName=sales;encrypt=true;trustServerCertificate=false',
  );
  assert.equal(
    rosettaSupport.toJdbcUrl(conn({ authType: 'entra-service-principal', port: 14330, trustServerCertificate: true }), refs),
    'jdbc:sqlserver://sql.example.com:14330;databaseName=sales;encrypt=true;trustServerCertificate=true;authentication=ActiveDirectoryServicePrincipal',
  );
  assert.match(rosettaSupport.toJdbcUrl(conn({ authType: 'entra-password' }), refs), /authentication=ActiveDirectoryPassword$/);
  assert.match(rosettaSupport.toJdbcUrl(conn({ authType: 'entra-default' }), refs), /authentication=ActiveDirectoryDefault$/);
  assert.match(rosettaSupport.toJdbcUrl(conn({ database: 'odd;name}' }), refs), /databaseName=\{odd;name\}\}\};/);
  assert.doesNotMatch(rosettaSupport.toJdbcUrl(conn(), refs), /secret|studio/);
});

// ------------------------------------------------------------- query

test('a result set comes back as rows, with empty and repeated names kept', async () => {
  const driver = makeDriver((sql, request) => {
    assert.equal(request.arrayRowMode, true);
    return {
      recordsets: [[[1, 'a', 'b', Buffer.from([0xca, 0xfe]), 42]]],
      columns: [[{ name: 'id' }, { name: 'name' }, { name: 'name' }, { name: 'hash' }, { name: '' }]],
      rowsAffected: [1],
    };
  });
  setDriver(driver);
  const result = await query(conn(), 'SELECT ...', {});
  assert.deepEqual(result, {
    success: true,
    data: [{ id: 1, name: 'a', name_2: 'b', hash: '0xCAFE', column5: 42 }],
    fields: ['id', 'name', 'name_2', 'hash', 'column5'].map((name) => ({ name, type: -1 })),
    rowCount: 1,
  });
});

test('a batch shows its last result set; a command its affected rows', async () => {
  setDriver(
    makeDriver((sql) =>
      sql.startsWith('UPDATE')
        ? { recordsets: [], rowsAffected: [3, 2] }
        : {
            recordsets: [[[1]], [[2], [3]]],
            columns: [[{ name: 'first' }], [{ name: 'second' }]],
            rowsAffected: [1, 2],
          },
    ),
  );
  const batch = await query(conn(), 'SELECT 1; SELECT 2', {});
  assert.deepEqual(batch.data, [{ second: 2 }, { second: 3 }]);
  const update = await query(conn(), 'UPDATE t SET x = 1', {});
  assert.deepEqual(update, { success: true, data: [], fields: [], rowCount: 5 });
});

test('queries share one pool per connection; the test opens its own', async () => {
  const driver = makeDriver(() => ({ recordsets: [[{ ok: 1 }]], recordset: [{ ok: 1 }], columns: [[{ name: 'ok' }]] }));
  setDriver(driver);
  await query(conn(), 'SELECT 1', {});
  await query(conn(), 'SELECT 2', {});
  assert.equal(driver.created.length, 1);
  assert.equal(pools.size, 1);
  await query(conn({ database: 'other' }), 'SELECT 3', {});
  assert.equal(driver.created.length, 2);

  assert.equal(await extension.internals.test(conn()), true);
  assert.equal(driver.created.length, 3);
  assert.equal(driver.created[2].closed, true);

  await closeAllPools();
  assert.equal(pools.size, 0);
  assert.equal(driver.created[0].closed, true);
});

test('Stop cancels the running statement', async () => {
  setDriver(makeDriver(() => ({ recordsets: [] })));
  let cancel;
  const running = query(conn(), 'WAIT', { onCancelable: (fn) => { cancel = fn; } });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(typeof cancel, 'function');
  cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
});

test('errors come back with SQL Server\'s message', async () => {
  setDriver(
    makeDriver(() => {
      throw Object.assign(new Error("Invalid object name 'nope'."), {
        code: 'EREQUEST',
        precedingErrors: [new Error('Statement(s) could not be prepared.')],
      });
    }),
  );
  const result = await query(conn(), 'SELECT * FROM nope', {});
  assert.equal(result.success, false);
  assert.match(result.error, /Statement\(s\) could not be prepared\.\nInvalid object name 'nope'\./);

  // A pool that could not connect is not kept for the next query.
  const before = pools.size;
  const unreachable = await query(conn({ host: 'unreachable' }), 'SELECT 1', {});
  assert.equal(unreachable.success, false);
  assert.match(unreachable.error, /Failed to connect/);
  assert.equal(pools.size, before);

  await assert.rejects(extension.internals.test(conn({ host: 'unreachable' })), /Failed to connect/);
});

// ------------------------------------------------------ extractSchema

test('the Data tree gets tables, views, keys and readable types', async () => {
  setDriver(
    makeDriver((sql) => {
      if (sql.includes('sys.foreign_keys')) {
        return {
          recordset: [
            {
              fk_name: 'FK_orders_customers',
              schema_name: 'sales',
              table_name: 'orders',
              column_name: 'customer_id',
              delete_rule: 'NO_ACTION',
              ref_schema_name: 'sales',
              ref_table_name: 'customers',
              ref_column_name: 'id',
            },
          ],
        };
      }
      const column = (table, objectType, name, id, type, extra) => ({
        schema_name: 'sales',
        table_name: table,
        object_type: objectType,
        column_name: name,
        column_id: id,
        type_name: type,
        max_length: 4,
        precision: 10,
        scale: 0,
        is_nullable: false,
        is_identity: false,
        key_ordinal: null,
        ...extra,
      });
      return {
        recordset: [
          column('customers', 'U ', 'id', 1, 'int', { is_identity: true, key_ordinal: 1 }),
          column('customers', 'U ', 'name', 2, 'nvarchar', { max_length: 200, is_nullable: true }),
          column('orders', 'U ', 'customer_id', 1, 'int'),
          column('orders', 'U ', 'total', 2, 'decimal', { precision: 12, scale: 2 }),
          column('v_orders', 'V ', 'notes', 1, 'varchar', { max_length: -1 }),
        ],
      };
    }),
  );
  const { tables } = await extractSchema(conn());
  assert.deepEqual(
    tables.map((table) => [table.schema, table.name, table.type, table.columns.map((c) => c.typeName)]),
    [
      ['sales', 'customers', 'TABLE', ['int', 'nvarchar(100)']],
      ['sales', 'orders', 'TABLE', ['int', 'decimal(12,2)']],
      ['sales', 'v_orders', 'VIEW', ['varchar(max)']],
    ],
  );
  const id = tables[0].columns[0];
  assert.equal(id.primaryKey, true);
  assert.equal(id.primaryKeySequenceId, 1);
  assert.equal(id.autoincrement, true);
  assert.equal(id.nullable, false);
  assert.equal(tables[0].columns[1].nullable, true);
  assert.equal(tables[0].columns[1].columnDisplaySize, 100);
  assert.deepEqual(tables[1].columns[0].foreignKeys, [
    {
      name: 'FK_orders_customers',
      schema: 'sales',
      tableName: 'orders',
      columnName: 'customer_id',
      deleteRule: 'NO ACTION',
      primaryTableSchema: 'sales',
      primaryTableName: 'customers',
      primaryColumnName: 'id',
    },
  ]);
});

// ------------------------------------------------------------ helpers

test('helpers', () => {
  assert.equal(typeLabel('nchar', 20), 'nchar(10)');
  assert.equal(typeLabel('varbinary', -1), 'varbinary(max)');
  assert.equal(typeLabel('datetime2', 8, 27, 7), 'datetime2(7)');
  assert.equal(typeLabel('uniqueidentifier', 16), 'uniqueidentifier');
  assert.deepEqual(uniqueNames([{ name: 'a' }, { name: 'a' }, { name: 'a' }, {}]), ['a', 'a_2', 'a_3', 'column4']);
  assert.equal(sameTarget(conn(), conn({ host: 'SQL.example.com', port: '1433', name: 'x' })), true);
  assert.equal(sameTarget(conn(), conn({ database: 'other' })), false);
  assert.equal(descriptor.sql.rules.quote, 'bracket');
});

test("notebooks: Studio's LIMIT wrappers become T-SQL", () => {
  const { studioPaging } = extension.internals;
  const wrap = (q) => `SELECT * FROM (\n${q}\n) AS rs_result LIMIT 100001`;
  assert.equal(
    studioPaging(wrap('SELECT a FROM t')),
    'SELECT TOP (100001) * FROM (\nSELECT a FROM t\n) AS rs_result',
  );
  assert.equal(
    studioPaging(wrap('SELECT a FROM t ORDER BY a DESC')),
    'SELECT a FROM t ORDER BY a DESC\nOFFSET 0 ROWS FETCH NEXT 100001 ROWS ONLY',
  );
  assert.equal(studioPaging(wrap('WITH x AS (SELECT 1 AS a) SELECT a FROM x')), 'WITH x AS (SELECT 1 AS a) SELECT a FROM x');
  assert.equal(studioPaging(wrap('SELECT TOP 5 a FROM t')), 'SELECT TOP 5 a FROM t');
  // An ORDER BY inside a subquery or a string is not the query's own.
  assert.equal(
    studioPaging(wrap("SELECT a, 'ORDER BY' AS s FROM (SELECT TOP 3 a FROM t ORDER BY a) AS q")),
    "SELECT TOP (100001) * FROM (\nSELECT a, 'ORDER BY' AS s FROM (SELECT TOP 3 a FROM t ORDER BY a) AS q\n) AS rs_result",
  );
  assert.equal(
    studioPaging('SELECT * FROM (SELECT a FROM t) AS subquery ORDER BY a LIMIT 50 OFFSET 100'),
    'SELECT * FROM (SELECT a FROM t) AS subquery ORDER BY a OFFSET 100 ROWS FETCH NEXT 50 ROWS ONLY',
  );
  assert.equal(
    studioPaging('SELECT * FROM (SELECT a FROM t) AS subquery LIMIT 50 OFFSET 0'),
    'SELECT * FROM (SELECT a FROM t) AS subquery ORDER BY (SELECT NULL) OFFSET 0 ROWS FETCH NEXT 50 ROWS ONLY',
  );
  assert.equal(studioPaging('SELECT a FROM t'), 'SELECT a FROM t');
});
