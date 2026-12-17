// Main-process half of the Arrow Flight SQL extension: how Studio reaches a
// server that speaks Apache Arrow Flight SQL (SQL over gRPC, answers as
// Arrow record batches). GizmoSQL (DuckDB or SQLite behind Flight SQL) is
// the server it is tested with; other Flight SQL servers work the same way
// for queries and the Data tree.
//
// The client is in flight.js: gRPC through @grpc/grpc-js and the Arrow IPC
// reader of apache-arrow, both plain JavaScript, bundled into
// vendor/flight.js (`.build/` rebuilds it). No Java, no native parts.
//
// A saved connection looks like:
//   { type: 'flightsql', name, host, port, tls, skipVerify, caFile,
//     authType, username, password, token, catalog, schema, queryTimeout }
//
// authType is one of:
//   password  Flight's basic sign-in: a user name and password exchanged
//             (Handshake) for a bearer token
//   token     a bearer token the user has (a JWT, a personal access token)
//   none      no sign-in
//
// catalog and schema are optional. When set they are sent to the server as
// Flight SQL session options (SetSessionOptions), so unqualified names
// resolve there, and the Data tree shows that catalog.

const fs = require('node:fs');
const flight = require('./flight.js');

const { FlightSqlClient, Writer, decode, statementQuery, getCatalogs, getDbSchemas, getTables, getPrimaryKeys, rowsOf, typeName, grpc } =
  flight;

const DEFAULT_PORT = 31337;
const AUTH_TYPES = ['password', 'token', 'none'];
const MAX_ROWS = 10000;
const CONNECT_TIMEOUT_MS = 20000;
const TEST_TIMEOUT_MS = 30000;
const SCHEMA_TIMEOUT_MS = 120000;
// A signed-in client is kept this long after its last use.
const CLIENT_IDLE_MS = 2 * 60 * 1000;
// Primary keys are asked for table by table: only for this many tables.
const MAX_KEY_TABLES = 300;

// Catalogs and schemas a server keeps for itself (DuckDB, GizmoSQL,
// DataFusion, PostgreSQL-like servers).
const SYSTEM_CATALOGS = new Set(['system', 'temp', '_gizmosql_system']);
const SYSTEM_SCHEMAS = new Set(['information_schema', 'pg_catalog', 'sys']);

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'flightsql',
  displayName: 'Arrow Flight SQL',
  aliases: ['flight sql', 'arrow flight', 'flightsql', 'gizmosql', 'arrow-flight-sql'],
  capabilities: { dbt: true },
  sql: { rules: { quote: 'double', folding: 'none', limit: 'limit' } },
  lineageDialect: 'generic',
};

const trimmed = (value) => (value == null ? '' : String(value).trim());
const hostOf = (conn) => trimmed(conn.host);
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const authOf = (conn) => (AUTH_TYPES.includes(conn.authType) ? conn.authType : 'password');
const timeoutOf = (conn) => {
  const seconds = Number(conn.queryTimeout);
  return Number.isInteger(seconds) && seconds > 0 ? seconds : 0;
};
const isTemplated = (value) => typeof value === 'string' && value.includes('{{');
const isSystemCatalog = (name) => SYSTEM_CATALOGS.has(String(name || '').toLowerCase());
const isSystemSchema = (name) => SYSTEM_SCHEMAS.has(String(name || '').toLowerCase());

// What the client is told about the connection.
const clientOptions = (conn) => {
  const auth = authOf(conn);
  return {
    host: hostOf(conn),
    port: portOf(conn),
    tls: conn.tls === true,
    skipVerify: conn.tls === true && conn.skipVerify === true,
    caFile: conn.tls === true ? trimmed(conn.caFile) : '',
    authType: auth,
    username: auth === 'password' ? trimmed(conn.username) : '',
    password: auth === 'password' ? (conn.password == null ? '' : String(conn.password)) : '',
    token: auth === 'token' ? trimmed(conn.token) : '',
    connectTimeoutMs: CONNECT_TIMEOUT_MS,
  };
};
// The session options sent after sign-in.
const sessionOf = (conn) => ({ catalog: trimmed(conn.catalog), schema: trimmed(conn.schema) });

