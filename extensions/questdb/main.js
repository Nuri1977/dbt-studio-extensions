// Main-process half of the QuestDB extension: how Studio reaches QuestDB,
// the time-series database (open source QuestDB, QuestDB Enterprise, or
// the `questdb/questdb` Docker image).
//
// QuestDB speaks the PostgreSQL wire protocol on port 8812, so queries go
// through node-postgres (`pg`), a pure-JavaScript driver. It is bundled
// into vendor/pg.js, so the extension has no native parts and installs as
// it is. `.build/` holds what rebuilds that file.
//
// A saved connection looks like:
//   { type: 'questdb', name, host, port, database, username, password,
//     sslmode, dbtPort }
//
// sslmode is one of disable, require, verify-ca, verify-full (as libpq).
// Open source QuestDB has no TLS; QuestDB Enterprise can have it. QuestDB
// has one database (its name is not checked; `qdb` by convention) and one
// schema, `public`. The default login is admin / quest. dbtPort is the
// port the dbt adapter uses (QWP, 9000 by default), not the PostgreSQL
// port.

const DEFAULT_PORT = 8812;
const DEFAULT_DBT_PORT = 9000;
const DEFAULT_DATABASE = 'qdb';
const SCHEMA = 'public';
const DEFAULT_USER = 'admin';
const SSL_MODES = ['disable', 'require', 'verify-ca', 'verify-full'];
const CLIENT_IDLE_MS = 5 * 60 * 1000;

// The same facts are given to `api.connections.register` in renderer.js.
// QuestDB keeps a name as it was written and compares names without
// regard to case, quoted or not: folding none.
const descriptor = {
  type: 'questdb',
  displayName: 'QuestDB',
  aliases: ['quest', 'questdb-cloud'],
  capabilities: { dbt: true },
  sql: { rules: { quote: 'double', folding: 'none', limit: 'limit' } },
  lineageDialect: 'postgres',
};

const hostOf = (conn) => String(conn.host || '').trim();
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const dbtPortOf = (conn) => Number(conn.dbtPort) || DEFAULT_DBT_PORT;
const sslModeOf = (conn) => (SSL_MODES.includes(conn.sslmode) ? conn.sslmode : 'disable');
const databaseOf = (conn) => String(conn.database || '').trim() || DEFAULT_DATABASE;
const isTemplated = (value) => typeof value === 'string' && value.includes('{{');

// ------------------------------------------------------------------ dbt

