// Main-process half of the Machbase Neo extension: how Studio reaches
// Machbase Neo, the time-series database (self-managed, an edge device, or
// the machbase/machbase-neo Docker image).
//
// Everything goes over Machbase Neo's HTTP API (port 5654) with Node's own
// http and https modules, so the extension has no driver to bundle and
// installs as it is. Machbase Neo 8 has no PostgreSQL wire listener, and its
// native port (5656) needs Machbase's own client library, so HTTP is the
// one way in with full results:
//   POST /web/api/login   user name and password -> a short-lived access
//                         token (the sign-in of Machbase Neo's web UI)
//   POST /web/api/query   one SQL statement, signed in with that token
//   POST /db/query        one SQL statement, signed in with an API token
//                         (made with `token gen` in the neo shell or the web
//                         UI), or with no sign-in where the server has
//                         token authentication switched off
// Both answer { success, reason, data: { columns, types, rows } }; the
// request asks for date-times as text in the connection's time zone.
//
// Stop: each statement carries a marker comment at its end
// (/* rosetta-studio:<uuid> */). Stop finds the statement in V$STMT and
// cancels the session running it (ALTER SYSTEM CANCEL SESSION <id>);
// Machbase answers the statement with MACHCLI-ERR-3027 ("This statement has
// been canceled") and the session stays usable.
//
// A saved connection looks like:
//   { type: 'machbase', name, host, port, https, trustServerCertificate,
//     authType, username, password, token, timeZone, jdbcPort }
//
// authType is one of:
//   password  user name and password (sys / manager on a new server)
//   token     an API token, sent as `Authorization: Bearer`
//   none      no sign-in (a server started with token authentication off)
//
// There is no dbt adapter for Machbase, so the extension offers no dbt
// profile.

const http = require('node:http');
const https = require('node:https');
const { randomUUID } = require('node:crypto');

const DEFAULT_PORT = 5654;
const DEFAULT_JDBC_PORT = 5656;
const DEFAULT_TIME_ZONE = 'UTC';
const AUTH_TYPES = ['password', 'token', 'none'];
// Go's layout for date-times: nanoseconds, trailing zeros dropped.
const TIME_FORMAT = '2006-01-02 15:04:05.999999999';
// A login token lasts five minutes on Machbase Neo; a new one is fetched
// a little before that.
const LOGIN_TTL_MS = 4 * 60 * 1000;
const MARKER_PREFIX = 'rosetta-studio:';
const USER_AGENT = 'rosetta-dbt-studio-machbase/0.1.0';
// The database every server has; tables of a mounted (backup) database get
// that database's name in front of their schema.
const DEFAULT_DATABASE = 'MACHBASEDB';
// Machbase Neo's own tables (its bridges, timers, subscribers and
// statistics) are left out of the Data tree.
const HIDDEN_TABLE = /^_NEO_/i;

// M$SYS_TABLES.TYPE
const TABLE_KINDS = {
  0: 'LOG TABLE',
  3: 'VOLATILE TABLE',
  4: 'LOOKUP TABLE',
  5: 'KEYVALUE TABLE',
  6: 'TAG TABLE',
  8: 'LOG TABLE',
};
// M$SYS_COLUMNS.TYPE
const COLUMN_TYPES = {
  4: 'SHORT',
  5: 'VARCHAR',
  6: 'DATETIME',
  8: 'INTEGER',
  12: 'LONG',
  16: 'FLOAT',
  20: 'DOUBLE',
  32: 'IPV4',
  36: 'IPV6',
  49: 'TEXT',
  53: 'CLOB',
  57: 'BLOB',
  61: 'JSON',
  97: 'BINARY',
  104: 'USHORT',
  108: 'UINTEGER',
  112: 'ULONG',
};
// M$SYS_COLUMNS.FLAG bits, read live from the tables Machbase made.
const FLAG_PRIMARY_KEY = 0x400000;
const FLAG_BASETIME = 0x1000000;
const FLAG_SUMMARIZED = 0x2000000;
const FLAG_METADATA = 0x4000000;
const FLAG_TAG_NAME = 0x8000000;

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'machbase',
  displayName: 'Machbase Neo',
  aliases: ['machbase-neo', 'machbase'],
  // There is no dbt adapter for Machbase.
  capabilities: { dbt: false },
  // Machbase folds every name to upper case, quoted or not; double quotes
  // are accepted around names.
  sql: { rules: { quote: 'double', folding: 'upper', limit: 'limit' } },
  lineageDialect: 'generic',
};

