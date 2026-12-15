// Main-process half of the Materialize extension: how Studio reaches a
// Materialize region (Materialize Cloud, self-managed or the local emulator).
//
// Materialize speaks the PostgreSQL wire protocol, so queries go through
// node-postgres (`pg`), a pure-JavaScript driver. It is bundled into
// vendor/pg.js, so the extension has no native parts and installs as it is.
// `.build/` holds what rebuilds that file.
//
// A saved connection looks like:
//   { type: 'materialize', name, host, port, database, schema, cluster,
//     username, password, sslmode }
//
// sslmode is one of disable, require, verify-ca, verify-full (as libpq).
// Materialize Cloud needs TLS (require or stricter) and an app password;
// the emulator (materialize/materialized) takes the user `materialize`
// with no password and no TLS.

const DEFAULT_PORT = 6875;
const DEFAULT_DATABASE = 'materialize';
const DEFAULT_SCHEMA = 'public';
const DEFAULT_CLUSTER = 'quickstart';
const SSL_MODES = ['disable', 'require', 'verify-ca', 'verify-full'];
const CLIENT_IDLE_MS = 5 * 60 * 1000;

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'materialize',
  displayName: 'Materialize',
  aliases: ['mz'],
  capabilities: { dbt: true },
  sql: { rules: { quote: 'double', folding: 'lower', limit: 'limit' } },
  lineageDialect: 'materialize',
};

const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const sslModeOf = (conn) => (SSL_MODES.includes(conn.sslmode) ? conn.sslmode : 'disable');
const databaseOf = (conn) => String(conn.database || '').trim() || DEFAULT_DATABASE;
const schemaOf = (conn) => String(conn.schema || '').trim() || DEFAULT_SCHEMA;
const clusterOf = (conn) => String(conn.cluster || '').trim() || DEFAULT_CLUSTER;
const isTemplated = (value) => typeof value === 'string' && value.includes('{{');

// ------------------------------------------------------------------ dbt

