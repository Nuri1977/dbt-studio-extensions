// Main-process half of the InfluxDB extension: how Studio reaches InfluxDB,
// a time-series database, to browse and query it.
//
// Everything goes over InfluxDB's HTTP API with Node's own http and https
// modules, so the extension has no driver to bundle and installs as it is.
// Two APIs are offered:
//
//   v3  InfluxDB 3 Core and Enterprise (the influxdb:3-core and
//       influxdb:3-enterprise Docker images): SQL through
//       POST /api/v3/query_sql and InfluxQL through
//       POST /api/v3/query_influxql, both answered as JSON lines.
//   v1  the v1 compatibility API, POST /query (InfluxQL only): InfluxDB
//       1.x and 2.x, InfluxDB Cloud Serverless and Cloud Dedicated (whose
//       SQL is reached only through Arrow Flight, not over HTTP), and
//       InfluxDB 3 as well.
//
// A saved connection looks like:
//   { type: 'influxdb', name, url, token, username, database, apiVersion,
//     language, trustServerCertificate }
//
// url is the server's address (http://localhost:8181); a path after the
// host is kept, for a server behind a reverse proxy. token is sent as
// `Authorization: Bearer <token>` (v3), or `Authorization: Token <token>`
// (v1); with the v1 API and a user name, the user name and the token (then
// the user's password) go as Basic auth, as InfluxDB 1.x wants.
//
// This is a browse and query connection: there is no dbt adapter for
// InfluxDB and no Rosetta JDBC URL. InfluxQL statements that write or change
// the server (SELECT ... INTO, DROP, DELETE, CREATE, ...) are not run.

const http = require('node:http');
const https = require('node:https');

const DEFAULT_PORT = 8181;
const CONNECT_TIMEOUT_MS = 30000;
// The most rows a result shows. The v3 API answers one JSON line a row; the
// answer is read up to this many rows and the request then dropped.
const MAX_ROWS = 100000;
const USER_AGENT = 'rosetta-dbt-studio-influxdb/0.1.0';
const API_VERSIONS = ['v3', 'v1'];
const LANGUAGES = ['sql', 'influxql'];
// Databases InfluxDB keeps for itself; not shown in the Data tree or the
// database picker.
const SYSTEM_DATABASES = ['_internal', '_monitoring', '_tasks'];
const isSystemDatabase = (name) => SYSTEM_DATABASES.includes(String(name));

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'influxdb',
  displayName: 'InfluxDB',
  aliases: ['influx', 'influxdb3', 'influxdb-cloud', 'influxdata'],
  // No dbt adapter exists for InfluxDB.
  capabilities: { dbt: false },
  // InfluxDB 3 SQL (Apache DataFusion): "double" quotes, unquoted names
  // folded to lower case.
  sql: { rules: { quote: 'double', folding: 'lower', limit: 'limit' } },
  lineageDialect: 'postgres',
};

const trimmed = (value) => (value == null ? '' : String(value).trim());
const apiOf = (conn) => (API_VERSIONS.includes(conn.apiVersion) ? conn.apiVersion : 'v3');
const languageOf = (conn) => (apiOf(conn) === 'v1' ? 'influxql' : LANGUAGES.includes(conn.language) ? conn.language : 'sql');
const databaseOf = (conn) => trimmed(conn.database);

// The server's address as { protocol, hostname, port, basePath }. An address
// without a scheme is http; one without a port gets 8181 when it has no
// scheme either, else the scheme's own port (443 for an https address such
// as InfluxDB Cloud's).
const endpointOf = (conn) => {
  const text = trimmed(conn.url);
  if (!text) throw new Error('URL is required');
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text);
  let parsed;
  try {
    parsed = new URL(hasScheme ? text : `http://${text}`);
  } catch {
    throw new Error(`"${text}" is not a URL: write it as http://host:8181 or https://host`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`The URL must start with http:// or https:// (not ${parsed.protocol}//)`);
  }
  if (!parsed.hostname) throw new Error('The URL has no host');
  const port = parsed.port ? Number(parsed.port) : hasScheme ? (parsed.protocol === 'https:' ? 443 : 80) : DEFAULT_PORT;
  return {
    protocol: parsed.protocol,
    hostname: parsed.hostname.replace(/^\[(.*)\]$/, '$1'),
    port,
    basePath: parsed.pathname.replace(/\/+$/, ''),
  };
};

