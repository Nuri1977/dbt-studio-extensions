// Main-process half of the Vertica extension: how Studio reaches a Vertica
// database (Vertica on premises or in the cloud, Vertica Eon, or the
// Community Edition in Docker).
//
// Queries go through vertica-nodejs, Vertica's own pure-JavaScript driver
// (a fork of node-postgres for Vertica's protocol). It is bundled into
// vendor/vertica.js, so the extension has no native parts and installs as it
// is. `.build/` holds what rebuilds that file.
//
// A saved connection looks like:
//   { type: 'vertica', name, host, port, database, schema, username,
//     password, sslmode }
//
// sslmode is one of disable, require, verify-ca, verify-full (Vertica's
// TLS modes). A fresh Community Edition database takes the user `dbadmin`
// with no password and no TLS.

const DEFAULT_PORT = 5433;
const DEFAULT_DATABASE = 'VMart';
const DEFAULT_SCHEMA = 'public';
const DEFAULT_USER = 'dbadmin';
const SSL_MODES = ['disable', 'require', 'verify-ca', 'verify-full'];
const CLIENT_IDLE_MS = 5 * 60 * 1000;
// Schemas Vertica keeps for itself; not shown in the Data tree or the
// schema picker (with every schema Vertica marks as a system schema).
const SYSTEM_SCHEMAS = ['v_catalog', 'v_monitor', 'v_internal', 'v_func', 'v_txtindex', 'v_secret', 'v_licensing'];

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'vertica',
  displayName: 'Vertica',
  aliases: ['vertica-db', 'opentext-vertica'],
  capabilities: { dbt: true },
  // Vertica compares unquoted names without regard to case and keeps them
  // as written; lower case is what its catalog shows for unquoted names.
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
// empty default: {{ env_var("db-password-x", "") }}. A fresh Community
// Edition's `dbadmin` has no password.
const withEmptyDefault = (ref) =>
  typeof ref === 'string' ? ref.replace(/^\{\{\s*env_var\((["'])([^"']+)\1\)\s*\}\}$/, '{{ env_var("$2", "") }}') : ref;

// dbt runs through Vertica's own adapter `dbt-vertica` (type `vertica`). It
// takes TLS as one switch, `ssl`, which checks the server certificate
// against the computer's trusted certificates, so any TLS mode turns it on.
// The Rust engine (v2) has no Vertica adapter; dbt runs on the Python engine.
const dbtSupport = {
  adapterType: 'vertica',
  adapterPackage: 'dbt-vertica',
  toProfileOutput: (conn, refs) => ({
    type: 'vertica',
    host: hostOf(conn),
    port: portOf(conn),
    username: refs.env('user'),
    password: withEmptyDefault(refs.env('password')),
    database: databaseOf(conn),
    schema: schemaOf(conn),
    ssl: sslModeOf(conn) !== 'disable',
    threads: 4,
  }),
  // For a dbt project that is cloned or imported: the connection settings
  // of its profiles.yml. Secrets are asked for.
  fromProfileOutput: (output) => {
    const user = output.username || output.user;
    const ssl = output.ssl === true || /^(true|yes|1)$/i.test(String(output.ssl || ''));
    const result = {
      host: output.host,
      port: Number(output.port) || DEFAULT_PORT,
      database: output.database || output.dbname || DEFAULT_DATABASE,
      schema: output.schema || DEFAULT_SCHEMA,
      sslmode: ssl ? 'verify-full' : 'disable',
    };
    if (user && !isTemplated(user)) result.username = user;
    return result;
  },
};

// ------------------------------------------------------------- Rosetta

// Vertica's JDBC driver (com.vertica.jdbc.Driver) takes TLSmode and
// SearchPath as URL properties. The user name and password are not in the URL:
// Studio writes them to main.conf as `${db-user-<name>}` and
// `${db-password-<name>}`.
const rosettaSupport = {
  toJdbcUrl: (conn) => {
    const properties = [`TLSmode=${sslModeOf(conn)}`];
    if (conn.schema) properties.push(`SearchPath=${encodeURIComponent(`${schemaOf(conn)},${DEFAULT_SCHEMA}`)}`);
    return `jdbc:vertica://${hostOf(conn)}:${portOf(conn)}/${encodeURIComponent(databaseOf(conn))}?${properties.join('&')}`;
  },
};

// ------------------------------------------------------------ the driver

let driver = null;
const loadDriver = () => {
  if (!driver) driver = require('./vendor/vertica.js');
  return driver;
};

// The vertica-nodejs client settings of a saved connection. The driver
// takes the TLS mode by name: require encrypts without checking the
// certificate, verify-ca checks the chain, verify-full also the host name.
const toConfig = (conn) => {
  const config = {
    host: hostOf(conn),
    port: portOf(conn),
    user: String(conn.username || '').trim(),
    password: conn.password || '',
    database: databaseOf(conn),
    tls_mode: sslModeOf(conn),
    client_label: 'Rosetta DBT Studio',
    connectionTimeoutMillis: 30000,
    // Not a driver setting: the search path set once the session is open.
    searchPath: schemaOf(conn),
  };
  if (config.tls_mode === 'verify-full') config.tls_host = config.host;
  return config;
};

const quoteIdent = (name) => `"${String(name).replace(/"/g, '""')}"`;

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
  const vertica = loadDriver();
  const { searchPath, ...settings } = config;
  const client = new vertica.Client(settings);
  await client.connect();
  // Unqualified names find the connection's schema first, then public.
  // A schema that does not exist yet (dbt creates it on the first run)
  // leaves Vertica's default search path.
  if (searchPath && searchPath !== DEFAULT_SCHEMA) {
    try {
      await client.query(`SET SEARCH_PATH TO ${quoteIdent(searchPath)}, ${DEFAULT_SCHEMA}`);
    } catch {
      // Keep the default search path.
    }
  }
  // Stop names the session by this id (see query).
  try {
    const result = await client.query('SELECT session_id FROM v_monitor.current_session');
    client.sessionId = result.rows && result.rows[0] ? result.rows[0].session_id : null;
  } catch {
    client.sessionId = null;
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
    return `Nothing answers at ${error.address || 'the host'}:${error.port || ''}. Is Vertica running on this port?`;
  }
  if (error.code === 'ENOTFOUND') return `The host ${error.hostname || ''} was not found`;
  const parts = [error.message || String(error)];
  if (error.detail) parts.push(`DETAIL: ${error.detail}`);
  if (error.hint) parts.push(`HINT: ${error.hint}`);
  return parts.join('\n');
};

// Vertica sends binary values as text with octal escapes (\001\377);
// the grid shows them as hex, \x01ff.
const binaryToHex = (text) => {
  if (typeof text !== 'string') return text;
  const bytes = [];
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '\\' && /^[0-7]{3}$/.test(text.slice(i + 1, i + 4))) {
      bytes.push(parseInt(text.slice(i + 1, i + 4), 8));
      i += 3;
    } else if (text[i] === '\\' && text[i + 1] === '\\') {
      bytes.push(92);
      i += 1;
    } else {
      bytes.push(text.charCodeAt(i) & 0xff);
    }
  }
  return `\\x${Buffer.from(bytes).toString('hex')}`;
};

// Vertica's integers are all 64 bits: one that a JavaScript number cannot
// hold exactly stays text.
const toInteger = (text) => {
  const number = Number(text);
  return Number.isSafeInteger(number) ? number : text;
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

// Vertica's type ids. Dates, times, timestamps, intervals and numerics come
// back as the text Vertica sent, so nothing is shifted into the computer's
// time zone or rounded.
const INTEGER = 6;
const TEXT_TYPES = [10, 11, 12, 13, 14, 15, 16, 114];
const BINARY_TYPES = [17, 116, 117];
const typesFor = () => {
  const vertica = loadDriver();
  return {
    getTypeParser: (oid, format) => {
      if (oid === INTEGER) return toInteger;
      if (TEXT_TYPES.includes(oid)) return (value) => value;
      if (BINARY_TYPES.includes(oid)) return binaryToHex;
      return vertica.types.getTypeParser(oid, format);
    },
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
      // A running statement is stopped from a second connection with
      // INTERRUPT_STATEMENT, by the session id the first connection read
      // when it opened and the statement id Vertica shows for it. The first
      // connection stays open for the next statement.
      ctx.onCancelable(async () => {
        cancelled = true;
        let other = null;
        try {
          other = await connectNew(handle.config);
          const running = await other.query(
            'SELECT statement_id FROM v_monitor.sessions WHERE session_id = ? AND statement_id IS NOT NULL',
            [client.sessionId],
          );
          const row = running.rows && running.rows[0];
          if (row) await other.query('SELECT INTERRUPT_STATEMENT(?, ?)', [client.sessionId, row.statement_id]);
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
    if (!fields.length || (last.command && last.command !== 'SELECT' && !(last.rows || []).length)) {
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
      // 57014 is query_canceled ("Execution canceled by operator").
      error: cancelled || code === '57014' ? 'Query cancelled' : messageOf(error),
    };
  } finally {
    if (handle) handle.release();
  }
};

// v_catalog already gives readable type names: varchar(80), numeric(10,2),
// long varchar(1000).
const typeLabel = (row) => String(row.data_type || '');

const schemaFilter = (col) => `${col} NOT IN (${SYSTEM_SCHEMAS.map((name) => `'${name}'`).join(', ')})`;

// The tables and views of the database (every user schema), with primary
// keys and foreign keys, from Vertica's catalog (v_catalog). Table columns
// and view columns live in two catalog tables.
const columnsSql = () => `
SELECT table_schema, table_name, 'TABLE' AS table_type, column_name, ordinal_position,
       data_type, is_nullable, is_identity, column_default,
       character_maximum_length, numeric_precision, numeric_scale
  FROM v_catalog.columns
 WHERE ${schemaFilter('table_schema')}
   AND table_schema NOT IN (SELECT schema_name FROM v_catalog.schemata WHERE is_system_schema)
UNION ALL
SELECT table_schema, table_name, 'VIEW' AS table_type, column_name, ordinal_position,
       data_type, true AS is_nullable, false AS is_identity, NULL AS column_default,
       character_maximum_length, numeric_precision, numeric_scale
  FROM v_catalog.view_columns
 WHERE ${schemaFilter('table_schema')}
   AND table_schema NOT IN (SELECT schema_name FROM v_catalog.schemata WHERE is_system_schema)
 ORDER BY table_schema, table_name, ordinal_position`;

const keysSql = () => `
SELECT table_schema, table_name, column_name, ordinal_position, 'PRIMARY KEY' AS constraint_type,
       constraint_name, NULL AS ref_schema, NULL AS ref_table, NULL AS ref_column
  FROM v_catalog.primary_keys
 WHERE ${schemaFilter('table_schema')}
UNION ALL
SELECT table_schema, table_name, column_name, ordinal_position, 'FOREIGN KEY' AS constraint_type,
       constraint_name, reference_table_schema, reference_table_name, reference_column_name
  FROM v_catalog.foreign_keys
 WHERE ${schemaFilter('table_schema')}`;

// IDENTITY and AUTO_INCREMENT columns, and defaults that take the next
// value of a sequence.
const isAutoIncrement = (row) =>
  row.is_identity === true || row.is_identity === 't' || /nextval\(/i.test(String(row.column_default || ''));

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
          type: row.table_type === 'VIEW' ? 'VIEW' : 'TABLE',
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
        nullable: row.is_nullable === true || row.is_nullable === 't',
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
      `SELECT schema_name FROM v_catalog.schemata WHERE NOT is_system_schema AND ${schemaFilter('schema_name')} ORDER BY schema_name`,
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
  '\n\n## Dialect Specifics\nYou are connected to Vertica, a columnar analytic database (MPP). ' +
  'Quote identifiers with double quotes; unquoted names are case-insensitive. Limit rows with LIMIT n OFFSET m. ' +
  'Objects are schema.table inside one database. Tables are stored as projections, sorted and segmented across nodes; ' +
  'primary, unique and foreign keys are not enforced unless declared ENABLED, so check for duplicates yourself. ' +
  'Integers are 64-bit (INT), NUMERIC holds exact decimals, VARCHAR is limited to 65000 bytes (LONG VARCHAR beyond). ' +
  'Useful extras: TIMESERIES gap filling, INTERPOLATE joins, analytic functions, APPROXIMATE_COUNT_DISTINCT, MERGE for upserts. ' +
  'The catalog is in v_catalog (tables, columns, view_columns, primary_keys, foreign_keys) and activity in v_monitor. ' +
  'Write DML in small batches and COMMIT: a session is not in autocommit mode by default.';

exports.activate = (api) => {
  // From here on Studio can save, test and query Vertica connections,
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
  api.ipc.handle('vertica:list-schemas', async (_event, conn) => {
    try {
      return { ok: true, items: await listSchemas(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('Vertica connections are available');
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
  binaryToHex,
  toInteger,
  typesFor,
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
