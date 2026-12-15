// Main-process half of the Apache Spark extension: how Studio reaches the
// Spark Thrift Server (Spark's HiveServer2-compatible JDBC/ODBC server),
// and other servers of the same protocol such as Apache Kyuubi.
//
// Queries go over the HiveServer2 protocol (Thrift) with hive-driver, a
// pure-JavaScript client. It is bundled into vendor/hive-driver.js, so the
// extension has no native parts and installs as it is. `.build/` holds
// what rebuilds that file.
//
// A saved connection looks like:
//   { type: 'spark', name, host, port, transport, httpPath, authType,
//     username, password, token, ssl, trustServerCertificate, catalog,
//     schema, schemaFilter }
//
// transport is one of:
//   binary   the Thrift TCP port (hive.server2.transport.mode=binary, 10000)
//   http     Thrift over HTTP (transport.mode=http), at <httpPath>
//
// authType is one of:
//   none     SASL PLAIN with a user name and no password: the server's
//            default (hive.server2.authentication=NONE)
//   ldap     SASL PLAIN (binary) or HTTP basic (http) with a user name and
//            a password, checked by LDAP or a custom provider
//   nosasl   no SASL at all (hive.server2.authentication=NOSASL), binary
//   token    a personal access token as HTTP basic token:<token>, over
//            http (Databricks-style endpoints)

const DEFAULT_PORT = 10000;
const DEFAULT_SCHEMA = 'default';
const DEFAULT_HTTP_PATH = 'cliservice';
const SESSION_CATALOG = 'spark_catalog';
const TRANSPORTS = ['binary', 'http'];
const AUTH_TYPES = ['none', 'ldap', 'nosasl', 'token'];
const SESSION_IDLE_MS = 5 * 60 * 1000;
const CONNECT_TIMEOUT_MS = 30 * 1000;
const FETCH_ROWS = 10000;
// Schemas not shown in the Data tree unless named in "Schemas shown".
const HIDDEN_SCHEMAS = ['global_temp'];
// A placeholder password for SASL PLAIN without a password: HiveServer2
// refuses an empty one even when it checks nothing (PyHive sends "x").
const NO_PASSWORD = 'anonymous';

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'spark',
  displayName: 'Apache Spark',
  aliases: ['sparksql', 'spark-thrift'],
  capabilities: { dbt: true },
  // Spark quotes with backticks and is case insensitive for names, which
  // its catalog keeps in lower case.
  sql: { rules: { quote: 'backtick', folding: 'lower', limit: 'limit' } },
  lineageDialect: 'spark',
};

const trimmed = (value) => (value == null ? '' : String(value).trim());
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const transportOf = (conn) => (TRANSPORTS.includes(conn.transport) ? conn.transport : 'binary');
const authOf = (conn) => {
  const auth = AUTH_TYPES.includes(conn.authType) ? conn.authType : 'none';
  if (auth === 'nosasl' && transportOf(conn) === 'http') return 'none';
  if (auth === 'token' && transportOf(conn) === 'binary') return 'none';
  return auth;
};
const httpPathOf = (conn) => trimmed(conn.httpPath).replace(/^\/+/, '') || DEFAULT_HTTP_PATH;
const schemaOf = (conn) => trimmed(conn.schema) || DEFAULT_SCHEMA;
const catalogOf = (conn) => trimmed(conn.catalog);
// A catalog other than the session catalog (an Iceberg or JDBC catalog of
// Spark 3.x): the metadata calls of the protocol only see spark_catalog.
const isOtherCatalog = (conn) => Boolean(catalogOf(conn)) && catalogOf(conn).toLowerCase() !== SESSION_CATALOG;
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