// The address in one canonical form, to compare two connections.
const baseUrlOf = (conn) => {
  try {
    const e = endpointOf(conn);
    return `${e.protocol}//${e.hostname.toLowerCase()}:${e.port}${e.basePath}`;
  } catch {
    return trimmed(conn.url).toLowerCase();
  }
};

// --------------------------------------------------------- the transport

// One HTTP request. With `lineLimit`, the answer is read until it holds
// that many lines, then the request is dropped and what was read is given
// (truncated: true). Replaced in the tests.
const realTransport = (options, body, signal, lineLimit) =>
  new Promise((resolve, reject) => {
    const client = options.protocol === 'https:' ? https : http;
    let connected = false;
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      fn(value);
    };
    const request = client.request(options, (response) => {
      const chunks = [];
      let lines = 0;
      response.on('data', (chunk) => {
        chunks.push(chunk);
        if (lineLimit && response.statusCode < 300) {
          for (let i = chunk.indexOf(10); i >= 0; i = chunk.indexOf(10, i + 1)) lines += 1;
          if (lines > lineLimit) {
            finish(resolve, { status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks).toString('utf8'), truncated: true });
            request.destroy();
          }
        }
      });
      response.on('end', () =>
        finish(resolve, { status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks).toString('utf8') }),
      );
      response.on('error', (error) => finish(reject, error));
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
      finish(reject, error);
    });
    request.on('close', () => {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
    });
    request.end(body);
  });

let transport = null;
const send = (options, body, signal, lineLimit) => (transport || realTransport)(options, body, signal, lineLimit);

const authHeader = (conn) => {
  const token = conn.token == null ? '' : String(conn.token);
  if (apiOf(conn) === 'v1') {
    const user = trimmed(conn.username);
    if (user) return `Basic ${Buffer.from(`${user}:${token}`).toString('base64')}`;
    return token ? `Token ${token}` : null;
  }
  return token ? `Bearer ${token}` : null;
};

const requestOptions = (conn, method, path, extraHeaders = {}) => {
  const endpoint = endpointOf(conn);
  const headers = { 'User-Agent': USER_AGENT, Accept: 'application/json', ...extraHeaders };
  const auth = authHeader(conn);
  if (auth) headers.Authorization = auth;
  const options = {
    protocol: endpoint.protocol,
    hostname: endpoint.hostname,
    port: endpoint.port,
    path: `${endpoint.basePath}${path}`,
    method,
    headers,
  };
  if (endpoint.protocol === 'https:') {
    options.rejectUnauthorized = conn.trustServerCertificate !== true;
    options.servername = endpoint.hostname;
  }
  return options;
};

// JSON.parse, except that whole numbers too big for a JavaScript number
// (InfluxDB integers and unsigned integers past 2^53) come back as their
// text, so no digit is lost.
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

// The words InfluxDB gave for an error: {"error": "..."}, or plain text.
const errorText = (body) => {
  const text = String(body || '').trim();
  if (!text) return '';
  try {
    const json = JSON.parse(text);
    if (json && typeof json.error === 'string') return json.error;
    if (json && typeof json.message === 'string') return json.message;
  } catch {
    // Plain text, as the v3 query API sends for a planning error.
  }
  return text.slice(0, 1000);
};

const checkStatus = (response) => {
  if (response.status === 401) {
    throw Object.assign(new Error(`The token was not accepted${errorText(response.body) ? ` (${errorText(response.body)})` : ''}`), {
      auth: true,
    });
  }
  if (response.status === 403) {
    throw Object.assign(new Error(`The token has no access to this${errorText(response.body) ? `: ${errorText(response.body)}` : ''}`), {
      auth: true,
    });
  }
  if (response.status >= 400) {
    const text = errorText(response.body);
    throw Object.assign(new Error(text || `InfluxDB answered HTTP ${response.status}`), { status: response.status });
  }
};

// ------------------------------------------------------------- results

// One row object per JSON line.
const parseLines = (body) =>
  String(body || '')
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => parseJson(line));

const INTEGER_TYPE = /^(U?Int(8|16|32|64)|integer|unsigned)$/i;
const FLOAT_TYPE = /^(Float(16|32|64)|float)$/i;

// A value for the grid: numbers as numbers (whole numbers past 2^53 as
// their exact text), times as the ISO text InfluxDB sent, lists and other
// nested values as JSON text.
const toCell = (value, type) => {
  if (value === null || value === undefined) return null;
  if (typeof value === 'object') return JSON.stringify(value);
  if (typeof value === 'string' && FLOAT_TYPE.test(type || '') && value !== '' && !Number.isNaN(Number(value))) return Number(value);
  if (typeof value === 'string' && INTEGER_TYPE.test(type || '') && /^-?\d+$/.test(value)) {
    const n = Number(value);
    return Number.isSafeInteger(n) ? n : value;
  }
  return value;
};

