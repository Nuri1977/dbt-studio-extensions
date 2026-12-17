// Main-process half of the TDengine extension: how Studio reaches TDengine
// 3.x (TDengine OSS self-hosted or in Docker, or TDengine Cloud) through
// taosAdapter's REST API.
//
// Everything goes over HTTP with Node's own http and https modules, so the
// extension has no driver to bundle and installs as it is. Each statement is
// POST /rest/sql[/<database>]?req_id=<id> with the statement as the body;
// the answer is JSON: { code, column_meta: [[name, type, length]...], data,
// rows } or { code, desc } for an error.
//
// A saved connection looks like:
//   { type: 'tdengine', name, host, port, ssl, trustServerCertificate,
//     authType, username, password, token, database, showSubtables }
//
// authType is one of:
//   basic   user name and password (Authorization: Basic), root / taosdata
//           on a new server
//   token   a TDengine Cloud token, sent as ?token=<token>
//
// There is no maintained dbt adapter for TDengine, so the extension offers
// no dbt profile.

const http = require('node:http');
const https = require('node:https');
const crypto = require('node:crypto');

const DEFAULT_PORT = 6041;
const DEFAULT_USER = 'root';
const CONNECT_TIMEOUT_MS = 30000;
const MAX_ROWS = 10000;
const MAX_DATABASES = 50;
const MAX_TABLES = 500;
const MAX_SUBTABLES = 1000;
const USER_AGENT = 'rosetta-dbt-studio-tdengine/0.1.0';
const AUTH_TYPES = ['basic', 'token'];
const SYSTEM_DATABASES = ['information_schema', 'performance_schema'];
// TDengine's error codes that Studio tells apart.
const AUTH_FAILURE = 855;
const SYNTAX_ERROR = 9728;

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'tdengine',
  displayName: 'TDengine',
  aliases: ['taos', 'tdengine-cloud', 'taosdata'],
  // No maintained dbt adapter exists for TDengine.
  capabilities: { dbt: false },
  // TDengine SQL: `backtick` names; a row cap is a LIMIT.
  sql: { rules: { quote: 'backtick', folding: 'none', limit: 'limit' } },
  lineageDialect: 'generic',
};

