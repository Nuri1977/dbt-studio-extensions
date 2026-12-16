// Main-process half of the Databend extension: how Studio reaches Databend
// (Databend Cloud, or self-hosted Databend, such as the datafuselabs/databend
// Docker image).
//
// Queries go through Databend's HTTP query API (POST /v1/query, then the
// pages it names), the API that Databend's own drivers and dbt-databend-cloud
// use. It needs only Node's http and https modules, so the extension has no
// driver to bundle and installs as it is. The same API works on Databend
// Cloud (HTTPS on 443) and on a self-hosted server (HTTP on 8000).
//
// A saved connection looks like:
//   { type: 'databend', name, host, port, username, password, database,
//     ssl, trustServerCertificate }
//
// Databend has no schemas inside a database: dbt's `schema` is the database.

const http = require('node:http');
const https = require('node:https');

const DEFAULT_PORT = 8000;
const DEFAULT_TLS_PORT = 443;
const DEFAULT_DATABASE = 'default';
const CONNECT_TIMEOUT_MS = 30000;
// How long one request waits for rows before Databend answers with a page.
const WAIT_SECONDS = 10;
const USER_AGENT = 'rosetta-dbt-studio-databend/0.1.0';
// Databases Databend keeps for itself; not shown in the Data tree or the
// database picker.
const SYSTEM_DATABASE_NAMES = ['system', 'information_schema', 'system_history'];
const SYSTEM_DATABASES = Array.from(new Set(SYSTEM_DATABASE_NAMES.flatMap((n) => [n, n.toUpperCase()])));
const isSystemDatabase = (name) => SYSTEM_DATABASE_NAMES.includes(String(name).toLowerCase());

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'databend',
  displayName: 'Databend',
  aliases: ['databend-cloud', 'databendcloud', 'datafuselabs'],
  capabilities: { dbt: true },
  sql: { rules: { quote: 'double', folding: 'lower', limit: 'limit' } },
  lineageDialect: 'mysql',
};

