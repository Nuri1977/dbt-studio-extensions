// Main-process half of the OpenObserve extension: how Studio reaches an
// OpenObserve server (the single binary, the Docker image or a cluster),
// the observability store for logs, metrics and traces.
//
// Everything goes over OpenObserve's HTTP API with Node's own http and https
// modules, so the extension has no driver to bundle and installs as it is.
// A statement in the SQL Editor is one of
//   - OpenObserve SQL (Apache DataFusion): POST /api/<org>/_search with the
//     statement, a time range and a row count; the hits become rows.
//   - a request in the form `POST /<stream>/_json` (a method line, then an
//     optional JSON body), relative to /api/<org>: the stream list, a
//     stream's schema, sending JSON records to a logs stream or to metrics,
//     and deleting one stream named in full (see checkRequest).
//
// Every search in OpenObserve covers a time range. The connection keeps a
// time window (the last 24 hours unless set otherwise), and a statement can
// name its own in a comment:
//   -- time_range: 7d
//   -- time_range: all
//   -- time_range: 2026-12-01 .. 2026-12-17T12:00:00Z
//
// A saved connection looks like:
//   { type: 'openobserve', name, host, port, basePath, https,
//     trustServerCertificate, organization, username, password, timeWindow,
//     queryTimeout, timestampAsDate }
//
// OpenObserve always asks for a sign-in: the e-mail and password of a user,
// or of a service account and its token, sent as `Authorization: Basic`.
//
// There is no dbt adapter for OpenObserve, so the extension offers no dbt
// profile, and no JDBC driver, so it gives the Rosetta CLI no URL.

const http = require('node:http');
const https = require('node:https');
const net = require('node:net');

const DEFAULT_PORT = 5080;
const DEFAULT_ORG = 'default';
const CONNECT_TIMEOUT_MS = 30000;
// The most rows a result shows (the search's `size`).
const MAX_ROWS = 10000;
const USER_AGENT = 'rosetta-dbt-studio-openobserve/0.1.0';
// The stream types the Data tree shows; each is a schema there, and
// OpenObserve SQL takes it as a prefix (FROM metrics.cpu_usage).
const STREAM_TYPES = ['logs', 'metrics', 'traces'];
// Where an unqualified stream name is looked for after logs.
const OTHER_TYPES = ['metrics', 'traces', 'enrichment_tables', 'metadata'];
const MINUTE = 60 * 1000 * 1000;
// The time windows of the form, in microseconds. `all` starts at the epoch.
const TIME_WINDOWS = {
  '15m': 15 * MINUTE,
  '1h': 60 * MINUTE,
  '6h': 6 * 60 * MINUTE,
  '24h': 24 * 60 * MINUTE,
  '7d': 7 * 24 * 60 * MINUTE,
  '30d': 30 * 24 * 60 * MINUTE,
  '90d': 90 * 24 * 60 * MINUTE,
  '365d': 365 * 24 * 60 * MINUTE,
  all: null,
};
const DEFAULT_WINDOW = '24h';
const UNIT_MICROS = { m: MINUTE, min: MINUTE, h: 60 * MINUTE, d: 24 * 60 * MINUTE, w: 7 * 24 * 60 * MINUTE };

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'openobserve',
  displayName: 'OpenObserve',
  aliases: ['openobserve', 'o2', 'zincobserve'],
  // No dbt adapter exists for OpenObserve.
  capabilities: { dbt: false },
  // OpenObserve SQL (Apache DataFusion): "double" quoted names, which keep
  // their case; LIMIT n.
  sql: { rules: { quote: 'double', folding: 'none', limit: 'limit' } },
  lineageDialect: 'postgres',
};

const trimmed = (value) => (value == null ? '' : String(value).trim());
const isSecure = (conn) => conn.https === true;
const hostOf = (conn) => trimmed(conn.host).replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const orgOf = (conn) => trimmed(conn.organization) || DEFAULT_ORG;
const windowOf = (conn) => (Object.prototype.hasOwnProperty.call(TIME_WINDOWS, conn.timeWindow) ? conn.timeWindow : DEFAULT_WINDOW);
const timeoutOf = (conn) => {
  const seconds = Number(conn.queryTimeout);
  return Number.isInteger(seconds) && seconds > 0 ? seconds : 0;
};
// The path OpenObserve answers under: empty, unless it runs with
// ZO_BASE_URI or behind a proxy under another path.
const basePathOf = (conn) => {
  const path = trimmed(conn.basePath);
  if (!path) return '';
  const clean = `/${path.replace(/^\/+/, '').replace(/\/+$/, '')}`;
  return clean === '/' ? '' : clean;
};
const apiPath = (conn, rest) => `/api/${encodeURIComponent(orgOf(conn))}${rest}`;

