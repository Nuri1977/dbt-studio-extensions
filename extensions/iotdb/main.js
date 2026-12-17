// Main-process half of the Apache IoTDB extension: how Studio reaches IoTDB,
// a time-series database for the Internet of Things, to browse and query it.
//
// Everything goes over IoTDB's REST service with Node's own http and https
// modules, so the extension has no driver to bundle and installs as it is.
// The REST service is off by default: the server needs
// `enable_rest_service=true` (port 18080) in iotdb-system.properties
// (iotdb-common.properties on IoTDB 1.x). Two data models are offered:
//
//   tree   IoTDB's tree model (every IoTDB version), through the REST API v2:
//          POST /rest/v2/query and POST /rest/v2/nonQuery. Databases
//          (storage groups) such as root.demo hold devices
//          (root.demo.room1), which hold timeseries (measurements) with data
//          types. Answers are column-oriented: one list of values per
//          column, and the times apart.
//   table  IoTDB 2.x's table model, through POST /rest/table/v1/query and
//          /nonQuery: databases hold tables with TIME, TAG, ATTRIBUTE and
//          FIELD columns. Answers are row-oriented.
//
// A saved connection looks like:
//   { type: 'iotdb', name, host, port, ssl, trustServerCertificate,
//     username, password, model, database }
//
// The user name and password go as Basic auth (root / root on a new
// server). database is optional: in the tree model it limits the Data tree
// to one database (root.demo); in the table model it is the database every
// statement runs in, as a USE would make it.
//
// This is a browse and query connection: there is no dbt adapter for IoTDB
// and no Rosetta JDBC URL.

const http = require('node:http');
const https = require('node:https');

const DEFAULT_PORT = 18080;
const CONNECT_TIMEOUT_MS = 30000;
// The most rows a result shows. A SELECT without its own LIMIT gets
// `LIMIT <n>`; any other statement is sent with row_limit, and IoTDB
// refuses an answer that is longer.
const MAX_ROWS = 50000;
// Rows asked for when the Data tree lists timeseries.
const SCHEMA_ROWS = 200000;
const USER_AGENT = 'rosetta-dbt-studio-iotdb/0.1.0';
const MODELS = ['tree', 'table'];
// Statements answered with rows: they go to /query; any other to /nonQuery.
const QUERY_WORDS = ['SELECT', 'WITH', 'SHOW', 'COUNT', 'LIST', 'EXPLAIN', 'DESCRIBE', 'DESC', 'VALUES'];
// IoTDB's own databases, left out of the Data tree and the picker.
const SYSTEM_DATABASES = ['information_schema', 'root.__system', 'root.__audit'];
const isSystemDatabase = (name) => SYSTEM_DATABASES.includes(String(name).toLowerCase());

// Tree model: node names in `backticks`, case kept. Table model: names in
// "double" quotes, unquoted names folded to lower case.
const TREE_RULES = { quote: 'backtick', folding: 'none', limit: 'limit' };
const TABLE_RULES = { quote: 'double', folding: 'lower', limit: 'limit' };

const trimmed = (value) => (value == null ? '' : String(value).trim());
const modelOf = (conn) => (MODELS.includes(conn && conn.model) ? conn.model : 'tree');

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'iotdb',
  displayName: 'Apache IoTDB',
  aliases: ['iotdb', 'apache-iotdb', 'timecho'],
  // No dbt adapter exists for IoTDB.
  capabilities: { dbt: false },
  sql: { rules: TREE_RULES, rulesFor: (conn) => (modelOf(conn) === 'table' ? TABLE_RULES : TREE_RULES) },
  lineageDialect: 'generic',
};

const isSecure = (conn) => conn.ssl === true;
const hostOf = (conn) => trimmed(conn.host).replace(/^https?:\/\//i, '').replace(/\/+$/, '');
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const databaseOf = (conn) => trimmed(conn.database);
const userOf = (conn) => (conn.username == null || conn.username === '' ? 'root' : String(conn.username));

// --------------------------------------------------------- the transport

// One HTTP request. Replaced in the tests.
const realTransport = (options, body, signal) =>
  new Promise((resolve, reject) => {
    const client = options.protocol === 'https:' ? https : http;
    let connected = false;
    const request = client.request(options, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () =>
        resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks).toString('utf8') }),
      );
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
  const headers = {
    'User-Agent': USER_AGENT,
    Accept: 'application/json',
    Authorization: `Basic ${Buffer.from(`${userOf(conn)}:${conn.password == null ? '' : conn.password}`).toString('base64')}`,
    ...extraHeaders,
  };
  const options = { protocol: secure ? 'https:' : 'http:', hostname: hostOf(conn), port: portOf(conn), path, method, headers };
  if (secure) {
    options.rejectUnauthorized = conn.trustServerCertificate !== true;
    options.servername = options.hostname;
  }
  return options;
};