const isSecure = (conn) => conn.ssl === true;
const portOf = (conn) => Number(conn.port) || (isSecure(conn) ? DEFAULT_TLS_PORT : DEFAULT_PORT);
const hostOf = (conn) => String(conn.host || '').trim();
const databaseOf = (conn) => String(conn.database || '').trim();
const isTemplated = (value) => typeof value === 'string' && value.includes('{{');
// Studio sets db-password-<name> before a dbt command only when the keystore
// holds a password. dbt stops on an env_var that is not set, so the password
// reference gets an empty default: {{ env_var("db-password-x", "") }}.
const withEmptyDefault = (ref) =>
  typeof ref === 'string' ? ref.replace(/^\{\{\s*env_var\((["'])([^"']+)\1\)\s*\}\}$/, '{{ env_var("$2", "") }}') : ref;

// ------------------------------------------------------------------ dbt

// The adapter `dbt-databend-cloud` (type `databend`), maintained by
// Databend Labs. Its profile takes host, port, username, password, schema
// and secure; dbt's schema is the database, as Databend has no schemas
// inside one, and the adapter drops `database`, so none is written. It
// runs on the v1 (Python) engine.
const dbtSupport = {
  adapterType: 'databend',
  adapterPackage: 'dbt-databend-cloud',
  toProfileOutput: (conn, refs) => ({
    type: 'databend',
    host: hostOf(conn),
    port: portOf(conn),
    username: refs.env('user'),
    password: withEmptyDefault(refs.env('password')),
    schema: databaseOf(conn) || DEFAULT_DATABASE,
    secure: isSecure(conn),
    threads: 4,
  }),
  // For a dbt project that is cloned or imported: the connection settings
  // of its profiles.yml. Secrets are asked for.
  fromProfileOutput: (output) => {
    const user = output.username || output.user;
    const secure = output.secure === true || String(output.secure).toLowerCase() === 'true';
    const result = {
      host: output.host,
      port: Number(output.port) || (secure ? DEFAULT_TLS_PORT : DEFAULT_PORT),
      database: output.schema || output.database || output.dbname || DEFAULT_DATABASE,
      ssl: secure,
      trustServerCertificate: false,
    };
    if (user && !isTemplated(user)) result.username = user;
    return result;
  },
};

// ------------------------------------------------------------- Rosetta

// The Databend JDBC driver (com.databend.jdbc.DatabendDriver, Maven
// com.databend:databend-jdbc). The user name and password are not in the
// URL: Studio writes them to main.conf as `${db-user-<name>}` and
// `${db-password-<name>}`.
const rosettaSupport = {
  toJdbcUrl: (conn) =>
    `jdbc:databend://${hostOf(conn)}:${portOf(conn)}/${encodeURIComponent(databaseOf(conn) || DEFAULT_DATABASE)}?ssl=${isSecure(conn)}`,
};

// --------------------------------------------------------- the transport

// One HTTP request. Replaced in the tests.
const realTransport = (options, body, signal) =>
  new Promise((resolve, reject) => {
    const client = options.protocol === 'https:' ? https : http;
    let connected = false;
    const request = client.request(options, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
      response.on('error', reject);
    });
    // Only reaching the server has a time limit; a query may run as long as
    // it needs (Stop ends it).
    const timer = setTimeout(() => {
      if (!connected) request.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }));
    }, CONNECT_TIMEOUT_MS);
    request.on('socket', (socket) => {
      const ready = () => {
        connected = true;
      };
      if (socket.connecting) socket.once(options.protocol === 'https:' ? 'secureConnect' : 'connect', ready);
      else ready();
    });
    const onAbort = () => request.destroy(Object.assign(new Error('Query cancelled'), { cancelled: true }));
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    request.on('error', (error) => {
      if (!error.address) Object.assign(error, { address: options.hostname, port: options.port });
      reject(error);
    });
    request.on('close', () => {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
    });
    request.end(body);
  });

let transport = null;
const send = (options, body, signal) => (transport || realTransport)(options, body, signal);

const requestOptions = (conn, method, path, extraHeaders = {}) => {
  const secure = isSecure(conn);
  const auth = Buffer.from(`${conn.username || ''}:${conn.password || ''}`).toString('base64');
  const options = {
    protocol: secure ? 'https:' : 'http:',
    hostname: hostOf(conn),
    port: portOf(conn),
    path,
    method,
    headers: {
      'User-Agent': USER_AGENT,
      Authorization: `Basic ${auth}`,
      Accept: 'application/json',
      ...extraHeaders,
    },
  };
  if (secure) {
    options.rejectUnauthorized = conn.trustServerCertificate !== true;
    options.servername = options.hostname;
  }
  return options;
};

const parseBody = (response) => {
  const text = String(response.body || '').trim();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text };
  }
};

// An error Databend reported, as an Error with its code.
const databendError = (error) =>
  Object.assign(new Error(String(error.message || 'Databend error').replace(/^\s*error:\s*/i, '').trim()), {
    databendCode: error.code,
  });

const checkStatus = (response, json) => {
  if (response.status === 401) throw Object.assign(new Error('The user name or password was not accepted'), { auth: true });
  if (json && json.error) throw databendError(json.error);
  if (response.status >= 400) {
    throw new Error(`Databend answered HTTP ${response.status}${json && json.raw ? `: ${json.raw.slice(0, 300)}` : ''}`);
  }
};

