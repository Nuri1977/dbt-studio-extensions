// The main half against stand-ins for the mssql driver, the Azure identity
// credentials, MSAL and the Fabric REST API: what Studio is given, the dbt
// profiles, the JDBC URLs, sign-in, results, cancel, errors and the
// warehouse picker.
const test = require('node:test');
const assert = require('node:assert/strict');

const extension = require('../main.js');
const {
  descriptor,
  dbtSupport,
  rosettaSupport,
  hostOf,
  toConfig,
  validate,
  query,
  extractSchema,
  listWarehouses,
  sameTarget,
  nameHint,
  typeLabel,
  uniqueNames,
  credentialOf,
  closeAll,
  pools,
  credentials,
  BrowserCredential,
  setVendor,
  setFetch,
  setOpenBrowser,
} = extension.internals;

// ------------------------------------------------- stand-ins

const makeVendor = (answer) => {
  const created = [];
  const made = [];
  class ConnectionPool {
    constructor(config) {
      this.config = config;
      created.push(this);
    }
    async connect() {
      if (this.config.server === 'unreachable.datawarehouse.fabric.microsoft.com') {
        throw Object.assign(new Error('Failed to connect to unreachable:1433'), { code: 'ESOCKET' });
      }
      // tedious asks the credential for a token for Azure SQL / Fabric.
      await this.config.authentication.options.credential.getToken('https://database.windows.net/.default');
      return this;
    }
    request() {
      const request = {
        arrayRowMode: false,
        cancel() {
          if (request.reject) request.reject(Object.assign(new Error('Canceled.'), { code: 'ECANCEL' }));
        },
        query: (sql) => {
          if (sql === 'WAIT') {
            return new Promise((resolve, reject) => {
              request.reject = reject;
            });
          }
          return Promise.resolve().then(() => answer(sql, request));
        },
      };
      return request;
    }
    async close() {
      this.closed = true;
    }
  }
  const credential = (kind) =>
    class {
      constructor(...args) {
        this.kind = kind;
        this.args = args;
        made.push(this);
      }
      async getToken(scope) {
        return { token: `${kind}-token-for-${scope}`, expiresOnTimestamp: Date.now() + 3600e3 };
      }
    };
  const interactive = [];
  class PublicClientApplication {
    constructor(config) {
      this.config = config;
      this.calls = [];
    }
    async acquireTokenInteractive(request) {
      interactive.push(request);
      await request.openBrowser('https://login.microsoftonline.com/organizations/oauth2/v2.0/authorize?x=1');
      return { accessToken: `browser-token-${request.scopes[0]}`, account: { username: 'nuri@contoso.com' }, expiresOn: new Date(Date.now() + 3600e3) };
    }
    async acquireTokenSilent(request) {
      this.calls.push(request);
      return { accessToken: `silent-token-${request.scopes[0]}`, expiresOn: new Date(Date.now() + 3600e3) };
    }
  }
  return {
    vendor: {
      mssql: { ConnectionPool },
      identity: {
        ClientSecretCredential: credential('secret'),
        UsernamePasswordCredential: credential('password'),
        AzureCliCredential: credential('cli'),
        DefaultAzureCredential: credential('default'),
      },
      msal: { PublicClientApplication },
    },
    created,
    made,
    interactive,
  };
};

const conn = (extra) => ({
  type: 'fabric',
  name: 'fabric_dev',
  host: 'abc123xyz.datawarehouse.fabric.microsoft.com',
  port: 1433,
  database: 'sales_wh',
  schema: 'dbo',
  authType: 'entra-service-principal',
  tenantId: '11111111-2222-3333-4444-555555555555',
  username: 'app-client-id',
  password: 'app-secret',
  ...extra,
});

const refs = {
  env: (field) => `{{ env_var('db-${field}-fabric_dev') }}`,
  envInt: (field) => `{{ env_var('db-${field}-fabric_dev') | as_number }}`,
};

test.afterEach(async () => {
  await closeAll();
  setVendor(null);
});

// ------------------------------------------------- descriptor and profile

test('descriptor: type fabric, T-SQL rules and dbt', () => {
  assert.equal(descriptor.type, 'fabric');
  assert.equal(descriptor.displayName, 'Microsoft Fabric');
  assert.equal(descriptor.capabilities.dbt, true);
  assert.deepEqual(descriptor.sql.rules, { quote: 'bracket', folding: 'none', limit: 'top' });
  assert.equal(dbtSupport.adapterType, 'fabric');
  assert.equal(dbtSupport.adapterPackage, 'dbt-fabric');
});