// ------------------------------------------------------------------ dbt

// The adapter `dbt-gizmosql` (type `gizmosql`), maintained by GizmoData. It
// works with GizmoSQL servers that run DuckDB, and signs in with a user name
// and password. Its profile takes host, port, username, password,
// use_encryption (TLS), tls_skip_verify, database (the catalog) and schema;
// without database or schema it asks the server for its current ones.
// Studio sets db-password-<name> only when the keystore holds a password,
// and dbt stops on an env_var that is not set, so that reference gets an
// empty default.
const withEmptyDefault = (ref) =>
  typeof ref === 'string' ? ref.replace(/^\{\{\s*env_var\((["'])([^"']+)\1\)\s*\}\}$/, '{{ env_var("$2", "") }}') : ref;

const dbtSupport = {
  adapterType: 'gizmosql',
  adapterPackage: 'dbt-gizmosql',
  toProfileOutput: (conn, refs) => {
    const output = {
      type: 'gizmosql',
      host: hostOf(conn),
      port: portOf(conn),
      use_encryption: conn.tls === true,
      tls_skip_verify: conn.tls === true && conn.skipVerify === true,
    };
    if (authOf(conn) === 'password') {
      output.username = refs.env('user');
      output.password = withEmptyDefault(refs.env('password'));
    }
    if (trimmed(conn.catalog)) output.database = trimmed(conn.catalog);
    if (trimmed(conn.schema)) output.schema = trimmed(conn.schema);
    output.threads = 4;
    return output;
  },
  // For a dbt project that is cloned or imported: the connection settings
  // of its profiles.yml. Secrets are asked for.
  fromProfileOutput: (output) => {
    const flag = (value, fallback) =>
      value === undefined || value === null || isTemplated(value) ? fallback : value === true || /^(true|1|yes)$/i.test(String(value));
    const tls = flag(output.use_encryption !== undefined ? output.use_encryption : output.use_tls, true);
    const user = output.username || output.user;
    const catalog = output.database || output.catalog || output.dbname;
    const result = {
      host: output.host || 'localhost',
      port: Number(output.port) || DEFAULT_PORT,
      tls,
      skipVerify: tls && flag(output.tls_skip_verify !== undefined ? output.tls_skip_verify : output.disable_certificate_verification, false),
      authType: 'password',
      catalog: catalog && !isTemplated(catalog) ? catalog : '',
      schema: output.schema && !isTemplated(output.schema) ? output.schema : '',
    };
    if (user && !isTemplated(user)) result.username = user;
    return result;
  },
};

// ------------------------------------------------------- the client pool

// Signed-in clients, kept per connection settings and reused, one statement
// at a time each: a Flight SQL session runs one statement at a time, and
// Studio may read the Data tree while a query runs.
const pools = new Map();

const poolKey = (conn) => JSON.stringify([clientOptions(conn), sessionOf(conn)]);

// Sends the catalog and schema as session options. A server without
// session options (or without one of these options) is fine: the catalog
// then only chooses what the Data tree shows. A value the server refuses is
// an error.
const applySession = async (client, session) => {
  const entries = Object.entries(session).filter(([, value]) => value);
  if (!entries.length) return;
  const request = new Writer();
  entries.forEach(([name, value]) => {
    // map<string, SessionOptionValue>: entry { key = 1, value = 2 },
    // SessionOptionValue { string_value = 1 }.
    request.bytes(1, new Writer().string(1, name).bytes(2, new Writer().string(1, value).finish()).finish());
  });
  let results;
  try {
    results = await client.action('SetSessionOptions', request.finish(), { timeoutMs: TEST_TIMEOUT_MS });
  } catch (error) {
    if (error.code === grpc.status.UNIMPLEMENTED || error.code === grpc.status.NOT_FOUND) return;
    throw new Error(`The server refused the catalog or schema (${entries.map(([name, value]) => `${name} ${value}`).join(', ')}): ${error.message}`);
  }
  // SetSessionOptionsResult { errors = 1: map<string, Error { value = 1 }> }:
  // 1 is an option the server does not have, 2 and 3 a value it refused.
  for (const body of results) {
    for (const entry of decode(body).get(1) || []) {
      const fields = decode(entry);
      const name = String((fields.get(1) || [''])[0]);
      const error = fields.get(2) ? Number((decode(fields.get(2)[0]).get(1) || [0n])[0]) : 0;
      if (error === 2 || error === 3) throw new Error(`The server refused the ${name} ${session[name]}`);
    }
  }
};

const closeClient = (client) => {
  // CloseSession ends the server's session; then the channel is closed.
  client
    .action('CloseSession', Buffer.alloc(0), { timeoutMs: 3000 })
    .catch(() => {})
    .then(() => client.close());
};

const newClient = async (conn, deps = {}) => {
  const make = deps.makeClient || ((options) => new FlightSqlClient(options));
  const client = make(clientOptions(conn));
  await client.open();
  try {
    await applySession(client, sessionOf(conn));
  } catch (error) {
    closeClient(client);
    throw error;
  }
  return client;
};

// A client from the pool (or a new one). `release(keep)` gives it back, or
// ends it when keep is false (after Stop or a broken connection).
const acquire = async (conn, deps = {}) => {
  const key = poolKey(conn);
  const pool = pools.get(key) || [];
  pools.set(key, pool);
  const idle = pool.pop();
  let client;
  let reused = false;
  if (idle) {
    clearTimeout(idle.timer);
    client = idle.client;
    reused = true;
  } else {
    client = await newClient(conn, deps);
  }
  let released = false;
  const release = (keep) => {
    if (released) return;
    released = true;
    if (!keep) {
      closeClient(client);
      return;
    }
    const entry = { client };
    entry.timer = setTimeout(() => {
      const list = pools.get(key) || [];
      const at = list.indexOf(entry);
      if (at >= 0) list.splice(at, 1);
      closeClient(client);
    }, CLIENT_IDLE_MS);
    if (entry.timer.unref) entry.timer.unref();
    (pools.get(key) || pools.set(key, []).get(key)).push(entry);
  };
  return { client, release, reused };
};

const closeAllClients = () => {
  for (const pool of pools.values()) {
    pool.forEach((entry) => {
      clearTimeout(entry.timer);
      closeClient(entry.client);
    });
  }
  pools.clear();
};

// Errors after which a client is not reused: the server is gone, the
// session or token ended, or the call was cut.
const BROKEN = new Set([grpc.status.UNAVAILABLE, grpc.status.UNAUTHENTICATED, grpc.status.CANCELLED, grpc.status.DEADLINE_EXCEEDED, grpc.status.INTERNAL]);

// Runs work(client) with a pooled client. A reused client whose session
// or token has ended is replaced once.
const withClient = async (conn, work, deps = {}) => {
  for (let attempt = 0; ; attempt += 1) {
    const lease = await acquire(conn, deps);
    try {
      const result = await work(lease.client);
      lease.release(true);
      return result;
    } catch (error) {
      const broken = BROKEN.has(error && error.code);
      lease.release(!broken);
      if (lease.reused && attempt === 0 && error && (error.code === grpc.status.UNAUTHENTICATED || error.code === grpc.status.UNAVAILABLE)) continue;
      throw error;
    }
  }
};

// ------------------------------------------------ statements and row cap

// Splits a run into statements at semicolons outside strings, quoted
// names, dollar-quoted strings and comments.
const splitStatements = (sql) => {
  const statements = [];
  const text = String(sql || '');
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
        if (text[j] === c) {
          if (text[j + 1] === c) {
            j += 2;
            continue;
          }
          break;
        }
        if (c === "'" && text[j] === '\\' && text[j + 1] === "'") {
          // Some dialects escape a quote with a backslash; harmless where
          // they do not, since the next quote still ends the string.
          j += 1;
        }
        j += 1;
      }
      i = j + 1;
    } else if (c === '$') {
      const tag = /^\$[A-Za-z_]*\$/.exec(text.slice(i));
      if (tag) {
        const end = text.indexOf(tag[0], i + tag[0].length);
        i = end < 0 ? text.length : end + tag[0].length;
      } else {
        i += 1;
      }
    } else if (c === ';') {
      statements.push(text.slice(start, i));
      start = i + 1;
      i += 1;
    } else {
      i += 1;
    }
  }
  statements.push(text.slice(start));
  return statements
    .map((statement) => statement.trim())
    .filter((statement) => statement.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, '').trim());
};

// The words of `sql` outside parentheses, strings and comments, upper case.
function topLevelWords(sql) {
  const words = [];
  let depth = 0;
  let i = 0;
  const text = String(sql || '');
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
      while (j < text.length && text[j] !== c) j += 1;
      i = j + 1;
    } else if (c === '(') {
      depth += 1;
      i += 1;
    } else if (c === ')') {
      depth -= 1;
      i += 1;
    } else if (/[A-Za-z_]/.test(c)) {
      let j = i;
      while (j < text.length && /[A-Za-z0-9_$]/.test(text[j])) j += 1;
      if (depth === 0) words.push(text.slice(i, j).toUpperCase());
      i = j;
    } else {
      i += 1;
    }
  }
  return words;
}

