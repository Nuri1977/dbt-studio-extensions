// Main-process half of the Microsoft SQL Server extension: how Studio
// reaches SQL Server, Azure SQL Database and Azure SQL Managed Instance.
//
// Queries go through `mssql` (built on `tedious`), a pure-JavaScript driver.
// It is bundled into vendor/mssql.js, so the extension has no native parts
// and installs as it is. `.build/` holds what rebuilds that file.
//
// A saved connection looks like:
//   { type: 'sqlserver', name, host, port, database, schema,
//     authType, username, password, tenantId, clientId,
//     encrypt, trustServerCertificate, odbcDriver }
//
// authType is one of:
//   sql                      SQL Server login (username, password)
//   entra-password           Microsoft Entra ID user and password
//                            (username, password, clientId, tenantId?)
//   entra-service-principal  Entra ID app: username is the client id,
//                            password the client secret (tenantId)
//   entra-default            Entra ID default credential: environment
//                            variables, managed identity or `az login`
//                            (clientId? of a user-assigned identity)
//
// The client id and secret of a service principal are kept in `username`
// and `password` so they go to Studio's keystore with the other secrets
// and reach dbt and the Rosetta CLI as environment variables.

const DEFAULT_PORT = 1433;
const DEFAULT_SCHEMA = 'dbo';
const DEFAULT_ODBC_DRIVER = 'ODBC Driver 18 for SQL Server';
const AUTH_TYPES = ['sql', 'entra-password', 'entra-service-principal', 'entra-default'];
const POOL_IDLE_MS = 5 * 60 * 1000;

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'sqlserver',
  displayName: 'SQL Server',
  aliases: ['mssql'],
  capabilities: { dbt: true },
  sql: { rules: { quote: 'bracket', folding: 'none', limit: 'top' } },
  lineageDialect: 'tsql',
};

const authOf = (conn) => (AUTH_TYPES.includes(conn.authType) ? conn.authType : 'sql');
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const isTemplated = (value) => typeof value === 'string' && value.includes('{{');

// ------------------------------------------------------------------ dbt

// The community adapter `dbt-sqlserver` (type `sqlserver`). The plain
// package has no way to connect by itself: it needs one of two optional
// Python packages. By default the profile uses `mssql-python`, Microsoft's
// driver that brings its own ODBC library, so nothing else is installed on
// the computer. When the user names an ODBC driver (advanced settings) the
// profile uses `pyodbc` with that driver instead. The v2 (Rust) engine has
// no SQL Server adapter, so dbt runs on the v1 (Python) engine.
const DBT_AUTHENTICATION = {
  'entra-password': 'ActiveDirectoryPassword',
  'entra-service-principal': 'ServicePrincipal',
  // dbt-sqlserver's `auto` tries environment, managed identity and the
  // Azure CLI, like the default credential of the Node driver.
  'entra-default': 'auto',
};

const backendOf = (conn) => {
  const odbcDriver = typeof conn.odbcDriver === 'string' ? conn.odbcDriver.trim() : '';
  return odbcDriver ? { backend: 'pyodbc', driver: odbcDriver } : { backend: 'mssql-python' };
};

// dbt-sqlserver uses pyodbc when a profile names no backend.
const odbcDriverOf = (output) => {
  const backend = String(output.backend || 'pyodbc').toLowerCase();
  if (backend !== 'pyodbc') return '';
  return output.driver || DEFAULT_ODBC_DRIVER;
};