test('host: the bare name is kept from a pasted connection string', () => {
  assert.equal(hostOf({ host: ' abc.datawarehouse.fabric.microsoft.com ' }), 'abc.datawarehouse.fabric.microsoft.com');
  assert.equal(hostOf({ host: 'tcp:abc.datawarehouse.fabric.microsoft.com,1433' }), 'abc.datawarehouse.fabric.microsoft.com');
  assert.equal(hostOf({ host: 'https://abc.datawarehouse.fabric.microsoft.com/' }), 'abc.datawarehouse.fabric.microsoft.com');
  assert.equal(hostOf({ host: 'abc.datawarehouse.fabric.microsoft.com:1433' }), 'abc.datawarehouse.fabric.microsoft.com');
});

test('dbt profile: service principal, secrets as env references', () => {
  const output = dbtSupport.toProfileOutput(conn(), refs);
  assert.deepEqual(output, {
    type: 'fabric',
    server: 'abc123xyz.datawarehouse.fabric.microsoft.com',
    port: 1433,
    database: 'sales_wh',
    schema: 'dbo',
    authentication: 'ActiveDirectoryServicePrincipal',
    tenant_id: '11111111-2222-3333-4444-555555555555',
    client_id: "{{ env_var('db-user-fabric_dev') }}",
    client_secret: "{{ env_var('db-password-fabric_dev') }}",
    encrypt: true,
    trust_cert: false,
    retries: 3,
    threads: 4,
  });
  assert.ok(!JSON.stringify(output).includes('app-secret'));
});

test('dbt profile: every sign-in method', () => {
  const of = (extra) => dbtSupport.toProfileOutput(conn(extra), refs);
  const interactive = of({ authType: 'entra-interactive', username: '', password: '', tenantId: '' });
  assert.equal(interactive.authentication, 'ActiveDirectoryInteractive');
  assert.equal(interactive.user, undefined);
  assert.equal(interactive.client_secret, undefined);
  assert.equal(of({ authType: 'entra-interactive', username: 'nuri@contoso.com' }).user, "{{ env_var('db-user-fabric_dev') }}");
  assert.equal(of({ authType: 'entra-cli' }).authentication, 'CLI');
  assert.equal(of({ authType: 'entra-default' }).authentication, 'ActiveDirectoryDefault');
  const password = of({ authType: 'entra-password', username: 'u@contoso.com' });
  assert.equal(password.authentication, 'ActiveDirectoryPassword');
  assert.equal(password.password, "{{ env_var('db-password-fabric_dev') }}");
  // No auth type saved yet: browser sign-in.
  assert.equal(of({ authType: undefined }).authentication, 'ActiveDirectoryInteractive');
  // Older dbt-fabric needs an ODBC driver.
  assert.equal(of({ odbcDriver: 'ODBC Driver 18 for SQL Server' }).driver, 'ODBC Driver 18 for SQL Server');
  assert.equal(of({}).driver, undefined);
  assert.equal(of({ schema: '' }).schema, 'dbo');
});

test('dbt profile read back from profiles.yml', () => {
  assert.deepEqual(
    dbtSupport.fromProfileOutput({
      type: 'fabric',
      driver: 'ODBC Driver 18 for SQL Server',
      server: 'abc.datawarehouse.fabric.microsoft.com',
      port: 1433,
      database: 'wh',
      schema: 'marts',
      authentication: 'ServicePrincipal',
      tenant_id: 't-1',
      client_id: "{{ env_var('X') }}",
      client_secret: "{{ env_var('Y') }}",
    }),
    {
      host: 'abc.datawarehouse.fabric.microsoft.com',
      port: 1433,
      database: 'wh',
      schema: 'marts',
      authType: 'entra-service-principal',
      odbcDriver: 'ODBC Driver 18 for SQL Server',
      tenantId: 't-1',
    },
  );
  assert.equal(dbtSupport.fromProfileOutput({ authentication: 'CLI', host: 'h', database: 'd' }).authType, 'entra-cli');
  assert.equal(dbtSupport.fromProfileOutput({ authentication: 'auto', host: 'h', database: 'd' }).authType, 'entra-default');
  const user = dbtSupport.fromProfileOutput({ authentication: 'ActiveDirectoryPassword', host: 'h', database: 'd', user: 'u@c.com' });
  assert.equal(user.authType, 'entra-password');
  assert.equal(user.username, 'u@c.com');
  assert.equal(
    dbtSupport.fromProfileOutput({ authentication: 'ActiveDirectoryInteractive', host: 'h', database: 'd', workspace_name: 'Sales' }).workspace,
    'Sales',
  );
});

