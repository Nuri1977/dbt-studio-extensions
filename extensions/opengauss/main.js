// Main-process half of the openGauss extension: how Studio reaches an
// openGauss server (a self-managed install, the openGauss Docker image, or a
// service built on openGauss).
//
// openGauss speaks PostgreSQL's wire protocol, so queries go through
// node-postgres (`pg`), a pure-JavaScript driver bundled into vendor/pg.js:
// no native parts, the extension installs as it is. `.build/` holds what
// rebuilds that file.
//
// openGauss keeps passwords as SHA256 (or SM3) keys by default and asks for
// them with its own authentication requests, which the stock pg driver does
// not know. The bundled pg is built with two small hooks that hand those
// requests to vendor/opengauss-auth.js (SHA256, MD5_SHA256 and SM3, with the
// server's signature checked first), so a default openGauss server works
// without switching it to md5.
//
// A saved connection looks like:
//   { type: 'opengauss', name, host, port, database, schema, username,
//     password, sslmode }
//
// sslmode is one of disable, require, verify-ca, verify-full (as libpq).
// The initial user (omm) cannot log in over the network: openGauss refuses
// it ("Forbid remote connection with initial user"), so another user is
// needed. The Docker image makes `gaussdb` with the GS_PASSWORD password.

const DEFAULT_PORT = 5432;
const DEFAULT_DATABASE = 'postgres';
const DEFAULT_SCHEMA = 'public';
const DEFAULT_USER = 'gaussdb';
const SSL_MODES = ['disable', 'require', 'verify-ca', 'verify-full'];
const CLIENT_IDLE_MS = 5 * 60 * 1000;
// Schemas openGauss keeps for itself (catalogs, performance views, DB4AI,
// the ledger, built-in packages); not shown in the Data tree or the schema
// picker. Names starting dbe_ and pkg_ are its built-in packages too.
const SYSTEM_SCHEMAS = [
  'pg_catalog',
  'information_schema',
  'pg_toast',
  'blockchain',
  'coverage',
  'cstore',
  'db4ai',
  'dbe_perf',
  'dbe_pldebugger',
  'dbe_pldeveloper',
  'dbe_sql_util',
  'pkg_service',
  'pkg_util',
  'snapshot',
  'sqladvisor',
  'sys',
  'xmltype',
];
const SYSTEM_SCHEMA_PATTERNS = ['dbe\\_%', 'pkg\\_%', 'pg\\_temp\\_%', 'pg\\_toast\\_temp\\_%'];

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'opengauss',
  displayName: 'openGauss',
  aliases: ['gaussdb', 'opengauss-lite'],
  capabilities: { dbt: true },
  sql: { rules: { quote: 'double', folding: 'lower', limit: 'limit' } },
  lineageDialect: 'postgres',
};

const hostOf = (conn) => String(conn.host || '').trim();
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const sslModeOf = (conn) => (SSL_MODES.includes(conn.sslmode) ? conn.sslmode : 'disable');
const databaseOf = (conn) => String(conn.database || '').trim() || DEFAULT_DATABASE;
const schemaOf = (conn) => String(conn.schema || '').trim() || DEFAULT_SCHEMA;
const isTemplated = (value) => typeof value === 'string' && value.includes('{{');

// ------------------------------------------------------------------ dbt