// Runs one statement through the query API: the first POST, then every
// page until there is no next page. `session` carries the current database
// from one statement to the next, as Databend's clients do. `onStarted`
// gets the kill path as soon as Databend names it.
const runStatement = async (conn, sql, { session, signal, onStarted } = {}) => {
  const body = JSON.stringify({
    sql,
    session: session || (databaseOf(conn) ? { database: databaseOf(conn) } : undefined),
    pagination: { wait_time_secs: WAIT_SECONDS },
  });
  let response = await send(
    requestOptions(conn, 'POST', '/v1/query/', { 'Content-Type': 'application/json' }),
    body,
    signal,
  );
  let json = parseBody(response);
  checkStatus(response, json);
  if (onStarted && json.kill_uri) onStarted({ killUri: json.kill_uri, nodeId: json.node_id });
  let schema = Array.isArray(json.schema) ? json.schema : [];
  // Databend sends the session (with the current database after a USE) on
  // the first page and null on the last, so the newest one given is kept.
  let latestSession = json.session || session;
  const rows = Array.isArray(json.data) ? [...json.data] : [];
  let last = json;
  while (last.next_uri) {
    const sticky = last.node_id ? { 'X-DATABEND-STICKY-NODE': last.node_id } : {};
    response = await send(requestOptions(conn, 'GET', last.next_uri, sticky), undefined, signal);
    json = parseBody(response);
    checkStatus(response, json);
    if ((!schema.length) && Array.isArray(json.schema)) schema = json.schema;
    if (Array.isArray(json.data)) rows.push(...json.data);
    if (json.session) latestSession = json.session;
    last = { ...json, node_id: json.node_id || last.node_id };
  }
  return { schema, rows, session: latestSession, affect: last.affect, stats: last.stats };
};

// ------------------------------------------------------------- results

// Databend sends every value as text. Whole numbers that fit in a
// JavaScript number become numbers; bigger ones, decimals, dates and times
// stay as the text Databend sent, so nothing is rounded or shifted.
const INTEGER_TYPE = /^(Nullable\()?(U?Int(8|16|32|64)|Int(8|16|32|64))\)?$/i;
const FLOAT_TYPE = /^(Nullable\()?(Float32|Float64)\)?$/i;
const BOOLEAN_TYPE = /^(Nullable\()?Boolean\)?$/i;
const toCell = (value, type) => {
  if (value === null || value === undefined) return null;
  const text = String(value);
  if (INTEGER_TYPE.test(type || '') && /^-?\d+$/.test(text)) {
    const n = Number(text);
    return Number.isSafeInteger(n) ? n : text;
  }
  if (FLOAT_TYPE.test(type || '') && text !== '' && !Number.isNaN(Number(text))) return Number(text);
  if (BOOLEAN_TYPE.test(type || '')) return text === '1' || text.toLowerCase() === 'true';
  return text;
};

// A column's type without Databend's Nullable(...) wrapper.
const typeLabel = (type) => String(type || '').replace(/^Nullable\((.*)\)$/, '$1');