// Databricks-style HTTP paths: sql/protocolv1/o/<organization>/<cluster>.
const DATABRICKS_PATH = /^sql\/protocolv1\/o\/([^/]+)\/([^/?#]+)$/;

// ------------------------------------------------------------------ dbt

// The adapter `dbt-spark` (type `spark`), maintained by dbt Labs. Its
// `thrift` method talks to the Spark Thrift Server through PyHive, which
// the plain `dbt-spark` package does not install: the package to install is
// `dbt-spark[PyHive]` (README). Its `http` method only serves Databricks
// clusters (a token and a cluster id). It runs on the v1 (Python) engine.
const dbtSupport = {
  adapterType: 'spark',
  adapterPackage: 'dbt-spark',
  toProfileOutput: (conn, refs) => {
    const auth = authOf(conn);
    if (transportOf(conn) === 'http') {
      const match = DATABRICKS_PATH.exec(httpPathOf(conn));
      return {
        type: 'spark',
        method: 'http',
        host: trimmed(conn.host),
        port: portOf(conn),
        token: refs.env('token'),
        organization: match ? match[1] : '0',
        cluster: match ? match[2] : '',
        schema: schemaOf(conn),
        threads: 4,
      };
    }
    const output = {
      type: 'spark',
      method: 'thrift',
      host: trimmed(conn.host),
      port: portOf(conn),
      user: refs.env('user'),
      schema: schemaOf(conn),
    };
    // PyHive takes a password only in LDAP (or CUSTOM) mode, and refuses
    // one in the others.
    if (auth === 'ldap') {
      output.auth = 'LDAP';
      output.password = withEmptyDefault(refs.env('password'));
    } else if (auth === 'nosasl') {
      output.auth = 'NOSASL';
    }
    // dbt-spark encrypts but does not check the server certificate.
    if (conn.ssl) output.use_ssl = true;
    output.threads = 4;
    return output;
  },
  // For a dbt project that is cloned or imported: the connection settings
  // of its profiles.yml. Secrets are asked for.
  fromProfileOutput: (output) => {
    const method = String(output.method || 'thrift').toLowerCase();
    if (method === 'http') {
      return {
        transport: 'http',
        host: String(output.host || '').replace(/^https?:\/\//, ''),
        port: Number(output.port) || 443,
        httpPath: `sql/protocolv1/o/${output.organization || '0'}/${output.cluster || ''}`,
        authType: 'token',
        ssl: true,
        trustServerCertificate: false,
        schema: output.schema || DEFAULT_SCHEMA,
      };
    }
    const auth = String(output.auth || 'NONE').toUpperCase();
    const result = {
      transport: 'binary',
      host: output.host,
      port: Number(output.port) || DEFAULT_PORT,
      authType: auth === 'LDAP' || auth === 'CUSTOM' ? 'ldap' : auth === 'NOSASL' ? 'nosasl' : 'none',
      ssl: Boolean(output.use_ssl),
      // dbt-spark does not check certificates either.
      trustServerCertificate: Boolean(output.use_ssl),
      schema: output.schema || DEFAULT_SCHEMA,
    };
    if (output.user && !isTemplated(output.user)) result.username = output.user;
    return result;
  },
};

// ------------------------------------------------------------- Rosetta

// The Spark Thrift Server is reached with the Hive JDBC driver
// (org.apache.hive.jdbc.HiveDriver, Maven org.apache.hive:hive-jdbc), as
// Spark documents. The user name and password are not in the URL: Studio
// writes them to main.conf as `${db-user-<name>}` and `${db-password-<name>}`.
const rosettaSupport = {
  toJdbcUrl: (conn, refs) => {
    let url = `jdbc:hive2://${trimmed(conn.host)}:${portOf(conn)}/${schemaOf(conn)}`;
    const params = [];
    if (conn.ssl) params.push('ssl=true');
    if (transportOf(conn) === 'http') params.push('transportMode=http', `httpPath=${httpPathOf(conn)}`);
    const auth = authOf(conn);
    if (auth === 'nosasl') params.push('auth=noSasl');
    if (auth === 'token') params.push('user=token', `password=${refs && refs.ref ? refs.ref('token') : ''}`);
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

// "org.apache.hive.service.cli.HiveSQLException: Error running query:
// [TABLE_OR_VIEW_NOT_FOUND] org.apache.spark.sql.AnalysisException: ..."
// with a Java stack trace: the message without the Java class names and
// the stack.
const cleanMessage = (text) => {
  let message = String(text || '').trim();
  const stack = message.search(/\n\s*at [\w$.]+\(/);
  if (stack > 0) message = message.slice(0, stack);
  message = message
    .replace(/^org\.apache\.hive\.service\.cli\.HiveSQLException:\s*/, '')
    .replace(/^Error running query:\s*/, '')
    .replace(/(\[[A-Z_.]+\]\s*)?org\.apache\.spark\.sql\.(catalyst\.parser\.Parse|Analysis)Exception:\s*/, '')
    .replace(/(^|\s)[a-z]+(\.[a-z0-9_]+)+\.[A-Z]\w*(Exception|Error):\s*/g, '$1')
    // "[SCHEMA_NOT_FOUND] [SCHEMA_NOT_FOUND] The schema ..."
    .replace(/^(\[[A-Z_.]+\])\s+\1/, '$1')
    // The logical plan Spark appends after "; line 1 pos 14;".
    .replace(/(; line \d+ pos \d+);\n[\s\S]*$/, '$1');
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
  if (/Error validating the login|Authentication error/i.test(text)) {
    return `The server refused the sign-in: ${cleanMessage(text.replace(/^Authentication error:\s*/, ''))}`;
  }
  if (text === 'The connection to the server was closed') {
    return 'The server closed the connection. Check that the transport (binary or HTTP), the sign-in method and TLS match the server.';
  }
  if (error.code === 'ECONNREFUSED') return `Nothing answers at ${error.address || ''}:${error.port || ''}. Is the Spark Thrift Server running?`;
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
    const authentication =
      auth === 'token'
        ? new hive.auth.PlainHttpAuthentication({ username: 'token', password: trimmed(conn.token) })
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

// Opens a connection and a session. `use` runs USE on the connection's
// catalog and schema (not for the schema picker, which has no schema yet).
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
    const request = { client_protocol: T.TProtocolVersion.HIVE_CLI_SERVICE_PROTOCOL_V10, configuration: {} };
    if (authOf(conn) !== 'token' && trimmed(conn.username)) request.username = trimmed(conn.username);
    if (authOf(conn) === 'ldap') request.password = conn.password == null ? '' : String(conn.password);
    const opened = await withTimeout(
      Promise.race([session.driver.openSession(request), session.lost]),
      CONNECT_TIMEOUT_MS,
      'The server did not open a session within 30 seconds',
    );
    checkStatus(opened.status, 'Opening a session');
    session.handle = opened.sessionHandle;
    if (use) {
      // USE catalog.schema switches the current catalog too (Spark 3.0+).
      const target = catalogOf(conn)
        ? `${quoteName(catalogOf(conn))}.${quoteName(schemaOf(conn))}`
        : quoteName(schemaOf(conn));
      await runStatement(session, `USE ${target}`);
    }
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

// The column's type as Spark would write it: decimal(10,2), varchar(20).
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
    checkStatus(fetched.status, 'Fetching rows');
    const batch = decodeRowSet(fetched.results, columns);
    rows.push(...batch);
    // The Spark Thrift Server always says hasMoreRows: false, so read until
    // a batch comes back empty.
    if (!batch.length) break;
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
// names and comments. Spark runs one statement per request.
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
    catalogOf(conn),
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
  if ((auth === 'none' || auth === 'ldap') && !trimmed(conn.username)) throw new Error('User is required');
  if (auth === 'ldap' && !conn.password) throw new Error('The password is required for LDAP sign-in');
  if (auth === 'token' && !trimmed(conn.token)) throw new Error('The access token is required');
  if (/[`\s]/.test(catalogOf(conn))) throw new Error('The catalog name cannot contain spaces or backticks');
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
  // Spark keeps no primary or foreign keys.
  foreignKeys: [],
});

// Spark's session catalog through the protocol's GetTables and GetColumns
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
    if (!row.TABLE_SCHEM || !shown(row.TABLE_SCHEM)) return;
    const key = `${row.TABLE_SCHEM}.${row.TABLE_NAME}`;
    if (!tables.has(key)) tables.set(key, { name: row.TABLE_NAME, type: 'TABLE', schema: row.TABLE_SCHEM, columns: [] });
    const column = emptyColumn(
      row.COLUMN_NAME,
      String(row.TYPE_NAME || '').toLowerCase(),
      Number(row.ORDINAL_POSITION) + 1,
      String(row.IS_NULLABLE).toUpperCase() !== 'NO',
    );
    column.precision = Number(row.COLUMN_SIZE) || 0;
    column.scale = Number(row.DECIMAL_DIGITS) || 0;
    tables.get(key).columns.push(column);
  });
  tables.forEach((table) => table.columns.sort((a, b) => a.ordinalPosition - b.ordinalPosition));
  return Array.from(tables.values());
};

// Another catalog (Iceberg, JDBC, ...) through SQL: SHOW TABLES and SHOW
// VIEWS per schema, DESCRIBE per table. Only the schemas named in "Schemas
// shown" (or the connection's schema), since every table costs a request.
const schemaFromSql = async (session, conn, only) => {
  const catalog = catalogOf(conn);
  const schemas = only.length ? only : [schemaOf(conn)];
  const result = [];
  for (const schema of schemas) {
    const namespace = `${quoteName(catalog)}.${quoteName(schema)}`;
    // eslint-disable-next-line no-await-in-loop
    const tables = await runStatement(session, `SHOW TABLES IN ${namespace}`);
    let views = new Set();
    try {
      // eslint-disable-next-line no-await-in-loop
      const shown = await runStatement(session, `SHOW VIEWS IN ${namespace}`);
      const at = shown.columns.findIndex((column) => /viewName/i.test(column.name));
      views = new Set(shown.rows.map((row) => String(row[at < 0 ? 1 : at])));
    } catch {
      // Not every catalog lists views.
    }
    const nameAt = tables.columns.findIndex((column) => /tableName/i.test(column.name));
    const tempAt = tables.columns.findIndex((column) => /isTemporary/i.test(column.name));
    for (const row of tables.rows) {
      if (tempAt >= 0 && (row[tempAt] === true || row[tempAt] === 'true')) continue;
      const name = String(row[nameAt < 0 ? 1 : nameAt]);
      const table = { name, type: views.has(name) ? 'VIEW' : 'TABLE', schema, columns: [] };
      try {
        // eslint-disable-next-line no-await-in-loop
        const described = await runStatement(session, `DESCRIBE TABLE ${namespace}.${quoteName(name)}`);
        for (const [colName, dataType] of described.rows) {
          // Partition and detail sections start with a blank or # row.
          if (!colName || String(colName).startsWith('#')) break;
          table.columns.push(emptyColumn(String(colName), String(dataType), table.columns.length + 1, true));
        }
      } catch {
        // A table that cannot be described is shown without columns.
      }
      result.push(table);
    }
  }
  return result;
};

const extractSchema = async (conn) => {
  const handle = acquire(conn);
  try {
    const session = await handle.session;
    const only = schemaFilterOf(conn);
    const tables = isOtherCatalog(conn)
      ? await schemaFromSql(session, conn, only)
      : await schemaFromMetadata(session, only);
    return { tables };
  } catch (error) {
    throw new Error(messageOf(error));
  } finally {
    handle.release();
  }
};

// The schemas (databases) of the connection's catalog, for the form's
// schema picker. It needs no schema yet.
const listSchemas = async (conn) => {
  await validate(conn);
  let session = null;
  try {
    session = await openSession(conn, { use: false });
    const catalog = catalogOf(conn);
    const { rows } = await runStatement(session, catalog ? `SHOW NAMESPACES IN ${quoteName(catalog)}` : 'SHOW DATABASES');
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
  catalogOf(a) === catalogOf(b) &&
  schemaOf(a) === schemaOf(b);

const nameHint = (conn) => trimmed(conn.schema) || trimmed(conn.host) || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to Apache Spark SQL through the Spark Thrift Server. ' +
  'Quote identifiers with backticks; names are case insensitive. Tables are database.table (or catalog.database.table with Spark catalogs); ' +
  'schema and database mean the same thing (SHOW DATABASES, SHOW TABLES IN db, DESCRIBE TABLE t, SHOW CREATE TABLE t). ' +
  'Limit rows with LIMIT n (OFFSET m on Spark 3.4+). Run one statement at a time. ' +
  'CREATE TABLE ... USING parquet (or delta / iceberg when installed) AS SELECT, CREATE OR REPLACE VIEW, INSERT INTO and INSERT OVERWRITE work; ' +
  'UPDATE, DELETE and MERGE INTO need Delta Lake or Iceberg tables. There are no primary or foreign keys. ' +
  'Use Spark functions: date_trunc, date_add, datediff, to_date, to_timestamp, date_format, coalesce, nvl, ' +
  'collect_list, explode, array_contains, get_json_object, from_json, approx_count_distinct, percentile_approx. Strings concatenate with || or concat.';

exports.activate = (api) => {
  // From here on Studio can save, test and query Spark connections, show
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
  api.ipc.handle('spark:list-schemas', async (_event, conn) => {
    try {
      return { ok: true, items: await listSchemas(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('Apache Spark connections are available');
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
          // Spark strings escape with a backslash.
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
  uniqueNames,
  withEmptyDefault,
  studioPaging,
  closeAllSessions,
  sessions,
  hooks,
  setDriver: (fake) => {
    driver = fake;
  },
};
