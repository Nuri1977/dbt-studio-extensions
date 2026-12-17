// Main-process half of the Apache Phoenix extension: how Studio reaches
// Apache Phoenix (SQL on Apache HBase) through the Phoenix Query Server.
//
// The Phoenix Query Server (PQS) is an Apache Avatica server: every call is
// one HTTP POST of a JSON request. The extension speaks Avatica's JSON
// serialization with Node's own http and https modules, so it has no driver
// to bundle and installs as it is. The server must run PQS with
// phoenix.queryserver.serialization=JSON (its default is PROTOBUF).
//
// A query is: openConnection, connectionSync (autoCommit on, so an UPSERT
// is written at once), createStatement, prepareAndExecute (with the first
// frame of rows), fetch for more frames, closeStatement, closeConnection.
// The Data tree uses Avatica's getTables and getColumns, which Phoenix
// answers from SYSTEM.CATALOG (with KEY_SEQ for primary-key columns).
//
// A saved connection looks like:
//   { type: 'phoenix', name, host, port, basePath, ssl,
//     trustServerCertificate, authType, username, password,
//     showSystemTables }
//
// authType is one of:
//   none     no sign-in
//   basic    user name and password: HTTP Basic, and sent as the Avatica
//            connection's user and password (for a PQS behind a proxy
//            that asks for them, or with custom authentication)
//
// There is no maintained dbt adapter for Phoenix, so the extension offers
// no dbt profile.

const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const crypto = require('node:crypto');

const DEFAULT_PORT = 8765;
const CONNECT_TIMEOUT_MS = 30000;
// The most rows a result shows; frames are read until then.
const MAX_ROWS = 10000;
const FRAME_ROWS = 1000;
const USER_AGENT = 'rosetta-dbt-studio-phoenix/0.1.0';
const AUTH_TYPES = ['none', 'basic'];

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'phoenix',
  displayName: 'Apache Phoenix',
  aliases: ['phoenix', 'apache-phoenix', 'phoenix-queryserver'],
  // No maintained dbt adapter exists for Phoenix.
  capabilities: { dbt: false },
  // Phoenix SQL: "double quoted" names, unquoted names fold to upper case.
  sql: { rules: { quote: 'double', folding: 'upper', limit: 'limit' } },
  lineageDialect: 'generic',
};

