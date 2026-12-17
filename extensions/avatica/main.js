// Main-process half of the Apache Calcite Avatica extension: how Studio
// reaches any database served by an Avatica server.
//
// An Avatica server puts a JDBC database behind HTTP: every call is one
// HTTP POST, in Avatica's JSON or Protobuf serialization (the server is
// started with one of the two). The extension speaks both with Node's own
// http and https modules and a small hand-written Protobuf codec
// (protobuf.js), so it has no driver to bundle and installs as it is.
//
// A query is: openConnection (with the database user and password in its
// info), connectionSync (autoCommit on, so a write is kept at once),
// createStatement, prepareAndExecute (with the first frame of rows), fetch
// for more frames, closeStatement, closeConnection. The Data tree uses
// Avatica's metadata calls: getSchemas, getTables and getColumns. The
// server's product and version come from databaseProperties.
//
// A saved connection looks like:
//   { type: 'avatica', name, host, port, basePath, ssl,
//     trustServerCertificate, serialization, username, password,
//     authType, httpUser, httpPassword, schema, showSystemSchemas }
//
// serialization is json or protobuf (what the server was started with).
// username and password are the database's own login, sent in the Avatica
// connection's info as user and password (both may be empty).
// authType is the server's HTTP sign-in:
//   none     no HTTP sign-in
//   basic    HTTP Basic with httpUser and httpPassword
//   digest   HTTP Digest (MD5 or SHA-256, qop auth) with httpUser and
//            httpPassword
// schema, when set, limits the Data tree to that schema.
//
// There is no maintained dbt adapter for Avatica, so the extension offers
// no dbt profile.

const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const crypto = require('node:crypto');
const protobuf = require('./protobuf.js');

const DEFAULT_PORT = 8765;
const CONNECT_TIMEOUT_MS = 30000;
// The most rows a result shows; frames are read until then.
const MAX_ROWS = 10000;
const FRAME_ROWS = 1000;
const USER_AGENT = 'rosetta-dbt-studio-avatica/0.1.0';
const AUTH_TYPES = ['none', 'basic', 'digest'];
const SERIALIZATIONS = ['json', 'protobuf'];

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'avatica',
  displayName: 'Apache Calcite Avatica',
  aliases: ['avatica', 'calcite-avatica', 'apache-avatica', 'avatica-server'],
  // No maintained dbt adapter exists for Avatica.
  capabilities: { dbt: false },
  // "double quoted" names; upper case is left bare (Calcite, HSQLDB and
  // most JDBC databases fold unquoted names to upper case).
  sql: { rules: { quote: 'double', folding: 'upper', limit: 'limit' } },
  lineageDialect: 'generic',
};

const trimmed = (value) => (value == null ? '' : String(value).trim());
const isSecure = (conn) => conn.ssl === true;
const hostOf = (conn) => trimmed(conn.host).replace(/^https?:\/\//i, '').replace(/[/:].*$/, '');
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const authOf = (conn) => (AUTH_TYPES.includes(conn.authType) ? conn.authType : 'none');
const serializationOf = (conn) => (SERIALIZATIONS.includes(conn.serialization) ? conn.serialization : 'json');
// The path the server answers under: / unless a proxy or the server's own
// setup puts it elsewhere (Apache Druid: /druid/v2/sql/avatica/).
const basePathOf = (conn) => {
  const path = trimmed(conn.basePath);
  if (!path || path === '/') return '/';
  return `/${path.replace(/^\/+/, '').replace(/\/+$/, '')}/`;
};
const urlOf = (conn) => `${isSecure(conn) ? 'https' : 'http'}://${hostOf(conn)}:${portOf(conn)}${basePathOf(conn)}`;

// ------------------------------------------------------------- Rosetta

// Avatica's own remote JDBC driver (org.apache.calcite.avatica.remote.Driver,
// avatica-core) talks to the same server; the database user and password
// reach it from the keystore as the JDBC user and password.
const rosettaSupport = {
  toJdbcUrl: (conn) => {
    const auth = authOf(conn);
    const parts = [`url=${urlOf(conn).replace(/\/$/, '')}`, `serialization=${serializationOf(conn).toUpperCase()}`];
    if (auth !== 'none') parts.push(`authentication=${auth.toUpperCase()}`);
    return `jdbc:avatica:remote:${parts.join(';')}`;
  },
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
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks) }));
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

// ------------------------------------------------------- HTTP sign-in

const digestHash = (algorithm, text) =>
  crypto
    .createHash(/sha-?256/i.test(algorithm) ? 'sha256' : 'md5')
    .update(text, 'utf8')
    .digest('hex');