// Studio sets db-password-<name> only when a password is stored, and dbt
// stops on an env_var that is not set, so the password reference gets an
// empty default: {{ env_var("db-password-x", "") }}. A local server set to
// trust connections needs no password.
const withEmptyDefault = (ref) =>
  typeof ref === 'string' ? ref.replace(/^\{\{\s*env_var\((["'])([^"']+)\1\)\s*\}\}$/, '{{ env_var("$2", "") }}') : ref;

// dbt runs through the PostgreSQL adapter `dbt-postgres` (type `postgres`):
// openGauss answers its catalog queries and SQL, and dbt run / test work.
// (dbt-gaussdbdws 1.0.1 works too; dbt-opengauss 1.0.1 is for dbt-core 1.0
// and does not install a working adapter.) dbt's driver psycopg2 uses
// PostgreSQL's libpq, which knows md5 but not openGauss's SHA256: the dbt
// user's password has to be stored as md5 too (password_encryption_type = 1
// when it is set, or 0) and pg_hba.conf has to say md5 for it. Because
// `postgres` is one of the Rust engine's built-in adapters, dbt also runs on
// the v2 engine.
const dbtSupport = {
  adapterType: 'postgres',
  adapterPackage: 'dbt-postgres',
  toProfileOutput: (conn, refs) => ({
    type: 'postgres',
    host: hostOf(conn),
    port: portOf(conn),
    user: refs.env('user'),
    pass: withEmptyDefault(refs.env('password')),
    dbname: databaseOf(conn),
    schema: schemaOf(conn),
    sslmode: sslModeOf(conn),
    threads: 4,
  }),
  // For a dbt project that is cloned or imported: the connection settings
  // of its profiles.yml. Secrets are asked for.
  fromProfileOutput: (output) => {
    const user = output.user || output.username;
    const result = {
      host: output.host,
      port: Number(output.port) || DEFAULT_PORT,
      database: output.dbname || output.database || DEFAULT_DATABASE,
      schema: output.schema || DEFAULT_SCHEMA,
      sslmode: SSL_MODES.includes(output.sslmode) ? output.sslmode : 'disable',
    };
    if (user && !isTemplated(user)) result.username = user;
    return result;
  },
};

// ------------------------------------------------------------- Rosetta

// openGauss's own JDBC driver (Maven org.opengauss:opengauss-jdbc) knows its
// SHA256 and SM3 logins; PostgreSQL's does not. Its URLs start
// jdbc:opengauss://. The user name and password are not in the URL: Studio
// writes them to main.conf as `${db-user-<name>}` and `${db-password-<name>}`.
const rosettaSupport = {
  toJdbcUrl: (conn) => {
    const properties = [`sslmode=${sslModeOf(conn)}`];
    if (conn.schema) properties.push(`currentSchema=${encodeURIComponent(schemaOf(conn))}`);
    return `jdbc:opengauss://${hostOf(conn)}:${portOf(conn)}/${encodeURIComponent(databaseOf(conn))}?${properties.join('&')}`;
  },
};

// ------------------------------------------------------------ the driver

let driver = null;
const loadDriver = () => {
  if (!driver) driver = require('./vendor/pg.js');
  return driver;
};

const sslOf = (conn) => {
  const mode = sslModeOf(conn);
  if (mode === 'disable') return false;
  // require: encrypted, certificate not checked (as libpq).
  if (mode === 'require') return { rejectUnauthorized: false };
  // verify-ca checks the chain; verify-full also the host name.
  if (mode === 'verify-ca') return { rejectUnauthorized: true, checkServerIdentity: () => undefined };
  return { rejectUnauthorized: true };
};

// The pg client settings of a saved connection. The schema is the search
// path from the start, so unqualified names find the connection's schema
// first, then public.
const toConfig = (conn) => ({
  host: hostOf(conn),
  port: portOf(conn),
  user: String(conn.username || '').trim(),
  password: conn.password || '',
  database: databaseOf(conn),
  ssl: sslOf(conn),
  options: `-c search_path=${schemaOf(conn) === DEFAULT_SCHEMA ? DEFAULT_SCHEMA : `${schemaOf(conn)},${DEFAULT_SCHEMA}`}`,
  application_name: 'Rosetta DBT Studio',
  connectionTimeoutMillis: 30000,
});

// One client per distinct connection settings, reused for queries; a
// client unused for five minutes is closed. Queries on one client run one
// after the other, as on a psql session.
const clients = new Map();
let sweeper = null;

const closeClient = async (key) => {
  const entry = clients.get(key);
  if (!entry) return;
  clients.delete(key);
  try {
    const client = await entry.client;
    await client.end();
  } catch {
    // It never connected, or is already closed.
  }
};

const sweep = () => {
  const now = Date.now();
  for (const [key, entry] of clients) {
    if (entry.active === 0 && now - entry.lastUsed > CLIENT_IDLE_MS) closeClient(key);
  }
  if (clients.size === 0 && sweeper) {
    clearInterval(sweeper);
    sweeper = null;
  }
};

// openGauss runs each session on a thread: pg_backend_pid() is a 64-bit
// thread (or, with the thread pool, session) id, not the 32-bit process id
// of the protocol's BackendKeyData, and pg_cancel_backend wants that id. So a
// client that runs queries learns it once, right after connecting.
const connectNew = async (config, { withBackendPid = false } = {}) => {
  const pg = loadDriver();
  const client = new pg.Client(config);
  try {
    await client.connect();
  } catch (error) {
    // A refused login (a wrong password is caught before any answer is
    // sent) would otherwise keep the socket open until the server's
    // authentication_timeout.
    client.end().catch(() => {});
    throw error;
  }
  if (withBackendPid) {
    try {
      const result = await client.query('SELECT pg_backend_pid()::text AS pid');
      client.openGaussBackendPid = (result.rows[0] && result.rows[0].pid) || null;
    } catch {
      client.openGaussBackendPid = null;
    }
  }
  return client;
};

const acquire = (conn) => {
  const config = toConfig(conn);
  const key = JSON.stringify(config);
  let entry = clients.get(key);
  if (!entry) {
    entry = { client: connectNew(config, { withBackendPid: true }), active: 0, lastUsed: Date.now(), config };
    clients.set(key, entry);
    entry.client
      .then((client) => {
        // A client the server dropped is not reused.
        client.on('error', () => {
          if (clients.get(key) === entry) clients.delete(key);
        });
        client.on('end', () => {
          if (clients.get(key) === entry) clients.delete(key);
        });
      })
      .catch(() => {
        if (clients.get(key) === entry) clients.delete(key);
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
  return { client: entry.client, config: entry.config, release };
};

const closeAllClients = async () => {
  if (sweeper) {
    clearInterval(sweeper);
    sweeper = null;
  }
  await Promise.all(Array.from(clients.keys()).map(closeClient));
};

// Errors in words a user can act on, with the server's DETAIL and HINT.
const messageOf = (error) => {
  if (!error) return 'Unknown error';
  if (error.code === 'ECONNREFUSED') {
    return `Nothing answers at ${error.address || 'the host'}:${error.port || ''}. Is openGauss running on this port?`;
  }
  if (error.code === 'ENOTFOUND') return `The host ${error.hostname || ''} was not found`;
  const parts = [error.message || String(error)];
  if (/remote connection with initial user/i.test(parts[0])) {
    parts.push('The initial user (omm) can only log in on the server itself. Use another user (the Docker image makes gaussdb).');
  }
  // openGauss fills DETAIL (and sometimes HINT) with "N/A" when it has none.
  if (error.detail && error.detail !== 'N/A') parts.push(`DETAIL: ${error.detail}`);
  if (error.hint && error.hint !== 'N/A') parts.push(`HINT: ${error.hint}`);
  return parts.join('\n');
};

// A value as the result grid can show it.
const toCell = (value) => {
  if (Buffer.isBuffer(value)) return `\\x${value.toString('hex')}`;
  if (value instanceof Date) return value.toISOString();
  if (value !== null && typeof value === 'object') return JSON.stringify(value);
  return value;
};

// Column names for a row object: SQL allows repeated ones (?column?).
const uniqueNames = (fields) => {
  const seen = new Map();
  return fields.map((field, index) => {
    const base = field && field.name ? field.name : `column${index + 1}`;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
};

// Dates, timestamps and big numbers come back as the text openGauss sent,
// so nothing is shifted into the computer's time zone or rounded.
const TEXT_TYPES = [1082, 1083, 1114, 1184, 1266, 20, 1700];
const typesFor = () => {
  const pg = loadDriver();
  return {
    getTypeParser: (oid, format) =>
      TEXT_TYPES.includes(oid) ? (value) => value : pg.types.getTypeParser(oid, format),
  };
};

// ----------------------------------------------------- what Studio calls

// Host, port and user: enough to reach the server (the schema picker).
const validate = async (conn) => {
  if (!hostOf(conn)) throw new Error('Host is required');
  if (conn.port !== undefined && conn.port !== '' && conn.port !== null) {
    const port = Number(conn.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Port must be a number between 1 and 65535');
    }
  }
  if (!conn.username || !String(conn.username).trim()) throw new Error('User is required');
  if (conn.sslmode && !SSL_MODES.includes(conn.sslmode)) {
    throw new Error(`Unknown SSL mode "${conn.sslmode}"`);
  }
  if (/[\s,"\\]/.test(schemaOf(conn))) throw new Error('The schema name cannot contain spaces, commas, quotes or backslashes');
};

// The test opens its own connection, so new settings are really tried.
const test = async (conn) => {
  await validate(conn);
  let client = null;
  try {
    client = await connectNew(toConfig(conn));
    const result = await client.query('SELECT 1 AS ok');
    return Boolean(result.rows && result.rows[0] && Number(result.rows[0].ok) === 1);
  } catch (error) {
    throw new Error(messageOf(error));
  } finally {
    if (client) {
      try {
        await client.end();
      } catch {
        // Already closed.
      }
    }
  }
};

const query = async (conn, studioSql, ctx) => {
  const sql = studioPaging(studioSql);
  let cancelled = false;
  let handle = null;
  try {
    handle = acquire(conn);
    const client = await handle.client;
    if (ctx && ctx.onCancelable) {
      // A running statement is stopped from a second connection, as psql
      // does on Ctrl+C (pg_cancel_backend on the statement's backend).
      ctx.onCancelable(async () => {
        cancelled = true;
        let other = null;
        try {
          other = await connectNew(handle.config);
          // The session's id from pg_backend_pid() (see connectNew).
          await other.query('SELECT pg_cancel_backend($1::bigint)', [
            String(client.openGaussBackendPid || client.processID),
          ]);
        } catch {
          // The statement may already have finished.
        } finally {
          if (other) other.end().catch(() => {});
        }
      });
    }
    const result = await client.query({ text: sql, rowMode: 'array', types: typesFor() });
    // Several statements in one run return several results; the grid shows
    // the last one.
    const last = Array.isArray(result) ? result[result.length - 1] : result;
    const fields = last.fields || [];
    if (!fields.length) {
      return { success: true, data: [], fields: [], rowCount: Number(last.rowCount) || 0 };
    }
    const names = uniqueNames(fields);
    const data = (last.rows || []).map((row) =>
      Object.fromEntries(names.map((name, index) => [name, toCell(row[index])])),
    );
    return {
      success: true,
      data,
      fields: names.map((name, index) => ({ name, type: fields[index].dataTypeID })),
      rowCount: data.length,
    };
  } catch (error) {
    const code = error && error.code;
    return {
      success: false,
      // 57014 is query_canceled.
      error: cancelled || code === '57014' ? 'Query cancelled' : messageOf(error),
    };
  } finally {
    if (handle) handle.release();
  }
};

// Readable type names from information_schema: varchar(20), numeric(10,2),
// int4[] for arrays, the type's own name for extension and enum types.
const typeLabel = (row) => {
  const type = String(row.data_type || '');
  if (type === 'ARRAY') return `${String(row.udt_name || '').replace(/^_/, '')}[]`;
  if (type === 'USER-DEFINED') return String(row.udt_name || type);
  if (row.character_maximum_length && /^(character|bit)/.test(type)) return `${type}(${row.character_maximum_length})`;
  if (type === 'numeric' && row.numeric_precision) return `numeric(${row.numeric_precision},${row.numeric_scale || 0})`;
  return type;
};

const schemaFilter = (col) =>
  `${col} NOT IN (${SYSTEM_SCHEMAS.map((name) => `'${name}'`).join(', ')})` +
  SYSTEM_SCHEMA_PATTERNS.map((pattern) => ` AND ${col} NOT LIKE '${pattern}'`).join('');

// Tables and views that belong to an extension (CREATE EXTENSION).
const notExtensionRelation = (schemaCol, tableCol) => `NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_depend AS d
      JOIN pg_catalog.pg_class AS k ON k.oid = d.objid
      JOIN pg_catalog.pg_namespace AS n ON n.oid = k.relnamespace
     WHERE d.classid = 'pg_catalog.pg_class'::regclass AND d.deptype = 'e'
       AND n.nspname = ${schemaCol} AND k.relname = ${tableCol})`;

// Schemas that belong to an extension.
const notExtensionSchema = (schemaCol) => `NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_depend AS d
      JOIN pg_catalog.pg_namespace AS n ON n.oid = d.objid
     WHERE d.classid = 'pg_catalog.pg_namespace'::regclass AND d.deptype = 'e'
       AND n.nspname = ${schemaCol})`;

// The tables and views of the connection's database (every user schema),
// with primary keys and foreign keys, from information_schema.
const columnsSql = () => `
SELECT c.table_schema, c.table_name, t.table_type, c.column_name, c.ordinal_position,
       c.data_type, c.udt_name, c.is_nullable, c.column_default, c.is_identity,
       c.character_maximum_length, c.numeric_precision, c.numeric_scale
  FROM information_schema.columns AS c
  JOIN information_schema.tables AS t
    ON t.table_catalog = c.table_catalog AND t.table_schema = c.table_schema AND t.table_name = c.table_name
 WHERE c.table_catalog = current_database()
   AND ${schemaFilter('c.table_schema')}
   AND ${notExtensionRelation('c.table_schema', 'c.table_name')}
 ORDER BY c.table_schema, c.table_name, c.ordinal_position`;

const keysSql = () => `
SELECT kcu.table_schema, kcu.table_name, kcu.column_name, kcu.ordinal_position,
       tc.constraint_type, tc.constraint_name,
       ref.table_schema AS ref_schema, ref.table_name AS ref_table, ref.column_name AS ref_column
  FROM information_schema.table_constraints AS tc
  JOIN information_schema.key_column_usage AS kcu
    ON kcu.constraint_schema = tc.constraint_schema AND kcu.constraint_name = tc.constraint_name
   AND kcu.table_schema = tc.table_schema AND kcu.table_name = tc.table_name
  LEFT JOIN information_schema.referential_constraints AS rc
    ON tc.constraint_type = 'FOREIGN KEY'
   AND rc.constraint_schema = tc.constraint_schema AND rc.constraint_name = tc.constraint_name
  LEFT JOIN information_schema.key_column_usage AS ref
    ON ref.constraint_schema = rc.unique_constraint_schema AND ref.constraint_name = rc.unique_constraint_name
   AND ref.ordinal_position = kcu.position_in_unique_constraint
 WHERE tc.constraint_type IN ('PRIMARY KEY', 'FOREIGN KEY')
   AND tc.table_catalog = current_database()
   AND ${schemaFilter('tc.table_schema')}
   AND ${notExtensionRelation('tc.table_schema', 'tc.table_name')}`;

// How openGauss stores each table: column store (orientation),
// Ustore or Astore (storage_type, when set), compression, and whether it is
// partitioned (parttype p) or subpartitioned (s). Read from pg_class, which
// in openGauss has the parttype column; empty when that cannot be read.
const storageSql = () => `
SELECT n.nspname AS table_schema, c.relname AS table_name, c.parttype, c.reloptions
  FROM pg_catalog.pg_class AS c
  JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
 WHERE c.relkind = 'r' AND ${schemaFilter('n.nspname')}`;

// reloptions come as an array of "key=value" texts.
const optionsOf = (reloptions) => {
  const list = Array.isArray(reloptions)
    ? reloptions
    : String(reloptions || '')
        .replace(/^\{|\}$/g, '')
        .split(',')
        .filter(Boolean);
  const options = {};
  list.forEach((item) => {
    const at = String(item).indexOf('=');
    if (at > 0) options[String(item).slice(0, at).trim().toLowerCase()] = String(item).slice(at + 1).trim().toLowerCase();
  });
  return options;
};

const readStorage = async (client) => {
  const storage = new Map();
  try {
    const rows = (await client.query(storageSql())).rows || [];
    rows.forEach((row) => storage.set(`${row.table_schema}.${row.table_name}`, row));
  } catch {
    // An older server or a stripped catalog: no storage details.
  }
  return storage;
};

// What the Data tree shows for each column of an openGauss table.
const storageProperties = (row) => {
  if (!row) return [];
  const options = optionsOf(row.reloptions);
  // Row store is the default and not shown.
  const properties = [];
  if (options.orientation && options.orientation !== 'row') properties.push({ key: 'orientation', value: options.orientation });
  if (options.storage_type) properties.push({ key: 'storage_type', value: options.storage_type });
  if (options.compression && options.compression !== 'no') properties.push({ key: 'compression', value: options.compression });
  if (row.parttype === 'p') properties.push({ key: 'partitioned', value: 'true' });
  if (row.parttype === 's') properties.push({ key: 'partitioned', value: 'subpartitioned' });
  return properties;
};

const isAutoIncrement = (row) =>
  row.is_identity === 'YES' || /^(nextval\(|unique_rowid\(\))/.test(String(row.column_default || ''));

const extractSchema = async (conn) => {
  const handle = acquire(conn);
  try {
    const client = await handle.client;
    const columns = (await client.query(columnsSql())).rows || [];
    const keys = (await client.query(keysSql())).rows || [];
    const storage = await readStorage(client);
    const columnKey = (row) => `${row.table_schema}.${row.table_name}.${row.column_name}`;
    const primary = new Map();
    const foreign = new Map();
    keys.forEach((row) => {
      if (row.constraint_type === 'PRIMARY KEY') {
        primary.set(columnKey(row), Number(row.ordinal_position));
      } else if (row.ref_table) {
        const list = foreign.get(columnKey(row)) || [];
        list.push({
          name: row.constraint_name,
          schema: row.ref_schema,
          tableName: row.ref_table,
          columnName: row.ref_column,
          keySeq: Number(row.ordinal_position),
        });
        foreign.set(columnKey(row), list);
      }
    });
    const tables = new Map();
    columns.forEach((row) => {
      const key = `${row.table_schema}.${row.table_name}`;
      if (!tables.has(key)) {
        tables.set(key, {
          name: row.table_name,
          // Views show as views.
          type: /VIEW/i.test(row.table_type || '') ? 'VIEW' : 'TABLE',
          schema: row.table_schema,
          columns: [],
        });
      }
      const sequence = primary.get(columnKey(row)) || 0;
      tables.get(key).columns.push({
        name: row.column_name,
        typeName: typeLabel(row),
        ordinalPosition: Number(row.ordinal_position),
        primaryKeySequenceId: sequence,
        columnDisplaySize: Number(row.character_maximum_length || row.numeric_precision) || 0,
        scale: Number(row.numeric_scale) || 0,
        precision: Number(row.numeric_precision) || 0,
        columnProperties: storageProperties(storage.get(key)),
        autoincrement: isAutoIncrement(row),
        primaryKey: sequence > 0,
        nullable: row.is_nullable === 'YES',
        foreignKeys: foreign.get(columnKey(row)) || [],
      });
    });
    return { tables: Array.from(tables.values()) };
  } catch (error) {
    throw new Error(messageOf(error));
  } finally {
    handle.release();
  }
};

// The schemas of the connection's database, for the form's schema picker.
const listSchemas = async (conn) => {
  await validate(conn);
  let client = null;
  try {
    client = await connectNew({ ...toConfig(conn), options: undefined });
    const result = await client.query(
      `SELECT schema_name FROM information_schema.schemata WHERE ${schemaFilter('schema_name')} AND ${notExtensionSchema('schema_name')} ORDER BY schema_name`,
    );
    return result.rows.map((row) => row.schema_name);
  } catch (error) {
    throw new Error(messageOf(error));
  } finally {
    if (client) client.end().catch(() => {});
  }
};

const sameTarget = (a, b) =>
  hostOf(a).toLowerCase() === hostOf(b).toLowerCase() && portOf(a) === portOf(b) && databaseOf(a) === databaseOf(b);

const nameHint = (conn) => (conn.database && conn.database !== DEFAULT_DATABASE ? conn.database : conn.host || conn.name);

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to openGauss, a relational database derived from PostgreSQL 9.2 with its own extensions. ' +
  'Write PostgreSQL-style SQL: double-quoted identifiers, lower-case folding, LIMIT n OFFSET m, CTEs, window functions, JSON/JSONB, sequences and serial work. ' +
  'Each database has a compatibility mode (SELECT datcompatibility FROM pg_database WHERE datname = current_database()): ' +
  "A (the default, Oracle-like: DATE holds a time too and is shown as timestamp, an empty string '' is NULL, NVARCHAR2 / VARCHAR2 / NUMBER types, sysdate and nvl work), " +
  'B (MySQL-like), C (Teradata-like) or PG (PostgreSQL). In mode A use IS NULL rather than = \'\' and compare dates as timestamps. ' +
  'Tables can be row store (default) or column store (CREATE TABLE ... WITH (orientation = column)) for analytics, and partitioned: ' +
  "PARTITION BY RANGE (d) (PARTITION p1 VALUES LESS THAN ('2026-01-01'), PARTITION p2 VALUES LESS THAN (MAXVALUE)), also LIST, HASH and INTERVAL partitions. " +
  'Each user has a schema named after it, and the default search_path is "$user", public. ' +
  'Different from PostgreSQL: an upsert is INSERT ... ON DUPLICATE KEY UPDATE col = value, or MERGE INTO ... USING ... WHEN MATCHED / WHEN NOT MATCHED (INSERT ... ON CONFLICT is a syntax error); ' +
  'there is no GENERATED ... AS IDENTITY (use serial or a sequence). ' +
  'System views: pg_stat_activity (sessions; pid is a thread id), dbe_perf.* (performance), pg_partition (partitions).';

exports.activate = (api) => {
  // From here on Studio can save, test and query openGauss connections,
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
      closeAllClients();
    },
    integrations: {
      'rosetta.dbt': dbtSupport,
      'rosetta.rosetta-cli': rosettaSupport,
    },
  });
  // The form's schema picker. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('opengauss:list-schemas', async (_event, conn) => {
    try {
      return { ok: true, items: await listSchemas(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('openGauss connections are available');
};

exports.deactivate = () => closeAllClients();

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a SELECT with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// A derived table does not keep the order of an ORDER BY inside it, so the
// cap is put on the query itself instead. A query that already limits its
// rows is left wrapped.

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
    } else if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === c) {
          if (sql[j + 1] === c) {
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
      while (j < sql.length && /[A-Za-z0-9_$]/.test(sql[j])) j += 1;
      if (depth === 0) words.push(sql.slice(i, j).toUpperCase());
      i = j;
    } else {
      i += 1;
    }
  }
  return words;
}

const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;

function studioPaging(sql) {
  if (typeof sql !== 'string') return sql;
  const cap = ROW_CAP_WRAPPER.exec(sql);
  if (!cap) return sql;
  const body = cap[1].replace(/[\s;]+$/, '');
  const n = cap[2];
  const words = topLevelWords(body);
  if (words.includes('LIMIT') || words.includes('FETCH') || words.includes('OFFSET')) return sql;
  // A trailing line comment would swallow the LIMIT, hence the new line.
  return `${body}\nLIMIT ${n}`;
}

// For the extension's own tests.
exports.internals = {
  descriptor,
  dbtSupport,
  rosettaSupport,
  toConfig,
  validate,
  test,
  query,
  extractSchema,
  listSchemas,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  typeLabel,
  uniqueNames,
  toCell,
  withEmptyDefault,
  studioPaging,
  closeAllClients,
  clients,
  storageProperties,
  optionsOf,
  SYSTEM_SCHEMA_PATTERNS,
  SYSTEM_SCHEMAS,
  DEFAULT_USER,
  setDriver: (fake) => {
    driver = fake;
  },
};
