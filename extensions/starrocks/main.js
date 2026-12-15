// Main-process half of the StarRocks extension: how Studio reaches a
// StarRocks cluster (self-managed, the allin1 container, or CelerData).
//
// StarRocks speaks the MySQL protocol on its FE query port (9030), so
// queries go through mysql2, a pure-JavaScript MySQL driver. It is bundled
// into vendor/mysql2.js, so the extension has no native parts and installs
// as it is. `.build/` holds what rebuilds that file.
//
// A saved connection looks like:
//   { type: 'starrocks', name, host, port, username, password, catalog,
//     database, ssl, trustServerCertificate }
//
// `catalog` is the StarRocks catalog: default_catalog holds StarRocks' own
// tables; an external catalog (Hive, Iceberg, JDBC, ...) is reached as
// <catalog>.<database>, the form StarRocks documents for MySQL clients.
// StarRocks has no schemas inside a database: dbt's `schema` is the database.

const DEFAULT_PORT = 9030;
const DEFAULT_USER = 'root';
const DEFAULT_CATALOG = 'default_catalog';
const CLIENT_IDLE_MS = 5 * 60 * 1000;
// Databases StarRocks keeps for itself; not shown in the Data tree or the
// database picker.
const SYSTEM_DATABASES = ['information_schema', '_statistics_', 'sys', '__internal_schema', 'mysql'];

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'starrocks',
  displayName: 'StarRocks',
  aliases: ['sr'],
  capabilities: { dbt: true },
  sql: { rules: { quote: 'backtick', folding: 'none', limit: 'limit' } },
  lineageDialect: 'starrocks',
};

