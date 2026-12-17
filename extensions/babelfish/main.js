// Main-process half of the Babelfish extension: how Studio reaches Babelfish
// for PostgreSQL (self-built, Docker images, or Babelfish on Amazon Aurora
// PostgreSQL).
//
// Babelfish is PostgreSQL with extensions that make it also speak SQL
// Server's wire protocol (TDS) and T-SQL. One server has two ports:
//
//   TDS port (1433)         T-SQL. SQL Server databases and schemas, sys.*
//                           catalog views. Reached with `mssql` (tedious).
//   PostgreSQL port (5432)  PostgreSQL SQL on the same tables. Reached with
//                           node-postgres (`pg`). dbt runs here, through
//                           dbt-postgres.
//
// Both drivers are pure JavaScript and bundled in vendor/, so the extension
// has no native parts and installs as it is.
//
// A T-SQL database and schema live in one PostgreSQL database (the one
// Babelfish was set up in, `babelfish_db` by default) as a PostgreSQL
// schema. The name depends on the migration mode chosen when Babelfish was
// set up:
//   multi-db   every schema is <database>_<schema>: demo.dbo -> demo_dbo
//   single-db  one user database; its schemas keep their names: demo.dbo ->
//              dbo. master, tempdb and msdb are always <database>_<schema>.
// The server's own map is sys.babelfish_namespace_ext.
//
// A saved connection looks like:
//   { type: 'babelfish', name, host, port, pgPort, database, schema,
//     username, password, pgDatabase, language, encrypt,
//     trustServerCertificate, sslmode, migrationMode, pgSchema }
//
// port is the TDS port; database and schema are T-SQL names. language is
// the default query language of the SQL Editor and Notebooks: 'tsql' (TDS
// port) or 'postgres' (PostgreSQL port). A statement can pick the other one
// with a first line `-- babelfish: postgres` or `-- babelfish: tsql`.
// migrationMode and pgSchema are filled in by the form from the server.

const DEFAULT_TDS_PORT = 1433;
const DEFAULT_PG_PORT = 5432;
const DEFAULT_DATABASE = 'master';
const DEFAULT_SCHEMA = 'dbo';
const DEFAULT_PG_DATABASE = 'babelfish_db';
const LANGUAGES = ['tsql', 'postgres'];
const MIGRATION_MODES = ['single-db', 'multi-db'];
const SSL_MODES = ['disable', 'require', 'verify-ca', 'verify-full'];
const SYSTEM_DATABASES = ['master', 'tempdb', 'msdb'];
const IDLE_MS = 5 * 60 * 1000;
// A short wait for the PostgreSQL port when it is only a helper (the Data
// tree's second look, Stop), so a closed port does not hold anything up.
const HELPER_TIMEOUT_MS = 4000;

// The same facts are given to `api.connections.register` in renderer.js.
// The SQL Studio writes for the Data tree menu is T-SQL (the default
// language). dbt models are PostgreSQL SQL, hence the lineage dialect.
const descriptor = {
  type: 'babelfish',
  displayName: 'Babelfish for PostgreSQL',
  aliases: ['babelfishpg', 'aurora-babelfish'],
  capabilities: { dbt: true },
  sql: { rules: { quote: 'bracket', folding: 'none', limit: 'top' } },
  lineageDialect: 'postgres',
};

const hostOf = (conn) => String(conn.host || '').trim();
const tdsPortOf = (conn) => Number(conn.port) || DEFAULT_TDS_PORT;
const pgPortOf = (conn) => Number(conn.pgPort) || DEFAULT_PG_PORT;
const databaseOf = (conn) => String(conn.database || '').trim() || DEFAULT_DATABASE;
const schemaOf = (conn) => String(conn.schema || '').trim() || DEFAULT_SCHEMA;
const pgDatabaseOf = (conn) => String(conn.pgDatabase || '').trim() || DEFAULT_PG_DATABASE;
const languageOf = (conn) => (LANGUAGES.includes(conn.language) ? conn.language : 'tsql');
// Babelfish's own default (and Aurora's) is single-db.
const modeOf = (conn) => (MIGRATION_MODES.includes(conn.migrationMode) ? conn.migrationMode : 'single-db');
const sslModeOf = (conn) => (SSL_MODES.includes(conn.sslmode) ? conn.sslmode : 'disable');
const isTemplated = (value) => typeof value === 'string' && value.includes('{{');

// The PostgreSQL schema of a T-SQL database and schema, by Babelfish's
// naming rule. The server's map (sys.babelfish_namespace_ext) is what the
// form saves as pgSchema; this is the fallback.
const mappedSchema = (database, schema, mode) => {
  const db = String(database || DEFAULT_DATABASE).toLowerCase();
  const sch = String(schema || DEFAULT_SCHEMA).toLowerCase();
  if (mode === 'single-db' && !SYSTEM_DATABASES.includes(db)) return sch;
  return `${db}_${sch}`;
};

const pgSchemaOf = (conn) =>
  String(conn.pgSchema || '').trim() || mappedSchema(databaseOf(conn), schemaOf(conn), modeOf(conn));

// ------------------------------------------------------------------ dbt