// The parameters of a WWW-Authenticate header for one scheme, or null.
const parseChallenge = (header, scheme) => {
  const values = Array.isArray(header) ? header : [header || ''];
  for (const value of values) {
    const at = value.search(new RegExp(`(^|,\\s*)${scheme}\\s`, 'i'));
    if (at < 0) continue;
    const params = {};
    const text = value.slice(at).replace(/^,?\s*\w+\s+/, '');
    const re = /(\w+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^,\s]*))/g;
    let match = re.exec(text);
    while (match) {
      params[match[1].toLowerCase()] = match[2] !== undefined ? match[2].replace(/\\(.)/g, '$1') : match[3];
      match = re.exec(text);
    }
    return params;
  }
  return null;
};
const challengeSchemes = (header) =>
  (Array.isArray(header) ? header : [header || ''])
    .join(', ')
    .match(/(?:^|,\s*)(Basic|Digest|Negotiate|Bearer)\b/gi) || [];

// The Digest challenge last answered by each server, with its nonce count,
// so a request does not need a 401 first.
const digestState = new Map();
const digestKey = (conn) => `${urlOf(conn)}|${trimmed(conn.httpUser)}`;

const digestHeader = (conn, challenge, path) => {
  challenge.nc = (challenge.nc || 0) + 1;
  const algorithm = challenge.algorithm || 'MD5';
  const user = trimmed(conn.httpUser);
  const cnonce = crypto.randomBytes(8).toString('hex');
  const nc = challenge.nc.toString(16).padStart(8, '0');
  let ha1 = digestHash(algorithm, `${user}:${challenge.realm || ''}:${conn.httpPassword || ''}`);
  if (/-sess$/i.test(algorithm)) ha1 = digestHash(algorithm, `${ha1}:${challenge.nonce}:${cnonce}`);
  const ha2 = digestHash(algorithm, `POST:${path}`);
  const qop = (challenge.qop || '').split(',').map((q) => q.trim()).includes('auth') ? 'auth' : null;
  const response = qop
    ? digestHash(algorithm, `${ha1}:${challenge.nonce}:${nc}:${cnonce}:${qop}:${ha2}`)
    : digestHash(algorithm, `${ha1}:${challenge.nonce}:${ha2}`);
  const quote = (value) => `"${String(value).replace(/(["\\])/g, '\\$1')}"`;
  const parts = [
    `username=${quote(user)}`,
    `realm=${quote(challenge.realm || '')}`,
    `nonce=${quote(challenge.nonce || '')}`,
    `uri=${quote(path)}`,
    `algorithm=${algorithm}`,
    `response=${quote(response)}`,
  ];
  if (qop) parts.push(`qop=${qop}`, `nc=${nc}`, `cnonce=${quote(cnonce)}`);
  if (challenge.opaque !== undefined) parts.push(`opaque=${quote(challenge.opaque)}`);
  return `Digest ${parts.join(', ')}`;
};

const requestOptions = (conn, body) => {
  const secure = isSecure(conn);
  const json = serializationOf(conn) === 'json';
  const headers = {
    'User-Agent': USER_AGENT,
    Accept: json ? 'application/json' : 'application/octet-stream',
    'Content-Type': json ? 'application/json; charset=utf-8' : 'application/octet-stream',
    'Content-Length': Buffer.byteLength(body),
  };
  const auth = authOf(conn);
  if (auth === 'basic') {
    headers.Authorization = `Basic ${Buffer.from(`${trimmed(conn.httpUser)}:${conn.httpPassword || ''}`).toString('base64')}`;
  }
  const options = {
    protocol: secure ? 'https:' : 'http:',
    hostname: hostOf(conn),
    port: portOf(conn),
    path: basePathOf(conn),
    method: 'POST',
    headers,
  };
  if (auth === 'digest') {
    const challenge = digestState.get(digestKey(conn));
    if (challenge) headers.Authorization = digestHeader(conn, challenge, options.path);
  }
  if (secure) {
    options.rejectUnauthorized = conn.trustServerCertificate !== true;
    // SNI takes a host name, never an IP address.
    if (!net.isIP(options.hostname)) options.servername = options.hostname;
  }
  return options;
};