const trimmed = (value) => (value == null ? '' : String(value).trim());
const authOf = (conn) => (AUTH_TYPES.includes(conn.authType) ? conn.authType : 'password');
const usesHttps = (conn) => conn.https === true;
const hostOf = (conn) => trimmed(conn.host);
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const jdbcPortOf = (conn) => Number(conn.jdbcPort) || DEFAULT_JDBC_PORT;
const timeZoneOf = (conn) => trimmed(conn.timeZone) || DEFAULT_TIME_ZONE;

// ------------------------------------------------------------- Rosetta

// Machbase's JDBC driver (com.machbase.jdbc.driver.MachDriver) talks to the
// native port (5656), not to the HTTP port. The user name and password are
// not in the URL: Studio writes them to main.conf as `${db-user-<name>}`
// and `${db-password-<name>}`.
const rosettaSupport = {
  toJdbcUrl: (conn) => `jdbc:machbase://${hostOf(conn)}:${jdbcPortOf(conn)}/mhdb`,
};

// ------------------------------------------------------------ the client

// Kept by tests to stand in for the clock and for marker ids.
const hooks = {
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  newId: () => randomUUID(),
  now: () => Date.now(),
};

const cancelledError = () => Object.assign(new Error('Query cancelled'), { cancelled: true });

const tlsOptions = (conn) => ({ rejectUnauthorized: !conn.trustServerCertificate, servername: hostOf(conn) });

// One HTTP exchange. Resolves with { status, headers, body }.
const exchange = (conn, method, path, { headers = {}, body = null, signal = null } = {}) =>
  new Promise((resolve, reject) => {
    if (signal && signal.aborted) {
      reject(cancelledError());
      return;
    }
    const secure = usesHttps(conn);
    const client = secure ? https : http;
    const request = client.request(
      {
        protocol: secure ? 'https:' : 'http:',
        hostname: hostOf(conn),
        port: portOf(conn),
        path,
        method,
        headers: {
          Accept: 'application/json',
          'User-Agent': USER_AGENT,
          ...(body == null ? {} : { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }),
          ...headers,
        },
        ...(secure ? tlsOptions(conn) : {}),
      },
      (response) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () =>
          resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks).toString('utf8') }),
        );
        response.on('error', reject);
      },
    );
    // Reaching the server has a time limit; a query may run as long as it
    // needs (Stop ends it).
    let connected = false;
    const timer = setTimeout(() => {
      if (!connected) request.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }));
    }, 30000);
    request.on('socket', (socket) => {
      const ready = () => {
        connected = true;
      };
      if (socket.connecting) socket.once(secure ? 'secureConnect' : 'connect', ready);
      else ready();
    });
    const onAbort = () => request.destroy(cancelledError());
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    request.on('error', (error) => {
      if (!error.address && !error.cancelled) Object.assign(error, { address: hostOf(conn), port: portOf(conn) });
      reject(error);
    });
    request.on('close', () => {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
    });
    request.end(body == null ? undefined : body);
  });

