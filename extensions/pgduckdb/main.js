// Main-process half of the pg_duckdb extension: how Studio reaches
// PostgreSQL with the pg_duckdb extension (the `pgduckdb/pgduckdb` Docker
// image, or a self-managed PostgreSQL that loads pg_duckdb).
//
// pg_duckdb embeds DuckDB's columnar engine in PostgreSQL. Queries that use
// DuckDB functions (read_parquet, read_csv, duckdb.query, ...) or DuckDB
// tables run in DuckDB; with duckdb.force_execution on, ordinary queries on
// Postgres tables do too. It speaks PostgreSQL's wire protocol, so queries
// go through node-postgres (`pg`), a pure-JavaScript driver. It is bundled
// into vendor/pg.js, so the extension has no native parts and installs as
// it is. `.build/` holds what rebuilds that file.
//
// A saved connection looks like:
//   { type: 'pgduckdb', name, host, port, database, schema, username,
//     password, sslmode, forceExecution }
//
// sslmode is one of disable, require, verify-ca, verify-full (as libpq).
// forceExecution (boolean) runs every query of the SQL Editor and Notebooks
// with DuckDB (duckdb.force_execution = true for the session).

const DEFAULT_PORT = 5432;
const DEFAULT_DATABASE = 'postgres';
const DEFAULT_SCHEMA = 'public';
const DEFAULT_USER = 'postgres';
const SSL_MODES = ['disable', 'require', 'verify-ca', 'verify-full'];
const CLIENT_IDLE_MS = 5 * 60 * 1000;
// Schemas PostgreSQL and pg_duckdb keep for themselves; not shown in the
// Data tree or the schema picker. pg_duckdb keeps its functions, types and
// bookkeeping tables in duckdb. Any other schema or view an extension owns
// is left out too.
const SYSTEM_SCHEMAS = ['pg_catalog', 'information_schema', 'pg_toast', 'duckdb'];
// MotherDuck schemas that pg_duckdb mirrors into Postgres are named
// ddb$<database>$<schema>.
const MOTHERDUCK_SCHEMA = /^ddb\$([^$]+)\$(.+)$/;
// The types pg_duckdb adds for DuckDB values that Postgres has no type for.
const DUCKDB_TYPES = {
  row: "a DuckDB row: its columns are known only when the query runs; select them as r['name'] (and cast them, r['name']::int)",
  unresolved_type: 'a DuckDB value whose type is known only when the query runs; cast it (::int, ::text) to give it a type',
  struct: 'a DuckDB STRUCT, shown as text',
  map: 'a DuckDB MAP, shown as text',
  union: 'a DuckDB UNION, shown as text',
  json: 'DuckDB JSON',
};

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'pgduckdb',
  displayName: 'pg_duckdb',
  aliases: ['pg-duckdb', 'pgduckdb'],
  capabilities: { dbt: true },
  sql: { rules: { quote: 'double', folding: 'lower', limit: 'limit' } },
  lineageDialect: 'postgres',
};

const hostOf = (conn) => String(conn.host || '').trim();
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const sslModeOf = (conn) => (SSL_MODES.includes(conn.sslmode) ? conn.sslmode : 'disable');
const databaseOf = (conn) => String(conn.database || '').trim() || DEFAULT_DATABASE;
const schemaOf = (conn) => String(conn.schema || '').trim() || DEFAULT_SCHEMA;
const forcedOf = (conn) => conn.forceExecution === true || conn.forceExecution === 'true';
const isTemplated = (value) => typeof value === 'string' && value.includes('{{');

// ------------------------------------------------------------------ dbt