const trimmed = (value) => (value == null ? '' : String(value).trim());
const isSecure = (conn) => conn.ssl === true;
const hostOf = (conn) => trimmed(conn.host).replace(/^https?:\/\//i, '').replace(/\/+$/, '');
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const authOf = (conn) => (AUTH_TYPES.includes(conn.authType) ? conn.authType : 'basic');
const databaseOf = (conn) => trimmed(conn.database);

// A name in backticks, as TDengine quotes it.
const quote = (name) => `\`${String(name).replace(/`/g, '``')}\``;
// A string literal.
const literal = (value) => `'${String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

// --------------------------------------------------------- the transport

// One HTTP request. Replaced in the tests.
const realTransport = (options, body, signal) =>
  new Promise((resolve, reject) => {
    const client = options.protocol === 'https:' ? https : http;
    let connected = false;
    const request = client.request(options, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks).toString('utf8') }));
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

// Kept by the tests to stand in for request ids: a random whole number that
// fits JavaScript's safe range, so it reads back exactly from SHOW QUERIES.
const hooks = { newRequestId: () => crypto.randomInt(1, 2 ** 47) * 64 + crypto.randomInt(0, 64) };

const requestOptions = (conn, database, reqId) => {
  const secure = isSecure(conn);
  const params = new URLSearchParams();
  if (reqId !== undefined && reqId !== null) params.set('req_id', String(reqId));
  if (authOf(conn) === 'token') params.set('token', trimmed(conn.token));
  const headers = { 'User-Agent': USER_AGENT, Accept: 'application/json', 'Content-Type': 'text/plain; charset=utf-8' };
  if (authOf(conn) === 'basic') {
    headers.Authorization = `Basic ${Buffer.from(`${trimmed(conn.username) || DEFAULT_USER}:${conn.password == null ? '' : conn.password}`).toString('base64')}`;
  }
  const query = params.toString();
  const options = {
    protocol: secure ? 'https:' : 'http:',
    hostname: hostOf(conn),
    port: portOf(conn),
    path: `/rest/sql${database ? `/${encodeURIComponent(database)}` : ''}${query ? `?${query}` : ''}`,
    method: 'POST',
    headers,
  };
  if (secure) {
    options.rejectUnauthorized = conn.trustServerCertificate !== true;
    options.servername = options.hostname;
  }
  return options;
};

// JSON.parse, except that whole numbers too big for a JavaScript number
// (BIGINT and BIGINT UNSIGNED past 2^53) come back as their text, so no
// digit is lost.
const parseJson = (text) => {
  let out = '';
  let i = 0;
  let last = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '"') {
      i += 1;
      while (i < text.length && text[i] !== '"') i += text[i] === '\\' ? 2 : 1;
      i += 1;
    } else if (c === '-' || (c >= '0' && c <= '9')) {
      let j = i + 1;
      while (j < text.length && /[0-9.eE+-]/.test(text[j])) j += 1;
      const token = text.slice(i, j);
      if (/^-?\d{16,}$/.test(token) && !Number.isSafeInteger(Number(token))) {
        out += `${text.slice(last, i)}"${token}"`;
        last = j;
      }
      i = j;
    } else {
      i += 1;
    }
  }
  return JSON.parse(out + text.slice(last));
};

const tdError = (code, desc) => Object.assign(new Error(desc || `TDengine error ${code}`), { tdCode: code });

// One statement, answered as parsed JSON: { columns: [{ name, type,
// length }], rows: [[...]], affected }.
const sql = async (conn, statement, { database, signal, reqId } = {}) => {
  const body = Buffer.from(statement, 'utf8');
  const options = requestOptions(conn, database, reqId);
  options.headers['Content-Length'] = body.length;
  const response = await send(options, body, signal);
  const text = String(response.body || '').trim();
  let json = null;
  try {
    json = text ? parseJson(text) : null;
  } catch {
    json = null;
  }
  if (response.status === 401 || (json && json.code === AUTH_FAILURE)) {
    throw Object.assign(tdError(AUTH_FAILURE, (json && json.desc) || 'Authentication failure'), { auth: true });
  }
  if (!json) {
    if (response.status === 404) throw Object.assign(new Error('No REST API at this address (HTTP 404)'), { status: 404 });
    throw Object.assign(new Error(`TDengine answered HTTP ${response.status}${text ? `: ${text.slice(0, 200)}` : ''}`), { status: response.status });
  }
  if (json.code !== 0) throw tdError(json.code, json.desc);
  const meta = Array.isArray(json.column_meta) ? json.column_meta : [];
  return {
    columns: meta.map(([name, type, length]) => ({ name: String(name), type: String(type || ''), length })),
    rows: Array.isArray(json.data) ? json.data : [],
  };
};

// ------------------------------------------------------------- results

// The type name of a result column: the length goes with the types that
// have one (VARCHAR(64), NCHAR(20), VARBINARY(16)).
const SIZED = ['VARCHAR', 'BINARY', 'NCHAR', 'VARBINARY', 'GEOMETRY'];
const typeName = (type, length) => {
  const upper = String(type || '').toUpperCase();
  if (SIZED.includes(upper) && Number(length) > 0) return `${upper}(${length})`;
  return upper;
};

// A value for the grid: numbers, booleans and text as they come (64-bit
// integers past 2^53 as their exact text, timestamps as the ISO text
// TDengine sends), JSON tags as JSON text.
const toCell = (value) => {
  if (value === null || value === undefined) return null;
  if (typeof value === 'object') return JSON.stringify(value);
  return value;
};

// Column names for row objects: a result may repeat a name.
const uniqueNames = (columns) => {
  const seen = new Map();
  return columns.map((column, index) => {
    const base = column.name || `column${index + 1}`;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
};

const toTable = ({ columns, rows }, most = MAX_ROWS) => {
  const names = uniqueNames(columns);
  const data = rows.slice(0, most).map((row) => Object.fromEntries(names.map((name, index) => [name, toCell(row[index])])));
  return {
    success: true,
    data,
    fields: names.map((name, index) => ({ name, type: -1, dataTypeName: typeName(columns[index].type, columns[index].length) })),
    rowCount: data.length,
  };
};

// ----------------------------------------------------- the SQL statements

// Skips a string, quoted name or comment starting at i; returns the index
// after it, or i when there is none.
const skip = (sql, i) => {
  const c = sql[i];
  if (c === '-' && sql[i + 1] === '-') {
    const end = sql.indexOf('\n', i);
    return end < 0 ? sql.length : end;
  }
  if (c === '#') {
    const end = sql.indexOf('\n', i);
    return end < 0 ? sql.length : end;
  }
  if (c === '/' && sql[i + 1] === '*') {
    const end = sql.indexOf('*/', i + 2);
    return end < 0 ? sql.length : end + 2;
  }
  if (c === "'" || c === '"' || c === '`') {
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
    return j + 1;
  }
  return i;
};

