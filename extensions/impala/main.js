// Main-process half of the Apache Impala extension: how Studio reaches
// Impala's coordinator (impalad) through its HiveServer2 endpoint (Apache
// Impala 3.x and 4.x, and services of the same protocol such as Cloudera
// Data Warehouse's Impala virtual warehouses).
//
// Queries go over the HiveServer2 protocol (Thrift) with hive-driver, a
// pure-JavaScript client. It is bundled into vendor/hive-driver.js, so the
// extension has no native parts and installs as it is. `.build/` holds
// what rebuilds that file.
//
// A saved connection looks like:
//   { type: 'impala', name, host, port, transport, httpPath, authType,
//     username, password, token, ssl, trustServerCertificate, schema,
//     schemaFilter }
//
// transport is one of:
//   binary   the HiveServer2 TCP port (--hs2_port, 21050)
//   http     HiveServer2 over HTTP (--hs2_http_port, 28000), at <httpPath>
//
// authType is one of:
//   nosasl   no sign-in: what an impalad without --enable_ldap_auth or
//            Kerberos expects (binary: no SASL; http: no check)
//   ldap     SASL PLAIN (binary) or HTTP basic (http) with a user name and
//            a password, checked by LDAP (--enable_ldap_auth)
//   jwt      a JSON Web Token as an HTTP bearer token, over http
//            (--jwt_token_auth)

const DEFAULT_PORT = 21050;
const DEFAULT_SCHEMA = 'default';
const DEFAULT_HTTP_PATH = 'cliservice';
const TRANSPORTS = ['binary', 'http'];
const AUTH_TYPES = ['nosasl', 'ldap', 'jwt'];
const SESSION_IDLE_MS = 5 * 60 * 1000;
const CONNECT_TIMEOUT_MS = 30 * 1000;
const FETCH_ROWS = 10000;
// Impala's and Hive's own databases: not shown in the Data tree unless
// named in "Schemas shown".
const HIDDEN_SCHEMAS = ['_impala_builtins', 'sys', 'information_schema'];
// A placeholder for HTTP basic sign-in without a password: an impalad that
// checks nothing ignores it.
const NO_PASSWORD = 'anonymous';
// Query options for every session. A fetch waits at most a second for rows
// (FETCH_ROWS_TIMEOUT_MS, Impala 3.4 and later; the default is 10 s), so Stop,
// which shares the connection with the waiting fetch, acts quickly.
const SESSION_SETTINGS = { FETCH_ROWS_TIMEOUT_MS: '1000' };

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'impala',
  displayName: 'Apache Impala',
  aliases: ['impalad'],
  capabilities: { dbt: true },
  // Impala quotes with backticks and keeps names in lower case. Its SQL is
  // close to HiveQL, so lineage reads it as Hive.
  sql: { rules: { quote: 'backtick', folding: 'lower', limit: 'limit' } },
  lineageDialect: 'hive',
};