test('Rosetta JDBC URL', () => {
  assert.equal(
    rosettaSupport.toJdbcUrl(conn()),
    'jdbc:sqlserver://abc123xyz.datawarehouse.fabric.microsoft.com:1433;databaseName=sales_wh;encrypt=true;trustServerCertificate=false;authentication=ActiveDirectoryServicePrincipal',
  );
  assert.match(rosettaSupport.toJdbcUrl(conn({ authType: 'entra-interactive' })), /authentication=ActiveDirectoryInteractive$/);
  assert.match(rosettaSupport.toJdbcUrl(conn({ authType: 'entra-cli' })), /authentication=ActiveDirectoryDefault$/);
  assert.match(rosettaSupport.toJdbcUrl(conn({ database: 'odd;name' })), /databaseName=\{odd;name\}/);
});

// ------------------------------------------------- validation

test('validate: host, warehouse and the sign-in fields', async () => {
  await validate(conn());
  await assert.rejects(validate(conn({ host: '' })), /Host is required/);
  await assert.rejects(validate(conn({ database: '' })), /Warehouse is required/);
  await assert.rejects(validate(conn({ port: 'abc' })), /Port must be/);
  await assert.rejects(validate(conn({ authType: 'sql' })), /Unknown sign-in method/);
  await assert.rejects(validate(conn({ tenantId: '' })), /Tenant ID is required/);
  await assert.rejects(validate(conn({ username: '' })), /Client ID is required/);
  await assert.rejects(validate(conn({ password: '' })), /Client secret is required/);
  await assert.rejects(validate(conn({ authType: 'entra-password', username: '' })), /User is required/);
  await validate(conn({ authType: 'entra-interactive', username: '', password: '', tenantId: '' }));
  await validate(conn({ authType: 'entra-cli', username: '', password: '' }));
});

// ------------------------------------------------- sign-in

test('each sign-in method makes its own token credential, kept between calls', () => {
  const fake = makeVendor(() => ({}));
  setVendor(fake.vendor);
  const sp = credentialOf(conn());
  assert.equal(sp.kind, 'secret');
  assert.deepEqual(sp.args, ['11111111-2222-3333-4444-555555555555', 'app-client-id', 'app-secret']);
  assert.equal(credentialOf(conn()), sp, 'kept for the same settings');
  assert.notEqual(credentialOf(conn({ password: 'new-secret' })), sp, 'a new secret makes a new credential');
  assert.equal(credentialOf(conn({ authType: 'entra-cli', tenantId: '' })).kind, 'cli');
  assert.deepEqual(credentialOf(conn({ authType: 'entra-cli', tenantId: 't' })).args, [{ tenantId: 't' }]);
  const def = credentialOf(conn({ authType: 'entra-default', tenantId: '', clientId: 'mi-1' }));
  assert.equal(def.kind, 'default');
  assert.deepEqual(def.args, [{ managedIdentityClientId: 'mi-1' }]);
  const pw = credentialOf(conn({ authType: 'entra-password', username: 'u@c.com', password: 'p', tenantId: '' }));
  assert.deepEqual(pw.args, ['organizations', '04b07795-8ddb-461a-bbee-02f9e1bf7b46', 'u@c.com', 'p']);
  assert.ok(credentialOf(conn({ authType: 'entra-interactive' })) instanceof BrowserCredential);
});

test('tedious gets the credential; Fabric always encrypts', () => {
  const fake = makeVendor(() => ({}));
  setVendor(fake.vendor);
  const config = toConfig(conn({ host: 'tcp:abc123xyz.datawarehouse.fabric.microsoft.com,1433' }));
  assert.equal(config.server, 'abc123xyz.datawarehouse.fabric.microsoft.com');
  assert.equal(config.port, 1433);
  assert.equal(config.database, 'sales_wh');
  assert.equal(config.options.encrypt, true);
  assert.equal(config.options.trustServerCertificate, false);
  assert.equal(config.authentication.type, 'token-credential');
  assert.equal(config.authentication.options.credential.kind, 'secret');
  assert.equal(config.user, undefined);
  assert.equal(config.password, undefined);
});

