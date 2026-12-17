// Main-process half of the GreptimeDB extension: how Studio reaches
// GreptimeDB (a standalone server, a cluster's frontend, GreptimeCloud, or
// the greptime/greptimedb Docker image).
//
// GreptimeDB speaks the MySQL protocol on its MySQL port (4002 by default),
// so queries go through mysql2, a pure-JavaScript MySQL driver. It is
// bundled into vendor/mysql2.js, so the extension has no native parts and
// installs as it is. `.build/` holds what rebuilds that file.
//
// A saved connection looks like:
//   { type: 'greptimedb', name, host, port, username, password, database,
//     ssl, trustServerCertificate }
//
// A GreptimeDB database is what a schema is elsewhere (`public` by
// default). Every table has a TIME INDEX column; its PRIMARY KEY columns
// are tags. The Data tree marks both.
//
// There is no dbt profile: dbt-mysql connects (`dbt debug` passes) but its
// models fail on GreptimeDB (DROP ... CASCADE and RENAME TABLE are not
// supported, and CREATE TABLE AS SELECT needs a time index). See README.

const crypto = require('node:crypto');

const DEFAULT_PORT = 4002;
const DEFAULT_DATABASE = 'public';
const CLIENT_IDLE_MS = 5 * 60 * 1000;
// Databases GreptimeDB keeps for itself; not shown in the Data tree or the
// database picker.
const SYSTEM_DATABASES = ['information_schema', 'greptime_private', 'pg_catalog'];
const isSystemDatabase = (name) => SYSTEM_DATABASES.includes(String(name).toLowerCase());
// GreptimeDB's other ports, for a clearer error when one is typed in.
const OTHER_PORTS = { 4000: 'HTTP', 4001: 'gRPC', 4003: 'PostgreSQL', 4242: 'OpenTSDB' };

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'greptimedb',
  displayName: 'GreptimeDB',
  aliases: ['greptime', 'greptimecloud', 'greptime-cloud'],
  capabilities: { dbt: false },
  // Unquoted names are folded to lower case.
  sql: { rules: { quote: 'backtick', folding: 'lower', limit: 'limit' } },
  lineageDialect: 'mysql',
};

const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const databaseOf = (conn) => String(conn.database || '').trim() || DEFAULT_DATABASE;

// ------------------------------------------------------------ the driver

let driver = null;
const loadDriver = () => {
  if (!driver) driver = require('./vendor/mysql2.js');
  return driver;
};