// JSON.parse, except that whole numbers too big for a JavaScript number
// (INT64 values and timestamps past 2^53) come back as their text, so no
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

// IoTDB answers HTTP 200 with { code, message } for a statement it refuses
// (700 a syntax error, 701 a semantic one, 708 too many rows), and 401 with
// code 801 for a wrong password.
const checkAnswer = (response) => {
  let json = null;
  const text = String(response.body || '').trim();
  if (text) {
    try {
      json = parseJson(text);
    } catch {
      json = null;
    }
  }
  if (response.status === 401 || (json && json.code === 801)) {
    throw Object.assign(new Error('The user name or password was not accepted'), { auth: true, code: 801 });
  }
  if (response.status === 404) {
    throw Object.assign(new Error(`IoTDB has no such REST API (HTTP 404)${text && !text.startsWith('<') ? `: ${text.slice(0, 200)}` : ''}`), {
      status: 404,
    });
  }
  if (json && typeof json.code === 'number' && json.code !== 200) {
    throw Object.assign(new Error(String(json.message || `IoTDB error ${json.code}`)), { code: json.code });
  }
  if (response.status >= 400 || !json) {
    throw Object.assign(new Error(`IoTDB answered HTTP ${response.status}${text ? `: ${text.slice(0, 300)}` : ''}`), {
      status: response.status,
    });
  }
  return json;
};

// One statement to IoTDB: /query when it answers rows, else /nonQuery.
const call = async (conn, { model, database, sql, rowLimit, signal }) => {
  const query = isQuery(sql);
  const base = model === 'table' ? '/rest/table/v1' : '/rest/v2';
  const payload = { sql };
  if (model === 'table') payload.database = database || '';
  if (query && rowLimit) payload.row_limit = rowLimit;
  const body = JSON.stringify(payload);
  const response = await send(
    requestOptions(conn, 'POST', `${base}/${query ? 'query' : 'nonQuery'}`, {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(body),
    }),
    body,
    signal,
  );
  return { query, json: checkAnswer(response) };
};

// ----------------------------------------------------- reading statements

// Walks `text` and calls visit(kind, start, end) for each piece: 'word',
// 'string', 'quoted', 'comment', 'open', 'close', 'semicolon', 'other'.
// 'single' and "double" quoted strings, `backtick` names (a doubled quote
// escapes) and -- and /* */ comments are one piece each.
function scan(text, visit) {
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '-' && text[i + 1] === '-') {
      const end = text.indexOf('\n', i);
      const stop = end < 0 ? text.length : end;
      visit('comment', i, stop);
      i = stop;
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      const stop = end < 0 ? text.length : end + 2;
      visit('comment', i, stop);
      i = stop;
    } else if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      while (j < text.length) {
        if (text[j] === '\\' && c !== '`') {
          j += 2;
          continue;
        }
        if (text[j] === c) {
          if (text[j + 1] === c) {
            j += 2;
            continue;
          }
          break;
        }
        j += 1;
      }
      visit(c === '`' ? 'quoted' : 'string', i, Math.min(j + 1, text.length));
      i = j + 1;
    } else if (/[A-Za-z_]/.test(c)) {
      let j = i;
      while (j < text.length && /[A-Za-z0-9_]/.test(text[j])) j += 1;
      visit('word', i, j);
      i = j;
    } else {
      visit(c === '(' ? 'open' : c === ')' ? 'close' : c === ';' ? 'semicolon' : 'other', i, i + 1);
      i += 1;
    }
  }
}

// IoTDB's parser takes no comments: they are taken out (a line comment
// becomes a new line), outside strings and quoted names.
function stripComments(text) {
  const sql = String(text || '');
  let out = '';
  scan(sql, (kind, from, to) => {
    if (kind !== 'comment') out += sql.slice(from, to);
    else out += sql.startsWith('--', from) ? '' : ' ';
  });
  return out;
}