// A type label from the values of a column, when InfluxDB gave none.
const inferType = (name, values) => {
  const present = values.filter((value) => value !== null && value !== undefined);
  if (!present.length) return '';
  if (name === 'time' && present.every((value) => typeof value === 'string')) return 'time';
  if (present.every((value) => typeof value === 'boolean')) return 'boolean';
  if (present.every((value) => typeof value === 'number' || (typeof value === 'string' && /^-?\d{16,}$/.test(value)))) {
    return present.every((value) => typeof value === 'string' || Number.isInteger(value)) ? 'integer' : 'float';
  }
  if (present.every((value) => typeof value === 'string')) return 'string';
  return 'json';
};

// Column names of row objects in their order. InfluxDB leaves a null out of
// a row, but each row holds the columns it has in the answer's order, so
// the order is the one every row agrees with (a topological order of
// "comes before" in some row), ties going to the name seen first.
const mergeKeys = (rows) => {
  const names = [];
  const after = new Map();
  const before = new Map();
  rows.forEach((row) => {
    const keys = Object.keys(row);
    keys.forEach((key, k) => {
      if (!after.has(key)) {
        names.push(key);
        after.set(key, new Set());
        before.set(key, new Set());
      }
      if (k > 0 && keys[k - 1] !== key) {
        after.get(keys[k - 1]).add(key);
        before.get(key).add(keys[k - 1]);
      }
    });
  });
  const ordered = [];
  const placed = new Set();
  while (ordered.length < names.length) {
    const next =
      names.find((name) => !placed.has(name) && [...before.get(name)].every((other) => placed.has(other))) ||
      // Rows that disagree: the first name not placed yet.
      names.find((name) => !placed.has(name));
    ordered.push(next);
    placed.add(next);
  }
  return ordered;
};

// Column names for a row object: repeated ones get a suffix.
const uniqueNames = (names) => {
  const seen = new Map();
  return names.map((base, index) => {
    const name = base || `column${index + 1}`;
    const count = seen.get(name) || 0;
    seen.set(name, count + 1);
    return count === 0 ? name : `${name}_${count + 1}`;
  });
};

// Row objects as a grid. `columns` ([{ name, type }]) is the statement's
// schema when it is known (from DESCRIBE); otherwise the columns are the
// keys of the rows, typed by their values.
const objectTable = (rows, columns) => {
  let fields;
  if (columns && columns.length) {
    fields = columns.map((column) => ({ name: column.name, type: column.type || '' }));
    mergeKeys(rows)
      .filter((key) => !fields.some((field) => field.name === key))
      .forEach((key) => fields.push({ name: key, type: inferType(key, rows.map((row) => row[key])) }));
  } else {
    fields = mergeKeys(rows).map((key) => ({ name: key, type: inferType(key, rows.map((row) => row[key])) }));
  }
  return {
    fields,
    data: rows.map((row) => Object.fromEntries(fields.map((field) => [field.name, toCell(row[field.name], field.type)]))),
  };
};

// One statement's answer of the v1 API as a grid: every series, its rows
// with the series' tags as columns, and the measurement (the series name)
// first, except for a SHOW answered by one series (SHOW DATABASES,
// SHOW MEASUREMENTS), where the name only repeats the question.
const seriesTable = (series, statement) => {
  const list = Array.isArray(series) ? series : [];
  const names = new Set(list.map((s) => s.name));
  const withName = !(/^\s*SHOW\b/i.test(statement || '') && names.size <= 1);
  const columns = [];
  const add = (name) => {
    if (!columns.includes(name)) columns.push(name);
  };
  if (withName && list.length) add('measurement');
  list.forEach((s) => Object.keys(s.tags || {}).forEach(add));
  list.forEach((s) => (s.columns || []).forEach(add));
  const rows = [];
  list.forEach((s) => {
    const own = uniqueNames(s.columns || []);
    (s.values || []).forEach((values) => {
      const row = {};
      if (withName) row.measurement = s.name;
      Object.assign(row, s.tags || {});
      own.forEach((name, index) => {
        row[name] = values[index];
      });
      rows.push(row);
    });
  });
  const fields = columns.map((name) => ({
    name,
    type: name === 'measurement' && withName ? 'string' : inferType(name, rows.map((row) => row[name])),
  }));
  // A column of a series with repeated names (`max`, `max_1` in InfluxDB
  // 1.x) that the first pass did not see.
  mergeKeys(rows).forEach((key) => {
    if (!fields.some((field) => field.name === key)) fields.push({ name: key, type: inferType(key, rows.map((row) => row[key])) });
  });
  return {
    fields,
    data: rows.map((row) => Object.fromEntries(fields.map((field) => [field.name, toCell(row[field.name], field.type)]))),
  };
};