const dbtSupport = {
  adapterType: 'sqlserver',
  adapterPackage: 'dbt-sqlserver',
  toProfileOutput: (conn, refs) => {
    const auth = authOf(conn);
    const output = {
      type: 'sqlserver',
      ...backendOf(conn),
      server: conn.host,
      port: portOf(conn),
      database: conn.database,
      schema: conn.schema || DEFAULT_SCHEMA,
    };
    if (auth !== 'sql') output.authentication = DBT_AUTHENTICATION[auth];
    if (auth === 'sql' || auth === 'entra-password') {
      output.user = refs.env('user');
      output.password = refs.env('password');
    }
    if (auth === 'entra-service-principal') {
      output.tenant_id = conn.tenantId;
      output.client_id = refs.env('user');
      output.client_secret = refs.env('password');
    }
    output.encrypt = conn.encrypt !== false;
    output.trust_cert = conn.trustServerCertificate === true;
    output.threads = 4;
    return output;
  },
  // For a dbt project that is cloned or imported: the connection settings
  // of its profiles.yml. Secrets are asked for.
  fromProfileOutput: (output) => {
    const method = String(output.authentication || 'sql');
    let authType = 'sql';
    if (method === 'ActiveDirectoryPassword') authType = 'entra-password';
    else if (method === 'ServicePrincipal') authType = 'entra-service-principal';
    else if (/^(auto|CLI|ActiveDirectoryMsi|environment|ActiveDirectoryInteractive|ActiveDirectoryIntegrated)$/i.test(method)) {
      authType = 'entra-default';
    }
    const username = authType === 'entra-service-principal' ? output.client_id : output.user;
    const result = {
      host: output.server || output.host,
      port: Number(output.port) || DEFAULT_PORT,
      database: output.database,
      schema: output.schema || DEFAULT_SCHEMA,
      authType,
      encrypt: output.encrypt !== false && String(output.encrypt).toLowerCase() !== 'false',
      trustServerCertificate: output.trust_cert === true || String(output.trust_cert).toLowerCase() === 'true',
      odbcDriver: odbcDriverOf(output),
    };
    if (output.tenant_id && !isTemplated(output.tenant_id)) result.tenantId = output.tenant_id;
    if (username && !isTemplated(username)) result.username = username;
    return result;
  },
};

// ------------------------------------------------------------- Rosetta

// Microsoft's JDBC Driver for SQL Server (Maven com.microsoft.sqlserver:
// mssql-jdbc). The user name and password are not in the URL: Studio writes
// them to main.conf as `${db-user-<name>}` and `${db-password-<name>}`.
const JDBC_AUTHENTICATION = {
  'entra-password': 'ActiveDirectoryPassword',
  'entra-service-principal': 'ActiveDirectoryServicePrincipal',
  'entra-default': 'ActiveDirectoryDefault',
};

// A JDBC property value with ; { or } in it goes in braces, } doubled.
const jdbcValue = (value) => {
  const text = String(value);
  return /[;{}=]/.test(text) ? `{${text.replace(/}/g, '}}')}}` : text;
};

const rosettaSupport = {
  toJdbcUrl: (conn) => {
    const auth = authOf(conn);
    const properties = [];
    if (conn.database) properties.push(`databaseName=${jdbcValue(conn.database)}`);
    properties.push(`encrypt=${conn.encrypt !== false}`);
    properties.push(`trustServerCertificate=${conn.trustServerCertificate === true}`);
    if (JDBC_AUTHENTICATION[auth]) properties.push(`authentication=${JDBC_AUTHENTICATION[auth]}`);
    return `jdbc:sqlserver://${conn.host}:${portOf(conn)};${properties.join(';')}`;
  },
};

// ------------------------------------------------------------ the driver

let driver = null;
const loadDriver = () => {
  if (!driver) driver = require('./vendor/mssql.js');
  return driver;
};

// The mssql config of a saved connection.
const toConfig = (conn) => {
  const auth = authOf(conn);
  const config = {
    server: String(conn.host || '').trim(),
    port: portOf(conn),
    connectionTimeout: 30000,
    // No time limit on a statement; the Stop button cancels it.
    requestTimeout: 0,
    options: {
      encrypt: conn.encrypt !== false,
      trustServerCertificate: conn.trustServerCertificate === true,
      appName: 'Rosetta DBT Studio',
      enableArithAbort: true,
    },
    pool: { max: 4, min: 0, idleTimeoutMillis: 60000 },
  };
  if (conn.database) config.database = conn.database;

  if (auth === 'sql') {
    config.user = conn.username || '';
    config.password = conn.password || '';
  } else if (auth === 'entra-password') {
    config.authentication = {
      type: 'azure-active-directory-password',
      options: {
        userName: conn.username || '',
        password: conn.password || '',
        clientId: conn.clientId || '',
        ...(conn.tenantId ? { tenantId: conn.tenantId } : {}),
      },
    };
  } else if (auth === 'entra-service-principal') {
    config.authentication = {
      type: 'azure-active-directory-service-principal-secret',
      options: {
        clientId: conn.username || '',
        clientSecret: conn.password || '',
        tenantId: conn.tenantId || '',
      },
    };
  } else {
    config.authentication = {
      type: 'azure-active-directory-default',
      options: conn.clientId ? { clientId: conn.clientId } : {},
    };
  }
  return config;
};