const trimmed = (value) => (value == null ? '' : String(value).trim());
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const transportOf = (conn) => (TRANSPORTS.includes(conn.transport) ? conn.transport : 'binary');
const authOf = (conn) => {
  const auth = AUTH_TYPES.includes(conn.authType) ? conn.authType : 'nosasl';
  if (auth === 'jwt' && transportOf(conn) === 'binary') return 'nosasl';
  return auth;
};
const httpPathOf = (conn) => trimmed(conn.httpPath).replace(/^\/+/, '') || DEFAULT_HTTP_PATH;
const schemaOf = (conn) => trimmed(conn.schema) || DEFAULT_SCHEMA;
const isTemplated = (value) => typeof value === 'string' && value.includes('{{');
const quoteName = (name) => `\`${String(name).replace(/`/g, '``')}\``;
// Studio sets db-password-<name> before a dbt command only when the keystore
// holds a password; dbt stops on an env_var that is not set, so the
// reference gets an empty default: {{ env_var("db-password-x", "") }}.
const withEmptyDefault = (ref) =>
  typeof ref === 'string' ? ref.replace(/^\{\{\s*env_var\((["'])([^"']+)\1\)\s*\}\}$/, '{{ env_var("$2", "") }}') : ref;

const schemaFilterOf = (conn) =>
  trimmed(conn.schemaFilter)
    .split(/[,\n]/)
    .map((part) => part.trim())
    .filter(Boolean);

// ------------------------------------------------------------------ dbt

// The adapter `dbt-impala` (type `impala`), maintained by Cloudera, through
// impyla. It runs on the v1 (Python) engine. Its sign-ins: no auth_type (no
// SASL, binary only), `ldap` (binary or HTTP), `plain` (SASL PLAIN, binary),
// `jwt` (HTTP) and `kerberos`.
const dbtSupport = {
  adapterType: 'impala',
  adapterPackage: 'dbt-impala',
  toProfileOutput: (conn, refs) => {
    const auth = authOf(conn);
    const http = transportOf(conn) === 'http';
    const output = {
      type: 'impala',
      host: trimmed(conn.host),
      port: portOf(conn),
      schema: schemaOf(conn),
    };
    if (auth === 'ldap') {
      output.auth_type = 'ldap';
      output.user = refs.env('user');
      output.password = withEmptyDefault(refs.env('password'));
      // dbt-impala turns TLS and HTTP on unless told otherwise.
      output.use_http_transport = http;
      output.use_ssl = Boolean(conn.ssl);
      if (http) output.http_path = httpPathOf(conn);
    } else if (auth === 'jwt') {
      output.auth_type = 'jwt';
      output.jwt = refs.env('token');
      output.use_ssl = Boolean(conn.ssl);
      output.http_path = httpPathOf(conn);
    }
    // With no auth_type dbt-impala connects without SASL on the binary port
    // and ignores TLS and HTTP.
    output.threads = 4;
    return output;
  },
  // For a dbt project that is cloned or imported: the connection settings
  // of its profiles.yml. Secrets are asked for.
  fromProfileOutput: (output) => {
    const auth = String(output.auth_type || '').toLowerCase();
    const result = {
      host: output.host,
      port: Number(output.port) || DEFAULT_PORT,
      trustServerCertificate: false,
      schema: output.schema || output.database || output.dbname || DEFAULT_SCHEMA,
    };
    if (auth === 'ldap') {
      // dbt-impala's own defaults: TLS and HTTP on.
      result.authType = 'ldap';
      result.transport = output.use_http_transport !== false ? 'http' : 'binary';
      result.ssl = output.use_ssl !== false;
    } else if (auth === 'plain') {
      result.authType = 'ldap';
      result.transport = 'binary';
      result.ssl = output.use_ssl !== false;
    } else if (auth === 'jwt') {
      result.authType = 'jwt';
      result.transport = 'http';
      result.ssl = output.use_ssl !== false;
    } else {
      result.authType = 'nosasl';
      result.transport = 'binary';
      result.ssl = false;
    }
    if (result.transport === 'http' && output.http_path) result.httpPath = String(output.http_path);
    const user = output.user || output.username;
    if (user && !isTemplated(user)) result.username = user;
    return result;
  },
};

// ------------------------------------------------------------- Rosetta

// The Hive JDBC driver (org.apache.hive.jdbc.HiveDriver, Maven
// org.apache.hive:hive-jdbc), which talks to Impala's HiveServer2 endpoint;
// Cloudera's own Impala JDBC driver needs an account to download. The user
// name and password are not in the URL:
// Studio writes them to main.conf as `${db-user-<name>}` and
// `${db-password-<name>}`.
const rosettaSupport = {
  toJdbcUrl: (conn, refs) => {
    let url = `jdbc:hive2://${trimmed(conn.host)}:${portOf(conn)}/${schemaOf(conn)}`;
    const params = [];
    if (conn.ssl) params.push('ssl=true');
    if (transportOf(conn) === 'http') params.push('transportMode=http', `httpPath=${httpPathOf(conn)}`);
    const auth = authOf(conn);
    if (auth === 'nosasl') params.push('auth=noSasl');
    if (auth === 'jwt') params.push('auth=jwt', `jwt=${refs && refs.ref ? refs.ref('token') : ''}`);
    if (params.length) url += `;${params.join(';')}`;
    return url;
  },
};

// ------------------------------------------------------------ the driver

let driver = null;
const loadDriver = () => {
  if (!driver) driver = require('./vendor/hive-driver.js');
  return driver;
};

// Kept by tests to stand in for the clock.
const hooks = {
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

const cancelledError = () => Object.assign(new Error('Query cancelled'), { cancelled: true });

// "Query 7b40...:18bd... failed:\nAnalysisException: Could not resolve table
// reference: 'x'" (or a Java stack trace): the message without the query
// id, prefixes, Java class names and the stack.
const cleanMessage = (text) => {
  let message = String(text || '').trim();
  const stack = message.search(/\n\s*at [\w$.]+\(/);
  if (stack > 0) message = message.slice(0, stack);
  message = message
    .replace(/^org\.apache\.hive\.service\.cli\.HiveSQLException:\s*/, '')
    .replace(/^Query [0-9a-f]+:[0-9a-f]+ failed:\s*/, '')
    .replace(/^Error while (compiling|processing) statement:\s*/, '')
    .replace(/^FAILED:\s*/, '')
    .replace(/(^|\s)[a-z]+(\.[a-z0-9_]+)+\.[A-Z]\w*(Exception|Error):\s*/g, '$1');
  return message.trim() || 'The query failed';
};

const statusError = (status, fallback) => {
  const error = new Error(cleanMessage((status && status.errorMessage) || fallback));
  if (status && status.sqlState) error.sqlState = status.sqlState;
  return error;
};

// Throws on an ERROR or INVALID_HANDLE status (3 and 4 in TStatusCode).
const checkStatus = (status, what) => {
  if (status && (status.statusCode === 3 || status.statusCode === 4)) throw statusError(status, `${what} failed`);
};

const messageOf = (error) => {
  if (!error) return 'Unknown error';
  const text = error.message || String(error);
  if (/Error validating the login|Authentication error|PLAIN auth failed|401/i.test(text)) {
    return `The server refused the sign-in: ${cleanMessage(text.replace(/^Authentication error:\s*/, ''))}`;
  }
  if (text === 'The connection to the server was closed') {
    return 'The server closed the connection. Check that the transport (binary or HTTP), the sign-in method and TLS match the server.';
  }
  if (error.code === 'ECONNREFUSED') return `Nothing answers at ${error.address || ''}:${error.port || ''}. Is Impala (impalad) running?`;
  return cleanMessage(text);
};

// How hive-driver should connect: the transport, TLS and the sign-in.
const connectArgs = (conn) => {
  const hive = loadDriver();
  const host = trimmed(conn.host);
  const port = portOf(conn);
  const auth = authOf(conn);
  const user = trimmed(conn.username) || NO_PASSWORD;
  const password = auth === 'ldap' ? (conn.password == null ? '' : String(conn.password)) : NO_PASSWORD;
  const tls = { rejectUnauthorized: !conn.trustServerCertificate };
  if (transportOf(conn) === 'http') {
    const token = trimmed(conn.token);
    const authentication =
      auth === 'jwt'
        ? {
            // Impala checks a bearer token with --jwt_token_auth.
            authenticate: (connection) => {
              connection.setOptions('headers', { Authorization: `Bearer ${token}` });
              return Promise.resolve(connection);
            },
          }
        : new hive.auth.PlainHttpAuthentication({ username: user, password });
    return {
      options: {
        host,
        port,
        options: {
          path: `/${httpPathOf(conn)}`,
          https: Boolean(conn.ssl),
          nodeOptions: conn.ssl ? { ...tls, servername: host } : {},
          headers: {},
          timeout: 120000,
        },
      },
      connection: new hive.connections.HttpConnection(),
      authentication,
    };
  }
  return {
    options: {
      host,
      port,
      options: {
        ...(conn.ssl ? { ssl: true, ...tls, servername: host } : {}),
        connect_timeout: CONNECT_TIMEOUT_MS,
      },
    },
    connection: new hive.connections.TcpConnection(),
    authentication:
      auth === 'nosasl'
        ? new hive.auth.NoSaslAuthentication()
        : new hive.auth.PlainTcpAuthentication({ username: user, password }),
  };
};

const withTimeout = (promise, ms, message) => {
  let timer = null;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
};

// Opens a connection and a session. `use` starts the session in the
// connection's schema (not for the schema picker, which has no schema yet).
const openSession = async (conn, { use = true } = {}) => {
  const hive = loadDriver();
  const { TCLIService, TCLIService_types: T } = hive.thrift;
  const client = new hive.HiveClient(TCLIService, T);
  const session = { client, T, driver: null, handle: null, closed: false, failure: null };
  // Requests waiting on a connection that is gone get its error instead of
  // waiting forever.
  let fail = null;
  session.lost = new Promise((_, reject) => {
    fail = reject;
  });
  session.lost.catch(() => {});
  const lose = (error) => {
    if (session.closed) return;
    session.closed = true;
    session.failure = error || new Error('The connection to the server was closed');
    fail(session.failure);
  };
  client.on('error', (error) => lose(error));
  client.on('close', () => lose(null));
  client.on('timeout', () => lose(new Error('The server did not answer in time')));
  const args = connectArgs(conn);
  try {
    await withTimeout(
      client.connect(args.options, args.connection, args.authentication),
      CONNECT_TIMEOUT_MS,
      `The server at ${trimmed(conn.host)}:${portOf(conn)} did not answer within 30 seconds`,
    );
    session.driver = new hive.HiveDriver(T, client.getClient());
    const request = {
      client_protocol: T.TProtocolVersion.HIVE_CLI_SERVICE_PROTOCOL_V10,
      configuration: { ...SESSION_SETTINGS },
    };
    if (authOf(conn) !== 'jwt' && trimmed(conn.username)) request.username = trimmed(conn.username);
    if (authOf(conn) === 'ldap') request.password = conn.password == null ? '' : String(conn.password);
    const opened = await withTimeout(
      Promise.race([session.driver.openSession(request), session.lost]),
      CONNECT_TIMEOUT_MS,
      'The server did not open a session within 30 seconds',
    );
    checkStatus(opened.status, 'Opening a session');
    session.handle = opened.sessionHandle;
    if (use) await runStatement(session, `USE ${quoteName(schemaOf(conn))}`);
    return session;
  } catch (error) {
    await closeSession(session);
    throw error;
  }
};

const closeSession = async (session) => {
  if (!session) return;
  try {
    if (session.handle && !session.closed) {
      await withTimeout(
        Promise.race([session.driver.closeSession({ sessionHandle: session.handle }), session.lost]),
        5000,
        'timeout',
      );
    }
  } catch {
    // The connection may already be gone.
  }
  session.closed = true;
  try {
    session.client.close();
  } catch {
    // Already closed.
  }
};

// One protocol request, answered or failed when the connection goes.
const rpc = (session, call) => {
  if (session.closed) return Promise.reject(session.failure || new Error('The connection to the server was closed'));
  return Promise.race([call(session.driver), session.lost]);
};

// ------------------------------------------------------- values and types

const TYPE_NAMES = {
  0: 'boolean',
  1: 'tinyint',
  2: 'smallint',
  3: 'int',
  4: 'bigint',
  5: 'float',
  6: 'double',
  7: 'string',
  8: 'timestamp',
  9: 'binary',
  10: 'array',
  11: 'map',
  12: 'struct',
  13: 'union',
  14: 'user_defined',
  15: 'decimal',
  16: 'void',
  17: 'date',
  18: 'varchar',
  19: 'char',
  20: 'interval year to month',
  21: 'interval day to second',
  22: 'timestamp_ltz',
};

// The column's type as Hive writes it: decimal(10,2), varchar(20).
const typeOf = (column) => {
  const entry = (column && column.typeDesc && column.typeDesc.types && column.typeDesc.types[0]) || {};
  const primitive = entry.primitiveEntry;
  if (!primitive) {
    if (entry.arrayEntry) return { id: 10, name: 'array' };
    if (entry.mapEntry) return { id: 11, name: 'map' };
    if (entry.structEntry) return { id: 12, name: 'struct' };
    return { id: 7, name: 'string' };
  }
  const id = primitive.type;
  let name = TYPE_NAMES[id] || 'string';
  const qualifiers = (primitive.typeQualifiers && primitive.typeQualifiers.qualifiers) || {};
  const number = (key) => qualifiers[key] && qualifiers[key].i32Value;
  if (id === 15 && number('precision') != null) name = `decimal(${number('precision')},${number('scale') || 0})`;
  if ((id === 18 || id === 19) && number('characterMaximumLength') != null) {
    name = `${name}(${number('characterMaximumLength')})`;
  }
  return { id, name };
};

// A 64-bit integer from Thrift (node-int64) as exact decimal text.
const int64Text = (value) => {
  if (value == null) return null;
  if (typeof value === 'number' || typeof value === 'bigint') return String(value);
  if (value.buffer && Buffer.isBuffer(value.buffer)) return value.buffer.readBigInt64BE(value.offset || 0).toString();
  return String(value);
};

// A value as the result grid can show it. BIGINT comes back as text (it
// can pass 2^53); DECIMAL, DATE, TIMESTAMP, ARRAY, MAP and STRUCT are sent
// as text by the server and stay so.
const toCell = (typeId, value) => {
  if (value === null || value === undefined) return null;
  if (typeId === 4) return int64Text(value);
  if (Buffer.isBuffer(value)) return `0x${value.toString('hex').toUpperCase()}`;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return String(value);
    // FLOAT travels as a double: 1.1f arrives as 1.100000023841858.
    if (typeId === 5) return Number(Math.fround(value).toPrecision(7));
    return value;
  }
  if (value && value.buffer && Buffer.isBuffer(value.buffer)) return int64Text(value);
  return value;
};

const COLUMN_KINDS = ['boolVal', 'byteVal', 'i16Val', 'i32Val', 'i64Val', 'doubleVal', 'stringVal', 'binaryVal'];

const isNullAt = (nulls, index) => {
  if (!nulls || !nulls.length) return false;
  const byte = nulls[Math.floor(index / 8)];
  return byte !== undefined && (byte & (1 << index % 8)) !== 0;
};

// The rows of one fetched TRowSet as arrays, with the column types.
const decodeRowSet = (rowSet, types) => {
  if (!rowSet) return [];
  if (Array.isArray(rowSet.columns) && rowSet.columns.length) {
    const columns = rowSet.columns.map((column) => {
      const kind = COLUMN_KINDS.find((name) => column && column[name]);
      return kind ? column[kind] : { values: [], nulls: null };
    });
    const count = columns.reduce((max, column) => Math.max(max, (column.values || []).length), 0);
    const rows = [];
    for (let r = 0; r < count; r += 1) {
      rows.push(
        columns.map((column, c) =>
          isNullAt(column.nulls, r) ? null : toCell(types[c] && types[c].id, (column.values || [])[r]),
        ),
      );
    }
    return rows;
  }
  // Row-based results (servers older than protocol version 6).
  return (rowSet.rows || []).map((row) =>
    (row.colVals || []).map((cell, c) => {
      const kind = COLUMN_KINDS.find((name) => cell && cell[name]);
      const value = kind ? cell[kind].value : null;
      return toCell(types[c] && types[c].id, value);
    }),
  );
};

// Column names for row objects: SQL allows repeated ones (SELECT 1, 1).
const uniqueNames = (names) => {
  const seen = new Map();
  return names.map((raw, index) => {
    const base = raw || `column${index + 1}`;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
};

// ------------------------------------------------------ running statements

// Waits for an asynchronous operation, then fetches its rows.
// `control.cancelled` is set by Stop; `control.operation` is the running
// operation, which Stop cancels on the server.
const finishOperation = async (session, handle, control) => {
  const { T } = session;
  let wait = 50;
  for (;;) {
    if (control && control.cancelled) throw cancelledError();
    // eslint-disable-next-line no-await-in-loop
    const status = await rpc(session, (d) => d.getOperationStatus({ operationHandle: handle, getProgressUpdate: false }));
    checkStatus(status.status, 'The query');
    const state = status.operationState;
    if (state === T.TOperationState.FINISHED_STATE) {
      if (typeof status.hasResultSet === 'boolean') handle.hasResultSet = status.hasResultSet;
      break;
    }
    if (state === T.TOperationState.CANCELED_STATE) throw cancelledError();
    if (state === T.TOperationState.ERROR_STATE) throw statusError(status, 'The query failed');
    if (state === T.TOperationState.CLOSED_STATE) throw new Error('The server closed the query');
    if (state === T.TOperationState.TIMEDOUT_STATE) throw new Error('The query timed out on the server');
    // eslint-disable-next-line no-await-in-loop
    await hooks.sleep(wait);
    wait = Math.min(wait * 2, 500);
  }
  if (!handle.hasResultSet) return { columns: [], rows: [] };
  const metadata = await rpc(session, (d) => d.getResultSetMetadata({ operationHandle: handle }));
  checkStatus(metadata.status, 'Reading the result columns');
  const columns = ((metadata.schema && metadata.schema.columns) || [])
    .slice()
    .sort((a, b) => a.position - b.position)
    .map((column) => {
      const type = typeOf(column);
      return { name: column.columnName, id: type.id, typeName: type.name };
    });
  const rows = [];
  for (;;) {
    if (control && control.cancelled) throw cancelledError();
    // eslint-disable-next-line no-await-in-loop
    const fetched = await rpc(session, (d) =>
      d.fetchResults({
        operationHandle: handle,
        orientation: T.TFetchOrientation.FETCH_NEXT,
        maxRows: FETCH_ROWS,
        fetchType: 0,
      }),
    );
    // Stop during a fetch: some servers (Impala) hold the fetch until rows
    // are ready, and answer a cancelled query with an empty batch.
    if (control && control.cancelled) throw cancelledError();
    checkStatus(fetched.status, 'Fetching rows');
    const batch = decodeRowSet(fetched.results, columns);
    rows.push(...batch);
    // Some servers of this protocol always say hasMoreRows: false, so read
    // until a batch comes back empty. Impala can answer an empty batch while
    // the query still runs (its fetch timeout), with hasMoreRows: true.
    if (!batch.length && !fetched.hasMoreRows) break;
  }
  return { columns, rows };
};

const closeOperation = (session, handle) => {
  if (!handle || session.closed) return;
  rpc(session, (d) => d.closeOperation({ operationHandle: handle })).catch(() => {});
};

// Runs one statement to the end: { columns, rows }.
const runStatement = async (session, sql, control) => {
  const answer = await rpc(session, (d) =>
    d.executeStatement({ sessionHandle: session.handle, statement: sql, runAsync: true, confOverlay: {} }),
  );
  checkStatus(answer.status, 'The query');
  const handle = answer.operationHandle;
  if (control) control.operation = handle;
  try {
    return await finishOperation(session, handle, control);
  } finally {
    if (control) control.operation = null;
    closeOperation(session, handle);
  }
};

// Runs one of the protocol's metadata calls (GetSchemas, GetTables,
// GetColumns) and reads its rows as objects.
const runMetadata = async (session, method, request) => {
  const answer = await rpc(session, (d) => d[method]({ sessionHandle: session.handle, ...request }));
  checkStatus(answer.status, method);
  const handle = answer.operationHandle;
  try {
    const { columns, rows } = await finishOperation(session, handle, null);
    return rows.map((row) => Object.fromEntries(columns.map((column, i) => [column.name.toUpperCase(), row[i]])));
  } finally {
    closeOperation(session, handle);
  }
};

// Splits a script into statements at semicolons outside strings, quoted
// names and comments. HiveServer2 runs one statement per request.
const splitStatements = (sql) => {
  const text = String(sql || '');
  const statements = [];
  let start = 0;
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '-' && text[i + 1] === '-') {
      const end = text.indexOf('\n', i);
      i = end < 0 ? text.length : end;
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 2;
    } else if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      while (j < text.length) {
        if (text[j] === '\\' && c !== '`') {
          j += 2;
          continue;
        }
        if (text[j] === c) {
          if (c === '`' && text[j + 1] === '`') {
            j += 2;
            continue;
          }
          break;
        }
        j += 1;
      }
      i = j + 1;
    } else if (c === ';') {
      statements.push(text.slice(start, i));
      i += 1;
      start = i;
    } else {
      i += 1;
    }
  }
  statements.push(text.slice(start));
  // A piece with only comments and blanks is not a statement.
  const hasCode = (piece) =>
    piece
      .replace(/--[^\n]*/g, '')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .trim().length > 0;
  return statements.map((piece) => piece.trim()).filter(hasCode);
};

// ---------------------------------------------------------- the sessions

// One session per distinct connection settings, reused for queries (it
// keeps USE and SET of earlier statements, as a SQL client does); closed
// after five idle minutes. Operations of one session may run side by side.
const sessions = new Map();
let sweeper = null;


const sessionKey = (conn) =>
  JSON.stringify([
    trimmed(conn.host).toLowerCase(),
    portOf(conn),
    transportOf(conn),
    transportOf(conn) === 'http' ? httpPathOf(conn) : '',
    authOf(conn),
    trimmed(conn.username),
    conn.password || '',
    conn.token || '',
    Boolean(conn.ssl),
    Boolean(conn.trustServerCertificate),
    schemaOf(conn),
  ]);

const dropSession = async (key) => {
  const entry = sessions.get(key);
  if (!entry) return;
  sessions.delete(key);
  try {
    await closeSession(await entry.session);
  } catch {
    // It never opened.
  }
};

const sweep = () => {
  const now = Date.now();
  for (const [key, entry] of sessions) {
    if (entry.active === 0 && now - entry.lastUsed > SESSION_IDLE_MS) dropSession(key);
  }
  if (sessions.size === 0 && sweeper) {
    clearInterval(sweeper);
    sweeper = null;
  }
};

const acquire = (conn) => {
  const key = sessionKey(conn);
  let entry = sessions.get(key);
  if (entry && entry.broken) {
    sessions.delete(key);
    entry = null;
  }
  if (!entry) {
    const created = { session: openSession(conn), active: 0, lastUsed: Date.now(), broken: false };
    entry = created;
    sessions.set(key, created);
    created.session
      .then((session) => {
        session.lost.catch(() => {
          created.broken = true;
          if (sessions.get(key) === created) sessions.delete(key);
        });
      })
      .catch(() => {
        if (sessions.get(key) === created) sessions.delete(key);
      });
    if (!sweeper) {
      sweeper = setInterval(sweep, 60000);
      if (sweeper.unref) sweeper.unref();
    }
  }
  const held = entry;
  held.active += 1;
  return {
    session: held.session,
    release: () => {
      held.active -= 1;
      held.lastUsed = Date.now();
    },
  };
};

const closeAllSessions = async () => {
  if (sweeper) {
    clearInterval(sweeper);
    sweeper = null;
  }
  await Promise.all(Array.from(sessions.keys()).map(dropSession));
};

// ----------------------------------------------------- what Studio calls

const validate = async (conn) => {
  const host = trimmed(conn.host);
  if (!host) throw new Error('Host is required');
  if (/^[a-z]+:\/\//i.test(host) || host.includes('/')) {
    throw new Error('Enter the host name only, without http:// or a path');
  }
  if (conn.port !== undefined && conn.port !== '' && conn.port !== null) {
    const port = Number(conn.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Port must be a number between 1 and 65535');
    }
  }
  const auth = authOf(conn);
  if (auth === 'ldap' && !trimmed(conn.username)) throw new Error('User is required');
  if (auth === 'ldap' && !conn.password) throw new Error('The password is required for LDAP sign-in');
  if (auth === 'jwt' && !trimmed(conn.token)) throw new Error('The JSON Web Token is required');
  if (/[`]/.test(schemaOf(conn))) throw new Error('The schema name cannot contain backticks');
};

// The test opens its own session, so new settings are really tried.
const test = async (conn) => {
  await validate(conn);
  let session = null;
  try {
    session = await openSession(conn);
    const { rows } = await runStatement(session, 'SELECT 1 AS ok');
    return Number(rows[0] && rows[0][0]) === 1;
  } catch (error) {
    throw new Error(messageOf(error));
  } finally {
    await closeSession(session);
  }
};

const query = async (conn, studioSql, ctx) => {
  const statements = splitStatements(studioPaging(studioSql));
  if (!statements.length) return { success: true, data: [], fields: [], rowCount: 0 };
  const control = { cancelled: false, operation: null, session: null };
  if (ctx && ctx.onCancelable) {
    ctx.onCancelable(async () => {
      control.cancelled = true;
      const { session, operation } = control;
      if (session && operation) {
        try {
          await rpc(session, (d) => d.cancelOperation({ operationHandle: operation }));
        } catch {
          // The statement may already have finished.
        }
      }
    });
  }
  let handle = null;
  try {
    handle = acquire(conn);
    const session = await handle.session;
    control.session = session;
    let result = { columns: [], rows: [] };
    for (const statement of statements) {
      if (control.cancelled) throw cancelledError();
      // eslint-disable-next-line no-await-in-loop
      result = await runStatement(session, statement, control);
    }
    if (!result.columns.length) return { success: true, data: [], fields: [], rowCount: 0 };
    const names = uniqueNames(result.columns.map((column) => column.name));
    const data = result.rows.map((row) => Object.fromEntries(names.map((name, index) => [name, row[index]])));
    return {
      success: true,
      data,
      fields: names.map((name, index) => ({ name, type: -1, dataTypeName: result.columns[index].typeName })),
      rowCount: data.length,
    };
  } catch (error) {
    return { success: false, error: control.cancelled || (error && error.cancelled) ? 'Query cancelled' : messageOf(error) };
  } finally {
    if (handle) handle.release();
  }
};

const emptyColumn = (name, typeName, position, nullable) => ({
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
  // Impala constraints are informational and not read.
  foreignKeys: [],
});

// The tables of the metastore through the protocol's GetTables and GetColumns
// calls: two requests for every table of every schema shown.
const schemaFromMetadata = async (session, only) => {
  const patterns = only.length ? only : ['%'];
  const tableRows = [];
  const columnRows = [];
  for (const pattern of patterns) {
    // eslint-disable-next-line no-await-in-loop
    tableRows.push(...(await runMetadata(session, 'getTables', { schemaName: pattern, tableName: '%' })));
    // eslint-disable-next-line no-await-in-loop
    columnRows.push(...(await runMetadata(session, 'getColumns', { schemaName: pattern, tableName: '%', columnName: '%' })));
  }
  // LIKE patterns: `_` in a name matches any character, so keep exact names.
  const shown = (schema) =>
    only.length ? only.some((name) => name.toLowerCase() === String(schema).toLowerCase()) : !HIDDEN_SCHEMAS.includes(schema);
  const tables = new Map();
  // Temporary views of the session have no schema: not shown.
  tableRows.forEach((row) => {
    if (!row.TABLE_SCHEM || !shown(row.TABLE_SCHEM)) return;
    const key = `${row.TABLE_SCHEM}.${row.TABLE_NAME}`;
    tables.set(key, {
      name: row.TABLE_NAME,
      type: /VIEW/i.test(String(row.TABLE_TYPE)) ? 'VIEW' : 'TABLE',
      schema: row.TABLE_SCHEM,
      columns: [],
    });
  });
  columnRows.forEach((row) => {
    // Impala names the schema column TABLE_MD.
    const schema = row.TABLE_SCHEM || row.TABLE_MD;
    if (!schema || !shown(schema)) return;
    const key = `${schema}.${row.TABLE_NAME}`;
    if (!tables.has(key)) tables.set(key, { name: row.TABLE_NAME, type: 'TABLE', schema, columns: [] });
    const column = emptyColumn(
      row.COLUMN_NAME,
      String(row.TYPE_NAME || '').toLowerCase(),
      Number(row.ORDINAL_POSITION) || 0,
      String(row.IS_NULLABLE).toUpperCase() !== 'NO',
    );
    column.precision = Number(row.COLUMN_SIZE) || 0;
    column.scale = Number(row.DECIMAL_DIGITS) || 0;
    tables.get(key).columns.push(column);
  });
  // Servers count columns from 0 or from 1: numbered again from 1.
  tables.forEach((table) => {
    table.columns.sort((a, b) => a.ordinalPosition - b.ordinalPosition);
    table.columns.forEach((column, index) => {
      column.ordinalPosition = index + 1;
    });
  });
  return Array.from(tables.values());
};

const extractSchema = async (conn) => {
  const handle = acquire(conn);
  try {
    const session = await handle.session;
    return { tables: await schemaFromMetadata(session, schemaFilterOf(conn)) };
  } catch (error) {
    throw new Error(messageOf(error));
  } finally {
    handle.release();
  }
};

// The schemas (databases) of the metastore, for the form's schema picker.
// It needs no schema yet.
const listSchemas = async (conn) => {
  await validate(conn);
  let session = null;
  try {
    session = await openSession(conn, { use: false });
    const { rows } = await runStatement(session, 'SHOW DATABASES');
    return rows
      .map((row) => String(row[0]))
      .filter((name) => !HIDDEN_SCHEMAS.includes(name))
      .sort();
  } catch (error) {
    throw new Error(messageOf(error));
  } finally {
    await closeSession(session);
  }
};

const sameTarget = (a, b) =>
  trimmed(a.host).toLowerCase() === trimmed(b.host).toLowerCase() &&
  portOf(a) === portOf(b) &&
  transportOf(a) === transportOf(b) &&
  (transportOf(a) === 'binary' || httpPathOf(a) === httpPathOf(b)) &&
  schemaOf(a) === schemaOf(b);

const nameHint = (conn) => trimmed(conn.schema) || trimmed(conn.host) || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to Apache Impala through its HiveServer2 endpoint. ' +
  'Quote identifiers with backticks; names are case insensitive and kept in lower case. Tables are database.table; ' +
  'schema and database mean the same thing (SHOW DATABASES, SHOW TABLES IN db, DESCRIBE t, SHOW CREATE TABLE t). ' +
  'Limit rows with LIMIT n OFFSET m (OFFSET needs ORDER BY). Run one statement at a time. ' +
  'CREATE TABLE ... STORED AS PARQUET AS SELECT, CREATE VIEW, INSERT INTO and INSERT OVERWRITE work; UPDATE and DELETE need Kudu or Iceberg tables. ' +
  'After data changes outside Impala, run REFRESH t or INVALIDATE METADATA t. ' +
  'Use Impala functions: to_date, datediff, date_add, from_unixtime, unix_timestamp, trunc, extract, nvl, coalesce, concat, concat_ws, ' +
  'group_concat, ndv, appx_median, regexp_extract.';

exports.activate = (api) => {
  // From here on Studio can save, test and query Impala connections, show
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
      closeAllSessions();
    },
    integrations: {
      'rosetta.dbt': dbtSupport,
      'rosetta.rosetta-cli': rosettaSupport,
    },
  });
  // The form's schema picker. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('impala:list-schemas', async (_event, conn) => {
    try {
      return { ok: true, items: await listSchemas(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('Apache Impala connections are available');
};

exports.deactivate = () => closeAllSessions();

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a SELECT with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// A derived table does not promise to keep the order of an ORDER BY inside
// it, so the cap is put on the query itself instead. A query that already
// limits its rows is left wrapped.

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
        if (sql[j] === '\\' && c !== '`') {
          // Impala strings escape with a backslash.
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
  if (words.includes('LIMIT') || words.includes('FETCH') || words.includes('OFFSET') || words.includes('TABLESAMPLE')) {
    return sql;
  }
  // A trailing line comment would swallow the LIMIT, hence the new line.
  return `${body}\nLIMIT ${n}`;
}

// For the extension's own tests.
exports.internals = {
  descriptor,
  dbtSupport,
  rosettaSupport,
  validate,
  test,
  query,
  extractSchema,
  listSchemas,
  sameTarget,
  nameHint,
  agentHint,
  connectArgs,
  openSession,
  closeSession,
  runStatement,
  splitStatements,
  decodeRowSet,
  typeOf,
  toCell,
  int64Text,
  cleanMessage,
  messageOf,
  uniqueNames,
  withEmptyDefault,
  studioPaging,
  closeAllSessions,
  sessions,
  hooks,
  SESSION_SETTINGS,
  setDriver: (fake) => {
    driver = fake;
  },
};