// ----------------------------------------------------- reading statements

// Walks `text` and calls visit(kind, start, end) for each piece: 'word',
// 'string', 'comment', 'open', 'close', 'semicolon', 'other'. Strings in
// 'single' or "double" quotes (a doubled quote or a backslash escapes), --
// and /* */ comments, and, in InfluxQL, regular expressions after =~ or !~
// (/a;b/) are skipped as one piece.
function scan(text, visit, influxql) {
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
        if (text[j] === '\\') {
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
      visit('string', i, Math.min(j + 1, text.length));
      i = j + 1;
    } else if (influxql && c === '/' && /[=!]~\s*$/.test(text.slice(Math.max(0, i - 8), i))) {
      let j = i + 1;
      while (j < text.length && text[j] !== '/') j += text[j] === '\\' ? 2 : 1;
      visit('string', i, Math.min(j + 1, text.length));
      i = j + 1;
    } else if (/[A-Za-z_]/.test(c)) {
      let j = i;
      while (j < text.length && /[A-Za-z0-9_$]/.test(text[j])) j += 1;
      visit('word', i, j);
      i = j;
    } else {
      visit(c === '(' ? 'open' : c === ')' ? 'close' : c === ';' ? 'semicolon' : 'other', i, i + 1);
      i += 1;
    }
  }
}

// The statements of a run: InfluxDB's APIs take one at a time.
function splitStatements(text, influxql = false) {
  const sql = String(text || '');
  const statements = [];
  let start = 0;
  scan(
    sql,
    (kind, from, to) => {
      if (kind === 'semicolon') {
        statements.push(sql.slice(start, from));
        start = to;
      }
    },
    influxql,
  );
  statements.push(sql.slice(start));
  return statements.map((s) => s.trim()).filter((s) => s && !/^(--[^\n]*\n?|\/\*[\s\S]*?\*\/|\s)*$/.test(s));
}

// The words of `text` outside parentheses, strings and comments, upper case.
function topLevelWords(text, influxql = false) {
  const sql = String(text || '');
  const words = [];
  let depth = 0;
  scan(
    sql,
    (kind, from, to) => {
      if (kind === 'open') depth += 1;
      else if (kind === 'close') depth -= 1;
      else if (kind === 'word' && depth === 0) words.push(sql.slice(from, to).toUpperCase());
    },
    influxql,
  );
  return words;
}

// A run whose first line is `-- influxql` (or `-- sql`) runs in that
// language, whatever the connection's language is.
const LANGUAGE_LINE = /^\s*--\s*(influxql|sql)\s*(\n|$)/i;
const languageFor = (conn, text) => {
  const marked = LANGUAGE_LINE.exec(String(text || ''));
  return marked ? marked[1].toLowerCase() : languageOf(conn);
};

// The InfluxQL statements Studio runs: reads only.
const INFLUXQL_READS = ['SELECT', 'SHOW', 'EXPLAIN'];
const checkInfluxql = (statement) => {
  const words = topLevelWords(statement, true);
  const first = words[0] || '';
  if (!INFLUXQL_READS.includes(first) || (first === 'SELECT' && words.includes('INTO'))) {
    throw new Error(
      `${first || 'This statement'} is not run from Studio: an InfluxDB connection here browses and queries ` +
        '(SELECT, SHOW and EXPLAIN). Use the influx CLI or the InfluxDB UI to write or change data.',
    );
  }
};

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a cell with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// A derived table does not keep the order of an ORDER BY inside it (InfluxDB
// 3 SQL loses it), so for SQL the cap is put on the query itself. InfluxQL
// takes no such subquery: the cell is unwrapped, a SELECT without its own
// LIMIT gets `LIMIT n` (per series, so the first n rows are the same), and
// the rows are cut to n.

const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;