test('browser sign-in opens the browser once, then signs in silently', async () => {
  const fake = makeVendor(() => ({}));
  setVendor(fake.vendor);
  const opened = [];
  setOpenBrowser(async (url) => opened.push(url));
  const credential = credentialOf(conn({ authType: 'entra-interactive', username: 'nuri@contoso.com', tenantId: '' }));
  assert.equal(credential.app.config.auth.authority, 'https://login.microsoftonline.com/organizations');
  assert.equal(credential.app.config.auth.clientId, '04b07795-8ddb-461a-bbee-02f9e1bf7b46');

  // Two queries at once: one browser window.
  const [a, b] = await Promise.all([
    credential.getToken('https://database.windows.net/.default'),
    credential.getToken('https://database.windows.net/.default'),
  ]);
  assert.equal(a.token, 'browser-token-https://database.windows.net/.default');
  assert.equal(b.token, a.token);
  assert.equal(opened.length, 1);
  assert.equal(fake.interactive[0].loginHint, 'nuri@contoso.com');
  assert.match(fake.interactive[0].successTemplate, /Signed in to Microsoft Fabric/);

  const later = await credential.getToken(['https://api.fabric.microsoft.com/.default']);
  assert.equal(later.token, 'silent-token-https://api.fabric.microsoft.com/.default');
  assert.equal(opened.length, 1, 'no second browser window');

  const own = credentialOf(conn({ authType: 'entra-interactive', tenantId: 'contoso.onmicrosoft.com', clientId: 'my-app' }));
  assert.equal(own.app.config.auth.authority, 'https://login.microsoftonline.com/contoso.onmicrosoft.com');
  assert.equal(own.app.config.auth.clientId, 'my-app');
});

// ------------------------------------------------- queries

test('query: rows, repeated column names, binary values', async () => {
  const fake = makeVendor((sql, request) => {
    assert.equal(request.arrayRowMode, true);
    return {
      recordsets: [[[1, 'a', Buffer.from([0xab, 0x01])]]],
      columns: [[{ name: 'id' }, { name: 'id' }, { name: '' }]],
      rowsAffected: [1],
    };
  });
  setVendor(fake.vendor);
  const result = await query(conn(), 'SELECT 1');
  assert.deepEqual(result, {
    success: true,
    data: [{ id: 1, id_2: 'a', column3: '0xAB01' }],
    fields: [{ name: 'id', type: -1 }, { name: 'id_2', type: -1 }, { name: 'column3', type: -1 }],
    rowCount: 1,
  });
  // The pool is reused.
  await query(conn(), 'SELECT 1');
  assert.equal(fake.created.length, 1);
  assert.equal(pools.size, 1);
});

test('query: statements without rows give the affected count', async () => {
  setVendor(makeVendor(() => ({ recordsets: [], rowsAffected: [3, 4] })).vendor);
  assert.deepEqual(await query(conn(), 'INSERT ...'), { success: true, data: [], fields: [], rowCount: 7 });
});

test('query: Stop cancels the statement', async () => {
  setVendor(makeVendor(() => ({})).vendor);
  let stop;
  const running = query(conn(), 'WAIT', { onCancelable: (fn) => { stop = fn; } });
  await new Promise((resolve) => setTimeout(resolve, 10));
  stop();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
});

test('query: errors are returned; a read-only endpoint is explained', async () => {
  setVendor(
    makeVendor(() => {
      throw new Error('The CREATE TABLE statement is not supported on a Lakehouse SQL analytics endpoint.');
    }).vendor,
  );
  const result = await query(conn(), 'CREATE TABLE x (a int)');
  assert.equal(result.success, false);
  assert.match(result.error, /read-only. Use a Warehouse/);
  await closeAll();
  setVendor(makeVendor(() => ({})).vendor);
  const down = await query(conn({ host: 'unreachable.datawarehouse.fabric.microsoft.com' }), 'SELECT 1');
  assert.match(down.error, /Failed to connect/);
  assert.equal(pools.size, 0, 'a pool that failed is not kept');
});

test('test(): SELECT 1 with its own pool, closed after', async () => {
  const fake = makeVendor(() => ({ recordset: [{ ok: 1 }] }));
  setVendor(fake.vendor);
  assert.equal(await extension.internals.test(conn()), true);
  assert.equal(fake.created[0].closed, true);
  await assert.rejects(extension.internals.test(conn({ database: '' })), /Warehouse is required/);
});