// The statements of a run, without comments: IoTDB's REST API takes one at
// a time.
function splitStatements(text) {
  const sql = stripComments(text);
  const statements = [];
  let start = 0;
  scan(sql, (kind, from, to) => {
    if (kind === 'semicolon') {
      statements.push(sql.slice(start, from));
      start = to;
    }
  });
  statements.push(sql.slice(start));
  return statements.map((s) => s.trim()).filter(Boolean);
}

// The words of `text` outside parentheses, strings and comments, upper case,
// with where they start.
function topLevelWords(text) {
  const sql = String(text || '');
  const words = [];
  let depth = 0;
  scan(sql, (kind, from, to) => {
    if (kind === 'open') depth += 1;
    else if (kind === 'close') depth -= 1;
    else if (kind === 'word' && depth === 0) words.push({ word: sql.slice(from, to).toUpperCase(), at: from });
  });
  return words;
}

const firstWord = (sql) => {
  const words = topLevelWords(sql);
  return words.length ? words[0].word : '';
};
const isQuery = (sql) => QUERY_WORDS.includes(firstWord(sql));

// A SELECT without its own LIMIT gets `LIMIT n`: in the tree model before
// SLIMIT, SOFFSET or ALIGN BY / DISABLE ALIGN (IoTDB wants them after the
// row limit), else at the end. `cap` null: the statement as it is.
function withRowLimit(statement, model, cap) {
  if (!cap) return statement;
  const words = topLevelWords(statement);
  const first = words.length ? words[0].word : '';
  if (!(first === 'SELECT' || (model === 'table' && first === 'WITH'))) return statement;
  const names = words.map((w) => w.word);
  if (names.includes('LIMIT') || names.includes('OFFSET') || names.includes('FETCH')) return statement;
  if (model === 'tree') {
    const before = words.find((w) => ['SLIMIT', 'SOFFSET', 'ALIGN', 'DISABLE'].includes(w.word));
    if (before) return `${statement.slice(0, before.at)}LIMIT ${cap} ${statement.slice(before.at)}`;
  }
  return `${statement.replace(/\s+$/, '')}\nLIMIT ${cap}`;
}

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a cell with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// The tree model has no subqueries, and a derived table need not keep an
// ORDER BY, so the cell is unwrapped and the cap put on the query itself
// (see withRowLimit), and the rows are cut to n.

const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;

// { sql, cap }: the text to run, and the most rows to show.
function studioPaging(sql) {
  if (typeof sql !== 'string') return { sql, cap: null };
  const wrapped = ROW_CAP_WRAPPER.exec(sql);
  if (!wrapped) return { sql, cap: null };
  return { sql: wrapped[1].replace(/[\s;]+$/, ''), cap: Number(wrapped[2]) };
}

// --------------------------------------------------- the Data tree's SQL
// In the tree model a device's full path is its database and its name in
// the Data tree (root.demo + room1). Studio writes the two as a qualified
// name with backticks where a name has a dot: `root.demo`.room1. No node
// of IoTDB can be named `root.demo` (a path starts with root), so such a
// name is put back together: root.demo.room1.

const IDENT = '(?:`(?:[^`]|``)+`|"(?:[^"]|"")+"|[A-Za-z_][A-Za-z0-9_]*)';
const STUDIO_REF = new RegExp(`(${IDENT})\\s*\\.\\s*(${IDENT})`, 'g');
const unquote = (name) => {
  if (/^`[\s\S]*`$/.test(name)) return name.slice(1, -1).replace(/``/g, '`');
  if (/^"[\s\S]*"$/.test(name)) return name.slice(1, -1).replace(/""/g, '"');
  return name;
};

function studioRefs(sql) {
  const text = String(sql || '');
  let out = '';
  let last = 0;
  scan(text, (kind, from) => {
    if (from < last || (kind !== 'quoted' && kind !== 'string')) return;
    STUDIO_REF.lastIndex = from;
    const match = STUDIO_REF.exec(text);
    if (!match || match.index !== from) return;
    const schema = unquote(match[1]);
    if (match[1] === schema || !/^root(\.|$)/i.test(schema)) return;
    const name = unquote(match[2]);
    out += text.slice(last, from) + (/^root\./i.test(name) ? name : `${schema}.${name}`);
    last = from + match[0].length;
  });
  return out + text.slice(last);
}

// ------------------------------------------------------------- results

const INTEGER_TYPE = /^(INT32|INT64)$/i;
const PRECISIONS = { ms: 1000n, us: 1000000n, ns: 1000000000n };