// Studio sets db-password-<name> only when a password is stored, and dbt
// stops on an env_var that is not set, so the password reference gets an
// empty default: {{ env_var("db-password-x", "") }}. A local server set to
// trust connections needs no password.
const withEmptyDefault = (ref) =>
  typeof ref === 'string' ? ref.replace(/^\{\{\s*env_var\((["'])([^"']+)\1\)\s*\}\}$/, '{{ env_var("$2", "") }}') : ref;

// dbt runs through the PostgreSQL adapter `dbt-postgres` (type `postgres`):
// pg_duckdb is a PostgreSQL extension and has no adapter of its own. A
// model that reads files (read_parquet, read_csv) runs its SELECT in DuckDB
// by itself; a model that should run its SELECT on Postgres tables in
// DuckDB takes a pre-hook: SET duckdb.force_execution = true. The profile
// has no field for session settings, so the form's "Run queries with
// DuckDB" does not reach dbt. Because `postgres` is one of the Rust
// engine's built-in adapters, dbt also runs on the v2 engine.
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
      forceExecution: false,
    };
    if (user && !isTemplated(user)) result.username = user;
    return result;
  },
};

// ------------------------------------------------------------- Rosetta

// pg_duckdb takes the PostgreSQL JDBC driver (org.postgresql). The user
// name and password are not in the URL: Studio writes them to main.conf as
// `${db-user-<name>}` and `${db-password-<name>}`. Rosetta reads the
// catalog, which needs no DuckDB execution.
const rosettaSupport = {
  toJdbcUrl: (conn) => {
    const properties = [`sslmode=${sslModeOf(conn)}`];
    if (conn.schema) properties.push(`currentSchema=${encodeURIComponent(schemaOf(conn))}`);
    return `jdbc:postgresql://${hostOf(conn)}:${portOf(conn)}/${encodeURIComponent(databaseOf(conn))}?${properties.join('&')}`;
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

// The session settings given as startup options: the schema is the search
// path from the start, so unqualified names find the connection's schema
// first, then public; "Run queries with DuckDB" sets
// duckdb.force_execution for the whole session, without a SET.
const optionsOf = (conn) => {
  const schema = schemaOf(conn);
  const options = [`-c search_path=${schema === DEFAULT_SCHEMA ? DEFAULT_SCHEMA : `${schema},${DEFAULT_SCHEMA}`}`];
  if (forcedOf(conn)) options.push('-c duckdb.force_execution=true');
  return options.join(' ');
};

// The pg client settings of a saved connection.
const toConfig = (conn) => ({
  host: hostOf(conn),
  port: portOf(conn),
  user: String(conn.username || '').trim(),
  password: conn.password || '',
  database: databaseOf(conn),
  ssl: sslOf(conn),
  options: optionsOf(conn),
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

const connectNew = async (config) => {
  const pg = loadDriver();
  const client = new pg.Client(config);
  await client.connect();
  return client;
};

const acquire = (conn) => {
  const config = toConfig(conn);
  const key = JSON.stringify(config);
  let entry = clients.get(key);
  if (!entry) {
    entry = { client: connectNew(config), active: 0, lastUsed: Date.now(), config };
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

// What to do about pg_duckdb's common failures: a test on the server's
// message, and a line on what to do. The server's own HINT, when it sends
// one (r['colname'] for read_csv columns), is kept as well.
const DUCKDB_HINTS = [
  [
    /Only TEMP tables are supported in DuckDB if MotherDuck support is not enabled/,
    'Without MotherDuck a DuckDB table must be temporary: CREATE TEMP TABLE <name> USING duckdb AS SELECT ...; it lasts as long as this connection (the Data tree shows it under pg_temp). For a table that stays, leave out USING duckdb: DuckDB reads Postgres tables too.',
  ],
  [
    /Function '.*' only works with DuckDB execution/,
    'Turn on "Run queries with DuckDB" in the connection, or run SET duckdb.force_execution = true first.',
  ],
  [
    /not been granted the duckdb\.postgres_role/,
    'Only superusers may run DuckDB by default. A superuser sets duckdb.postgres_role = \'<role>\' (postgresql.conf, then a restart) and grants that role to this user.',
  ],
  [
    /Writing to DuckDB and Postgres tables in the same transaction block|Dropping both DuckDB and non-DuckDB/,
    'Run the DuckDB statement and the Postgres statement separately, each in its own transaction.',
  ],
  [
    /DuckDB does not support modif\w*ing Postgres tables/,
    'Write the DuckDB result into a new table instead (CREATE TABLE <name> AS SELECT ...), or read the file into a temporary table first.',
  ],
  [
    /DuckDB execution is not supported inside functions/,
    'A function body runs in Postgres: run the DuckDB query outside the function.',
  ],
  [
    /type duckdb\.unresolved_type/,
    "Cast the DuckDB column to a Postgres type: r['id']::int, r['name']::text.",
  ],
  [
    /could not identify an? (ordering|equality) operator for type duckdb\."?row"?/,
    "With SELECT * from a DuckDB function, give it an alias and sort or group by r['name'] (ORDER BY r['id']), not by a bare name or position.",
  ],
  [
    /Unsupported PostgreSQL type found in query/,
    'DuckDB cannot read a column of this type: select only the columns it can read, or cast this one to text (column::text).',
  ],
  [
    /No files found that match the pattern|Cannot open file|No such file or directory/,
    'Paths in read_parquet and read_csv are read by the database server, not by this computer: give a path on the server (or in its container), or an http(s) or s3 URL it can reach.',
  ],
  [
    /Expected \d+ values in list at dimension/,
    'Postgres arrays must be rectangular: return uneven nested lists as JSON (to_json(...)) or as text (...::varchar) inside DuckDB.',
  ],
  [
    /MotherDuck support is not enabled|MotherDuck tables cannot be accessed without MotherDuck credentials/,
    'MotherDuck is set up on the server: CALL duckdb.enable_motherduck(\'<token>\') by a superuser, or CREATE USER MAPPING FOR CURRENT_USER SERVER motherduck OPTIONS (token \'<token>\').',
  ],
];

// Errors in words a user can act on, with the server's DETAIL and HINT and
// a line on pg_duckdb's common failures.
const messageOf = (error) => {
  if (!error) return 'Unknown error';
  if (error.code === 'ECONNREFUSED') {
    return `Nothing answers at ${error.address || 'the host'}:${error.port || ''}. Is the pg_duckdb server running on this port?`;
  }
  if (error.code === 'ENOTFOUND') return `The host ${error.hostname || ''} was not found`;
  const parts = [error.message || String(error)];
  if (error.detail) parts.push(`DETAIL: ${error.detail}`);
  if (error.hint) parts.push(`HINT: ${error.hint}`);
  const found = DUCKDB_HINTS.find(([pattern]) => pattern.test(parts[0]));
  if (found) parts.push(found[1]);
  return parts.join('\n');
};

// A cancelled DuckDB query comes back as an internal error (XX000) with
// "Query cancelled" or "INTERRUPT Error" in its text; a cancelled Postgres
// query as 57014.
const isCancelled = (error) =>
  Boolean(error) && (error.code === '57014' || /Query cancelled|INTERRUPT Error/i.test(String(error.message || '')));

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

// Dates, times, timestamps, intervals and big numbers come back as the text
// the server sent, so nothing is shifted into the computer's time zone or
// rounded: DuckDB's HUGEINT and UBIGINT arrive as numeric. DuckDB STRUCT
// and MAP values have no parser and arrive as their text as well; lists
// arrive as Postgres arrays and are shown as JSON.
const TEXT_TYPES = [1082, 1083, 1114, 1184, 1266, 1186, 20, 1700];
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

// The test opens its own connection, so new settings are really tried. A
// server without pg_duckdb would accept the connection and then fail every
// DuckDB query, so the test also checks that pg_duckdb is installed in the
// database.
const test = async (conn) => {
  await validate(conn);
  let client = null;
  try {
    client = await connectNew(toConfig(conn));
    const result = await client.query(
      "SELECT 1 AS ok, EXISTS (SELECT 1 FROM pg_catalog.pg_extension WHERE extname = 'pg_duckdb') AS has_duckdb",
    );
    const row = result.rows && result.rows[0];
    if (!row || Number(row.ok) !== 1) return false;
    if (!row.has_duckdb) {
      throw Object.assign(
        new Error(
          `Connected, but the database ${databaseOf(conn)} has no pg_duckdb extension. Run CREATE EXTENSION pg_duckdb (the server must load it: shared_preload_libraries = 'pg_duckdb').`,
        ),
        { ownMessage: true },
      );
    }
    return true;
  } catch (error) {
    throw new Error(error && error.ownMessage ? error.message : messageOf(error));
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
      // pg_duckdb passes the cancel on to DuckDB, which stops its workers.
      ctx.onCancelable(async () => {
        cancelled = true;
        let other = null;
        try {
          other = await connectNew({ ...handle.config, options: undefined });
          await other.query('SELECT pg_cancel_backend($1::integer)', [client.processID]);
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
    return {
      success: false,
      error: cancelled || isCancelled(error) ? 'Query cancelled' : messageOf(error),
    };
  } finally {
    if (handle) handle.release();
  }
};

// Readable type names from information_schema: varchar(20), numeric(10,2),
// int4[] for arrays, the type's own name for extension types (duckdb.row,
// duckdb.struct), with its modifier when the catalog gives one.
const typeLabel = (row) => {
  const type = String(row.data_type || '');
  if (type === 'ARRAY') return `${String(row.udt_name || '').replace(/^_/, '')}[]`;
  if (type === 'USER-DEFINED') return String(row.full_type || row.udt_name || type).replace(/"/g, '');
  if (row.character_maximum_length && /^(character|bit)/.test(type)) return `${type}(${row.character_maximum_length})`;
  if (type === 'numeric' && row.numeric_precision) return `numeric(${row.numeric_precision},${row.numeric_scale || 0})`;
  return type;
};

// User schemas; with ownTemp, also this session's own temporary schema
// (where CREATE TEMP TABLE ... USING duckdb puts its tables).
const schemaFilter = (col, { ownTemp = false } = {}) =>
  `${col} NOT IN (${SYSTEM_SCHEMAS.map((name) => `'${name}'`).join(', ')})` +
  (ownTemp
    ? ` AND (${col} NOT LIKE 'pg\\_temp\\_%' OR ${col} = pg_catalog.pg_my_temp_schema()::regnamespace::text)`
    : ` AND ${col} NOT LIKE 'pg\\_temp\\_%'`) +
  ` AND ${col} NOT LIKE 'pg\\_toast\\_temp\\_%'`;

// Tables and views that belong to an extension, such as pg_duckdb's own
// bookkeeping tables.
const notExtensionRelation = (schemaCol, tableCol) => `NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_depend AS d
      JOIN pg_catalog.pg_class AS k ON k.oid = d.objid
      JOIN pg_catalog.pg_namespace AS n ON n.oid = k.relnamespace
     WHERE d.classid = 'pg_catalog.pg_class'::regclass AND d.deptype = 'e'
       AND n.nspname = ${schemaCol} AND k.relname = ${tableCol})`;

// Schemas that belong to an extension (pg_duckdb's duckdb).
const notExtensionSchema = (schemaCol) => `NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_depend AS d
      JOIN pg_catalog.pg_namespace AS n ON n.oid = d.objid
     WHERE d.classid = 'pg_catalog.pg_namespace'::regclass AND d.deptype = 'e'
       AND n.nspname = ${schemaCol})`;

// The tables and views of the connection's database (every user schema and
// this session's temporary tables), with primary keys and foreign keys,
// from information_schema.
const columnsSql = () => `
SELECT c.table_schema, c.table_name, t.table_type, c.column_name, c.ordinal_position,
       c.data_type, c.udt_name, c.is_nullable, c.column_default, c.is_identity,
       c.character_maximum_length, c.numeric_precision, c.numeric_scale,
       pg_catalog.format_type(a.atttypid, a.atttypmod) AS full_type
  FROM information_schema.columns AS c
  JOIN information_schema.tables AS t
    ON t.table_catalog = c.table_catalog AND t.table_schema = c.table_schema AND t.table_name = c.table_name
  LEFT JOIN pg_catalog.pg_namespace AS ns ON ns.nspname = c.table_schema
  LEFT JOIN pg_catalog.pg_class AS cl ON cl.relnamespace = ns.oid AND cl.relname = c.table_name
  LEFT JOIN pg_catalog.pg_attribute AS a ON a.attrelid = cl.oid AND a.attname = c.column_name AND NOT a.attisdropped
 WHERE c.table_catalog = current_database()
   AND ${schemaFilter('c.table_schema', { ownTemp: true })}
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
   AND ${schemaFilter('tc.table_schema', { ownTemp: true })}
   AND ${notExtensionRelation('tc.table_schema', 'tc.table_name')}`;

// The tables stored by DuckDB (table access method duckdb): temporary ones
// of this session, and MotherDuck tables that pg_duckdb mirrors. The name of
// this session's temporary schema (pg_temp_<n>) comes with it.
const duckdbTablesSql = () => `
SELECT n.nspname AS table_schema, c.relname AS table_name, c.relpersistence = 't' AS temporary
  FROM pg_catalog.pg_class AS c
  JOIN pg_catalog.pg_am AS am ON am.oid = c.relam
  JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
 WHERE am.amname = 'duckdb'
   AND (c.relpersistence <> 't' OR n.oid = pg_catalog.pg_my_temp_schema())`;

const tempSchemaSql = () =>
  "SELECT CASE WHEN pg_catalog.pg_my_temp_schema() = 0 THEN NULL ELSE pg_catalog.pg_my_temp_schema()::regnamespace::text END AS temp_schema";

// DuckDB tables by schema.table; empty when pg_duckdb is not installed (no
// duckdb access method) or the catalog cannot be read.
const readDuckdbTables = async (client) => {
  const tables = new Map();
  try {
    const rows = (await client.query(duckdbTablesSql())).rows || [];
    rows.forEach((row) => tables.set(`${row.table_schema}.${row.table_name}`, { temporary: row.temporary === true }));
  } catch {
    // No pg_duckdb: no DuckDB tables.
  }
  return tables;
};

// The MotherDuck database and schema of a ddb$<database>$<schema> schema.
const motherDuckSchemaOf = (schema) => {
  const match = MOTHERDUCK_SCHEMA.exec(String(schema || ''));
  return match ? `${match[1]}.${match[2]}` : null;
};

// What the Data tree shows for a column: where its table is stored (DuckDB,
// temporary or MotherDuck), the MotherDuck schema it mirrors, and what a
// DuckDB type means.
const duckdbProperties = ({ table, schema, typeName }) => {
  const properties = [];
  if (table) properties.push({ key: 'storage', value: table.temporary ? 'duckdb (temporary, this session)' : 'duckdb (MotherDuck)' });
  const motherDuck = motherDuckSchemaOf(schema);
  if (motherDuck) properties.push({ key: 'motherduck_schema', value: motherDuck });
  const duckType = /^duckdb\.(\w+)$/.exec(String(typeName || ''));
  if (duckType && DUCKDB_TYPES[duckType[1]]) properties.push({ key: 'duckdb_type', value: DUCKDB_TYPES[duckType[1]] });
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
    const duckTables = await readDuckdbTables(client);
    let tempSchema = null;
    try {
      const rows = (await client.query(tempSchemaSql())).rows || [];
      tempSchema = rows[0] ? rows[0].temp_schema : null;
    } catch {
      // No temporary schema.
    }
    // This session's temporary schema shows as pg_temp, the name that
    // reaches it in SQL (SELECT * FROM pg_temp.my_table).
    const shownSchema = (schema) => (tempSchema && schema === tempSchema ? 'pg_temp' : schema);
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
          schema: shownSchema(row.ref_schema),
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
          schema: shownSchema(row.table_schema),
          columns: [],
        });
      }
      const sequence = primary.get(columnKey(row)) || 0;
      const typeName = typeLabel(row);
      tables.get(key).columns.push({
        name: row.column_name,
        typeName,
        ordinalPosition: Number(row.ordinal_position),
        primaryKeySequenceId: sequence,
        columnDisplaySize: Number(row.character_maximum_length || row.numeric_precision) || 0,
        scale: Number(row.numeric_scale) || 0,
        precision: Number(row.numeric_precision) || 0,
        columnProperties: duckdbProperties({ table: duckTables.get(key), schema: row.table_schema, typeName }),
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

// What the form's "Check pg_duckdb" button shows: whether pg_duckdb is
// installed and loaded, its version, the DuckDB version, whether this user
// may run DuckDB, and whether MotherDuck is set up.
const serverInfoSql = () => `
SELECT (SELECT extversion FROM pg_catalog.pg_extension WHERE extname = 'pg_duckdb') AS pg_duckdb,
       pg_catalog.current_setting('shared_preload_libraries', true) AS preload,
       pg_catalog.current_setting('duckdb.postgres_role', true) AS postgres_role,
       pg_catalog.current_setting('duckdb.force_execution', true) AS force_execution,
       (SELECT rolsuper FROM pg_catalog.pg_roles WHERE rolname = current_user) AS superuser,
       pg_catalog.current_setting('server_version') AS server_version`;

const checkServer = async (conn) => {
  await validate(conn);
  let client = null;
  try {
    client = await connectNew(toConfig(conn));
    const row = (await client.query(serverInfoSql())).rows[0] || {};
    const info = {
      serverVersion: row.server_version || null,
      pgDuckdb: row.pg_duckdb || null,
      loaded: /(^|[\s,])pg_duckdb($|[\s,])/.test(String(row.preload || '')),
      postgresRole: row.postgres_role || '',
      superuser: row.superuser === true,
      forceExecution: row.force_execution === 'on',
      duckdbVersion: null,
      motherDuck: null,
      canRunDuckdb: false,
    };
    if (info.pgDuckdb) {
      if (!info.superuser && info.postgresRole) {
        const member = await client.query('SELECT pg_catalog.pg_has_role(current_user, $1, \'MEMBER\') AS member', [info.postgresRole]);
        info.canRunDuckdb = Boolean(member.rows[0] && member.rows[0].member);
      } else {
        info.canRunDuckdb = info.superuser;
      }
      try {
        const md = await client.query('SELECT duckdb.is_motherduck_enabled() AS enabled');
        info.motherDuck = Boolean(md.rows[0] && md.rows[0].enabled);
      } catch {
        // An older pg_duckdb without the function.
      }
      if (info.canRunDuckdb) {
        try {
          const version = await client.query("SELECT * FROM duckdb.query('SELECT version() AS v')");
          info.duckdbVersion = version.rows[0] ? String(Object.values(version.rows[0])[0]) : null;
        } catch {
          // DuckDB could not start; the summary says pg_duckdb's version.
        }
      }
    }
    return info;
  } catch (error) {
    throw new Error(messageOf(error));
  } finally {
    if (client) client.end().catch(() => {});
  }
};

// The check in one line for the form.
const describeServer = (info) => {
  if (!info.pgDuckdb) {
    return `PostgreSQL ${info.serverVersion || ''} without pg_duckdb in this database: run CREATE EXTENSION pg_duckdb${info.loaded ? '' : " (and load it with shared_preload_libraries = 'pg_duckdb')"}.`.replace('  ', ' ');
  }
  const parts = [`pg_duckdb ${info.pgDuckdb}${info.duckdbVersion ? ` (DuckDB ${info.duckdbVersion})` : ''} on PostgreSQL ${info.serverVersion}`];
  if (!info.loaded) parts.push("pg_duckdb is not in shared_preload_libraries, so DuckDB cannot run");
  parts.push(
    info.canRunDuckdb
      ? 'this user may run DuckDB'
      : `this user may not run DuckDB (${info.postgresRole ? `needs the role ${info.postgresRole}` : 'only superusers may, as duckdb.postgres_role is not set'})`,
  );
  parts.push(info.forceExecution ? 'queries run with DuckDB' : 'DuckDB runs when a query needs it');
  if (info.motherDuck !== null) parts.push(info.motherDuck ? 'MotherDuck is enabled' : 'MotherDuck is not enabled');
  return `${parts.join('; ')}.`;
};

const sameTarget = (a, b) =>
  hostOf(a).toLowerCase() === hostOf(b).toLowerCase() && portOf(a) === portOf(b) && databaseOf(a) === databaseOf(b);

const nameHint = (conn) => (conn.database && conn.database !== DEFAULT_DATABASE ? conn.database : conn.host || conn.name);

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to PostgreSQL with the pg_duckdb extension (check SELECT version() and SELECT extversion FROM pg_extension WHERE extname = \'pg_duckdb\'), which embeds DuckDB\'s columnar engine. ' +
  'Write PostgreSQL SQL: double-quoted identifiers, lower-case folding, LIMIT n OFFSET m, CTEs and window functions work. ' +
  'Queries that use DuckDB functions run in DuckDB: read_parquet(\'path\'), read_csv(\'path\'), read_json(\'path\'), iceberg_scan and delta_scan; their columns are read as r[\'name\'] with an alias (SELECT r[\'id\']::int AS id FROM read_parquet(\'/data/x.parquet\') r), and SELECT * also works. Paths are on the database server (or an http(s)/s3 URL it can reach), not on this computer. ' +
  'Any DuckDB SQL runs through SELECT * FROM duckdb.query($$ ... $$). SET duckdb.force_execution = true makes ordinary queries on Postgres tables run in DuckDB too (fast aggregates over large tables); some Postgres types (point, tsvector, numeric without precision) make the query fall back to Postgres. ' +
  'DuckDB tables (CREATE TEMP TABLE t USING duckdb AS SELECT ...) must be temporary unless MotherDuck is enabled; schemas named ddb$<database>$<schema> are MotherDuck schemas. ' +
  'Do not write to a DuckDB table and a Postgres table in the same transaction. The duckdb schema holds pg_duckdb\'s functions and settings; do not create tables there.';

exports.activate = (api) => {
  // From here on Studio can save, test and query pg_duckdb connections,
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
  // The form's schema picker and its "Check pg_duckdb" button. They answer
  // { ok: true, ... } or { ok: false, error }.
  api.ipc.handle('pgduckdb:list-schemas', async (_event, conn) => {
    try {
      return { ok: true, items: await listSchemas(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.ipc.handle('pgduckdb:check', async (_event, conn) => {
    try {
      const info = await checkServer(conn || {});
      return { ok: true, info, text: describeServer(info) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('pg_duckdb connections are available');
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
  optionsOf,
  validate,
  test,
  query,
  extractSchema,
  listSchemas,
  checkServer,
  describeServer,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  isCancelled,
  typeLabel,
  uniqueNames,
  toCell,
  withEmptyDefault,
  studioPaging,
  closeAllClients,
  clients,
  SYSTEM_SCHEMAS,
  DUCKDB_TYPES,
  DUCKDB_HINTS,
  TEXT_TYPES,
  duckdbTablesSql,
  motherDuckSchemaOf,
  duckdbProperties,
  DEFAULT_USER,
  setDriver: (fake) => {
    driver = fake;
  },
};
