// Main-process half of the MindsDB extension: how Studio reaches MindsDB
// (MindsDB in Docker, a pip install, or a self-hosted server).
//
// MindsDB serves its SQL over two APIs: HTTP (port 47334) and the MySQL
// wire protocol (port 47335). The extension uses the MySQL API: results
// come back as typed columns, and the login is the user and password
// MindsDB was started with. Queries go through mysql2, a pure-JavaScript
// MySQL driver bundled into vendor/mysql2.js, so the extension has no
// native parts and installs as it is. `.build/` holds what rebuilds that
// file.
//
// A saved connection looks like:
//   { type: 'mindsdb', name, host, port, username, password, database,
//     ssl, trustServerCertificate }
//
// MindsDB's "databases" are of three kinds: projects (mindsdb is the
// default one; they hold models, views, agents, knowledge bases and jobs),
// data integrations (made with CREATE DATABASE ... WITH ENGINE = ...)
// and `files` (uploaded files). `database` is the one unqualified names
// resolve in.

const DEFAULT_PORT = 47335;
const DEFAULT_DATABASE = 'mindsdb';
const CLIENT_IDLE_MS = 5 * 60 * 1000;
// Tables of a data integration that the integration lists without columns
// are read with SELECT * ... LIMIT 1, at most this many per database.
const PROBE_LIMIT = 50;
// MindsDB's own system databases; not shown in the Data tree or the picker.
const SYSTEM_DATABASE_NAMES = ['information_schema', 'log'];
const isSystemDatabase = (name) => SYSTEM_DATABASE_NAMES.includes(String(name).toLowerCase());

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'mindsdb',
  displayName: 'MindsDB',
  aliases: ['mindsdb-sql', 'mdb'],
  // dbt-mindsdb (1.0.2) pins dbt-core 1.0.1 and does not load on dbt-core
  // 1.8 or later, so no dbt profile is written.
  capabilities: { dbt: false },
  sql: { rules: { quote: 'backtick', folding: 'none', limit: 'limit' } },
  lineageDialect: 'mysql',
};

const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const databaseOf = (conn) => String(conn.database || '').trim();
const quoteName = (name) => `\`${String(name).replace(/`/g, '``')}\``;

// ------------------------------------------------------------- Rosetta

// MySQL Connector/J against MindsDB's MySQL API.
const rosettaSupport = {
  toJdbcUrl: (conn) => {
    let sslMode = 'DISABLED';
    if (conn.ssl) sslMode = conn.trustServerCertificate ? 'REQUIRED' : 'VERIFY_IDENTITY';
    return `jdbc:mysql://${String(conn.host || '').trim()}:${portOf(conn)}/${encodeURIComponent(databaseOf(conn) || DEFAULT_DATABASE)}?sslMode=${sslMode}`;
  },
};

// ------------------------------------------------------------ the driver

let driver = null;
const loadDriver = () => {
  if (!driver) driver = require('./vendor/mysql2.js');
  return driver;
};

// MindsDB labels every integer column LONG (32-bit) whatever its size, and
// the driver would read it as a JavaScript number; a value beyond 2^53
// would lose digits. Integers are read from the text MindsDB sends and
// kept as text when they do not fit exactly.
const INTEGER_TYPES = new Set(['TINY', 'SHORT', 'INT24', 'LONG', 'LONGLONG', 'YEAR']);
const typeCast = (field, next) => {
  if (!INTEGER_TYPES.has(field.type)) return next();
  const text = field.string();
  if (text === null || text === undefined) return null;
  const number = Number(text);
  return Number.isSafeInteger(number) ? number : text;
};