// { sql, cap }: the text to run, and the most rows to show.
function studioPaging(sql, language = 'sql') {
  if (typeof sql !== 'string') return { sql, cap: null };
  const wrapped = ROW_CAP_WRAPPER.exec(sql);
  if (!wrapped) return { sql, cap: null };
  const body = wrapped[1].replace(/[\s;]+$/, '');
  const cap = Number(wrapped[2]);
  // A trailing line comment would swallow the LIMIT, hence the new line.
  if (language === 'influxql') {
    const words = topLevelWords(body, true);
    const limited = ['LIMIT', 'OFFSET', 'SLIMIT', 'SOFFSET', 'TZ', 'INTO'].some((word) => words.includes(word));
    if (words[0] === 'SELECT' && !limited && splitStatements(body, true).length === 1) return { sql: `${body}\nLIMIT ${cap}`, cap };
    return { sql: body, cap };
  }
  const words = topLevelWords(body);
  // SHOW TABLES, DESCRIBE and the like take no wrapper: their rows are cut.
  if (!['SELECT', 'WITH', 'VALUES'].includes(words[0])) return { sql: body, cap };
  if (words.includes('LIMIT') || words.includes('FETCH') || words.includes('OFFSET')) return { sql, cap };
  return { sql: `${body}\nLIMIT ${cap}`, cap };
}

// ---------------------------------------------------------- the v3 API

const jsonPost = (conn, path, payload, { signal, lineLimit } = {}) => {
  const body = JSON.stringify(payload);
  return send(
    requestOptions(conn, 'POST', path, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }),
    body,
    signal,
    lineLimit,
  );
};

// The columns of a SQL query ([{ name, type }]) with DataFusion's DESCRIBE,
// which plans the query without running it. InfluxDB leaves nulls out of
// its JSON rows, so without this a column that is null in every row, and
// every column of an empty answer, would be missing. Null when the
// statement is not a query.
const describeSql = async (conn, statement, signal) => {
  const first = topLevelWords(statement)[0];
  if (!['SELECT', 'WITH', 'VALUES'].includes(first)) return null;
  try {
    const response = await jsonPost(
      conn,
      '/api/v3/query_sql',
      { db: databaseOf(conn), q: `DESCRIBE ${statement}`, format: 'jsonl' },
      { signal },
    );
    if (response.status >= 300) return null;
    const columns = parseLines(response.body).map((row) => ({ name: row.column_name, type: String(row.data_type || '') }));
    return columns.length && columns.every((column) => column.name) ? columns : null;
  } catch (error) {
    if (error && error.cancelled) throw error;
    return null;
  }
};

// One statement through the v3 API: { rows, columns, truncated }.
const runV3 = async (conn, language, statement, { signal, cap, describe = true } = {}) => {
  const limit = Math.min(cap || MAX_ROWS, MAX_ROWS);
  const columns = language === 'sql' && describe ? await describeSql(conn, statement, signal) : null;
  const path = language === 'influxql' ? '/api/v3/query_influxql' : '/api/v3/query_sql';
  const payload = { q: statement, format: 'jsonl' };
  if (databaseOf(conn)) payload.db = databaseOf(conn);
  const response = await jsonPost(conn, path, payload, { signal, lineLimit: limit });
  checkStatus(response);
  let rows = parseLines(response.truncated ? response.body.slice(0, response.body.lastIndexOf('\n') + 1) : response.body);
  const truncated = Boolean(response.truncated) || rows.length > limit;
  rows = rows.slice(0, limit);
  return { rows, columns, truncated };
};

// ---------------------------------------------------------- the v1 API

// One request to /query, answered as its `results`.
const runV1Raw = async (conn, q, { signal, database = databaseOf(conn) } = {}) => {
  const params = new URLSearchParams();
  if (database) params.set('db', database);
  params.set('q', q);
  const body = params.toString();
  const response = await send(
    requestOptions(conn, 'POST', '/query', {
      'Content-Type': 'application/x-www-form-urlencoded',
      'Content-Length': Buffer.byteLength(body),
    }),
    body,
    signal,
  );
  checkStatus(response);
  let json;
  try {
    json = parseJson(String(response.body || '').trim() || '{}');
  } catch {
    throw new Error(`InfluxDB did not answer with JSON: ${String(response.body || '').slice(0, 300)}`);
  }
  if (json && typeof json.error === 'string') throw new Error(json.error);
  return Array.isArray(json.results) ? json.results : [];
};

// One statement through the v1 API: { table, truncated }.
const runV1 = async (conn, statement, { signal, cap } = {}) => {
  const limit = Math.min(cap || MAX_ROWS, MAX_ROWS);
  const [result] = await runV1Raw(conn, statement, { signal });
  if (result && result.error) throw new Error(result.error);
  const table = seriesTable(result && result.series, statement);
  const truncated = table.data.length > limit;
  table.data = table.data.slice(0, limit);
  return { table, truncated };
};