// A time as ISO text in UTC, with as many fraction digits as the server's
// timestamp precision has (ms 3, us 6, ns 9).
const isoOf = (value, precision = 'ms') => {
  if (value === null || value === undefined || value === '') return null;
  try {
    const per = PRECISIONS[precision] || PRECISIONS.ms;
    const v = BigInt(String(value).trim());
    let seconds = v / per;
    let fraction = v % per;
    if (fraction < 0n) {
      fraction += per;
      seconds -= 1n;
    }
    const date = new Date(Number(seconds) * 1000);
    if (Number.isNaN(date.getTime())) return String(value);
    const digits = String(per).length - 1;
    return `${date.toISOString().slice(0, 19)}.${String(fraction).padStart(digits, '0')}Z`;
  } catch {
    return String(value);
  }
};

// A value for the grid: numbers as numbers (INT64 past 2^53 as exact text),
// TIMESTAMP values as ISO text, DATE and BLOB as IoTDB sent them
// (2026-12-01, 0xcafe), lists and objects as JSON text.
const toCell = (value, type, precision) => {
  if (value === null || value === undefined) return null;
  if (/^TIMESTAMP$/i.test(type || '')) return isoOf(value, precision);
  if (typeof value === 'object') return JSON.stringify(value);
  if (typeof value === 'string' && INTEGER_TYPE.test(type || '') && /^-?\d+$/.test(value)) {
    const n = Number(value);
    return Number.isSafeInteger(n) ? n : value;
  }
  return value;
};

// Column names for a row object: repeated ones get a suffix.
const uniqueNames = (names) => {
  const seen = new Map();
  return names.map((base, index) => {
    const name = base == null || base === '' ? `column${index + 1}` : String(base);
    const count = seen.get(name) || 0;
    seen.set(name, count + 1);
    return count === 0 ? name : `${name}_${count + 1}`;
  });
};