// The mysql2 settings of a saved connection. Dates, times, decimals and
// 64-bit integers come back as the text MindsDB sent, so nothing is
// shifted into the computer's time zone or rounded. MindsDB runs one
// statement at a time, so several statements in one request are not
// asked for.
const toConfig = (conn) => ({
  host: String(conn.host || '').trim(),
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
  typeCast,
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
    const current = entry;
    entry.client
      .then((client) => {
        // A connection the server closed (a restart) is not reused; the
        // next query opens a new one.
        const forget = () => {
          if (clients.get(key) === current) clients.delete(key);
        };
        client.on('error', forget);
        client.on('end', forget);
      })
      .catch(() => {
        if (clients.get(key) === current) clients.delete(key);
      });
    if (!sweeper) {
      sweeper = setInterval(sweep, 60000);
      if (sweeper.unref) sweeper.unref();
    }
  }
  const held = entry;
  held.active += 1;
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    held.active -= 1;
    held.lastUsed = Date.now();
  };
  // Stop: the connection is dropped from the pool and its socket closed,
  // so the next query opens a fresh one.
  const discard = () => {
    if (clients.get(key) === held) clients.delete(key);
    held.client.then((client) => client.destroy()).catch(() => {});
  };
  return { client: held.client, config: held.config, release, discard };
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

// MySQL column type codes, as MindsDB reports them, in words for the Data
// tree when a table is read rather than described.
const MYSQL_TYPES = {
  0: 'decimal', 1: 'tinyint', 2: 'smallint', 3: 'int', 4: 'float', 5: 'double', 6: 'null', 7: 'timestamp',
  8: 'bigint', 9: 'mediumint', 10: 'date', 11: 'time', 12: 'datetime', 13: 'year', 15: 'varchar', 16: 'bit',
  245: 'json', 246: 'decimal', 247: 'enum', 248: 'set', 249: 'tinyblob', 250: 'mediumblob', 251: 'longblob',
  252: 'text', 253: 'varchar', 254: 'char', 255: 'geometry',
};
const mysqlTypeName = (code) => MYSQL_TYPES[code] || 'text';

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
};

const validate = async (conn) => {
  await validateServer(conn);
};

// Errors in words a user can act on.
const messageOf = (error) => {
  if (!error) return 'Unknown error';
  if (error.code === 'ECONNREFUSED') {
    return `Nothing answers at ${error.address || 'the host'}:${error.port || ''}. Is MindsDB running, and is this its MySQL API port (47335 by default)?`;
  }
  if (error.code === 'ENOTFOUND') return `The host ${error.hostname || ''} was not found`;
  if (error.code === 'ETIMEDOUT' || error.code === 'PROTOCOL_CONNECTION_LOST' || /handshake/i.test(error.message || '')) {
    return `${error.message || error.code}. Check that the port is MindsDB's MySQL API (47335 by default), not its HTTP port (47334).`;
  }
  if (error.errno === 1133 || error.errno === 1045 || /access denied/i.test(error.message || '')) {
    return `${error.sqlMessage || error.message}. Use the user and password MindsDB was started with (MINDSDB_USERNAME and MINDSDB_PASSWORD); without them the user is mindsdb with no password.`;
  }
  return error.sqlMessage || error.message || String(error);
};

// The databases of the server with their kind: project, data or system.
const showDatabases = async (client) => {
  const { rows } = await run(client, { sql: 'SHOW FULL DATABASES', rowsAsArray: true });
  return rows.map((row) => ({ name: String(row[0]), type: String(row[1] || '').toLowerCase(), engine: row[2] == null ? '' : String(row[2]) }));
};

// The test opens its own connection, so new settings are really tried.
// MindsDB accepts any database name at sign-in and complains only at the
// first query, so the default database is looked up too.
const test = async (conn) => {
  await validate(conn);
  let client = null;
  try {
    client = await connectNew({ ...toConfig(conn), database: undefined });
    const { rows } = await run(client, { sql: 'SELECT 1 AS ok', rowsAsArray: true });
    if (!(rows && rows[0] && Number(rows[0][0]) === 1)) return false;
    const wanted = databaseOf(conn);
    if (wanted) {
      const names = (await showDatabases(client)).map((db) => db.name.toLowerCase());
      if (!names.includes(wanted.toLowerCase())) {
        throw new Error(`MindsDB has no project or database named ${wanted}`);
      }
    }
    return true;
  } catch (error) {
    throw new Error(messageOf(error));
  } finally {
    if (client) await closeConnection(client);
  }
};

const CANCELLED = { success: false, error: 'Query cancelled' };