// Studio sets db-password-<name> only when a password is stored, and dbt
// stops on an env_var that is not set, so the password reference gets an
// empty default: {{ env_var("db-password-x", "") }}. The emulator's user
// `materialize` has no password.
const withEmptyDefault = (ref) =>
  typeof ref === 'string' ? ref.replace(/^\{\{\s*env_var\((["'])([^"']+)\1\)\s*\}\}$/, '{{ env_var("$2", "") }}') : ref;

// The adapter `dbt-materialize` (type `materialize`), maintained by
// Materialize. It runs on the v1 (Python) engine; the v2 (Rust) engine has
// no Materialize adapter.
const dbtSupport = {
  adapterType: 'materialize',
  adapterPackage: 'dbt-materialize',
  toProfileOutput: (conn, refs) => ({
    type: 'materialize',
    host: conn.host,
    port: portOf(conn),
    user: refs.env('user'),
    pass: withEmptyDefault(refs.env('password')),
    dbname: databaseOf(conn),
    schema: schemaOf(conn),
    cluster: clusterOf(conn),
    sslmode: sslModeOf(conn),
    threads: 4,
  }),
  // For a dbt project that is cloned or imported: the connection settings
  // of its profiles.yml. Secrets are asked for.
  fromProfileOutput: (output) => {
    const result = {
      host: output.host,
      port: Number(output.port) || DEFAULT_PORT,
      database: output.dbname || output.database || DEFAULT_DATABASE,
      schema: output.schema || DEFAULT_SCHEMA,
      cluster: output.cluster || DEFAULT_CLUSTER,
      sslmode: SSL_MODES.includes(output.sslmode) ? output.sslmode : 'require',
    };
    if (output.user && !isTemplated(output.user)) result.username = output.user;
    return result;
  },
};

// ------------------------------------------------------------- Rosetta

// Materialize takes the PostgreSQL JDBC driver (org.postgresql). The user
// name and password are not in the URL: Studio writes them to main.conf as
// `${db-user-<name>}` and `${db-password-<name>}`.
const rosettaSupport = {
  toJdbcUrl: (conn) => {
    const properties = [`sslmode=${sslModeOf(conn)}`];
    properties.push(`options=${encodeURIComponent(`--cluster=${clusterOf(conn)}`)}`);
    if (conn.schema) properties.push(`currentSchema=${encodeURIComponent(schemaOf(conn))}`);
    return `jdbc:postgresql://${conn.host}:${portOf(conn)}/${encodeURIComponent(databaseOf(conn))}?${properties.join('&')}`;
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

// The pg client settings of a saved connection. The cluster and search path
// are startup options, so every statement runs on the chosen cluster.
const toConfig = (conn) => ({
  host: String(conn.host || '').trim(),
  port: portOf(conn),
  user: conn.username || '',
  password: conn.password || '',
  database: databaseOf(conn),
  ssl: sslOf(conn),
  options: `--cluster=${clusterOf(conn)} --search_path=${schemaOf(conn)}`,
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

const messageOf = (error) => {
  if (!error) return 'Unknown error';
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

// Dates, timestamps and big numbers come back as the text Materialize sent,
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

const validate = async (conn) => {
  if (!conn.host || !String(conn.host).trim()) throw new Error('Host is required');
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
  if (/\s/.test(clusterOf(conn))) throw new Error('The cluster name cannot contain spaces');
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
          await other.query('SELECT pg_cancel_backend($1)', [client.processID]);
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

// Tables, views, materialized views and sources of the connection's
// database, from Materialize's own catalog (mz_catalog).
const COLUMNS_SQL = `
SELECT s.name AS schema_name,
       o.name AS table_name,
       o.type AS object_type,
       c.name AS column_name,
       c.position,
       c.type AS type_name,
       c.nullable
  FROM mz_catalog.mz_objects AS o
  JOIN mz_catalog.mz_schemas AS s ON s.id = o.schema_id
  JOIN mz_catalog.mz_databases AS d ON d.id = s.database_id
  JOIN mz_catalog.mz_columns AS c ON c.id = o.id
 WHERE d.name = current_database()
   AND o.type IN ('table', 'view', 'materialized-view', 'source')
 ORDER BY s.name, o.name, c.position`;

const extractSchema = async (conn) => {
  const handle = acquire(conn);
  try {
    const client = await handle.client;
    const result = await client.query(COLUMNS_SQL);
    const tables = new Map();
    (result.rows || []).forEach((row) => {
      const key = `${row.schema_name}.${row.table_name}`;
      if (!tables.has(key)) {
        tables.set(key, {
          name: row.table_name,
          // Views and materialized views show as views; tables and sources
          // (rows that arrive from outside) as tables.
          type: /view/.test(row.object_type) ? 'VIEW' : 'TABLE',
          schema: row.schema_name,
          columns: [],
        });
      }
      tables.get(key).columns.push({
        name: row.column_name,
        typeName: row.type_name,
        ordinalPosition: Number(row.position),
        primaryKeySequenceId: 0,
        columnDisplaySize: 0,
        scale: 0,
        precision: 0,
        columnProperties: [],
        autoincrement: false,
        // Materialize has no primary or foreign key constraints.
        primaryKey: false,
        nullable: row.nullable === true,
        foreignKeys: [],
      });
    });
    return { tables: Array.from(tables.values()) };
  } catch (error) {
    throw new Error(messageOf(error));
  } finally {
    handle.release();
  }
};

// The clusters of a region, for the form's cluster picker.
const listClusters = async (conn) => {
  await validate(conn);
  let client = null;
  try {
    client = await connectNew({ ...toConfig(conn), options: undefined });
    const result = await client.query("SELECT name FROM mz_catalog.mz_clusters WHERE name NOT LIKE 'mz\\_%' ORDER BY name");
    return result.rows.map((row) => row.name);
  } catch (error) {
    throw new Error(messageOf(error));
  } finally {
    if (client) client.end().catch(() => {});
  }
};

const sameTarget = (a, b) =>
  String(a.host || '').toLowerCase() === String(b.host || '').toLowerCase() &&
  portOf(a) === portOf(b) &&
  databaseOf(a) === databaseOf(b);

const nameHint = (conn) => (conn.database && conn.database !== DEFAULT_DATABASE ? conn.database : conn.host || conn.name);

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to Materialize, a streaming database with a PostgreSQL-compatible SQL dialect. ' +
  'Quote identifiers with double quotes; unquoted names fold to lower case. Limit rows with LIMIT n OFFSET m. ' +
  'Results of views stay up to date as data changes: prefer CREATE MATERIALIZED VIEW (or an INDEX on a view) for results that are read often. ' +
  'Work runs on a cluster (SET cluster = name; SHOW clusters). Use mz_now() rather than now() in filters of materialized views. ' +
  'Materialize has no primary or foreign key constraints, no stored procedures and no UPDATE/DELETE on sources.';

exports.activate = (api) => {
  // From here on Studio can save, test and query Materialize connections,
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
  // The form's cluster picker. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('materialize:list-clusters', async (_event, conn) => {
    try {
      return { ok: true, items: await listClusters(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('Materialize connections are available');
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
  listClusters,
  sameTarget,
  nameHint,
  agentHint,
  uniqueNames,
  toCell,
  withEmptyDefault,
  studioPaging,
  closeAllClients,
  clients,
  setDriver: (fake) => {
    driver = fake;
  },
};