// ----------------------------------------------------- what Studio calls

// The address and, for the picker, nothing more: the token can be empty
// on a server started without authorization.
const validateServer = async (conn) => {
  endpointOf(conn);
  if (conn.apiVersion !== undefined && conn.apiVersion !== '' && !API_VERSIONS.includes(conn.apiVersion)) {
    throw new Error(`API must be one of ${API_VERSIONS.join(', ')}`);
  }
};

// A saved connection also names its database: every query runs in one.
const validate = async (conn) => {
  await validateServer(conn);
  if (!databaseOf(conn)) throw new Error('Database is required');
};

// Errors in words a user can act on.
const messageOf = (error) => {
  if (!error) return 'Unknown error';
  if (error.code === 'ECONNREFUSED') {
    return `Nothing answers at ${error.address || 'the host'}:${error.port || ''}. Is InfluxDB running on this port (8181 for InfluxDB 3, 8086 for 1.x and 2.x)?`;
  }
  if (error.code === 'ENOTFOUND') return `The host ${error.hostname || error.address || ''} was not found`;
  if (error.code === 'ETIMEDOUT') return `Could not reach ${error.address || 'the host'}:${error.port || ''} within 30 seconds`;
  if (error.code === 'ECONNRESET' || error.code === 'EPROTO' || error.code === 'HPE_INVALID_CONSTANT') {
    return `${error.message}. Does the URL start with the right scheme? InfluxDB 3 serves http:// unless it was started with a TLS certificate.`;
  }
  if (/self[- ]signed|unable to verify|certificate/i.test(error.message || '')) {
    return `${error.message}. For a server with its own certificate, tick "Skip TLS certificate verification".`;
  }
  if (error.status === 404 && /^(<|404 page not found|not found)/i.test(error.message || '')) {
    return `${error.message}. This server has no such API: InfluxDB 1.x, 2.x and InfluxDB Cloud answer through the v1 API (InfluxQL); SQL over HTTP needs InfluxDB 3 Core or Enterprise.`;
  }
  return error.message || String(error);
};

// The test runs SELECT 1 (v3) or SHOW MEASUREMENTS LIMIT 1 (v1) in the
// connection's database.
const test = async (conn) => {
  await validate(conn);
  try {
    if (apiOf(conn) === 'v1') {
      await runV1(conn, 'SHOW MEASUREMENTS LIMIT 1');
      return true;
    }
    const { rows } = await runV3(conn, 'sql', 'SELECT 1 AS ok', { describe: false });
    return Boolean(rows[0] && Number(rows[0].ok) === 1);
  } catch (error) {
    throw new Error(messageOf(error));
  }
};

const query = async (conn, studioSql, ctx) => {
  const wrapped = typeof studioSql === 'string' ? ROW_CAP_WRAPPER.exec(studioSql) : null;
  const language = languageFor(conn, wrapped ? wrapped[1] : studioSql);
  const paged = studioPaging(studioSql, language);
  // The `-- influxql` / `-- sql` line is Studio's, not InfluxDB's.
  const text = String(paged.sql || '').replace(LANGUAGE_LINE, '');
  const api = apiOf(conn);
  const controller = new AbortController();
  let cancelled = false;
  if (ctx && ctx.onCancelable) {
    // Stop drops the HTTP request: InfluxDB ends a query whose connection
    // closes (it has no kill API), and the grid is free at once.
    ctx.onCancelable(async () => {
      cancelled = true;
      controller.abort();
    });
  }
  try {
    if (api === 'v1' && language === 'sql') {
      throw new Error('SQL runs only through the v3 API (InfluxDB 3 Core or Enterprise). With the v1 API, write InfluxQL.');
    }
    const statements = splitStatements(text, language === 'influxql');
    if (!statements.length) return { success: true, data: [], fields: [], rowCount: 0 };
    if (language === 'influxql') statements.forEach(checkInfluxql);
    let table = null;
    for (const statement of statements) {
      if (cancelled) break;
      if (api === 'v1') {
        ({ table } = await runV1(conn, statement, { signal: controller.signal, cap: paged.cap }));
      } else {
        const result = await runV3(conn, language, statement, { signal: controller.signal, cap: paged.cap });
        table = objectTable(result.rows, result.columns);
      }
    }
    if (cancelled) return { success: false, error: 'Query cancelled' };
    if (!table) return { success: true, data: [], fields: [], rowCount: 0 };
    return { success: true, data: table.data, fields: table.fields, rowCount: table.data.length };
  } catch (error) {
    if (cancelled || (error && error.cancelled)) return { success: false, error: 'Query cancelled' };
    return { success: false, error: messageOf(error) };
  }
};

