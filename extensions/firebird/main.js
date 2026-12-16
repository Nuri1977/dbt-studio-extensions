// Main-process half of the Firebird extension: how Studio reaches a Firebird
// server (Firebird 3.0, 4.0 or 5.0).
//
// Queries go through node-firebird, a pure-JavaScript client for Firebird's
// wire protocol (SRP authentication, ChaCha / Arc4 wire encryption, op_cancel).
// It is bundled into vendor/node-firebird.js, so the extension has no native
// parts and needs no Firebird client library. `.build/` rebuilds that file.
//
// A saved connection looks like:
//   { type: 'firebird', name, host, port, database, username, password,
//     role, charset }
//
// `database` is the database as the server knows it: a file path on the
// server (/var/lib/firebird/data/studio.fdb, C:/data/studio.fdb) or an alias
// from the server's databases.conf. Firebird up to 5.0 has no schemas: one
// database is one namespace of tables and views, so the Data tree shows them
// without a schema (Studio's "default" group) and SQL names them unqualified.

const DEFAULT_PORT = 3050;
const DEFAULT_CHARSET = 'UTF8';
const CLIENT_IDLE_MS = 5 * 60 * 1000;
const CONNECT_TIMEOUT_MS = 30000;
// What node-firebird can encode and decode (its SupportedCharacterSet).
const CHARSETS = [
  'UTF8', 'NONE', 'WIN1250', 'WIN1251', 'WIN1252', 'WIN1253', 'WIN1254', 'WIN1255', 'WIN1256', 'WIN1257', 'WIN1258',
  'ISO8859_1', 'ISO8859_2', 'ISO8859_3', 'ISO8859_4', 'ISO8859_5', 'ISO8859_6', 'ISO8859_7', 'ISO8859_8', 'ISO8859_9',
  'ISO8859_13', 'KOI8R', 'KOI8U', 'DOS737', 'DOS775', 'DOS858', 'DOS862', 'DOS864', 'DOS866', 'DOS869',
  'GB18030', 'GBK', 'CP943C', 'TIS620',
];

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'firebird',
  displayName: 'Firebird',
  aliases: ['firebirdsql', 'interbase'],
  capabilities: { dbt: true },
  // Unquoted names are stored in upper case; rows are capped with
  // FETCH FIRST n ROWS ONLY (Firebird 3.0 and later), there is no LIMIT.
  sql: { rules: { quote: 'double', folding: 'upper', limit: 'fetch' } },
};

