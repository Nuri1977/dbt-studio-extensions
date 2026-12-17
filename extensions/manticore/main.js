// Main-process half of the Manticore Search extension: how Studio reaches
// Manticore Search (a searchd server, a node of a replication cluster, or
// the manticoresearch/manticore Docker image).
//
// Manticore speaks the MySQL protocol on its SQL port (9306 by default), so
// queries go through mysql2, a pure-JavaScript MySQL driver. It is bundled
// into vendor/mysql2.js, so the extension has no native parts and installs
// as it is. `.build/` holds what rebuilds that file.
//
// A saved connection looks like:
//   { type: 'manticore', name, host, port, username, password, ssl,
//     trustServerCertificate }
//
// Manticore has no schemas and one database, `Manticore`. Its tables are
// real-time (rt), plain, percolate, distributed or template tables;
// information_schema lists them but has no columns, so the Data tree reads
// SHOW TABLES and then DESCRIBE for each table.
//
// There is no dbt profile: no dbt adapter for Manticore exists on PyPI, and
// dbt-mysql's models need views, CREATE TABLE AS SELECT and RENAME TABLE,
// which Manticore does not have. See README.

const DEFAULT_PORT = 9306;
// Manticore has one database; a sign-in without a database is refused
// ("no such database"), so this one is always named.
const DATABASE = 'Manticore';
const CLIENT_IDLE_MS = 5 * 60 * 1000;
// Manticore's other ports, for a clearer error when one is typed in.
const OTHER_PORTS = { 9308: 'HTTP (JSON API)', 9312: 'binary API' };

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'manticore',
  displayName: 'Manticore Search',
  aliases: ['manticoresearch', 'manticore-search'],
  capabilities: { dbt: false },
  // Table and column names are folded to lower case.
  sql: { rules: { quote: 'backtick', folding: 'lower', limit: 'limit' } },
  lineageDialect: 'mysql',
};

const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;

// ------------------------------------------------------------ the driver

let driver = null;
const loadDriver = () => {
  if (!driver) driver = require('./vendor/mysql2.js');
  return driver;
};