const query = async (conn, studioSql, ctx) => {
  const sql = studioPaging(studioSql);
  let cancelled = false;
  let stop = null;
  const stopped = new Promise((resolve) => {
    stop = resolve;
  });
  let handle = null;
  try {
    handle = acquire(conn);
    const current = handle;
    if (ctx && ctx.onCancelable) {
      // MindsDB's MySQL API has no KILL QUERY, so Stop closes the
      // connection the statement runs on and gives the result grid back
      // at once. MindsDB finishes the statement on its side; the next
      // query opens a new connection.
      ctx.onCancelable(async () => {
        cancelled = true;
        current.discard();
        stop();
      });
    }
    const client = await Promise.race([current.client, stopped]);
    if (cancelled) return CANCELLED;
    const answer = await Promise.race([run(client, { sql, rowsAsArray: true }), stopped]);
    if (cancelled) return CANCELLED;
    const { rows, fields } = answer;
    if (!Array.isArray(fields) || !fields.length) {
      const header = rows && !Array.isArray(rows) ? rows : {};
      return { success: true, data: [], fields: [], rowCount: Number(header.affectedRows) || 0 };
    }
    const names = uniqueNames(fields);
    const data = (rows || []).map((row) => Object.fromEntries(names.map((name, index) => [name, toCell(row[index])])));
    return {
      success: true,
      data,
      fields: names.map((name, index) => ({ name, type: fields[index].columnType })),
      rowCount: data.length,
    };
  } catch (error) {
    return cancelled ? CANCELLED : { success: false, error: messageOf(error) };
  } finally {
    if (handle) handle.release();
  }
};

// What a table is in MindsDB: models, agents and knowledge bases live in
// projects next to views; the Data tree knows only tables and views.
const KIND_OF = { 'BASE TABLE': 'table', VIEW: 'view', MODEL: 'model', AGENT: 'agent', 'KNOWLEDGE BASE': 'knowledge base' };
const kindOf = (tableType) => KIND_OF[String(tableType || '').toUpperCase()] || 'table';

const columnOf = (name, position, typeName, nullable = true) => ({
  name,
  typeName,
  ordinalPosition: position,
  primaryKeySequenceId: 0,
  columnDisplaySize: 0,
  scale: 0,
  precision: 0,
  columnProperties: [],
  autoincrement: false,
  primaryKey: false,
  nullable,
  foreignKeys: [],
});

// Readable type names: the type the source database reports (ORIGINAL_TYPE)
// when MindsDB keeps it and it says more than MindsDB's own.
const typeLabel = (row) => {
  const original = String(row.ORIGINAL_TYPE || '').trim();
  const own = String(row.COLUMN_TYPE || row.DATA_TYPE || '').trim();
  if (original && !/^(str|object)$/i.test(original)) return original.toLowerCase();
  return own || 'text';
};

// The Data tree: every project and data integration (system databases
// left out), with their tables, views, models, agents and knowledge
// bases and the columns MindsDB knows. Columns that an integration does
// not describe are read from one row. One integration that cannot be
// reached does not empty the tree.
const extractSchema = async (conn) => {
  let client = null;
  try {
    client = await connectNew(toConfig(conn));
    const databases = (await showDatabases(client)).filter((db) => !isSystemDatabase(db.name) && db.type !== 'system');
    const tables = [];
    for (const db of databases) {
      let tableRows = [];
      try {
        tableRows = (
          await run(client, {
            sql: 'SELECT TABLE_NAME, TABLE_TYPE FROM information_schema.TABLES WHERE TABLE_SCHEMA = ?',
            values: [db.name],
          })
        ).rows;
      } catch {
        continue;
      }
      let columnRows = [];
      try {
        columnRows = (
          await run(client, {
            sql: `SELECT TABLE_NAME, COLUMN_NAME, ORDINAL_POSITION, DATA_TYPE, COLUMN_TYPE, IS_NULLABLE, ORIGINAL_TYPE
                    FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ?`,
            values: [db.name],
          })
        ).rows;
      } catch {
        columnRows = [];
      }
      const byTable = new Map();
      columnRows.forEach((row) => {
        const list = byTable.get(row.TABLE_NAME) || [];
        list.push(row);
        byTable.set(row.TABLE_NAME, list);
      });
      let probes = 0;
      for (const row of tableRows) {
        const name = String(row.TABLE_NAME);
        const kind = kindOf(row.TABLE_TYPE);
        let columns = (byTable.get(name) || [])
          .sort((a, b) => Number(a.ORDINAL_POSITION) - Number(b.ORDINAL_POSITION))
          .map((col, index) => columnOf(col.COLUMN_NAME, Number(col.ORDINAL_POSITION) || index + 1, typeLabel(col), col.IS_NULLABLE !== 'NO'));
        // Only tables are read (a project's only table is its `models`
        // list): selecting from a model, an agent or a knowledge base runs
        // it.
        if (!columns.length && kind === 'table' && probes < PROBE_LIMIT) {
          probes += 1;
          try {
            const read = await run(client, { sql: `SELECT * FROM ${quoteName(db.name)}.${quoteName(name)} LIMIT 1`, rowsAsArray: true });
            // An empty table gives names but no real types.
            const typed = Array.isArray(read.rows) && read.rows.length > 0;
            columns = (Array.isArray(read.fields) ? read.fields : []).map((field, index) =>
              columnOf(field.name, index + 1, typed ? mysqlTypeName(field.columnType) : 'unknown'),
            );
          } catch {
            columns = [];
          }
        }
        tables.push({ name, type: kind === 'view' ? 'VIEW' : 'TABLE', schema: db.name, columns });
      }
    }
    return { tables };
  } catch (error) {
    throw new Error(messageOf(error));
  } finally {
    if (client) await closeConnection(client);
  }
};