// Statements that answer rows go through GetFlightInfo and DoGet; the rest
// (DDL, INSERT, UPDATE, DELETE, SET) through DoPut, which answers the
// number of rows changed. A statement with RETURNING answers rows.
const ROW_WORDS = new Set([
  'SELECT', 'WITH', 'VALUES', 'TABLE', 'FROM', 'SHOW', 'DESCRIBE', 'DESC', 'EXPLAIN', 'PRAGMA',
  'SUMMARIZE', 'CALL', 'PIVOT', 'UNPIVOT', 'LIST',
]);
const answersRows = (sql) => {
  const trimmedSql = String(sql).replace(/^(\s|--[^\n]*\n|\/\*[\s\S]*?\*\/)+/, '');
  if (trimmedSql.startsWith('(')) return true;
  const words = topLevelWords(sql);
  return ROW_WORDS.has(words[0]) || words.includes('RETURNING');
};

// Studio's notebooks cap a SELECT with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// A subquery need not keep the order of its ORDER BY, and the wrapper breaks
// a cell that is not one SELECT, so the cap goes on the query itself when it
// has no LIMIT, OFFSET or FETCH of its own; a cell that is not a SELECT runs
// as it is, and the row cap of the client keeps it to n rows.
const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;

function studioPaging(sql) {
  if (typeof sql !== 'string') return { sql, maxRows: MAX_ROWS };
  const cap = ROW_CAP_WRAPPER.exec(sql);
  if (!cap) return { sql, maxRows: MAX_ROWS };
  const body = cap[1].replace(/[\s;]+$/, '');
  const n = Number(cap[2]);
  const maxRows = Math.min(n, MAX_ROWS);
  if (splitStatements(body).length !== 1) return { sql: body, maxRows };
  const words = topLevelWords(body);
  if (!['SELECT', 'WITH', 'FROM'].includes(words[0])) {
    return { sql: answersRows(body) ? `SELECT * FROM (\n${body}\n) AS rs_result LIMIT ${n}` : body, maxRows };
  }
  if (words.includes('LIMIT') || words.includes('OFFSET') || words.includes('FETCH')) {
    return { sql: `SELECT * FROM (\n${body}\n) AS rs_result LIMIT ${n}`, maxRows };
  }
  // A trailing line comment would swallow the clause, hence the new line.
  return { sql: `${body}\nLIMIT ${n}`, maxRows };
}