// An answer of the tree model's REST API v2 as a grid. It is
// column-oriented: `values` holds one list per column. A SELECT names its
// columns in `expressions` (root.demo.room1.temperature) and gives the
// times apart, which become the first column, Time; a SHOW names them in
// `column_names`.
const treeTable = (json, precision) => {
  const expressions = Array.isArray(json.expressions) ? json.expressions : [];
  const columnNames = Array.isArray(json.column_names) ? json.column_names : Array.isArray(json.columnNames) ? json.columnNames : [];
  const names = expressions.length ? expressions : columnNames;
  const types = Array.isArray(json.data_types) ? json.data_types : Array.isArray(json.dataTypes) ? json.dataTypes : [];
  const values = Array.isArray(json.values) ? json.values : [];
  const timestamps = Array.isArray(json.timestamps) ? json.timestamps : [];
  const rowCount = Math.max(timestamps.length, ...values.map((column) => (Array.isArray(column) ? column.length : 0)), 0);
  // An aggregation (count(...), no GROUP BY time) has no times; an empty
  // raw SELECT still shows its Time column.
  const withTime = timestamps.length > 0 || (expressions.length > 0 && rowCount === 0 && !expressions.some((e) => /\(/.test(e)));
  const fieldNames = uniqueNames([...(withTime ? ['Time'] : []), ...names]);
  const fields = fieldNames.map((name, index) => ({
    name,
    type: withTime && index === 0 ? 'TIMESTAMP' : String(types[index - (withTime ? 1 : 0)] || ''),
  }));
  const data = [];
  for (let r = 0; r < rowCount; r += 1) {
    const row = {};
    fields.forEach((field, index) => {
      const raw = withTime ? (index === 0 ? timestamps[r] : (values[index - 1] || [])[r]) : (values[index] || [])[r];
      row[field.name] = toCell(raw, field.type, precision);
    });
    data.push(row);
  }
  return { fields, data };
};

// An answer of the table model's REST API as a grid: `values` holds one
// list per row.
const tableTable = (json, precision) => {
  const names = uniqueNames(Array.isArray(json.column_names) ? json.column_names : []);
  const types = Array.isArray(json.data_types) ? json.data_types : [];
  const fields = names.map((name, index) => ({ name, type: String(types[index] || '') }));
  const data = (Array.isArray(json.values) ? json.values : []).map((row) =>
    Object.fromEntries(fields.map((field, index) => [field.name, toCell((row || [])[index], field.type, precision)])),
  );
  return { fields, data };
};

const answerTable = (json, model, precision) => (model === 'table' ? tableTable(json, precision) : treeTable(json, precision));

// The column of a SHOW answer, whatever its case (QueryId, query_id).
const columnOf = (table, ...names) => {
  const wanted = names.map((name) => name.toLowerCase().replace(/_/g, ''));
  const field = table.fields.find((f) => wanted.includes(f.name.toLowerCase().replace(/_/g, '')));
  return field ? table.data.map((row) => row[field.name]) : [];
};

// ------------------------------------------------------------- precision

// The server's timestamp precision (ms, us or ns), from SHOW VARIABLES,
// kept per server.
const precisions = new Map();
const precisionOf = async (conn, signal) => {
  const key = `${isSecure(conn)}|${hostOf(conn).toLowerCase()}:${portOf(conn)}`;
  if (precisions.has(key)) return precisions.get(key);
  let precision = 'ms';
  for (const model of [modelOf(conn), modelOf(conn) === 'table' ? 'tree' : 'table']) {
    try {
      const { json } = await call(conn, { model, sql: 'SHOW VARIABLES', signal });
      const table = answerTable(json, model, 'ms');
      const names = columnOf(table, 'Variable');
      const values = columnOf(table, 'Value');
      const found = values[names.indexOf('TimestampPrecision')];
      if (found && PRECISIONS[String(found).toLowerCase()]) precision = String(found).toLowerCase();
      break;
    } catch (error) {
      if (error && (error.cancelled || error.auth)) throw error;
    }
  }
  precisions.set(key, precision);
  return precision;
};

// ----------------------------------------------------------------- Stop

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// IoTDB keeps running a query whose HTTP request is dropped, so Stop finds
// it in SHOW QUERIES by its text and ends it with KILL QUERY '<id>'. The
// list is read up to three times, as a query just sent may not be in it yet.
const killRunning = async (conn, running) => {
  if (!running || !running.sql) return [];
  const killed = [];
  for (let attempt = 0; attempt < 3 && !killed.length; attempt += 1) {
    if (attempt) await sleep(250);
    try {
      const { json } = await call(conn, { model: running.model, database: running.database, sql: 'SHOW QUERIES' });
      const table = answerTable(json, running.model, 'ms');
      const ids = columnOf(table, 'QueryId', 'query_id');
      const statements = columnOf(table, 'Statement');
      for (let i = 0; i < ids.length; i += 1) {
        if (String(statements[i] || '').trim() !== running.sql.trim()) continue;
        try {
          await call(conn, { model: running.model, database: running.database, sql: `KILL QUERY '${String(ids[i]).replace(/'/g, "''")}'` });
          killed.push(ids[i]);
        } catch {
          // It may have ended meanwhile.
        }
      }
    } catch {
      return killed;
    }
    if (!running.pending) break;
  }
  return killed;
};

// ----------------------------------------------------- what Studio calls

const validate = async (conn) => {
  if (!hostOf(conn)) throw new Error('Host is required');
  const port = Number(conn.port === undefined || conn.port === '' ? DEFAULT_PORT : conn.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Port must be a number from 1 to 65535');
  if (conn.model !== undefined && conn.model !== '' && !MODELS.includes(conn.model)) {
    throw new Error(`Data model must be one of ${MODELS.join(', ')}`);
  }
  if (modelOf(conn) === 'tree' && databaseOf(conn) && !/^root(\.|$)/i.test(databaseOf(conn))) {
    throw new Error('A tree model database is a path that starts with root, such as root.demo');
  }
};

// Errors in words a user can act on.
const messageOf = (error, conn) => {
  if (!error) return 'Unknown error';
  if (error.code === 'ECONNREFUSED') {
    return `Nothing answers at ${error.address || 'the host'}:${error.port || ''}. Is IoTDB's REST service on (enable_rest_service=true, port 18080)?`;
  }
  if (error.code === 'ENOTFOUND') return `The host ${error.hostname || error.address || ''} was not found`;
  if (error.code === 'ETIMEDOUT') return `Could not reach ${error.address || 'the host'}:${error.port || ''} within 30 seconds`;
  if (error.code === 'ECONNRESET' || error.code === 'EPROTO' || error.code === 'HPE_INVALID_CONSTANT') {
    return `${error.message}. Is "Use HTTPS" set the way the REST service is (enable_https in its settings)?`;
  }
  if (/self[- ]signed|unable to verify|certificate/i.test(error.message || '')) {
    return `${error.message}. For a server with its own certificate, tick "Trust the server certificate".`;
  }
  if (error.code === 708) {
    return `${error.message}. Studio shows at most ${MAX_ROWS} rows: add a LIMIT (SHOW ... LIMIT n works too).`;
  }
  if (error.status === 404 && conn && modelOf(conn) === 'table') {
    return `${error.message}. The table model's REST API needs IoTDB 2.0 or later; on IoTDB 1.x choose the tree model.`;
  }
  return error.message || String(error);
};

// The test reads SHOW VERSION, and checks the connection's database.
const test = async (conn) => {
  await validate(conn);
  const model = modelOf(conn);
  try {
    const { json } = await call(conn, { model, database: databaseOf(conn), sql: 'SHOW VERSION' });
    const version = columnOf(answerTable(json, model, 'ms'), 'Version')[0];
    const database = databaseOf(conn);
    if (database) {
      const names = await databasesOf(conn);
      if (!names.some((name) => name.toLowerCase() === database.toLowerCase())) {
        throw new Error(`IoTDB ${version || ''} answers, but has no ${model} model database ${database}`.replace('  ', ' '));
      }
    }
    return Boolean(version);
  } catch (error) {
    throw new Error(messageOf(error, conn));
  }
};

// `USE <database>` (table model) changes the database of the statements
// after it in the same run.
const USE_STATEMENT = /^USE\s+("(?:[^"]|"")+"|`(?:[^`]|``)+`|[A-Za-z_][A-Za-z0-9_]*)\s*$/i;

const query = async (conn, studioSql, ctx) => {
  const model = modelOf(conn);
  const paged = studioPaging(studioSql);
  const controller = new AbortController();
  const running = { model, database: databaseOf(conn), sql: '', pending: false };
  let cancelled = false;
  if (ctx && ctx.onCancelable) {
    // Stop ends the query on the server (KILL QUERY), then drops the
    // request, so the grid is free at once.
    ctx.onCancelable(async () => {
      cancelled = true;
      await killRunning(conn, running);
      controller.abort();
    });
  }
  try {
    const statements = splitStatements(paged.sql);
    if (!statements.length) return { success: true, data: [], fields: [], rowCount: 0 };
    let table = null;
    let database = databaseOf(conn);
    for (const original of statements) {
      if (cancelled) break;
      const use = model === 'table' ? USE_STATEMENT.exec(original) : null;
      if (use) {
        database = unquote(use[1]);
        table = { fields: [{ name: 'database', type: 'STRING' }], data: [{ database }] };
        continue;
      }
      const statement = withRowLimit(model === 'tree' ? studioRefs(original) : original, model, Math.min(paged.cap || MAX_ROWS, MAX_ROWS));
      const precision = isQuery(statement) ? await precisionOf(conn, controller.signal) : 'ms';
      Object.assign(running, { database, sql: statement, pending: true });
      let answer;
      try {
        answer = await call(conn, { model, database, sql: statement, rowLimit: MAX_ROWS, signal: controller.signal });
      } finally {
        running.pending = false;
      }
      table = answer.query
        ? answerTable(answer.json, model, precision)
        : { fields: [{ name: 'result', type: 'TEXT' }], data: [{ result: 'OK' }] };
    }
    if (cancelled) return { success: false, error: 'Query cancelled' };
    if (!table) return { success: true, data: [], fields: [], rowCount: 0 };
    if (paged.cap) table.data = table.data.slice(0, paged.cap);
    return { success: true, data: table.data, fields: table.fields, rowCount: table.data.length };
  } catch (error) {
    if (cancelled || (error && error.cancelled)) return { success: false, error: 'Query cancelled' };
    return { success: false, error: messageOf(error, conn) };
  }
};

// ------------------------------------------------------------ Data tree

// The databases of the server in the connection's model, IoTDB's own left
// out.
const databasesOf = async (conn) => {
  const model = modelOf(conn);
  const { json } = await call(conn, { model, database: '', sql: 'SHOW DATABASES', rowLimit: SCHEMA_ROWS });
  const names = columnOf(answerTable(json, model, 'ms'), 'Database');
  return Array.from(new Set(names.filter((name) => name && !isSystemDatabase(name)).map(String))).sort();
};

// The nodes of a tree model path: root.`a.b`.c is root, `a.b`, c.
const splitPath = (path) => {
  const parts = [];
  let current = '';
  let quoted = false;
  const text = String(path || '');
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === '`') {
      if (quoted && text[i + 1] === '`') {
        current += '``';
        i += 1;
        continue;
      }
      quoted = !quoted;
      current += c;
    } else if (c === '.' && !quoted) {
      parts.push(current);
      current = '';
    } else {
      current += c;
    }
  }
  parts.push(current);
  return parts;
};

