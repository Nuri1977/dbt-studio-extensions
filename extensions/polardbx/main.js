// Main-process half of the PolarDB-X extension: how Studio reaches
// PolarDB-X, the distributed MySQL-compatible database (the open-source
// release in Docker or Kubernetes, or the managed service).
//
// PolarDB-X speaks the MySQL protocol, so queries go through mysql2, a
// pure-JavaScript MySQL driver. It is bundled into vendor/mysql2.js, so the
// extension has no native parts and installs as it is. `.build/` holds
// what rebuilds that file.
//
// A saved connection looks like:
//   { type: 'polardbx', name, host, port, username, password, database,
//     ssl, trustServerCertificate }
//
// PolarDB-X has no schemas inside a database: dbt's `schema` is the
// database. Each database is in AUTO mode (MySQL partitioning syntax:
// PARTITION BY KEY / HASH / RANGE / LIST, BROADCAST and SINGLE tables,
// table groups) or in the older DRDS mode (DBPARTITION BY / TBPARTITION
// BY). The Data tree shows how each table is spread.

const fs = require('fs');
const path = require('path');

// 3306 on the managed service and with the Kubernetes operator; the
// all-in-one Docker image (polardbx/polardb-x) listens on 8527.
const DEFAULT_PORT = 3306;
const CLIENT_IDLE_MS = 5 * 60 * 1000;
// At most this many views get their columns read (one DESC each).
const MAX_VIEW_COLUMNS = 200;
// Databases PolarDB-X keeps for itself; not shown in the Data tree or the
// database picker. `polardbx` and `__cdc__` are hidden from SHOW DATABASES
// but can be used.
const SYSTEM_DATABASE_NAMES = ['information_schema', 'performance_schema', 'mysql', 'sys', 'polardbx', '__cdc__', 'metadb'];
const SYSTEM_DATABASES = Array.from(new Set(SYSTEM_DATABASE_NAMES.flatMap((n) => [n, n.toUpperCase()])));
const isSystemDatabase = (name) => SYSTEM_DATABASE_NAMES.includes(String(name).toLowerCase());

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'polardbx',
  displayName: 'PolarDB-X',
  aliases: ['polardb-x', 'polardb_x', 'polardbx2'],
  capabilities: { dbt: true },
  sql: { rules: { quote: 'backtick', folding: 'none', limit: 'limit' } },
  lineageDialect: 'mysql',
};