const withEmptyDefault = (ref) =>
  typeof ref === 'string' ? ref.replace(/^\{\{\s*env_var\((["'])([^"']+)\1\)\s*\}\}$/, '{{ env_var("$2", "") }}') : ref;

// dbt runs through dbt-postgres (type `postgres`) on the PostgreSQL port,
// in the PostgreSQL database Babelfish lives in, with the PostgreSQL schema
// of the connection's T-SQL database and schema (demo.dbo -> demo_dbo).
// dbt-sqlserver over TDS needs Microsoft's ODBC driver on the computer and
// is not what this extension writes. Because `postgres` is one of the Rust
// engine's built-in adapters, dbt also runs on the v2 engine.
const dbtSupport = {
  adapterType: 'postgres',
  adapterPackage: 'dbt-postgres',
  toProfileOutput: (conn, refs) => ({
    type: 'postgres',
    host: hostOf(conn),
    port: pgPortOf(conn),
    user: refs.env('user'),
    pass: withEmptyDefault(refs.env('password')),
    dbname: pgDatabaseOf(conn),
    schema: pgSchemaOf(conn),
    sslmode: sslModeOf(conn),
    threads: 4,
  }),
  // A profiles.yml of a cloned or imported project: the PostgreSQL side.
  // master_dbo, tempdb_dbo and msdb_dbo name their T-SQL database; any other
  // schema is kept as pgSchema and the T-SQL names are left to the form.
  fromProfileOutput: (output) => {
    const user = output.user || output.username;
    const pgSchema = String(output.schema || '').trim();
    const result = {
      host: output.host,
      pgPort: Number(output.port) || DEFAULT_PG_PORT,
      pgDatabase: output.dbname || output.database || DEFAULT_PG_DATABASE,
      sslmode: SSL_MODES.includes(output.sslmode) ? output.sslmode : 'disable',
    };
    if (pgSchema) result.pgSchema = pgSchema;
    const system = /^(master|tempdb|msdb)_(.+)$/i.exec(pgSchema);
    if (system) {
      result.database = system[1].toLowerCase();
      result.schema = system[2];
    }
    if (user && !isTemplated(user)) result.username = user;
    return result;
  },
};

// ------------------------------------------------------------- Rosetta

// The Rosetta CLI reads the same side dbt builds on: the PostgreSQL JDBC
// driver, the Babelfish database and the mapped schema. The user name and
// password are not in the URL: Studio writes them to main.conf as
// `${db-user-<name>}` and `${db-password-<name>}`.
const rosettaSupport = {
  toJdbcUrl: (conn) =>
    `jdbc:postgresql://${hostOf(conn)}:${pgPortOf(conn)}/${encodeURIComponent(pgDatabaseOf(conn))}` +
    `?sslmode=${sslModeOf(conn)}&currentSchema=${encodeURIComponent(pgSchemaOf(conn))}`,
};

// ------------------------------------------------------------ the drivers

let tdsDriver = null;
let pgDriver = null;
const loadTds = () => {
  if (!tdsDriver) tdsDriver = require('./vendor/mssql.js');
  return tdsDriver;
};
const loadPg = () => {
  if (!pgDriver) pgDriver = require('./vendor/pg.js');
  return pgDriver;
};

// mssql settings of the TDS port. Babelfish needs encrypt off unless TLS
// was set up on the server (Aurora has it).
const toTdsConfig = (conn, database) => ({
  server: hostOf(conn),
  port: tdsPortOf(conn),
  user: String(conn.username || '').trim(),
  password: conn.password || '',
  database: database || databaseOf(conn),
  connectionTimeout: 30000,
  // No time limit on a statement; the Stop button cancels it.
  requestTimeout: 0,
  options: {
    encrypt: conn.encrypt === true,
    trustServerCertificate: conn.trustServerCertificate !== false,
    appName: 'Rosetta DBT Studio',
    enableArithAbort: true,
  },
  // One session per connection settings: Stop needs to know which server
  // process runs the statement (@@SPID), and statements run one after the
  // other, as in a query window.
  pool: { max: 1, min: 0, idleTimeoutMillis: 60000 },
});

const pgSslOf = (conn) => {
  const mode = sslModeOf(conn);
  if (mode === 'disable') return false;
  if (mode === 'require') return { rejectUnauthorized: false };
  if (mode === 'verify-ca') return { rejectUnauthorized: true, checkServerIdentity: () => undefined };
  return { rejectUnauthorized: true };
};

// pg settings of the PostgreSQL port. The search path is the mapped schema,
// so unqualified names find the connection's T-SQL schema first.
const toPgConfig = (conn, timeoutMs = 30000) => ({
  host: hostOf(conn),
  port: pgPortOf(conn),
  user: String(conn.username || '').trim(),
  password: conn.password || '',
  database: pgDatabaseOf(conn),
  ssl: pgSslOf(conn),
  options: `-c search_path=${pgSchemaOf(conn)},public`,
  application_name: 'Rosetta DBT Studio',
  connectionTimeoutMillis: timeoutMs,
});

// Kept sessions, one per settings and side; closed after five idle minutes.
const sessions = new Map();
let sweeper = null;

const closeSession = async (key) => {
  const entry = sessions.get(key);
  if (!entry) return;
  sessions.delete(key);
  try {
    const handle = await entry.handle;
    if (entry.side === 'tds') await handle.close();
    else await handle.end();
  } catch {
    // It never connected, or is already closed.
  }
};

const sweep = () => {
  const now = Date.now();
  for (const [key, entry] of sessions) {
    if (entry.active === 0 && now - entry.lastUsed > IDLE_MS) closeSession(key);
  }
  if (sessions.size === 0 && sweeper) {
    clearInterval(sweeper);
    sweeper = null;
  }
};

const connectPg = async (config) => {
  const pg = loadPg();
  const client = new pg.Client(config);
  await client.connect();
  return client;
};

const connectTds = async (config) => {
  const mssql = loadTds();
  const pool = new mssql.ConnectionPool(config);
  await pool.connect();
  return pool;
};

const acquire = (side, config) => {
  const key = `${side}:${JSON.stringify(config)}`;
  let entry = sessions.get(key);
  if (!entry) {
    entry = {
      side,
      handle: side === 'tds' ? connectTds(config) : connectPg(config),
      active: 0,
      lastUsed: Date.now(),
      config,
    };
    sessions.set(key, entry);
    const forget = () => {
      if (sessions.get(key) === entry) sessions.delete(key);
    };
    entry.handle
      .then((handle) => {
        // A pg client the server dropped is not reused; an mssql pool makes
        // a new session by itself.
        if (side === 'pg') {
          handle.on('error', forget);
          handle.on('end', forget);
        }
      })
      .catch(forget);
    if (!sweeper) {
      sweeper = setInterval(sweep, 60000);
      if (sweeper.unref) sweeper.unref();
    }
  }
  entry.active += 1;
  return {
    handle: entry.handle,
    config: entry.config,
    release: () => {
      entry.active -= 1;
      entry.lastUsed = Date.now();
    },
  };
};

const closeAll = async () => {
  if (sweeper) {
    clearInterval(sweeper);
    sweeper = null;
  }
  await Promise.all(Array.from(sessions.keys()).map(closeSession));
};

// ------------------------------------------------------------- errors

// What to do instead, for T-SQL that Babelfish refuses with
// "'<feature>' is not currently supported in Babelfish". Checked live
// against Babelfish 6.1.
const UNSUPPORTED_HINTS = [
  [/^MERGE$/i, 'Write it as UPDATE ... FROM plus INSERT ... WHERE NOT EXISTS, or run MERGE as PostgreSQL (first line: -- babelfish: postgres).'],
  [/^WAITFOR/i, 'To pause, run SELECT pg_sleep(<seconds>) as PostgreSQL (first line: -- babelfish: postgres).'],
  [/FOR XML EXPLICIT/i, 'FOR XML PATH and FOR XML RAW work in Babelfish.'],
  [/^PARSE$/i, 'Use CAST, CONVERT or TRY_CONVERT.'],
  [/HIERARCHYID/i, 'Keep the path as text (for example /1/3/) in a varchar column.'],
  [/GEOGRAPHY|GEOMETRY/i, 'Keep the shape as well-known text (varchar) or binary (varbinary).'],
  [/FULLTEXT/i, 'Use PostgreSQL full-text search (to_tsvector, to_tsquery) on the PostgreSQL port (first line: -- babelfish: postgres).'],
  [/COLUMNSTORE/i, 'Babelfish keeps ordinary row tables; leave the index out or let Babelfish skip it (escape hatch below).'],
  [/^(ALTER DATABASE|BACKUP|RESTORE)/i, 'Database settings, backups and restores are done on the PostgreSQL server that runs Babelfish.'],
  [/XML SCHEMA COLLECTION/i, 'Use a plain xml column.'],
  [/FOR BROWSE/i, 'Leave FOR BROWSE out.'],
];

const babelfishHint = (message) => {
  const text = String(message || '');
  const hints = [];
  const unsupported = /'([^']+)' is not currently supported in Babelfish/i.exec(text);
  if (unsupported) {
    const feature = unsupported[1].replace(/\s+(datatype|mode|option)$/i, '').trim();
    const match = UNSUPPORTED_HINTS.find(([pattern]) => pattern.test(feature) || pattern.test(unsupported[1]));
    hints.push(`Babelfish does not support ${unsupported[1]}.${match ? ` ${match[1]}` : ''}`);
  }
  const hatch = /use (babelfishpg_tsql\.)?(escape_hatch_\w+) to ignore/i.exec(text);
  if (hatch) {
    hints.push(
      `To let Babelfish skip it instead of failing: EXEC sp_babelfish_configure '${hatch[2]}', 'ignore' (this session; add 'server' to keep it).`,
    );
  }
  if (/TDS client library has been disabled/i.test(text)) {
    hints.push('Linked servers (OPENQUERY, four-part names) need a Babelfish build with its TDS client library.');
  }
  return hints.length ? `HINT: ${hints.join(' ')}` : '';
};

const tdsMessageOf = (error) => {
  if (!error) return 'Unknown error';
  const own = error.message || String(error);
  const preceding = (error.precedingErrors || []).map((item) => item && item.message).filter(Boolean);
  const original = error.originalError && error.originalError.message;
  const parts = [...preceding, own];
  if (original && !parts.includes(original)) parts.push(original);
  const code = error.code || (error.originalError && error.originalError.code);
  if (code === 'ESOCKET' && /ECONNREFUSED/.test(parts.join(' '))) {
    parts.push('Nothing answers on the TDS port. Is Babelfish running, and is babelfishpg_tds listening on this port?');
  }
  if (/did not negotiate encryption/i.test(parts.join(' '))) {
    parts.push('This Babelfish server has no TLS on its TDS port: switch "Encrypt" off.');
  }
  const hint = babelfishHint(parts.join('\n'));
  if (hint) parts.push(hint);
  return parts.join('\n');
};

const pgMessageOf = (error) => {
  if (!error) return 'Unknown error';
  if (error.code === 'ECONNREFUSED') {
    return `Nothing answers at ${error.address || 'the host'}:${error.port || ''}. Is the PostgreSQL port of Babelfish open?`;
  }
  if (error.code === 'ENOTFOUND') return `The host ${error.hostname || ''} was not found`;
  const parts = [error.message || String(error)];
  if (error.detail) parts.push(`DETAIL: ${error.detail}`);
  if (error.hint) parts.push(`HINT: ${error.hint}`);
  return parts.join('\n');
};

// ---------------------------------------------------------- results

const toTdsCell = (value) => {
  if (Buffer.isBuffer(value)) return `0x${value.toString('hex').toUpperCase()}`;
  return value;
};

const toPgCell = (value) => {
  if (Buffer.isBuffer(value)) return `\\x${value.toString('hex')}`;
  if (value instanceof Date) return value.toISOString();
  if (value !== null && typeof value === 'object') return JSON.stringify(value);
  return value;
};

const uniqueNames = (columns) => {
  const seen = new Map();
  return columns.map((column, index) => {
    const base = column && column.name ? column.name : `column${index + 1}`;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
};

// Dates, timestamps and big numbers from the PostgreSQL port come back as
// the text the server sent.
const PG_TEXT_TYPES = [1082, 1083, 1114, 1184, 1266, 20, 1700];
const pgTypes = () => {
  const pg = loadPg();
  return {
    getTypeParser: (oid, format) =>
      PG_TEXT_TYPES.includes(oid) ? (value) => value : pg.types.getTypeParser(oid, format),
  };
};

// ----------------------------------------------------- which language

// `-- babelfish: postgres` (or pg, postgresql) or `-- babelfish: tsql` on the
// first line of a statement sends it to that port, whatever the default.
const LANGUAGE_MARK = /^\s*--\s*babelfish\s*:\s*(postgres|postgresql|pg|tsql|t-sql)\b/i;
const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;
const PAGED_WRAPPER = /^SELECT \* FROM \(([\s\S]*)\) AS subquery( ORDER BY [\s\S]+)? LIMIT (\d+) OFFSET (\d+)$/;

const languageFor = (conn, sql) => {
  const text = typeof sql === 'string' ? sql : '';
  const cap = ROW_CAP_WRAPPER.exec(text);
  const paged = cap ? null : PAGED_WRAPPER.exec(text);
  const body = cap ? cap[1] : paged ? paged[1] : text;
  const mark = LANGUAGE_MARK.exec(body);
  if (!mark) return languageOf(conn);
  return /^(postgres|postgresql|pg)$/i.test(mark[1]) ? 'postgres' : 'tsql';
};

// ----------------------------------------------------- what Studio calls

const validate = async (conn) => {
  if (!hostOf(conn)) throw new Error('Host is required');
  const checkPort = (value, label) => {
    if (value === undefined || value === '' || value === null) return;
    const port = Number(value);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error(`${label} must be a number between 1 and 65535`);
    }
  };
  checkPort(conn.port, 'TDS port');
  checkPort(conn.pgPort, 'PostgreSQL port');
  if (!conn.username || !String(conn.username).trim()) throw new Error('User is required');
  if (conn.language && !LANGUAGES.includes(conn.language)) throw new Error(`Unknown query language "${conn.language}"`);
  if (conn.sslmode && !SSL_MODES.includes(conn.sslmode)) throw new Error(`Unknown SSL mode "${conn.sslmode}"`);
  if (conn.migrationMode && !MIGRATION_MODES.includes(conn.migrationMode)) {
    throw new Error(`Unknown migration mode "${conn.migrationMode}"`);
  }
  if (/[\s,"\\]/.test(pgSchemaOf(conn))) {
    throw new Error('The PostgreSQL schema name cannot contain spaces, commas, quotes or backslashes');
  }
};

const closeQuietly = async (handle, side) => {
  if (!handle) return;
  try {
    if (side === 'tds') await handle.close();
    else await handle.end();
  } catch {
    // Already closed.
  }
};

// Opens its own sessions, so new settings are really tried. The TDS port
// must answer; the PostgreSQL port too when it is the default language
// (dbt needs it as well: the form's "Check server" shows its state).
const test = async (conn) => {
  await validate(conn);
  let tds = null;
  let pg = null;
  try {
    tds = await connectTds(toTdsConfig(conn));
    const result = await tds.request().query('SELECT 1 AS ok');
    const ok = Boolean(result.recordset && result.recordset[0] && Number(result.recordset[0].ok) === 1);
    if (!ok) return false;
  } catch (error) {
    throw new Error(`TDS port ${tdsPortOf(conn)}: ${tdsMessageOf(error)}`);
  } finally {
    await closeQuietly(tds, 'tds');
  }
  if (languageOf(conn) !== 'postgres') return true;
  try {
    pg = await connectPg(toPgConfig(conn));
    const result = await pg.query('SELECT 1 AS ok');
    return Boolean(result.rows && result.rows[0] && Number(result.rows[0].ok) === 1);
  } catch (error) {
    throw new Error(`PostgreSQL port ${pgPortOf(conn)}: ${pgMessageOf(error)}`);
  } finally {
    await closeQuietly(pg, 'pg');
  }
};

// Stop for a T-SQL statement. Babelfish does not stop a running statement
// on a TDS cancel (attention) alone: the client gives up after 5 s and the
// statement goes on in the server. So the statement's server process
// (@@SPID, which is its PostgreSQL backend id) is cancelled through the
// PostgreSQL port (pg_cancel_backend; from the TDS side the call is refused
// with "permission denied"). Without the PostgreSQL port the session is
// ended from a second TDS session (KILL), and as a last resort the TDS
// cancel is sent.
const stopTds = async (conn, spid, request) => {
  if (Number.isInteger(spid)) {
    let other = null;
    try {
      other = await connectPg(toPgConfig(conn, HELPER_TIMEOUT_MS));
      const result = await other.query(
        "SELECT pg_cancel_backend(pid) AS cancelled FROM pg_stat_activity WHERE pid = $1::integer AND state <> 'idle'",
        [spid],
      );
      if (result.rows && result.rows[0] && result.rows[0].cancelled) return 'pg_cancel_backend';
    } catch {
      // The PostgreSQL port is closed or the login may not cancel.
    } finally {
      await closeQuietly(other, 'pg');
    }
    let killer = null;
    try {
      killer = await connectTds({ ...toTdsConfig(conn), connectionTimeout: HELPER_TIMEOUT_MS });
      await killer.request().query(`KILL ${spid}`);
      return 'KILL';
    } catch {
      // Not allowed, or the statement already finished.
    } finally {
      await closeQuietly(killer, 'tds');
    }
  }
  try {
    request.cancel();
  } catch {
    // Nothing left to cancel.
  }
  return 'attention';
};

const queryTds = async (conn, sql, ctx) => {
  let cancelled = false;
  let handle = null;
  try {
    handle = acquire('tds', toTdsConfig(conn));
    const pool = await handle.handle;
    const request = pool.request();
    request.arrayRowMode = true;
    if (ctx && ctx.onCancelable) {
      // The session's server process, for Stop (one session per settings).
      let spid = null;
      try {
        const answer = await pool.request().query('SELECT @@SPID AS spid');
        spid = Number(answer.recordset[0].spid);
      } catch {
        spid = null;
      }
      ctx.onCancelable(async () => {
        cancelled = true;
        await stopTds(conn, spid, request);
      });
    }
    const result = await request.query(sql);
    const sets = result.recordsets || [];
    const columnSets = result.columns || [];
    if (!sets.length) {
      const affected = (result.rowsAffected || []).reduce((sum, n) => sum + n, 0);
      return { success: true, data: [], fields: [], rowCount: affected };
    }
    const last = sets.length - 1;
    const rows = sets[last] || [];
    const names = uniqueNames(columnSets[last] || []);
    const data = rows.map((row) => Object.fromEntries(names.map((name, index) => [name, toTdsCell(row[index])])));
    return { success: true, data, fields: names.map((name) => ({ name, type: -1 })), rowCount: data.length };
  } catch (error) {
    const code = error && (error.code || (error.originalError && error.originalError.code));
    const stopped = cancelled || code === 'ECANCEL' || /canceling statement due to user request/i.test(String(error && error.message));
    return { success: false, error: stopped ? 'Query cancelled' : tdsMessageOf(error) };
  } finally {
    if (handle) handle.release();
  }
};

const queryPg = async (conn, sql, ctx) => {
  let cancelled = false;
  let handle = null;
  try {
    handle = acquire('pg', toPgConfig(conn));
    const client = await handle.handle;
    if (ctx && ctx.onCancelable) {
      ctx.onCancelable(async () => {
        cancelled = true;
        let other = null;
        try {
          other = await connectPg(handle.config);
          await other.query('SELECT pg_cancel_backend($1::integer)', [client.processID]);
        } catch {
          // The statement may already have finished.
        } finally {
          await closeQuietly(other, 'pg');
        }
      });
    }
    const result = await client.query({ text: sql, rowMode: 'array', types: pgTypes() });
    const last = Array.isArray(result) ? result[result.length - 1] : result;
    const fields = last.fields || [];
    if (!fields.length) return { success: true, data: [], fields: [], rowCount: Number(last.rowCount) || 0 };
    const names = uniqueNames(fields);
    const data = (last.rows || []).map((row) => Object.fromEntries(names.map((name, index) => [name, toPgCell(row[index])])));
    return {
      success: true,
      data,
      fields: names.map((name, index) => ({ name, type: fields[index].dataTypeID })),
      rowCount: data.length,
    };
  } catch (error) {
    const code = error && error.code;
    return { success: false, error: cancelled || code === '57014' ? 'Query cancelled' : pgMessageOf(error) };
  } finally {
    if (handle) handle.release();
  }
};

const query = async (conn, studioSql, ctx) => {
  const language = languageFor(conn, studioSql);
  const sql = language === 'postgres' ? pgPaging(studioSql) : tsqlPaging(studioSql);
  return language === 'postgres' ? queryPg(conn, sql, ctx) : queryTds(conn, sql, ctx);
};

// ------------------------------------------------------------ Data tree

const typeLabel = (type, maxLength, precision, scale) => {
  const name = String(type || '').toLowerCase();
  if (['varchar', 'char', 'varbinary', 'binary'].includes(name)) return `${name}(${maxLength === -1 ? 'max' : maxLength})`;
  if (['nvarchar', 'nchar'].includes(name)) return `${name}(${maxLength === -1 ? 'max' : maxLength / 2})`;
  if (['decimal', 'numeric'].includes(name)) return `${name}(${precision},${scale})`;
  if (['datetime2', 'datetimeoffset', 'time'].includes(name)) return `${name}(${scale})`;
  return name;
};

// The connection's T-SQL database, read on the TDS port with its own
// catalog views.
const COLUMNS_SQL = `
SELECT s.name AS schema_name, o.name AS table_name, o.type AS object_type,
       c.name AS column_name, c.column_id, t.name AS type_name,
       c.max_length, c.precision, c.scale, c.is_nullable, c.is_identity, pk.key_ordinal
  FROM sys.objects AS o
  JOIN sys.schemas AS s ON s.schema_id = o.schema_id
  JOIN sys.columns AS c ON c.object_id = o.object_id
  JOIN sys.types AS t ON t.user_type_id = c.user_type_id
  LEFT JOIN (
        SELECT ic.object_id, ic.column_id, ic.key_ordinal
          FROM sys.indexes AS i
          JOIN sys.index_columns AS ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
         WHERE i.is_primary_key = 1
       ) AS pk ON pk.object_id = o.object_id AND pk.column_id = c.column_id
 WHERE o.type IN ('U', 'V') AND o.is_ms_shipped = 0
   AND s.name NOT IN ('sys', 'INFORMATION_SCHEMA')
 ORDER BY s.name, o.name, c.column_id`;

const FOREIGN_KEYS_SQL = `
SELECT fk.name AS fk_name, ps.name AS schema_name, pt.name AS table_name, pc.name AS column_name,
       rs.name AS ref_schema_name, rt.name AS ref_table_name, rc.name AS ref_column_name
  FROM sys.foreign_keys AS fk
  JOIN sys.foreign_key_columns AS fkc ON fkc.constraint_object_id = fk.object_id
  JOIN sys.tables AS pt ON pt.object_id = fkc.parent_object_id
  JOIN sys.schemas AS ps ON ps.schema_id = pt.schema_id
  JOIN sys.columns AS pc ON pc.object_id = fkc.parent_object_id AND pc.column_id = fkc.parent_column_id
  JOIN sys.tables AS rt ON rt.object_id = fkc.referenced_object_id
  JOIN sys.schemas AS rs ON rs.schema_id = rt.schema_id
  JOIN sys.columns AS rc ON rc.object_id = fkc.referenced_object_id AND rc.column_id = fkc.referenced_column_id`;

// T-SQL schema -> PostgreSQL schema, for the connection's database.
const NAMESPACES_SQL = 'SELECT orig_name, nspname FROM sys.babelfish_namespace_ext WHERE dbid = DB_ID()';
const MODE_SQL = "SELECT current_setting('babelfishpg_tsql.migration_mode') AS migration_mode";

// Tables in the mapped PostgreSQL schemas, read on the PostgreSQL port.
// Babelfish lists a table in the T-SQL catalog only when the schema's owner
// role (<database>_dbo, or dbo in single-db mode) owns it; a table made on
// the PostgreSQL port, such as a dbt model, belongs to the login and can be
// queried from T-SQL but is not listed there. Babelfish's own views (one
// sysdatabases view per database, msdb's policy views) are left out.
const pgTablesSql = () => `
SELECT n.nspname AS pg_schema, c.relname AS table_name, c.relkind, pg_catalog.pg_get_userbyid(c.relowner) AS owner,
       a.attname AS column_name, a.attnum AS ordinal_position,
       pg_catalog.format_type(a.atttypid, a.atttypmod) AS type_name, NOT a.attnotnull AS nullable
  FROM pg_catalog.pg_class AS c
  JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
  JOIN pg_catalog.pg_attribute AS a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
 WHERE n.nspname = ANY($1::text[])
   AND c.relkind IN ('r', 'v', 'm', 'p', 'f')
   AND c.relname <> 'sysdatabases'
   AND pg_catalog.pg_get_userbyid(c.relowner) <> 'sysadmin'
 ORDER BY n.nspname, c.relname, a.attnum`;

const readPgOnlyTables = async (conn, namespaces, known) => {
  const pgSchemas = Array.from(namespaces.values());
  if (!pgSchemas.length) return [];
  const bySchema = new Map(Array.from(namespaces.entries()).map(([tsql, pgName]) => [pgName, tsql]));
  let client = null;
  try {
    client = await connectPg({ ...toPgConfig(conn, HELPER_TIMEOUT_MS), options: undefined });
    const rows = (await client.query(pgTablesSql(), [pgSchemas])).rows || [];
    const tables = new Map();
    rows.forEach((row) => {
      const schema = bySchema.get(row.pg_schema) || row.pg_schema;
      const key = `${schema}.${row.table_name}`.toLowerCase();
      if (known.has(key)) return;
      if (!tables.has(key)) {
        tables.set(key, {
          name: row.table_name,
          type: row.relkind === 'v' || row.relkind === 'm' ? 'VIEW' : 'TABLE',
          schema,
          columns: [],
        });
      }
      tables.get(key).columns.push({
        name: row.column_name,
        typeName: row.type_name,
        ordinalPosition: Number(row.ordinal_position),
        primaryKeySequenceId: 0,
        columnDisplaySize: 0,
        scale: 0,
        precision: 0,
        columnProperties: [
          { key: 'postgres_schema', value: row.pg_schema },
          { key: 'tsql_catalog', value: `not listed (owner ${row.owner}); made on the PostgreSQL port` },
        ],
        autoincrement: false,
        primaryKey: false,
        nullable: row.nullable !== false,
        foreignKeys: [],
      });
    });
    return Array.from(tables.values());
  } catch {
    // No PostgreSQL port: the tree shows what T-SQL lists.
    return [];
  } finally {
    await closeQuietly(client, 'pg');
  }
};

const extractSchema = async (conn) => {
  const handle = acquire('tds', toTdsConfig(conn));
  let tdsTables;
  let namespaces = new Map();
  try {
    const pool = await handle.handle;
    const columns = await pool.request().query(COLUMNS_SQL);
    let foreignKeys = { recordset: [] };
    try {
      foreignKeys = await pool.request().query(FOREIGN_KEYS_SQL);
    } catch {
      // The tree still shows tables without them.
    }
    try {
      const mapped = await pool.request().query(NAMESPACES_SQL);
      namespaces = new Map((mapped.recordset || []).map((row) => [row.orig_name, row.nspname]));
    } catch {
      // Not readable: the naming rule fills in below.
    }
    const pgSchemaFor = (schema) => namespaces.get(schema) || mappedSchema(databaseOf(conn), schema, modeOf(conn));

    const keysOf = new Map();
    (foreignKeys.recordset || []).forEach((row) => {
      const key = `${row.schema_name}.${row.table_name}.${row.column_name}`;
      if (!keysOf.has(key)) keysOf.set(key, []);
      keysOf.get(key).push({
        name: row.fk_name,
        schema: row.ref_schema_name,
        tableName: row.ref_table_name,
        columnName: row.ref_column_name,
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
        columnProperties: [{ key: 'postgres_schema', value: pgSchemaFor(row.schema_name) }],
        autoincrement: row.is_identity === true || row.is_identity === 1,
        primaryKey: row.key_ordinal !== null && row.key_ordinal !== undefined,
        nullable: row.is_nullable === true || row.is_nullable === 1,
        foreignKeys: keysOf.get(`${key}.${row.column_name}`) || [],
      });
    });
    tdsTables = Array.from(tables.values());
    // Every schema of the database is mapped, also those without tables.
    if (!namespaces.size) tdsTables.forEach((t) => namespaces.set(t.schema, pgSchemaFor(t.schema)));
  } catch (error) {
    throw new Error(tdsMessageOf(error));
  } finally {
    handle.release();
  }
  const known = new Set(tdsTables.map((t) => `${t.schema}.${t.name}`.toLowerCase()));
  const pgOnly = await readPgOnlyTables(conn, namespaces, known);
  return { tables: [...tdsTables, ...pgOnly] };
};

// ------------------------------------------------------------ form pickers

// The T-SQL databases of the server (tempdb left out).
const listDatabases = async (conn) => {
  await validate(conn);
  let pool = null;
  try {
    pool = await connectTds(toTdsConfig(conn, DEFAULT_DATABASE));
    const result = await pool.request().query("SELECT name FROM sys.databases WHERE name <> 'tempdb' ORDER BY database_id");
    return (result.recordset || []).map((row) => row.name);
  } catch (error) {
    throw new Error(tdsMessageOf(error));
  } finally {
    await closeQuietly(pool, 'tds');
  }
};

// The T-SQL schemas of the connection's database, each with its PostgreSQL
// schema, and the server's migration mode.
const listSchemas = async (conn) => {
  await validate(conn);
  let pool = null;
  try {
    pool = await connectTds(toTdsConfig(conn));
    const schemas = await pool
      .request()
      .query("SELECT name FROM sys.schemas WHERE name NOT IN ('sys', 'INFORMATION_SCHEMA') ORDER BY name");
    let mode = modeOf(conn);
    try {
      mode = (await pool.request().query(MODE_SQL)).recordset[0].migration_mode || mode;
    } catch {
      // Older servers: keep what the form had.
    }
    let namespaces = new Map();
    try {
      namespaces = new Map(((await pool.request().query(NAMESPACES_SQL)).recordset || []).map((r) => [r.orig_name, r.nspname]));
    } catch {
      // The naming rule fills in.
    }
    const items = (schemas.recordset || []).map((row) => {
      const pgSchema = namespaces.get(row.name) || mappedSchema(databaseOf(conn), row.name, mode);
      return { name: row.name, value: row.name, pgSchema, label: `${row.name}  (PostgreSQL: ${pgSchema})` };
    });
    return { items, migrationMode: mode };
  } catch (error) {
    throw new Error(tdsMessageOf(error));
  } finally {
    await closeQuietly(pool, 'tds');
  }
};

// What the form shows under "Check server": the Babelfish version and
// migration mode (TDS port) and whether the PostgreSQL port answers (dbt
// needs it).
const serverInfo = async (conn) => {
  await validate(conn);
  const info = { tds: null, postgres: null };
  let pool = null;
  try {
    pool = await connectTds(toTdsConfig(conn));
    const row = (
      await pool
        .request()
        .query(
          "SELECT CAST(SERVERPROPERTY('BabelfishVersion') AS varchar(50)) AS babelfish_version, CAST(SERVERPROPERTY('ProductVersion') AS varchar(50)) AS product_version, current_setting('babelfishpg_tsql.migration_mode') AS migration_mode, DB_NAME() AS database_name",
        )
    ).recordset[0];
    info.tds = {
      ok: true,
      babelfishVersion: row.babelfish_version,
      productVersion: row.product_version,
      migrationMode: row.migration_mode,
      database: row.database_name,
    };
  } catch (error) {
    info.tds = { ok: false, error: tdsMessageOf(error) };
  } finally {
    await closeQuietly(pool, 'tds');
  }
  let client = null;
  try {
    client = await connectPg(toPgConfig(conn, 10000));
    const row = (
      await client.query(
        "SELECT current_setting('server_version') AS version, current_database() AS database, EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = $1) AS schema_exists",
        [pgSchemaOf(conn)],
      )
    ).rows[0];
    info.postgres = { ok: true, version: row.version, database: row.database, schema: pgSchemaOf(conn), schemaExists: row.schema_exists };
  } catch (error) {
    info.postgres = { ok: false, error: pgMessageOf(error) };
  } finally {
    await closeQuietly(client, 'pg');
  }
  return info;
};

const sameTarget = (a, b) =>
  hostOf(a).toLowerCase() === hostOf(b).toLowerCase() &&
  tdsPortOf(a) === tdsPortOf(b) &&
  databaseOf(a).toLowerCase() === databaseOf(b).toLowerCase();

const nameHint = (conn) => (conn.database && conn.database !== DEFAULT_DATABASE ? conn.database : conn.host || conn.name);

const agentHint = (conn) => {
  const c = conn && typeof conn === 'object' && conn.type === 'babelfish' ? conn : null;
  const where = c
    ? ` The connection's T-SQL database is ${databaseOf(c)}, schema ${schemaOf(c)}; on the PostgreSQL port that is schema ${pgSchemaOf(c)} in database ${pgDatabaseOf(c)} (migration mode ${modeOf(c)}).`
    : '';
  return (
    '\n\n## Dialect Specifics\nYou are connected to Babelfish for PostgreSQL: a PostgreSQL server that also speaks SQL Server\'s protocol and T-SQL. ' +
    'Statements run as T-SQL by default: square-bracket identifiers, SELECT TOP (n) or ORDER BY ... OFFSET m ROWS FETCH NEXT n ROWS ONLY (no LIMIT), GETDATE(), DATEADD, ISNULL, N\'unicode\' literals, three-part names database.schema.table. ' +
    'Babelfish does not support some T-SQL: MERGE, WAITFOR, PARSE, FOR XML EXPLICIT, full-text search, geography/geometry/hierarchyid, columnstore indexes, ALTER DATABASE, BACKUP/RESTORE; avoid them. ' +
    'A statement whose first line is `-- babelfish: postgres` runs as PostgreSQL SQL on the PostgreSQL port instead (double quotes, LIMIT, PostgreSQL functions, MERGE). ' +
    'There a T-SQL database.schema is one PostgreSQL schema: <database>_<schema> in multi-db mode (demo.dbo is demo_dbo), the plain schema name for the one user database in single-db mode. ' +
    'dbt models are PostgreSQL SQL (dbt-postgres) built in that mapped schema.' +
    where
  );
};

// ------------------------------------------------- Studio's notebook row cap
// Studio caps a notebook SELECT with ANSI wrappers:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
//   SELECT * FROM (<query>) AS subquery [ORDER BY ...] LIMIT <n> OFFSET <m>
// T-SQL statements get them in T-SQL; PostgreSQL ones get the cap on the
// query itself, so an ORDER BY keeps its order.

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
    } else if (c === "'" || c === '"' || c === '[') {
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

function tsqlPaging(sql) {
  if (typeof sql !== 'string') return sql;
  const cap = ROW_CAP_WRAPPER.exec(sql);
  if (cap) {
    const [, body, n] = cap;
    const words = topLevelWords(body);
    if (['LIMIT', 'OFFSET', 'FETCH', 'TOP'].some((w) => words.includes(w))) return body;
    if (words.some((w, k) => w === 'ORDER' && words[k + 1] === 'BY')) return `${body}\nOFFSET 0 ROWS FETCH NEXT ${n} ROWS ONLY`;
    // A WITH, or anything but a SELECT, cannot sit inside a derived table.
    if (words[0] !== 'SELECT') return body;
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

function pgPaging(sql) {
  if (typeof sql !== 'string') return sql;
  const cap = ROW_CAP_WRAPPER.exec(sql);
  if (!cap) return sql;
  const body = cap[1].replace(/[\s;]+$/, '');
  const words = topLevelWords(body);
  if (words.includes('LIMIT') || words.includes('FETCH') || words.includes('OFFSET')) return sql;
  return `${body}\nLIMIT ${cap[2]}`;
}

// ------------------------------------------------------------- activate

const answer = (fn) => async (_event, conn) => {
  try {
    return { ok: true, ...(await fn(conn || {})) };
  } catch (error) {
    return { ok: false, error: (error && error.message) || String(error) };
  }
};

exports.activate = (api) => {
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
    integrations: {
      'rosetta.dbt': dbtSupport,
      'rosetta.rosetta-cli': rosettaSupport,
    },
  });
  // The form's pickers and server check. Each answers { ok: true, ... } or
  // { ok: false, error }.
  api.ipc.handle('babelfish:list-databases', answer(async (conn) => ({ items: await listDatabases(conn) })));
  api.ipc.handle('babelfish:list-schemas', answer(listSchemas));
  api.ipc.handle('babelfish:server-info', answer(serverInfo));
  api.log.info('Babelfish for PostgreSQL connections are available');
};

exports.deactivate = () => closeAll();

// For the extension's own tests.
exports.internals = {
  descriptor,
  dbtSupport,
  rosettaSupport,
  mappedSchema,
  pgSchemaOf,
  toTdsConfig,
  toPgConfig,
  validate,
  test,
  query,
  languageFor,
  extractSchema,
  listDatabases,
  listSchemas,
  serverInfo,
  stopTds,
  sameTarget,
  nameHint,
  agentHint,
  babelfishHint,
  tdsMessageOf,
  pgMessageOf,
  typeLabel,
  uniqueNames,
  withEmptyDefault,
  tsqlPaging,
  pgPaging,
  closeAll,
  sessions,
  setDrivers: ({ tds, pg } = {}) => {
    if (tds !== undefined) tdsDriver = tds;
    if (pg !== undefined) pgDriver = pg;
  },
};