const toStudioColumn = (column, index) => ({
  name: column.name,
  typeName: column.type,
  ordinalPosition: index + 1,
  primaryKeySequenceId: 0,
  columnDisplaySize: 0,
  scale: 0,
  precision: 0,
  // What the column is to IoTDB: role time, field (tree), or time, tag,
  // attribute, field (table); and in the tree model its encoding and
  // compression.
  columnProperties: Object.entries(column.properties || {})
    .filter(([, value]) => value !== null && value !== undefined && value !== '')
    .map(([key, value]) => ({ key, value: String(value) })),
  autoincrement: false,
  primaryKey: false,
  nullable: column.role !== 'time',
  foreignKeys: [],
});

// Tree model: each database is a schema; its devices are tables, named by
// their path under the database (room1 of root.demo), with Time and the
// device's timeseries (measurements), in name order, as columns.
const treeTables = async (conn, database) => {
  const { json } = await call(conn, { model: 'tree', sql: `SHOW TIMESERIES ${database}.**`, rowLimit: SCHEMA_ROWS });
  const table = treeTable(json, 'ms');
  const paths = columnOf(table, 'Timeseries');
  const types = columnOf(table, 'DataType');
  const encodings = columnOf(table, 'Encoding');
  const compressions = columnOf(table, 'Compression');
  const aliases = columnOf(table, 'Alias');
  const views = columnOf(table, 'ViewType');
  const devices = new Map();
  const dbParts = splitPath(database).length;
  paths.forEach((path, i) => {
    const nodes = splitPath(path);
    const device = nodes.slice(0, -1).join('.');
    const relative = nodes.length - 1 > dbParts ? nodes.slice(dbParts, -1).join('.') : device;
    if (!devices.has(device)) devices.set(device, { name: relative, columns: [] });
    devices.get(device).columns.push({
      name: nodes[nodes.length - 1],
      type: String(types[i] || ''),
      role: 'field',
      properties: {
        role: 'field',
        encoding: encodings[i],
        compression: compressions[i],
        alias: aliases[i],
        view: views[i] === 'VIEW' ? 'true' : '',
      },
    });
  });
  return Array.from(devices.values())
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((device) => ({
      name: device.name,
      type: 'TABLE',
      schema: database,
      // Measurements in name order: IoTDB lists them in no fixed order.
      columns: [
        { name: 'Time', type: 'TIMESTAMP', role: 'time', properties: { role: 'time' } },
        ...device.columns.sort((a, b) => a.name.localeCompare(b.name)),
      ].map(toStudioColumn),
    }));
};