// Kept by tests to stand in for the clock.
const hooks = {
  nowMicros: () => Date.now() * 1000,
};

// --------------------------------------------------------- the transport

const cancelledError = () => Object.assign(new Error('Query cancelled'), { cancelled: true });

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
    // Only reaching the server has a time limit; a search may run as long as
    // it needs (Stop drops it, and the query timeout ends it on the server).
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
    const onAbort = () => request.destroy(cancelledError());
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

// `path` starts at the server's root: '/api/default/_search?type=logs'.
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
// (an Int64 or UInt64 past 2^53, such as a span's start_time in
// nanoseconds) come back as their text, so no digit is lost.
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

// The words OpenObserve gave for an error, without the "Error# " and
// "SQL error: ParserError(...)" wrappers, and with its hint (the valid
// fields of a stream).
const errorText = (json) => {
  if (!json) return '';
  let message = typeof json.message === 'string' ? json.message : typeof json.error === 'string' ? json.error : '';
  if (!message && json.raw) message = String(json.raw).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
  message = message
    .replace(/^Error#\s*/, '')
    .replace(/^SQL error:\s*/, '')
    .replace(/^(?:ParserError|TokenizerError)\("([\s\S]*)"\)$/, '$1')
    .replace(/\\"/g, '"')
    .trim();
  const detail = trimmed(json.error_detail);
  if (detail && !message.includes(detail) && !/^flight->search:/.test(detail)) message = `${message}: ${detail}`;
  if (trimmed(json.hint)) message = `${message} (${trimmed(json.hint)})`;
  return message;
};

const checkStatus = (conn, response, json) => {
  if (response.status === 401) {
    throw Object.assign(new Error('The sign-in was not accepted: check the e-mail and password (or the service account token)'), {
      auth: true,
    });
  }
  if (response.status === 403) {
    const text = errorText(json);
    throw Object.assign(new Error(`The user may not do this${text ? `: ${text}` : ' (OpenObserve answered 403 Forbidden)'}`), {
      status: 403,
    });
  }
  const failed = response.status >= 400 || (json && typeof json.code === 'number' && json.code >= 400 && json.message);
  if (failed) {
    const text = errorText(json) || `OpenObserve answered HTTP ${response.status}`;
    if (/^Organization not found$/i.test(text)) {
      throw Object.assign(new Error(`OpenObserve answered "Organization not found" for ${orgOf(conn)}`), {
        status: response.status,
        noOrg: true,
      });
    }
    throw Object.assign(new Error(text), { status: response.status, code: json && json.code });
  }
};

// One request, answered as parsed JSON. `path` starts at the root.
const call = async (conn, method, path, { body, signal } = {}) => {
  const headers = {};
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    headers['Content-Length'] = Buffer.byteLength(body);
  }
  const response = await send(requestOptions(conn, method, path, headers), body, signal);
  const json = parseBody(response);
  checkStatus(conn, response, json);
  return json;
};

// ------------------------------------------------------------- results

// A value for the grid: whole numbers that fit stay numbers, bigger ones
// (sent as text by parseJson) stay text, objects become JSON text.
const toCell = (value) => {
  if (value === null || value === undefined) return null;
  if (typeof value === 'object') return JSON.stringify(value);
  return value;
};

// A type label for a value, when no stream schema names the column.
const jsType = (value) => {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isInteger(value) ? 'Int64' : 'Float64';
  if (typeof value === 'boolean') return 'Boolean';
  if (typeof value === 'string' && /^-?\d{16,}$/.test(value)) return 'Int64';
  if (typeof value === 'object') return 'Utf8';
  return 'Utf8';
};

// OpenObserve's _timestamp, microseconds since the epoch, as
// 2026-12-17T08:22:26.972371Z.
const microsToIso = (micros) => {
  const whole = BigInt(micros);
  const millis = whole / 1000n;
  const date = new Date(Number(millis));
  if (Number.isNaN(date.getTime())) return String(micros);
  const fraction = String(((whole % 1000000n) + 1000000n) % 1000000n).padStart(6, '0');
  return `${date.toISOString().slice(0, 19)}.${fraction}Z`;
};

// Rows given as objects: the columns are every key, in order of appearance,
// after `leading` (the projections, when known).
const objectTable = (objects, { leading = [], types = {}, timestampAsDate = true } = {}) => {
  const names = [...leading];
  const seen = new Map();
  objects.forEach((object) => {
    Object.entries(object).forEach(([key, value]) => {
      if (!names.includes(key)) names.push(key);
      if (!seen.get(key) && value !== null && value !== undefined) seen.set(key, jsType(value));
    });
  });
  const asDate = (name) =>
    timestampAsDate && name === '_timestamp' && objects.every((o) => o[name] == null || /^\d+$/.test(String(o[name])));
  return {
    fields: names.map((name) => ({ name, type: asDate(name) ? 'Timestamp' : types[name] || seen.get(name) || '' })),
    data: objects.map((object) =>
      Object.fromEntries(
        names.map((name) => [name, asDate(name) && object[name] != null ? microsToIso(object[name]) : toCell(object[name])]),
      ),
    ),
  };
};

// ------------------------------------------------- statements and ranges

// The statements of a run: a search takes one statement.
// Strings, quoted names and comments are not split.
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
    } else if (c === ';') {
      statements.push(sql.slice(start, i));
      start = i + 1;
      i += 1;
    } else {
      i += 1;
    }
  }
  statements.push(sql.slice(start));
  const hasCode = (piece) =>
    piece
      .replace(/--[^\n]*/g, '')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .trim().length > 0;
  // A statement made only of a time_range comment sets the range of the
  // statements after it.
  return statements.map((s) => s.trim()).filter((s) => hasCode(s) || TIME_RANGE_LINE.test(s));
}