// JSON.parse that keeps whole numbers beyond 2^53 as the text the server
// sent (LONG and ULONG values), so they are not rounded. Electron's V8
// hands the reviver each number's source text.
const parseJson = (text) =>
  JSON.parse(text, (_key, value, context) => {
    if (typeof value === 'number' && context && typeof context.source === 'string') {
      if (Number.isInteger(value) && !Number.isSafeInteger(value) && /^-?\d+$/.test(context.source)) return context.source;
    }
    return value;
  });

const readAnswer = (answer) => {
  try {
    return parseJson(answer.body);
  } catch {
    const text = answer.body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    throw Object.assign(
      new Error(text ? `${text.slice(0, 300)} (HTTP ${answer.status})` : `Machbase Neo answered HTTP ${answer.status}`),
      { status: answer.status },
    );
  }
};

// Login tokens, by connection: { token, at }.
const logins = new Map();
const loginKey = (conn) =>
  JSON.stringify([hostOf(conn).toLowerCase(), portOf(conn), usesHttps(conn), trimmed(conn.username), conn.password || '']);

// Machbase Neo's web login: user name and password for an access token.
const login = async (conn) => {
  const answer = await exchange(conn, 'POST', '/web/api/login', {
    body: JSON.stringify({ loginName: trimmed(conn.username), password: conn.password == null ? '' : String(conn.password) }),
  });
  let parsed = null;
  try {
    parsed = JSON.parse(answer.body);
  } catch {
    // Not JSON: not a Machbase Neo web server.
  }
  if (!parsed) {
    throw new Error(`No Machbase Neo web login at this address (HTTP ${answer.status}). Is this its HTTP port (5654)?`);
  }
  if (!parsed.success || !parsed.accessToken) {
    const reason = cleanError(parsed.reason || '');
    throw Object.assign(new Error(`Machbase Neo refused the sign-in${reason ? `: ${reason}` : ''}`), { auth: true });
  }
  const entry = { token: parsed.accessToken, at: hooks.now() };
  logins.set(loginKey(conn), entry);
  return entry.token;
};

const loginToken = async (conn, { renew = false } = {}) => {
  const entry = logins.get(loginKey(conn));
  if (!renew && entry && hooks.now() - entry.at < LOGIN_TTL_MS) return entry.token;
  return login(conn);
};

// The endpoint and headers of a statement, by sign-in.
const target = async (conn, { renew = false } = {}) => {
  const auth = authOf(conn);
  if (auth === 'password') {
    return { path: '/web/api/query', headers: { Authorization: `Bearer ${await loginToken(conn, { renew })}` } };
  }
  if (auth === 'token') return { path: '/db/query', headers: { Authorization: `Bearer ${trimmed(conn.token)}` } };
  return { path: '/db/query', headers: {} };
};

// Machbase's error text without its MACHCLI-ERR-<n> code in front.
function cleanError(text) {
  return String(text || '')
    .replace(/^MACHCLI-ERR-\d+,\s*/, '')
    .trim();
}

const isCancelledReason = (reason) => /MACHCLI-ERR-3027\b|statement has been cancel+ed/i.test(String(reason || ''));

// One statement, as sent: resolves with Machbase's answer
// ({ success, reason, data }).
const send = async (conn, statement, { signal = null } = {}) => {
  const body = JSON.stringify({ q: statement, timeformat: TIME_FORMAT, tz: timeZoneOf(conn) });
  let where = await target(conn);
  let answer = await exchange(conn, 'POST', where.path, { headers: where.headers, body, signal });
  if (answer.status === 401 && authOf(conn) === 'password') {
    // The login token expired: sign in again once.
    where = await target(conn, { renew: true });
    answer = await exchange(conn, 'POST', where.path, { headers: where.headers, body, signal });
  }
  if (answer.status === 401) {
    const reason = (() => {
      try {
        return JSON.parse(answer.body).reason;
      } catch {
        return '';
      }
    })();
    const auth = authOf(conn);
    let message = 'Machbase Neo refused the sign-in';
    if (auth === 'none') message = 'Machbase Neo asks for a sign-in: pick "User name and password" or "API token" in the form';
    else if (auth === 'token') message = 'Machbase Neo refused the API token: check that it is complete and has not expired';
    throw Object.assign(new Error(reason ? `${message} (${reason})` : message), { auth: true });
  }
  const parsed = readAnswer(answer);
  if (!parsed || typeof parsed !== 'object') throw new Error(`Machbase Neo answered HTTP ${answer.status}`);
  if (parsed.success === false) {
    if (isCancelledReason(parsed.reason)) throw cancelledError();
    let message = cleanError(parsed.reason) || `The statement failed (HTTP ${answer.status})`;
    if (/^unknown time zone/i.test(message)) {
      message += '. The server has no time zone database for it (the Docker image has none): pick UTC or Local, or give the server /usr/share/zoneinfo';
    }
    throw Object.assign(new Error(message), {
      status: answer.status,
      reason: parsed.reason,
    });
  }
  return parsed;
};