// ------------------------------------------------------------ the Data tree

// The rows of a Flight SQL metadata answer as plain objects (binary columns
// stay bytes).
const metaRows = (table) => {
  if (!table) return [];
  const names = table.schema.fields.map((field) => field.name);
  const rows = [];
  for (let row = 0; row < table.numRows; row += 1) {
    const out = {};
    names.forEach((name, index) => {
      const value = table.getChildAt(index).get(row);
      out[name] = typeof value === 'bigint' ? Number(value) : value;
    });
    rows.push(out);
  }
  return rows;
};

// The columns of a table from GetTables' table_schema (an Arrow IPC
// schema). Flight SQL servers may describe each column in its field
// metadata: ARROW:FLIGHT:SQL:TYPE_NAME, PRECISION, SCALE, IS_AUTO_INCREMENT.
const columnsOf = (schemaBytes) => {
  if (!schemaBytes || !schemaBytes.length) return [];
  const stream = flight.schemaStream(Buffer.from(schemaBytes.buffer, schemaBytes.byteOffset, schemaBytes.byteLength));
  const fields = flight.arrow.tableFromIPC(stream).schema.fields;
  return fields.map((field, index) => {
    const meta = field.metadata || new Map();
    const get = (name) => meta.get(`ARROW:FLIGHT:SQL:${name}`);
    const type = field.type;
    const isDecimal = type.typeId === flight.arrow.Type.Decimal;
    const precision = Number(get('PRECISION')) || (isDecimal ? type.precision : 0);
    const scale = Number(get('SCALE')) || (isDecimal ? type.scale : 0);
    let label = get('TYPE_NAME') || typeName(type);
    if (get('TYPE_NAME') && /^(DECIMAL|NUMERIC)$/i.test(label) && precision) label = `${label}(${precision},${scale})`;
    // Some servers (GizmoSQL) name a list column by its element type.
    const isList = [flight.arrow.Type.List, flight.arrow.Type.LargeList, flight.arrow.Type.FixedSizeList].includes(type.typeId);
    if (get('TYPE_NAME') && isList && !/\[|LIST|ARRAY/i.test(label)) label = `${label}[]`;
    return {
      name: field.name,
      typeName: label,
      ordinalPosition: index + 1,
      primaryKeySequenceId: 0,
      columnDisplaySize: 0,
      scale,
      precision,
      columnProperties: [],
      autoincrement: /^(1|true)$/i.test(String(get('IS_AUTO_INCREMENT') || '')),
      primaryKey: false,
      nullable: field.nullable !== false,
      foreignKeys: [],
    };
  });
};

// The catalogs to show: the connection's own, else the server's catalogs
// without its system ones (none: a server without catalogs).
const catalogsFor = async (client, conn) => {
  if (trimmed(conn.catalog)) return [trimmed(conn.catalog)];
  const { table } = await client.fetch(getCatalogs(), { timeoutMs: SCHEMA_TIMEOUT_MS });
  const names = metaRows(table)
    .map((row) => row.catalog_name)
    .filter((name) => name !== null && name !== undefined && !isSystemCatalog(name));
  return names.length ? names : [undefined];
};

const readTables = async (client, catalog) => {
  try {
    const { table } = await client.fetch(getTables({ catalog, includeSchema: true }), { timeoutMs: SCHEMA_TIMEOUT_MS });
    return metaRows(table);
  } catch (error) {
    // A server that cannot describe the columns still lists the tables.
    if (error.code !== grpc.status.UNIMPLEMENTED && error.code !== grpc.status.INVALID_ARGUMENT) throw error;
    const { table } = await client.fetch(getTables({ catalog }), { timeoutMs: SCHEMA_TIMEOUT_MS });
    return metaRows(table);
  }
};

// Primary keys, table by table, one call at a time: a Flight SQL session
// (GizmoSQL's, for one) runs one statement at a time. A server without
// GetPrimaryKeys just has none.
const readPrimaryKeys = async (client, tables) => {
  const keys = new Map();
  for (const table of tables.filter((item) => item.type === 'TABLE').slice(0, MAX_KEY_TABLES)) {
    try {
      const { table: answer } = await client.fetch(getPrimaryKeys(table.catalog, table.rawSchema, table.name), { timeoutMs: SCHEMA_TIMEOUT_MS });
      metaRows(answer).forEach((row) =>
        keys.set(`${table.catalog}\u0000${table.rawSchema}\u0000${table.name}\u0000${row.column_name}`, Number(row.key_sequence) || 1),
      );
    } catch (error) {
      if (error.code === grpc.status.UNIMPLEMENTED) break;
    }
  }
  return keys;
};

const tableType = (type) => (/VIEW/i.test(String(type || '')) ? 'VIEW' : 'TABLE');

// The tables, views and columns for Studio's Data tree. With more than one
// catalog shown, a schema is shown as catalog.schema.
const readSchema = async (client, conn) => {
  const catalogs = await catalogsFor(client, conn);
  const tables = [];
  for (const catalog of catalogs) {
    for (const row of await readTables(client, catalog)) {
      if (isSystemCatalog(row.catalog_name) || isSystemSchema(row.db_schema_name)) continue;
      // System tables of servers that list them (SYSTEM TABLE, SYSTEM VIEW).
      if (/^SYSTEM/i.test(String(row.table_type || ''))) continue;
      tables.push({
        catalog: row.catalog_name === null || row.catalog_name === undefined ? undefined : row.catalog_name,
        rawSchema: row.db_schema_name === null || row.db_schema_name === undefined ? '' : row.db_schema_name,
        name: row.table_name,
        type: tableType(row.table_type),
        columns: columnsOf(row.table_schema),
      });
    }
  }
  const shownCatalogs = new Set(tables.map((table) => table.catalog));
  const keys = await readPrimaryKeys(client, tables);
  return tables.map((table) => ({
    name: table.name,
    schema: shownCatalogs.size > 1 && table.catalog ? `${table.catalog}.${table.rawSchema}` : table.rawSchema,
    type: table.type,
    columns: table.columns.map((column) => {
      const sequence = keys.get(`${table.catalog}\u0000${table.rawSchema}\u0000${table.name}\u0000${column.name}`) || 0;
      return { ...column, primaryKeySequenceId: sequence, primaryKey: sequence > 0 };
    }),
  }));
};

// ------------------------------------------------------- the connector

const validate = async (conn) => {
  if (!hostOf(conn)) throw new Error('Host is required');
  if (/^[a-z+]+:\/\//i.test(hostOf(conn))) throw new Error('Host is the name only (such as localhost): no grpc:// or https://');
  if (conn.port !== undefined && conn.port !== '' && conn.port !== null) {
    const port = Number(conn.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Port must be a number between 1 and 65535');
  }
  if (conn.authType !== undefined && conn.authType !== '' && !AUTH_TYPES.includes(conn.authType)) {
    throw new Error(`Sign-in must be one of ${AUTH_TYPES.join(', ')}`);
  }
  const auth = authOf(conn);
  if (auth === 'password' && !trimmed(conn.username)) throw new Error('User is required for a sign-in with a password');
  if (auth === 'token' && !trimmed(conn.token)) throw new Error('The token is required for a sign-in with a token');
  if (conn.tls === true && trimmed(conn.caFile) && !fs.existsSync(trimmed(conn.caFile))) {
    throw new Error(`The CA certificate file ${trimmed(conn.caFile)} does not exist`);
  }
  if (conn.queryTimeout !== undefined && conn.queryTimeout !== '' && conn.queryTimeout !== null) {
    const seconds = Number(conn.queryTimeout);
    if (!Number.isInteger(seconds) || seconds < 0) throw new Error('Query timeout must be a whole number of seconds (0 for none)');
  }
};

// Errors in words a user can act on.
const messageOf = (error, conn = {}) => {
  const message = String((error && error.message) || error || 'Unknown error');
  const code = error && error.code;
  const hints = [];
  if (/ECONNREFUSED/.test(message)) {
    hints.push(`Is the Flight SQL server running on ${hostOf(conn)}:${portOf(conn)}?`);
  } else if (/ENOTFOUND|EAI_AGAIN/.test(message)) {
    hints.push(`The host name ${hostOf(conn)} was not found.`);
  } else if (/wrong version number|packet length too long|http\/1\.x/i.test(message)) {
    hints.push(conn.tls ? 'The server does not speak TLS on this port: turn TLS off.' : 'Check the port: the server answered something that is not gRPC.');
  } else if (/certificate|self[- ]signed|unable to verify|CERT_/i.test(message)) {
    hints.push('The server\'s TLS certificate was not trusted: give its CA certificate file, or tick "Skip certificate verification" for a test server.');
  } else if (conn.tls !== true && code === grpc.status.UNAVAILABLE && /Connection dropped|Received RST|ECONNRESET|protocol error/i.test(message)) {
    hints.push('The server may require TLS: turn TLS on.');
  }
  if (code === grpc.status.UNAUTHENTICATED || /Invalid credentials|authentication failed/i.test(message)) {
    hints.push(authOf(conn) === 'token' ? 'The server did not accept the token.' : 'Check the user name and password.');
  } else if (/Authorization Header|authorization/i.test(message) && authOf(conn) === 'none') {
    hints.push('The server needs a sign-in: choose a user and password or a token.');
  }
  if (code === grpc.status.DEADLINE_EXCEEDED && timeoutOf(conn)) {
    hints.push(`This connection's query timeout (${timeoutOf(conn)} s) ended it.`);
  }
  return hints.length ? `${message}\n${hints.join('\n')}` : message;
};

const CANCELLED = 'Query cancelled';

const makeConnector = (deps = {}) => {
  const run = (conn, work) => withClient(conn, work, deps);

  // Test Connection: a new session (sign-in and session options) and
  // SELECT 1.
  const test = async (conn) => {
    await validate(conn);
    let client;
    try {
      client = await newClient(conn, deps);
      const { table } = await client.fetch(statementQuery('SELECT 1'), { timeoutMs: TEST_TIMEOUT_MS, maxRows: 1 });
      if (!table) throw new Error('The server answered SELECT 1 without a result');
      return true;
    } catch (error) {
      throw new Error(messageOf(error, conn));
    } finally {
      if (client) closeClient(client);
    }
  };

  // One run of the SQL editor or a notebook cell: the statements in order
  // on one session, the last one's rows (or row count) shown.
  const query = async (conn, studioSql, ctx) => {
    const { sql, maxRows } = studioPaging(studioSql);
    const statements = splitStatements(sql);
    if (!statements.length) return { success: true, data: [], fields: [], rowCount: 0 };
    let cancelled = false;
    let stop = null;
    const stopped = new Promise((resolve) => {
      stop = resolve;
    });
    const calls = new Set();
    let infoBytes = null;
    let current = null;
    if (ctx && typeof ctx.onCancelable === 'function') {
      ctx.onCancelable(() => {
        if (cancelled) return;
        cancelled = true;
        stop({ success: false, error: CANCELLED });
        // Flight SQL's CancelFlightInfo for the running statement, then the
        // gRPC calls are cut (the server stops when its stream is cancelled).
        if (current && infoBytes) current.cancel(infoBytes).catch(() => {});
        calls.forEach((call) => call.cancel());
      });
    }
    const timeoutMs = timeoutOf(conn) * 1000 || undefined;
    const work = run(conn, async (client) => {
      current = client;
      let result = { success: true, data: [], fields: [], rowCount: 0 };
      for (const statement of statements) {
        if (cancelled) throw Object.assign(new Error(CANCELLED), { code: grpc.status.CANCELLED });
        const track = ({ call, info }) => {
          if (call) {
            calls.add(call);
            call.on('status', () => calls.delete(call));
          }
          if (info) infoBytes = info;
        };
        if (answersRows(statement)) {
          result = await fetchRows(client, statement, { maxRows, timeoutMs, track });
        } else {
          try {
            const count = await client.update(statement, { timeoutMs, onCall: (call) => track({ call }) });
            result = { success: true, data: [], fields: [], rowCount: Math.max(count, 0) };
          } catch (error) {
            // A server without DoPut updates runs every statement as a query.
            if (error.code !== grpc.status.UNIMPLEMENTED) throw error;
            result = await fetchRows(client, statement, { maxRows, timeoutMs, track });
          }
        }
      }
      return result;
    }).catch((error) => (cancelled ? { success: false, error: CANCELLED } : { success: false, error: messageOf(error, conn) }));
    return Promise.race([work, stopped]);
  };

  const extractSchema = async (conn) => {
    try {
      return { tables: await run(conn, (client) => readSchema(client, conn)) };
    } catch (error) {
      throw new Error(messageOf(error, conn));
    }
  };

  // The catalogs and schemas, for the form's pickers; read without the
  // saved catalog and schema.
  const listCatalogs = async (conn) => {
    await validate(conn);
    const bare = { ...conn, catalog: '', schema: '' };
    try {
      return await run(bare, async (client) => {
        const { table } = await client.fetch(getCatalogs(), { timeoutMs: TEST_TIMEOUT_MS });
        return metaRows(table)
          .map((row) => row.catalog_name)
          .filter((name) => name && !isSystemCatalog(name));
      });
    } catch (error) {
      throw new Error(messageOf(error, conn));
    }
  };

  const listSchemas = async (conn, catalog) => {
    await validate(conn);
    const bare = { ...conn, catalog: '', schema: '' };
    const wanted = trimmed(catalog === undefined ? conn.catalog : catalog);
    try {
      return await run(bare, async (client) => {
        const { table } = await client.fetch(getDbSchemas(wanted || undefined), { timeoutMs: TEST_TIMEOUT_MS });
        const names = metaRows(table)
          .filter((row) => !isSystemCatalog(row.catalog_name) && !isSystemSchema(row.db_schema_name))
          .map((row) => row.db_schema_name)
          .filter(Boolean);
        return [...new Set(names)];
      });
    } catch (error) {
      throw new Error(messageOf(error, conn));
    }
  };

  return { validate, test, query, extractSchema, listCatalogs, listSchemas };
};

// GetFlightInfo + DoGet of one statement, as Studio's result.
const fetchRows = async (client, sql, options) => {
  const { table, more } = await client.fetch(statementQuery(sql), options);
  if (!table) return { success: true, data: [], fields: [], rowCount: 0 };
  const { fields, rows } = rowsOf(table, options.maxRows || MAX_ROWS);
  // DDL run as a query answers an empty "Count" column on some servers.
  return { success: true, data: rows, fields, rowCount: rows.length, truncated: more || table.numRows > rows.length };
};

const sameTarget = (a, b) =>
  hostOf(a).toLowerCase() === hostOf(b).toLowerCase() && portOf(a) === portOf(b) && trimmed(a.catalog) === trimmed(b.catalog);

const nameHint = (conn) => trimmed(conn.catalog) || hostOf(conn) || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to a server through Apache Arrow Flight SQL; the SQL dialect is that of the engine behind it. ' +
  'For GizmoSQL it is DuckDB SQL: double-quoted identifiers, LIMIT/OFFSET, catalog.schema.table names (the catalog is the attached database), ' +
  'information_schema.tables and information_schema.columns, DESCRIBE t, SHOW TABLES, SUMMARIZE t, read_parquet()/read_csv() table functions, ' +
  'QUALIFY, GROUP BY ALL, list and struct types. Other Flight SQL servers (Dremio, InfluxDB 3, DataFusion-based engines) have their own SQL: ' +
  'keep to standard SELECT with LIMIT when unsure. Each run of the editor uses one session; statements run with auto-commit.';

exports.activate = (api) => {
  const connector = makeConnector();
  // From here on Studio can save, test and query Flight SQL connections,
  // show their tables, and write dbt profiles for dbt-gizmosql. Removed
  // again when the extension is disabled.
  api.connections.register({
    descriptor,
    validate: connector.validate,
    test: connector.test,
    query: connector.query,
    extractSchema: connector.extractSchema,
    sameTarget,
    nameHint,
    agentHint,
    integrations: { 'rosetta.dbt': dbtSupport },
    dispose: closeAllClients,
  });
  // The form's catalog and schema pickers. They answer { ok: true, items }
  // or { ok: false, error }.
  const answer = (fn) => async (_event, ...args) => {
    try {
      return { ok: true, items: await fn(...args) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  };
  api.ipc.handle('flightsql:list-catalogs', answer((conn) => connector.listCatalogs(conn || {})));
  api.ipc.handle('flightsql:list-schemas', answer((conn, catalog) => connector.listSchemas(conn || {}, catalog)));
  api.log.info('Arrow Flight SQL connections are available');
};

exports.deactivate = () => closeAllClients();

// For the extension's own tests.
exports.internals = {
  descriptor,
  dbtSupport,
  clientOptions,
  sessionOf,
  applySession,
  acquire,
  withClient,
  closeAllClients,
  pools,
  splitStatements,
  topLevelWords,
  answersRows,
  studioPaging,
  metaRows,
  columnsOf,
  readSchema,
  validate,
  messageOf,
  makeConnector,
  sameTarget,
  nameHint,
  agentHint,
  withEmptyDefault,
  MAX_ROWS,
  DEFAULT_PORT,
  CLIENT_IDLE_MS,
};