const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const catalogOf = (conn) => String(conn.catalog || '').trim() || DEFAULT_CATALOG;
const databaseOf = (conn) => String(conn.database || '').trim();
const isDefaultCatalog = (conn) => catalogOf(conn) === DEFAULT_CATALOG;
const isTemplated = (value) => typeof value === 'string' && value.includes('{{');
// Studio sets db-password-<name> before a dbt command only when the keystore
// holds a password, and a local server's root user often has none. dbt
// stops on an env_var that is not set, so the password reference gets an
// empty default: {{ env_var("db-password-x", "") }}.
const withEmptyDefault = (ref) =>
  typeof ref === 'string' ? ref.replace(/^\{\{\s*env_var\((["'])([^"']+)\1\)\s*\}\}$/, '{{ env_var("$2", "") }}') : ref;
const quoteName = (name) => `\`${String(name).replace(/`/g, '``')}\``;

// The database as the MySQL handshake takes it: <catalog>.<database> for an
// external catalog, the plain name in default_catalog.
const handshakeDatabase = (conn) => {
  const database = databaseOf(conn);
  if (!database) return undefined;
  return isDefaultCatalog(conn) ? database : `${catalogOf(conn)}.${database}`;
};

// ------------------------------------------------------------------ dbt

// The adapter `dbt-starrocks` (type `starrocks`), maintained by StarRocks.
// It connects as `<catalog>.<schema>`, so `schema` is the database and
// `catalog` is passed as it is. It runs on the v1 (Python) engine; the v2
// (Rust) engine has no StarRocks adapter.
const dbtSupport = {
  adapterType: 'starrocks',
  adapterPackage: 'dbt-starrocks',
  toProfileOutput: (conn, refs) => {
    const output = {
      type: 'starrocks',
      host: conn.host,
      port: portOf(conn),
      username: refs.env('user'),
      password: withEmptyDefault(refs.env('password')),
      catalog: catalogOf(conn),
      schema: databaseOf(conn),
      threads: 4,
    };
    // Unset, mysql-connector-python encrypts when the server offers TLS but
    // checks nothing. With TLS on and the certificate trusted, nothing more
    // is needed; otherwise ask it to check the certificate and host name.
    if (conn.ssl && !conn.trustServerCertificate) {
      output.ssl_verify_cert = true;
      output.ssl_verify_identity = true;
    }
    return output;
  },
  // For a dbt project that is cloned or imported: the connection settings
  // of its profiles.yml. Secrets are asked for.
  fromProfileOutput: (output) => {
    const result = {
      host: output.host,
      port: Number(output.port) || DEFAULT_PORT,
      catalog: output.catalog || DEFAULT_CATALOG,
      database: output.schema || output.database || '',
      ssl: Boolean(output.ssl_verify_cert || output.ssl_ca),
      trustServerCertificate: false,
    };
    if (output.username && !isTemplated(output.username)) result.username = output.username;
    return result;
  },
};

// ------------------------------------------------------------- Rosetta

// StarRocks documents the MySQL JDBC driver (com.mysql.cj.jdbc.Driver). An
// external catalog goes into the URL's database part as <catalog>.<db>. The
// user name and password are not in the URL: Studio writes them to
// main.conf as `${db-user-<name>}` and `${db-password-<name>}`.
const rosettaSupport = {
  toJdbcUrl: (conn) => {
    const database = handshakeDatabase(conn) || '';
    let sslMode = 'DISABLED';
    if (conn.ssl) sslMode = conn.trustServerCertificate ? 'REQUIRED' : 'VERIFY_IDENTITY';
    return `jdbc:mysql://${conn.host}:${portOf(conn)}/${encodeURIComponent(database)}?sslMode=${sslMode}`;
  },
};

// ------------------------------------------------------------ the driver

let driver = null;
const loadDriver = () => {
  if (!driver) driver = require('./vendor/mysql2.js');
  return driver;
};

// The mysql2 settings of a saved connection. Dates, times, decimals and
// 64-bit integers come back as the text StarRocks sent, so nothing is
// shifted into the computer's time zone or rounded.
const toConfig = (conn) => ({
  host: String(conn.host || '').trim(),
  port: portOf(conn),
  user: conn.username || '',
  password: conn.password || '',
  database: handshakeDatabase(conn),
  ssl: conn.ssl ? { rejectUnauthorized: !conn.trustServerCertificate } : undefined,
  multipleStatements: true,
  dateStrings: true,
  supportBigNumbers: true,
  bigNumberStrings: true,
  decimalNumbers: false,
  connectTimeout: 30000,
});

const connectNew = (config) =>
  new Promise((resolve, reject) => {
    const connection = loadDriver().createConnection(config);
    connection.connect((error) => {
      if (error) {
        connection.destroy();
        reject(error);
      } else resolve(connection);
    });
    // A connection the server drops later must not stop Studio; the
    // connection is simply not reused (see acquire).
    connection.on('error', () => {});
  });

const run = (connection, options) =>
  new Promise((resolve, reject) => {
    connection.query(options, (error, rows, fields) => (error ? reject(error) : resolve({ rows, fields })));
  });

const closeConnection = (connection) =>
  new Promise((resolve) => {
    try {
      connection.end(() => resolve());
    } catch {
      resolve();
    }
  });

// One connection per distinct connection settings, reused for queries; a
// connection unused for five minutes is closed. Queries on one connection
// run one after the other, as in the mysql client.
const clients = new Map();
let sweeper = null;

const closeClient = async (key) => {
  const entry = clients.get(key);
  if (!entry) return;
  clients.delete(key);
  try {
    await closeConnection(await entry.client);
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

const acquire = (conn) => {
  const config = toConfig(conn);
  const key = JSON.stringify(config);
  let entry = clients.get(key);
  if (!entry) {
    entry = { client: connectNew(config), active: 0, lastUsed: Date.now(), config };
    clients.set(key, entry);
    entry.client
      .then((client) => {
        // A connection the server closed (idle timeout, FE restart) is not
        // reused; the next query opens a new one.
        const forget = () => {
          if (clients.get(key) === entry) clients.delete(key);
        };
        client.on('error', forget);
        client.on('end', forget);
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
  return error.sqlMessage || error.message || String(error);
};

// A value as the result grid can show it.
const toCell = (value) => {
  if (Buffer.isBuffer(value)) return `0x${value.toString('hex').toUpperCase()}`;
  if (value instanceof Date) return value.toISOString();
  if (value !== null && typeof value === 'object') return JSON.stringify(value);
  return value;
};

// Column names for a row object: SQL allows repeated ones (SELECT 1, 1).
const uniqueNames = (fields) => {
  const seen = new Map();
  return fields.map((field, index) => {
    const base = field && field.name ? field.name : `column${index + 1}`;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
};

// Several statements in one run give mysql2 a list of results (and a list
// of field lists); the grid shows the last one.
const lastResult = (rows, fields) => {
  const several = Array.isArray(fields) && fields.length > 0 && (fields[0] === undefined || Array.isArray(fields[0]));
  if (!several) return { rows, fields };
  const last = rows.length - 1;
  return { rows: rows[last], fields: fields[last] };
};

// ----------------------------------------------------- what Studio calls

// Host, port and user: enough to reach the server (the database picker).
const validateServer = async (conn) => {
  if (!conn.host || !String(conn.host).trim()) throw new Error('Host is required');
  if (conn.port !== undefined && conn.port !== '' && conn.port !== null) {
    const port = Number(conn.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Port must be a number between 1 and 65535');
    }
  }
  if (!conn.username || !String(conn.username).trim()) throw new Error('User is required');
  if (/[\s.`]/.test(catalogOf(conn))) throw new Error('The catalog name cannot contain spaces, dots or backticks');
};

// A saved connection also names its database: dbt builds models there.
const validate = async (conn) => {
  await validateServer(conn);
  if (!databaseOf(conn)) throw new Error('Database is required');
};

// The test opens its own connection, so new settings are really tried.
const test = async (conn) => {
  await validate(conn);
  let client = null;
  try {
    client = await connectNew(toConfig(conn));
    const { rows } = await run(client, { sql: 'SELECT 1 AS ok' });
    return Boolean(rows && rows[0] && Number(rows[0].ok) === 1);
  } catch (error) {
    throw new Error(messageOf(error));
  } finally {
    if (client) await closeConnection(client);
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
      // QUERY, as the mysql client does on Ctrl+C. The first connection
      // stays open for the next statement.
      ctx.onCancelable(async () => {
        cancelled = true;
        let other = null;
        try {
          other = await connectNew({ ...handle.config, database: undefined });
          await run(other, { sql: `KILL QUERY ${Number(client.threadId)}` });
        } catch {
          // The statement may already have finished.
        } finally {
          if (other) closeConnection(other);
        }
      });
    }
    const answer = await run(client, { sql, rowsAsArray: true });
    const last = lastResult(answer.rows, answer.fields);
    if (!Array.isArray(last.fields) || !last.fields.length) {
      const header = last.rows || {};
      return { success: true, data: [], fields: [], rowCount: Number(header.affectedRows) || 0 };
    }
    const names = uniqueNames(last.fields);
    const data = (last.rows || []).map((row) =>
      Object.fromEntries(names.map((name, index) => [name, toCell(row[index])])),
    );
    return {
      success: true,
      data,
      fields: names.map((name, index) => ({ name, type: last.fields[index].columnType })),
      rowCount: data.length,
    };
  } catch (error) {
    return { success: false, error: cancelled ? 'Query cancelled' : messageOf(error) };
  } finally {
    if (handle) handle.release();
  }
};

// Readable type names: COLUMN_TYPE as StarRocks reports it, without the
// display widths MySQL clients add to integers (int(11) is just int).
const typeLabel = (row) => {
  const columnType = String(row.COLUMN_TYPE || row.DATA_TYPE || '');
  return columnType.replace(/^(tinyint|smallint|int|bigint|largeint)\(\d+\)/i, '$1').replace(/,\s+/g, ',');
};

// The tables of the catalog's user databases (default_catalog), or of the
// connection's database (an external catalog, where listing every table of
// a large metastore would take minutes), from information_schema.
const extractSchema = async (conn) => {
  const handle = acquire(conn);
  try {
    const client = await handle.client;
    const infoSchema = `${quoteName(catalogOf(conn))}.information_schema`;
    const scope = isDefaultCatalog(conn)
      ? { where: `TABLE_SCHEMA NOT IN (${SYSTEM_DATABASES.map(() => '?').join(', ')})`, values: SYSTEM_DATABASES }
      : { where: 'TABLE_SCHEMA = ?', values: [databaseOf(conn)] };
    const tableRows = (
      await run(client, {
        sql: `SELECT TABLE_SCHEMA, TABLE_NAME, TABLE_TYPE FROM ${infoSchema}.tables WHERE ${scope.where}`,
        values: scope.values,
      })
    ).rows;
    const columnRows = (
      await run(client, {
        sql: `SELECT TABLE_SCHEMA, TABLE_NAME, COLUMN_NAME, ORDINAL_POSITION, DATA_TYPE, COLUMN_TYPE, IS_NULLABLE,
                     COLUMN_KEY, NUMERIC_PRECISION, NUMERIC_SCALE, CHARACTER_MAXIMUM_LENGTH
                FROM ${infoSchema}.columns
               WHERE ${scope.where}
               ORDER BY TABLE_SCHEMA, TABLE_NAME, ORDINAL_POSITION`,
        values: scope.values,
      })
    ).rows;
    const kinds = new Map(tableRows.map((row) => [`${row.TABLE_SCHEMA}.${row.TABLE_NAME}`, row.TABLE_TYPE]));
    const tables = new Map();
    columnRows.forEach((row) => {
      const key = `${row.TABLE_SCHEMA}.${row.TABLE_NAME}`;
      if (!tables.has(key)) {
        tables.set(key, {
          name: row.TABLE_NAME,
          // Views and materialized views show as views.
          type: /VIEW/i.test(kinds.get(key) || '') ? 'VIEW' : 'TABLE',
          schema: row.TABLE_SCHEMA,
          columns: [],
          keys: 0,
        });
      }
      const table = tables.get(key);
      // PRI is the key of a primary key table, UNI of a unique key table:
      // one row per key, so they act as the primary key. DUP and AGG keys
      // only sort the data and are not shown as keys.
      const isKey = row.COLUMN_KEY === 'PRI' || row.COLUMN_KEY === 'UNI';
      if (isKey) table.keys += 1;
      table.columns.push({
        name: row.COLUMN_NAME,
        typeName: typeLabel(row),
        ordinalPosition: Number(row.ORDINAL_POSITION),
        primaryKeySequenceId: isKey ? table.keys : 0,
        columnDisplaySize: Number(row.CHARACTER_MAXIMUM_LENGTH || row.NUMERIC_PRECISION) || 0,
        scale: Number(row.NUMERIC_SCALE) || 0,
        precision: Number(row.NUMERIC_PRECISION) || 0,
        columnProperties: [],
        autoincrement: false,
        primaryKey: isKey,
        nullable: row.IS_NULLABLE === 'YES',
        // StarRocks has no foreign key constraints that information_schema
        // reports.
        foreignKeys: [],
      });
    });
    return {
      tables: Array.from(tables.values()).map(({ keys, ...table }) => table),
    };
  } catch (error) {
    throw new Error(messageOf(error));
  } finally {
    handle.release();
  }
};

// The databases of the connection's catalog, for the form's database
// picker. It needs no database yet.
const listDatabases = async (conn) => {
  await validateServer(conn);
  let client = null;
  try {
    client = await connectNew({ ...toConfig(conn), database: undefined });
    const { rows } = await run(client, { sql: `SHOW DATABASES FROM ${quoteName(catalogOf(conn))}`, rowsAsArray: true });
    return rows.map((row) => String(row[0])).filter((name) => !SYSTEM_DATABASES.includes(name)).sort();
  } catch (error) {
    throw new Error(messageOf(error));
  } finally {
    if (client) await closeConnection(client);
  }
};

const sameTarget = (a, b) =>
  String(a.host || '').toLowerCase() === String(b.host || '').toLowerCase() &&
  portOf(a) === portOf(b) &&
  catalogOf(a) === catalogOf(b) &&
  databaseOf(a) === databaseOf(b);

const nameHint = (conn) => databaseOf(conn) || conn.host || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to StarRocks, an MPP analytical database with a MySQL-compatible SQL dialect. ' +
  'Quote identifiers with backticks; names are case sensitive for tables and case insensitive for columns. Limit rows with LIMIT n OFFSET m. ' +
  'There are no schemas inside a database: address objects as database.table, or catalog.database.table for external catalogs (SHOW CATALOGS; SET CATALOG name). ' +
  'Tables have a key model: DUPLICATE KEY (default, keeps every row), AGGREGATE KEY, UNIQUE KEY or PRIMARY KEY (upserts by key; UPDATE and DELETE work on primary key tables), ' +
  'and need DISTRIBUTED BY HASH(col) and, on a single-node cluster, PROPERTIES ("replication_num" = "1"). ' +
  'Use CREATE MATERIALIZED VIEW ... REFRESH ASYNC for precomputed results, INSERT INTO ... SELECT or INSERT OVERWRITE to load data, and FILES() to read files. ' +
  'There are no foreign keys, stored procedures or transactions across statements. Date functions follow MySQL (DATE_FORMAT, DATE_TRUNC, DATE_ADD).';

exports.activate = (api) => {
  // From here on Studio can save, test and query StarRocks connections,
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
  // The form's database picker. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('starrocks:list-databases', async (_event, conn) => {
    try {
      return { ok: true, items: await listDatabases(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('StarRocks connections are available');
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
    } else if (c === '#') {
      // MySQL's other line comment.
      const end = sql.indexOf('\n', i);
      i = end < 0 ? sql.length : end;
    } else if (c === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end < 0 ? sql.length : end + 2;
    } else if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === '\\' && c !== '`') {
          // MySQL strings escape with a backslash too.
          j += 2;
          continue;
        }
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
  validateServer,
  test,
  query,
  extractSchema,
  listDatabases,
  sameTarget,
  nameHint,
  agentHint,
  uniqueNames,
  lastResult,
  typeLabel,
  toCell,
  withEmptyDefault,
  studioPaging,
  closeAllClients,
  clients,
  SYSTEM_DATABASES,
  setDriver: (fake) => {
    driver = fake;
  },
};
