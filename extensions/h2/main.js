// Main-process half of the H2 extension: how Studio reaches an H2 Database
// 2.x server (org.h2.tools.Server started with -pg).
//
// H2 is a Java SQL database. Its server has a TCP port (9092) that only
// H2's own JDBC driver speaks, and a PostgreSQL-compatible port (5435) for
// clients of the PostgreSQL wire protocol. Studio uses the second one with
// node-postgres (`pg`), a pure-JavaScript driver bundled into vendor/pg.js,
// so the extension needs no Java and installs as it is.
//
// What H2's PostgreSQL server does, and what that means here:
// - It opens every database with MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;
//   DEFAULT_NULL_ORDERING=HIGH. Unquoted names fold to lower case. A
//   database made with other settings (H2's defaults fold to upper case)
//   cannot be opened through this port: the server drops the connection.
// - It drops the connection without a message on every sign-in error (a
//   wrong password, a path outside the server's base folder, a database
//   that does not exist); messageOf says what to check.
// - Its pg_catalog is a small imitation, so the Data tree reads H2's own
//   INFORMATION_SCHEMA, which is complete in H2 2.x.
// - It answers PostgreSQL cancel requests (process id and secret key from
//   the start-up), which is how Stop works.
//
// A saved connection looks like:
//   { type: 'h2', name, host, port, database, schema, username, password }
//
// database is the path the server opens, as in a JDBC URL after
// jdbc:h2:tcp://host/ : ~/demo (the server user's home), ./demo (the
// server's base folder, -baseDir), or an absolute path. schema (optional)
// is set with SET SCHEMA on each new session, so unqualified names find it.

const net = require('net');

const DEFAULT_PORT = 5435;
const DEFAULT_DATABASE = '~/demo';
const DEFAULT_USER = 'sa';
const CLIENT_IDLE_MS = 5 * 60 * 1000;
// How long Stop waits for a cancel request to end the statement before it
// tries CANCEL_SESSION, and then before it closes the connection.
const CANCEL_GRACE_MS = 2500;
// Schemas H2 keeps for itself; not shown in the Data tree.
const SYSTEM_SCHEMAS = ['information_schema', 'pg_catalog'];
// The PostgreSQL protocol's cancel request code (1234 << 16 | 5678).
const CANCEL_REQUEST_CODE = 80877102;

// The same facts are given to `api.connections.register` in renderer.js.
// There is no dbt adapter for H2, so there is no dbt profile.
const descriptor = {
  type: 'h2',
  displayName: 'H2 Database',
  aliases: ['h2database', 'h2db'],
  capabilities: { dbt: false },
  sql: { rules: { quote: 'double', folding: 'lower', limit: 'limit' } },
};

const hostOf = (conn) => String(conn.host || '').trim();
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const databaseOf = (conn) => String(conn.database || '').trim() || DEFAULT_DATABASE;
const userOf = (conn) => String(conn.username || '').trim() || DEFAULT_USER;
const schemaOf = (conn) => String(conn.schema || '').trim();
// A double-quoted identifier: names are case-sensitive once quoted.
const quoteIdent = (name) => `"${String(name).replace(/"/g, '""')}"`;

// ------------------------------------------------------------ the driver

let driver = null;
const loadDriver = () => {
  if (!driver) driver = require('./vendor/pg.js');
  return driver;
};

// The pg client settings of a saved connection. H2's PostgreSQL server
// has no TLS.
const toConfig = (conn) => ({
  host: hostOf(conn),
  port: portOf(conn),
  user: userOf(conn),
  password: conn.password || '',
  database: databaseOf(conn),
  ssl: false,
  application_name: 'Rosetta DBT Studio',
  connectionTimeoutMillis: 30000,
});

// The client settings plus the schema, which is not a start-up setting on
// H2's PostgreSQL server: it is set after the sign-in.
const toSessionConfig = (conn) => ({ ...toConfig(conn), schema: schemaOf(conn) });

// One client per distinct connection settings, reused for queries; a
// client unused for five minutes is closed. Queries on one client run one
// after the other, as in one H2 session.
const clients = new Map();
let sweeper = null;