const TIME_RANGE_LINE = /^[ \t]*--[ \t]*time_range[ \t]*:[ \t]*(.*?)[ \t]*$/im;

// A date and time as microseconds: 2026-12-01, 2026-12-01 08:00,
// 2026-12-01T08:00:00Z, 2026-12-01T08:00:00+01:00. Without a zone it is UTC.
const parseMoment = (text) => {
  const value = trimmed(text);
  if (/^\d+$/.test(value)) {
    // Microseconds, as OpenObserve writes them.
    return Number(value);
  }
  const match = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?))?\s*(Z|[+-]\d{2}:?\d{2})?$/i.exec(value);
  if (!match) return NaN;
  const iso = `${match[1]}T${match[2] || '00:00'}${match[2] && match[2].length === 5 ? ':00' : ''}${match[3] || 'Z'}`;
  const millis = Date.parse(iso);
  return Number.isNaN(millis) ? NaN : millis * 1000;
};

// The range a time_range value names: { start, end, label } in
// microseconds. Throws for a value it does not understand.
const parseTimeRange = (value, now) => {
  const text = trimmed(value).toLowerCase();
  if (text === 'all') return { start: 1, end: now, label: 'all time' };
  const relative = /^(?:last\s+)?(\d+)\s*(m|min|h|d|w)$/.exec(text);
  if (relative) {
    const span = Number(relative[1]) * UNIT_MICROS[relative[2]];
    if (!span) throw new Error(`time_range: ${value} is an empty range`);
    return { start: Math.max(1, now - span), end: now, label: `the last ${relative[1]}${relative[2]}` };
  }
  const pair = /^(.+?)\s*(?:\.\.|\bto\b)\s*(.+)$/i.exec(trimmed(value));
  if (pair) {
    const start = parseMoment(pair[1]);
    const end = parseMoment(pair[2]);
    if (Number.isNaN(start) || Number.isNaN(end)) {
      throw new Error(`time_range: ${value} has a date that is not understood (use 2026-12-01 or 2026-12-01T08:00:00Z)`);
    }
    if (end <= start) throw new Error(`time_range: ${value} ends before it starts`);
    return { start, end, label: `${trimmed(pair[1])} to ${trimmed(pair[2])}` };
  }
  throw new Error(
    `time_range: ${value} is not understood. Use a span (15m, 6h, 7d, 4w), all, or two dates: 2026-12-01 .. 2026-12-17`,
  );
};