// Table model: each database is a schema, with its tables (and views) and
// their columns, from information_schema.
const tableTables = async (conn) => {
  const columns = await call(conn, {
    model: 'table',
    database: '',
    sql: "SELECT database, table_name, column_name, datatype, category FROM information_schema.columns WHERE database <> 'information_schema'",
    rowLimit: SCHEMA_ROWS,
  });
  const kinds = await call(conn, {
    model: 'table',
    database: '',
    sql: "SELECT database, table_name, table_type FROM information_schema.tables WHERE database <> 'information_schema'",
    rowLimit: SCHEMA_ROWS,
  });
  const typeOf = new Map(
    tableTable(kinds.json, 'ms').data.map((row) => [`${row.database}.${row.table_name}`, /VIEW/i.test(row.table_type || '') ? 'VIEW' : 'TABLE']),
  );
  const tables = new Map();
  tableTable(columns.json, 'ms').data.forEach((row) => {
    const key = `${row.database}.${row.table_name}`;
    if (!tables.has(key)) tables.set(key, { name: row.table_name, schema: row.database, type: typeOf.get(key) || 'TABLE', columns: [] });
    const role = String(row.category || '').toLowerCase();
    tables.get(key).columns.push({ name: row.column_name, type: String(row.datatype || ''), role, properties: { role } });
  });
  return Array.from(tables.values()).map((t) => ({ ...t, columns: t.columns.map(toStudioColumn) }));
};

// The Data tree. Tree model: every database (or the connection's own),
// devices as tables. Table model: every database, tables and views.
// IoTDB has no primary or foreign keys.
const extractSchema = async (conn) => {
  try {
    if (modelOf(conn) === 'table') return { tables: await tableTables(conn) };
    const own = databaseOf(conn);
    const databases = own ? [own] : await databasesOf(conn);
    const tables = [];
    for (const database of databases) {
      try {
        tables.push(...(await treeTables(conn, database)));
      } catch (error) {
        // Another database the user may not read is left out.
        if (database === own || error.auth) throw error;
      }
    }
    return { tables };
  } catch (error) {
    throw new Error(messageOf(error, conn));
  }
};