// Studio sets db-password-<name> only when a password is stored, and dbt
// stops on an env_var that is not set, so the password reference gets an
// empty default: {{ env_var("db-password-x", "") }}.
const withEmptyDefault = (ref) =>
  typeof ref === 'string' ? ref.replace(/^\{\{\s*env_var\((["'])([^"']+)\1\)\s*\}\}$/, '{{ env_var("$2", "") }}') : ref;

// The adapter `dbt-questdb` (type `questdb`), from QuestDB. Its fields
// follow QuestDB's documentation (questdb.com, "dbt connector"): it talks
// QWP to the HTTP port (9000), not the PostgreSQL port, and takes host,
// port, username, password, tls, tls_verify, schema and threads. QuestDB
// gives it to QuestDB Enterprise customers as a wheel; it is not on PyPI,
// so this profile has not been run against the adapter.
const dbtSupport = {
  adapterType: 'questdb',
  adapterPackage: 'dbt-questdb',
  toProfileOutput: (conn, refs) => {
    const output = {
      type: 'questdb',
      host: hostOf(conn),
      port: dbtPortOf(conn),
      username: refs.env('user'),
      password: withEmptyDefault(refs.env('password')),
      schema: SCHEMA,
      threads: 4,
    };
    const mode = sslModeOf(conn);
    if (mode !== 'disable') {
      output.tls = true;
      // require: encrypted, certificate not checked (as libpq).
      if (mode === 'require') output.tls_verify = false;
    }
    return output;
  },
  // For a dbt project that is cloned or imported: the connection settings
  // of its profiles.yml. Secrets are asked for. `addr` (a list of
  // host:port) gives the first node.
  fromProfileOutput: (output) => {
    const user = output.username || output.user;
    const first = typeof output.addr === 'string' ? output.addr.split(',')[0].trim() : '';
    const [addrHost, addrPort] = first ? first.split(':') : [];
    const tls = output.tls === true || output.tls === 'true';
    const verify = !(output.tls_verify === false || output.tls_verify === 'false');
    const result = {
      host: addrHost || output.host,
      port: DEFAULT_PORT,
      dbtPort: Number(addrPort || output.port) || DEFAULT_DBT_PORT,
      database: DEFAULT_DATABASE,
      sslmode: tls ? (verify ? 'verify-full' : 'require') : 'disable',
    };
    if (user && !isTemplated(user)) result.username = user;
    return result;
  },
};

// ------------------------------------------------------------- Rosetta

// QuestDB takes the PostgreSQL JDBC driver (org.postgresql). The user name
// and password are not in the URL: Studio writes them to main.conf as
// `${db-user-<name>}` and `${db-password-<name>}`.
const rosettaSupport = {
  toJdbcUrl: (conn) =>
    `jdbc:postgresql://${hostOf(conn)}:${portOf(conn)}/${encodeURIComponent(databaseOf(conn))}?sslmode=${sslModeOf(conn)}`,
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

// Errors in words a user can act on, with the server's DETAIL and HINT.
// QuestDB sends its errors with SQLSTATE 00000 and the message alone
// ("table does not exist [table=nope]").
const messageOf = (error) => {
  if (!error) return 'Unknown error';
  if (error.code === 'ECONNREFUSED') {
    return `Nothing answers at ${error.address || 'the host'}:${error.port || ''}. Is QuestDB running, with its PostgreSQL port (8812) open?`;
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

// Dates, timestamps and big numbers come back as the text QuestDB sent, so
// nothing is shifted into the computer's time zone or rounded. QuestDB
// sends TIMESTAMP, TIMESTAMP_NS and DATE as timestamp (1114), LONG as int8
// (20) and DECIMAL as numeric (1700).
const TEXT_TYPES = [1082, 1083, 1114, 1184, 1266, 20, 1700];
const typesFor = () => {
  const pg = loadDriver();
  return {
    getTypeParser: (oid, format) =>
      TEXT_TYPES.includes(oid) ? (value) => value : pg.types.getTypeParser(oid, format),
  };
};

// ----------------------------------------------------- what Studio calls

// Host, ports and user: enough to reach the server.
const validate = async (conn) => {
  if (!hostOf(conn)) throw new Error('Host is required');
  for (const [field, label] of [
    ['port', 'Port'],
    ['dbtPort', 'dbt port'],
  ]) {
    if (conn[field] !== undefined && conn[field] !== '' && conn[field] !== null) {
      const port = Number(conn[field]);
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error(`${label} must be a number between 1 and 65535`);
      }
    }
  }
  if (!conn.username || !String(conn.username).trim()) throw new Error('User is required');
  if (conn.sslmode && !SSL_MODES.includes(conn.sslmode)) {
    throw new Error(`Unknown SSL mode "${conn.sslmode}"`);
  }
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

// Stop: QuestDB answers the PostgreSQL cancel request (the backend key the
// client got when it connected), sent on a short-lived second socket.
// Tried live: the statement ends with "cancelled by user" and the first
// connection keeps working. (query_activity() with CANCEL QUERY was tried
// first, but query_activity() shows a statement without its comments, so a
// comment tag cannot find it.)
const sendCancel = (config, target) =>
  new Promise((resolve) => {
    const pg = loadDriver();
    const con = new pg.Connection();
    let settled = false;
    let timer = null;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    timer = setTimeout(() => {
      if (con.stream && con.stream.destroy) con.stream.destroy();
      done();
    }, 5000);
    con.on('error', done);
    con.on('end', done);
    con.on('connect', () => {
      con.cancel(target.processID, target.secretKey);
      if (con.stream && con.stream.end) con.stream.end();
      done();
    });
    con.connect(config.port, config.host);
  });

// A statement QuestDB ended on Stop, or a PostgreSQL query_canceled.
const isCancelled = (error) =>
  Boolean(error) && (error.code === '57014' || /cancelled by user/i.test(String(error.message || '')));

const query = async (conn, studioSql, ctx) => {
  const sql = studioPaging(studioSql);
  let cancelled = false;
  let finished = false;
  let handle = null;
  try {
    handle = acquire(conn);
    const pending = handle.client;
    const { config } = handle;
    if (ctx && ctx.onCancelable) {
      ctx.onCancelable(async () => {
        if (finished) return;
        cancelled = true;
        try {
          const client = await pending;
          // Only while this statement still runs, so a later one on the
          // same connection is not hit.
          if (!finished && client.processID !== undefined) await sendCancel(config, client);
        } catch {
          // It never connected, or the statement already finished.
        }
      });
    }
    const client = await pending;
    const result = await client.query({ text: sql, rowMode: 'array', types: typesFor() });
    finished = true;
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
    finished = true;
    return { success: false, error: cancelled || isCancelled(error) ? 'Query cancelled' : messageOf(error) };
  } finally {
    if (handle) handle.release();
  }
};

// The tables, views and materialized views (QuestDB has the one schema,
// public) from information_schema, with QuestDB's own type names from
// table_columns('<table>'): LONG, SYMBOL, DOUBLE, DECIMAL(10,2),
// TIMESTAMP. The designated timestamp shows as "TIMESTAMP (designated)".
// QuestDB has no primary or foreign keys.
const tablesSql = 'SELECT table_schema, table_name, table_type FROM information_schema.tables ORDER BY table_name';
const columnsSql =
  'SELECT table_name, column_name, ordinal_position, data_type FROM information_schema.columns ORDER BY table_name, ordinal_position';
const tableColumnsSql = (table) =>
  `SELECT "column", type, designated FROM table_columns('${String(table).replace(/'/g, "''")}')`;

const isTrue = (value) => value === true || value === 't' || value === 'true';

// QuestDB's own type name, or information_schema's when table_columns()
// did not answer.
const typeLabel = (column) => {
  const type = String(column.type || column.data_type || '');
  return isTrue(column.designated) ? `${type} (designated)` : type;
};

// DECIMAL(10,2) -> precision 10, scale 2.
const decimalOf = (type) => {
  const match = /^DECIMAL\((\d+),\s*(\d+)\)/i.exec(String(type || ''));
  return match ? { precision: Number(match[1]), scale: Number(match[2]) } : { precision: 0, scale: 0 };
};

const extractSchema = async (conn) => {
  const handle = acquire(conn);
  try {
    const client = await handle.client;
    const tables = (await client.query(tablesSql)).rows || [];
    const fallback = new Map();
    ((await client.query(columnsSql)).rows || []).forEach((row) => {
      const list = fallback.get(row.table_name) || [];
      list.push({ column: row.column_name, data_type: row.data_type, designated: false });
      fallback.set(row.table_name, list);
    });
    const result = [];
    for (const table of tables) {
      let columns;
      try {
        columns = (await client.query(tableColumnsSql(table.table_name))).rows || [];
      } catch {
        columns = fallback.get(table.table_name) || [];
      }
      result.push({
        name: table.table_name,
        type: /VIEW/i.test(table.table_type || '') ? 'VIEW' : 'TABLE',
        schema: table.table_schema || SCHEMA,
        columns: columns.map((column, index) => {
          const { precision, scale } = decimalOf(column.type);
          return {
            name: column.column,
            typeName: typeLabel(column),
            ordinalPosition: index + 1,
            primaryKeySequenceId: 0,
            columnDisplaySize: precision,
            scale,
            precision,
            columnProperties: [],
            autoincrement: false,
            primaryKey: false,
            // The designated timestamp cannot be null.
            nullable: !isTrue(column.designated),
            foreignKeys: [],
          };
        }),
      });
    }
    return { tables: result };
  } catch (error) {
    throw new Error(messageOf(error));
  } finally {
    handle.release();
  }
};

// QuestDB has one database, so the host and port name the target.
const sameTarget = (a, b) => hostOf(a).toLowerCase() === hostOf(b).toLowerCase() && portOf(a) === portOf(b);

const nameHint = (conn) => conn.host || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to QuestDB, a time-series database that speaks the PostgreSQL protocol. ' +
  'Write QuestDB SQL: double-quoted identifiers (names are compared without regard to case), one schema (public). ' +
  'Limit rows with LIMIT n; a range is LIMIT lo, hi (there is no OFFSET or FETCH). ' +
  "A table usually has a designated timestamp (CREATE TABLE ... TIMESTAMP(ts) PARTITION BY DAY); table_columns('t') shows it, tables() lists tables. " +
  'Time series: SAMPLE BY 1h (with FILL, ALIGN TO CALENDAR) buckets rows by time, LATEST ON ts PARTITION BY sym gives the last row per key, ' +
  "WHERE ts IN '2024-01' or ts IN '2024-01-02;1d' filters by a time interval, ASOF JOIN / LT JOIN / SPLICE JOIN match rows by time (INNER, LEFT, RIGHT, FULL and CROSS joins work too). " +
  'Types include SYMBOL (repeated strings, indexed by key), LONG, DOUBLE, DECIMAL(p,s) (literals like 12.50m), TIMESTAMP, TIMESTAMP_NS, UUID, IPV4 and DOUBLE[] arrays. ' +
  "Useful functions: count(), dateadd('d', 1, ts), datediff('d', a, b), timestamp_floor('1h', ts), now(), long_sequence(n) to generate n rows. " +
  'There is no DELETE (drop partitions or TRUNCATE TABLE instead); UPDATE works. New rows in WAL tables become visible shortly after they are written. ' +
  'Always add LIMIT to exploratory queries.';

exports.activate = (api) => {
  // From here on Studio can save, test and query QuestDB connections, show
  // their tables, write dbt profiles and give the Rosetta CLI a JDBC URL.
  // Removed again when the extension is disabled.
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
  api.log.info('QuestDB connections are available');
};

exports.deactivate = () => closeAllClients();

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a SELECT with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// A derived table does not keep the order of an ORDER BY inside it, so the
// cap is put on the query itself instead. A query that already limits its
// rows, or is not a SELECT (SHOW TABLES, a bare table name), is left
// wrapped; QuestDB answers the wrapper for those.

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
  // Only a SELECT (or WITH) takes a LIMIT: QuestDB refuses one after SHOW.
  if (!['SELECT', 'WITH'].includes(words[0])) return sql;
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
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  typeLabel,
  decimalOf,
  uniqueNames,
  toCell,
  withEmptyDefault,
  studioPaging,
  closeAllClients,
  clients,
  SCHEMA,
  DEFAULT_USER,
  setDriver: (fake) => {
    driver = fake;
  },
};