// ------------------------------------------------------------ Data tree

// The databases of the server: v3 asks /api/v3/configure/database (an
// admin token), then InfluxQL's SHOW DATABASES; v1 SHOW DATABASES.
const databasesOf = async (conn) => {
  let names;
  if (apiOf(conn) === 'v1') {
    const [result] = await runV1Raw(conn, 'SHOW DATABASES', { database: '' });
    if (result && result.error) throw new Error(result.error);
    names = seriesTable(result && result.series, 'SHOW DATABASES').data.map((row) => row.name);
  } else {
    try {
      const response = await send(requestOptions(conn, 'GET', '/api/v3/configure/database?format=json'));
      checkStatus(response);
      names = parseJson(String(response.body || '[]')).map((row) => row['iox::database']);
    } catch (error) {
      const { rows } = await runV3({ ...conn, database: '' }, 'influxql', 'SHOW DATABASES');
      names = rows.map((row) => row['iox::database'] || row.name);
    }
  }
  return Array.from(new Set(names.filter((name) => name && !isSystemDatabase(name)).map(String))).sort();
};

const toStudioColumn = (column, index) => ({
  name: column.name,
  typeName: column.type,
  ordinalPosition: index + 1,
  primaryKeySequenceId: 0,
  columnDisplaySize: 0,
  scale: 0,
  precision: 0,
  // tag, field or time: what the column is to InfluxDB.
  columnProperties: [{ key: 'role', value: column.role }],
  autoincrement: false,
  primaryKey: false,
  nullable: column.nullable !== false,
  foreignKeys: [],
});

