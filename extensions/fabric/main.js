// Main-process half of the Microsoft Fabric extension: how Studio reaches a
// Fabric Data Warehouse (and, read-only, a Lakehouse's SQL analytics
// endpoint).
//
// Fabric speaks SQL Server's TDS protocol, so queries go through `mssql`
// (built on `tedious`), a pure-JavaScript driver. Fabric only accepts
// Microsoft Entra ID sign-in, and every method below hands tedious a token
// credential from @azure/identity or MSAL. All of it is bundled into
// vendor/mssql.js, so the extension has no native parts and installs as it
// is. `.build/` holds what rebuilds that file.
//
// A saved connection looks like:
//   { type: 'fabric', name, host, port, database, schema,
//     authType, username, password, tenantId, clientId,
//     workspace, odbcDriver }
//
// host      the warehouse's SQL connection string,
//           <id>.datawarehouse.fabric.microsoft.com
// database  the warehouse (or lakehouse) name
// workspace the workspace name, only for the user's information
//
// authType is one of:
//   entra-interactive        sign in in the browser, with MFA
//                            (username: optional login hint)
//   entra-service-principal  Entra ID app: username is the client id,
//                            password the client secret (tenantId)
//   entra-cli                the account of `az login`
//   entra-default            environment, managed identity, Azure CLI...
//   entra-password           Entra ID user and password (no MFA)
//
// The client id and secret of a service principal are kept in `username`
// and `password` so they go to Studio's keystore with the other secrets and
// reach dbt and the Rosetta CLI as environment variables.

const DEFAULT_PORT = 1433;
const DEFAULT_SCHEMA = 'dbo';
const AUTH_TYPES = ['entra-interactive', 'entra-service-principal', 'entra-cli', 'entra-default', 'entra-password'];
const DEFAULT_AUTH = 'entra-interactive';
const POOL_IDLE_MS = 5 * 60 * 1000;

// The public client of the Azure CLI. @azure/identity uses it for browser
// and password sign-in when no app of one's own is given; it may sign in to
// Fabric and Azure SQL in every tenant.
const DEVELOPER_CLIENT_ID = '04b07795-8ddb-461a-bbee-02f9e1bf7b46';
const SQL_SCOPE = 'https://database.windows.net/.default';
const FABRIC_API = 'https://api.fabric.microsoft.com/v1';
const FABRIC_API_SCOPE = 'https://api.fabric.microsoft.com/.default';

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'fabric',
  displayName: 'Microsoft Fabric',
  aliases: ['fabric-warehouse'],
  capabilities: { dbt: true },
  sql: { rules: { quote: 'bracket', folding: 'none', limit: 'top' } },
  lineageDialect: 'tsql',
};

const authOf = (conn) => (AUTH_TYPES.includes(conn.authType) ? conn.authType : DEFAULT_AUTH);
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const isTemplated = (value) => typeof value === 'string' && value.includes('{{');
const text = (value) => (value == null ? '' : String(value).trim());