// The mysql2 settings of a saved connection. 64-bit integers (document ids,
// bigint attributes, counts) come back as the text Manticore sent, so
// nothing is rounded.
const toConfig = (conn) => ({
  host: String(conn.host || '').trim(),
  port: portOf(conn),
  user: String(conn.username || '').trim(),
  password: conn.password || '',
  database: DATABASE,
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
        // A connection the server closed is not reused; the next query
        // opens a new one.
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
  const held = entry;
  held.active += 1;
  const release = () => {
    held.active -= 1;
    held.lastUsed = Date.now();
  };
  // Drops the connection from the pool (after Stop).
  const discard = () => {
    if (clients.get(key) === held) clients.delete(key);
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

// ------------------------------------------------------------------ Stop

// `KILL <connection id>` (the ConnID of SHOW THREADS, which is mysql2's
// threadId) makes Manticore end the statement that connection is running.
// The statement then answers with the rows found so far and no error, so
// the query is reported as cancelled by a flag, not by an error code.
//
// A KILL that reaches a connection between statements is kept by Manticore
// and cuts short the connection's next statement. So after Stop the
// connection is closed and dropped from the pool: the next query opens a
// new one and cannot be cut short by a late KILL.
const killStatement = (threadId) => `KILL ${Number(threadId)}`;

// Sends KILL from a second connection. Answers whether Manticore found the
// connection (affected rows 1).
const killConnection = async (config, threadId) => {
  let other = null;
  try {
    other = await connectNew(config);
    const { rows } = await run(other, { sql: killStatement(threadId) });
    return Boolean(rows && Number(rows.affectedRows) > 0);
  } finally {
    if (other) closeConnection(other);
  }
};

// ---------------------------------------------------------------- results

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

// Several statements in one run, and a SELECT with FACET, give mysql2 a list
// of results (and a list of field lists); the grid shows the last one.
const lastResult = (rows, fields) => {
  const several = Array.isArray(fields) && fields.length > 0 && (fields[0] === undefined || Array.isArray(fields[0]));
  if (!several) return { rows, fields };
  const last = rows.length - 1;
  return { rows: rows[last], fields: fields[last] };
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
  // A server without authentication takes any user, an empty one too.
};

// Errors in words a user can act on.
const messageOf = (error, conn) => {
  if (!error) return 'Unknown error';
  const port = conn ? portOf(conn) : null;
  const other = port && OTHER_PORTS[port];
  if (error.code === 'ECONNREFUSED') {
    return `Nothing answers at ${error.address || 'the host'}:${error.port || ''}. Is Manticore Search running, with its SQL port (9306 by default) open?`;
  }
  if (error.code === 'ENOTFOUND') return `The host ${error.hostname || ''} was not found`;
  if (other && /PROTOCOL|handshake|ETIMEDOUT|ECONNRESET|timeout|packet/i.test(`${error.code || ''} ${error.message || ''}`)) {
    return `Port ${port} is Manticore's ${other} port. Studio uses the MySQL protocol: 9306 by default.`;
  }
  if (error.errno === 1045 || /access denied|auth/i.test(error.sqlMessage || '')) {
    return `${error.sqlMessage || error.message}. Check the user and password.`;
  }
  return error.sqlMessage || error.message || String(error);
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
    throw new Error(messageOf(error, conn));
  } finally {
    if (client) await closeConnection(client);
  }
};

const query = async (conn, studioSql, ctx) => {
  const sql = studioPaging(studioSql);
  let cancelled = false;
  let finished = false;
  let destroyed = false;
  let handle = null;
  let client = null;
  try {
    handle = acquire(conn);
    client = await handle.client;
    if (ctx && ctx.onCancelable) {
      const running = client;
      ctx.onCancelable(async () => {
        // A statement that has already answered is left alone: a KILL now
        // would cut short the connection's next statement.
        if (finished || cancelled) return;
        cancelled = true;
        let killed = false;
        try {
          killed = await killConnection(handle.config, running.threadId);
        } catch {
          // Fall back to closing the connection.
        }
        if (!killed) {
          // No KILL (an older server) or not found: closing the connection
          // ends the statement on the server too.
          handle.discard();
          destroyed = true;
          try {
            running.destroy();
          } catch {
            // Already closed.
          }
        }
      });
    }
    const answer = await run(client, { sql, rowsAsArray: true });
    if (cancelled) return { success: false, error: 'Query cancelled' };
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
    return { success: false, error: cancelled ? 'Query cancelled' : messageOf(error, conn) };
  } finally {
    finished = true;
    if (handle) handle.release();
    // A connection a KILL was sent to is not reused (see Stop above): it is
    // closed once its statement has answered.
    if (cancelled && handle) {
      handle.discard();
      if (client && !destroyed) closeConnection(client);
    }
  }
};

const quoteName = (name) => `\`${String(name).replace(/`/g, '``')}\``;

// A column as the Data tree shows it. `properties` is DESCRIBE's third
// column (indexed, stored, attribute, knn, ...); the type shows it in
// parentheses, such as `text (indexed stored)`. The document id is the key.
const toColumn = (row, index) => {
  const name = String(row.Field);
  const type = String(row.Type || '').toLowerCase();
  const properties = String(row.Properties || '').trim();
  const isId = name === 'id' && index === 0;
  return {
    name,
    typeName: properties ? `${type} (${properties})` : type,
    ordinalPosition: index + 1,
    primaryKeySequenceId: isId ? 1 : 0,
    columnDisplaySize: 0,
    scale: 0,
    precision: 0,
    columnProperties: properties ? [{ key: 'properties', value: properties }] : [],
    autoincrement: false,
    primaryKey: isId,
    nullable: !isId,
    foreignKeys: [],
  };
};

// The columns of a table with no DESCRIBE of its own (a distributed table
// with remote agents only), from the field list of `SELECT * ... LIMIT 0`,
// with the MySQL wire type as the type name.
const selectColumns = async (client, name) => {
  try {
    const { fields } = await run(client, { sql: `SELECT * FROM ${quoteName(name)} LIMIT 0` });
    const types = loadDriver().Types || {};
    return (fields || []).map((field, index) => ({
      ...toColumn({ Field: field.name, Type: String(types[field.columnType] || field.columnType || '') }, index),
    }));
  } catch {
    return [];
  }
};