const trimmed = (value) => (value == null ? '' : String(value).trim());
const isSecure = (conn) => conn.ssl === true;
const hostOf = (conn) => trimmed(conn.host).replace(/^https?:\/\//i, '').replace(/[/:].*$/, '');
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const authOf = (conn) => (AUTH_TYPES.includes(conn.authType) ? conn.authType : 'none');
// The path PQS answers under: / unless phoenix.queryserver.base.path or a
// proxy puts it elsewhere.
const basePathOf = (conn) => {
  const path = trimmed(conn.basePath);
  if (!path || path === '/') return '/';
  return `/${path.replace(/^\/+/, '').replace(/\/+$/, '')}/`;
};
const urlOf = (conn) => `${isSecure(conn) ? 'https' : 'http'}://${hostOf(conn)}:${portOf(conn)}${basePathOf(conn)}`;

// ------------------------------------------------------------- Rosetta

// Phoenix's thin JDBC driver (org.apache.phoenix.queryserver.client.Driver,
// phoenix-queryserver-client) talks to the same server.
const rosettaSupport = {
  toJdbcUrl: (conn) => `jdbc:phoenix:thin:url=${urlOf(conn).replace(/\/$/, '')};serialization=JSON`,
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

const requestOptions = (conn, body) => {
  const secure = isSecure(conn);
  const headers = {
    'User-Agent': USER_AGENT,
    Accept: 'application/json',
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  };
  if (authOf(conn) === 'basic') {
    headers.Authorization = `Basic ${Buffer.from(`${trimmed(conn.username)}:${conn.password || ''}`).toString('base64')}`;
  }
  const options = {
    protocol: secure ? 'https:' : 'http:',
    hostname: hostOf(conn),
    port: portOf(conn),
    path: basePathOf(conn),
    method: 'POST',
    headers,
  };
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

// The useful part of a Phoenix error. Avatica sends
// "RuntimeException: org...TableNotFoundException: ERROR 1012 (42M03):
// Table undefined. tableName=NOPE -> TableNotFoundException: ...": the
// first "ERROR <code> (<state>): <text>" is kept, as "<text> (ERROR code)".
const cleanError = (text) => {
  let out = String(text || '').trim();
  const phoenix = /ERROR (\d+) \(([0-9A-Z]{5})\): ([\s\S]*?)(?= -> |$)/.exec(out);
  if (phoenix) return `${phoenix[3].trim()} (ERROR ${phoenix[1]})`;
  out = out.split(' -> ').find((part) => !/\(null exception message\)/.test(part)) || out;
  let before = null;
  while (before !== out) {
    before = out;
    out = out.replace(/^(?:[a-z][\w]*\.)*[A-Z][\w$]*(?:Exception|Error):\s*/, '').trim();
  }
  return out;
};

const avaticaError = (json) => {
  const text = json.errorMessage || (Array.isArray(json.exceptions) && json.exceptions[0] && String(json.exceptions[0]).split('\n')[0]) || 'The Query Server answered an error';
  return Object.assign(new Error(cleanError(text)), { avatica: true, errorCode: json.errorCode, sqlState: json.sqlState, raw: text });
};

// One Avatica request: { request: 'openConnection', ... } -> its answer.
const call = async (conn, request, signal) => {
  const body = JSON.stringify(request);
  const response = await send(requestOptions(conn, body), body, signal);
  const text = String(response.body || '').trim();
  if (response.status === 401) {
    throw Object.assign(new Error('The sign-in was not accepted (check the user and password)'), { auth: true });
  }
  if (response.status === 403) throw Object.assign(new Error('The Query Server refused the request (HTTP 403 Forbidden)'), { status: 403 });
  let json = null;
  try {
    json = text ? parseJson(text) : null;
  } catch {
    json = null;
  }
  if (!json || typeof json !== 'object' || typeof json.response !== 'string') {
    if (/^\x0a/.test(String(response.body || '')) || /protobuf/i.test(text) || (response.headers && /protobuf/i.test(String(response.headers['content-type'] || '')))) {
      throw Object.assign(new Error('The Query Server answered in protobuf'), { protobuf: true });
    }
    const words = text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
    throw Object.assign(new Error(`The server did not answer as a Phoenix Query Server (HTTP ${response.status}${words ? `: ${words}` : ''})`), {
      notAvatica: true,
      status: response.status,
    });
  }
  if (json.response === 'error') throw avaticaError(json);
  return json;
};

// ------------------------------------------------------------- results

// Days since 1970-01-01 (Avatica's DATE) and milliseconds (TIMESTAMP,
// TIME), shown in UTC as Phoenix stores them.
const pad = (n, width = 2) => String(n).padStart(width, '0');
const dateText = (days) => {
  const d = new Date(Number(days) * 86400000);
  return Number.isNaN(d.getTime()) ? String(days) : `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};
const timeText = (ms) => {
  const d = new Date(Number(ms));
  return Number.isNaN(d.getTime()) ? String(ms) : `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
};
const timestampText = (ms) => {
  const d = new Date(Number(ms));
  if (Number.isNaN(d.getTime())) return String(ms);
  const base = `${dateText(Math.floor(Number(ms) / 86400000))} ${timeText(ms)}`;
  return d.getUTCMilliseconds() ? `${base}.${pad(d.getUTCMilliseconds(), 3)}` : base;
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

// A cell for the grid from an Avatica JSON value and its column type.
const toCell = (value, column) => {
  if (value === null || value === undefined) return null;
  const type = (column && column.type) || {};
  const name = String(type.name || '').toUpperCase().replace(/^UNSIGNED_/, '');
  if (Array.isArray(value)) return JSON.stringify(value);
  if (type.rep === 'BYTE_STRING' || name === 'VARBINARY' || name === 'BINARY') {
    return `0x${Buffer.from(String(value), 'base64').toString('hex')}`;
  }
  if (name === 'DATE') return typeof value === 'number' || /^-?\d+$/.test(value) ? dateText(value) : String(value);
  if (name === 'TIME') return typeof value === 'number' ? timeText(value) : String(value);
  if (name === 'TIMESTAMP') return typeof value === 'number' || /^-?\d+$/.test(value) ? timestampText(value) : String(value);
  if (name === 'DECIMAL') return decimalText(value, Number(column.scale) || 0);
  if (typeof value === 'object') return JSON.stringify(value);
  return value;
};

// The type label of a column: Phoenix's own type name, with precision and
// scale for DECIMAL.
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
  return statements.map((s) => s.trim()).filter((s) => s && !/^(--[^\n]*\n?|\/\*[\s\S]*?\*\/|\s)*$/.test(s));
}

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a cell with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// Phoenix takes a derived table, but the cell may be an UPSERT or DDL, so
// the wrapper is taken off and the cell runs as written, with at most n
// rows read.

const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;

// { sql, cap }: the statement to run, and the most rows to show.
function studioPaging(sql) {
  if (typeof sql !== 'string') return { sql, cap: null };
  const wrapped = ROW_CAP_WRAPPER.exec(sql);
  if (!wrapped) return { sql, cap: null };
  return { sql: wrapped[1].replace(/[\s;]+$/, ''), cap: Number(wrapped[2]) };
}

// ---------------------------------------------------- an Avatica session

const credentials = (conn) => (authOf(conn) === 'basic' ? { user: trimmed(conn.username), password: conn.password || '' } : {});

// Opens a connection with autoCommit on and a statement in it:
// { connectionId, statementId }.
const openSession = async (conn, signal) => {
  const connectionId = crypto.randomUUID();
  const session = { connectionId, statementId: null };
  try {
    await call(conn, { request: 'openConnection', connectionId, info: credentials(conn) }, signal);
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
  const frame = result.firstFrame || { rows: [], done: true, offset: 0 };
  const rows = [...(frame.rows || [])];
  let done = frame.done !== false;
  while (!done && rows.length < cap && !(isCancelled && isCancelled())) {
    const next = await call(
      conn,
      {
        request: 'fetch',
        connectionId: result.connectionId,
        statementId: result.statementId,
        offset: rows.length,
        fetchMaxRowCount: Math.min(FRAME_ROWS, cap - rows.length),
      },
      signal,
    );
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
      // Without it the first frame comes back empty and marked done.
      maxRowsInFirstFrame: Math.min(FRAME_ROWS, cap),
    },
    signal,
  );
  if (answer.missingStatement) throw new Error('The Query Server lost the statement (it may have restarted). Run the query again.');
  const result = (answer.results || [])[0];
  if (!result) return { signature: null, rows: [], updateCount: -1 };
  return readResult(conn, result, { cap, signal, isCancelled });
};

// A result as Studio's grid: rows, or one UPDATED row for a write.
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
  if (authOf(conn) === 'basic' && !trimmed(conn.username)) throw new Error('User is required');
};

// Errors in words a user can act on.
const messageOf = (error, conn) => {
  if (!error) return 'Unknown error';
  if (error.auth && conn && authOf(conn) === 'none') {
    return 'This Query Server asks for a sign-in: choose "User name and password"';
  }
  if (error.protobuf) {
    return 'The Query Server answers in protobuf. Set phoenix.queryserver.serialization=JSON in its hbase-site.xml and restart it.';
  }
  if (error.code === 'ECONNREFUSED') {
    return `Nothing answers at ${error.address || 'the host'}:${error.port || ''}. Is the Phoenix Query Server running on this port (8765)?`;
  }
  if (error.code === 'ENOTFOUND') return `The host ${error.hostname || error.address || ''} was not found`;
  if (error.code === 'ETIMEDOUT') return `Could not reach ${error.address || 'the host'}:${error.port || ''} within 30 seconds`;
  if (/wrong version number/i.test(error.message || '')) {
    return 'The server does not answer HTTPS on this port. Is "Use HTTPS" set to match the Query Server?';
  }
  if (error.code === 'ECONNRESET' || error.code === 'EPROTO' || error.code === 'HPE_INVALID_CONSTANT') {
    return `${String(error.message || error.code).trim().replace(/[.:]+$/, '')}. Is "Use HTTPS" set to match the Query Server?`;
  }
  if (/self[- ]signed|unable to verify|certificate/i.test(error.message || '')) {
    return `${error.message}. For a server with its own certificate, tick "Trust the server certificate".`;
  }
  if (/NoSuchConnectionException/.test(error.message || '')) {
    return 'The Query Server lost the connection (it may have restarted). Run the query again.';
  }
  return error.message || String(error);
};

// The server's version, from Avatica's databaseProperties request.
const serverVersion = async (conn, session) => {
  try {
    const answer = await call(conn, { request: 'databaseProperties', connectionId: session.connectionId });
    // { map: { GET_DATABASE_PRODUCT_VERSION: '5.2', ... } }; older servers
    // wrap each value as { value }.
    const map = answer.map || {};
    const valueOf = (name) => {
      const key = Object.keys(map).find((k) => k === name || k.endsWith(`.${name}`));
      if (!key) return null;
      const raw = map[key];
      const value = raw && typeof raw === 'object' && 'value' in raw ? raw.value : raw;
      return value === null || value === undefined || value === '' ? null : String(value);
    };
    const version = valueOf('GET_DATABASE_PRODUCT_VERSION');
    if (!version) return null;
    const avatica = valueOf('AVATICA_VERSION');
    return `${valueOf('GET_DATABASE_PRODUCT_NAME') || 'Phoenix'} ${version}${avatica ? ` (Avatica ${avatica})` : ''}`;
  } catch {
    return null;
  }
};

// The test opens a connection and runs SELECT 1 from SYSTEM.CATALOG (Phoenix
// needs a FROM).
const test = async (conn) => {
  await validate(conn);
  let session = null;
  try {
    session = await openSession(conn);
    const outcome = await executeStatement(conn, session, 'SELECT 1 FROM SYSTEM.CATALOG LIMIT 1', { cap: 1 });
    return Boolean(outcome.rows[0] && Number(outcome.rows[0][0]) === 1);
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
      if (session) await close();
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

// Rows of a metadata answer (a result set) as objects. Phoenix names some
// columns with an expression, such as "SQLTableType(TABLE_TYPE)": the name
// inside the parentheses is used.
const metaRows = async (conn, answer) => {
  const outcome = await readResult(conn, answer, { cap: 1000000 });
  const names = ((outcome.signature && outcome.signature.columns) || []).map((column) => {
    const name = String(column.columnName || column.label || '');
    const inner = /\(([A-Z_]+)\)$/.exec(name);
    return inner ? inner[1] : name;
  });
  return outcome.rows.map((row) => Object.fromEntries(names.map((name, index) => [name, row[index]])));
};

const TABLE_TYPES = { TABLE: 'TABLE', VIEW: 'VIEW', 'SYSTEM TABLE': 'TABLE' };
const isSystem = (row) => row.TABLE_SCHEM === 'SYSTEM' || row.TABLE_TYPE === 'SYSTEM TABLE';
const schemaName = (value) => (value === null || value === undefined || value === '' ? '' : String(value));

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
    columnProperties: column.COLUMN_FAMILY ? [{ name: 'columnFamily', value: String(column.COLUMN_FAMILY) }] : [],
    autoincrement: false,
    primaryKey,
    nullable: !primaryKey && Number(column.NULLABLE) !== 0,
    foreignKeys: [],
  };
};

// Tables and views (getTables) under their schemas, with their columns
// (getColumns), primary-key columns marked from KEY_SEQ. Indexes and
// sequences are left out; SYSTEM tables only on request. A table without
// a schema is under "(default)".
const extractSchema = async (conn) => {
  let session = null;
  try {
    await validate(conn);
    session = await openSession(conn);
    const tableAnswer = await call(conn, {
      request: 'getTables',
      connectionId: session.connectionId,
      catalog: null,
      schemaPattern: null,
      tableNamePattern: null,
      typeList: null,
    });
    const tables = (await metaRows(conn, tableAnswer)).filter(
      (row) => TABLE_TYPES[row.TABLE_TYPE] && (conn.showSystemTables === true || !isSystem(row)),
    );
    const columnAnswer = await call(conn, {
      request: 'getColumns',
      connectionId: session.connectionId,
      catalog: null,
      schemaPattern: null,
      tableNamePattern: null,
      columnNamePattern: null,
    });
    const bucket = new Map();
    (await metaRows(conn, columnAnswer)).forEach((column) => {
      const key = `${schemaName(column.TABLE_SCHEM)}.${column.TABLE_NAME}`;
      if (!bucket.has(key)) bucket.set(key, []);
      bucket.get(key).push(column);
    });
    return {
      tables: tables
        .sort((a, b) => `${schemaName(a.TABLE_SCHEM)}.${a.TABLE_NAME}`.localeCompare(`${schemaName(b.TABLE_SCHEM)}.${b.TABLE_NAME}`))
        .map((table) => {
          const columns = (bucket.get(`${schemaName(table.TABLE_SCHEM)}.${table.TABLE_NAME}`) || []).sort(
            (a, b) => Number(a.ORDINAL_POSITION) - Number(b.ORDINAL_POSITION),
          );
          return {
            name: table.TABLE_NAME,
            type: TABLE_TYPES[table.TABLE_TYPE],
            schema: schemaName(table.TABLE_SCHEM) || '(default)',
            columns: columns.map(toStudioColumn),
          };
        }),
    };
  } catch (error) {
    throw new Error(messageOf(error, conn));
  } finally {
    await closeSession(conn, session);
  }
};

// The schemas that hold tables (getTables), for the form's picker.
const listSchemas = async (conn) => {
  let session = null;
  try {
    session = await openSession(conn);
    const answer = await call(conn, {
      request: 'getTables',
      connectionId: session.connectionId,
      catalog: null,
      schemaPattern: null,
      tableNamePattern: null,
      typeList: null,
    });
    const rows = await metaRows(conn, answer);
    const version = await serverVersion(conn, session);
    const schemas = Array.from(
      new Set(
        rows
          .filter((row) => TABLE_TYPES[row.TABLE_TYPE] && (conn.showSystemTables === true || !isSystem(row)))
          .map((row) => schemaName(row.TABLE_SCHEM) || '(default)'),
      ),
    ).sort();
    return { schemas, version };
  } finally {
    await closeSession(conn, session);
  }
};

const sameTarget = (a, b) =>
  hostOf(a).toLowerCase() === hostOf(b).toLowerCase() &&
  portOf(a) === portOf(b) &&
  isSecure(a) === isSecure(b) &&
  basePathOf(a) === basePathOf(b);

const nameHint = (conn) => hostOf(conn).split('.')[0] || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to Apache Phoenix (SQL on Apache HBase) through the Phoenix Query Server. ' +
  'Queries are Phoenix SQL. Writes use UPSERT INTO t (cols) VALUES (...) or UPSERT INTO t SELECT ...; there is no INSERT or UPDATE. ' +
  'DELETE FROM t WHERE ... works. Every table has a PRIMARY KEY (the HBase row key): ' +
  'CREATE TABLE s.t (id BIGINT NOT NULL PRIMARY KEY, name VARCHAR) or CONSTRAINT pk PRIMARY KEY (a, b). ' +
  'Unquoted names are upper case; quote others with "double quotes". Tables are named SCHEMA.TABLE. ' +
  'Always add LIMIT n to a SELECT, and filter on leading primary-key columns where you can (others scan the table). ' +
  'Dates: TO_DATE(\'2026-01-02\'), TO_TIMESTAMP(\'2026-01-02 10:00:00\'), CURRENT_DATE(), NOW(). ' +
  'Every SELECT needs a FROM (use SYSTEM.CATALOG LIMIT 1 for constants). ' +
  'Metadata is in SYSTEM.CATALOG. One statement runs per request; several separated by ; run in turn.';

exports.activate = (api) => {
  // From here on Studio can save, test and query Phoenix connections and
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
    dispose: () => {},
    integrations: {
      'rosetta.rosetta-cli': rosettaSupport,
    },
  });
  // The form's schema list. It answers { ok: true, items, version } or
  // { ok: false, error }.
  api.ipc.handle('phoenix:list-schemas', async (_event, conn) => {
    try {
      await validate(conn || {});
      const { schemas, version } = await listSchemas(conn || {});
      return { ok: true, items: schemas, version };
    } catch (error) {
      return { ok: false, error: messageOf(error, conn || {}) };
    }
  });
  api.log.info('Apache Phoenix connections are available');
};

exports.deactivate = () => {};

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
  toCell,
  toTable,
  splitStatements,
  studioPaging,
  requestOptions,
  basePathOf,
  urlOf,
  MAX_ROWS,
  setTransport: (fake) => {
    transport = fake;
  },
};