const hostOf = (conn) => String(conn.host || '').trim();
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const userOf = (conn) => String(conn.username || '').trim();
const databaseOf = (conn) => String(conn.database || '').trim();
const roleOf = (conn) => String(conn.role || '').trim();
const charsetOf = (conn) => String(conn.charset || '').trim().toUpperCase() || DEFAULT_CHARSET;
const isTemplated = (value) => typeof value === 'string' && value.includes('{{');
// Studio sets db-password-<name> before a dbt command only when the keystore
// holds a password. dbt stops on an env_var that is not set, so the password
// reference gets an empty default: {{ env_var("db-password-x", "") }}.
const withEmptyDefault = (ref) =>
  typeof ref === 'string' ? ref.replace(/^\{\{\s*env_var\((["'])([^"']+)\1\)\s*\}\}$/, '{{ env_var("$2", "") }}') : ref;

// ------------------------------------------------------------------ dbt

// The adapter `dbt-firebird` (type `firebird`), built on the Python
// firebird-driver, which needs Firebird's client library (libfbclient /
// fbclient.dll) on the computer. Its profile takes host, port, path (the
// database as the server sees it, or an alias), user, password, charset and
// role. Firebird has no schemas: the adapter derives dbt's `database` label
// from the file name, ignores `schema`, and renders only the quoted table
// name. It recommends one thread (it retries lock conflicts).
const dbtSupport = {
  adapterType: 'firebird',
  adapterPackage: 'dbt-firebird',
  toProfileOutput: (conn, refs) => {
    const output = {
      type: 'firebird',
      host: hostOf(conn),
      port: portOf(conn),
      path: databaseOf(conn),
      user: refs.env('user'),
      password: withEmptyDefault(refs.env('password')),
      charset: charsetOf(conn),
      threads: 1,
    };
    if (roleOf(conn)) output.role = roleOf(conn);
    return output;
  },
  // For a dbt project that is cloned or imported: the connection settings
  // of its profiles.yml. Secrets are asked for.
  fromProfileOutput: (output) => {
    const user = output.user || output.username;
    const path = output.path || output.db_file || '';
    const result = {
      host: isTemplated(output.host) ? '' : output.host || '',
      port: Number(output.port) || DEFAULT_PORT,
      database: isTemplated(path) ? '' : String(path),
      charset: isTemplated(output.charset) || !output.charset ? DEFAULT_CHARSET : String(output.charset).toUpperCase(),
      role: isTemplated(output.role) || !output.role ? '' : String(output.role),
    };
    if (user && !isTemplated(user)) result.username = user;
    return result;
  },
};

// ------------------------------------------------------------- Rosetta

// Jaybird, Firebird's JDBC driver (org.firebirdsql.jdbc.FBDriver, Maven
// org.firebirdsql.jdbc:jaybird): jdbc:firebird://host:port/<path or alias>.
// An absolute Unix path keeps its leading slash, so the URL has two
// (//var/lib/...). The character set goes in as charSet (a Java name) where
// there is one, otherwise as encoding (the Firebird name). The user name and
// password are not in the URL: Studio writes them to main.conf as
// `${db-user-<name>}` and `${db-password-<name>}`.
const JAVA_CHARSETS = {
  UTF8: 'UTF-8',
  NONE: null,
  ISO8859_1: 'ISO-8859-1',
  ISO8859_2: 'ISO-8859-2',
  ISO8859_5: 'ISO-8859-5',
  ISO8859_7: 'ISO-8859-7',
  ISO8859_9: 'ISO-8859-9',
  ISO8859_13: 'ISO-8859-13',
  KOI8R: 'KOI8-R',
  KOI8U: 'KOI8-U',
};
const javaCharset = (charset) => {
  if (Object.prototype.hasOwnProperty.call(JAVA_CHARSETS, charset)) return JAVA_CHARSETS[charset];
  const windows = /^WIN(125\d)$/.exec(charset);
  return windows ? `windows-${windows[1]}` : undefined;
};

const rosettaSupport = {
  toJdbcUrl: (conn) => {
    const properties = [];
    const charset = charsetOf(conn);
    const java = javaCharset(charset);
    if (java) properties.push(`charSet=${encodeURIComponent(java)}`);
    else if (java === undefined) properties.push(`encoding=${encodeURIComponent(charset)}`);
    if (roleOf(conn)) properties.push(`roleName=${encodeURIComponent(roleOf(conn))}`);
    return `jdbc:firebird://${hostOf(conn)}:${portOf(conn)}/${databaseOf(conn)}${properties.length ? `?${properties.join('&')}` : ''}`;
  },
};

// ------------------------------------------------------------ the driver

let driver = null;
const loadDriver = () => {
  if (!driver) driver = require('./vendor/node-firebird.js');
  return driver;
};

// The node-firebird settings of a saved connection. BIGINT, INT128 and the
// NUMERIC / DECIMAL values stored in them come back as exact text; DATE,
// TIME and TIMESTAMP as the text Firebird stored (no shift into the
// computer's time zone); text BLOBs as strings. Sign-in: SRP (Firebird 3.0
// and later; Srp256 is Firebird 4/5's default) and, for servers set up with
// it, Legacy_Auth. Wire encryption is used when the server offers it
// (WireCrypt = Enabled or Required) and skipped when it is Disabled.
const AUTH_PLUGINS = ['Srp512', 'Srp384', 'Srp256', 'Srp', 'Legacy_Auth'];
const toConfig = (conn) => {
  const config = {
    host: hostOf(conn),
    port: portOf(conn),
    database: databaseOf(conn),
    user: userOf(conn),
    password: conn.password || '',
    encoding: charsetOf(conn),
    numericMode: 'string',
    dateStrings: true,
    blobAsText: true,
    lowercase_keys: false,
    authPlugins: AUTH_PLUGINS,
  };
  if (roleOf(conn)) config.role = roleOf(conn);
  return config;
};

const detachQuietly = (db) => {
  try {
    db.detach(() => {});
  } catch {
    // Already closed.
  }
};

// Ends an attachment at once, even with a statement running: the socket is
// closed, which also ends the statement on the server.
const destroy = (db) => {
  try {
    if (db.connection && typeof db.connection.disconnect === 'function') db.connection.disconnect();
    else db.detach(() => {}, true);
  } catch {
    // Already closed.
  }
};

const connectNew = (config) =>
  new Promise((resolve, reject) => {
    let settled = false;
    // A firewall that drops packets would otherwise leave the attach waiting.
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(Object.assign(new Error(`No answer from ${config.host}:${config.port} within ${CONNECT_TIMEOUT_MS / 1000} seconds`), { code: 'ETIMEDOUT' }));
    }, CONNECT_TIMEOUT_MS);
    if (timer.unref) timer.unref();
    loadDriver().attach(config, (error, db) => {
      if (settled) {
        if (db) detachQuietly(db);
        return;
      }
      settled = true;
      clearTimeout(timer);
      if (error) {
        reject(error);
        return;
      }
      // A connection the server drops later must not stop Studio; it is
      // simply not reused (see acquire).
      if (typeof db.on === 'function') db.on('error', () => {});
      resolve(db);
    });
  });

// Attachments per distinct connection settings. A statement takes one for
// itself, so Stop (op_cancel, which cancels whatever runs on an attachment)
// reaches only that statement. Idle ones are reused; one unused for five
// minutes is closed.
const pools = new Map();
let sweeper = null;

const sweep = () => {
  const now = Date.now();
  for (const [key, pool] of pools) {
    pool.idle = pool.idle.filter((entry) => {
      if (now - entry.lastUsed <= CLIENT_IDLE_MS) return true;
      detachQuietly(entry.db);
      return false;
    });
    if (pool.idle.length === 0 && pool.busy === 0) pools.delete(key);
  }
  if (pools.size === 0 && sweeper) {
    clearInterval(sweeper);
    sweeper = null;
  }
};

const acquire = async (conn) => {
  const config = toConfig(conn);
  const key = JSON.stringify(config);
  let pool = pools.get(key);
  if (!pool) {
    pool = { idle: [], busy: 0 };
    pools.set(key, pool);
  }
  if (!sweeper) {
    sweeper = setInterval(sweep, 60000);
    if (sweeper.unref) sweeper.unref();
  }
  pool.busy += 1;
  let db;
  try {
    // An idle attachment the server closed meanwhile (idle timeout, a
    // restart) is skipped.
    let entry = pool.idle.pop();
    while (entry && entry.db.connection && entry.db.connection._isClosed) entry = pool.idle.pop();
    db = entry ? entry.db : await connectNew(config);
  } catch (error) {
    pool.busy -= 1;
    throw error;
  }
  let broken = false;
  const markBroken = () => {
    broken = true;
  };
  if (typeof db.once === 'function') {
    db.once('error', markBroken);
    db.once('detach', markBroken);
  }
  let done = false;
  const finish = (keep) => {
    if (done) return;
    done = true;
    pool.busy -= 1;
    if (typeof db.removeListener === 'function') {
      db.removeListener('error', markBroken);
      db.removeListener('detach', markBroken);
    }
    const closed = db.connection && db.connection._isClosed;
    if (keep && !broken && !closed && pools.get(key) === pool) pool.idle.push({ db, lastUsed: Date.now() });
    else if (!closed) detachQuietly(db);
  };
  return {
    db,
    // Back to the idle list for the next statement.
    release: () => finish(true),
    // Not reused: closed (after a failed cancel, or a broken connection).
    drop: () => {
      broken = true;
      destroy(db);
      finish(false);
    },
  };
};

const closeAllClients = async () => {
  if (sweeper) {
    clearInterval(sweeper);
    sweeper = null;
  }
  for (const pool of pools.values()) pool.idle.forEach((entry) => detachQuietly(entry.db));
  pools.clear();
};

// Firebird's status codes (gdscode) that get a hint.
const GDS = {
  CANCELLED: 335544794, // isc_cancelled: operation was cancelled
  LOGIN: 335544472, // isc_login: user name and password are not defined
  IO_ERROR: 335544344, // isc_io_error: I/O error during "open" (no such file)
  UNAVAILABLE: 335544375, // isc_unavailable
  WIRE_CRYPT: 335545064, // isc_wirecrypt_incompatible
  LOGIN_ERROR: 335545106, // isc_login_error: error during login (see firebird.log)
};

// Errors in words a user can act on.
const messageOf = (error) => {
  if (!error) return 'Unknown error';
  const text = String(error.message || error).trim();
  const where = `${error.address || error.host || 'the host'}${error.port ? `:${error.port}` : ''}`;
  if (error.code === 'ECONNREFUSED' || /ECONNREFUSED/.test(text)) {
    return `Nothing answers at ${where}. Is the Firebird server running and listening on this port? (Firebird's default port is 3050)`;
  }
  if (error.code === 'ENOTFOUND' || /ENOTFOUND/.test(text)) {
    return `The host ${error.hostname || error.host || ''} was not found`;
  }
  if (error.code === 'ETIMEDOUT' || /ETIMEDOUT/.test(text)) {
    return `${text}. Check the host, the port and any firewall between this computer and the server.`;
  }
  if (error.gdscode === GDS.LOGIN || /user name and password are not defined/i.test(text)) {
    return `${text}. Check the user name and password (Firebird 3.0 and later keep users per security database, managed with CREATE USER).`;
  }
  if (error.gdscode === GDS.IO_ERROR || /I\/O error during "open"|Error while trying to open file/i.test(text)) {
    return `${text}. The database is the file path as the server sees it (for example /var/lib/firebird/data/studio.fdb) or an alias from the server's databases.conf.`;
  }
  if (error.gdscode === GDS.WIRE_CRYPT || /wire encryption/i.test(text)) {
    return `${text}. Check WireCrypt in the server's firebird.conf (Enabled or Required both work with this extension).`;
  }
  if (error.gdscode === GDS.LOGIN_ERROR || /error occurred during login/i.test(text)) {
    return `${text}. Check AuthServer in the server's firebird.conf: this extension signs in with Srp256, Srp or Legacy_Auth.`;
  }
  return text;
};

// A value as the result grid can show it. BIGINT / INT128 / NUMERIC already
// come as exact text, DATE / TIME / TIMESTAMP as the text Firebird stored.
const toCell = (value) => {
  if (value === undefined) return null;
  if (Buffer.isBuffer(value)) return `0x${value.toString('hex').toUpperCase()}`;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'function') return '(BLOB)';
  if (value !== null && typeof value === 'object') return JSON.stringify(value);
  return value;
};

// Column names for a row object: SQL allows repeated ones (SELECT 1, 1).
const uniqueNames = (fields) => {
  const seen = new Map();
  return fields.map((field, index) => {
    const base = field && (field.alias || field.field) ? field.alias || field.field : `column${index + 1}`;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
};

// Reads one binary BLOB (node-firebird gives a function for it) inside the
// statement's transaction.
const readBlob = (transaction, fetch) =>
  new Promise((resolve, reject) => {
    fetch(transaction, (error, _name, emitter) => {
      if (error) return reject(error);
      const parts = [];
      emitter.on('data', (chunk) => parts.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
      emitter.on('end', () => resolve(Buffer.concat(parts)));
      emitter.on('error', reject);
      return undefined;
    });
  });

const startTransaction = (db) =>
  new Promise((resolve, reject) => {
    db.transaction(loadDriver().ISOLATION_READ_COMMITTED, (error, transaction) => (error ? reject(error) : resolve(transaction)));
  });

const finishTransaction = (transaction, how) =>
  new Promise((resolve, reject) => {
    transaction[how]((error) => (error ? reject(error) : resolve()));
  });

// One statement in a transaction of its own: executed, its binary BLOBs read,
// committed (rolled back when it fails). Answers the rows as arrays, the
// column metadata, whether it was a SELECT and the rows a DML changed.
const runStatement = async (db, sql) => {
  const transaction = await startTransaction(db);
  try {
    const answer = await new Promise((resolve, reject) => {
      transaction.execute(
        sql,
        [],
        (error, result, meta, isSelect) => (error ? reject(error) : resolve({ result: result || {}, meta, isSelect })),
        { withMeta: true },
      );
    });
    const rows = Array.isArray(answer.result.rows) ? answer.result.rows : [];
    const fields = Array.isArray(answer.result.fields) && answer.result.fields.length ? answer.result.fields : answer.meta || [];
    for (const row of rows) {
      for (let index = 0; index < row.length; index += 1) {
        if (typeof row[index] === 'function') row[index] = await readBlob(transaction, row[index]);
      }
    }
    await finishTransaction(transaction, 'commit');
    return { rows, fields, isSelect: Boolean(answer.isSelect), affected: Number(answer.result.affectedRows) || 0 };
  } catch (error) {
    try {
      await finishTransaction(transaction, 'rollback');
    } catch {
      // The transaction is gone with the statement (cancelled, connection lost).
    }
    throw error;
  }
};

// What one statement gave, as Studio's grid takes it.
const toResult = ({ rows, fields, isSelect, affected }) => {
  if (!isSelect && fields.length === 0) return { success: true, data: [], fields: [], rowCount: affected };
  const names = uniqueNames(fields);
  const data = rows.map((row) => Object.fromEntries(names.map((name, index) => [name, toCell(row[index])])));
  return {
    success: true,
    data,
    fields: names.map((name, index) => ({ name, type: fields[index].typeName || fields[index].type })),
    rowCount: data.length,
  };
};

// ----------------------------------------------------- what Studio calls

// Host, port, database and user: enough to reach the server.
const validate = async (conn) => {
  if (!hostOf(conn)) throw new Error('Host is required');
  if (conn.port !== undefined && conn.port !== '' && conn.port !== null) {
    const port = Number(conn.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Port must be a number between 1 and 65535');
    }
  }
  if (!databaseOf(conn)) throw new Error('Database is required: the file path on the server or an alias');
  if (!userOf(conn)) throw new Error('User is required');
  if (!CHARSETS.includes(charsetOf(conn))) throw new Error(`Character set ${charsetOf(conn)} is not supported`);
};

// The test opens its own attachment, so new settings are really tried.
const test = async (conn) => {
  await validate(conn);
  let db = null;
  try {
    db = await connectNew(toConfig(conn));
    const { rows } = await runStatement(db, 'SELECT 1 AS OK FROM RDB$DATABASE');
    return Boolean(rows[0] && Number(rows[0][0]) === 1);
  } catch (error) {
    throw new Error(messageOf(error));
  } finally {
    if (db) detachQuietly(db);
  }
};

const isCancelled = (error) =>
  Boolean(error) && (error.gdscode === GDS.CANCELLED || error.name === 'AbortError' || /operation was cancelled/i.test(String(error.message)));

const query = async (conn, studioSql, ctx) => {
  const statements = splitStatements(studioPaging(studioSql));
  let cancelled = false;
  let handle = null;
  try {
    handle = await acquire(conn);
    const { db } = handle;
    if (ctx && ctx.onCancelable) {
      // Stop sends op_cancel on the statement's own attachment (Firebird 2.5
      // and later). The attachment stays open for the next statement. If the
      // cancel cannot be sent, the attachment is closed instead, which ends
      // the statement on the server too.
      const current = handle;
      ctx.onCancelable(async () => {
        cancelled = true;
        try {
          await new Promise((resolve, reject) => db.cancel((error) => (error ? reject(error) : resolve())));
        } catch {
          current.drop();
        }
      });
    }
    let result = { success: true, data: [], fields: [], rowCount: 0 };
    // Firebird runs one statement per call: several in one run go one after
    // the other, each committed, and the grid shows the last one.
    for (const sql of statements) {
      if (cancelled) break;
      result = toResult(await runStatement(db, sql));
    }
    return cancelled ? { success: false, error: 'Query cancelled' } : result;
  } catch (error) {
    return { success: false, error: cancelled || isCancelled(error) ? 'Query cancelled' : messageOf(error) };
  } finally {
    if (handle) handle.release();
  }
};

// Readable type names from RDB$FIELDS: NUMERIC(18,2), VARCHAR(40),
// BLOB SUB_TYPE TEXT, TIMESTAMP WITH TIME ZONE.
const INTEGER_TYPES = { 7: ['SMALLINT', 4], 8: ['INTEGER', 9], 16: ['BIGINT', 18], 26: ['INT128', 38] };
const SIMPLE_TYPES = {
  10: 'FLOAT',
  12: 'DATE',
  13: 'TIME',
  23: 'BOOLEAN',
  24: 'DECFLOAT(16)',
  25: 'DECFLOAT(34)',
  27: 'DOUBLE PRECISION',
  28: 'TIME WITH TIME ZONE',
  29: 'TIMESTAMP WITH TIME ZONE',
  35: 'TIMESTAMP',
  45: 'BLOB_ID',
};
const OCTETS = 1;
const num = (value) => (value === null || value === undefined || value === '' ? null : Number(value));
const typeLabel = (row) => {
  const type = num(row.COL_TYPE);
  const subType = num(row.COL_SUB_TYPE) || 0;
  const scale = num(row.COL_SCALE) || 0;
  if (INTEGER_TYPES[type]) {
    const [name, maxPrecision] = INTEGER_TYPES[type];
    if (subType === 1 || subType === 2 || scale < 0) {
      const precision = num(row.COL_PRECISION) || maxPrecision;
      return `${subType === 2 ? 'DECIMAL' : 'NUMERIC'}(${precision},${-scale})`;
    }
    return name;
  }
  if (type === 27 && scale < 0) return `NUMERIC(${num(row.COL_PRECISION) || 15},${-scale})`;
  if (SIMPLE_TYPES[type]) return SIMPLE_TYPES[type];
  const length = num(row.COL_CHAR_LENGTH) || num(row.COL_LENGTH) || 0;
  const binary = num(row.COL_CHARSET_ID) === OCTETS;
  if (type === 14) return `${binary ? 'BINARY' : 'CHAR'}(${length})`;
  if (type === 37) return `${binary ? 'VARBINARY' : 'VARCHAR'}(${length})`;
  if (type === 40) return `CSTRING(${length})`;
  if (type === 261) {
    if (subType === 1) return 'BLOB SUB_TYPE TEXT';
    if (subType === 0) return 'BLOB SUB_TYPE BINARY';
    return `BLOB SUB_TYPE ${subType}`;
  }
  return `TYPE ${type}`;
};

// Columns of the user's tables and views (system relations, RDB$ and MON$,
// left out), in their order. RDB$ names are CHAR columns padded with blanks.
const COLUMNS_SQL = `
SELECT TRIM(R.RDB$RELATION_NAME) AS TABLE_NAME,
       CASE WHEN R.RDB$VIEW_BLR IS NULL THEN 'TABLE' ELSE 'VIEW' END AS OBJECT_TYPE,
       TRIM(RF.RDB$FIELD_NAME) AS COLUMN_NAME,
       COALESCE(RF.RDB$FIELD_POSITION, 0) AS FIELD_POS,
       F.RDB$FIELD_TYPE AS COL_TYPE,
       F.RDB$FIELD_SUB_TYPE AS COL_SUB_TYPE,
       F.RDB$FIELD_LENGTH AS COL_LENGTH,
       F.RDB$FIELD_PRECISION AS COL_PRECISION,
       F.RDB$FIELD_SCALE AS COL_SCALE,
       F.RDB$CHARACTER_LENGTH AS COL_CHAR_LENGTH,
       F.RDB$CHARACTER_SET_ID AS COL_CHARSET_ID,
       COALESCE(RF.RDB$NULL_FLAG, F.RDB$NULL_FLAG, 0) AS NOT_NULL,
       RF.RDB$IDENTITY_TYPE AS IDENTITY_TYPE
  FROM RDB$RELATIONS R
  JOIN RDB$RELATION_FIELDS RF ON RF.RDB$RELATION_NAME = R.RDB$RELATION_NAME
  JOIN RDB$FIELDS F ON F.RDB$FIELD_NAME = RF.RDB$FIELD_SOURCE
 WHERE COALESCE(R.RDB$SYSTEM_FLAG, 0) = 0
 ORDER BY 1, 4`;

// Primary keys and foreign keys: the constraint's index segments, and for a
// foreign key the segment at the same position of the referenced key.
const KEYS_SQL = `
SELECT TRIM(RC.RDB$RELATION_NAME) AS TABLE_NAME,
       TRIM(S.RDB$FIELD_NAME) AS COLUMN_NAME,
       S.RDB$FIELD_POSITION AS FIELD_POS,
       TRIM(RC.RDB$CONSTRAINT_NAME) AS CONSTRAINT_NAME,
       TRIM(RC.RDB$CONSTRAINT_TYPE) AS CONSTRAINT_TYPE,
       TRIM(PK.RDB$RELATION_NAME) AS REFERENCED_TABLE_NAME,
       TRIM(PS.RDB$FIELD_NAME) AS REFERENCED_COLUMN_NAME
  FROM RDB$RELATION_CONSTRAINTS RC
  JOIN RDB$INDEX_SEGMENTS S ON S.RDB$INDEX_NAME = RC.RDB$INDEX_NAME
  LEFT JOIN RDB$REF_CONSTRAINTS REF ON REF.RDB$CONSTRAINT_NAME = RC.RDB$CONSTRAINT_NAME
  LEFT JOIN RDB$RELATION_CONSTRAINTS PK ON PK.RDB$CONSTRAINT_NAME = REF.RDB$CONST_NAME_UQ
  LEFT JOIN RDB$INDEX_SEGMENTS PS ON PS.RDB$INDEX_NAME = PK.RDB$INDEX_NAME AND PS.RDB$FIELD_POSITION = S.RDB$FIELD_POSITION
 WHERE RC.RDB$CONSTRAINT_TYPE IN ('PRIMARY KEY', 'FOREIGN KEY')
 ORDER BY 1, 4, 3`;

// Rows as objects, by the column names of the query.
const asObjects = ({ rows, fields }) => {
  const names = fields.map((field) => field.alias || field.field);
  return rows.map((row) => Object.fromEntries(names.map((name, index) => [name, row[index]])));
};

// The tables and views of the database, with primary keys, foreign keys and
// identity columns. Firebird has no schemas, so `schema` is empty.
const extractSchema = async (conn) => {
  let handle = null;
  try {
    handle = await acquire(conn);
    const columns = asObjects(await runStatement(handle.db, COLUMNS_SQL));
    const keys = asObjects(await runStatement(handle.db, KEYS_SQL));
    const columnKey = (table, column) => `${table}\u0000${column}`;
    const primary = new Map();
    const foreign = new Map();
    keys.forEach((row) => {
      const key = columnKey(row.TABLE_NAME, row.COLUMN_NAME);
      if (row.CONSTRAINT_TYPE === 'PRIMARY KEY') {
        primary.set(key, Number(row.FIELD_POS) + 1);
      } else if (row.REFERENCED_TABLE_NAME) {
        const list = foreign.get(key) || [];
        list.push({
          name: row.CONSTRAINT_NAME,
          schema: '',
          tableName: row.REFERENCED_TABLE_NAME,
          columnName: row.REFERENCED_COLUMN_NAME,
          keySeq: Number(row.FIELD_POS) + 1,
        });
        foreign.set(key, list);
      }
    });
    const tables = new Map();
    columns.forEach((row) => {
      if (!tables.has(row.TABLE_NAME)) {
        tables.set(row.TABLE_NAME, {
          name: row.TABLE_NAME,
          type: String(row.OBJECT_TYPE).trim() === 'VIEW' ? 'VIEW' : 'TABLE',
          schema: '',
          columns: [],
        });
      }
      const key = columnKey(row.TABLE_NAME, row.COLUMN_NAME);
      const sequence = primary.get(key) || 0;
      const type = num(row.COL_TYPE);
      const integer = Boolean(INTEGER_TYPES[type]);
      tables.get(row.TABLE_NAME).columns.push({
        name: row.COLUMN_NAME,
        typeName: typeLabel(row),
        ordinalPosition: Number(row.FIELD_POS) + 1,
        primaryKeySequenceId: sequence,
        columnDisplaySize: num(row.COL_CHAR_LENGTH) || num(row.COL_LENGTH) || 0,
        scale: -(num(row.COL_SCALE) || 0),
        precision: integer ? num(row.COL_PRECISION) || 0 : 0,
        columnProperties: [],
        autoincrement: row.IDENTITY_TYPE !== null && row.IDENTITY_TYPE !== undefined,
        primaryKey: sequence > 0,
        nullable: Number(row.NOT_NULL) !== 1,
        foreignKeys: foreign.get(key) || [],
      });
    });
    return { tables: Array.from(tables.values()) };
  } catch (error) {
    throw new Error(messageOf(error));
  } finally {
    if (handle) handle.release();
  }
};

const sameTarget = (a, b) =>
  hostOf(a).toLowerCase() === hostOf(b).toLowerCase() && portOf(a) === portOf(b) && databaseOf(a) === databaseOf(b);

// The database's file name without its folder and extension, or the alias.
const databaseLabel = (conn) => {
  const database = databaseOf(conn);
  const base = database.split(/[\\/]/).pop() || database;
  return base.replace(/\.(fdb|gdb|ib)$/i, '');
};

const nameHint = (conn) => databaseLabel(conn) || hostOf(conn) || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to Firebird (3.0 or later), an open-source relational database. ' +
  'There are no schemas: one database holds all tables and views, so name them without a prefix. ' +
  'Quote identifiers with double quotes; unquoted names are stored in UPPER CASE, so "MyTable" and MYTABLE differ (dbt models are created quoted, often in lower case). ' +
  'There is no LIMIT: use FETCH FIRST n ROWS ONLY (with OFFSET m ROWS), ROWS n, or SELECT FIRST n SKIP m. ' +
  'A FROM clause is required: use the one-row table RDB$DATABASE (SELECT CURRENT_DATE FROM RDB$DATABASE). ' +
  'Types: VARCHAR(n), CHAR(n), SMALLINT, INTEGER, BIGINT, INT128, NUMERIC(p,s), DECIMAL(p,s), DOUBLE PRECISION, DECFLOAT, BOOLEAN, DATE, TIME, TIMESTAMP, TIMESTAMP WITH TIME ZONE, BLOB SUB_TYPE TEXT, VARBINARY(n). ' +
  'Identity columns: INTEGER GENERATED BY DEFAULT AS IDENTITY; sequences with CREATE SEQUENCE and NEXT VALUE FOR. ' +
  'Strings concatenate with ||; dates with DATEADD(n DAY TO d), DATEDIFF(DAY FROM a TO b), EXTRACT(YEAR FROM d), CAST(x AS DATE). ' +
  'Upserts use UPDATE OR INSERT ... MATCHING (...) or MERGE INTO; procedural code goes in EXECUTE BLOCK AS BEGIN ... END. ' +
  'The catalog is in RDB$RELATIONS (tables and views; RDB$SYSTEM_FLAG = 0 for user objects), RDB$RELATION_FIELDS, RDB$FIELDS, RDB$RELATION_CONSTRAINTS, RDB$INDEX_SEGMENTS; names there are padded CHAR, so TRIM them. Monitoring tables start with MON$.';

exports.activate = (api) => {
  // From here on Studio can save, test and query Firebird connections, show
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
  api.log.info('Firebird connections are available');
};

exports.deactivate = () => closeAllClients();

// ------------------------------------------------ reading SQL text
// Walks `sql` outside strings, quoted names and comments, and calls
// visit(kind, start, end, depth) for each word ('word') and each other
// character ('char'), with the depth of parentheses. Firebird strings double
// a quote inside them; Q'<x>...<x>' strings (Firebird 3.0) end at the
// matching closing character.
const Q_CLOSERS = { '(': ')', '[': ']', '{': '}', '<': '>' };
function scan(sql, visit) {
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
    } else if ((c === 'q' || c === 'Q') && sql[i + 1] === "'" && i + 2 < sql.length && !/[A-Za-z0-9_$]/.test(sql[i - 1] || '')) {
      const open = sql[i + 2];
      const close = Q_CLOSERS[open] || open;
      const end = sql.indexOf(`${close}'`, i + 3);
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
    } else if (/[A-Za-z_]/.test(c)) {
      let j = i;
      while (j < sql.length && /[A-Za-z0-9_$]/.test(sql[j])) j += 1;
      visit('word', i, j, depth);
      i = j;
    } else {
      if (c === '(') depth += 1;
      visit('char', i, i + 1, depth);
      if (c === ')') depth -= 1;
      i += 1;
    }
  }
}

// The words of `sql` outside parentheses, strings and comments, upper case.
function topLevelWords(sql) {
  const words = [];
  scan(sql, (kind, start, end, depth) => {
    if (kind === 'word' && depth === 0) words.push(sql.slice(start, end).toUpperCase());
  });
  return words;
}

function stripComments(sql) {
  return sql.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?(\*\/|$)/g, '');
}

// The statements of a run, split at semicolons. A semicolon inside a string,
// a comment, or a PSQL body does not end a statement. A PSQL body is what
// follows AS in EXECUTE BLOCK and in CREATE / ALTER / RECREATE PROCEDURE,
// FUNCTION, TRIGGER or PACKAGE: its declarations (DECLARE VARIABLE x INT;)
// and its BEGIN ... END block. CASE ... END counts as a block too. isql's
// SET TERM is understood: after `SET TERM ^ ;` statements end at ^ until
// `SET TERM ; ^`. The SET TERM lines themselves are not sent.
const SET_TERM = /^SET\s+TERM\s+(\S+)$/i;
const PSQL_OBJECTS = ['PROCEDURE', 'FUNCTION', 'TRIGGER', 'PACKAGE'];
const isPsqlHead = (head) => {
  if (head[0] === 'EXECUTE') return head[1] === 'BLOCK';
  if (!['CREATE', 'ALTER', 'RECREATE'].includes(head[0])) return false;
  const rest = head[0] === 'CREATE' && head[1] === 'OR' && head[2] === 'ALTER' ? head.slice(3) : head.slice(1);
  return PSQL_OBJECTS.includes(rest[0]);
};
function splitStatements(sql) {
  if (typeof sql !== 'string') return [sql];
  const pieces = [];
  let terminator = ';';
  let from = 0;
  // The statement being read: its first words, whether its header reached
  // the AS of a PSQL body, whether that body's BEGIN came, open blocks.
  let head = [];
  let psql = false;
  let begun = false;
  let blocks = 0;
  const cut = (at, length) => {
    const piece = sql.slice(from, at).trim();
    from = at + length;
    head = [];
    psql = false;
    begun = false;
    blocks = 0;
    const setTerm = SET_TERM.exec(stripComments(piece).trim());
    if (setTerm) terminator = setTerm[1];
    else pieces.push(piece);
  };
  let skipUntil = -1;
  scan(sql, (kind, start, end, depth) => {
    if (start < skipUntil) return;
    if (kind === 'word') {
      const word = sql.slice(start, end).toUpperCase();
      if (terminator !== ';') {
        // A terminator made of letters (rare) is matched as a word.
        if (word === terminator.toUpperCase()) cut(start, end - start);
        return;
      }
      if (head.length < 4) head.push(word);
      if (word === 'AS' && depth === 0 && !psql && isPsqlHead(head)) psql = true;
      if (word === 'BEGIN' || word === 'CASE') {
        blocks += 1;
        if (word === 'BEGIN') begun = true;
      } else if (word === 'END' && blocks > 0) blocks -= 1;
      return;
    }
    if (terminator === ';') {
      if (sql[start] === ';' && blocks === 0 && (!psql || begun)) cut(start, 1);
    } else if (sql.startsWith(terminator, start)) {
      cut(start, terminator.length);
      skipUntil = start + terminator.length;
    }
  });
  if (from < sql.length) {
    const rest = sql.slice(from).trim();
    if (!SET_TERM.test(stripComments(rest).trim())) pieces.push(rest);
  }
  // Pieces with nothing but blanks and comments are left out.
  const kept = pieces.filter((piece) => stripComments(piece).trim() !== '');
  return kept.length ? kept : [sql];
}

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a SELECT with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// Firebird has no LIMIT. A derived table does not promise to keep the order
// of an ORDER BY inside it, so the cap goes on the query itself as
// FETCH FIRST n ROWS ONLY. A query that already caps its rows (FIRST / SKIP
// after SELECT, ROWS, OFFSET, FETCH) keeps its own cap inside a derived
// table capped with FETCH FIRST. A statement that is not a SELECT or WITH
// (EXECUTE BLOCK, EXECUTE PROCEDURE) runs as it is, without the wrapper.

const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;

// FIRST n / SKIP m right after SELECT, or ROWS, OFFSET, FETCH at the top
// level (ROWS inside OVER (...) is not at the top level). NULLS FIRST is not
// a cap.
const hasOwnCap = (words) =>
  words.some(
    (word, index) =>
      ['ROWS', 'OFFSET', 'FETCH'].includes(word) ||
      (word === 'FIRST' && words[index - 1] === 'SELECT') ||
      (word === 'SKIP' && ['SELECT', 'FIRST'].includes(words[index - 1])),
  );

function studioPaging(sql) {
  if (typeof sql !== 'string') return sql;
  const cap = ROW_CAP_WRAPPER.exec(sql);
  if (!cap) return sql;
  const body = cap[1].replace(/[\s;]+$/, '');
  const n = cap[2];
  const words = topLevelWords(body);
  if (!['SELECT', 'WITH'].includes(words[0])) return body;
  // A trailing line comment would swallow the clause, hence the new lines.
  if (hasOwnCap(words)) return `SELECT * FROM (\n${body}\n) AS rs_result\nFETCH FIRST ${n} ROWS ONLY`;
  return `${body}\nFETCH FIRST ${n} ROWS ONLY`;
}

// For the extension's own tests.
exports.internals = {
  descriptor,
  dbtSupport,
  rosettaSupport,
  CHARSETS,
  toConfig,
  validate,
  test,
  query,
  extractSchema,
  sameTarget,
  nameHint,
  databaseLabel,
  agentHint,
  messageOf,
  uniqueNames,
  typeLabel,
  toCell,
  toResult,
  withEmptyDefault,
  javaCharset,
  studioPaging,
  splitStatements,
  topLevelWords,
  closeAllClients,
  pools,
  setDriver: (fake) => {
    driver = fake;
  },
};