// The mysql2 settings of a saved connection. Timestamps, decimals and
// 64-bit integers come back as the text GreptimeDB sent, so nothing is
// shifted into the computer's time zone or rounded (milliseconds kept).
const toConfig = (conn) => ({
  host: String(conn.host || '').trim(),
  port: portOf(conn),
  user: String(conn.username || '').trim(),
  password: conn.password || '',
  database: databaseOf(conn),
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
  // Drops the connection from the pool (after Stop closed it).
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

// GreptimeDB's connection_id() is 0, so `KILL QUERY <connection id>` cannot
// name a statement. Each running statement is a row of
// information_schema.process_list instead, with an id such as
// '10.0.0.5:4001/17' and the `client` address of the connection that sent
// it. A connection learns its own client address once, with a lookup that
// finds itself by a random tag; Stop then kills that client's statements
// with KILL '<id>' from a second connection.
const clientAddresses = new WeakMap();

const whoAmI = async (client) => {
  if (clientAddresses.has(client)) return clientAddresses.get(client);
  const tag = `studio-whoami-${crypto.randomBytes(6).toString('hex')}`;
  let address = null;
  try {
    const { rows } = await run(client, {
      sql: `SELECT client FROM information_schema.process_list WHERE query LIKE '%${tag}%'`,
    });
    address = (rows && rows[0] && rows[0].client) || null;
  } catch {
    // process_list is missing on older servers: Stop then closes the
    // connection instead.
  }
  clientAddresses.set(client, address);
  return address;
};

// KILL takes the process id as a string.
const killStatement = (id) => `KILL '${String(id).replace(/\\/g, '\\\\').replace(/'/g, "''")}'`;

// Kills the statements of `address` from a second connection. Answers how
// many were killed.
const killClient = async (config, address) => {
  let other = null;
  try {
    // GreptimeDB refuses a sign-in without a database, so the second
    // connection uses the same one.
    other = await connectNew(config);
    const { rows } = await run(other, {
      sql: 'SELECT id FROM information_schema.process_list WHERE client = ?',
      values: [address],
    });
    let killed = 0;
    for (const row of rows || []) {
      try {
        await run(other, { sql: killStatement(row.id) });
        killed += 1;
      } catch {
        // It finished in between.
      }
    }
    return killed;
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

// Several statements in one run give mysql2 a list of results (and a list
// of field lists); the grid shows the last one.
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
    return `Nothing answers at ${error.address || 'the host'}:${error.port || ''}. Is GreptimeDB running, with its MySQL port (4002 by default) open?`;
  }
  if (error.code === 'ENOTFOUND') return `The host ${error.hostname || ''} was not found`;
  if (other && /PROTOCOL|handshake|ETIMEDOUT|ECONNRESET|timeout/i.test(`${error.code || ''} ${error.message || ''}`)) {
    return `Port ${port} is GreptimeDB's ${other} port. Studio uses the MySQL protocol: 4002 by default.`;
  }
  if (error.errno === 1045 || /access denied|auth/i.test(error.sqlMessage || '')) {
    return `${error.sqlMessage || error.message}. Check the user and password (GreptimeDB's user provider).`;
  }
  return error.sqlMessage || error.message || String(error);
};

// The test opens its own connection, so new settings are really tried.
// It also reads the server version (GreptimeDB reports 8.4.2-GreptimeDB-x).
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
  let handle = null;
  try {
    handle = acquire(conn);
    const client = await handle.client;
    if (ctx && ctx.onCancelable) {
      const address = await whoAmI(client);
      ctx.onCancelable(async () => {
        cancelled = true;
        let killed = 0;
        if (address) {
          try {
            killed = await killClient(handle.config, address);
          } catch {
            // Fall back to closing the connection.
          }
        }
        if (!killed) {
          // No process list, or nothing found: closing the connection
          // ends the statement on the server too.
          handle.discard();
          try {
            client.destroy();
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
    // 1317 ER_QUERY_INTERRUPTED: the KILL above ("Stream has been cancelled").
    return { success: false, error: cancelled || (error && error.errno === 1317) ? 'Query cancelled' : messageOf(error, conn) };
  } finally {
    if (handle) handle.release();
  }
};

// What a column is to GreptimeDB: the time index, a tag (part of the
// primary key) or a field.
const roleOf = (row) => {
  const semantic = String(row.SEMANTIC_TYPE || '').toUpperCase();
  if (semantic === 'TIMESTAMP' || row.COLUMN_KEY === 'TIME INDEX') return 'time index';
  if (semantic === 'TAG') return 'tag';
  return 'field';
};

// The type as the Data tree shows it: GreptimeDB's type, with the time
// index and tags marked, such as `timestamp(3) (time index)`.
const typeLabel = (row) => {
  const type = String(row.COLUMN_TYPE || row.DATA_TYPE || '');
  const role = roleOf(row);
  return role === 'field' ? type : `${type} (${role})`;
};

const quoteName = (name) => `\`${String(name).replace(/`/g, '``')}\``;

// The columns of a view, from the field list of `SELECT * ... LIMIT 0`,
// with the MySQL wire type as the type name. A view that cannot be read
// (a broken definition) shows with no columns.
const viewColumns = async (client, schema, name) => {
  try {
    const { fields } = await run(client, { sql: `SELECT * FROM ${quoteName(schema)}.${quoteName(name)} LIMIT 0` });
    const types = loadDriver().Types || {};
    return (fields || []).map((field, index) => ({
      name: field.name,
      typeName: String(types[field.columnType] || field.columnType || '').toLowerCase(),
      ordinalPosition: index + 1,
      primaryKeySequenceId: 0,
      columnDisplaySize: 0,
      scale: 0,
      precision: 0,
      columnProperties: [],
      autoincrement: false,
      primaryKey: false,
      nullable: true,
      foreignKeys: [],
    }));
  } catch {
    return [];
  }
};

// GreptimeDB names information_schema's columns in lower case (and folds
// unquoted aliases to lower case too): the rows are read with upper-case
// keys, whatever the server sends.
const upperKeys = ({ rows }) =>
  (rows || []).map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key.toUpperCase(), value])));