// The connection's own window.
const windowRange = (conn, now) => {
  const key = windowOf(conn);
  const span = TIME_WINDOWS[key];
  return span == null ? { start: 1, end: now, label: 'all time' } : { start: Math.max(1, now - span), end: now, label: `the last ${key}` };
};

// The range a statement names in a time_range comment, or null.
const statementRange = (statement, now) => {
  const match = TIME_RANGE_LINE.exec(statement);
  return match ? parseTimeRange(match[1], now) : null;
};

// The select list of a statement's outer query (the text between its
// SELECT and FROM at the top level), with strings and comments blanked, or
// null when there is none.
const selectListOf = (sql) => {
  const text = String(sql || '');
  let depth = 0;
  let start = -1;
  let blanked = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '-' && text[i + 1] === '-') {
      const end = text.indexOf('\n', i);
      const stop = end < 0 ? text.length : end;
      blanked += ' '.repeat(stop - i);
      i = stop;
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      const stop = end < 0 ? text.length : end + 2;
      blanked += ' '.repeat(stop - i);
      i = stop;
    } else if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < text.length) {
        if (text[j] === c) {
          if (text[j + 1] === c) {
            j += 2;
            continue;
          }
          break;
        }
        j += 1;
      }
      // A quoted name stays (it may be "_timestamp"); a string does not.
      blanked += c === '"' ? text.slice(i, j + 1) : `'${' '.repeat(Math.max(0, j - i - 1))}'`;
      i = j + 1;
    } else if (/[A-Za-z_]/.test(c)) {
      let j = i;
      while (j < text.length && /[A-Za-z0-9_]/.test(text[j])) j += 1;
      const word = text.slice(i, j).toUpperCase();
      if (depth === 0 && word === 'SELECT' && start < 0) start = blanked.length + (j - i);
      else if (depth === 0 && word === 'FROM' && start >= 0) return blanked.slice(start);
      blanked += text.slice(i, j);
      i = j;
    } else {
      if (c === '(') depth += 1;
      if (c === ')') depth -= 1;
      blanked += c;
      i += 1;
    }
  }
  return start >= 0 ? blanked.slice(start) : null;
};

// OpenObserve adds _timestamp to the rows of a query that does not
// aggregate. It stays only when the select list asks for it (* or
// _timestamp named).
const asksForTimestamp = (statement) => {
  const list = selectListOf(statement);
  return list === null || /(^|,)\s*("?[A-Za-z0-9_]+"?\s*\.\s*)?\*\s*(,|$)/.test(list) || /(^|[^A-Za-z0-9_])"?_timestamp"?($|[^A-Za-z0-9_])/i.test(list);
};

// The streams a statement reads (FROM and JOIN), as { type, name }; type is
// null for a name without a stream type in front.
const streamsOf = (sql) => {
  const bare = String(sql || '')
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/'(?:[^']|'')*'/g, "''");
  const part = '(?:"((?:[^"]|"")+)"|([A-Za-z_][A-Za-z0-9_-]*))';
  const pattern = new RegExp(`\\b(?:FROM|JOIN)\\s+${part}(?:\\s*\\.\\s*${part})?`, 'gi');
  const found = [];
  let match = pattern.exec(bare);
  while (match) {
    const first = (match[1] || '').replace(/""/g, '"') || match[2];
    const second = (match[3] || '').replace(/""/g, '"') || match[4];
    const entry = second ? { type: first.toLowerCase(), name: second } : { type: null, name: first };
    if (!found.some((f) => f.type === entry.type && f.name === entry.name)) found.push(entry);
    match = pattern.exec(bare);
  }
  return found;
};

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a cell with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// The cell is unwrapped and the cap becomes the search's row count, so a
// request in a cell runs too, and an inner ORDER BY keeps its order.

const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;

// { sql, cap }: the statement to run, and the most rows to show.
function studioPaging(sql) {
  if (typeof sql !== 'string') return { sql, cap: null };
  const wrapped = ROW_CAP_WRAPPER.exec(sql);
  if (!wrapped) return { sql, cap: null };
  return { sql: wrapped[1].replace(/[\s;]+$/, ''), cap: Number(wrapped[2]) };
}