const closeClient = async (key) => {
  const entry = clients.get(key);
  if (!entry) return;
  clients.delete(key);
  try {
    const { client } = await entry.session;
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
  const { schema, ...settings } = config;
  const client = new pg.Client(settings);
  await client.connect();
  if (schema) {
    try {
      await client.query(`SET SCHEMA ${quoteIdent(schema)}`);
    } catch (error) {
      client.end().catch(() => {});
      throw error;
    }
  }
  return client;
};

// A connected client and its H2 session id (for CANCEL_SESSION).
const openSession = async (config) => {
  const client = await connectNew(config);
  let sessionId = null;
  try {
    const result = await client.query('SELECT SESSION_ID() AS sid');
    sessionId = Number(result.rows[0].sid);
  } catch {
    // Not H2, or an older H2: Stop then uses the cancel request only.
  }
  return { client, sessionId };
};

const acquire = (conn) => {
  const config = toSessionConfig(conn);
  const key = JSON.stringify(config);
  let entry = clients.get(key);
  if (!entry) {
    entry = { session: openSession(config), active: 0, lastUsed: Date.now(), config };
    clients.set(key, entry);
    entry.session
      .then(({ client }) => {
        // A client the server dropped is not reused.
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
  const drop = () => {
    if (clients.get(key) === entry) clients.delete(key);
  };
  return { session: entry.session, config: entry.config, release, drop };
};

const closeAllClients = async () => {
  if (sweeper) {
    clearInterval(sweeper);
    sweeper = null;
  }
  await Promise.all(Array.from(clients.keys()).map(closeClient));
};

// Sends a PostgreSQL cancel request on a new socket: 16 bytes (length,
// code, process id, secret key). H2's PostgreSQL server cancels the
// statement of that session; the socket is closed without an answer.
const sendCancelRequest = ({ host, port }, processID, secretKey) =>
  new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const done = (ok) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(5000, () => done(false));
    socket.once('connect', () => {
      const packet = Buffer.alloc(16);
      packet.writeInt32BE(16, 0);
      packet.writeInt32BE(CANCEL_REQUEST_CODE, 4);
      packet.writeInt32BE(processID | 0, 8);
      packet.writeInt32BE(secretKey | 0, 12);
      socket.end(packet);
    });
    socket.once('close', () => done(true));
    socket.once('error', () => done(false));
  });

// Errors in words a user can act on.
const messageOf = (error) => {
  if (!error) return 'Unknown error';
  if (error.code === 'ECONNREFUSED') {
    return `Nothing answers at ${error.address || 'the host'}:${error.port || ''}. Is the H2 server running with -pg (and -pgAllowOthers for other computers) on this port?`;
  }
  if (error.code === 'ENOTFOUND') return `The host ${error.hostname || ''} was not found`;
  const text = error.message || String(error);
  // H2's PostgreSQL server closes the socket without a message when the
  // sign-in or opening the database fails.
  if (/Connection terminated unexpectedly/i.test(text) || error.code === 'ECONNRESET') {
    return [
      'The H2 server closed the connection while signing in or opening the database. Check:',
      '- the user and password;',
      '- the database path (~/name, ./name or an absolute path) is inside the server\'s base folder (-baseDir), and exists (or the server runs with -ifNotExists);',
      '- the database was made with the settings the PostgreSQL server uses (MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DEFAULT_NULL_ORDERING=HIGH): a database made with H2\'s defaults cannot be opened on this port.',
      'The H2 server\'s log names the reason.',
    ].join('\n');
  }
  const parts = [text];
  if (error.detail) parts.push(`DETAIL: ${error.detail}`);
  if (error.hint) parts.push(`HINT: ${error.hint}`);
  if (/Column "[a-z_]+\.x" not found/i.test(text) && /SYSTEM_RANGE/i.test(text)) {
    parts.push('Names fold to lower case on this port: SYSTEM_RANGE\'s column is "X" (quoted).');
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

// Column names for a row object: SQL allows repeated ones.
const uniqueNames = (fields) => {
  const seen = new Map();
  return fields.map((field, index) => {
    const base = field && field.name ? field.name : `column${index + 1}`;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
};

// Dates, times, timestamps, BIGINT and NUMERIC come back as the text H2
// sent, so nothing is shifted into the computer's time zone or rounded.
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
  if (!hostOf(conn)) throw new Error('Host is required');
  if (conn.port !== undefined && conn.port !== '' && conn.port !== null) {
    const port = Number(conn.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Port must be a number between 1 and 65535');
    }
  }
  if (!String(conn.database || '').trim()) {
    throw new Error('Database is required: the path the server opens, such as ~/demo or ./demo');
  }
  if (/^jdbc:/i.test(String(conn.database).trim())) {
    throw new Error('Database is the path only (such as ~/demo), not a JDBC URL');
  }
  if (/[;]/.test(String(conn.database))) {
    throw new Error('The database path cannot hold settings (;KEY=value): H2\'s PostgreSQL server sets them itself');
  }
};

// The test opens its own connection, so new settings are really tried.
const test = async (conn) => {
  await validate(conn);
  let client = null;
  try {
    client = await connectNew(toSessionConfig(conn));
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

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Stop: a PostgreSQL cancel request first. If the statement still runs
// after a moment, CANCEL_SESSION(<id>) from a second connection (needs an
// admin user, such as sa). If even that does not end it, the connection is
// closed: H2 then rolls back what the session had not committed, and the
// next query opens a new connection.
const makeCancel = (handle, client, sessionId, isDone, options = {}) => async () => {
  const grace = options.graceMs === undefined ? CANCEL_GRACE_MS : options.graceMs;
  await sendCancelRequest(handle.config, client.processID, client.secretKey);
  await wait(grace);
  if (isDone()) return;
  if (sessionId !== null && sessionId !== undefined) {
    let other = null;
    try {
      other = await connectNew({ ...handle.config, schema: '' });
      await other.query('CALL CANCEL_SESSION($1)', [sessionId]);
    } catch {
      // Not an admin, or the statement already finished.
    } finally {
      if (other) other.end().catch(() => {});
    }
    await wait(grace);
    if (isDone()) return;
  }
  handle.drop();
  client.end().catch(() => {});
};

const query = async (conn, studioSql, ctx, options) => {
  const sql = studioPaging(studioSql);
  let cancelled = false;
  let finished = false;
  let handle = null;
  try {
    handle = acquire(conn);
    const { client, sessionId } = await handle.session;
    if (ctx && ctx.onCancelable) {
      const cancel = makeCancel(handle, client, sessionId, () => finished, options);
      ctx.onCancelable(async () => {
        cancelled = true;
        await cancel();
      });
    }
    const result = await client.query({ text: sql, rowMode: 'array', types: typesFor() });
    // Several statements in one run return several results; the grid shows
    // the last one.
    const last = Array.isArray(result) ? result[result.length - 1] : result;
    const fields = (last && last.fields) || [];
    if (!fields.length) {
      return { success: true, data: [], fields: [], rowCount: Number(last && last.rowCount) || 0 };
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
      // 57014 is query_canceled; H2 also uses its own code 57014.
      error: cancelled || code === '57014' ? 'Query cancelled' : messageOf(error),
    };
  } finally {
    finished = true;
    if (handle) handle.release();
  }
};

// Readable type names from INFORMATION_SCHEMA.COLUMNS: character
// varying(20), numeric(8,2), timestamp(6) with time zone, integer array.
const typeLabel = (row) => {
  const type = String(row.data_type || '').toLowerCase();
  const length = Number(row.character_maximum_length) || 0;
  if (length && /^(character|binary|bit)/.test(type) && !/large object/.test(type) && length < 1000000000) {
    return `${type}(${length})`;
  }
  if ((type === 'numeric' || type === 'decimal') && row.numeric_precision) {
    return `${type}(${row.numeric_precision},${row.numeric_scale || 0})`;
  }
  if (type === 'array' && row.element_type) return `${String(row.element_type).toLowerCase()} array`;
  return type;
};

const schemaFilter = (col) => `LOWER(${col}) NOT IN (${SYSTEM_SCHEMAS.map((name) => `'${name}'`).join(', ')})`;

// The tables and views of the database (every user schema), from H2's own
// INFORMATION_SCHEMA. An array column's element type is in
// ELEMENT_TYPES (H2 2.x).
const columnsSql = () => `
SELECT c.table_schema, c.table_name, t.table_type, c.column_name, c.ordinal_position,
       c.data_type, c.is_nullable, c.column_default, c.is_identity,
       c.character_maximum_length, c.numeric_precision, c.numeric_scale,
       e.data_type AS element_type
  FROM information_schema.columns AS c
  JOIN information_schema.tables AS t
    ON t.table_schema = c.table_schema AND t.table_name = c.table_name
  LEFT JOIN information_schema.element_types AS e
    ON e.object_schema = c.table_schema AND e.object_name = c.table_name
   AND e.object_type = 'TABLE' AND e.collection_type_identifier = c.dtd_identifier
 WHERE ${schemaFilter('c.table_schema')}
 ORDER BY c.table_schema, c.table_name, c.ordinal_position`;

const keysSql = () => `
SELECT kcu.table_schema, kcu.table_name, kcu.column_name, kcu.ordinal_position,
       tc.constraint_type, tc.constraint_name,
       ref.table_schema AS ref_schema, ref.table_name AS ref_table, ref.column_name AS ref_column
  FROM information_schema.table_constraints AS tc
  JOIN information_schema.key_column_usage AS kcu
    ON kcu.constraint_schema = tc.constraint_schema AND kcu.constraint_name = tc.constraint_name
  LEFT JOIN information_schema.referential_constraints AS rc
    ON tc.constraint_type = 'FOREIGN KEY'
   AND rc.constraint_schema = tc.constraint_schema AND rc.constraint_name = tc.constraint_name
  LEFT JOIN information_schema.key_column_usage AS ref
    ON ref.constraint_schema = rc.unique_constraint_schema AND ref.constraint_name = rc.unique_constraint_name
   AND ref.ordinal_position = kcu.position_in_unique_constraint
 WHERE tc.constraint_type IN ('PRIMARY KEY', 'FOREIGN KEY')
   AND ${schemaFilter('tc.table_schema')}`;

const isAutoIncrement = (row) =>
  row.is_identity === 'YES' || /^(NEXT VALUE FOR|nextval\()/i.test(String(row.column_default || ''));

const extractSchema = async (conn) => {
  const handle = acquire(conn);
  try {
    const { client } = await handle.session;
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
          type: /VIEW/i.test(row.table_type || '') ? 'VIEW' : 'TABLE',
          schema: row.table_schema,
          columns: [],
        });
      }
      const sequence = primary.get(columnKey(row)) || 0;
      const length = Number(row.character_maximum_length) || 0;
      tables.get(key).columns.push({
        name: row.column_name,
        typeName: typeLabel(row),
        ordinalPosition: Number(row.ordinal_position),
        primaryKeySequenceId: sequence,
        columnDisplaySize: (length < 1000000000 ? length : 0) || Number(row.numeric_precision) || 0,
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

// The schemas of the database, for the form's schema list.
const listSchemas = async (conn) => {
  await validate(conn);
  let client = null;
  try {
    client = await connectNew(toConfig(conn));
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

// The last part of the path: demo for ~/demo.
const nameHint = (conn) => {
  const parts = databaseOf(conn).split(/[\\/]/).filter((part) => part && part !== '~' && part !== '.');
  return parts.length ? parts[parts.length - 1] : conn.host || conn.name;
};

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to H2 Database 2.x through its PostgreSQL-compatible server, which opens the database in PostgreSQL mode with lower-case name folding. ' +
  'Write H2 SQL: double-quoted identifiers (unquoted names fold to lower case), LIMIT n OFFSET m or FETCH FIRST n ROWS ONLY, CTEs (also recursive), window functions, MERGE INTO ... KEY (...) VALUES, sequences and identity columns, ARRAY and JSON types. ' +
  'For metadata query information_schema (tables, columns, table_constraints, key_column_usage, indexes, sessions); pg_catalog is only a small imitation. ' +
  'Useful functions: H2VERSION(), DATABASE_PATH(), SESSION_ID(), SYSTEM_RANGE(start, end) (its column is "X", quoted), CURRENT_TIMESTAMP, DATEADD, DATEDIFF. There is no pg_sleep.';

exports.activate = (api) => {
  // From here on Studio can save, test and query H2 connections and show
  // their tables. There is no dbt adapter for H2, so there is no dbt
  // profile. Removed again when the extension is disabled.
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
    integrations: {},
  });
  // The form's schema list. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('h2:list-schemas', async (_event, conn) => {
    try {
      return { ok: true, items: await listSchemas(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('H2 connections are available');
};

exports.deactivate = () => closeAllClients();

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a SELECT with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// A derived table need not keep the order of an ORDER BY inside it, so the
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
  toSessionConfig,
  quoteIdent,
  typeLabel,
  uniqueNames,
  toCell,
  studioPaging,
  sendCancelRequest,
  columnsSql,
  keysSql,
  closeAllClients,
  clients,
  SYSTEM_SCHEMAS,
  DEFAULT_PORT,
  DEFAULT_DATABASE,
  DEFAULT_USER,
  CANCEL_REQUEST_CODE,
  setDriver: (fake) => {
    driver = fake;
  },
};
