// Main-process half of the RisingWave extension: how Studio reaches
// RisingWave, a streaming database (RisingWave Cloud, self-hosted, or the
// `risingwavelabs/risingwave` Docker image in single-node mode).
//
// RisingWave speaks the PostgreSQL wire protocol, so queries go through
// node-postgres (`pg`), a pure-JavaScript driver. It is bundled into vendor/pg.js, so the
// extension has no native parts and installs as it is. `.build/` holds
// what rebuilds that file.
//
// A saved connection looks like:
//   { type: 'risingwave', name, host, port, database, schema, username,
//     password, sslmode }
//
// sslmode is one of disable, require, verify-ca, verify-full (as libpq).
// A new server has the database `dev` and the user `root` with no password.
// RisingWave Cloud needs TLS (require or stricter) and a user with a password.

const DEFAULT_PORT = 4566;
const DEFAULT_DATABASE = 'dev';
const DEFAULT_SCHEMA = 'public';
const DEFAULT_USER = 'root';
const SSL_MODES = ['disable', 'require', 'verify-ca', 'verify-full'];
const CLIENT_IDLE_MS = 5 * 60 * 1000;
// Schemas RisingWave keeps for itself; not shown in the Data tree or
// the schema picker.
const SYSTEM_SCHEMAS = ['pg_catalog', 'information_schema', 'rw_catalog'];

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'risingwave',
  displayName: 'RisingWave',
  aliases: ['rw', 'risingwavelabs'],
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
// empty default: {{ env_var("db-password-x", "") }}.
const withEmptyDefault = (ref) =>
  typeof ref === 'string' ? ref.replace(/^\{\{\s*env_var\((["'])([^"']+)\1\)\s*\}\}$/, '{{ env_var("$2", "") }}') : ref;

// The adapter `dbt-risingwave` (type `risingwave`), maintained by
// RisingWave Labs on top of dbt-postgres. Besides tables and views it
// builds materialized views (kept up to date as data streams in), sources,
// sinks and indexes from model configs. It runs on the v1 (Python) engine;
// the v2 (Rust) engine has no RisingWave adapter.
const dbtSupport = {
  adapterType: 'risingwave',
  adapterPackage: 'dbt-risingwave',
  toProfileOutput: (conn, refs) => ({
    type: 'risingwave',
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

// RisingWave takes the PostgreSQL JDBC driver (org.postgresql). The user name and password are not in the URL:
// Studio writes them to main.conf as `${db-user-<name>}` and
// `${db-password-<name>}`.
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

// The pg client settings of a saved connection. The schema is the search
// path from the start, so unqualified names find the connection's schema
// first, then public. RisingWave reads a search path only in the form
// `a, b` (comma and space), which a startup option cannot carry, so it is
// set with SET right after the connection opens (see connectNew).
const toConfig = (conn) => ({
  host: hostOf(conn),
  port: portOf(conn),
  user: String(conn.username || '').trim(),
  password: conn.password || '',
  database: databaseOf(conn),
  ssl: sslOf(conn),
  searchPath: schemaOf(conn) === DEFAULT_SCHEMA ? [DEFAULT_SCHEMA] : [schemaOf(conn), DEFAULT_SCHEMA],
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

const quoteIdent = (name) => `"${String(name).replace(/"/g, '""')}"`;

const connectNew = async (config) => {
  const pg = loadDriver();
  const { searchPath, ...settings } = config;
  const client = new pg.Client(settings);
  await client.connect();
  if (searchPath && searchPath.length) {
    try {
      await client.query(`SET search_path TO ${searchPath.map(quoteIdent).join(', ')}`);
    } catch (error) {
      client.end().catch(() => {});
      throw error;
    }
  }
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

// Errors in words a user can act on, with the server's DETAIL and HINT.
const messageOf = (error) => {
  if (!error) return 'Unknown error';
  if (error.code === 'ECONNREFUSED') {
    return `Nothing answers at ${error.address || 'the host'}:${error.port || ''}. Is RisingWave running on this port?`;
  }
  if (error.code === 'ENOTFOUND') return `The host ${error.hostname || ''} was not found`;
  const parts = [error.message || String(error)];
  if (error.detail) parts.push(`DETAIL: ${error.detail}`);
  if (error.hint) parts.push(`HINT: ${error.hint}`);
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

// Dates, timestamps and big numbers come back as the text RisingWave sent,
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
      // A running statement is stopped from a second connection with KILL
      // on its process, found in SHOW PROCESSLIST by the session id
      // (worker:session; the session part is the backend's process id).
      // RisingWave's pg_cancel_backend does not stop a running statement.
      ctx.onCancelable(async () => {
        cancelled = true;
        let other = null;
        try {
          other = await connectNew(handle.config);
          const list = await other.query('SHOW PROCESSLIST');
          const own = (list.rows || []).find((row) => String(row.Id || '').split(':').pop() === String(client.processID));
          if (own) await other.query(`KILL '${String(own.Id).replace(/'/g, '')}'`);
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
  ` AND ${col} NOT LIKE 'pg\\_temp\\_%'` +
  ` AND ${col} NOT LIKE 'pg\\_toast\\_temp\\_%'` +
  '';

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
 ORDER BY c.table_schema, c.table_name, c.ordinal_position`;

// RisingWave has no foreign keys and no information_schema
// .referential_constraints, so only primary keys are read.
const keysSql = () => `
SELECT kcu.table_schema, kcu.table_name, kcu.column_name, kcu.ordinal_position,
       tc.constraint_type, tc.constraint_name,
       NULL AS ref_schema, NULL AS ref_table, NULL AS ref_column
  FROM information_schema.table_constraints AS tc
  JOIN information_schema.key_column_usage AS kcu
    ON kcu.constraint_schema = tc.constraint_schema AND kcu.constraint_name = tc.constraint_name
   AND kcu.table_schema = tc.table_schema AND kcu.table_name = tc.table_name
 WHERE tc.constraint_type = 'PRIMARY KEY'
   AND tc.table_catalog = current_database()
   AND ${schemaFilter('tc.table_schema')}`;

const isAutoIncrement = (row) =>
  row.is_identity === 'YES' || /^(nextval\(|unique_rowid\(\))/.test(String(row.column_default || ''));

const extractSchema = async (conn) => {
  const handle = acquire(conn);
  try {
    const client = await handle.client;
    const columns = (await client.query(columnsSql())).rows || [];
    const keys = (await client.query(keysSql())).rows || [];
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
          // Views and materialized views show as views; tables (and tables
          // fed by a connector) as tables.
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
        columnProperties: [],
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
    client = await connectNew({ ...toConfig(conn), searchPath: undefined });
    const result = await client.query(
      `SELECT schema_name FROM information_schema.schemata WHERE ${schemaFilter('schema_name')} ORDER BY schema_name`,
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
  '\n\n## Dialect Specifics\nYou are connected to RisingWave, a streaming database with a PostgreSQL-compatible dialect. ' +
  'Quote identifiers with double quotes; unquoted names fold to lower case. Limit rows with LIMIT n OFFSET m. ' +
  'Results of a materialized view are kept up to date incrementally as new data arrives: CREATE MATERIALIZED VIEW ... AS SELECT ... ' +
  'Streams come in with CREATE SOURCE or CREATE TABLE ... WITH (connector = \'kafka\', ...) FORMAT ... ENCODE ...; results go out with CREATE SINK. ' +
  'Window with TUMBLE(table, time_col, INTERVAL \'1 MINUTE\') and HOP(...), and set watermarks on event time. ' +
  'Inspect with SHOW TABLES, SHOW MATERIALIZED VIEWS, SHOW SOURCES, SHOW SINKS, DESCRIBE and the rw_catalog views. ' +
  'Not supported: stored procedures, triggers and some PostgreSQL functions; foreign keys are not enforced.';

exports.activate = (api) => {
  // From here on Studio can save, test and query RisingWave connections,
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
  api.ipc.handle('risingwave:list-schemas', async (_event, conn) => {
    try {
      return { ok: true, items: await listSchemas(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('RisingWave connections are available');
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
  SYSTEM_SCHEMAS,
  DEFAULT_USER,
  setDriver: (fake) => {
    driver = fake;
  },
};
