// Main-process half of the Parseable extension: how Studio reaches a
// Parseable server (standalone or a cluster's query node, self-managed or
// the parseable/parseable Docker image).
//
// Everything goes over Parseable's HTTP API with Node's own http and https
// modules, so the extension has no driver to bundle and installs as it is.
// A statement in the SQL Editor is one of
//   - SQL (Apache DataFusion): POST /api/v1/query?fields=true with the
//     statement and a time range ({ query, startTime, endTime }). Parseable
//     answers only for events whose p_timestamp falls in that range, so every
//     statement is sent with one: the connection's default time window, or
//     the range a `-- range:` comment line gives (see rangeOf).
//   - a request in the form `GET /api/v1/logstream` (a method line, then an
//     optional JSON body): reads run; only creating, filling (ingesting
//     events into) and deleting one log stream named in full change anything
//     (see checkRequest).
//
// A saved connection looks like:
//   { type: 'parseable', name, host, port, basePath, ssl,
//     trustServerCertificate, username, password, timeRange }
//
// Parseable always asks for a sign-in: a user name and password (its own
// users, or the P_USERNAME and P_PASSWORD admin), sent as
// `Authorization: Basic`.
//
// There is no dbt adapter for Parseable and no JDBC driver for the Rosetta
// CLI, so the extension offers neither: connections, the SQL editor,
// notebooks and the Data tree.

const http = require('node:http');
const https = require('node:https');
const net = require('node:net');

const DEFAULT_PORT = 8000;
const CONNECT_TIMEOUT_MS = 30000;
// The most rows a result shows. A SELECT without LIMIT is sent with
// LIMIT 10000, so Parseable does not send a whole log stream.
const MAX_ROWS = 10000;
const USER_AGENT = 'rosetta-dbt-studio-parseable/0.1.0';
// The schema the log streams sit in: DataFusion's default schema, so the
// Data tree's `SELECT * FROM public.<stream>` runs as it is.
const SCHEMA = 'public';

// The time windows the form offers; `all` is every event since 1970.
const TIME_RANGES = ['15m', '1h', '6h', '24h', '7d', '30d', '90d', '365d', 'all'];
const DEFAULT_TIME_RANGE = '7d';

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'parseable',
  displayName: 'Parseable',
  aliases: ['parseable-logs'],
  // No dbt adapter exists for Parseable.
  capabilities: { dbt: false },
  // DataFusion SQL: "double" quotes, unquoted names fold to lower case.
  sql: { rules: { quote: 'double', folding: 'lower', limit: 'limit' } },
  lineageDialect: 'generic',
};

const trimmed = (value) => (value == null ? '' : String(value).trim());
const isSecure = (conn) => conn.ssl === true;
const hostOf = (conn) => trimmed(conn.host).replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const timeRangeOf = (conn) => (TIME_RANGES.includes(trimmed(conn.timeRange)) ? trimmed(conn.timeRange) : DEFAULT_TIME_RANGE);
// The path Parseable answers under: empty unless it sits behind a proxy.
const basePathOf = (conn) => {
  const path = trimmed(conn.basePath).replace(/^\/+/, '').replace(/\/+$/, '');
  return path ? `/${path}` : '';
};

// ------------------------------------------------------------ time range

const UNIT_MS = { s: 1000, m: 60000, h: 3600000, d: 86400000, w: 604800000 };
const RANGE_COMMENT = /^\s*--\s*range\s*:\s*(.*?)\s*$/i;

// Kept by tests to stand in for the clock.
const hooks = { now: () => Date.now() };

// An instant of a `-- range:` line: `now`, a span back from now (`90m`,
// `12h`, `2d`, `1w`), or an ISO date or time.
const instantOf = (text, now) => {
  const value = trimmed(text);
  if (/^now$/i.test(value)) return now;
  const span = /^(\d+)\s*([smhdw])$/i.exec(value);
  if (span) return now - Number(span[1]) * UNIT_MS[span[2].toLowerCase()];
  if (/^\d{4}-\d{2}-\d{2}/.test(value)) {
    const time = Date.parse(/[zZ]|[+-]\d{2}:?\d{2}$/.test(value) || !/T/.test(value) ? value : `${value}Z`);
    if (!Number.isNaN(time)) return time;
  }
  throw new Error(`"${value}" is not a time: use now, a span such as 24h or 7d, or a date such as 2026-12-01T00:00:00Z`);
};