// JSON.parse, except that numbers a JavaScript number cannot hold exactly
// (whole numbers past 2^53, decimals with more than 15 digits) come back as
// their text, so no digit is lost.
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
      const digits = token.replace(/^-/, '').replace(/[eE].*$/, '').replace('.', '').replace(/^0+/, '');
      const big = /^-?\d+$/.test(token) ? !Number.isSafeInteger(Number(token)) : digits.length > 15;
      if (big) {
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

// ------------------------------------------------------------- errors

// The useful part of an error. Avatica sends the Java exception chain:
// "RuntimeException: java.sql.SQLSyntaxErrorException: unexpected token:
// SELEC -> SQLSyntaxErrorException: ... -> HsqlException: ...". The first
// link is kept without class names. Apache Phoenix's "ERROR <code>
// (<state>): <text>" is kept as "<text> (ERROR code)".
const cleanError = (text) => {
  let out = String(text || '').trim();
  const phoenix = /ERROR (\d+) \(([0-9A-Z]{5})\): ([\s\S]*?)(?= -> |$)/.exec(out);
  if (phoenix) return `${phoenix[3].trim()} (ERROR ${phoenix[1]})`;
  out = out.split(' -> ').find((part) => !/\(null exception message\)/.test(part)) || out;
  let before = null;
  while (before !== out) {
    before = out;
    out = out
      .replace(/^(?:[a-z][\w]*\.)*[A-Z][\w$]*(?:Exception|Error)(?::\s*|$)/, '')
      .replace(/^Error -?\d+ \([0-9A-Z]{5}\) : /, '')
      .replace(/^Error while executing SQL "[\s\S]*?": /, '')
      .trim();
  }
  return out;
};

const avaticaError = (json) => {
  const first = Array.isArray(json.exceptions) && json.exceptions[0] ? String(json.exceptions[0]).split('\n')[0] : '';
  const text = json.errorMessage || first || 'The Avatica server answered an error';
  const message = cleanError(text) || cleanError(first) || first || text;
  return Object.assign(new Error(message), {
    avatica: true,
    errorCode: json.errorCode,
    sqlState: json.sqlState,
    raw: `${text} ${first}`,
  });
};

// What an answer that could not be read says about the server.
const looksLikeProtobuf = (buffer) => {
  try {
    protobuf.decodeResponse(buffer);
    return true;
  } catch {
    return false;
  }
};

const decodeAnswer = (conn, response) => {
  const buffer = Buffer.isBuffer(response.body) ? response.body : Buffer.from(String(response.body || ''), 'utf8');
  const text = buffer.toString('utf8').trim();
  if (serializationOf(conn) === 'protobuf') {
    try {
      return protobuf.decodeResponse(buffer);
    } catch {
      let json = null;
      try {
        json = text.startsWith('{') ? JSON.parse(text) : null;
      } catch {
        json = null;
      }
      if (json && typeof json.response === 'string') throw Object.assign(new Error('The Avatica server answered in JSON'), { wrongSerialization: 'json' });
      return null;
    }
  }
  let json = null;
  try {
    json = text ? parseJson(text) : null;
  } catch {
    json = null;
  }
  if (json && typeof json === 'object' && typeof json.response === 'string') return json;
  if (buffer.length && looksLikeProtobuf(buffer)) throw Object.assign(new Error('The Avatica server answered in Protobuf'), { wrongSerialization: 'protobuf' });
  return null;
};

// One Avatica request: { request: 'openConnection', ... } -> its answer, in
// the shape of Avatica's JSON serialization whichever one the server uses.
const call = async (conn, request, signal) => {
  const body = serializationOf(conn) === 'json' ? JSON.stringify(request) : protobuf.encodeRequest(request);
  let response = await send(requestOptions(conn, body), body, signal);
  // Digest: the first request (or one with a stale nonce) gets the
  // challenge; it is answered once.
  if (response.status === 401 && authOf(conn) === 'digest') {
    const challenge = parseChallenge(response.headers && response.headers['www-authenticate'], 'Digest');
    if (challenge && challenge.nonce) {
      digestState.set(digestKey(conn), challenge);
      response = await send(requestOptions(conn, body), body, signal);
    }
  }
  if (response.status === 401) {
    const schemes = challengeSchemes(response.headers && response.headers['www-authenticate']);
    throw Object.assign(new Error('The sign-in was not accepted (check the HTTP user and password)'), {
      auth: true,
      schemes: schemes.map((s) => s.replace(/^,?\s*/, '')),
    });
  }
  if (response.status === 403) throw Object.assign(new Error('The Avatica server refused the request (HTTP 403 Forbidden)'), { status: 403 });
  const answer = decodeAnswer(conn, response);
  if (!answer) {
    const words = Buffer.from(response.body || '')
      .toString('utf8')
      .replace(/<[^>]+>/g, ' ')
      .replace(/[^\x20-\x7e]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 300);
    throw Object.assign(new Error(`The server did not answer as an Avatica server (HTTP ${response.status}${words ? `: ${words}` : ''})`), {
      notAvatica: true,
      status: response.status,
    });
  }
  if (answer.response === 'error') throw avaticaError(answer);
  return answer;
};

// ------------------------------------------------------------- results

// Days since 1970-01-01 (Avatica's DATE) and milliseconds (TIMESTAMP,
// TIME), shown in UTC: Avatica sends the database's local date and time as
// if it were UTC.
const pad = (n, width = 2) => String(n).padStart(width, '0');
const dateText = (days) => {
  const d = new Date(Number(days) * 86400000);
  return Number.isNaN(d.getTime()) ? String(days) : `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};
const timeText = (ms) => {
  const d = new Date(Number(ms));
  if (Number.isNaN(d.getTime())) return String(ms);
  const base = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
  return d.getUTCMilliseconds() ? `${base}.${pad(d.getUTCMilliseconds(), 3)}` : base;
};
const timestampText = (ms) => {
  const d = new Date(Number(ms));
  if (Number.isNaN(d.getTime())) return String(ms);
  return `${dateText(Math.floor(Number(ms) / 86400000))} ${timeText(ms)}`;
};
// A DECIMAL as text with the column's scale (12.5 -> 12.50 for scale 2).
const decimalText = (value, scale) => {
  let text = String(value);
  if (/e/i.test(text)) {
    const n = Number(text);
    text = Number.isFinite(n) ? n.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 20 }) : text;
  }
  if (scale > 0 && /^-?\d+(\.\d*)?$/.test(text)) {
    const [whole, fraction = ''] = text.split('.');
    if (fraction.length < scale) text = `${whole}.${fraction.padEnd(scale, '0')}`;
  }
  return text;
};

// What kind of value a column holds, from its java.sql.Types id, its
// Avatica representation or its type name (servers fill these in
// differently).
const SQL_TYPES = { 91: 'date', 92: 'time', 2013: 'time', 93: 'timestamp', 2014: 'timestamp', 2: 'decimal', 3: 'decimal', '-2': 'binary', '-3': 'binary', '-4': 'binary', 2004: 'binary' };
const REPS = { JAVA_SQL_DATE: 'date', JAVA_SQL_TIME: 'time', JAVA_SQL_TIMESTAMP: 'timestamp', JAVA_UTIL_DATE: 'timestamp', BYTE_STRING: 'binary', BIG_DECIMAL: 'decimal' };
const kindOf = (column) => {
  const type = (column && column.type) || {};
  // An unsigned 32-bit id from Protobuf (BIGINT is -5) back to its sign.
  const id = Number(type.id) > 0x7fffffff ? Number(type.id) - 0x100000000 : Number(type.id);
  if (SQL_TYPES[id]) return SQL_TYPES[id];
  if (REPS[type.rep]) return REPS[type.rep];
  const name = String(type.name || '').toUpperCase();
  if (/^DATE$/.test(name)) return 'date';
  if (/^TIME(\(\d+\))?( WITH(OUT)? TIME ZONE)?$/.test(name)) return 'time';
  if (/^TIMESTAMP/.test(name)) return 'timestamp';
  if (/^(DECIMAL|NUMERIC)/.test(name)) return 'decimal';
  if (/BINARY|BLOB|BYTEA/.test(name)) return 'binary';
  return null;
};

// A cell for the grid from an Avatica value and its column.
const toCell = (value, column) => {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) return JSON.stringify(value);
  const kind = kindOf(column);
  const whole = typeof value === 'number' || /^-?\d+$/.test(String(value));
  if (kind === 'binary' && typeof value === 'string') return `0x${Buffer.from(value, 'base64').toString('hex')}`;
  if (kind === 'date' && whole) return dateText(value);
  if (kind === 'time' && whole) return timeText(value);
  if (kind === 'timestamp' && whole) return timestampText(value);
  if (kind === 'decimal' && (typeof value === 'number' || typeof value === 'string')) return decimalText(value, Number(column.scale) || 0);
  if (typeof value === 'object') return JSON.stringify(value);
  return value;
};

// The type label of a column: the database's own type name.
const typeLabel = (column) => {
  const type = column.type || {};
  return String(type.name || column.columnClassName || '');
};

// A result set's frame and signature as a grid. Duplicate names get a
// suffix.
const toTable = (signature, rows) => {
  const columns = (signature && signature.columns) || [];
  const names = [];
  columns.forEach((column, index) => {
    const base = String(column.label || column.columnName || `COLUMN_${index + 1}`);
    let label = base;
    let n = 2;
    while (names.includes(label)) {
      label = `${base}_${n}`;
      n += 1;
    }
    names.push(label);
  });
  return {
    fields: names.map((name, index) => ({ name, type: typeLabel(columns[index]) })),
    data: rows.map((row) => Object.fromEntries(names.map((name, index) => [name, toCell(row[index], columns[index])]))),
  };
};

// ----------------------------------------------------- the SQL statements

// The statements of a run: Avatica runs one per request.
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
    } else if (c === "'" || c === '"' || c === '`') {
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
  return statements.map((s) => s.trim()).filter((s) => s && !/^(--[^\n]*\n?|\/\*[\s\S]*?\*\/|\s)*$/.test(s));
}

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a cell with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// Not every database behind an Avatica server takes that (LIMIT, a derived
// table with ORDER BY), and the cell may be a write or DDL, so the wrapper
// is taken off and the cell runs as written, with at most n rows read.

const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;

// { sql, cap }: the statement to run, and the most rows to show.
function studioPaging(sql) {
  if (typeof sql !== 'string') return { sql, cap: null };
  const wrapped = ROW_CAP_WRAPPER.exec(sql);
  if (!wrapped) return { sql, cap: null };
  return { sql: wrapped[1].replace(/[\s;]+$/, ''), cap: Number(wrapped[2]) };
}

// ---------------------------------------------------- an Avatica session

// The database login, in the Avatica connection's info (the server hands it
// to the JDBC driver behind it). Empty values are left out.
const connectionInfo = (conn) => {
  const info = {};
  if (trimmed(conn.username)) info.user = trimmed(conn.username);
  if (conn.password) info.password = String(conn.password);
  return info;
};

// Opens a connection with autoCommit on and a statement in it:
// { connectionId, statementId }.
const openSession = async (conn, signal) => {
  const connectionId = crypto.randomUUID();
  const session = { connectionId, statementId: null, opened: false };
  try {
    await call(conn, { request: 'openConnection', connectionId, info: connectionInfo(conn) }, signal);
    session.opened = true;
    await call(
      conn,
      { request: 'connectionSync', connectionId, connProps: { connProps: 'connPropsImpl', autoCommit: true, dirty: true } },
      signal,
    );
    const created = await call(conn, { request: 'createStatement', connectionId }, signal);
    session.statementId = created.statementId;
  } catch (error) {
    await closeSession(conn, session);
    throw error;
  }
  return session;
};

// Closes the statement and the connection; errors are ignored (a closed
// one is gone either way).
const closeSession = async (conn, session) => {
  if (!session) return;
  if (session.statementId !== null && session.statementId !== undefined) {
    await call(conn, { request: 'closeStatement', connectionId: session.connectionId, statementId: session.statementId }).catch(() => {});
  }
  await call(conn, { request: 'closeConnection', connectionId: session.connectionId }).catch(() => {});
};

// Every row of a result set: its first frame, then fetch until done or the
// cap. { signature, rows, updateCount }.
const readResult = async (conn, result, { cap, signal, isCancelled }) => {
  if (!result.signature && (result.firstFrame === null || result.firstFrame === undefined)) {
    return { signature: null, rows: [], updateCount: result.updateCount };
  }
  const frame = result.firstFrame || { rows: [], done: false, offset: 0 };
  const rows = [...(frame.rows || [])];
  let done = result.firstFrame ? frame.done !== false : false;
  while (!done && rows.length < cap && !(isCancelled && isCancelled())) {
    const want = Math.min(FRAME_ROWS, cap - rows.length);
    const next = await call(
      conn,
      {
        request: 'fetch',
        connectionId: result.connectionId,
        statementId: result.statementId,
        offset: rows.length,
        // Protobuf also gets it as frame_max_size (protobuf.js); JSON
        // servers refuse a frameMaxSize field.
        fetchMaxRowCount: want,
      },
      signal,
    );
    if (next.missingStatement || next.missingResults) throw new Error('The Avatica server lost the result (it may have restarted). Run the query again.');
    const got = (next.frame && next.frame.rows) || [];
    rows.push(...got);
    done = !next.frame || next.frame.done !== false || !got.length;
  }
  return { signature: result.signature, rows: rows.slice(0, cap), updateCount: result.updateCount };
};

const executeStatement = async (conn, session, sql, { cap, signal, isCancelled }) => {
  const answer = await call(
    conn,
    {
      request: 'prepareAndExecute',
      connectionId: session.connectionId,
      statementId: session.statementId,
      sql,
      maxRowsTotal: -1,
      // Without it some servers send an empty first frame marked done.
      maxRowsInFirstFrame: Math.min(FRAME_ROWS, cap),
    },
    signal,
  );
  if (answer.missingStatement) throw new Error('The Avatica server lost the statement (it may have restarted). Run the query again.');
  const result = (answer.results || [])[0];
  if (!result) return { signature: null, rows: [], updateCount: -1 };
  return readResult(conn, result, { cap, signal, isCancelled });
};

// A result as Studio's grid: rows, or one UPDATED row for a write or DDL.
const asGrid = (outcome) => {
  if (outcome.signature) return toTable(outcome.signature, outcome.rows);
  const count = Number(outcome.updateCount);
  return { fields: [{ name: 'UPDATED', type: 'BIGINT' }], data: [{ UPDATED: Number.isFinite(count) && count >= 0 ? count : 0 }] };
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
  if (conn.serialization && !SERIALIZATIONS.includes(conn.serialization)) throw new Error('Serialization must be JSON or Protobuf');
  if (authOf(conn) !== 'none' && !trimmed(conn.httpUser)) throw new Error('HTTP user is required');
};

const otherSerialization = (conn) => (serializationOf(conn) === 'json' ? 'Protobuf' : 'JSON');

// Errors in words a user can act on.
const messageOf = (error, conn) => {
  if (!error) return 'Unknown error';
  if (error.auth && conn && authOf(conn) === 'none') {
    const asked = (error.schemes || []).filter((s) => /^(basic|digest)$/i.test(s));
    return asked.length
      ? `This Avatica server asks for an HTTP sign-in: choose "HTTP ${asked[0][0].toUpperCase()}${asked[0].slice(1).toLowerCase()}" under "HTTP sign-in"`
      : 'This Avatica server asks for an HTTP sign-in (HTTP 401)';
  }
  if (error.auth && conn && error.schemes && error.schemes.length && !error.schemes.some((s) => s.toLowerCase() === authOf(conn))) {
    const label = (scheme) => `HTTP ${scheme[0].toUpperCase()}${scheme.slice(1).toLowerCase()}`;
    return `The sign-in was not accepted: this server asks for ${error.schemes.map(label).join(' or ')}, not ${label(authOf(conn))}`;
  }
  if (error.wrongSerialization) {
    return `This Avatica server speaks ${error.wrongSerialization === 'json' ? 'JSON' : 'Protobuf'}: choose "${error.wrongSerialization === 'json' ? 'JSON' : 'Protobuf'}" under Serialization`;
  }
  if (error.notAvatica && conn && [400, 415, 500].includes(error.status)) {
    return `${error.message}. If this is an Avatica server, it may speak ${otherSerialization(conn)}: try that Serialization.`;
  }
  if (error.code === 'ECONNREFUSED') {
    return `Nothing answers at ${error.address || 'the host'}:${error.port || ''}. Is the Avatica server running on this port?`;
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
  if (/NoSuchConnectionException/.test(`${error.message || ''} ${error.raw || ''}`)) {
    return 'The Avatica server lost the connection (it may have restarted). Run the query again.';
  }
  if (/NoSuchStatementException|MissingResultsException/.test(`${error.message || ''} ${error.raw || ''}`)) {
    return 'The Avatica server lost the statement (it may have restarted). Run the query again.';
  }
  return error.message || String(error);
};

// The database behind the server, from Avatica's databaseProperties:
// "HSQL Database Engine 2.7.4 (Avatica 1.30.0)", or null.
const serverVersion = async (conn, session) => {
  try {
    const answer = await call(conn, { request: 'databaseProperties', connectionId: session.connectionId });
    // { map: { GET_DATABASE_PRODUCT_VERSION: '2.7.4', ... } }; older
    // servers wrap each value as { value }.
    const map = answer.map || {};
    const valueOf = (name) => {
      const key = Object.keys(map).find((k) => k === name || k.endsWith(`.${name}`));
      if (!key) return null;
      const raw = map[key];
      const value = raw && typeof raw === 'object' && 'value' in raw ? raw.value : raw;
      return value === null || value === undefined || value === '' ? null : String(value);
    };
    const product = valueOf('GET_DATABASE_PRODUCT_NAME');
    const version = valueOf('GET_DATABASE_PRODUCT_VERSION');
    if (!product && !version) return null;
    const avatica = valueOf('AVATICA_VERSION');
    return `${[product, version].filter(Boolean).join(' ')}${avatica ? ` (Avatica ${avatica})` : ''}`;
  } catch {
    return null;
  }
};

// The test opens an Avatica connection (the database login is checked
// there) and asks for databaseProperties: no SQL, since what a bare SELECT
// needs differs from one database to the next.
const test = async (conn) => {
  await validate(conn);
  let session = null;
  try {
    session = await openSession(conn);
    const answer = await call(conn, { request: 'databaseProperties', connectionId: session.connectionId });
    return Boolean(answer && answer.response === 'databaseProperties');
  } catch (error) {
    throw new Error(messageOf(error, conn));
  } finally {
    await closeSession(conn, session);
  }
};

// Stop drops the running HTTP request (the grid is free at once), then
// closes the statement and the connection on the server. Avatica has no
// cancel request; see the README for what the server does with the query.
const query = async (conn, studioSql, ctx) => {
  const paged = studioPaging(studioSql);
  const text = String(paged.sql || '');
  const cap = Math.min(paged.cap || MAX_ROWS, MAX_ROWS);
  const controller = new AbortController();
  let cancelled = false;
  let session = null;
  let closing = null;
  const close = () => {
    if (!closing) closing = closeSession(conn, session);
    return closing;
  };
  if (ctx && ctx.onCancelable) {
    ctx.onCancelable(async () => {
      cancelled = true;
      controller.abort();
      // Not awaited: a database may only close the statement once the query
      // has ended, and the grid is free at once either way.
      if (session) close();
    });
  }
  try {
    await validate(conn);
    const statements = splitStatements(text);
    if (!statements.length) return { success: true, data: [], fields: [], rowCount: 0 };
    session = await openSession(conn, controller.signal);
    let table = null;
    for (const statement of statements) {
      if (cancelled) break;
      const outcome = await executeStatement(conn, session, statement, { cap, signal: controller.signal, isCancelled: () => cancelled });
      table = asGrid(outcome);
    }
    if (cancelled) return { success: false, error: 'Query cancelled' };
    if (!table) return { success: true, data: [], fields: [], rowCount: 0 };
    return { success: true, data: table.data, fields: table.fields, rowCount: table.data.length };
  } catch (error) {
    if (cancelled || (error && error.cancelled)) return { success: false, error: 'Query cancelled' };
    return { success: false, error: messageOf(error, conn) };
  } finally {
    // After Stop the closing goes on without holding up the grid.
    if (session) {
      const closed = close();
      if (!cancelled) await closed;
    }
  }
};

// ------------------------------------------------------------ Data tree

// Rows of a metadata answer (a result set) as objects. Some servers name a
// column with an expression, such as "SQLTableType(TABLE_TYPE)": the name
// inside the parentheses is used.
const metaRows = async (conn, answer) => {
  const outcome = await readResult(conn, answer, { cap: 1000000 });
  const names = ((outcome.signature && outcome.signature.columns) || []).map((column) => {
    const name = String(column.columnName || column.label || '').toUpperCase();
    const inner = /\(([A-Z_]+)\)$/.exec(name);
    return inner ? inner[1] : name;
  });
  return outcome.rows.map((row) => Object.fromEntries(names.map((name, index) => [name, row[index]])));
};

// Schemas that belong to the database itself, hidden unless asked for.
const SYSTEM_SCHEMAS = new Set([
  'INFORMATION_SCHEMA',
  'SYSTEM_LOBS',
  'SYS',
  'SYSTEM',
  'METADATA',
  'PG_CATALOG',
  'SYSIBM',
  'SYSCAT',
  'SYSFUN',
  'SYSPROC',
  'SYSSTAT',
  'SYSTOOLS',
  'MYSQL',
  'PERFORMANCE_SCHEMA',
]);
const schemaName = (value) => (value === null || value === undefined || value === '' ? '' : String(value));
const isSystemSchema = (name) => SYSTEM_SCHEMAS.has(String(name || '').toUpperCase());
// A table's place: its schema, or its catalog where the server has no
// schemas.
const placeOf = (row) => schemaName(row.TABLE_SCHEM) || schemaName(row.TABLE_CAT) || '(default)';
const tableKind = (row) => {
  const type = String(row.TABLE_TYPE || '').toUpperCase();
  if (/SYSTEM/.test(type)) return { kind: /VIEW/.test(type) ? 'VIEW' : 'TABLE', system: true };
  if (/VIEW/.test(type)) return { kind: 'VIEW', system: false };
  if (/TABLE|^$/.test(type)) return { kind: 'TABLE', system: false };
  // Indexes, sequences, synonyms and the like are left out.
  return null;
};
const keepTable = (conn, row) => {
  const kind = tableKind(row);
  if (!kind) return false;
  if (conn.showSystemSchemas === true) return true;
  return !kind.system && !isSystemSchema(row.TABLE_SCHEM);
};

// Apache Phoenix sends KEY_SEQ with its columns; other servers send none,
// so no column is marked as a key there.
const toStudioColumn = (column, index) => {
  const primaryKey = column.KEY_SEQ !== null && column.KEY_SEQ !== undefined && Number(column.KEY_SEQ) > 0;
  const size = Number(column.COLUMN_SIZE);
  const digits = Number(column.DECIMAL_DIGITS);
  return {
    name: column.COLUMN_NAME,
    typeName: String(column.TYPE_NAME || ''),
    ordinalPosition: Number(column.ORDINAL_POSITION) || index + 1,
    primaryKeySequenceId: primaryKey ? Number(column.KEY_SEQ) : 0,
    columnDisplaySize: 0,
    scale: Number.isFinite(digits) && digits > 0 ? digits : 0,
    precision: Number.isFinite(size) && size > 0 ? size : 0,
    columnProperties: [],
    autoincrement: String(column.IS_AUTOINCREMENT || '').toUpperCase() === 'YES',
    primaryKey,
    nullable: !primaryKey && Number(column.NULLABLE) !== 0,
    foreignKeys: [],
  };
};

// A metadata call on an open session, as rows.
const metaCall = async (conn, session, request) =>
  metaRows(conn, await call(conn, { connectionId: session.connectionId, catalog: null, ...request }));

// The schema the Data tree is limited to, as a getTables pattern (_ and %
// in the name are escaped).
const schemaPattern = (conn) => {
  const schema = trimmed(conn.schema);
  return schema ? schema.replace(/([\\_%])/g, '\\$1') : null;
};

// Tables and views (getTables) under their schemas, with their columns
// (getColumns). System schemas only on request; with a schema set, that
// schema only.
const extractSchema = async (conn) => {
  let session = null;
  try {
    await validate(conn);
    session = await openSession(conn);
    const pattern = schemaPattern(conn);
    const tables = (
      await metaCall(conn, session, { request: 'getTables', schemaPattern: pattern, tableNamePattern: null, typeList: null })
    ).filter((row) => keepTable(conn, row));
    const columns = await metaCall(conn, session, {
      request: 'getColumns',
      schemaPattern: pattern,
      tableNamePattern: null,
      columnNamePattern: null,
    });
    const bucket = new Map();
    columns.forEach((column) => {
      const key = `${placeOf(column)}.${column.TABLE_NAME}`;
      if (!bucket.has(key)) bucket.set(key, []);
      bucket.get(key).push(column);
    });
    return {
      tables: tables
        .sort((a, b) => `${placeOf(a)}.${a.TABLE_NAME}`.localeCompare(`${placeOf(b)}.${b.TABLE_NAME}`))
        .map((table) => {
          const own = (bucket.get(`${placeOf(table)}.${table.TABLE_NAME}`) || []).sort(
            (a, b) => Number(a.ORDINAL_POSITION) - Number(b.ORDINAL_POSITION),
          );
          return {
            name: table.TABLE_NAME,
            type: tableKind(table).kind,
            schema: placeOf(table),
            columns: own.map(toStudioColumn),
          };
        }),
    };
  } catch (error) {
    throw new Error(messageOf(error, conn));
  } finally {
    await closeSession(conn, session);
  }
};

// The schemas (getSchemas), for the form's picker, with the database's
// product and version. A server without schemas lists its catalogs.
const listSchemas = async (conn) => {
  let session = null;
  try {
    session = await openSession(conn);
    let rows = await metaCall(conn, session, { request: 'getSchemas', schemaPattern: null });
    let names = rows.map((row) => schemaName(row.TABLE_SCHEM));
    if (!names.filter(Boolean).length) {
      rows = await metaCall(conn, session, { request: 'getCatalogs' });
      names = rows.map((row) => schemaName(row.TABLE_CAT));
    }
    const version = await serverVersion(conn, session);
    const schemas = Array.from(new Set(names.filter((name) => name && (conn.showSystemSchemas === true || !isSystemSchema(name))))).sort();
    return { schemas, version };
  } finally {
    await closeSession(conn, session);
  }
};

const sameTarget = (a, b) =>
  hostOf(a).toLowerCase() === hostOf(b).toLowerCase() &&
  portOf(a) === portOf(b) &&
  isSecure(a) === isSecure(b) &&
  basePathOf(a) === basePathOf(b) &&
  trimmed(a.username) === trimmed(b.username);

const nameHint = (conn) => hostOf(conn).split('.')[0] || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to a database through an Apache Calcite Avatica server (a JDBC database behind HTTP: ' +
  'Apache Calcite, HSQLDB, Apache Druid, Apache Phoenix or any other). The SQL is the dialect of that database: check the product name ' +
  'with a small query first if it is not known, and do not assume PostgreSQL or MySQL syntax. ' +
  'Unquoted names usually fold to upper case; quote others with "double quotes". Name tables as SCHEMA.TABLE. ' +
  'Always limit what a SELECT returns (LIMIT n, or FETCH FIRST n ROWS ONLY where LIMIT is not taken). ' +
  'One statement runs per request; several separated by ; run in turn on one connection with autocommit on.';

exports.activate = (api) => {
  // From here on Studio can save, test and query Avatica connections and
  // show their tables. There is no maintained dbt adapter, so there is no
  // dbt profile. Removed again when the extension is disabled.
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
      digestState.clear();
    },
    integrations: {
      'rosetta.rosetta-cli': rosettaSupport,
    },
  });
  // The form's schema list. It answers { ok: true, items, version } or
  // { ok: false, error }.
  api.ipc.handle('avatica:list-schemas', async (_event, conn) => {
    try {
      await validate(conn || {});
      const { schemas, version } = await listSchemas(conn || {});
      return { ok: true, items: schemas, version };
    } catch (error) {
      return { ok: false, error: messageOf(error, conn || {}) };
    }
  });
  api.log.info('Apache Calcite Avatica connections are available');
};

exports.deactivate = () => {
  digestState.clear();
};

// For the extension's own tests.
exports.internals = {
  descriptor,
  rosettaSupport,
  validate,
  test,
  query,
  extractSchema,
  listSchemas,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  cleanError,
  parseJson,
  parseChallenge,
  digestHeader,
  toCell,
  toTable,
  splitStatements,
  studioPaging,
  requestOptions,
  basePathOf,
  urlOf,
  MAX_ROWS,
  digestState,
  setTransport: (fake) => {
    transport = fake;
  },
};