// DESCRIBE's rows, or null when the table cannot be described.
const describe = async (client, name) => {
  try {
    const { rows } = await run(client, { sql: `DESCRIBE ${quoteName(name)}` });
    return rows || [];
  } catch {
    return null;
  }
};

// The columns of one table. DESCRIBE of a distributed table lists its
// agents (Agent, Type) instead of columns: its first local table is
// described then, and with remote agents only, an empty SELECT is read.
const columnsOf = async (client, name, kind) => {
  const rows = await describe(client, name);
  if (rows && rows.length && rows[0].Field !== undefined) return rows.map(toColumn);
  if (String(kind).toLowerCase() === 'distributed') {
    const local = (rows || []).find((row) => String(row.Type).toLowerCase() === 'local' && row.Agent);
    if (local) {
      const localRows = await describe(client, local.Agent);
      if (localRows && localRows.length && localRows[0].Field !== undefined) return localRows.map(toColumn);
    }
    return selectColumns(client, name);
  }
  return [];
};

// Every table of the server, from SHOW TABLES, with its columns from
// DESCRIBE (information_schema.columns is empty on Manticore). All tables
// are in the one database, `Manticore`, which the Data tree shows as the
// schema; `Manticore`.`table` also works in queries.
const extractSchema = async (conn) => {
  const handle = acquire(conn);
  try {
    const client = await handle.client;
    const { rows } = await run(client, { sql: 'SHOW TABLES' });
    const tables = [];
    for (const row of rows || []) {
      const name = String(row.Table || row.Index || Object.values(row)[0]);
      const kind = String(row.Type || '');
      tables.push({
        name,
        type: 'TABLE',
        schema: DATABASE,
        columns: await columnsOf(client, name, kind),
      });
    }
    return { tables };
  } catch (error) {
    throw new Error(messageOf(error, conn));
  } finally {
    handle.release();
  }
};

// The tables of the server with their kind (rt, plain, percolate,
// distributed, template), for the form's table list.
const listTables = async (conn) => {
  await validate(conn);
  let client = null;
  try {
    client = await connectNew(toConfig(conn));
    const { rows } = await run(client, { sql: 'SHOW TABLES' });
    return (rows || []).map((row) => ({ name: String(row.Table || Object.values(row)[0]), kind: String(row.Type || '') }));
  } catch (error) {
    throw new Error(messageOf(error, conn));
  } finally {
    if (client) await closeConnection(client);
  }
};

const sameTarget = (a, b) =>
  String(a.host || '').trim().toLowerCase() === String(b.host || '').trim().toLowerCase() && portOf(a) === portOf(b);

const nameHint = (conn) => conn.host || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to Manticore Search, a full-text search database, over the MySQL protocol. ' +
  'Its SQL is MySQL-like but smaller. There are no schemas and one database (Manticore); address tables by name. Quote identifiers with backticks; table and column names are lower case. ' +
  'Tables are real-time (rt), plain, percolate (stored queries matched against documents with CALL PQ), distributed (a union of other tables) or template; SHOW TABLES lists them with their type and DESCRIBE <table> shows the columns. ' +
  'Every document has a bigint id. text columns are full-text fields (searched with MATCH, not compared with =); the other columns are attributes (int/uint, bigint, float, bool, timestamp, string, json, multi/multi64 for sets of numbers, float_vector for KNN). ' +
  "Full-text search: SELECT id, title, WEIGHT() AS score, HIGHLIGHT() AS snippet FROM t WHERE MATCH('\"exact phrase\" | word*') ORDER BY score DESC LIMIT 10. " +
  'A SELECT without LIMIT returns 20 rows; LIMIT above 1000 rows (or an offset past 1000) needs OPTION max_matches=<n> after the LIMIT, e.g. LIMIT 5000 OPTION max_matches=5000. ' +
  'Clause order: SELECT ... FROM ... WHERE ... GROUP BY ... [WITHIN GROUP ORDER BY ...] HAVING ... ORDER BY ... LIMIT [offset,] n OPTION ... FACET .... ' +
  'There are no CTEs (WITH), no views, no CREATE TABLE AS SELECT and only one form of subquery (SELECT * FROM (SELECT ... ORDER BY ... LIMIT n) ORDER BY ...); JOINs (INNER/LEFT) work between tables. ' +
  'FACET attr adds a grouped count per value as an extra result set. KNN: SELECT id, knn_dist() FROM t WHERE knn(emb, 5, (0.1, 0.2, 0.3, 0.4)). ' +
  'Writes: INSERT and REPLACE (by id) into rt and percolate tables; UPDATE changes attributes only, not text fields; DELETE ... WHERE works. SHOW META after a SELECT shows total_found and timing.';