// ------------------------------------------------------------- the search

// A stream's fields, by name: { name: 'Utf8' }. Empty when the schema
// cannot be read.
const streamFieldTypes = async (conn, stream, type, signal) => {
  try {
    const json = await call(
      conn,
      'GET',
      apiPath(conn, `/streams/${encodeURIComponent(stream)}/schema?type=${encodeURIComponent(type)}`),
      { signal },
    );
    return new Map((json.schema || []).map((field) => [String(field.name), String(field.type || '')]));
  } catch {
    return new Map();
  }
};

// The type of a stream named without one: logs first, then the others.
const findStreamType = async (conn, name, signal) => {
  for (const type of OTHER_TYPES) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const json = await call(conn, 'GET', apiPath(conn, `/streams?type=${type}`), { signal });
      if ((json.list || []).some((stream) => stream.name === name)) return type;
    } catch (error) {
      if (error && error.cancelled) throw error;
    }
  }
  return null;
};

const searchBody = (conn, sql, range, size) => {
  const body = { query: { sql, start_time: range.start, end_time: range.end, from: 0, size } };
  const timeout = timeoutOf(conn);
  if (timeout) body.timeout = timeout;
  return JSON.stringify(body);
};

// One SQL statement through /_search. `type` is the stream type an
// unqualified stream name stands for (logs, unless the stream is only found
// under another type).
const runSql = async (conn, statement, { signal, cap, range }) => {
  const size = Math.min(cap || MAX_ROWS, MAX_ROWS);
  const streams = streamsOf(statement);
  let type = 'logs';
  const search = (streamType) =>
    call(conn, 'POST', apiPath(conn, `/_search?type=${streamType}`), { body: searchBody(conn, statement, range, size), signal });
  let json;
  try {
    json = await search(type);
  } catch (error) {
    const missing = /^Search stream not found:\s*(.+)$/.exec((error && error.message) || '');
    const unqualified = missing && streams.find((s) => !s.type && s.name === missing[1].trim());
    if (!unqualified) {
      if (missing) throw new Error(`There is no stream ${missing[1].trim()} in the organization ${orgOf(conn)}`);
      if (/timed out/i.test((error && error.message) || '') && timeoutOf(conn)) {
        throw new Error(`${error.message} (the connection's query timeout is ${timeoutOf(conn)} s)`);
      }
      throw error;
    }
    const found = await findStreamType(conn, unqualified.name, signal);
    if (!found) {
      throw new Error(`There is no stream ${unqualified.name} in the organization ${orgOf(conn)} (logs, metrics or traces)`);
    }
    type = found;
    json = await search(type);
  }
  let hits = Array.isArray(json.hits) ? json.hits : [];
  if (hits.length && !asksForTimestamp(statement)) {
    hits = hits.map((hit) => {
      if (!hit || !('_timestamp' in hit)) return hit;
      const { _timestamp: _added, ...rest } = hit;
      return rest;
    });
  }
  // Column names of an empty result, from the planner.
  let leading = [];
  if (!hits.length) {
    try {
      const schema = await call(conn, 'POST', apiPath(conn, `/result_schema?type=${type}`), {
        body: searchBody(conn, statement, range, size),
        signal,
      });
      leading = (schema.projections || []).map(String).filter((name) => name !== '_timestamp' || asksForTimestamp(statement));
    } catch (error) {
      if (error && error.cancelled) throw error;
    }
  }
  // Column types from the schemas of the streams read.
  const types = {};
  for (const stream of streams.slice(0, 4)) {
    // eslint-disable-next-line no-await-in-loop
    const fields = await streamFieldTypes(conn, stream.name, stream.type || type, signal);
    fields.forEach((fieldType, name) => {
      if (!types[name]) types[name] = fieldType;
    });
  }
  return objectTable(hits.slice(0, size), { leading, types, timestampAsDate: conn.timestampAsDate !== false });
};

// ------------------------------------------------ requests (ingest etc.)