// One pool per distinct connection settings, so a query does not sign in
// again (an Entra ID token takes a round trip). Pools unused for five
// minutes are closed.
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
  const config = toConfig(conn);
  const key = JSON.stringify(config);
  let entry = pools.get(key);
  if (!entry) {
    const mssql = loadDriver();
    const pool = new mssql.ConnectionPool(config);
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

const closeAllPools = async () => {
  if (sweeper) {
    clearInterval(sweeper);
    sweeper = null;
  }
  await Promise.all(Array.from(pools.keys()).map(closePool));
};

const messageOf = (error) => {
  if (!error) return 'Unknown error';
  const own = error.message || String(error);
  // A batch can fail with several messages; the first one says why.
  const preceding = (error.precedingErrors || [])
    .map((item) => item && item.message)
    .filter(Boolean);
  const original = error.originalError && error.originalError.message;
  const parts = [...preceding, own];
  if (original && !parts.includes(original)) parts.push(original);
  return parts.join('\n');
};

// A value as the result grid can show it.
const toCell = (value) => {
  if (Buffer.isBuffer(value)) return `0x${value.toString('hex').toUpperCase()}`;
  return value;
};

// Column names for a row object: SQL Server allows empty and repeated ones.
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
  if (!conn.host || !String(conn.host).trim()) throw new Error('Host is required');
  if (conn.port !== undefined && conn.port !== '' && conn.port !== null) {
    const port = Number(conn.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Port must be a number between 1 and 65535');
    }
  }
  if (conn.authType && !AUTH_TYPES.includes(conn.authType)) {
    throw new Error(`Unknown sign-in method "${conn.authType}"`);
  }
  const auth = authOf(conn);
  if ((auth === 'sql' || auth === 'entra-password') && !conn.username) {
    throw new Error('Username is required');
  }
  if (auth === 'entra-password' && !conn.clientId) {
    throw new Error('Client ID is required for Entra ID password sign-in');
  }
  if (auth === 'entra-service-principal') {
    if (!conn.tenantId) throw new Error('Tenant ID is required for a service principal');
    if (!conn.username) throw new Error('Client ID is required for a service principal');
  }
};