exports.activate = (api) => {
  // From here on Studio can save, test and query Manticore Search
  // connections and show their tables. Removed again when the extension is
  // disabled.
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
    // No dbt profile (see the top of this file) and no Rosetta JDBC URL.
    integrations: {},
  });
  // The form's table list. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('manticore:list-tables', async (_event, conn) => {
    try {
      return { ok: true, items: await listTables(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('Manticore Search connections are available');
};

exports.deactivate = () => closeAllClients();

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a SELECT with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// Manticore cannot read that (a derived table needs ORDER BY inside and no
// alias), and a SELECT without LIMIT answers 20 rows, at most max_matches
// (1000) by default. So the cap goes on the query itself: `LIMIT <n>` and,
// when n is above 1000, `max_matches=<n>` in the query's OPTION clause.
// A query that already has its own LIMIT, and anything that is not a
// SELECT, runs as written.

// The words of `sql` outside parentheses, strings and comments, upper case,
// with where each starts.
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
    } else if (/[A-Za-z_@]/.test(c)) {
      let j = i;
      while (j < sql.length && /[A-Za-z0-9_$@.]/.test(sql[j])) j += 1;
      if (depth === 0) words.push({ word: sql.slice(i, j).toUpperCase(), at: i });
      i = j;
    } else {
      i += 1;
    }
  }
  return words;
}

const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;
// Manticore's default max_matches.
const DEFAULT_MAX_MATCHES = 1000;

function studioPaging(sql) {
  if (typeof sql !== 'string') return sql;
  const cap = ROW_CAP_WRAPPER.exec(sql);
  if (!cap) return sql;
  const body = cap[1].replace(/[\s;]+$/, '');
  const n = Number(cap[2]);
  const words = topLevelWords(body);
  const names = words.map((w) => w.word);
  if (names[0] !== 'SELECT' || names.includes('LIMIT')) return body;
  const option = words.find((w) => w.word === 'OPTION');
  const facet = words.find((w) => w.word === 'FACET');
  const needsMatches = n > DEFAULT_MAX_MATCHES && !names.includes('MAX_MATCHES');
  if (option) {
    // ... LIMIT n OPTION max_matches=n, <the query's options> [FACET ...]
    const after = option.at + 'OPTION'.length;
    const head = body.slice(0, option.at).replace(/\s+$/, '');
    const options = body.slice(after);
    return `${head}\nLIMIT ${n}\nOPTION${needsMatches ? ` max_matches=${n},` : ''}${options}`;
  }
  const limit = `LIMIT ${n}${needsMatches ? ` OPTION max_matches=${n}` : ''}`;
  if (facet) {
    const head = body.slice(0, facet.at).replace(/\s+$/, '');
    return `${head}\n${limit}\n${body.slice(facet.at)}`;
  }
  // A trailing line comment would swallow the LIMIT, hence the new line.
  return `${body}\n${limit}`;
}

// For the extension's own tests.
exports.internals = {
  descriptor,
  toConfig,
  validate,
  test,
  query,
  extractSchema,
  listTables,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  uniqueNames,
  lastResult,
  toColumn,
  toCell,
  studioPaging,
  killStatement,
  quoteName,
  closeAllClients,
  clients,
  DATABASE,
  setDriver: (fake) => {
    driver = fake;
  },
};