// What a column of an InfluxDB 3 table is: tags are dictionary-encoded
// strings, `time` is the timestamp, the rest are fields.
const roleOf = (name, type) => {
  if (/^Dictionary\(/i.test(type)) return 'tag';
  if (name === 'time' && /^Timestamp/i.test(type)) return 'time';
  return 'field';
};

// The tables (measurements) of one database through the v3 API.
const tablesV3 = async (conn, database) => {
  const { rows } = await runV3(
    { ...conn, database },
    'sql',
    `SELECT table_name, column_name, ordinal_position, data_type, is_nullable
       FROM information_schema.columns
      WHERE table_schema = 'iox'
      ORDER BY table_name, ordinal_position`,
    { describe: false },
  );
  const tables = new Map();
  rows.forEach((row) => {
    if (!tables.has(row.table_name)) tables.set(row.table_name, []);
    const type = String(row.data_type || '');
    tables.get(row.table_name).push({
      name: row.column_name,
      type,
      role: roleOf(row.column_name, type),
      nullable: String(row.is_nullable).toUpperCase() !== 'NO',
    });
  });
  return Array.from(tables.entries()).map(([name, columns]) => ({
    name,
    type: 'TABLE',
    schema: database,
    columns: columns.map(toStudioColumn),
  }));
};

// The measurements of one database through the v1 API: time, the tag keys
// and the field keys (with their types).
const tablesV1 = async (conn, database) => {
  const results = await runV1Raw(conn, 'SHOW TAG KEYS; SHOW FIELD KEYS', { database });
  const failed = results.find((result) => result && result.error);
  if (failed) throw new Error(failed.error);
  const tables = new Map();
  const table = (name) => {
    if (!tables.has(name)) tables.set(name, [{ name: 'time', type: 'time', role: 'time', nullable: false }]);
    return tables.get(name);
  };
  ((results[1] && results[1].series) || []).forEach((s) => {
    const columns = table(s.name);
    (s.values || []).forEach(([fieldKey, fieldType]) => {
      if (!columns.some((c) => c.name === fieldKey)) columns.push({ name: fieldKey, type: String(fieldType || ''), role: 'field' });
    });
  });
  ((results[0] && results[0].series) || []).forEach((s) => {
    const columns = table(s.name);
    (s.values || []).forEach(([tagKey]) => {
      if (!columns.some((c) => c.name === tagKey)) columns.splice(1, 0, { name: tagKey, type: 'tag', role: 'tag' });
    });
  });
  // Tags in name order after time, as SHOW TAG KEYS gives them.
  return Array.from(tables.entries()).map(([name, columns]) => {
    const tags = columns.filter((c) => c.role === 'tag').sort((a, b) => a.name.localeCompare(b.name));
    const ordered = [columns[0], ...tags, ...columns.filter((c) => c.role === 'field')];
    return { name, type: 'TABLE', schema: database, columns: ordered.map(toStudioColumn) };
  });
};

// Each database is a schema; its measurements are tables, with time, tags
// and fields as columns (columnProperties role: time, tag or field). Every
// database the token can list is shown; when it cannot list them, the
// connection's own database. InfluxDB has no primary or foreign keys.
const extractSchema = async (conn) => {
  try {
    const own = databaseOf(conn);
    let databases;
    try {
      databases = await databasesOf(conn);
    } catch {
      databases = [];
    }
    if (own && !databases.includes(own)) databases.unshift(own);
    const read = apiOf(conn) === 'v1' ? tablesV1 : tablesV3;
    const tables = [];
    for (const database of databases) {
      try {
        tables.push(...(await read(conn, database)));
      } catch (error) {
        // Another database the token may not read is left out.
        if (database === own) throw error;
      }
    }
    return { tables };
  } catch (error) {
    throw new Error(messageOf(error));
  }
};

// The databases of the server, for the form's database picker.
const listDatabases = async (conn) => {
  await validateServer(conn);
  try {
    return await databasesOf(conn);
  } catch (error) {
    throw new Error(messageOf(error));
  }
};

const sameTarget = (a, b) => baseUrlOf(a) === baseUrlOf(b) && databaseOf(a) === databaseOf(b);

const nameHint = (conn) => {
  if (databaseOf(conn)) return databaseOf(conn);
  try {
    return endpointOf(conn).hostname.split('.')[0] || conn.name;
  } catch {
    return conn.name;
  }
};

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to InfluxDB, a time-series database; each connection works in one database. ' +
  'On InfluxDB 3 (Core, Enterprise) the editor runs SQL, Apache DataFusion SQL (PostgreSQL-like): each measurement is a table with a ' +
  '`time` column (a timestamp), tag columns (strings) and field columns. Unquoted names are folded to lower case: quote names ' +
  'with upper case, dashes or dots in "double" quotes (SELECT "Usage" FROM "cpu-load"). Always filter on time ' +
  '(WHERE time >= now() - INTERVAL \'1 hour\') and limit rows with LIMIT n. Time buckets: date_bin(INTERVAL \'5 minutes\', time), ' +
  'date_bin_gapfill with locf() or interpolate(); also date_trunc, now(), to_timestamp, and the selectors selector_first, ' +
  'selector_last, selector_min, selector_max. SHOW TABLES and SHOW COLUMNS FROM table describe the database. SQL only reads. ' +
  'A run whose first line is `-- influxql` (and every run of a connection set to InfluxQL or to the v1 API, as for InfluxDB 1.x, 2.x ' +
  'and InfluxDB Cloud) is InfluxQL instead: SELECT mean("usage") FROM "cpu" WHERE time > now() - 1h GROUP BY time(5m), "host" fill(null); ' +
  'SHOW MEASUREMENTS, SHOW TAG KEYS FROM "cpu", SHOW TAG VALUES FROM "cpu" WITH KEY = "host", SHOW FIELD KEYS. ' +
  'InfluxQL identifiers go in "double" quotes, strings in \'single\' quotes, regular expressions as /pattern/; ' +
  'Studio runs only SELECT, SHOW and EXPLAIN.';

exports.activate = (api) => {
  // From here on Studio can save, test and query InfluxDB connections and
  // show their measurements. There is no dbt adapter and no Rosetta JDBC
  // driver for InfluxDB, so there is no dbt profile or JDBC URL. Removed
  // again when the extension is disabled.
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
  });
  // The form's database picker. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('influxdb:list-databases', async (_event, conn) => {
    try {
      return { ok: true, items: await listDatabases(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('InfluxDB connections are available');
};

exports.deactivate = () => {};

// For the extension's own tests.
exports.internals = {
  descriptor,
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
  endpointOf,
  requestOptions,
  parseJson,
  parseLines,
  toCell,
  inferType,
  mergeKeys,
  objectTable,
  seriesTable,
  splitStatements,
  topLevelWords,
  studioPaging,
  languageFor,
  checkInfluxql,
  roleOf,
  MAX_ROWS,
  setTransport: (fake) => {
    transport = fake;
  },
};