// Column names for a row object: SQL allows repeated ones (SELECT 1, 1).
const uniqueNames = (schema) => {
  const seen = new Map();
  return schema.map((column, index) => {
    const base = column && column.name ? column.name : `column${index + 1}`;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
};

// The statements of a run: Databend's API takes one at a time. Strings,
// quoted names and comments are not split.
function splitStatements(sql) {
  const statements = [];
  let start = 0;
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
        if (sql[j] === '\\') {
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
    } else if (c === '$' && sql[i + 1] === '$') {
      // A $$ ... $$ body (UDF scripts).
      const end = sql.indexOf('$$', i + 2);
      i = end < 0 ? sql.length : end + 2;
    } else if (c === ';') {
      statements.push(sql.slice(start, i));
      start = i + 1;
      i += 1;
    } else {
      i += 1;
    }
  }
  statements.push(sql.slice(start));
  return statements.map((s) => s.trim()).filter((s) => s && !/^(--[^\n]*\n?|\/\*[\s\S]*?\*\/|\s)*$/.test(s));
}

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a SELECT with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// A derived table does not keep the order of an ORDER BY inside it, so the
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
          // MySQL strings escape with a backslash too.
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

// ----------------------------------------------------- what Studio calls

// Host and user: enough to reach the server (the database picker).
const validateServer = async (conn) => {
  if (!hostOf(conn)) throw new Error('Host is required');
  if (conn.port !== undefined && conn.port !== '' && conn.port !== null) {
    const port = Number(conn.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Port must be a number between 1 and 65535');
    }
  }
  if (!conn.username || !String(conn.username).trim()) throw new Error('User is required');
};

// A saved connection also names its database: dbt builds models there.
const validate = async (conn) => {
  await validateServer(conn);
  if (!databaseOf(conn)) throw new Error('Database is required');
};

// Errors in words a user can act on.
const messageOf = (error) => {
  if (!error) return 'Unknown error';
  if (error.code === 'ECONNREFUSED') return `Nothing answers at ${error.address || 'the host'}:${error.port || ''}. Is Databend running on this port?`;
  if (error.code === 'ENOTFOUND') return `The host ${error.hostname || error.address || ''} was not found`;
  if (error.code === 'ETIMEDOUT') return `Could not reach ${error.address || 'the host'}:${error.port || ''} within 30 seconds`;
  if (error.code === 'ECONNRESET' || error.code === 'EPROTO') {
    return `${error.message}. Is "Use HTTPS" set to match the server? Databend Cloud needs HTTPS on 443; a local server uses HTTP on 8000.`;
  }
  if (/self[- ]signed|unable to verify|certificate/i.test(error.message || '')) {
    return `${error.message}. For a server with its own certificate, tick "Trust the server certificate".`;
  }
  return error.message || String(error);
};

// The test runs SELECT 1 with the connection's settings.
const test = async (conn) => {
  await validate(conn);
  try {
    const { rows } = await runStatement(conn, 'SELECT 1 AS ok');
    return Boolean(rows[0] && String(rows[0][0]) === '1');
  } catch (error) {
    throw new Error(messageOf(error));
  }
};

const kill = async (conn, started) => {
  if (!started || !started.killUri) return;
  const sticky = started.nodeId ? { 'X-DATABEND-STICKY-NODE': started.nodeId } : {};
  try {
    await send(requestOptions(conn, 'GET', started.killUri, sticky));
  } catch {
    // The statement may already have finished.
  }
};

const query = async (conn, studioSql, ctx) => {
  const sql = studioPaging(studioSql);
  const statements = splitStatements(String(sql || ''));
  if (!statements.length) return { success: true, data: [], fields: [], rowCount: 0 };
  const controller = new AbortController();
  let cancelled = false;
  let started = null;
  if (ctx && ctx.onCancelable) {
    // Stop asks Databend to kill the running statement (its kill page), then
    // drops the request, so the grid is free at once.
    ctx.onCancelable(async () => {
      cancelled = true;
      await kill(conn, started);
      controller.abort();
    });
  }
  try {
    let session;
    let result = null;
    for (const statement of statements) {
      if (cancelled) break;
      started = null;
      result = await runStatement(conn, statement, {
        session,
        signal: controller.signal,
        onStarted: (info) => {
          started = info;
        },
      });
      session = result.session;
    }
    if (cancelled) return { success: false, error: 'Query cancelled' };
    if (!result.schema.length) {
      const affected = result.stats && result.stats.write_progress ? Number(result.stats.write_progress.rows) || 0 : 0;
      return { success: true, data: [], fields: [], rowCount: affected };
    }
    const names = uniqueNames(result.schema);
    const data = result.rows.map((row) =>
      Object.fromEntries(names.map((name, index) => [name, toCell(row[index], result.schema[index].type)])),
    );
    return {
      success: true,
      data,
      fields: names.map((name, index) => ({ name, type: typeLabel(result.schema[index].type) })),
      rowCount: data.length,
    };
  } catch (error) {
    // 1043 ABORTED_QUERY: the kill above.
    if (cancelled || (error && (error.cancelled || error.databendCode === 1043))) {
      return { success: false, error: 'Query cancelled' };
    }
    return { success: false, error: messageOf(error) };
  }
};

// Rows of a catalog query as objects, by column name.
const objects = async (conn, sql) => {
  const { schema, rows } = await runStatement(conn, sql);
  const names = schema.map((column) => column.name.toLowerCase());
  return rows.map((row) => Object.fromEntries(names.map((name, index) => [name, row[index]])));
};

const sqlString = (value) => `'${String(value).replace(/\\/g, '\\\\').replace(/'/g, "''")}'`;
const notSystem = (column) => `${column} NOT IN (${SYSTEM_DATABASES.map(sqlString).join(', ')})`;

// The tables and views of every user database, from information_schema.
// Databend has no primary or foreign keys.
const extractSchema = async (conn) => {
  try {
    const tableRows = await objects(
      conn,
      `SELECT table_schema, table_name, table_type FROM information_schema.tables WHERE ${notSystem('table_schema')}`,
    );
    const columnRows = await objects(
      conn,
      `SELECT table_schema, table_name, column_name, ordinal_position, data_type, is_nullable,
              numeric_precision, numeric_scale, character_maximum_length
         FROM information_schema.columns
        WHERE ${notSystem('table_schema')}
        ORDER BY table_schema, table_name, ordinal_position`,
    );
    const kinds = new Map(tableRows.map((row) => [`${row.table_schema}.${row.table_name}`, row.table_type]));
    const tables = new Map();
    columnRows.forEach((row) => {
      const key = `${row.table_schema}.${row.table_name}`;
      if (!tables.has(key)) {
        tables.set(key, {
          name: row.table_name,
          type: /VIEW/i.test(kinds.get(key) || '') ? 'VIEW' : 'TABLE',
          schema: row.table_schema,
          columns: [],
        });
      }
      tables.get(key).columns.push({
        name: row.column_name,
        typeName: String(row.data_type || ''),
        ordinalPosition: Number(row.ordinal_position) || tables.get(key).columns.length + 1,
        primaryKeySequenceId: 0,
        columnDisplaySize: Number(row.character_maximum_length || row.numeric_precision) || 0,
        scale: Number(row.numeric_scale) || 0,
        precision: Number(row.numeric_precision) || 0,
        columnProperties: [],
        autoincrement: false,
        primaryKey: false,
        nullable: String(row.is_nullable).toUpperCase() === 'YES',
        foreignKeys: [],
      });
    });
    return { tables: Array.from(tables.values()) };
  } catch (error) {
    throw new Error(messageOf(error));
  }
};

// The databases of the server, for the form's database picker.
const listDatabases = async (conn) => {
  await validateServer(conn);
  try {
    const { rows } = await runStatement({ ...conn, database: '' }, 'SHOW DATABASES');
    return rows.map((row) => String(row[0])).filter((name) => !isSystemDatabase(name)).sort();
  } catch (error) {
    throw new Error(messageOf(error));
  }
};

const sameTarget = (a, b) =>
  hostOf(a).toLowerCase() === hostOf(b).toLowerCase() && portOf(a) === portOf(b) && databaseOf(a) === databaseOf(b);

const nameHint = (conn) => databaseOf(conn) || hostOf(conn) || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to Databend, a cloud data warehouse (open source, Rust) with storage on object stores. ' +
  'Unquoted names are folded to lower case; quote identifiers with double quotes or backticks. Limit rows with LIMIT n OFFSET m. ' +
  'There are no schemas inside a database: address objects as database.table. There are no primary or foreign keys; ' +
  'CLUSTER BY (col) orders blocks for pruning. ' +
  'Use window functions, common table expressions, QUALIFY, semi-structured VARIANT columns (col:field, col[0], PARSE_JSON, FLATTEN), ' +
  'MAP and TUPLE types, and COPY INTO / stages to load files. ' +
  'Date functions: TO_DATE, DATE_ADD, DATE_DIFF, DATE_TRUNC, TO_START_OF_MONTH. Cast with CAST(x AS type) or x::type.';

exports.activate = (api) => {
  // From here on Studio can save, test and query Databend connections, show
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
    dispose: () => {},
    integrations: {
      'rosetta.dbt': dbtSupport,
      'rosetta.rosetta-cli': rosettaSupport,
    },
  });
  // The form's database picker. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('databend:list-databases', async (_event, conn) => {
    try {
      return { ok: true, items: await listDatabases(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('Databend connections are available');
};

exports.deactivate = () => {};

// For the extension's own tests.
exports.internals = {
  descriptor,
  dbtSupport,
  rosettaSupport,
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
  toCell,
  typeLabel,
  splitStatements,
  withEmptyDefault,
  studioPaging,
  requestOptions,
  SYSTEM_DATABASES,
  setTransport: (fake) => {
    transport = fake;
  },
};