// { startTime, endTime } as ISO text, for a window such as '7d' or 'all'.
// The end is a minute ahead, so events that arrive while the query is sent,
// and a server clock a little ahead of this one, are still in range.
const windowRange = (window, now) => {
  const end = now + 60000;
  const start = window === 'all' ? 0 : instantOf(window, now);
  return { startTime: new Date(start).toISOString(), endTime: new Date(end).toISOString() };
};

// The time range of a run, and its text without the `-- range:` lines.
//   -- range: 30d                       the last 30 days
//   -- range: all                       every event
//   -- range: 2026-12-01 to 2026-12-08  from one time to another (`to now`
//                                       also works)
// The last such line wins; without one, the connection's window.
const rangeOf = (conn, text) => {
  const now = hooks.now();
  let range = null;
  const kept = String(text || '')
    .split('\n')
    .filter((line) => {
      const match = RANGE_COMMENT.exec(line);
      if (!match) return true;
      const value = match[1];
      const parts = value.split(/\s+to\s+/i);
      if (parts.length === 2) {
        const start = instantOf(parts[0], now);
        const end = instantOf(parts[1], now);
        if (end <= start) throw new Error(`The range ${value} ends before it starts`);
        range = { startTime: new Date(start).toISOString(), endTime: new Date(/^now$/i.test(trimmed(parts[1])) ? end + 60000 : end).toISOString() };
      } else if (/^all$/i.test(trimmed(value))) {
        range = windowRange('all', now);
      } else {
        const start = instantOf(value, now);
        if (start >= now && !/^\d{4}/.test(trimmed(value))) throw new Error(`The range ${value} is empty`);
        range = { startTime: new Date(start).toISOString(), endTime: new Date(now + 60000).toISOString() };
      }
      return false;
    })
    .join('\n');
  return { range: range || windowRange(timeRangeOf(conn), now), text: kept };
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

const authHeader = (conn) =>
  `Basic ${Buffer.from(`${trimmed(conn.username)}:${conn.password == null ? '' : String(conn.password)}`).toString('base64')}`;

// `path` is the API path: '/api/v1/logstream'.
const requestOptions = (conn, method, path, extraHeaders = {}) => {
  const secure = isSecure(conn);
  const options = {
    protocol: secure ? 'https:' : 'http:',
    hostname: hostOf(conn),
    port: portOf(conn),
    path: `${basePathOf(conn)}${path}`,
    method,
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', Authorization: authHeader(conn), ...extraHeaders },
  };
  if (secure) {
    options.rejectUnauthorized = conn.trustServerCertificate !== true;
    // SNI takes a host name, never an IP address.
    if (!net.isIP(options.hostname)) options.servername = options.hostname;
  }
  return options;
};

// JSON.parse, except that whole numbers too big for a JavaScript number
// (a BIGINT past 2^53) come back as their text, so no digit is lost.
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

// The answer as JSON, or { raw } when it is plain text ("Log stream created").
const parseBody = (response) => {
  const text = String(response.body || '').trim();
  if (!text) return {};
  try {
    return parseJson(text);
  } catch {
    return { raw: text };
  }
};

// ------------------------------------------------------------- errors

// Parseable answers errors as plain text: "Datafusion Error: Schema error:
// No field named x. Valid fields are ...", "Stream not found: x".
const cleanError = (text) => {
  let out = String(text || '').replace(/\s+/g, ' ').trim();
  out = out.replace(/^(Datafusion )?Error:\s*/i, '').replace(/^(Error during planning|Schema error|SQL error|Arrow error):\s*/i, '');
  const missingTable = /table '(?:datafusion\.)?(?:public\.)?([^']+)' not found/i.exec(out);
  if (missingTable) return `There is no log stream ${missingTable[1]} (or the user may not read it)`;
  if (/^No table name found in query/i.test(out)) {
    return 'Parseable runs a query only on a log stream: name one in FROM (a SELECT without FROM, such as SELECT 1, is not run)';
  }
  if (/only supports a single SQL statement/i.test(out)) return 'Parseable runs one statement at a time';
  const parser = /^ParserError\("(.*)"\)$/.exec(out);
  if (parser) return parser[1];
  if (/^Error while parsing provided time range/i.test(out)) return `${out}. Check the -- range: line or the connection's time window.`;
  return out;
};