// ------------------------------------------------- data tree

test('extractSchema: tables, views, types, keys', async () => {
  setVendor(
    makeVendor((sql) => {
      if (sql.includes('sys.objects')) {
        return {
          recordset: [
            { schema_name: 'dbo', table_name: 'orders', object_type: 'U ', column_name: 'order_id', column_id: 1, type_name: 'bigint', max_length: 8, precision: 19, scale: 0, is_nullable: false, is_identity: true },
            { schema_name: 'dbo', table_name: 'orders', object_type: 'U ', column_name: 'customer_id', column_id: 2, type_name: 'int', max_length: 4, precision: 10, scale: 0, is_nullable: true, is_identity: false },
            { schema_name: 'dbo', table_name: 'orders', object_type: 'U ', column_name: 'note', column_id: 3, type_name: 'varchar', max_length: 8000, precision: 0, scale: 0, is_nullable: true, is_identity: false },
            { schema_name: 'dbo', table_name: 'orders', object_type: 'U ', column_name: 'placed_at', column_id: 4, type_name: 'datetime2', max_length: 8, precision: 26, scale: 6, is_nullable: true, is_identity: false },
            { schema_name: 'marts', table_name: 'v_sales', object_type: 'V ', column_name: 'total', column_id: 1, type_name: 'decimal', max_length: 9, precision: 18, scale: 2, is_nullable: true, is_identity: false },
          ],
        };
      }
      if (sql.includes("'PRIMARY KEY'")) {
        return { recordset: [{ schema_name: 'dbo', table_name: 'orders', column_name: 'order_id', key_ordinal: 1 }] };
      }
      if (sql.includes('REFERENTIAL_CONSTRAINTS')) {
        return {
          recordset: [
            { fk_name: 'fk_cust', schema_name: 'dbo', table_name: 'orders', column_name: 'customer_id', delete_rule: 'NO ACTION', ref_schema_name: 'dbo', ref_table_name: 'customers', ref_column_name: 'id' },
          ],
        };
      }
      throw new Error(`unexpected ${sql}`);
    }).vendor,
  );
  const { tables } = await extractSchema(conn());
  assert.equal(tables.length, 2);
  const [orders, view] = tables;
  assert.equal(orders.type, 'TABLE');
  assert.equal(view.type, 'VIEW');
  assert.equal(view.schema, 'marts');
  assert.deepEqual(orders.columns.map((c) => c.typeName), ['bigint', 'int', 'varchar(8000)', 'datetime2(6)']);
  assert.equal(orders.columns[0].primaryKey, true);
  assert.equal(orders.columns[0].primaryKeySequenceId, 1);
  assert.equal(orders.columns[0].autoincrement, true);
  assert.equal(orders.columns[1].primaryKey, false);
  assert.equal(orders.columns[1].foreignKeys[0].primaryTableName, 'customers');
  assert.equal(view.columns[0].typeName, 'decimal(18,2)');
});

test('extractSchema: still lists tables when the key views fail', async () => {
  setVendor(
    makeVendor((sql) => {
      if (sql.includes('sys.objects')) {
        return { recordset: [{ schema_name: 'dbo', table_name: 't', object_type: 'U', column_name: 'a', column_id: 1, type_name: 'int', max_length: 4, precision: 10, scale: 0, is_nullable: 1, is_identity: 0 }] };
      }
      throw new Error('permission denied');
    }).vendor,
  );
  const { tables } = await extractSchema(conn());
  assert.equal(tables[0].columns[0].primaryKey, false);
  assert.deepEqual(tables[0].columns[0].foreignKeys, []);
});

// ------------------------------------------------- warehouse picker