// The projects and data integrations of the server, for the form's
// database picker. It needs no database yet.
const listDatabases = async (conn) => {
  await validateServer(conn);
  let client = null;
  try {
    client = await connectNew({ ...toConfig(conn), database: undefined });
    return (await showDatabases(client))
      .filter((db) => !isSystemDatabase(db.name) && db.type !== 'system')
      .map((db) => db.name)
      .sort();
  } catch (error) {
    throw new Error(messageOf(error));
  } finally {
    if (client) await closeConnection(client);
  }
};

const sameTarget = (a, b) =>
  String(a.host || '').trim().toLowerCase() === String(b.host || '').trim().toLowerCase() &&
  portOf(a) === portOf(b) &&
  (databaseOf(a) || DEFAULT_DATABASE) === (databaseOf(b) || DEFAULT_DATABASE);

const nameHint = (conn) => databaseOf(conn) || conn.host || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to MindsDB, a federated query engine that speaks MySQL-flavoured SQL over the MySQL wire protocol. ' +
  'Quote identifiers with backticks. Limit rows with LIMIT n. ' +
  'Each "database" is a project (mindsdb is the default; it holds models, views, agents, knowledge bases and jobs), ' +
  'a data integration made with CREATE DATABASE name WITH ENGINE = \'postgres\', PARAMETERS = {...}, or files (uploaded files). ' +
  'Address objects as database.table; list them with SHOW FULL DATABASES and SHOW FULL TABLES FROM db. ' +
  'MindsDB plans the query itself and pushes parts down to each integration, so joins across integrations work. ' +
  'To run SQL in an integration\'s own dialect, write SELECT * FROM integration ( native query ). ' +
  'Views: CREATE VIEW project.name AS (SELECT ...). Models: CREATE MODEL project.name PREDICT column USING engine = ...; ' +
  'query a model with SELECT ... FROM project.model WHERE ... or join a table with it. ' +
  'Selecting from a model, agent or knowledge base runs it, which may call an external AI provider.';

exports.activate = (api) => {
  // From here on Studio can save, test and query MindsDB connections and
  // show their projects, integrations and tables. Removed again when the
  // extension is disabled.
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
      'rosetta.rosetta-cli': rosettaSupport,
    },
  });
  // The form's database picker. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('mindsdb:list-databases', async (_event, conn) => {
    try {
      return { ok: true, items: await listDatabases(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('MindsDB connections are available');
};

exports.deactivate = () => closeAllClients();

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a SELECT with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// A derived table does not promise the order of an ORDER BY inside it, so
// the cap is put on the query itself instead. A query that already limits
// its rows is left wrapped.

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
  messageOf,
  uniqueNames,
  typeLabel,
  toCell,
  kindOf,
  mysqlTypeName,
  quoteName,
  typeCast,
  studioPaging,
  closeAllClients,
  clients,
  SYSTEM_DATABASE_NAMES,
  PROBE_LIMIT,
  setDriver: (fake) => {
    driver = fake;
  },
};