const checkStatus = (response, json) => {
  const text = cleanError(json.raw !== undefined ? json.raw : json.message || json.error || '');
  if (response.status === 401) {
    throw Object.assign(new Error('Parseable asks for a user name and password (HTTP 401)'), { auth: true });
  }
  if (response.status === 403) {
    throw Object.assign(
      new Error('Parseable refused the request (HTTP 403): the user name or password is wrong, or the user may not do this'),
      { status: 403 },
    );
  }
  if (response.status >= 400) {
    throw Object.assign(new Error(text ? text.slice(0, 1000) : `Parseable answered HTTP ${response.status}`), {
      status: response.status,
    });
  }
};

// One request, answered as parsed JSON (or { raw }).
const call = async (conn, method, path, { body, signal } = {}) => {
  const headers = {};
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    headers['Content-Length'] = Buffer.byteLength(body);
  }
  const response = await send(requestOptions(conn, method, path, headers), body, signal);
  const json = parseBody(response);
  checkStatus(response, json);
  return json;
};

// ------------------------------------------------------------- results

// A value for the grid: whole numbers that fit stay numbers, bigger ones
// (sent as text by parseJson) stay text, timestamps stay the text Parseable
// sent, lists and objects become JSON text.
const toCell = (value) => {
  if (value === null || value === undefined) return null;
  if (typeof value === 'object') return JSON.stringify(value);
  return value;
};

// A type label for a value, when no log stream schema names the column.
const jsType = (value) => {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isInteger(value) ? 'Int64' : 'Float64';
  if (typeof value === 'boolean') return 'Boolean';
  if (Array.isArray(value)) return 'List';
  if (typeof value === 'object') return 'Struct';
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z?$/.test(value)) return 'Timestamp';
  return 'Utf8';
};

// An Arrow type as Parseable's schema gives it: "Utf8", "Float64",
// { "Timestamp": ["Millisecond", null] }, { "List": { "data_type": ... } }.
const typeLabel = (type) => {
  if (type == null) return '';
  if (typeof type === 'string') return type;
  if (typeof type !== 'object') return String(type);
  const [name, inner] = Object.entries(type)[0] || [];
  if (!name) return '';
  if (Array.isArray(inner)) return `${name}(${inner.filter((part) => part != null).map((part) => (typeof part === 'object' ? typeLabel(part) : part)).join(', ')})`;
  if (inner && typeof inner === 'object' && inner.data_type !== undefined) return `${name}(${typeLabel(inner.data_type)})`;
  if (inner && typeof inner === 'object') return `${name}(${typeLabel(inner)})`;
  return inner == null ? name : `${name}(${inner})`;
};

// Rows given as objects: the columns are `names` (the order Parseable
// gives), then any other key. `types` names the type of a column a log
// stream's schema knows.
const objectTable = (objects, { names: given = [], types = {} } = {}) => {
  const names = [...given];
  const seen = new Map();
  objects.forEach((object) => {
    Object.entries(object).forEach(([key, value]) => {
      if (!names.includes(key)) names.push(key);
      if (!seen.get(key) && value !== null && value !== undefined) seen.set(key, jsType(value));
    });
  });
  return {
    fields: names.map((name) => ({ name, type: types[name.toLowerCase()] || seen.get(name) || '' })),
    data: objects.map((object) => Object.fromEntries(names.map((name) => [name, toCell(object[name])]))),
  };
};

// Any answer of a request as a grid.
const answerTable = (json) => {
  if (Array.isArray(json)) {
    return objectTable(json.map((item) => (item && typeof item === 'object' && !Array.isArray(item) ? item : { value: item })));
  }
  if (json && Array.isArray(json.records)) return objectTable(json.records, { names: json.fields || [] });
  // A schema: its fields, with their types.
  if (json && Array.isArray(json.fields) && json.fields.every((field) => field && typeof field === 'object')) {
    return objectTable(json.fields.map((field) => ({ name: field.name, data_type: typeLabel(field.data_type), nullable: field.nullable })));
  }
  if (json && json.raw !== undefined) return objectTable([{ response: json.raw }]);
  return objectTable([json || {}]);
};

// ----------------------------------------------------- the SQL statements

// Steps over a string, quoted name or comment at `i`; answers where it ends,
// or -1 when `i` starts none of them.
const skipQuoted = (sql, i) => {
  const c = sql[i];
  if (c === '-' && sql[i + 1] === '-') {
    const end = sql.indexOf('\n', i);
    return end < 0 ? sql.length : end;
  }
  if (c === '/' && sql[i + 1] === '*') {
    const end = sql.indexOf('*/', i + 2);
    return end < 0 ? sql.length : end + 2;
  }
  if (c === "'" || c === '"') {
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
    return j + 1;
  }
  return -1;
};