const fakeFabricApi = () => {
  const calls = [];
  const pages = {
    'https://api.fabric.test/v1/workspaces': { value: [{ id: 'ws1', displayName: 'Sales' }], continuationUri: 'https://api.fabric.test/v1/workspaces?page=2' },
    'https://api.fabric.test/v1/workspaces?page=2': { value: [{ id: 'ws2', displayName: 'Finance' }] },
    'https://api.fabric.test/v1/workspaces/ws1/warehouses': {
      value: [{ id: 'wh1', displayName: 'sales_wh', properties: { connectionString: 'aaa.datawarehouse.fabric.microsoft.com' } }],
    },
    'https://api.fabric.test/v1/workspaces/ws1/lakehouses': {
      value: [{ id: 'lh1', displayName: 'raw_lh', properties: { sqlEndpointProperties: { connectionString: 'aaa.datawarehouse.fabric.microsoft.com' } } }],
    },
    'https://api.fabric.test/v1/workspaces/ws2/warehouses': {
      value: [{ id: 'wh2', displayName: 'gl', properties: { connectionString: 'bbb.datawarehouse.fabric.microsoft.com' } }],
    },
    'https://api.fabric.test/v1/workspaces/ws2/lakehouses': { value: [] },
  };
  const fetchFake = async (url, init) => {
    calls.push({ url, auth: init.headers.Authorization });
    const body = pages[url];
    return {
      ok: Boolean(body),
      status: body ? 200 : 404,
      headers: { get: () => null },
      json: async () => body || { message: 'not found' },
    };
  };
  return { calls, fetchFake };
};

test('listWarehouses: every workspace and page, warehouses first', async () => {
  setVendor(makeVendor(() => ({})).vendor);
  const api = fakeFabricApi();
  setFetch(api.fetchFake);
  const items = await listWarehouses(conn(), { apiBase: 'https://api.fabric.test/v1' });
  assert.deepEqual(
    items.map((item) => [item.workspace, item.kind, item.name, item.host]),
    [
      ['Finance', 'warehouse', 'gl', 'bbb.datawarehouse.fabric.microsoft.com'],
      ['Sales', 'warehouse', 'sales_wh', 'aaa.datawarehouse.fabric.microsoft.com'],
      ['Sales', 'lakehouse', 'raw_lh', 'aaa.datawarehouse.fabric.microsoft.com'],
    ],
  );
  // A token for the Fabric REST API, not for SQL.
  assert.equal(api.calls[0].auth, 'Bearer secret-token-for-https://api.fabric.microsoft.com/.default');
});

test('listWarehouses: one workspace by name', async () => {
  setVendor(makeVendor(() => ({})).vendor);
  const api = fakeFabricApi();
  setFetch(api.fetchFake);
  const items = await listWarehouses(conn(), { apiBase: 'https://api.fabric.test/v1', workspace: 'sales' });
  assert.deepEqual(items.map((item) => item.name), ['sales_wh', 'raw_lh']);
  assert.ok(!api.calls.some((call) => call.url.includes('ws2/')));
});

test('listWarehouses: a refused call says why', async () => {
  setVendor(makeVendor(() => ({})).vendor);
  setFetch(async () => ({ ok: false, status: 401, headers: { get: () => null }, json: async () => ({ message: 'Unauthorized' }) }));
  await assert.rejects(listWarehouses(conn(), { apiBase: 'https://api.fabric.test/v1' }), /Fabric API answered 401: Unauthorized/);
});

// ------------------------------------------------- the rest

test('activate registers the connection and the picker channel', async () => {
  const registered = [];
  const channels = {};
  extension.activate({
    connections: { register: (item) => registered.push(item) },
    ipc: { handle: (name, fn) => { channels[name] = fn; } },
    log: { info() {} },
  });
  assert.equal(registered[0].descriptor.type, 'fabric');
  assert.equal(registered[0].integrations['rosetta.dbt'], dbtSupport);
  assert.equal(registered[0].integrations['rosetta.rosetta-cli'], rosettaSupport);
  assert.equal(typeof channels['fabric:list-warehouses'], 'function');
  setVendor(makeVendor(() => ({})).vendor);
  setFetch(async () => ({ ok: false, status: 403, headers: { get: () => null }, json: async () => ({}) }));
  const answer = await channels['fabric:list-warehouses'](null, conn(), '');
  assert.deepEqual(answer, { ok: false, error: 'Fabric API answered 403' });
});

test('small helpers', () => {
  assert.equal(sameTarget(conn(), conn({ host: 'ABC123XYZ.datawarehouse.fabric.microsoft.com', database: 'SALES_WH' })), true);
  assert.equal(sameTarget(conn(), conn({ database: 'other' })), false);
  assert.equal(nameHint(conn()), 'sales_wh');
  assert.equal(typeLabel('varchar', -1), 'varchar(max)');
  assert.equal(typeLabel('nvarchar', 100), 'nvarchar(50)');
  assert.deepEqual(uniqueNames([{ name: 'a' }, { name: 'a' }, {}]), ['a', 'a_2', 'column3']);
  assert.equal(credentials.size, 0);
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