// --------------------------------------------------------------- the SQL

// Splits a script into statements at semicolons outside strings, quoted
// names and comments. The HTTP API runs one statement per request.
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
  return statements.map(stripLeadingComments).filter((piece) => piece.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, '').trim().length > 0);
};

// Machbase Neo decides from a statement's first word whether it returns
// rows, so a comment in front of a SELECT would make it answer "a row
// selected." with no rows. Comments and blank lines before the first word
// are taken off.
function stripLeadingComments(sql) {
  let text = String(sql || '');
  for (;;) {
    const before = text;
    text = text.replace(/^\s+/, '');
    if (text.startsWith('--')) {
      const end = text.indexOf('\n');
      text = end < 0 ? '' : text.slice(end + 1);
    } else if (text.startsWith('/*')) {
      const end = text.indexOf('*/');
      text = end < 0 ? '' : text.slice(end + 2);
    }
    if (text === before) return text.replace(/\s+$/, '');
  }
}

// A statement with Stop's marker on a line of its own at the end (a
// trailing line comment would otherwise swallow it).
const withMarker = (statement, marker) => `${statement}\n/* ${marker} */`;

// How many rows a statement without results touched, from Machbase's
// message: "a row inserted.", "2 rows inserted from select.",
// "1,024 rows deleted.", "no rows updated.".
const rowCountOf = (reason) => {
  const match = /^(a|an|no|[\d,]+)\s+rows?\b/i.exec(String(reason || '').trim());
  if (!match) return 0;
  const word = match[1].toLowerCase();
  if (word === 'a' || word === 'an') return 1;
  if (word === 'no') return 0;
  return Number(word.replace(/,/g, '')) || 0;
};

const pad = (n, width = 2) => String(n).padStart(width, '0');

// Nanoseconds since the epoch as UTC text (2026-12-01 10:00:00.123456789),
// for a server that answers date-times as numbers.
const nanosText = (value) => {
  let nanos;
  try {
    nanos = BigInt(String(value));
  } catch {
    return String(value);
  }
  const ms = Number(nanos / 1000000n);
  const rest = ((nanos % 1000000000n) + 1000000000n) % 1000000000n;
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return String(value);
  const base = `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(
    d.getUTCMinutes(),
  )}:${pad(d.getUTCSeconds())}`;
  const fraction = rest ? `.${String(rest).padStart(9, '0').replace(/0+$/, '')}` : '';
  return `${base}${fraction}`;
};

// A value as the result grid can show it.
const toCell = (type, value) => {
  if (value === null || value === undefined) return null;
  const kind = String(type || '').toLowerCase();
  if (kind === 'datetime' && (typeof value === 'number' || /^-?\d+$/.test(String(value)))) return nanosText(value);
  if (typeof value === 'object') return JSON.stringify(value);
  return value;
};