// The statements of a run: Parseable takes one per request.
// Strings, quoted names and comments are not split.
function splitStatements(sql) {
  const statements = [];
  let start = 0;
  let i = 0;
  while (i < sql.length) {
    const skipped = skipQuoted(sql, i);
    if (skipped >= 0) {
      i = skipped;
    } else if (sql[i] === ';') {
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

// The words of `sql` outside parentheses, strings and comments, upper case.
function topLevelWords(sql) {
  const words = [];
  let depth = 0;
  let i = 0;
  while (i < sql.length) {
    const skipped = skipQuoted(sql, i);
    const c = sql[i];
    if (skipped >= 0) {
      i = skipped;
    } else if (c === '(') {
      depth += 1;
      i += 1;
    } else if (c === ')') {
      depth -= 1;
      i += 1;
    } else if (/[A-Za-z_]/.test(c)) {
      let j = i;
      while (j < sql.length && /[A-Za-z0-9_]/.test(sql[j])) j += 1;
      if (depth === 0) words.push(sql.slice(i, j).toUpperCase());
      i = j;
    } else {
      i += 1;
    }
  }
  return words;
}

// A SELECT (or WITH ... SELECT) without LIMIT gets one, so Parseable does
// not send a whole log stream; the new line keeps a trailing comment from
// swallowing it.
const withLimit = (statement, cap = MAX_ROWS) => {
  const words = topLevelWords(statement);
  if ((words[0] === 'SELECT' || words[0] === 'WITH') && !words.includes('LIMIT') && !words.includes('FETCH')) {
    return `${statement}\nLIMIT ${cap}`;
  }
  return statement;
};

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a cell with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// DataFusion runs the subquery but drops its ORDER BY (seen on Parseable
// 2.3), so the cell is unwrapped: a SELECT without LIMIT gets `LIMIT n`, and
// anything else is cut to n rows as it is read.

const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;

// { sql, cap }: the statement to run, and the most rows to show.
function studioPaging(sql) {
  if (typeof sql !== 'string') return { sql, cap: null };
  const wrapped = ROW_CAP_WRAPPER.exec(sql);
  if (!wrapped) return { sql, cap: null };
  return { sql: wrapped[1].replace(/[\s;]+$/, ''), cap: Number(wrapped[2]) };
}

// The log streams a statement reads (after FROM or JOIN), as written
// without quotes or a schema, lower case unless quoted.
const streamsOf = (sql) => {
  const bare = String(sql || '')
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/'(?:[^']|'')*'/g, "''");
  const names = [];
  const pattern = /\b(?:FROM|JOIN)\s+((?:(?:"(?:[^"]|"")+"|[A-Za-z_][A-Za-z0-9_]*)\s*\.\s*)*)("(?:[^"]|"")+"|[A-Za-z_][A-Za-z0-9_]*)/gi;
  let match = pattern.exec(bare);
  while (match) {
    const raw = match[2];
    const name = raw.startsWith('"') ? raw.slice(1, -1).replace(/""/g, '"') : raw.toLowerCase();
    if (!names.includes(name)) names.push(name);
    match = pattern.exec(bare);
  }
  return names;
};

// ------------------------------------------------ requests (/api/v1/...)

const METHOD_LINE = /^\s*(GET|POST|PUT|DELETE)\s+(\/\S.*?)\s*$/i;
const COMMENT_LINE = /^\s*(#|\/\/)/;

// Is the text a request (its first line that is not blank or a comment is
// a method and a path)?
function isRequest(text) {
  const first = String(text || '')
    .split('\n')
    .find((line) => line.trim() && !COMMENT_LINE.test(line) && !/^\s*--/.test(line));
  return Boolean(first && METHOD_LINE.test(first));
}

// The API path: /logstream becomes /api/v1/logstream.
const apiPath = (path) => {
  const out = (path.startsWith('/') ? path : `/${path}`).replace(/[^\x21-\x7e]/g, (c) => encodeURIComponent(c));
  return out.startsWith('/api/') ? out : `/api/v1${out}`;
};

// The requests of a run, each { method, path, body }. A body is JSON.
function parseRequests(text) {
  const requests = [];
  let current = null;
  const finish = () => {
    if (!current) return;
    const raw = current.lines.filter((line) => !COMMENT_LINE.test(line)).join('\n').trim();
    const request = { method: current.method, path: apiPath(current.path), body: undefined };
    if (raw) {
      try {
        JSON.parse(raw);
      } catch (error) {
        throw new Error(`The body of ${current.method} ${current.path} is not JSON: ${error.message}`);
      }
      // Sent as written, so big numbers keep their digits.
      request.body = raw;
    }
    requests.push(request);
    current = null;
  };
  String(text || '')
    .split('\n')
    .forEach((line) => {
      const method = METHOD_LINE.exec(line);
      if (method) {
        finish();
        current = { method: method[1].toUpperCase(), path: method[2], lines: [] };
      } else if (current) {
        current.lines.push(line);
      } else if (line.trim() && !COMMENT_LINE.test(line) && !/^\s*--/.test(line)) {
        throw new Error('A request starts with a method line, such as GET /api/v1/logstream');
      }
    });
  finish();
  return requests;
}

const refusal = (method, path) =>
  new Error(
    `${method} ${path} is not run from Studio. It runs reads (GET under /api/v1, and POST /api/v1/query), ` +
      'and these writes on one log stream named in full: PUT /api/v1/logstream/<name> (create), POST /api/v1/logstream/<name> ' +
      '(send events as JSON) and DELETE /api/v1/logstream/<name>. Use the Parseable console or curl for the rest.',
  );

// One log stream named in full: letters, digits, _ and -.
const namedStream = (method, path, name) => {
  if (!name || !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(name)) {
    throw new Error(`${method} ${path} names "${name || ''}": Studio runs writes only on one log stream named in full.`);
  }
};

// Throws when a request is not one that Studio runs.
function checkRequest(method, path) {
  const [bare] = path.split('?');
  const segments = bare.replace(/^\/+/, '').replace(/\/+$/, '').split('/').filter(Boolean);
  let decoded;
  try {
    decoded = segments.map((s) => decodeURIComponent(s));
  } catch {
    throw refusal(method, path);
  }
  if (decoded[0] !== 'api' || decoded[1] !== 'v1' || decoded.some((s) => s === '..' || s === '.')) throw refusal(method, path);
  const rest = decoded.slice(2);
  if (method === 'GET') return;
  if (method === 'POST' && rest.length === 1 && rest[0] === 'query') return;
  if (rest.length === 2 && rest[0] === 'logstream' && ['PUT', 'POST', 'DELETE'].includes(method)) {
    namedStream(method, path, rest[1]);
    return;
  }
  throw refusal(method, path);
}

// ---------------------------------------------------------- running them

// The column types of the log streams a statement reads, by lower-case
// name. Empty when a schema cannot be read.
const columnTypes = async (conn, statement, signal) => {
  const types = {};
  for (const stream of streamsOf(statement)) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const json = await call(conn, 'GET', `/api/v1/logstream/${encodeURIComponent(stream)}/schema`, { signal });
      (json.fields || []).forEach((field) => {
        const key = String(field.name).toLowerCase();
        if (!types[key]) types[key] = typeLabel(field.data_type);
      });
    } catch (error) {
      if (error && error.cancelled) throw error;
      // Not a stream (a CTE name), or no right to read its schema.
    }
  }
  return types;
};

// One SQL statement through /api/v1/query, in the given time range.
const runSql = async (conn, statement, range, { signal, cap } = {}) => {
  const json = await call(conn, 'POST', '/api/v1/query?fields=true', {
    body: JSON.stringify({ query: withLimit(statement, Math.min(cap || MAX_ROWS, MAX_ROWS)), startTime: range.startTime, endTime: range.endTime }),
    signal,
  });
  const records = Array.isArray(json) ? json : json.records || [];
  const names = Array.isArray(json.fields) ? json.fields.map(String) : [];
  const types = await columnTypes(conn, statement, signal);
  return objectTable(records.slice(0, MAX_ROWS), { names, types });
};

// A POST /api/v1/query body without a time range gets the run's range.
const withRange = (request, range) => {
  if (request.method !== 'POST' || !/^\/api\/v1\/query(\?|$)/.test(request.path)) return request.body;
  const body = request.body ? JSON.parse(request.body) : {};
  if (body && typeof body === 'object' && !Array.isArray(body)) {
    if (body.startTime === undefined && body.endTime === undefined) {
      return JSON.stringify({ ...body, startTime: range.startTime, endTime: range.endTime });
    }
  }
  return request.body;
};

const runRequest = async (conn, request, range, { signal }) => {
  checkRequest(request.method, request.path);
  const json = await call(conn, request.method, request.path, { body: withRange(request, range), signal });
  return answerTable(json);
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
  if (!trimmed(conn.username)) throw new Error('User is required');
  if (conn.timeRange && !TIME_RANGES.includes(trimmed(conn.timeRange))) {
    throw new Error(`Time window must be one of ${TIME_RANGES.join(', ')}`);
  }
};

// Errors in words a user can act on.
const messageOf = (error) => {
  if (!error) return 'Unknown error';
  if (error.code === 'ECONNREFUSED') {
    return `Nothing answers at ${error.address || 'the host'}:${error.port || ''}. Is Parseable running on this port?`;
  }
  if (error.code === 'ENOTFOUND') return `The host ${error.hostname || error.address || ''} was not found`;
  if (error.code === 'ETIMEDOUT') return `Could not reach ${error.address || 'the host'}:${error.port || ''} within 30 seconds`;
  if (/wrong version number/i.test(error.message || '')) {
    return 'The server does not answer HTTPS on this port. Is "Use HTTPS" set to match the server?';
  }
  if (error.code === 'ECONNRESET' || error.code === 'EPROTO' || error.code === 'HPE_INVALID_CONSTANT') {
    return `${String(error.message || error.code).trim().replace(/[.:]+$/, '')}. Is "Use HTTPS" set to match the server?`;
  }
  if (/self[- ]signed|unable to verify|certificate/i.test(error.message || '')) {
    return `${error.message}. For a server with its own certificate, tick "Trust the server certificate".`;
  }
  return error.message || String(error);
};

// The server's facts: { version, mode }. Throws when the base path does
// not answer as Parseable.
const serverInfo = async (conn) => {
  let json;
  try {
    json = await call(conn, 'GET', '/api/v1/about');
  } catch (error) {
    if (error && error.status === 404) {
      throw new Error(`Nothing answers as Parseable at ${basePathOf(conn)}/api/v1/about (HTTP 404). Is the base path right?`);
    }
    throw error;
  }
  if (!json || !json.version || json.deploymentId === undefined) {
    throw new Error(`This server does not answer as Parseable at ${basePathOf(conn)}/api/v1/about`);
  }
  return { version: String(json.version), mode: String(json.mode || '') };
};

// The log streams the user can see, sorted.
const listStreams = async (conn) => {
  const json = await call(conn, 'GET', '/api/v1/logstream');
  const names = (Array.isArray(json) ? json : []).map((item) => (item && typeof item === 'object' ? item.name : item)).filter(Boolean);
  return Array.from(new Set(names.map(String))).sort((a, b) => a.localeCompare(b));
};

// The test asks /api/v1/about (with the sign-in) that the server is
// Parseable, then lists the log streams. Parseable runs no SQL without a
// log stream, so there is no SELECT 1.
const test = async (conn) => {
  await validate(conn);
  try {
    await serverInfo(conn);
    await listStreams(conn);
    return true;
  } catch (error) {
    throw new Error(messageOf(error));
  }
};

// Stop drops the request (the grid is free at once). Parseable has no way
// to stop a running query: the server finishes the work.
const query = async (conn, studioSql, ctx) => {
  const controller = new AbortController();
  let cancelled = false;
  if (ctx && ctx.onCancelable) {
    ctx.onCancelable(async () => {
      cancelled = true;
      controller.abort();
    });
  }
  try {
    const paged = studioPaging(studioSql);
    const { range, text } = rangeOf(conn, paged.sql);
    let table = null;
    if (isRequest(text)) {
      for (const request of parseRequests(text)) {
        if (cancelled) break;
        // eslint-disable-next-line no-await-in-loop
        table = await runRequest(conn, request, range, { signal: controller.signal });
      }
    } else {
      const statements = splitStatements(text);
      if (!statements.length) return { success: true, data: [], fields: [], rowCount: 0 };
      for (const statement of statements) {
        if (cancelled) break;
        // eslint-disable-next-line no-await-in-loop
        table = await runSql(conn, statement, range, { signal: controller.signal, cap: paged.cap });
      }
    }
    if (cancelled) return { success: false, error: 'Query cancelled' };
    if (!table) return { success: true, data: [], fields: [], rowCount: 0 };
    const cap = Math.min(paged.cap || MAX_ROWS, MAX_ROWS);
    if (table.data.length > cap) table.data = table.data.slice(0, cap);
    return { success: true, data: table.data, fields: table.fields, rowCount: table.data.length };
  } catch (error) {
    if (cancelled || (error && error.cancelled)) return { success: false, error: 'Query cancelled' };
    return { success: false, error: messageOf(error) };
  }
};

// ------------------------------------------------------------ Data tree

const toStudioColumns = (fields) =>
  fields.map((field, index) => ({
    name: String(field.name),
    typeName: typeLabel(field.data_type),
    ordinalPosition: index + 1,
    primaryKeySequenceId: 0,
    columnDisplaySize: 0,
    scale: 0,
    precision: 0,
    columnProperties: [],
    autoincrement: false,
    primaryKey: false,
    nullable: field.nullable !== false,
    foreignKeys: [],
  }));

// The log streams as tables under `public`, with the fields of their
// schema (p_timestamp, the time every event gets, among them). A stream
// that has no events yet has no fields.
const extractSchema = async (conn) => {
  try {
    const tables = [];
    for (const name of await listStreams(conn)) {
      let columns = [];
      try {
        // eslint-disable-next-line no-await-in-loop
        const json = await call(conn, 'GET', `/api/v1/logstream/${encodeURIComponent(name)}/schema`);
        columns = toStudioColumns(json.fields || []);
      } catch {
        columns = [];
      }
      tables.push({ name, type: 'TABLE', schema: SCHEMA, columns });
    }
    return { tables };
  } catch (error) {
    throw new Error(messageOf(error));
  }
};

const sameTarget = (a, b) =>
  hostOf(a).toLowerCase() === hostOf(b).toLowerCase() &&
  portOf(a) === portOf(b) &&
  isSecure(a) === isSecure(b) &&
  basePathOf(a) === basePathOf(b);

const nameHint = (conn) => hostOf(conn).split('.')[0] || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to Parseable, a log analytics database, through its SQL API (Apache DataFusion SQL, close to PostgreSQL). ' +
  'Log streams are the tables (SELECT level, message FROM app_logs, or public.app_logs). Quote names with "double quotes"; ' +
  'unquoted names fold to lower case, so a stream or field with capitals or a hyphen needs quotes ("Web-Logs"). ' +
  'Every event has p_timestamp (the time Parseable received it, UTC); sort or bucket by it: ' +
  "date_trunc('hour', p_timestamp), ORDER BY p_timestamp DESC. " +
  'Every query runs in a time range: the connection\'s time window (7 days unless set otherwise). To change it for one run, ' +
  'put a line such as -- range: 30d, -- range: all or -- range: 2026-12-01 to 2026-12-08 before the statement. ' +
  'A query must read a log stream: SELECT 1 without FROM is not run. One statement per run; there is no information_schema and no ' +
  'INSERT, UPDATE or CREATE TABLE. Numbers sent as JSON are usually Float64. Always add LIMIT n. ' +
  'COUNT(*) may leave out events of the last minute or so; COUNT(field) counts them. ' +
  'Use DataFusion functions: regexp_like, regexp_match, strpos, lower, approx_percentile_cont(x, 0.95), date_bin.';

exports.activate = (api) => {
  // From here on Studio can save, test and query Parseable connections and
  // show their log streams. There is no dbt adapter, so there is no dbt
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
    dispose: () => {},
  });
  // The form's log stream list. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('parseable:list-streams', async (_event, conn) => {
    try {
      await validate(conn || {});
      return { ok: true, items: await listStreams(conn || {}) };
    } catch (error) {
      return { ok: false, error: messageOf(error) };
    }
  });
  api.log.info('Parseable connections are available');
};

exports.deactivate = () => {};

// For the extension's own tests.
exports.internals = {
  descriptor,
  validate,
  test,
  query,
  extractSchema,
  listStreams,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  cleanError,
  parseJson,
  typeLabel,
  answerTable,
  splitStatements,
  withLimit,
  studioPaging,
  streamsOf,
  rangeOf,
  windowRange,
  instantOf,
  isRequest,
  parseRequests,
  checkRequest,
  requestOptions,
  basePathOf,
  timeRangeOf,
  hooks,
  MAX_ROWS,
  TIME_RANGES,
  DEFAULT_TIME_RANGE,
  setTransport: (fake) => {
    transport = fake;
  },
};