// The path is the rest of the line; a query string may hold spaces.
const METHOD_LINE = /^\s*(GET|POST|DELETE)\s+(\/\S.*?)\s*$/i;
const COMMENT_LINE = /^\s*(#|\/\/)/;

// Is the text a request (its first line that is not blank or a comment is
// GET, POST or DELETE and a path)?
function isRequest(text) {
  const first = String(text || '')
    .split('\n')
    .find((line) => line.trim() && !COMMENT_LINE.test(line) && !/^\s*--/.test(line));
  return Boolean(first && METHOD_LINE.test(first));
}

// The path relative to /api/<org>: /api/default/streams -> /streams.
const relativePath = (path, org) => {
  let out = (path.startsWith('/') ? path : `/${path}`).replace(/[^\x21-\x7e]/g, (c) => encodeURIComponent(c));
  const prefix = `/api/${org}`;
  if (out === prefix || out.startsWith(`${prefix}/`) || out.startsWith(`${prefix}?`)) out = out.slice(prefix.length) || '/';
  return out;
};

// The requests of a run, each { method, path, body }. A body is JSON.
function parseRequests(text, org) {
  const requests = [];
  let current = null;
  const finish = () => {
    if (!current) return;
    const raw = current.lines.filter((line) => !COMMENT_LINE.test(line)).join('\n').trim();
    const request = { method: current.method, path: relativePath(current.path, org), body: undefined };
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
        throw new Error('A request starts with a method line, such as GET /streams?type=logs');
      }
    });
  finish();
  return requests;
}

const refusal = (method, path) =>
  new Error(
    `${method} ${path} is not run from Studio. It runs GET /streams and GET /streams/<stream>/schema, ` +
      'POST /<stream>/_json (records into a logs stream), POST /ingest/metrics/_json, and DELETE /streams/<stream> ' +
      'for one stream named in full. Use the OpenObserve UI or curl for the rest.',
  );

// One stream named in full: no list, no wildcard.
const namedStream = (method, path, name) => {
  if (!name || /[,*?\s/]/.test(name) || name.startsWith('.') || name.startsWith('-')) {
    throw new Error(`${method} ${path} names "${name || ''}": Studio runs writes only on one stream named in full.`);
  }
};

// Throws when a request is not one that Studio runs.
function checkRequest(method, path) {
  const [bare] = path.split('?');
  const segments = bare
    .replace(/^\/+/, '')
    .replace(/\/+$/, '')
    .split('/')
    .filter(Boolean)
    .map((s) => decodeURIComponent(s));
  if (method === 'GET' && segments[0] === 'streams' && segments.length === 1) return;
  if (method === 'GET' && segments[0] === 'streams' && segments.length === 3 && segments[2] === 'schema') return;
  if (method === 'POST' && segments.length === 3 && segments[0] === 'ingest' && segments[1] === 'metrics' && segments[2] === '_json') return;
  if (method === 'POST' && segments.length === 2 && segments[1] === '_json') {
    namedStream(method, path, segments[0]);
    return;
  }
  if (method === 'DELETE' && segments[0] === 'streams' && segments.length === 2) {
    namedStream(method, path, segments[1]);
    return;
  }
  throw refusal(method, path);
}

// An answer as rows: ingest status, stream lists, schemas, anything else
// as one row of its top-level keys.
const answerTable = (json) => {
  if (json && Array.isArray(json.status)) return objectTable(json.status, { timestampAsDate: false });
  if (json && Array.isArray(json.list)) {
    return objectTable(
      json.list.map((stream) => ({
        name: stream.name,
        stream_type: stream.stream_type,
        doc_num: stream.stats ? stream.stats.doc_num : null,
        storage_size_mb: stream.stats ? stream.stats.storage_size : null,
        fields: stream.total_fields !== undefined ? stream.total_fields : (stream.schema || []).length,
      })),
    );
  }
  if (json && Array.isArray(json.schema)) return objectTable(json.schema.map((field) => ({ name: field.name, type: field.type })));
  if (json && json.raw !== undefined) return objectTable([{ response: json.raw }]);
  return objectTable([json && Object.keys(json).length ? json : { status: 'ok' }], { timestampAsDate: false });
};

const runRequest = async (conn, request, { signal }) => {
  checkRequest(request.method, request.path);
  const json = await call(conn, request.method, apiPath(conn, request.path), { body: request.body, signal });
  return answerTable(json);
};