// The databases of the server, for the form's database picker.
const listDatabases = async (conn) => {
  if (!hostOf(conn)) throw new Error('Host is required');
  try {
    return await databasesOf(conn);
  } catch (error) {
    throw new Error(messageOf(error, conn));
  }
};

const sameTarget = (a, b) =>
  hostOf(a).toLowerCase() === hostOf(b).toLowerCase() &&
  portOf(a) === portOf(b) &&
  isSecure(a) === isSecure(b) &&
  modelOf(a) === modelOf(b) &&
  databaseOf(a) === databaseOf(b);

const nameHint = (conn) => {
  const database = databaseOf(conn);
  if (database) return splitPath(database).slice(-1)[0].replace(/`/g, '') || conn.name;
  return hostOf(conn).split('.')[0] || conn.name;
};

const agentHint = (ctx) => {
  const conn = (ctx && (ctx.connection || ctx.conn)) || {};
  const tree =
    'Tree model (IoTDB SQL): data lives under paths. A database such as root.demo holds devices (root.demo.room1), and each device ' +
    'holds timeseries (measurements) such as root.demo.room1.temperature. Query a device: SELECT temperature, humidity FROM root.demo.room1 ' +
    'WHERE time >= 2026-12-01T08:00:00 ORDER BY time DESC LIMIT 100; several devices: SELECT * FROM root.demo.** ALIGN BY DEVICE; ' +
    'wildcards * (one node) and ** (any nodes). Every answer has a Time column. Aggregates: count, avg, sum, max_value, min_value, ' +
    'first_value, last_value, with GROUP BY ([start, end), 5m) for time buckets and LEVEL = n to group by path level; ' +
    'SELECT LAST * FROM root.demo.room1 gives the latest value of each series. Describe the data with SHOW DATABASES, ' +
    'SHOW DEVICES root.demo.**, SHOW TIMESERIES root.demo.**, COUNT TIMESERIES root.**. Node names with dashes or other ' +
    'characters go in `backticks`; strings in \'single\' quotes. LIMIT comes before ALIGN BY DEVICE. There are no joins and no subqueries.';
  const table =
    'Table model (IoTDB 2.x SQL, close to standard SQL): databases hold tables with a time column, TAG columns (which identify a ' +
    'device), ATTRIBUTE columns and FIELD columns (the measured values). SELECT time, room, temperature FROM sensor_readings ' +
    "WHERE room = 'room1' AND time >= 2026-12-01T08:00:00 ORDER BY time DESC LIMIT 100; date_bin(5m, time) buckets time; " +
    'GROUP BY, JOIN and subqueries work. Names in "double" quotes, unquoted names folded to lower case. ' +
    'SHOW DATABASES, SHOW TABLES, DESC <table> describe it.';
  return `\n\n## Dialect Specifics\nYou are connected to Apache IoTDB, a time-series database, over its REST API. ${
    modelOf(conn) === 'table' ? table : tree
  } Prefer reading data; keep LIMIT on queries.`;
};

exports.activate = (api) => {
  // From here on Studio can save, test and query IoTDB connections and show
  // their devices or tables. There is no dbt adapter and no Rosetta JDBC
  // driver for IoTDB, so there is no dbt profile or JDBC URL. Removed again
  // when the extension is disabled.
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
      precisions.clear();
    },
  });
  // The form's database picker. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('iotdb:list-databases', async (_event, conn) => {
    try {
      return { ok: true, items: await listDatabases(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('Apache IoTDB connections are available');
};

exports.deactivate = () => {
  precisions.clear();
};

// For the extension's own tests.
exports.internals = {
  descriptor,
  TREE_RULES,
  TABLE_RULES,
  validate,
  test,
  query,
  extractSchema,
  listDatabases,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  requestOptions,
  parseJson,
  isoOf,
  toCell,
  treeTable,
  tableTable,
  splitStatements,
  stripComments,
  topLevelWords,
  isQuery,
  withRowLimit,
  studioPaging,
  studioRefs,
  splitPath,
  killRunning,
  MAX_ROWS,
  clearPrecisions: () => precisions.clear(),
  setTransport: (fake) => {
    transport = fake;
  },
};