// The statements of a run: the REST API takes one per request. Strings,
// quoted names and comments are not split.
function splitStatements(sql) {
  const statements = [];
  let start = 0;
  let i = 0;
  while (i < sql.length) {
    const after = skip(sql, i);
    if (after !== i) {
      i = after;
    } else if (sql[i] === ';') {
      statements.push(sql.slice(start, i));
      start = i + 1;
      i += 1;
    } else {
      i += 1;
    }
  }
  statements.push(sql.slice(start));
  return statements.map((s) => s.trim()).filter((s) => s && !/^(--[^\n]*\n?|#[^\n]*\n?|\/\*[\s\S]*?\*\/|\s)*$/.test(s));
}

// The words of `sql` outside parentheses, strings and comments, upper case.
function topLevelWords(sql) {
  const words = [];
  let depth = 0;
  let i = 0;
  while (i < sql.length) {
    const after = skip(sql, i);
    if (after !== i) {
      i = after;
      continue;
    }
    const c = sql[i];
    if (c === '(') {
      depth += 1;
      i += 1;
    } else if (c === ')') {
      depth -= 1;
      i += 1;
    } else if (/[A-Za-z_]/.test(c)) {
      let j = i;
      while (j < sql.length && /[A-Za-z0-9_]/.test(sql[j])) j += 1;
      if (depth === 0 && sql[i - 1] !== '.') words.push(sql.slice(i, j).toUpperCase());
      i = j;
    } else {
      i += 1;
    }
  }
  return words;
}

// A SELECT without a LIMIT of its own gets `LIMIT cap`, so the server
// sends no more rows than the grid shows. Not added to a UNION, or where
// PARTITION BY makes LIMIT count per partition; those are cut as read.
const withLimit = (statement, cap) => {
  const words = topLevelWords(statement);
  if (words[0] !== 'SELECT' || words.includes('LIMIT') || words.includes('UNION') || words.includes('PARTITION')) {
    return statement;
  }
  // A trailing line comment would swallow the LIMIT, hence the new line.
  return `${statement.replace(/[\s;]+$/, '')}\nLIMIT ${cap}`;
};

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a cell with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// It is taken off, so the inner ORDER BY and TDengine's time-series
// clauses (INTERVAL, FILL, PARTITION BY) hold; the cap becomes a LIMIT.

const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;

// { sql, cap }: the statement to run, and the most rows to show.
function studioPaging(text) {
  if (typeof text !== 'string') return { sql: text, cap: null };
  const wrapped = ROW_CAP_WRAPPER.exec(text);
  if (!wrapped) return { sql: text, cap: null };
  return { sql: wrapped[1].replace(/[\s;]+$/, ''), cap: Number(wrapped[2]) };
}

// ---------------------------------------------------------- messages

const messageOf = (error, conn) => {
  if (!error) return 'Unknown error';
  const text = error.message || String(error);
  const target = `${hostOf(conn || {})}:${portOf(conn || {})}`;
  if (error.auth) {
    return authOf(conn || {}) === 'token'
      ? `TDengine refused the token: ${text}`
      : `TDengine refused the sign-in: ${text} (check the user and password; a new server has root / taosdata)`;
  }
  if (error.code === 'ECONNREFUSED') {
    return `Nothing answers at ${target}. Is taosAdapter (TDengine's REST service) running on this port (6041 by default)?`;
  }
  if (error.code === 'ENOTFOUND' || error.code === 'EAI_AGAIN') return `The host ${hostOf(conn || {})} was not found`;
  if (error.code === 'ETIMEDOUT') return `Could not reach ${target} within ${CONNECT_TIMEOUT_MS / 1000} seconds`;
  if (error.code === 'ECONNRESET' || error.code === 'EPROTO' || error.code === 'HPE_INVALID_CONSTANT') {
    return `${text}. Is "Use HTTPS" set to match the server?`;
  }
  if (/self[- ]signed|unable to verify|certificate/i.test(text)) {
    return `${text}. For a server with its own certificate, tick "Trust the server certificate".`;
  }
  if (error.status === 404) return `${text}. Is ${target} taosAdapter's port (6041), not the native port (6030)?`;
  return text;
};

// ----------------------------------------------------- what Studio calls

const validate = async (conn) => {
  if (!hostOf(conn)) throw new Error('Host is required');
  if (hostOf(conn).includes('/')) throw new Error('Enter a host name only, without a path');
  if (conn.port !== undefined && conn.port !== '' && conn.port !== null) {
    const port = Number(conn.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Port must be a number between 1 and 65535');
  }
  if (authOf(conn) === 'token' && !trimmed(conn.token)) throw new Error('Token is required');
};

// Does the database exist? TDengine runs a statement that names no table
// in any database, so it is looked up.
const checkDatabase = async (conn, database) => {
  const { rows } = await sql(conn, `SELECT name FROM information_schema.ins_databases WHERE name = ${literal(database)}`);
  if (!rows.length) throw new Error(`Database ${database} does not exist (pick one with "List databases", or leave Database empty)`);
};

const test = async (conn) => {
  await validate(conn);
  try {
    const { rows } = await sql(conn, 'SELECT SERVER_VERSION()');
    if (!rows.length) return false;
    if (databaseOf(conn)) await checkDatabase(conn, databaseOf(conn));
    return true;
  } catch (error) {
    throw new Error(messageOf(error, conn));
  }
};

// Ends the server query that carries `reqId`: SHOW QUERIES lists it with
// that query_id, and KILL QUERY '<kill_id>' ends it. Best effort, a few
// tries, as the query may not be listed yet.
const killByRequestId = async (conn, reqId) => {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const { columns, rows } = await sql(conn, 'SHOW QUERIES');
      const idAt = columns.findIndex((column) => column.name === 'query_id');
      const killAt = columns.findIndex((column) => column.name === 'kill_id');
      const ids = rows.filter((row) => String(row[idAt]) === String(reqId)).map((row) => String(row[killAt]));
      if (ids.length) {
        // eslint-disable-next-line no-await-in-loop
        await Promise.all(ids.map((id) => sql(conn, `KILL QUERY ${literal(id)}`).catch(() => {})));
        return ids.length;
      }
    } catch {
      return 0;
    }
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  return 0;
};

// USE <database> is kept by the extension: the REST API has no session, so
// it names the database of each request instead.
const USE_STATEMENT = /^USE\s+(`(?:[^`]|``)+`|[A-Za-z_][A-Za-z0-9_]*)\s*$/i;
const unquote = (name) => (/^`[\s\S]*`$/.test(name) ? name.slice(1, -1).replace(/``/g, '`') : name);

const empty = () => ({ success: true, data: [], fields: [], rowCount: 0 });

const query = async (conn, studioSql, ctx) => {
  const { sql: text, cap } = studioPaging(studioSql);
  const statements = splitStatements(String(text || ''));
  if (!statements.length) return empty();
  const most = Math.min(cap || MAX_ROWS, MAX_ROWS);
  const control = { cancelled: false, reqId: null, aborter: null };
  // Stop drops the request at once, then ends the query on the server with
  // KILL QUERY.
  if (ctx && ctx.onCancelable) {
    ctx.onCancelable(async () => {
      control.cancelled = true;
      if (control.aborter) control.aborter.abort();
      if (control.reqId !== null) await killByRequestId(conn, control.reqId);
    });
  }
  let database = databaseOf(conn);
  let result = empty();
  try {
    for (let index = 0; index < statements.length; index += 1) {
      if (control.cancelled) throw Object.assign(new Error('Query cancelled'), { cancelled: true });
      const statement = statements[index];
      const use = USE_STATEMENT.exec(statement);
      if (use) {
        database = unquote(use[1]);
        // eslint-disable-next-line no-await-in-loop
        await checkDatabase(conn, database);
        result = toTable({ columns: [{ name: 'database', type: 'VARCHAR' }], rows: [[database]] });
        continue;
      }
      control.reqId = hooks.newRequestId();
      control.aborter = new AbortController();
      const last = index === statements.length - 1;
      // eslint-disable-next-line no-await-in-loop
      const answer = await sql(conn, last ? withLimit(statement, most) : statement, {
        database,
        signal: control.aborter.signal,
        reqId: control.reqId,
      });
      result = toTable(answer, most);
    }
    return result;
  } catch (error) {
    if (control.cancelled || (error && error.cancelled)) return { success: false, error: 'Query cancelled' };
    let message = messageOf(error, conn);
    if (error && error.tdCode === SYNTAX_ERROR && /\b(MATCH|RETURN)\b/i.test(text) && /\(.*:.*\)/.test(text)) {
      message = `TDengine runs SQL, not a graph query language. ${message}`;
    }
    if (error && /Database not (exist|specified)|db not specified|not selected/i.test(error.message || '')) {
      message = `${message} (set Database on the connection, write USE <database>; first, or name tables as database.table)`;
    }
    return { success: false, error: message };
  }
};

// ------------------------------------------------------------ Data tree

const column = (name, type, index, { key = 0, role, extra = [] } = {}) => ({
  name,
  typeName: role === 'tag' ? `${type} (tag)` : type,
  ordinalPosition: index + 1,
  primaryKeySequenceId: key,
  columnDisplaySize: 0,
  scale: 0,
  precision: 0,
  // timestamp, column or tag: what the column is to TDengine.
  columnProperties: [{ key: 'role', value: role }, ...extra],
  autoincrement: false,
  primaryKey: key > 0,
  nullable: key === 0,
  foreignKeys: [],
});

// The columns of a super table or table, from DESCRIBE: the first
// TIMESTAMP column is the time key, a column noted COMPOSITE KEY is the
// key's second part, columns noted TAG are tags.
const describeColumns = async (conn, database, table) => {
  const { columns, rows } = await sql(conn, `DESCRIBE ${quote(database)}.${quote(table)}`);
  const at = (name) => columns.findIndex((item) => item.name === name);
  const [fieldAt, typeAt, lengthAt, noteAt] = ['field', 'type', 'length', 'note'].map(at);
  return rows.map((row, index) => {
    const note = String(row[noteAt] || '').toUpperCase();
    const type = typeName(row[typeAt], row[lengthAt]);
    const isTime = index === 0 && type === 'TIMESTAMP';
    const role = note === 'TAG' ? 'tag' : isTime ? 'timestamp' : 'column';
    const extra = note && note !== 'TAG' ? [{ key: 'note', value: note.toLowerCase() }] : [];
    const key = isTime ? 1 : /^(COMPOSITE|PRIMARY) KEY$/.test(note) ? 2 : 0;
    return column(String(row[fieldAt]), type, index, { key, role, extra });
  });
};

const valuesOf = (answer, name) => {
  const at = answer.columns.findIndex((item) => item.name === name);
  return answer.rows.map((row) => row[at]);
};

// The tables of one database: super tables (with their tags) and normal
// tables; with showSubtables, also the subtables (as views of their super
// table's columns and tags).
const databaseTables = async (conn, database) => {
  const tables = [];
  const stables = valuesOf(
    await sql(conn, `SELECT stable_name FROM information_schema.ins_stables WHERE db_name = ${literal(database)} ORDER BY stable_name LIMIT ${MAX_TABLES}`),
    'stable_name',
  );
  const normals = valuesOf(
    await sql(
      conn,
      `SELECT table_name FROM information_schema.ins_tables WHERE db_name = ${literal(database)} AND type = 'NORMAL_TABLE' ORDER BY table_name LIMIT ${MAX_TABLES}`,
    ),
    'table_name',
  );
  const superColumns = new Map();
  for (const name of stables) {
    // eslint-disable-next-line no-await-in-loop
    const columns = await describeColumns(conn, database, name);
    superColumns.set(name, columns);
    tables.push({ name: String(name), type: 'TABLE', schema: database, columns });
  }
  for (const name of normals) {
    // eslint-disable-next-line no-await-in-loop
    tables.push({ name: String(name), type: 'TABLE', schema: database, columns: await describeColumns(conn, database, name) });
  }
  if (conn.showSubtables === true && stables.length) {
    const children = await sql(
      conn,
      `SELECT table_name, stable_name FROM information_schema.ins_tables WHERE db_name = ${literal(database)} AND type = 'CHILD_TABLE' ORDER BY stable_name, table_name LIMIT ${MAX_SUBTABLES}`,
    );
    const nameAt = children.columns.findIndex((item) => item.name === 'table_name');
    const superAt = children.columns.findIndex((item) => item.name === 'stable_name');
    children.rows.forEach((row) => {
      const parent = String(row[superAt]);
      const columns = (superColumns.get(parent) || []).map((item) => ({
        ...item,
        columnProperties: [...item.columnProperties, { key: 'super_table', value: parent }],
      }));
      tables.push({ name: String(row[nameAt]), type: 'VIEW', schema: database, columns });
    });
  }
  return tables;
};

const listDatabaseNames = async (conn) =>
  valuesOf(await sql(conn, 'SELECT name FROM information_schema.ins_databases ORDER BY name'), 'name')
    .map(String)
    .filter((name) => !SYSTEM_DATABASES.includes(name));

// The Data tree: every database (the first 50; the chosen one always) as a
// schema, with its super tables and tables.
const extractSchema = async (conn) => {
  try {
    const names = (await listDatabaseNames(conn)).slice(0, MAX_DATABASES);
    const chosen = databaseOf(conn);
    if (chosen && !names.includes(chosen)) names.unshift(chosen);
    const tables = [];
    for (const database of names) {
      try {
        // eslint-disable-next-line no-await-in-loop
        tables.push(...(await databaseTables(conn, database)));
      } catch (error) {
        // A database this user may not read is left out; the chosen one is not.
        if (database === chosen) throw error;
      }
    }
    return { tables };
  } catch (error) {
    throw new Error(messageOf(error, conn));
  }
};

// The databases, for the form's picker (the system ones left out).
const listDatabases = async (conn) => {
  await validate(conn);
  try {
    return await listDatabaseNames(conn);
  } catch (error) {
    throw new Error(messageOf(error, conn));
  }
};

const sameTarget = (a, b) =>
  hostOf(a).toLowerCase() === hostOf(b).toLowerCase() && portOf(a) === portOf(b) && isSecure(a) === isSecure(b) && databaseOf(a) === databaseOf(b);

const nameHint = (conn) => databaseOf(conn) || hostOf(conn).split('.')[0] || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to TDengine 3.x, a time-series database, through its REST API; queries are TDengine SQL. ' +
  'Every table starts with a TIMESTAMP column (often ts), its time key. A super table (STABLE) is a template with TAGS; each device has a subtable that carries tag values. ' +
  'Query the super table to read every device: SELECT ts, current, location FROM meters WHERE location = \'California.SanFrancisco\' AND ts >= NOW - 1d ORDER BY ts DESC LIMIT 100. ' +
  'Time windows: SELECT _wstart, AVG(current) FROM meters INTERVAL(10m) FILL(PREV); per device: ... PARTITION BY tbname INTERVAL(1h); also SESSION(ts, 5m), STATE_WINDOW(col), EVENT_WINDOW. ' +
  'Pseudo-columns: tbname (the subtable name), _wstart and _wend (window bounds), _rowts. Functions: FIRST, LAST, LAST_ROW, TWA, SPREAD, ELAPSED, DIFF, CSUM, MAVG, PERCENTILE, APERCENTILE, INTERP, TO_ISO8601, TIMETRUNCATE, NOW, TODAY. ' +
  'Joins are limited: equal joins on the timestamp, and window joins (LEFT WINDOW JOIN ... WINDOW_OFFSET(-1s, 1s)). Name tables as database.table or set the connection\'s database. ' +
  'Quote names with backticks; strings use single quotes; time literals are strings (\'2026-01-02 00:00:00.000\') or NOW - 1h. ' +
  'Schema: SHOW DATABASES, SHOW STABLES, SHOW TABLES, DESCRIBE meters, and information_schema.ins_stables / ins_tables / ins_columns / ins_tags. ' +
  'The Data tree shows databases as schemas, super tables and normal tables as tables; columns of type ... (tag) are tags. Always add LIMIT to exploratory queries.';

exports.activate = (api) => {
  // From here on Studio can save, test and query TDengine connections and
  // show their databases, super tables and tables. There is no maintained
  // dbt adapter, so there is no dbt profile. Removed again when the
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
    dispose: () => {},
    integrations: {},
  });
  // The form's database picker. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('tdengine:list-databases', async (_event, conn) => {
    try {
      return { ok: true, items: await listDatabases(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('TDengine connections are available');
};

exports.deactivate = () => {};

// For the extension's own tests.
exports.internals = {
  descriptor,
  validate,
  test,
  query,
  extractSchema,
  listDatabases,
  killByRequestId,
  messageOf,
  parseJson,
  toCell,
  typeName,
  toTable,
  splitStatements,
  topLevelWords,
  withLimit,
  studioPaging,
  requestOptions,
  sameTarget,
  nameHint,
  agentHint,
  hooks,
  MAX_ROWS,
  setTransport: (fake) => {
    transport = fake;
  },
};