// ----------------------------------------------------- what Studio calls

const validate = async (conn) => {
  const host = trimmed(conn.host);
  if (!host) throw new Error('Host is required');
  if (/^[a-z]+:\/\//i.test(host) || host.includes('/')) throw new Error('Enter the host name only, without http:// or a path');
  if (conn.port !== undefined && conn.port !== '' && conn.port !== null) {
    const port = Number(conn.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Port must be a number between 1 and 65535');
  }
  if (!/^[A-Za-z0-9_-]+$/.test(orgOf(conn))) throw new Error('Organization takes letters, digits, _ and - only');
  if (!trimmed(conn.username)) throw new Error('E-mail is required (the user, or the service account)');
  if (!conn.password) throw new Error('Password is required (or the service account token)');
  if (conn.timeWindow && !Object.prototype.hasOwnProperty.call(TIME_WINDOWS, conn.timeWindow)) {
    throw new Error(`Time window must be one of ${Object.keys(TIME_WINDOWS).join(', ')}`);
  }
  if (conn.queryTimeout !== undefined && conn.queryTimeout !== '' && conn.queryTimeout !== null) {
    const seconds = Number(conn.queryTimeout);
    if (!Number.isInteger(seconds) || seconds < 0) throw new Error('Query timeout must be a whole number of seconds (0 for the server default)');
  }
};

// Errors in words a user can act on.
const messageOf = (error) => {
  if (!error) return 'Unknown error';
  if (error.code === 'ECONNREFUSED') {
    return `Nothing answers at ${error.address || 'the host'}:${error.port || ''}. Is OpenObserve running, and is this its HTTP port (5080)?`;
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

// The organizations the user can see, for the form (OpenObserve's own
// _meta organization left out): [identifier].
const listOrganizations = async (conn) => {
  await validate(conn);
  try {
    const json = await call(conn, 'GET', '/api/organizations');
    return (json.data || [])
      .map((org) => String(org.identifier || org.name))
      .filter((id) => id && id !== '_meta')
      .sort();
  } catch (error) {
    throw new Error(messageOf(error));
  }
};

// The test signs in and reads the organization's logs streams. An
// organization that does not exist is named, with those that do.
const test = async (conn) => {
  await validate(conn);
  try {
    await call(conn, 'GET', apiPath(conn, '/streams?type=logs'));
    return true;
  } catch (error) {
    if (error && error.noOrg) {
      let known = [];
      try {
        known = await listOrganizations(conn);
      } catch {
        // The list is only a help.
      }
      throw new Error(
        `There is no organization ${orgOf(conn)} on this server${known.length ? ` (the user's organizations: ${known.join(', ')})` : ''}`,
      );
    }
    throw new Error(messageOf(error));
  }
};

// Stop drops the request, so the grid is free at once. OpenObserve's open
// source edition has no way to cancel a running search from outside (its
// query manager is in the enterprise edition), so the server finishes the
// work, or ends it at the connection's query timeout.
const query = async (conn, studioSql, ctx) => {
  const paged = studioPaging(studioSql);
  const text = String(paged.sql || '');
  const controller = new AbortController();
  let cancelled = false;
  if (ctx && ctx.onCancelable) {
    ctx.onCancelable(async () => {
      cancelled = true;
      controller.abort();
    });
  }
  try {
    let table = null;
    if (isRequest(text)) {
      const requests = parseRequests(text, orgOf(conn));
      for (const request of requests) {
        if (cancelled) break;
        // eslint-disable-next-line no-await-in-loop
        table = await runRequest(conn, request, { signal: controller.signal });
      }
    } else {
      const statements = splitStatements(text);
      if (!statements.length) return { success: true, data: [], fields: [], rowCount: 0 };
      const now = hooks.nowMicros();
      let range = windowRange(conn, now);
      for (const statement of statements) {
        if (cancelled) break;
        const own = statementRange(statement, now);
        if (own) range = own;
        const code = statement
          .replace(/--[^\n]*/g, '')
          .replace(/\/\*[\s\S]*?\*\//g, '')
          .trim();
        if (!code) continue;
        // eslint-disable-next-line no-await-in-loop
        table = await runSql(conn, statement, { signal: controller.signal, cap: paged.cap, range });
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

const toStudioColumns = (fields) =>
  fields.map((field, index) => ({
    name: String(field.name),
    typeName: String(field.type || ''),
    ordinalPosition: index + 1,
    primaryKeySequenceId: 0,
    columnDisplaySize: 0,
    scale: 0,
    precision: 0,
    columnProperties: [],
    autoincrement: false,
    primaryKey: false,
    // Every field of a stream may be missing from a record but _timestamp.
    nullable: field.name !== '_timestamp',
    foreignKeys: [],
  }));

// The organization's streams, one schema per stream type (logs, metrics,
// traces), with their fields.
const extractSchema = async (conn) => {
  try {
    const tables = [];
    for (const type of STREAM_TYPES) {
      // eslint-disable-next-line no-await-in-loop
      const json = await call(conn, 'GET', apiPath(conn, `/streams?type=${type}&fetchSchema=true`));
      const list = (json.list || []).filter((stream) => !stream.stream_type || stream.stream_type === type);
      for (const stream of [...list].sort((a, b) => String(a.name).localeCompare(String(b.name)))) {
        let fields = Array.isArray(stream.schema) ? stream.schema : [];
        // An older server lists streams without their fields.
        if (!fields.length) {
          // eslint-disable-next-line no-await-in-loop
          const found = await streamFieldTypes(conn, stream.name, type);
          fields = Array.from(found, ([name, fieldType]) => ({ name, type: fieldType }));
        }
        tables.push({ name: String(stream.name), type: 'TABLE', schema: type, columns: toStudioColumns(fields) });
      }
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
  basePathOf(a) === basePathOf(b) &&
  orgOf(a) === orgOf(b);

const nameHint = (conn) => orgOf(conn) || hostOf(conn) || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to OpenObserve, an observability store for logs, metrics and traces, through its SQL search (Apache DataFusion SQL). ' +
  'Streams are the tables. Name a stream with its type in front: FROM logs.app_logs, FROM metrics.cpu_usage, FROM traces."default"; a name alone is looked up as a logs stream first. ' +
  'Quote names with "double quotes"; names keep their case. Every record has _timestamp (microseconds since the epoch, Int64). ' +
  'Every search covers a time range: the connection\'s time window (the last 24 hours unless set otherwise), or a comment line in the statement such as ' +
  '-- time_range: 7d, -- time_range: all or -- time_range: 2026-12-01 .. 2026-12-17. Narrow the range rather than scanning all time. ' +
  'Supported: SELECT with WHERE, GROUP BY, HAVING, ORDER BY, LIMIT, joins between streams, subqueries and DataFusion functions. ' +
  'OpenObserve functions: histogram(_timestamp, \'5 minute\') for time buckets, match_all(\'text\') for full-text search, str_match(field, \'text\'), ' +
  're_match(field, \'regex\'), approx_distinct, approx_percentile_cont. Metrics streams have value and the label fields; traces have trace_id, span_id, ' +
  'service_name, operation_name, duration (microseconds) and span_status. There is no INSERT, UPDATE or DELETE in SQL. ' +
  'Without an ORDER BY, rows come newest first. Run one statement at a time.';

exports.activate = (api) => {
  // From here on Studio can save, test and query OpenObserve connections
  // and show their streams. There is no dbt adapter and no JDBC driver, so
  // there is no dbt profile and no Rosetta CLI URL. Removed again when the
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
  });
  // The form's organization list. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('openobserve:list-organizations', async (_event, conn) => {
    try {
      return { ok: true, items: await listOrganizations(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('OpenObserve connections are available');
};

exports.deactivate = () => {};

// For the extension's own tests.
exports.internals = {
  descriptor,
  validate,
  test,
  query,
  extractSchema,
  listOrganizations,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  errorText,
  parseJson,
  objectTable,
  answerTable,
  microsToIso,
  splitStatements,
  studioPaging,
  streamsOf,
  selectListOf,
  asksForTimestamp,
  parseTimeRange,
  parseMoment,
  windowRange,
  statementRange,
  isRequest,
  parseRequests,
  checkRequest,
  requestOptions,
  basePathOf,
  TIME_WINDOWS,
  MAX_ROWS,
  hooks,
  setTransport: (fake) => {
    transport = fake;
  },
};
