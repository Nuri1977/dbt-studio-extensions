// Main-process half of the KingbaseES extension: how Studio reaches a
// KingbaseES server (self-managed, or a Docker image of it).
//
// KingbaseES speaks PostgreSQL's wire protocol, so queries go through
// node-postgres (`pg`), a pure-JavaScript driver. It is bundled into
// vendor/pg.js, so the extension has no native parts and installs as it is.
// `.build/` holds what rebuilds that file.
//
// What differs from PostgreSQL, and is handled here:
// - The catalog is renamed: sys_class, sys_namespace, sys_attribute,
//   sys_depend, sys_stat_activity, SYS_BACKEND_PID(), SYS_CANCEL_BACKEND().
//   There are no pg_* catalog tables. information_schema works.
// - Unquoted names fold to UPPER case (as Oracle), and the default schema
//   is PUBLIC. A server set up with initdb --case-insensitive (the usual
//   Docker images) keeps names as written and matches them in any case.
// - Server messages follow the server's locale, often Chinese; each
//   connection asks for English ones (SET lc_messages, which needs a
//   superuser such as SYSTEM; it is skipped quietly for other users).
//
// A saved connection looks like:
//   { type: 'kingbase', name, host, port, database, schema, username,
//     password, sslmode, englishMessages, onlySchema }

const DEFAULT_PORT = 54321;
const DEFAULT_DATABASE = 'TEST';
const DEFAULT_SCHEMA = 'PUBLIC';
const DEFAULT_USER = 'SYSTEM';
const SSL_MODES = ['disable', 'require', 'verify-ca', 'verify-full'];
const CLIENT_IDLE_MS = 5 * 60 * 1000;
// Schemas KingbaseES keeps for itself; not shown in the Data tree or the
// schema picker. Compared in upper case. Temporary schemas (SYS_TEMP_n,
// SYS_TOAST_TEMP_n) and schemas that belong to an extension are left out
// as well (see schemaFilter and notExtensionSchema).
const SYSTEM_SCHEMAS = [
  'SYS_CATALOG',
  'INFORMATION_SCHEMA',
  'SYS_TOAST',
  'SYS_HM',
  'SYSLOGICAL',
  'XLOG_RECORD_READ',
  'SYSAUDIT',
];

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'kingbase',
  displayName: 'KingbaseES',
  aliases: ['kingbasees', 'kes', 'kingbase-es', 'kingbase8'],
  capabilities: { dbt: false },
  sql: { rules: { quote: 'double', folding: 'upper', limit: 'limit' } },
  lineageDialect: 'postgres',
};

const hostOf = (conn) => String(conn.host || '').trim();
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const sslModeOf = (conn) => (SSL_MODES.includes(conn.sslmode) ? conn.sslmode : 'disable');
const databaseOf = (conn) => String(conn.database || '').trim() || DEFAULT_DATABASE;
const schemaOf = (conn) => String(conn.schema || '').trim();
const englishOf = (conn) => conn.englishMessages !== false;

// A name in double quotes, as KingbaseES reads it.
const quoteIdent = (name) => `"${String(name).replace(/"/g, '""')}"`;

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

// The pg client settings of a saved connection.
const toConfig = (conn) => ({
  host: hostOf(conn),
  port: portOf(conn),
  user: String(conn.username || '').trim(),
  password: conn.password || '',
  database: databaseOf(conn),
  ssl: sslOf(conn),
  application_name: 'Rosetta DBT Studio',
  connectionTimeoutMillis: 30000,
});

// What runs on each new connection. The schema goes first on the search
// path (quoted, so its name is taken as written), then PUBLIC. English
// messages need a superuser, so that statement may fail; it is optional.
const setupOf = (conn) => {
  const steps = [];
  if (englishOf(conn)) steps.push({ sql: "SET lc_messages TO 'C'", optional: true });
  const schema = schemaOf(conn);
  if (schema && schema.toUpperCase() !== DEFAULT_SCHEMA) {
    steps.push({ sql: `SET search_path TO ${quoteIdent(schema)}, PUBLIC`, optional: false });
  }
  return steps;
};

// One client per distinct connection settings, reused for queries; a
// client unused for five minutes is closed. Queries on one client run one
// after the other, as on a ksql session.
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