// Column names for row objects. Repeated names get _2, _3.
const uniqueNames = (names) => {
  const seen = new Map();
  return names.map((raw, index) => {
    const base = raw || `column${index + 1}`;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
};

// One statement: { columns: [{ name, type }], rows: [[...]], rowCount }.
// `control.marker` is set while it runs, so Stop can find it.
const runStatement = async (conn, statement, { control = null, signal = null } = {}) => {
  const marker = `${MARKER_PREFIX}${hooks.newId()}`;
  if (control) control.marker = marker;
  try {
    const answer = await send(conn, withMarker(statement, marker), { signal });
    const data = answer.data && typeof answer.data === 'object' ? answer.data : null;
    if (!data || !Array.isArray(data.columns)) return { columns: [], rows: [], rowCount: rowCountOf(answer.reason) };
    const types = Array.isArray(data.types) ? data.types : [];
    const columns = data.columns.map((name, index) => ({ name: String(name), type: String(types[index] || '') }));
    const rows = (Array.isArray(data.rows) ? data.rows : []).map((row) =>
      columns.map((column, index) => toCell(column.type, Array.isArray(row) ? row[index] : null)),
    );
    return { columns, rows, rowCount: rows.length };
  } finally {
    if (control) control.marker = null;
  }
};

const quoteText = (text) => `'${String(text).replace(/'/g, "''")}'`;

// Finds the running statement that carries `marker` (V$STMT) and cancels
// the session running it. Answers whether one was found. A statement that
// has ended stays in V$STMT as "Prepared" and is left alone.
const cancelByMarker = async (conn, marker) => {
  const answer = await send(conn, `SELECT SESS_ID, STATE, QUERY FROM V$STMT WHERE QUERY LIKE ${quoteText(`%${marker}%`)}`);
  const rows = answer.data && Array.isArray(answer.data.rows) ? answer.data.rows : [];
  const sessions = new Set(
    rows
      .filter((row) => String(row[2] || '').includes(`/* ${marker} */`) && !/^prepared$/i.test(String(row[1] || '').trim()))
      .map((row) => Number(row[0]))
      .filter((id) => Number.isInteger(id)),
  );
  for (const id of sessions) {
    // eslint-disable-next-line no-await-in-loop
    await send(conn, `ALTER SYSTEM CANCEL SESSION ${id}`);
  }
  return sessions.size > 0;
};

const messageOf = (error) => {
  if (!error) return 'Unknown error';
  if (error.code === 'ECONNREFUSED') {
    return `Nothing answers at ${error.address || ''}:${error.port || ''}. Is Machbase Neo running, and is this its HTTP port (5654)?`;
  }
  if (error.code === 'ENOTFOUND') return `The host ${error.hostname || ''} was not found`;
  if (error.code === 'ETIMEDOUT') return `Could not reach ${error.address || 'the host'}:${error.port || ''} within 30 seconds`;
  if (/EPROTO|wrong version number/i.test(`${error.code || ''} ${error.message || ''}`)) {
    return 'The server does not speak HTTPS on this port: switch off "Use HTTPS" or pick the TLS port';
  }
  if (error.code === 'ECONNRESET' || error.code === 'HPE_INVALID_CONSTANT') {
    return `${error.message}. Is "Use HTTPS" set to match the server?`;
  }
  if (/self[- ]signed|unable to verify|certificate/i.test(error.message || '')) {
    return `${error.message}. For a server with its own certificate, tick "Trust the server certificate".`;
  }
  return error.message || String(error);
};

// ----------------------------------------------------- what Studio calls

const validate = async (conn) => {
  const host = hostOf(conn);
  if (!host) throw new Error('Host is required');
  if (/^[a-z]+:\/\//i.test(host) || host.includes('/')) throw new Error('Enter the host name only, without http:// or a path');
  for (const [field, label] of [['port', 'Port'], ['jdbcPort', 'The JDBC port']]) {
    const raw = conn[field];
    if (raw !== undefined && raw !== '' && raw !== null) {
      const port = Number(raw);
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`${label} must be a number between 1 and 65535`);
    }
  }
  const auth = authOf(conn);
  if (auth === 'password') {
    if (!trimmed(conn.username)) throw new Error('User is required');
    if (!conn.password) throw new Error('Password is required');
  }
  if (auth === 'token' && !trimmed(conn.token)) throw new Error('API token is required');
  if (!/^[A-Za-z0-9_+\-/]+$/.test(timeZoneOf(conn))) {
    throw new Error('Time zone must be a name such as UTC, Local or Asia/Seoul');
  }
};

// The test signs in and runs SELECT 1.
const test = async (conn) => {
  await validate(conn);
  try {
    const { rows } = await runStatement(conn, 'SELECT 1 AS ok');
    return Number(rows[0] && rows[0][0]) === 1;
  } catch (error) {
    throw new Error(messageOf(error));
  }
};

const query = async (conn, studioSql, ctx) => {
  const statements = splitStatements(studioSql);
  if (!statements.length) return { success: true, data: [], fields: [], rowCount: 0 };
  const controller = new AbortController();
  const control = { cancelled: false, marker: null };
  if (ctx && ctx.onCancelable) {
    // Stop cancels the running statement's session (found by its marker),
    // then drops the request if Machbase has not answered by then.
    ctx.onCancelable(async () => {
      control.cancelled = true;
      const { marker } = control;
      if (marker) {
        try {
          // The statement may take a moment to show in V$STMT.
          for (let attempt = 0; attempt < 5; attempt += 1) {
            // eslint-disable-next-line no-await-in-loop
            if (await cancelByMarker(conn, marker)) break;
            if (control.marker !== marker) break;
            // eslint-disable-next-line no-await-in-loop
            await hooks.sleep(300);
          }
        } catch {
          // The statement may already have finished.
        }
      }
      setTimeout(() => controller.abort(), 3000);
    });
  }
  try {
    let result = null;
    for (const statement of statements) {
      if (control.cancelled) throw cancelledError();
      // eslint-disable-next-line no-await-in-loop
      result = await runStatement(conn, statement, { control, signal: controller.signal });
    }
    if (!result.columns.length) return { success: true, data: [], fields: [], rowCount: result.rowCount };
    const names = uniqueNames(result.columns.map((column) => column.name));
    const data = result.rows.map((row) => Object.fromEntries(names.map((name, index) => [name, row[index]])));
    return {
      success: true,
      data,
      fields: names.map((name, index) => ({ name, type: -1, dataTypeName: result.columns[index].type })),
      rowCount: data.length,
    };
  } catch (error) {
    return { success: false, error: control.cancelled || (error && error.cancelled) ? 'Query cancelled' : messageOf(error) };
  }
};

const rowsAsObjects = ({ columns, rows }) =>
  rows.map((row) => Object.fromEntries(columns.map((column, index) => [column.name.toUpperCase(), row[index]])));

const hasFlag = (flags, bit) => (Number(flags) & bit) === bit;

// A column's type as the Data tree shows it: VARCHAR(80) TAG NAME,
// DATETIME BASETIME, DOUBLE SUMMARIZED, VARCHAR(10) METADATA.
const columnTypeName = (row) => {
  const code = Number(row.TYPE);
  let name = COLUMN_TYPES[code] || `TYPE ${code}`;
  if (code === 5) name = `VARCHAR(${Number(row.LENGTH) || 0})`;
  const flags = Number(row.FLAG) || 0;
  const notes = [];
  if (hasFlag(flags, FLAG_TAG_NAME)) notes.push('TAG NAME');
  if (hasFlag(flags, FLAG_BASETIME)) notes.push('BASETIME');
  if (hasFlag(flags, FLAG_SUMMARIZED)) notes.push('SUMMARIZED');
  if (hasFlag(flags, FLAG_METADATA)) notes.push('METADATA');
  return [name, ...notes].join(' ');
};

// The schema of a table: its owner (SYS, or another user), with the
// database's name in front for a mounted database.
const schemaOf = (row) => {
  const user = String(row.USER_NAME || 'SYS');
  const database = String(row.DATABASE_NAME || DEFAULT_DATABASE);
  return database.toUpperCase() === DEFAULT_DATABASE ? user : `${database}.${user}`;
};

// The tables the user can see (M$SYS_TABLES: TAG, LOG, LOOKUP and VOLATILE
// tables, by owner) with their columns (M$SYS_COLUMNS). Machbase's hidden
// parts of a table (its _RID column, a TAG table's data and metadata
// partitions) and Machbase Neo's own _NEO_ tables are left out. Machbase has
// no views and no foreign keys.
const extractSchema = async (conn) => {
  try {
    const tableRows = rowsAsObjects(
      await runStatement(
        conn,
        'SELECT T.NAME, T.TYPE, T.ID, T.DATABASE_ID, T.DATABASE_NAME, U.NAME AS USER_NAME FROM M$SYS_TABLES T, M$SYS_USERS U WHERE T.USER_ID = U.USER_ID AND T.FLAG = 0 ORDER BY T.DATABASE_ID, U.NAME, T.NAME',
      ),
    );
    const columnRows = rowsAsObjects(
      await runStatement(
        conn,
        'SELECT DATABASE_ID, TABLE_ID, ID, NAME, TYPE, LENGTH, PRECISION, SCALE, FLAG FROM M$SYS_COLUMNS ORDER BY DATABASE_ID, TABLE_ID, ID',
      ),
    );
    const keyOf = (databaseId, tableId) => `${databaseId}:${tableId}`;
    const columnsByTable = new Map();
    columnRows.forEach((row) => {
      const name = String(row.NAME || '');
      // _RID, _ARRIVAL_TIME and the like are Machbase's hidden columns.
      if (!name || name.startsWith('_')) return;
      const key = keyOf(row.DATABASE_ID, row.TABLE_ID);
      const list = columnsByTable.get(key) || [];
      list.push(row);
      columnsByTable.set(key, list);
    });
    const tables = tableRows
      .filter((row) => !HIDDEN_TABLE.test(String(row.NAME || '')))
      .map((row) => {
        const columns = (columnsByTable.get(keyOf(row.DATABASE_ID, row.ID)) || [])
          .sort((a, b) => Number(a.ID) - Number(b.ID))
          .map((column, index) => {
            const flags = Number(column.FLAG) || 0;
            const key = hasFlag(flags, FLAG_PRIMARY_KEY) || hasFlag(flags, FLAG_TAG_NAME);
            return {
              name: String(column.NAME),
              typeName: columnTypeName(column),
              ordinalPosition: index + 1,
              primaryKeySequenceId: key ? 1 : 0,
              columnDisplaySize: Number(column.TYPE) === 5 ? Number(column.LENGTH) || 0 : 0,
              scale: Number(column.SCALE) || 0,
              precision: Number(column.PRECISION) || 0,
              columnProperties: [],
              autoincrement: false,
              primaryKey: key,
              // A TAG table's name and time, and a primary key, are never
              // null.
              nullable: !(key || hasFlag(flags, FLAG_BASETIME)),
              foreignKeys: [],
            };
          });
        return {
          name: String(row.NAME),
          type: TABLE_KINDS[Number(row.TYPE)] || 'TABLE',
          schema: schemaOf(row),
          columns,
        };
      });
    return { tables };
  } catch (error) {
    throw new Error(messageOf(error));
  }
};

// The server's engine version (V$VERSION), for the form's message.
const serverVersion = async (conn) => {
  const { rows } = await runStatement(conn, 'SELECT BINARY_SIGNATURE, EDITION FROM V$VERSION');
  if (!rows[0]) return '';
  const signature = String(rows[0][0] || '');
  const match = /^\d+(\.\d+)+/.exec(signature);
  const edition = rows[0][1] ? ` ${String(rows[0][1]).toLowerCase()}` : '';
  return `${match ? match[0] : signature}${edition ? ` (${edition.trim()} edition)` : ''}`;
};

const sameTarget = (a, b) =>
  hostOf(a).toLowerCase() === hostOf(b).toLowerCase() &&
  portOf(a) === portOf(b) &&
  usesHttps(a) === usesHttps(b) &&
  authOf(a) === authOf(b) &&
  (authOf(a) !== 'password' || trimmed(a.username).toUpperCase() === trimmed(b.username).toUpperCase());

const nameHint = (conn) => hostOf(conn) || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to Machbase Neo, a time-series database (Machbase SQL). ' +
  'Names are folded to upper case (quoted or not); a table belongs to its owner: SYS tables need no prefix, other users\' tables are OWNER.TABLE. ' +
  'Table kinds: TAG tables hold sensor series (CREATE TAG TABLE t (name VARCHAR(80) PRIMARY KEY, time DATETIME BASETIME, value DOUBLE SUMMARIZED) with optional METADATA (col ...)); ' +
  'LOG tables are append-only event tables (CREATE TABLE t (...)); LOOKUP and VOLATILE tables are small reference tables with a primary key (CREATE LOOKUP TABLE / CREATE VOLATILE TABLE). ' +
  "Query a tag table by tag and time: WHERE name = 'sensor1' AND time BETWEEN TO_DATE('2026-01-01 00:00:00') AND TO_DATE('2026-01-02 00:00:00'). " +
  "Time functions: TO_DATE(text [, 'YYYY-MM-DD HH24:MI:SS']), DATE_TRUNC('hour', time), ROLLUP('min', 1, time) on TAG tables, NOW, SYSDATE; date-times are nanoseconds since the epoch. " +
  'Limit rows with LIMIT n or LIMIT offset, n. Types: SHORT, INTEGER, LONG (and unsigned USHORT, UINTEGER, ULONG), FLOAT, DOUBLE, VARCHAR(n), TEXT, JSON, DATETIME, IPV4, IPV6, BINARY. ' +
  'DELETE on TAG and LOG tables removes rows by time (DELETE FROM t BEFORE TO_DATE(...)) or by tag; UPDATE works on LOOKUP and VOLATILE tables. ' +
  'There are no views, sequences or foreign keys. The catalog is in M$SYS_TABLES, M$SYS_COLUMNS and M$SYS_USERS; V$ tables show the server state. ' +
  'Run one statement at a time and always add LIMIT to exploratory queries.';

exports.activate = (api) => {
  // From here on Studio can save, test and query Machbase Neo connections,
  // show their tables and give the Rosetta CLI a JDBC URL. Machbase has no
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
    dispose: () => {
      logins.clear();
    },
    integrations: {
      'rosetta.rosetta-cli': rosettaSupport,
    },
  });
  // The server's version, shown after a successful test.
  api.ipc.handle('machbase:server-version', async (_event, conn) => {
    try {
      await validate(conn || {});
      return { ok: true, version: await serverVersion(conn || {}) };
    } catch (error) {
      return { ok: false, error: messageOf(error) };
    }
  });
  api.log.info('Machbase Neo connections are available');
};

exports.deactivate = () => {
  logins.clear();
};

// For the extension's own tests.
exports.internals = {
  descriptor,
  rosettaSupport,
  validate,
  test,
  query,
  extractSchema,
  serverVersion,
  runStatement,
  cancelByMarker,
  splitStatements,
  stripLeadingComments,
  withMarker,
  rowCountOf,
  parseJson,
  toCell,
  nanosText,
  cleanError,
  columnTypeName,
  schemaOf,
  uniqueNames,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  logins,
  hooks,
  TIME_FORMAT,
};