// The test opens its own connection, so new settings are really tried.
const test = async (conn) => {
  await validate(conn);
  const mssql = loadDriver();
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
    const data = rows.map((row) =>
      Object.fromEntries(names.map((name, index) => [name, toCell(row[index])])),
    );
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

// The text Studio shows for a column type: nvarchar(50), decimal(10,2).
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
       c.is_identity,
       pk.key_ordinal
  FROM sys.objects AS o
  JOIN sys.schemas AS s ON s.schema_id = o.schema_id
  JOIN sys.columns AS c ON c.object_id = o.object_id
  JOIN sys.types AS t ON t.user_type_id = c.user_type_id
  LEFT JOIN (
        SELECT ic.object_id, ic.column_id, ic.key_ordinal
          FROM sys.indexes AS i
          JOIN sys.index_columns AS ic
            ON ic.object_id = i.object_id AND ic.index_id = i.index_id
         WHERE i.is_primary_key = 1
       ) AS pk ON pk.object_id = o.object_id AND pk.column_id = c.column_id
 WHERE o.type IN ('U', 'V')
   AND o.is_ms_shipped = 0
   AND s.name NOT IN ('sys', 'INFORMATION_SCHEMA')
 ORDER BY s.name, o.name, c.column_id`;

const FOREIGN_KEYS_SQL = `
SELECT fk.name AS fk_name,
       ps.name AS schema_name,
       pt.name AS table_name,
       pc.name AS column_name,
       fk.delete_referential_action_desc AS delete_rule,
       rs.name AS ref_schema_name,
       rt.name AS ref_table_name,
       rc.name AS ref_column_name
  FROM sys.foreign_keys AS fk
  JOIN sys.foreign_key_columns AS fkc ON fkc.constraint_object_id = fk.object_id
  JOIN sys.tables AS pt ON pt.object_id = fkc.parent_object_id
  JOIN sys.schemas AS ps ON ps.schema_id = pt.schema_id
  JOIN sys.columns AS pc ON pc.object_id = fkc.parent_object_id AND pc.column_id = fkc.parent_column_id
  JOIN sys.tables AS rt ON rt.object_id = fkc.referenced_object_id
  JOIN sys.schemas AS rs ON rs.schema_id = rt.schema_id
  JOIN sys.columns AS rc ON rc.object_id = fkc.referenced_object_id AND rc.column_id = fkc.referenced_column_id`;

// The tables and views of the connection's database, for the Data tree and
// for completions.
const extractSchema = async (conn) => {
  const handle = acquire(conn);
  try {
    const pool = await handle.pool;
    const columns = await pool.request().query(COLUMNS_SQL);
    let foreignKeys = { recordset: [] };
    try {
      foreignKeys = await pool.request().query(FOREIGN_KEYS_SQL);
    } catch {
      // Without permission on the catalog views the tree still shows tables.
    }

    const keysOf = new Map();
    (foreignKeys.recordset || []).forEach((row) => {
      const key = `${row.schema_name}.${row.table_name}.${row.column_name}`;
      if (!keysOf.has(key)) keysOf.set(key, []);
      keysOf.get(key).push({
        name: row.fk_name,
        schema: row.schema_name,
        tableName: row.table_name,
        columnName: row.column_name,
        deleteRule: String(row.delete_rule || 'NO_ACTION').replace(/_/g, ' '),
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
      const size = row.max_length === -1 ? 0 : ['nvarchar', 'nchar'].includes(type) ? row.max_length / 2 : row.max_length;
      tables.get(key).columns.push({
        name: row.column_name,
        typeName: typeLabel(row.type_name, row.max_length, row.precision, row.scale),
        ordinalPosition: Number(row.column_id),
        primaryKeySequenceId: Number(row.key_ordinal) || 0,
        columnDisplaySize: Number(size) || 0,
        scale: Number(row.scale) || 0,
        precision: Number(row.precision) || 0,
        columnProperties: [],
        autoincrement: row.is_identity === true || row.is_identity === 1,
        primaryKey: row.key_ordinal !== null && row.key_ordinal !== undefined,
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

const sameTarget = (a, b) =>
  String(a.host || '').toLowerCase() === String(b.host || '').toLowerCase() &&
  portOf(a) === portOf(b) &&
  (a.database || '') === (b.database || '');

const nameHint = (conn) => conn.database || conn.host || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to Microsoft SQL Server (T-SQL). ' +
  'Quote identifiers with square brackets ([schema].[table]). Limit rows with ' +
  '`SELECT TOP (n)`, or `ORDER BY ... OFFSET m ROWS FETCH NEXT n ROWS ONLY`; there is no LIMIT. ' +
  'Use T-SQL functions: GETDATE(), SYSDATETIME(), DATEADD, DATEDIFF, DATETRUNC (2022+), ' +
  'FORMAT, CONVERT, TRY_CAST, ISNULL, STRING_AGG, IIF. Strings concatenate with + or CONCAT. ' +
  'Unicode literals take the N prefix (N\'text\'). The default schema is usually dbo.';

exports.activate = (api) => {
  // From here on Studio can save, test and query SQL Server connections,
  // show their tables, write dbt profiles and give the Rosetta CLI a JDBC
  // URL. Removed again when the extension is disabled.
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
      closeAllPools();
    },
    // What the database declares for other extensions, by extension id.
    integrations: {
      'rosetta.dbt': dbtSupport,
      'rosetta.rosetta-cli': rosettaSupport,
    },
  });
  api.log.info('SQL Server connections are available');
};

exports.deactivate = () => closeAllPools();

// For the extension's own tests.
exports.internals = {
  studioPaging,
  descriptor,
  dbtSupport,
  rosettaSupport,
  toConfig,
  validate,
  test,
  query,
  extractSchema,
  sameTarget,
  typeLabel,
  uniqueNames,
  closeAllPools,
  pools,
  setDriver: (fake) => {
    driver = fake;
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

// T-SQL has no LIMIT. A query that sorts keeps its order with OFFSET/FETCH;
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