const connectNew = async (config, setup = []) => {
  const pg = loadDriver();
  const client = new pg.Client(config);
  await client.connect();
  try {
    for (const step of setup) {
      try {
        await client.query(step.sql);
      } catch (error) {
        if (!step.optional) throw error;
      }
    }
  } catch (error) {
    client.end().catch(() => {});
    throw error;
  }
  return client;
};

const acquire = (conn) => {
  const config = toConfig(conn);
  const setup = setupOf(conn);
  const key = JSON.stringify([config, setup]);
  let entry = clients.get(key);
  if (!entry) {
    entry = { client: connectNew(config, setup), active: 0, lastUsed: Date.now(), config };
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

// English words for the errors a user meets most, by SQLSTATE. The
// server's own message follows, in whatever language the server uses
// (a failed login is answered before English messages can be asked for).
const SQLSTATE_WORDS = {
  '28P01': 'Wrong user name or password',
  28000: 'The server refused this login (sys_hba.conf, or the user may not log in)',
  '3D000': 'The database does not exist (KingbaseES creates TEST by default)',
  '3F000': 'The schema does not exist',
  '42P01': 'The table or view does not exist',
  42703: 'The column does not exist',
  42601: 'Syntax error',
  42883: 'The function does not exist with these argument types',
  42501: 'Permission denied',
  23505: 'Duplicate key value',
  23503: 'Foreign key violation',
  23502: 'A NOT NULL column got no value',
  53300: 'Too many connections',
  57014: 'Query cancelled',
};

// Errors in words a user can act on, with the server's DETAIL and HINT.
const messageOf = (error) => {
  if (!error) return 'Unknown error';
  if (error.code === 'ECONNREFUSED') {
    return `Nothing answers at ${error.address || 'the host'}:${error.port || ''}. Is KingbaseES running on this port?`;
  }
  if (error.code === 'ENOTFOUND') return `The host ${error.hostname || ''} was not found`;
  if (error.code === 'ETIMEDOUT') return 'The server did not answer in time. Check the host, port and firewall';
  const message = error.message || String(error);
  const parts = [];
  const words = error.code ? SQLSTATE_WORDS[error.code] : undefined;
  // eslint-disable-next-line no-control-regex
  if (words && /[^\x00-\x7f]/.test(message)) {
    parts.push(`${words} (SQLSTATE ${error.code}).`, `Server message: ${message}`);
  } else {
    parts.push(message);
  }
  if (error.detail) parts.push(`DETAIL: ${error.detail}`);
  if (error.hint) parts.push(`HINT: ${error.hint}`);
  if (error.code === '42P01' || error.code === '42703') {
    parts.push(
      'KingbaseES folds unquoted names to upper case; a name in double quotes must match its case unless the server was set up case-insensitive.',
    );
  }
  if (error.code === '42883' && /pg_sleep/i.test(message)) {
    parts.push('KingbaseES names it sys_sleep(seconds).');
  }
  if (error.code === '42P01' && /\bpg_[a-z_]+/i.test(message)) {
    parts.push('KingbaseES renames the catalog: sys_class, sys_namespace, sys_stat_activity and so on.');
  }
  return parts.join('\n');
};

// A value as the result grid can show it.
const toCell = (value) => {
  if (Buffer.isBuffer(value)) return `\\x${value.toString('hex')}`;
  if (value instanceof Date) return value.toISOString();
  if (value !== null && typeof value === 'object') return JSON.stringify(value);
  return value;
};

// Column names for a row object: SQL allows repeated ones (?COLUMN?).
const uniqueNames = (fields) => {
  const seen = new Map();
  return fields.map((field, index) => {
    const base = field && field.name ? field.name : `column${index + 1}`;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
};

// Dates, times, timestamps, intervals and big numbers come back as the
// text KingbaseES sent, so nothing is shifted into the computer's time
// zone or rounded.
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
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f]/.test(schemaOf(conn))) throw new Error('The schema name cannot contain control characters');
};

// The test opens its own connection, so new settings are really tried.
// A schema that does not exist is reported, since the search path would
// otherwise skip it without a word.
const test = async (conn) => {
  await validate(conn);
  let client = null;
  try {
    client = await connectNew(toConfig(conn), setupOf(conn));
    const result = await client.query({ text: 'SELECT 1 AS "ok"', rowMode: 'array' });
    const schema = schemaOf(conn);
    if (schema) {
      const found = await client.query({
        text: 'SELECT 1 FROM information_schema.schemata WHERE schema_name = $1',
        values: [schema],
        rowMode: 'array',
      });
      if (!found.rows.length) {
        throw new Error(`The schema ${schema} was not found in database ${databaseOf(conn)} (or this user may not use it)`);
      }
    }
    return Boolean(result.rows && result.rows[0] && Number(result.rows[0][0]) === 1);
  } catch (error) {
    if (error && !error.code && /^The schema /.test(error.message)) throw error;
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
      // A running statement is stopped from a second connection, as ksql
      // does on Ctrl+C: SYS_CANCEL_BACKEND on the statement's backend.
      ctx.onCancelable(async () => {
        cancelled = true;
        let other = null;
        try {
          other = await connectNew(handle.config);
          await other.query('SELECT SYS_CANCEL_BACKEND($1::integer)', [client.processID]);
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

// A readable type name. KingbaseES's own format_type gives the full text
// (CHARACTER VARYING(8 byte), NUMERIC(10,2), CLOB, INTEGER[]); the
// information_schema columns are the fallback.
const typeLabel = (row) => {
  if (row.full_type) return String(row.full_type);
  const type = String(row.data_type || '');
  const udt = String(row.udt_name || '');
  if (type.toUpperCase() === 'ARRAY') return `${udt.replace(/^_/, '')}[]`;
  if (type.toUpperCase() === 'USER-DEFINED') return udt || type;
  if (row.character_maximum_length && /^(character|bit)/i.test(type)) return `${type}(${row.character_maximum_length})`;
  if (/^numeric$/i.test(type) && row.numeric_precision) return `${type}(${row.numeric_precision},${row.numeric_scale || 0})`;
  return type;
};

const schemaFilter = (col) =>
  `UPPER(${col}) NOT IN (${SYSTEM_SCHEMAS.map((name) => `'${name}'`).join(', ')})` +
  ` AND UPPER(${col}) NOT LIKE 'SYS\\_TEMP\\_%'` +
  ` AND UPPER(${col}) NOT LIKE 'SYS\\_TOAST\\_TEMP\\_%'`;

// Tables and views that belong to an extension, such as sys_pathman's
// pathman_* tables in PUBLIC.
const notExtensionRelation = (schemaCol, tableCol) => `NOT EXISTS (
    SELECT 1 FROM sys_depend AS d
      JOIN sys_class AS k ON k.oid = d.objid
      JOIN sys_namespace AS n ON n.oid = k.relnamespace
     WHERE d.classid = 'sys_class'::regclass AND d.deptype = 'e'
       AND n.nspname = ${schemaCol} AND k.relname = ${tableCol})`;

// Schemas that belong to an extension.
const notExtensionSchema = (schemaCol) => `NOT EXISTS (
    SELECT 1 FROM sys_depend AS d
      JOIN sys_namespace AS n ON n.oid = d.objid
     WHERE d.classid = 'sys_namespace'::regclass AND d.deptype = 'e'
       AND n.nspname = ${schemaCol})`;

// Every selected column has a quoted lower-case alias: a server that folds
// to upper case would otherwise name them TABLE_SCHEMA and so on.
// With `only`, the query takes the schema as $1 and lists only it.
const columnsSql = (only = false) => `
SELECT c.table_schema AS "table_schema", c.table_name AS "table_name", t.table_type AS "table_type",
       c.column_name AS "column_name", c.ordinal_position AS "ordinal_position",
       c.data_type AS "data_type", c.udt_name AS "udt_name", c.is_nullable AS "is_nullable",
       c.column_default AS "column_default", c.is_identity AS "is_identity",
       c.character_maximum_length AS "character_maximum_length",
       c.numeric_precision AS "numeric_precision", c.numeric_scale AS "numeric_scale",
       format_type(a.atttypid, a.atttypmod) AS "full_type"
  FROM information_schema.columns AS c
  JOIN information_schema.tables AS t
    ON t.table_catalog = c.table_catalog AND t.table_schema = c.table_schema AND t.table_name = c.table_name
  LEFT JOIN sys_namespace AS ns ON ns.nspname = c.table_schema
  LEFT JOIN sys_class AS cl ON cl.relnamespace = ns.oid AND cl.relname = c.table_name
  LEFT JOIN sys_attribute AS a ON a.attrelid = cl.oid AND a.attname = c.column_name AND NOT a.attisdropped
 WHERE c.table_catalog = current_database()
   AND ${schemaFilter('c.table_schema')}
   AND ${notExtensionRelation('c.table_schema', 'c.table_name')}${only ? '\n   AND c.table_schema = $1' : ''}
 ORDER BY c.table_schema, c.table_name, c.ordinal_position`;

const keysSql = (only = false) => `
SELECT kcu.table_schema AS "table_schema", kcu.table_name AS "table_name", kcu.column_name AS "column_name",
       kcu.ordinal_position AS "ordinal_position",
       tc.constraint_type AS "constraint_type", tc.constraint_name AS "constraint_name",
       ref.table_schema AS "ref_schema", ref.table_name AS "ref_table", ref.column_name AS "ref_column"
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
   AND ${notExtensionRelation('tc.table_schema', 'tc.table_name')}${only ? '\n   AND tc.table_schema = $1' : ''}`;

const isAutoIncrement = (row) => row.is_identity === 'YES' || /^nextval\(/i.test(String(row.column_default || ''));

const extractSchema = async (conn) => {
  const handle = acquire(conn);
  try {
    const client = await handle.client;
    // "Show only this schema in the Data tree".
    const only = conn.onlySchema === true && Boolean(schemaOf(conn));
    const values = only ? [schemaOf(conn)] : [];
    const columns = (await client.query(columnsSql(only), values)).rows || [];
    const keys = (await client.query(keysSql(only), values)).rows || [];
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
    client = await connectNew(toConfig(conn), setupOf({ ...conn, schema: '' }));
    const result = await client.query(
      `SELECT schema_name AS "schema_name" FROM information_schema.schemata WHERE ${schemaFilter('schema_name')} AND ${notExtensionSchema('schema_name')} ORDER BY schema_name`,
    );
    return result.rows.map((row) => row.schema_name);
  } catch (error) {
    throw new Error(messageOf(error));
  } finally {
    if (client) client.end().catch(() => {});
  }
};

const sameTarget = (a, b) =>
  hostOf(a).toLowerCase() === hostOf(b).toLowerCase() &&
  portOf(a) === portOf(b) &&
  databaseOf(a).toUpperCase() === databaseOf(b).toUpperCase();

const nameHint = (conn) => (conn.database && conn.database !== DEFAULT_DATABASE ? conn.database : conn.host || conn.name);

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to KingbaseES (check SELECT version()), a database that speaks PostgreSQL\'s protocol and much of its SQL, with Oracle-style additions. ' +
  'Write KingbaseES SQL: double-quoted identifiers; unquoted names fold to UPPER case and the default schema is PUBLIC; LIMIT n OFFSET m, CTEs, window functions, sequences, serial columns, CLOB/BLOB, DUAL and Oracle functions such as NVL, DECODE, TO_CHAR work. ' +
  'The system catalog is renamed from pg_* to sys_* (sys_class, sys_namespace, sys_tables, sys_stat_activity, SYS_BACKEND_PID(), SYS_CANCEL_BACKEND()); information_schema works as in PostgreSQL. ' +
  'There is no pg_sleep (use sys_sleep). By default an empty string is stored as NULL, as in Oracle.';

exports.activate = (api) => {
  // From here on Studio can save, test and query KingbaseES connections and
  // show their tables. Removed again when the extension is disabled.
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
  });
  // The form's schema picker. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('kingbase:list-schemas', async (_event, conn) => {
    try {
      return { ok: true, items: await listSchemas(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('KingbaseES connections are available');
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
    } else if (c === "'" || c === '"') {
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
  if (words.includes('LIMIT') || words.includes('FETCH') || words.includes('OFFSET') || words.includes('ROWNUM')) {
    return sql;
  }
  // A trailing line comment would swallow the LIMIT, hence the new line.
  return `${body}\nLIMIT ${n}`;
}

// For the extension's own tests.
exports.internals = {
  descriptor,
  toConfig,
  setupOf,
  quoteIdent,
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
  studioPaging,
  columnsSql,
  keysSql,
  schemaFilter,
  closeAllClients,
  clients,
  SYSTEM_SCHEMAS,
  DEFAULT_USER,
  DEFAULT_PORT,
  DEFAULT_DATABASE,
  setDriver: (fake) => {
    driver = fake;
  },
};