const text = (value) => String(value == null ? '' : value).trim();
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const databaseOf = (conn) => text(conn.database);
const isTemplated = (value) => typeof value === 'string' && value.includes('{{');
const quoteName = (name) => `\`${String(name).replace(/`/g, '``')}\``;
// Studio sets db-password-<name> before a dbt command only when the keystore
// holds a password. dbt stops on an env_var that is not set, so the
// password reference gets an empty default: {{ env_var("db-password-x", "") }}.
const withEmptyDefault = (ref) =>
  typeof ref === 'string' ? ref.replace(/^\{\{\s*env_var\((["'])([^"']+)\1\)\s*\}\}$/, '{{ env_var("$2", "") }}') : ref;

// ------------------------------------------------------------------ dbt

// The adapter `dbt-mysql` (type `mysql`). Its profile takes server, port,
// username, password and schema; dbt's schema is the database. PolarDB-X
// needs the project macros below for views, some tables and incremental
// models.
const dbtSupport = {
  adapterType: 'mysql',
  adapterPackage: 'dbt-mysql',
  toProfileOutput: (conn, refs) => ({
    type: 'mysql',
    server: text(conn.host),
    port: portOf(conn),
    username: refs.env('user'),
    password: withEmptyDefault(refs.env('password')),
    schema: databaseOf(conn),
    ssl_disabled: !conn.ssl,
    threads: 4,
  }),
  // For a dbt project that is cloned or imported: the connection settings
  // of its profiles.yml. Secrets are asked for.
  fromProfileOutput: (output) => {
    const user = output.username || output.user || output.UID;
    const result = {
      host: output.server || output.host,
      port: Number(output.port) || DEFAULT_PORT,
      database: output.schema || output.database || '',
      ssl: output.ssl_disabled === false || output.ssl_disabled === 'false',
      trustServerCertificate: false,
    };
    if (user && !isTemplated(user)) result.username = user;
    return result;
  },
};

// ------------------------------------------- dbt: the project's macros

// dbt-mysql needs three fixes on PolarDB-X, all in one file that a dbt
// project on a PolarDB-X connection gets as macros/polardbx_dbt_fixes.sql
// (the same file is in this extension's dbt-macros/ folder):
// - views: PolarDB-X cannot RENAME TABLE a view, so a view is written in
//   place with CREATE OR REPLACE VIEW;
// - tables: CREATE TABLE ... AS SELECT with COUNT() and GROUP BY fails on
//   some builds, so the model's query goes in a derived table;
// - incremental models: PolarDB-X has no temporary tables, so new rows go
//   to an ordinary <model>__dbt_tmp table that is dropped after the run.
const MACRO_FILE = 'polardbx_dbt_fixes.sql';
const MACRO_PATH = path.join('macros', MACRO_FILE);
let macroText = null;
const dbtMacro = () => {
  if (macroText === null) macroText = fs.readFileSync(path.join(__dirname, 'dbt-macros', MACRO_FILE), 'utf8');
  return macroText;
};

const readText = async (file) => {
  try {
    return await fs.promises.readFile(file, 'utf8');
  } catch {
    return null;
  }
};

// Writes the macros into a dbt project on a PolarDB-X connection, and takes
// them out again (only an unchanged copy) when the project moves to another
// connection. A file of the same name that the user wrote or changed is
// left as it is.
const keepDbtMacro = async (project, connection) => {
  if (!project || !project.path) return;
  const file = path.join(project.path, MACRO_PATH);
  const current = await readText(file);
  if (connection && connection.type === descriptor.type) {
    if (current !== null) return;
    await fs.promises.mkdir(path.dirname(file), { recursive: true });
    await fs.promises.writeFile(file, dbtMacro(), 'utf8');
  } else if (current === dbtMacro()) {
    await fs.promises.unlink(file);
  }
};

// Takes part in the dbt extension's project steps (Studio's
// addProjectParticipant): when a project's connection is set or replaced.
const makeDbtParticipant = (log) => ({
  connectionChanged: async (project, connection) => {
    try {
      await keepDbtMacro(project, connection);
    } catch (error) {
      if (log) log.warn(`Could not write ${MACRO_PATH}: ${(error && error.message) || error}`);
    }
  },
});

// ------------------------------------------------------------- Rosetta

// MySQL Connector/J (com.mysql.cj.jdbc.Driver), which PolarDB-X supports.
const rosettaSupport = {
  toJdbcUrl: (conn) => {
    let sslMode = 'DISABLED';
    if (conn.ssl) sslMode = conn.trustServerCertificate ? 'REQUIRED' : 'VERIFY_IDENTITY';
    return `jdbc:mysql://${text(conn.host)}:${portOf(conn)}/${encodeURIComponent(databaseOf(conn))}?sslMode=${sslMode}`;
  },
};

// ------------------------------------------------------------ the driver

let driver = null;
const loadDriver = () => {
  if (!driver) driver = require('./vendor/mysql2.js');
  return driver;
};

// The mysql2 settings of a saved connection. Dates, times, decimals and
// 64-bit integers come back as the text PolarDB-X sent, so nothing is
// shifted into the computer's time zone or rounded. Several statements in
// one run are split here and sent one by one: PolarDB-X answers a
// multi-statement packet with packets out of order.
const toConfig = (conn) => ({
  host: text(conn.host),
  port: portOf(conn),
  user: conn.username || '',
  password: conn.password || '',
  database: databaseOf(conn) || undefined,
  ssl: conn.ssl ? { rejectUnauthorized: !conn.trustServerCertificate } : undefined,
  multipleStatements: false,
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

// ------------------------------------------------- splitting statements

// Walks `sql` outside strings, quoted names and comments, calling
// onChar(c, i, depth) for each character there. Returns nothing.
function scan(sql, onChar) {
  let depth = 0;
  let i = 0;
  while (i < sql.length) {
    const c = sql[i];
    if ((c === '-' && sql[i + 1] === '-' && /[\s]/.test(sql[i + 2] || ' ')) || c === '#') {
      const end = sql.indexOf('\n', i);
      i = end < 0 ? sql.length : end;
    } else if (c === '/' && sql[i + 1] === '*') {
      // Optimizer hints (/*+TDDL: ... */) are comments here too.
      const end = sql.indexOf('*/', i + 2);
      i = end < 0 ? sql.length : end + 2;
    } else if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === '\\' && c !== '`') {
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
    } else {
      if (c === '(') depth += 1;
      if (c === ')') depth -= 1;
      onChar(c, i, depth);
      i += 1;
    }
  }
}

// The statements of a run, split at semicolons outside strings, comments
// and parentheses. Empty statements are left out.
function splitStatements(sql) {
  if (typeof sql !== 'string') return [sql];
  const cuts = [];
  scan(sql, (c, i, depth) => {
    if (c === ';' && depth === 0) cuts.push(i);
  });
  const parts = [];
  let start = 0;
  [...cuts, sql.length].forEach((end) => {
    const part = sql.slice(start, end);
    start = end + 1;
    // A part with only comments and blanks is no statement.
    let hasCode = false;
    scan(part, (c) => {
      if (!/\s/.test(c)) hasCode = true;
    });
    if (hasCode) parts.push(withoutLeadingLineComments(part.trim()));
  });
  return parts.length ? parts : [sql];
}

// PolarDB-X refuses some statements after a leading line comment
// ("-- note\nUSE demo": "Unsupported SQL kind: IDENTIFIER"), so line
// comments before a statement are left out. Block comments stay: they may
// be hints (/*+TDDL: ... */).
const LEADING_LINE_COMMENTS = /^(?:(?:--(?:[ \t\r][^\n]*)?|#[^\n]*)(?:\n|$)\s*)+/;
function withoutLeadingLineComments(statement) {
  return statement.replace(LEADING_LINE_COMMENTS, '');
}

// The words of `sql` outside parentheses, strings and comments, upper case.
function topLevelWords(sql) {
  const words = [];
  let word = '';
  let wordDepth = 0;
  let last = -2;
  scan(sql, (c, i, depth) => {
    if (/[A-Za-z0-9_$]/.test(c) && i === last + 1 && word) {
      word += c;
    } else {
      if (word && wordDepth === 0) words.push(word.toUpperCase());
      word = /[A-Za-z_]/.test(c) ? c : '';
      wordDepth = depth;
    }
    last = i;
  });
  if (word && wordDepth === 0) words.push(word.toUpperCase());
  return words;
}

// ----------------------------------------------------- what Studio calls

// Host, port and user: enough to reach the server (the database picker).
const validateServer = async (conn) => {
  if (!conn.host || !text(conn.host)) throw new Error('Host is required');
  if (conn.port !== undefined && conn.port !== '' && conn.port !== null) {
    const port = Number(conn.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Port must be a number between 1 and 65535');
    }
  }
  if (!conn.username || !text(conn.username)) throw new Error('User is required');
};

// A saved connection also names its database: dbt builds models there.
const validate = async (conn) => {
  await validateServer(conn);
  if (!databaseOf(conn)) throw new Error('Database is required');
};

// PolarDB-X prefixes its errors with a trace id, the node and the database:
// "[1cbad8...][10.0.0.5:3306][demo]ERR-CODE: [PXC-4006][ERR_TABLE_NOT_EXIST]
// Table 'x' doesn't exist." Only the message after the codes is kept.
const cleanMessage = (message) =>
  String(message || '')
    .replace(/^(\[[^\]]*\])+\s*/, '')
    .replace(/^ERR-CODE:\s*\[PXC-(\d+)\]\[([A-Z_]+)\]\s*/, '')
    .trim();

// Errors in words a user can act on.
const messageOf = (error) => {
  if (!error) return 'Unknown error';
  if (error.code === 'ECONNREFUSED') return `Nothing answers at ${error.address || 'the host'}:${error.port || ''}. Is PolarDB-X running on this port?`;
  if (error.code === 'ENOTFOUND') return `The host ${error.hostname || ''} was not found`;
  if (error.code === 'PROTOCOL_CONNECTION_LOST') {
    return 'PolarDB-X closed the connection. A compute node that is still starting, or one that ran out of memory, does this.';
  }
  return cleanMessage(error.sqlMessage || error.message) || String(error);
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

// A stopped statement: KILL QUERY gives 1317 on the storage nodes and
// 8002 (ERR_USER_CANCELED, "Query was canceled") on the compute node.
const wasCancelled = (error) =>
  Boolean(error) && (error.errno === 1317 || error.errno === 8002 || /ERR_USER_CANCELED|Query was cancell?ed/i.test(error.message || ''));

const query = async (conn, studioSql, ctx) => {
  const statements = splitStatements(studioPaging(studioSql));
  let cancelled = false;
  let handle = null;
  try {
    handle = acquire(conn);
    const client = await handle.client;
    if (ctx && ctx.onCancelable) {
      // A running statement is stopped from a second connection with KILL
      // QUERY. The first connection stays open for the next statement.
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
    let answer = null;
    for (const sql of statements) {
      if (cancelled) break;
      answer = await run(client, { sql, rowsAsArray: true });
    }
    // KILL QUERY during SLEEP() ends it with a result and no error, as in
    // MySQL; a stopped statement still reads as cancelled.
    if (cancelled) return { success: false, error: 'Query cancelled' };
    if (!Array.isArray(answer.fields) || !answer.fields.length) {
      const header = answer.rows || {};
      return { success: true, data: [], fields: [], rowCount: Number(header.affectedRows) || 0 };
    }
    const names = uniqueNames(answer.fields);
    const data = (answer.rows || []).map((row) =>
      Object.fromEntries(names.map((name, index) => [name, toCell(row[index])])),
    );
    return {
      success: true,
      data,
      fields: names.map((name, index) => ({ name, type: answer.fields[index].columnType })),
      rowCount: data.length,
    };
  } catch (error) {
    return { success: false, error: cancelled || wasCancelled(error) ? 'Query cancelled' : messageOf(error) };
  } finally {
    if (handle) handle.release();
  }
};

// Readable type names, without the display widths MySQL adds to integers
// (int(11) is just int).
const typeLabel = (row) => {
  const columnType = String(row.COLUMN_TYPE || row.DATA_TYPE || row.Type || '');
  return columnType.replace(/^(tinyint|smallint|mediumint|int|integer|bigint)\(\d+\)/i, '$1').replace(/,\s+/g, ',');
};

// ------------------------------------------------- how tables are spread

// "KEY(id)" and the partition count, as one line.
const partitionLine = (method, expression, count, sub) => {
  const shown = String(expression || '') === IMPLICIT_KEY ? 'hidden row id' : expression || '';
  const head = `${String(method || '').toUpperCase()}(${shown})`;
  const parts = Number(count) || 0;
  let line = parts ? `${head}, ${parts} partition${parts === 1 ? '' : 's'}` : head;
  if (sub && sub.method) line += `, subpartitioned by ${String(sub.method).toUpperCase()}(${sub.expression || ''})`;
  return line;
};

// Column names in a partition expression such as `id`, `YEAR(dep_date)` or
// `a,b`.
// A table without a primary key is partitioned by a hidden column.
const IMPLICIT_KEY = '_drds_implicit_id_';
const expressionColumns = (expression) =>
  String(expression || '')
    .split(/[^A-Za-z0-9_$]+/)
    .map((word) => word.toLowerCase())
    .filter(Boolean);

// AUTO-mode tables, from information_schema.PARTITIONS_META: one row per
// partition of each table and of each global index. Gives
// `schema.table` -> { kind, method, expression, partitions, tableGroup }.
const autoLayouts = (rows) => {
  const layouts = new Map();
  rows.forEach((row) => {
    if (row.INDEX_NAME) return;
    const key = `${row.TABLE_SCHEMA}.${row.TABLE_NAME}`;
    let layout = layouts.get(key);
    if (!layout) {
      const type = String(row.TABLE_TYPE || '').toUpperCase();
      let kind = 'partitioned';
      if (type.startsWith('BROADCAST')) kind = 'broadcast';
      else if (type.startsWith('SINGLE')) kind = 'single';
      layout = {
        kind,
        method: row.PART_METHOD,
        expression: row.PART_EXPR,
        partitions: new Set(),
        tableGroup: row.TG_NAME || '',
        sub: row.SUBPART_METHOD ? { method: row.SUBPART_METHOD, expression: row.SUBPART_EXPR } : null,
      };
      layouts.set(key, layout);
    }
    layout.partitions.add(row.PART_NAME);
  });
  layouts.forEach((layout) => {
    layout.partitions = layout.partitions.size;
  });
  return layouts;
};

// DRDS-mode tables, from SHOW RULE in that database: { kind, line }.
const drdsLayout = (row) => {
  if (Number(row.BROADCAST) === 1) return { kind: 'broadcast', keys: [] };
  const db = row.DB_PARTITION_KEY ? `DBPARTITION BY ${String(row.DB_PARTITION_POLICY || '').toUpperCase()}(${row.DB_PARTITION_KEY}), ${row.DB_PARTITION_COUNT} databases` : '';
  const tb =
    row.TB_PARTITION_KEY && Number(row.TB_PARTITION_COUNT) > 1
      ? `TBPARTITION BY ${String(row.TB_PARTITION_POLICY || '').toUpperCase()}(${row.TB_PARTITION_KEY}), ${row.TB_PARTITION_COUNT} tables each`
      : '';
  if (!db && !tb) return { kind: 'single', keys: [] };
  return {
    kind: 'partitioned',
    line: [db, tb].filter(Boolean).join('; '),
    keys: expressionColumns(`${row.DB_PARTITION_KEY || ''},${row.TB_PARTITION_KEY || ''}`),
  };
};

// The column properties the Data tree shows for a column of a PolarDB-X
// table: how the table is spread, and whether this column decides it.
const layoutProperties = ({ mode, layout, column, globalIndexes }) => {
  const properties = [];
  if (mode) properties.push({ key: 'database_mode', value: mode });
  if (layout) {
    properties.push({ key: 'polardbx_table', value: layout.kind });
    if (layout.kind === 'partitioned') {
      const line = layout.line || partitionLine(layout.method, layout.expression, layout.partitions, layout.sub);
      properties.push({ key: 'partition_by', value: line });
      const keys = layout.keys || expressionColumns(layout.expression);
      if (keys.includes(String(column).toLowerCase())) properties.push({ key: 'partition_key', value: 'true' });
    }
    if (layout.tableGroup) properties.push({ key: 'table_group', value: layout.tableGroup });
  }
  const indexes = (globalIndexes || []).filter((gsi) => gsi.columns.includes(String(column).toLowerCase()));
  if (indexes.length) properties.push({ key: 'global_index', value: indexes.map((gsi) => gsi.name).join(', ') });
  return properties;
};

// A query that may not work on every build or for every user: its rows,
// or an empty list.
const optional = async (client, options) => {
  try {
    const { rows } = await run(client, options);
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
};

// The user databases and their modes (auto or drds) from SHOW FULL
// DATABASES; older builds without the MODE column give names only.
const readDatabases = async (client) => {
  const full = await optional(client, { sql: 'SHOW FULL DATABASES' });
  const rows = full.length ? full : await optional(client, { sql: 'SHOW DATABASES' });
  return rows
    .map((row) => {
      const values = Object.values(row);
      return { name: String(row.DATABASE || row.Database || values[0]), mode: String(row.MODE || row.Mode || '').toLowerCase() };
    })
    .filter((db) => !isSystemDatabase(db.name))
    .sort((a, b) => a.name.localeCompare(b.name));
};

// The tables and views of every user database, with primary and foreign
// keys from information_schema, and how each table is spread. It uses its
// own connection: SHOW RULE needs `USE <database>`.
const extractSchema = async (conn) => {
  let client = null;
  try {
    client = await connectNew(toConfig(conn));
    const databases = await readDatabases(client);
    const modes = new Map(databases.map((db) => [db.name, db.mode]));
    const names = databases.map((db) => db.name);
    if (!names.length) return { tables: [] };
    const where = `TABLE_SCHEMA IN (${names.map(() => '?').join(', ')})`;
    const tableRows = (
      await run(client, {
        sql: `SELECT TABLE_SCHEMA, TABLE_NAME, TABLE_TYPE FROM information_schema.TABLES WHERE ${where}`,
        values: names,
      })
    ).rows;
    // information_schema.TABLES lists no views and COLUMNS has none of
    // their columns: views come from VIEWS, their columns from DESC.
    const viewRows = await optional(client, {
      sql: `SELECT TABLE_SCHEMA, TABLE_NAME FROM information_schema.VIEWS WHERE ${where} ORDER BY TABLE_SCHEMA, TABLE_NAME`,
      values: names,
    });
    const columnRows = (
      await run(client, {
        sql: `SELECT TABLE_SCHEMA, TABLE_NAME, COLUMN_NAME, ORDINAL_POSITION, DATA_TYPE, COLUMN_TYPE, IS_NULLABLE,
                     COLUMN_KEY, EXTRA, NUMERIC_PRECISION, NUMERIC_SCALE, CHARACTER_MAXIMUM_LENGTH
                FROM information_schema.COLUMNS
               WHERE ${where}
               ORDER BY TABLE_SCHEMA, TABLE_NAME, ORDINAL_POSITION`,
        values: names,
      })
    ).rows;
    const keyRows = await optional(client, {
      sql: `SELECT TABLE_SCHEMA, TABLE_NAME, COLUMN_NAME, CONSTRAINT_NAME, ORDINAL_POSITION,
                   REFERENCED_TABLE_SCHEMA, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME
              FROM information_schema.KEY_COLUMN_USAGE
             WHERE ${where} AND (CONSTRAINT_NAME = 'PRIMARY' OR REFERENCED_TABLE_NAME IS NOT NULL)
             ORDER BY TABLE_SCHEMA, TABLE_NAME, CONSTRAINT_NAME, ORDINAL_POSITION`,
      values: names,
    });
    // How the tables are spread: AUTO mode from PARTITIONS_META, DRDS mode
    // from SHOW RULE in each DRDS database.
    const layouts = autoLayouts(
      await optional(client, {
        sql: `SELECT TABLE_SCHEMA, TABLE_NAME, INDEX_NAME, TABLE_TYPE, TG_NAME, PART_METHOD, PART_EXPR, PART_NAME,
                     SUBPART_METHOD, SUBPART_EXPR
                FROM information_schema.PARTITIONS_META WHERE ${where}`,
        values: names,
      }),
    );
    // SHOW RULE (DRDS mode) and SHOW GLOBAL INDEX answer for the current
    // database only, so each database is visited with USE.
    const globalIndexes = new Map();
    for (const db of databases) {
      try {
        await run(client, { sql: `USE ${quoteName(db.name)}` });
      } catch {
        // No rights on that database: its tables show without a layout.
        continue;
      }
      if (db.mode === 'drds') {
        (await optional(client, { sql: 'SHOW RULE' })).forEach((row) => layouts.set(`${db.name}.${row.TABLE_NAME}`, drdsLayout(row)));
      }
      (await optional(client, { sql: 'SHOW GLOBAL INDEX' })).forEach((row) => {
        const key = `${row.SCHEMA || db.name}.${row.TABLE}`;
        const list = globalIndexes.get(key) || [];
        // KEY_NAME carries a suffix PolarDB-X adds (g_carrier_$9344).
        list.push({ name: String(row.KEY_NAME).replace(/_\$[0-9a-f]+$/i, ''), columns: expressionColumns(row.INDEX_NAMES) });
        globalIndexes.set(key, list);
      });
    }

    const columnKey = (row) => `${row.TABLE_SCHEMA}.${row.TABLE_NAME}.${row.COLUMN_NAME}`;
    const primary = new Map();
    const foreign = new Map();
    keyRows.forEach((row) => {
      if (row.CONSTRAINT_NAME === 'PRIMARY') {
        primary.set(columnKey(row), Number(row.ORDINAL_POSITION));
      } else if (row.REFERENCED_TABLE_NAME) {
        const list = foreign.get(columnKey(row)) || [];
        list.push({
          name: row.CONSTRAINT_NAME,
          schema: row.REFERENCED_TABLE_SCHEMA,
          tableName: row.REFERENCED_TABLE_NAME,
          columnName: row.REFERENCED_COLUMN_NAME,
          keySeq: Number(row.ORDINAL_POSITION),
        });
        foreign.set(columnKey(row), list);
      }
    });
    const primaryTables = new Set(keyRows.filter((row) => row.CONSTRAINT_NAME === 'PRIMARY').map((row) => `${row.TABLE_SCHEMA}.${row.TABLE_NAME}`));
    const fallback = new Map();
    const kinds = new Map(tableRows.map((row) => [`${row.TABLE_SCHEMA}.${row.TABLE_NAME}`, row.TABLE_TYPE]));
    const tables = new Map();
    const tableOf = (schema, name, type) => {
      const key = `${schema}.${name}`;
      if (!tables.has(key)) tables.set(key, { name, type, schema, columns: [] });
      return tables.get(key);
    };
    columnRows.forEach((row) => {
      const key = `${row.TABLE_SCHEMA}.${row.TABLE_NAME}`;
      const table = tableOf(row.TABLE_SCHEMA, row.TABLE_NAME, /VIEW/i.test(kinds.get(key) || '') ? 'VIEW' : 'TABLE');
      // KEY_COLUMN_USAGE may not list a primary key on every build;
      // COLUMN_KEY = 'PRI' then marks it, in column order.
      let sequence = primary.get(columnKey(row)) || 0;
      if (!sequence && !primaryTables.has(key) && row.COLUMN_KEY === 'PRI') {
        fallback.set(key, (fallback.get(key) || 0) + 1);
        sequence = fallback.get(key);
      }
      table.columns.push({
        name: row.COLUMN_NAME,
        typeName: typeLabel(row),
        ordinalPosition: Number(row.ORDINAL_POSITION),
        primaryKeySequenceId: sequence,
        columnDisplaySize: Number(row.CHARACTER_MAXIMUM_LENGTH || row.NUMERIC_PRECISION) || 0,
        scale: Number(row.NUMERIC_SCALE) || 0,
        precision: Number(row.NUMERIC_PRECISION) || 0,
        columnProperties: layoutProperties({
          mode: modes.get(row.TABLE_SCHEMA),
          layout: layouts.get(key),
          column: row.COLUMN_NAME,
          globalIndexes: globalIndexes.get(key),
        }),
        autoincrement: /auto_increment/i.test(row.EXTRA || ''),
        primaryKey: sequence > 0,
        nullable: row.IS_NULLABLE === 'YES',
        foreignKeys: foreign.get(columnKey(row)) || [],
      });
    });
    // DESC finds a view only from inside its own database.
    let current = null;
    for (const view of viewRows.slice(0, MAX_VIEW_COLUMNS)) {
      const table = tableOf(view.TABLE_SCHEMA, view.TABLE_NAME, 'VIEW');
      table.type = 'VIEW';
      if (table.columns.length) continue;
      if (current !== view.TABLE_SCHEMA) {
        current = view.TABLE_SCHEMA;
        await optional(client, { sql: `USE ${quoteName(current)}` });
      }
      const described = await optional(client, { sql: `DESC ${quoteName(view.TABLE_NAME)}` });
      described.forEach((row, index) => {
        table.columns.push({
          name: row.Field,
          typeName: typeLabel(row),
          ordinalPosition: index + 1,
          primaryKeySequenceId: 0,
          columnDisplaySize: 0,
          scale: 0,
          precision: 0,
          columnProperties: modes.get(view.TABLE_SCHEMA) ? [{ key: 'database_mode', value: modes.get(view.TABLE_SCHEMA) }] : [],
          autoincrement: false,
          primaryKey: false,
          nullable: row.Null === 'YES',
          foreignKeys: [],
        });
      });
    }
    viewRows.slice(MAX_VIEW_COLUMNS).forEach((view) => {
      tableOf(view.TABLE_SCHEMA, view.TABLE_NAME, 'VIEW');
    });
    return { tables: Array.from(tables.values()) };
  } catch (error) {
    throw new Error(messageOf(error));
  } finally {
    if (client) await closeConnection(client);
  }
};

// The databases of the server with their modes, for the form's database
// picker. It needs no database yet.
const listDatabases = async (conn) => {
  await validateServer(conn);
  let client = null;
  try {
    client = await connectNew({ ...toConfig(conn), database: undefined });
    return await readDatabases(client);
  } catch (error) {
    throw new Error(messageOf(error));
  } finally {
    if (client) await closeConnection(client);
  }
};

// The form's "Check server": the versions of the parts of the cluster,
// its compute and storage nodes, and the mode of the chosen database.
const checkServer = async (conn) => {
  await validateServer(conn);
  let client = null;
  try {
    client = await connectNew({ ...toConfig(conn), database: undefined });
    const lines = [];
    const versions = await optional(client, { sql: 'SELECT POLARDB_VERSION()' });
    if (versions.length) {
      const product = versions.find((row) => row.TYPE === 'Product');
      if (product) lines.push(`${product.VERSION} ${product.RELEASE_DATE || ''}`.trim());
      const parts = versions.filter((row) => row.TYPE !== 'Product').map((row) => `${row.TYPE} ${row.VERSION}`);
      if (parts.length) lines.push(`Versions: ${parts.join(', ')}`);
    } else {
      const [row] = await optional(client, { sql: 'SELECT VERSION() AS version' });
      if (row) lines.push(`Server version ${row.version}`);
    }
    const computeNodes = await optional(client, { sql: 'SHOW MPP' });
    if (computeNodes.length) {
      lines.push(
        `Compute nodes: ${computeNodes.length} (${computeNodes
          .map((row) => `${row.NODE}${row.LEADER === 'Y' ? ', leader' : ''}${row.ROLE === 'R' ? ', read-only' : ''}`)
          .join('; ')})`,
      );
    }
    const storage = await optional(client, { sql: 'SHOW STORAGE' });
    const dataNodes = storage.filter((row) => row.INST_KIND === 'MASTER' || row.INST_KIND === 'SLAVE');
    if (storage.length) {
      const unhealthy = storage.filter((row) => String(row.IS_HEALTHY).toLowerCase() !== 'true');
      lines.push(
        `Storage nodes: ${dataNodes.length} data node${dataNodes.length === 1 ? '' : 's'} (${dataNodes
          .map((row) => row.STORAGE_INST_ID)
          .join(', ')}) and the metadata store; ${unhealthy.length ? `${unhealthy.length} not healthy` : 'all healthy'}`,
      );
    }
    const database = databaseOf(conn);
    if (database) {
      const found = (await readDatabases(client)).find((db) => db.name === database);
      if (!found) lines.push(`Database ${database}: not found on this server`);
      else if (found.mode === 'auto') lines.push(`Database ${database}: AUTO mode (PARTITION BY ..., BROADCAST, SINGLE)`);
      else if (found.mode === 'drds') lines.push(`Database ${database}: DRDS mode (DBPARTITION BY / TBPARTITION BY)`);
      else lines.push(`Database ${database}`);
    }
    return { lines };
  } catch (error) {
    throw new Error(messageOf(error));
  } finally {
    if (client) await closeConnection(client);
  }
};

const sameTarget = (a, b) =>
  text(a.host).toLowerCase() === text(b.host).toLowerCase() && portOf(a) === portOf(b) && databaseOf(a) === databaseOf(b);

const nameHint = (conn) => databaseOf(conn) || conn.host || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to PolarDB-X, a distributed database that speaks the MySQL protocol and the MySQL 8.0 dialect. ' +
  'Quote identifiers with backticks. Limit rows with LIMIT n OFFSET m. ' +
  'There are no schemas inside a database: address objects as database.table. ' +
  "A database is in AUTO mode (CREATE DATABASE d MODE='auto') or DRDS mode. " +
  'In AUTO mode a table is partitioned (PARTITION BY KEY(col) PARTITIONS n, HASH, RANGE COLUMNS, LIST COLUMNS, also subpartitions), ' +
  'BROADCAST (a full copy on every data node, for small dimension tables) or SINGLE (one data node); ' +
  'without a clause the table is partitioned by its primary key. ' +
  'In DRDS mode tables use DBPARTITION BY HASH(col) TBPARTITION BY HASH(col) TBPARTITIONS n, or BROADCAST. ' +
  'Joins on the partition key between tables of one table group run on the data nodes; filter on the partition key so a query reads one partition. ' +
  'A global secondary index (CREATE GLOBAL INDEX g ON t(col) PARTITION BY KEY(col) PARTITIONS n) serves lookups on other columns; run it from inside the table\'s database. ' +
  'EXPLAIN shows the partitions a query reads (flights[p2]); EXPLAIN SHARDING lists them, EXPLAIN ANALYZE runs the query. ' +
  'SHOW TOPOLOGY FROM t lists the physical tables, SHOW STORAGE and SHOW MPP the nodes. ' +
  'PolarDB-X has no temporary tables. Use window functions, common table expressions and JSON functions as in MySQL 8.0.';

let participant = null;

exports.activate = (api) => {
  // From here on Studio can save, test and query PolarDB-X connections,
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
  // The form's helpers. Each answers { ok: true, ... } or { ok: false, error }.
  const handle = (channel, fn) =>
    api.ipc.handle(channel, async (_event, ...args) => {
      try {
        return { ok: true, ...(await fn(...args)) };
      } catch (error) {
        return { ok: false, error: (error && error.message) || String(error) };
      }
    });
  handle('polardbx:list-databases', async (conn) => {
    const databases = await listDatabases(conn || {});
    return { items: databases.map((db) => db.name), modes: Object.fromEntries(databases.map((db) => [db.name, db.mode])) };
  });
  handle('polardbx:check', async (conn) => ({ result: await checkServer(conn || {}) }));
  // dbt projects on a PolarDB-X connection get the fix macros. On a Studio
  // without addProjectParticipant they are left to the user (see the
  // README).
  const dbt =
    api.extensions && typeof api.extensions.getExports === 'function' ? api.extensions.getExports('rosetta.dbt') : undefined;
  if (dbt && typeof dbt.addProjectParticipant === 'function') {
    participant = dbt.addProjectParticipant(makeDbtParticipant(api.log));
    if (Array.isArray(api.subscriptions)) api.subscriptions.push(participant);
  }
  api.log.info('PolarDB-X connections are available');
};

exports.deactivate = () => {
  if (participant) {
    participant.dispose();
    participant = null;
  }
  return closeAllClients();
};

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a SELECT with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// A derived table does not keep the order of an ORDER BY inside it, so the
// cap is put on the query itself instead. A query that already limits its
// rows is left wrapped.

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
  checkServer,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  cleanMessage,
  wasCancelled,
  uniqueNames,
  typeLabel,
  toCell,
  withEmptyDefault,
  studioPaging,
  splitStatements,
  topLevelWords,
  partitionLine,
  expressionColumns,
  autoLayouts,
  drdsLayout,
  layoutProperties,
  keepDbtMacro,
  makeDbtParticipant,
  dbtMacro,
  MACRO_PATH,
  closeAllClients,
  clients,
  SYSTEM_DATABASES,
  DEFAULT_PORT,
  setDriver: (fake) => {
    driver = fake;
  },
};