// The tables and views of every user database, from information_schema:
// each column with its role (columnProperties role: time index, tag or
// field); the tags are the primary key, in key order.
const extractSchema = async (conn) => {
  const handle = acquire(conn);
  try {
    const client = await handle.client;
    const where = `table_schema NOT IN (${SYSTEM_DATABASES.map(() => '?').join(', ')})`;
    const tableRows = upperKeys(
      await run(client, {
        sql: `SELECT table_schema, table_name, table_type, engine
                FROM information_schema.tables WHERE ${where}`,
        values: SYSTEM_DATABASES,
      }),
    );
    const columnRows = upperKeys(
      await run(client, {
        sql: `SELECT table_schema, table_name, column_name,
                     ordinal_position, data_type, column_type,
                     is_nullable, column_key, semantic_type,
                     numeric_precision, numeric_scale
                FROM information_schema.columns
               WHERE ${where}
               ORDER BY table_schema, table_name, ordinal_position`,
        values: SYSTEM_DATABASES,
      }),
    );
    let keyRows = [];
    try {
      keyRows = upperKeys(
        await run(client, {
          sql: `SELECT table_schema, table_name, column_name,
                       ordinal_position
                  FROM information_schema.key_column_usage
                 WHERE ${where} AND constraint_name = 'PRIMARY'`,
          values: SYSTEM_DATABASES,
        }),
      );
    } catch {
      // Then the tags are numbered in column order.
    }
    const columnKey = (row) => `${row.TABLE_SCHEMA}.${row.TABLE_NAME}.${row.COLUMN_NAME}`;
    const keyOrder = new Map(keyRows.map((row) => [columnKey(row), Number(row.ORDINAL_POSITION)]));
    const kinds = new Map(tableRows.map((row) => [`${row.TABLE_SCHEMA}.${row.TABLE_NAME}`, row.TABLE_TYPE]));
    const tagCount = new Map();
    const tables = new Map();
    columnRows.forEach((row) => {
      const key = `${row.TABLE_SCHEMA}.${row.TABLE_NAME}`;
      if (!tables.has(key)) {
        tables.set(key, {
          name: row.TABLE_NAME,
          type: /VIEW/i.test(kinds.get(key) || '') ? 'VIEW' : 'TABLE',
          schema: row.TABLE_SCHEMA,
          columns: [],
        });
      }
      const role = roleOf(row);
      let sequence = 0;
      if (role === 'tag') {
        tagCount.set(key, (tagCount.get(key) || 0) + 1);
        sequence = keyOrder.get(columnKey(row)) || tagCount.get(key);
      }
      tables.get(key).columns.push({
        name: row.COLUMN_NAME,
        typeName: typeLabel(row),
        ordinalPosition: Number(row.ORDINAL_POSITION),
        primaryKeySequenceId: sequence,
        columnDisplaySize: 0,
        scale: Number(row.NUMERIC_SCALE) || 0,
        precision: Number(row.NUMERIC_PRECISION) || 0,
        columnProperties: [{ key: 'role', value: role }],
        autoincrement: false,
        primaryKey: sequence > 0,
        // The time index cannot be null.
        nullable: role !== 'time index' && String(row.IS_NULLABLE).toUpperCase() === 'YES',
        foreignKeys: [],
      });
    });
    // GreptimeDB lists no columns of a view in information_schema (and
    // DESCRIBE shows none): they are read from an empty SELECT instead.
    for (const row of tableRows) {
      const key = `${row.TABLE_SCHEMA}.${row.TABLE_NAME}`;
      if (tables.has(key) || !/VIEW/i.test(row.TABLE_TYPE || '')) continue;
      tables.set(key, {
        name: row.TABLE_NAME,
        type: 'VIEW',
        schema: row.TABLE_SCHEMA,
        columns: await viewColumns(client, row.TABLE_SCHEMA, row.TABLE_NAME),
      });
    }
    return { tables: Array.from(tables.values()) };
  } catch (error) {
    throw new Error(messageOf(error, conn));
  } finally {
    handle.release();
  }
};