// What the user may paste as the host: the bare name, or the whole SQL
// connection string with a scheme, a port or a trailing slash.
const hostOf = (conn) =>
  text(conn.host)
    .replace(/^[a-z]+:\/\//i, '')
    .replace(/^tcp:/i, '')
    .replace(/[/,].*$/, '')
    .replace(/:\d+$/, '');

// ------------------------------------------------------------------ dbt

// Microsoft's adapter `dbt-fabric` (type `fabric`). From 1.10 it brings its
// own driver (`mssql-python`), so nothing else is installed on the
// computer; older versions need an ODBC driver, named in the advanced
// settings. The v2 (Rust) engine has no Fabric adapter, so dbt runs on the
// v1 (Python) engine.
const DBT_AUTHENTICATION = {
  'entra-interactive': 'ActiveDirectoryInteractive',
  'entra-service-principal': 'ActiveDirectoryServicePrincipal',
  'entra-cli': 'CLI',
  'entra-default': 'ActiveDirectoryDefault',
  'entra-password': 'ActiveDirectoryPassword',
};

const dbtSupport = {
  adapterType: 'fabric',
  adapterPackage: 'dbt-fabric',
  toProfileOutput: (conn, refs) => {
    const auth = authOf(conn);
    const output = { type: 'fabric' };
    const driver = text(conn.odbcDriver);
    if (driver) output.driver = driver;
    Object.assign(output, {
      server: hostOf(conn),
      port: portOf(conn),
      database: conn.database,
      schema: text(conn.schema) || DEFAULT_SCHEMA,
      authentication: DBT_AUTHENTICATION[auth],
    });
    if (auth === 'entra-password') {
      output.user = refs.env('user');
      output.password = refs.env('password');
    }
    // The login hint, when one is given, picks the account in the browser.
    if (auth === 'entra-interactive' && text(conn.username)) output.user = refs.env('user');
    if (auth === 'entra-service-principal') {
      output.tenant_id = conn.tenantId;
      output.client_id = refs.env('user');
      output.client_secret = refs.env('password');
    }
    output.encrypt = true;
    output.trust_cert = false;
    output.retries = 3;
    output.threads = 4;
    return output;
  },
  // For a dbt project that is cloned or imported: the connection settings
  // of its profiles.yml. Secrets are asked for.
  fromProfileOutput: (output) => {
    const method = String(output.authentication || output.auth || '').toLowerCase();
    let authType = 'entra-default';
    if (method === 'activedirectoryinteractive') authType = 'entra-interactive';
    else if (method === 'serviceprincipal' || method === 'activedirectoryserviceprincipal') {
      authType = 'entra-service-principal';
    } else if (method === 'cli') authType = 'entra-cli';
    else if (method === 'activedirectorypassword') authType = 'entra-password';
    const username =
      authType === 'entra-service-principal'
        ? output.client_id || output.app_id
        : output.user || output.username || output.UID;
    const result = {
      host: output.server || output.host || '',
      port: Number(output.port) || DEFAULT_PORT,
      database: output.database,
      schema: output.schema || DEFAULT_SCHEMA,
      authType,
      odbcDriver: output.driver || '',
    };
    if (output.workspace_name || output.workspace) result.workspace = output.workspace_name || output.workspace;
    if (output.tenant_id && !isTemplated(output.tenant_id)) result.tenantId = output.tenant_id;
    if (username && !isTemplated(username)) result.username = username;
    return result;
  },
};

// ------------------------------------------------------------- Rosetta

// Microsoft's JDBC Driver for SQL Server (Maven com.microsoft.sqlserver:
// mssql-jdbc), which reaches Fabric too. The user name and password are not
// in the URL: Studio writes them to main.conf as `${db-user-<name>}` and
// `${db-password-<name>}`.
const JDBC_AUTHENTICATION = {
  'entra-interactive': 'ActiveDirectoryInteractive',
  'entra-service-principal': 'ActiveDirectoryServicePrincipal',
  'entra-cli': 'ActiveDirectoryDefault',
  'entra-default': 'ActiveDirectoryDefault',
  'entra-password': 'ActiveDirectoryPassword',
};

// A JDBC property value with ; { } or = in it goes in braces, } doubled.
const jdbcValue = (value) => {
  const raw = String(value);
  return /[;{}=]/.test(raw) ? `{${raw.replace(/}/g, '}}')}}` : raw;
};

const rosettaSupport = {
  toJdbcUrl: (conn) => {
    const properties = [];
    if (conn.database) properties.push(`databaseName=${jdbcValue(conn.database)}`);
    properties.push('encrypt=true');
    properties.push('trustServerCertificate=false');
    properties.push(`authentication=${JDBC_AUTHENTICATION[authOf(conn)]}`);
    return `jdbc:sqlserver://${hostOf(conn)}:${portOf(conn)};${properties.join(';')}`;
  },
};

// ------------------------------------------------------------ the driver

let vendor = null;
const loadVendor = () => {
  if (!vendor) vendor = require('./vendor/mssql.js');
  return vendor;
};

// Opens the sign-in page in the user's browser. Set by activate (Electron's
// shell); tests set their own.
let openBrowser = async (url) => {
  const { shell } = require('electron');
  await shell.openExternal(url);
};

const SIGNED_IN_PAGE =
  '<html><body style="font-family:sans-serif;margin:3em"><h2>Signed in to Microsoft Fabric.</h2>' +
  '<p>You can close this tab and go back to Rosetta DBT Studio.</p></body></html>';
const FAILED_PAGE =
  '<html><body style="font-family:sans-serif;margin:3em"><h2>Sign-in did not finish.</h2>' +
  '<p>Close this tab and try again in Rosetta DBT Studio.</p></body></html>';

const expiresOf = (result) => {
  const at = result && result.expiresOn;
  return at instanceof Date ? at.getTime() : Date.now() + 50 * 60 * 1000;
};

// Browser sign-in as a token credential: MSAL opens the Microsoft sign-in
// page, waits on a local loopback address for the answer, and keeps the
// account, so later tokens (and tokens for the Fabric REST API) come
// without asking again until the session ends.
class BrowserCredential {
  constructor({ tenantId, clientId, loginHint }) {
    const { msal } = loadVendor();
    this.loginHint = loginHint || undefined;
    this.app = new msal.PublicClientApplication({
      auth: {
        clientId: clientId || DEVELOPER_CLIENT_ID,
        authority: `https://login.microsoftonline.com/${tenantId || 'organizations'}`,
      },
    });
    this.account = null;
    this.pending = null;
  }

  async getToken(scopes) {
    const list = Array.isArray(scopes) ? scopes : [scopes];
    if (this.account) {
      try {
        const result = await this.app.acquireTokenSilent({ account: this.account, scopes: list });
        return { token: result.accessToken, expiresOnTimestamp: expiresOf(result) };
      } catch {
        // Expired or a new scope that needs consent: sign in again.
      }
    }
    // One browser window at a time, also when several queries start at once.
    if (!this.pending) {
      this.pending = this.app
        .acquireTokenInteractive({
          scopes: list,
          loginHint: this.loginHint,
          openBrowser,
          successTemplate: SIGNED_IN_PAGE,
          errorTemplate: FAILED_PAGE,
        })
        .finally(() => {
          this.pending = null;
        });
    }
    const result = await this.pending;
    this.account = result.account;
    return { token: result.accessToken, expiresOnTimestamp: expiresOf(result) };
  }
}

// One credential per sign-in, kept while Studio runs, so the browser opens
// once and an Entra ID token is not fetched for every statement.
const credentials = new Map();

const credentialKey = (conn) =>
  JSON.stringify([
    authOf(conn),
    text(conn.tenantId),
    text(conn.clientId),
    text(conn.username),
    // A changed secret makes a new credential; the secret itself is not kept
    // in the key.
    conn.password ? require('node:crypto').createHash('sha256').update(String(conn.password)).digest('hex') : '',
  ]);

const makeCredential = (conn) => {
  const { identity } = loadVendor();
  const auth = authOf(conn);
  const tenantId = text(conn.tenantId);
  const clientId = text(conn.clientId);
  if (auth === 'entra-service-principal') {
    return new identity.ClientSecretCredential(tenantId, text(conn.username), String(conn.password || ''));
  }
  if (auth === 'entra-password') {
    return new identity.UsernamePasswordCredential(
      tenantId || 'organizations',
      clientId || DEVELOPER_CLIENT_ID,
      text(conn.username),
      String(conn.password || ''),
    );
  }
  if (auth === 'entra-cli') return new identity.AzureCliCredential(tenantId ? { tenantId } : {});
  if (auth === 'entra-default') {
    return new identity.DefaultAzureCredential({
      ...(tenantId ? { tenantId } : {}),
      ...(clientId ? { managedIdentityClientId: clientId } : {}),
    });
  }
  return new BrowserCredential({ tenantId, clientId, loginHint: text(conn.username) });
};

const credentialOf = (conn) => {
  const key = credentialKey(conn);
  if (!credentials.has(key)) credentials.set(key, makeCredential(conn));
  return credentials.get(key);
};

// The mssql config of a saved connection. Fabric always encrypts.
const toConfig = (conn) => {
  const config = {
    server: hostOf(conn),
    port: portOf(conn),
    connectionTimeout: 60000,
    // No time limit on a statement; the Stop button cancels it.
    requestTimeout: 0,
    options: {
      encrypt: true,
      trustServerCertificate: false,
      appName: 'Rosetta DBT Studio',
      enableArithAbort: true,
    },
    pool: { max: 4, min: 0, idleTimeoutMillis: 60000 },
    authentication: { type: 'token-credential', options: { credential: credentialOf(conn) } },
  };
  if (conn.database) config.database = conn.database;
  return config;
};

// The settings that make a pool different, without the credential object.
const poolKey = (conn) =>
  JSON.stringify([hostOf(conn), portOf(conn), conn.database || '', credentialKey(conn)]);

// One pool per distinct connection settings. Pools unused for five minutes
// are closed.
const pools = new Map();
let sweeper = null;

const closePool = async (key) => {
  const entry = pools.get(key);
  if (!entry) return;
  pools.delete(key);
  try {
    const pool = await entry.pool;
    await pool.close();
  } catch {
    // It never connected, or is already closed.
  }
};

const sweep = () => {
  const now = Date.now();
  for (const [key, entry] of pools) {
    if (entry.active === 0 && now - entry.lastUsed > POOL_IDLE_MS) closePool(key);
  }
  if (pools.size === 0 && sweeper) {
    clearInterval(sweeper);
    sweeper = null;
  }
};

const acquire = (conn) => {
  const key = poolKey(conn);
  let entry = pools.get(key);
  if (!entry) {
    const { mssql } = loadVendor();
    const pool = new mssql.ConnectionPool(toConfig(conn));
    entry = { pool: pool.connect(), active: 0, lastUsed: Date.now() };
    pools.set(key, entry);
    // A pool that failed to connect is not kept.
    entry.pool.catch(() => {
      if (pools.get(key) === entry) pools.delete(key);
    });
    if (!sweeper) {
      sweeper = setInterval(sweep, 60000);
      if (sweeper.unref) sweeper.unref();
    }
  }
  entry.active += 1;
  const release = () => {
    entry.active -= 1;
    entry.lastUsed = Date.now();
  };
  return { pool: entry.pool, release };
};

const closeAll = async () => {
  if (sweeper) {
    clearInterval(sweeper);
    sweeper = null;
  }
  await Promise.all(Array.from(pools.keys()).map(closePool));
  credentials.clear();
};

const messageOf = (error) => {
  if (!error) return 'Unknown error';
  const own = error.message || String(error);
  // A batch can fail with several messages; the first one says why.
  const preceding = (error.precedingErrors || []).map((item) => item && item.message).filter(Boolean);
  const original = error.originalError && error.originalError.message;
  const parts = [...preceding, own];
  if (original && !parts.includes(original)) parts.push(original);
  let message = parts.join('\n');
  // Fabric's own words for a read-only SQL analytics endpoint.
  if (/not supported|read[- ]only/i.test(message) && /lakehouse|analytics endpoint/i.test(message)) {
    message += '\nThis is a Lakehouse SQL analytics endpoint, which is read-only. Use a Warehouse to write.';
  }
  return message;
};

// A value as the result grid can show it.
const toCell = (value) => {
  if (Buffer.isBuffer(value)) return `0x${value.toString('hex').toUpperCase()}`;
  return value;
};

// Column names for a row object: T-SQL allows empty and repeated ones.
const uniqueNames = (columns) => {
  const seen = new Map();
  return columns.map((column, index) => {
    const base = column && column.name ? column.name : `column${index + 1}`;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
};

// ----------------------------------------------------- what Studio calls

const validate = async (conn) => {
  const host = hostOf(conn);
  if (!host) throw new Error('Host is required: the SQL connection string of the warehouse');
  if (conn.port !== undefined && conn.port !== '' && conn.port !== null) {
    const port = Number(conn.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Port must be a number between 1 and 65535');
    }
  }
  if (!text(conn.database)) throw new Error('Warehouse is required');
  if (conn.authType && !AUTH_TYPES.includes(conn.authType)) {
    throw new Error(`Unknown sign-in method "${conn.authType}"`);
  }
  const auth = authOf(conn);
  if (auth === 'entra-password' && !text(conn.username)) throw new Error('User is required');
  if (auth === 'entra-service-principal') {
    if (!text(conn.tenantId)) throw new Error('Tenant ID is required for a service principal');
    if (!text(conn.username)) throw new Error('Client ID is required for a service principal');
    if (!conn.password) throw new Error('Client secret is required for a service principal');
  }
};

// The test opens its own connection, so new settings are really tried.
const test = async (conn) => {
  await validate(conn);
  const { mssql } = loadVendor();
  const pool = new mssql.ConnectionPool(toConfig(conn));
  try {
    await pool.connect();
    const result = await pool.request().query('SELECT 1 AS ok');
    return Boolean(result.recordset && result.recordset[0] && result.recordset[0].ok === 1);
  } catch (error) {
    throw new Error(messageOf(error));
  } finally {
    try {
      await pool.close();
    } catch {
      // Already closed.
    }
  }
};

const query = async (conn, studioSql, ctx) => {
  const sql = studioPaging(studioSql);
  let cancelled = false;
  let handle = null;
  try {
    handle = acquire(conn);
    const pool = await handle.pool;
    const request = pool.request();
    // Rows as arrays, so empty and repeated column names keep their values.
    request.arrayRowMode = true;
    if (ctx && ctx.onCancelable) {
      ctx.onCancelable(() => {
        cancelled = true;
        request.cancel();
      });
    }
    const result = await request.query(sql);
    // A batch can return several result sets; the grid shows the last one.
    const sets = result.recordsets || [];
    const columnSets = result.columns || [];
    if (!sets.length) {
      const affected = (result.rowsAffected || []).reduce((sum, n) => sum + n, 0);
      return { success: true, data: [], fields: [], rowCount: affected };
    }
    const last = sets.length - 1;
    const rows = sets[last] || [];
    const columns = columnSets[last] || [];
    const names = uniqueNames(columns);
    const data = rows.map((row) => Object.fromEntries(names.map((name, index) => [name, toCell(row[index])])));
    return {
      success: true,
      data,
      fields: names.map((name) => ({ name, type: -1 })),
      rowCount: data.length,
    };
  } catch (error) {
    const code = error && (error.code || (error.originalError && error.originalError.code));
    return {
      success: false,
      error: cancelled || code === 'ECANCEL' ? 'Query cancelled' : messageOf(error),
    };
  } finally {
    if (handle) handle.release();
  }
};

// The text Studio shows for a column type: varchar(50), decimal(10,2).
// Fabric has no nvarchar; it is handled for the SQL analytics endpoint.
const typeLabel = (type, maxLength, precision, scale) => {
  const name = String(type || '').toLowerCase();
  if (['varchar', 'char', 'varbinary', 'binary'].includes(name)) {
    return `${name}(${maxLength === -1 ? 'max' : maxLength})`;
  }
  if (['nvarchar', 'nchar'].includes(name)) {
    return `${name}(${maxLength === -1 ? 'max' : maxLength / 2})`;
  }
  if (['decimal', 'numeric'].includes(name)) return `${name}(${precision},${scale})`;
  if (['datetime2', 'datetimeoffset', 'time'].includes(name)) return `${name}(${scale})`;
  return name;
};

// Tables, views and their columns. Fabric's system schemas (sys,
// INFORMATION_SCHEMA, queryinsights) are left out.
const COLUMNS_SQL = `
SELECT s.name AS schema_name,
       o.name AS table_name,
       o.type AS object_type,
       c.name AS column_name,
       c.column_id,
       t.name AS type_name,
       c.max_length,
       c.precision,
       c.scale,
       c.is_nullable,
       c.is_identity
  FROM sys.objects AS o
  JOIN sys.schemas AS s ON s.schema_id = o.schema_id
  JOIN sys.columns AS c ON c.object_id = o.object_id
  JOIN sys.types AS t ON t.user_type_id = c.user_type_id
 WHERE o.type IN ('U', 'V')
   AND o.is_ms_shipped = 0
   AND s.name NOT IN ('sys', 'INFORMATION_SCHEMA', 'queryinsights')
 ORDER BY s.name, o.name, c.column_id`;

// Fabric's primary keys and foreign keys are NOT ENFORCED, but declared and
// listed in INFORMATION_SCHEMA like SQL Server's.
const PRIMARY_KEYS_SQL = `
SELECT k.TABLE_SCHEMA AS schema_name,
       k.TABLE_NAME AS table_name,
       k.COLUMN_NAME AS column_name,
       k.ORDINAL_POSITION AS key_ordinal
  FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS AS tc
  JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE AS k
    ON k.CONSTRAINT_SCHEMA = tc.CONSTRAINT_SCHEMA AND k.CONSTRAINT_NAME = tc.CONSTRAINT_NAME
 WHERE tc.CONSTRAINT_TYPE = 'PRIMARY KEY'`;

const FOREIGN_KEYS_SQL = `
SELECT rc.CONSTRAINT_NAME AS fk_name,
       k.TABLE_SCHEMA AS schema_name,
       k.TABLE_NAME AS table_name,
       k.COLUMN_NAME AS column_name,
       rc.DELETE_RULE AS delete_rule,
       p.TABLE_SCHEMA AS ref_schema_name,
       p.TABLE_NAME AS ref_table_name,
       p.COLUMN_NAME AS ref_column_name
  FROM INFORMATION_SCHEMA.REFERENTIAL_CONSTRAINTS AS rc
  JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE AS k
    ON k.CONSTRAINT_SCHEMA = rc.CONSTRAINT_SCHEMA AND k.CONSTRAINT_NAME = rc.CONSTRAINT_NAME
  JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE AS p
    ON p.CONSTRAINT_SCHEMA = rc.UNIQUE_CONSTRAINT_SCHEMA AND p.CONSTRAINT_NAME = rc.UNIQUE_CONSTRAINT_NAME
   AND p.ORDINAL_POSITION = k.ORDINAL_POSITION`;

// The tables and views of the warehouse, for the Data tree and completions.
const extractSchema = async (conn) => {
  const handle = acquire(conn);
  try {
    const pool = await handle.pool;
    const columns = await pool.request().query(COLUMNS_SQL);
    const optional = async (sql) => {
      try {
        return (await pool.request().query(sql)).recordset || [];
      } catch {
        // Without these the tree still shows the tables.
        return [];
      }
    };
    const [primaryKeys, foreignKeys] = [await optional(PRIMARY_KEYS_SQL), await optional(FOREIGN_KEYS_SQL)];

    const keyOrdinal = new Map();
    primaryKeys.forEach((row) => {
      keyOrdinal.set(`${row.schema_name}.${row.table_name}.${row.column_name}`, Number(row.key_ordinal) || 1);
    });
    const keysOf = new Map();
    foreignKeys.forEach((row) => {
      const key = `${row.schema_name}.${row.table_name}.${row.column_name}`;
      if (!keysOf.has(key)) keysOf.set(key, []);
      keysOf.get(key).push({
        name: row.fk_name,
        schema: row.schema_name,
        tableName: row.table_name,
        columnName: row.column_name,
        deleteRule: String(row.delete_rule || 'NO ACTION').replace(/_/g, ' '),
        primaryTableSchema: row.ref_schema_name,
        primaryTableName: row.ref_table_name,
        primaryColumnName: row.ref_column_name,
      });
    });

    const tables = new Map();
    (columns.recordset || []).forEach((row) => {
      const key = `${row.schema_name}.${row.table_name}`;
      if (!tables.has(key)) {
        tables.set(key, {
          name: row.table_name,
          type: String(row.object_type).trim() === 'V' ? 'VIEW' : 'TABLE',
          schema: row.schema_name,
          columns: [],
        });
      }
      const type = String(row.type_name || '').toLowerCase();
      const size =
        row.max_length === -1 ? 0 : ['nvarchar', 'nchar'].includes(type) ? row.max_length / 2 : row.max_length;
      const ordinal = keyOrdinal.get(`${key}.${row.column_name}`) || 0;
      tables.get(key).columns.push({
        name: row.column_name,
        typeName: typeLabel(row.type_name, row.max_length, row.precision, row.scale),
        ordinalPosition: Number(row.column_id),
        primaryKeySequenceId: ordinal,
        columnDisplaySize: Number(size) || 0,
        scale: Number(row.scale) || 0,
        precision: Number(row.precision) || 0,
        columnProperties: [],
        autoincrement: row.is_identity === true || row.is_identity === 1,
        primaryKey: ordinal > 0,
        nullable: row.is_nullable === true || row.is_nullable === 1,
        foreignKeys: keysOf.get(`${key}.${row.column_name}`) || [],
      });
    });
    return { tables: Array.from(tables.values()) };
  } catch (error) {
    throw new Error(messageOf(error));
  } finally {
    handle.release();
  }
};

// ------------------------------------------------- finding a warehouse

// Set in tests; Node's own fetch otherwise.
let fetchImpl = (...args) => fetch(...args);

const fabricGet = async (token, url) => {
  const response = await fetchImpl(url, { headers: { Authorization: `Bearer ${token}` } });
  if (response.status === 429) {
    const wait = Math.min(Number(response.headers.get('retry-after')) || 2, 30);
    await new Promise((resolve) => setTimeout(resolve, wait * 1000));
    return fabricGet(token, url);
  }
  if (!response.ok) {
    let detail = '';
    try {
      const body = await response.json();
      detail = body && (body.message || (body.error && body.error.message));
    } catch {
      // No JSON body.
    }
    throw new Error(`Fabric API answered ${response.status}${detail ? `: ${detail}` : ''}`);
  }
  return response.json();
};

// Every page of a Fabric list (continuationUri).
const listAll = async (token, url) => {
  const items = [];
  let next = url;
  while (next) {
    const page = await fabricGet(token, next);
    items.push(...(page.value || []));
    next = page.continuationUri || null;
  }
  return items;
};

// The warehouses (and lakehouse SQL endpoints) the signed-in identity can
// see, with the host and database to put in the form. Asks the Fabric REST
// API with the same sign-in as the form.
const listWarehouses = async (conn, options = {}) => {
  const credential = credentialOf(conn);
  const { token } = await credential.getToken(FABRIC_API_SCOPE);
  const base = options.apiBase || FABRIC_API;
  const workspaces = await listAll(token, `${base}/workspaces`);
  const wanted = text(options.workspace).toLowerCase();
  const chosen = wanted
    ? workspaces.filter((ws) => String(ws.displayName || '').toLowerCase() === wanted || ws.id === wanted)
    : workspaces;

  const found = [];
  // A few workspaces at a time: Fabric throttles a burst of calls.
  const queue = [...chosen];
  const worker = async () => {
    while (queue.length) {
      const ws = queue.shift();
      const [warehouses, lakehouses] = await Promise.all([
        listAll(token, `${base}/workspaces/${ws.id}/warehouses`).catch(() => []),
        options.lakehouses === false
          ? []
          : listAll(token, `${base}/workspaces/${ws.id}/lakehouses`).catch(() => []),
      ]);
      warehouses.forEach((item) => {
        const host = item.properties && item.properties.connectionString;
        if (host) {
          found.push({ kind: 'warehouse', workspace: ws.displayName, workspaceId: ws.id, name: item.displayName, id: item.id, host });
        }
      });
      lakehouses.forEach((item) => {
        const endpoint = item.properties && item.properties.sqlEndpointProperties;
        if (endpoint && endpoint.connectionString) {
          found.push({
            kind: 'lakehouse',
            workspace: ws.displayName,
            workspaceId: ws.id,
            name: item.displayName,
            id: item.id,
            host: endpoint.connectionString,
          });
        }
      });
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, chosen.length) }, worker));
  return found.sort(
    (a, b) =>
      String(a.workspace).localeCompare(String(b.workspace)) ||
      (a.kind === b.kind ? 0 : a.kind === 'warehouse' ? -1 : 1) ||
      String(a.name).localeCompare(String(b.name)),
  );
};

const sameTarget = (a, b) =>
  hostOf(a).toLowerCase() === hostOf(b).toLowerCase() &&
  portOf(a) === portOf(b) &&
  (a.database || '').toLowerCase() === (b.database || '').toLowerCase();

const nameHint = (conn) => conn.database || conn.workspace || hostOf(conn) || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to a Microsoft Fabric Data Warehouse (T-SQL, a subset of SQL Server). ' +
  'Quote identifiers with square brackets ([schema].[table]). Limit rows with `SELECT TOP (n)`, or ' +
  '`ORDER BY ... OFFSET m ROWS FETCH NEXT n ROWS ONLY`; there is no LIMIT. ' +
  'Fabric has no nvarchar, nchar, text, money, datetime or smalldatetime columns: use varchar(n) ' +
  '(UTF-8), char(n), decimal(p,s), datetime2(6), date and time(6). Primary, unique and foreign keys ' +
  'must be declared NOT ENFORCED. CREATE TABLE AS SELECT (CTAS) and INSERT ... SELECT are the usual ' +
  'ways to load. Use T-SQL functions: GETDATE(), SYSDATETIME(), DATEADD, DATEDIFF, DATETRUNC, CONVERT, ' +
  'TRY_CAST, ISNULL, STRING_AGG, IIF. A Lakehouse SQL analytics endpoint is read-only.';

exports.activate = (api) => {
  // From here on Studio can save, test and query Fabric connections, show
  // their tables, write dbt profiles and give the Rosetta CLI a JDBC URL.
  // Removed again when the extension is disabled.
  api.connections.register({
    descriptor,
    validate,
    test,
    query,
    extractSchema,
    sameTarget,
    nameHint,
    agentHint,
    dispose: () => {
      closeAll();
    },
    // What the database declares for other extensions, by extension id.
    integrations: {
      'rosetta.dbt': dbtSupport,
      'rosetta.rosetta-cli': rosettaSupport,
    },
  });

  // The warehouse picker of the form. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('fabric:list-warehouses', async (_event, conn, workspace) => {
    try {
      return { ok: true, items: await listWarehouses(conn || {}, { workspace }) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });

  api.log.info('Microsoft Fabric connections are available');
};

exports.deactivate = () => closeAll();

// For the extension's own tests.
exports.internals = {
  studioPaging,
  descriptor,
  dbtSupport,
  rosettaSupport,
  hostOf,
  toConfig,
  validate,
  test,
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
  COLUMNS_SQL,
  PRIMARY_KEYS_SQL,
  FOREIGN_KEYS_SQL,
  setVendor: (fake) => {
    vendor = fake;
  },
  setFetch: (fake) => {
    fetchImpl = fake;
  },
  setOpenBrowser: (fake) => {
    openBrowser = fake;
  },
};

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a SELECT with ANSI-style wrappers:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
//   SELECT * FROM (<query>) AS subquery [ORDER BY ...] LIMIT <n> OFFSET <m>
// Studio has no hook for a database to give its own form, so the query
// function rewrites these two (and only these two) into this database's SQL.

// The words of `sql` outside parentheses, strings and comments, upper case.
function topLevelWords(sql) {
  const words = [];
  let depth = 0;
  let i = 0;
  while (i < sql.length) {
    const c = sql[i];
    if (c === '-' && sql[i + 1] === '-') {
      const end = sql.indexOf('\n', i);
      i = end < 0 ? sql.length : end;
    } else if (c === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end < 0 ? sql.length : end + 2;
    } else if (c === "'" || c === '"' || c === '`' || c === '[') {
      const close = c === '[' ? ']' : c;
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === close) {
          if (close !== ']' && sql[j + 1] === close) {
            j += 2;
            continue;
          }
          break;
        }
        j += 1;
      }
      i = j + 1;
    } else if (c === '(') {
      depth += 1;
      i += 1;
    } else if (c === ')') {
      depth -= 1;
      i += 1;
    } else if (/[A-Za-z_]/.test(c)) {
      let j = i;
      while (j < sql.length && /[A-Za-z0-9_$#@]/.test(sql[j])) j += 1;
      if (depth === 0) words.push(sql.slice(i, j).toUpperCase());
      i = j;
    } else {
      i += 1;
    }
  }
  return words;
}

function clausesOf(body) {
  const words = topLevelWords(body);
  const has = (w) => words.includes(w);
  const orderBy = words.some((w, k) => w === 'ORDER' && words[k + 1] === 'BY');
  return {
    first: words[0] || '',
    orderBy,
    paging: has('LIMIT') || has('OFFSET') || has('FETCH') || has('TOP') || has('SAMPLE'),
  };
}

const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;
const PAGED_WRAPPER = /^SELECT \* FROM \(([\s\S]*)\) AS subquery( ORDER BY [\s\S]+)? LIMIT (\d+) OFFSET (\d+)$/;

// Fabric's T-SQL has no LIMIT. A query that sorts keeps its order with OFFSET/FETCH;
// one that does not is capped with TOP.
function studioPaging(sql) {
  if (typeof sql !== 'string') return sql;
  const cap = ROW_CAP_WRAPPER.exec(sql);
  if (cap) {
    const [, body, n] = cap;
    const c = clausesOf(body);
    if (c.paging) return body;
    if (c.orderBy) return `${body}\nOFFSET 0 ROWS FETCH NEXT ${n} ROWS ONLY`;
    // A WITH cannot sit inside a derived table in T-SQL.
    if (c.first === 'WITH') return body;
    return `SELECT TOP (${n}) * FROM (\n${body}\n) AS rs_result`;
  }
  const paged = PAGED_WRAPPER.exec(sql);
  if (paged) {
    const [, base, orderBy, n, m] = paged;
    const order = orderBy ? orderBy.trim() : 'ORDER BY (SELECT NULL)';
    return `SELECT * FROM (${base}) AS subquery ${order} OFFSET ${m} ROWS FETCH NEXT ${n} ROWS ONLY`;
  }
  return sql;
}