// The databases of the server, for the form's database picker.
const listDatabases = async (conn) => {
  await validate(conn);
  let client = null;
  try {
    // GreptimeDB refuses a sign-in without a database: the form's database
    // (public when empty) is used.
    client = await connectNew(toConfig(conn));
    const { rows } = await run(client, { sql: 'SHOW DATABASES', rowsAsArray: true });
    return rows.map((row) => String(row[0])).filter((name) => !isSystemDatabase(name)).sort();
  } catch (error) {
    throw new Error(messageOf(error, conn));
  } finally {
    if (client) await closeConnection(client);
  }
};

const sameTarget = (a, b) =>
  String(a.host || '').trim().toLowerCase() === String(b.host || '').trim().toLowerCase() &&
  portOf(a) === portOf(b) &&
  databaseOf(a) === databaseOf(b);

const nameHint = (conn) => databaseOf(conn) || conn.host || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to GreptimeDB, a time-series database, over the MySQL protocol. ' +
  'Its SQL is MySQL-flavoured with Apache DataFusion functions. Quote identifiers with backticks; unquoted names fold to lower case. ' +
  'Limit rows with LIMIT n OFFSET m. A database is what a schema is elsewhere (public by default): address objects as database.table. ' +
  'Every table has exactly one TIME INDEX column (a timestamp, never null); its PRIMARY KEY columns are tags (series labels), the rest are fields. ' +
  'CREATE TABLE needs a TIME INDEX, e.g. CREATE TABLE t (host STRING, ts TIMESTAMP TIME INDEX, v DOUBLE, PRIMARY KEY(host)). ' +
  'There is no UPDATE: inserting a row with the same tags and time index replaces it. DELETE works. CREATE TABLE AS SELECT and RENAME TABLE are not supported. ' +
  "Time buckets: date_bin('5 minutes'::INTERVAL, ts) or the range query SELECT ts, host, avg(v) RANGE '10m' FROM t ALIGN '5m' BY (host), with an optional FILL PREV|LINEAR|NULL|<value> after RANGE '10m' or at the end of the ALIGN clause. " +
  'Filter recent data with ts >= now() - INTERVAL \'1\' HOUR (or now() - \'1 hour\'::INTERVAL); INTERVAL \'5 minutes\' without a unit keyword is refused. ' +
  "PromQL runs through TQL: TQL EVAL (<start>, <end>, '<step>') <promql>, where a table is a metric and a field is chosen with {__field__=\"name\"}, " +
  "e.g. TQL EVAL (now() - '1 hour'::INTERVAL, now(), '1m') avg by (host) (cpu{__field__=\"usage\"}). " +
  'SHOW CREATE TABLE t shows the time index, tags and indexes; information_schema.columns has semantic_type (TAG, FIELD, TIMESTAMP).';

exports.activate = (api) => {
  // From here on Studio can save, test and query GreptimeDB connections
  // and show their tables. Removed again when the extension is disabled.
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
  // The form's database picker. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('greptimedb:list-databases', async (_event, conn) => {
    try {
      return { ok: true, items: await listDatabases(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('GreptimeDB connections are available');
};

exports.deactivate = () => closeAllClients();

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a SELECT with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// GreptimeDB does not keep the order of an ORDER BY inside a derived table,
// so the cap is put on the query itself instead. A query that already
// limits its rows is left wrapped. TQL, SHOW, DESCRIBE and EXPLAIN cannot
// sit inside a derived table, so they run as written, without the cap.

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
  if (!['SELECT', 'WITH', 'VALUES'].includes(words[0])) return body;
  if (words.includes('LIMIT') || words.includes('FETCH') || words.includes('OFFSET')) return sql;
  // A trailing line comment would swallow the LIMIT, hence the new line.
  return `${body}\nLIMIT ${n}`;
}

// For the extension's own tests.
exports.internals = {
  descriptor,
  toConfig,
  validate,
  test,
  query,
  extractSchema,
  listDatabases,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  uniqueNames,
  lastResult,
  roleOf,
  typeLabel,
  toCell,
  studioPaging,
  killStatement,
  quoteName,
  closeAllClients,
  clients,
  SYSTEM_DATABASES,
  setDriver: (fake) => {
    driver = fake;
  },
};
