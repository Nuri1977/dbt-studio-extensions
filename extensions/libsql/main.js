// Main-process half of the libSQL and Turso extension: how Studio reaches a
// libSQL server (sqld, self-hosted or in Docker) or a Turso database.
//
// Everything goes over Hrana over HTTP, the HTTP API of sqld and Turso, with
// Node's own http and https, so the extension has no driver to bundle and
// installs as it is. A run is one POST /v2/pipeline: its statements go in
// one `batch` request (each step runs only when the one before it succeeded),
// then `close`. They share one connection, so BEGIN ... COMMIT in a run
// works; the grid shows the last statement's rows.
//
// A saved connection looks like:
//   { type: 'libsql', name, url, token, showSystemTables }
//
// url is the database URL as Turso and sqld give it: libsql://, https://,
// http://, wss:// or ws:// (a libsql:// URL is reached over https). token is
// an auth token (a JWT): Turso needs one; a sqld started without
// --auth-jwt-key-file takes none.
//
// libSQL is a fork of SQLite and its SQL is SQLite's. There is no dbt
// adapter for a libSQL server, so the extension offers no dbt profile.

const http = require('node:http');
const https = require('node:https');

const CONNECT_TIMEOUT_MS = 30000;
const MAX_ROWS = 10000;
const USER_AGENT = 'rosetta-dbt-studio-libsql/0.1.0';

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'libsql',
  displayName: 'libSQL and Turso',
  aliases: ['turso', 'sqld', 'libsql-server'],
  // There is no dbt adapter for a libSQL server.
  capabilities: { dbt: false },
  // SQLite's SQL: "double" quotes, names keep their case.
  sql: { rules: { quote: 'double', folding: 'none', limit: 'limit' } },
  lineageDialect: 'sqlite',
};

const trimmed = (value) => (value == null ? '' : String(value).trim());

// The HTTP base URL of the database: libsql:// and wss:// become https://,
// ws:// becomes http://, and a URL without a scheme gets https:// (http://
// for localhost). Query strings (?authToken=...) are left off.
const parseUrl = (value) => {
  let text = trimmed(value);
  if (!text) return null;
  if (!/^[a-z]+:\/\//i.test(text)) text = `${/^(localhost|127\.|\[::1\])/i.test(text) ? 'http' : 'https'}://${text}`;
  text = text.replace(/^libsql:\/\//i, 'https://').replace(/^wss:\/\//i, 'https://').replace(/^ws:\/\//i, 'http://');
  try {
    const url = new URL(text);
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    return url;
  } catch {
    return null;
  }
};
const baseOf = (conn) => {
  const url = parseUrl(conn.url);
  if (!url) return '';
  return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, '')}`;
};
const tokenOf = (conn) => trimmed(conn.token).replace(/^Bearer\s+/i, '');

// ------------------------------------------------------------ the transport

// One HTTP request. Replaced in the tests.
// Only reaching the server has a time limit: sqld answers when the
// statements are done, and a query may run as long as it needs (Stop ends it).
const realTransport = (url, { method, headers, body }, signal) =>
  new Promise((resolve, reject) => {
    const target = new URL(url);
    const client = target.protocol === 'https:' ? https : http;
    let connected = false;
    const request = client.request(
      target,
      { method, headers: body === undefined ? headers : { ...headers, 'Content-Length': Buffer.byteLength(body) } },
      (response) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () => resolve({ status: response.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
        response.on('error', reject);
      },
    );
    const timer = setTimeout(() => {
      if (!connected) request.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }));
    }, CONNECT_TIMEOUT_MS);
    request.on('socket', (socket) => {
      const ready = () => {
        connected = true;
      };
      if (socket.connecting) socket.once(target.protocol === 'https:' ? 'secureConnect' : 'connect', ready);
      else ready();
    });
    const onAbort = () => request.destroy(Object.assign(new Error('Query cancelled'), { cancelled: true }));
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    request.on('error', reject);
    request.on('close', () => {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
    });
    request.end(body);
  });

let transport = null;
const send = (url, options, signal) => (transport || realTransport)(url, options, signal);

const headersOf = (conn, extra = {}) => {
  const headers = { 'User-Agent': USER_AGENT, Accept: 'application/json', ...extra };
  const token = tokenOf(conn);
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
};

// The server's words for an HTTP error: sqld answers {"error": "..."} or
// plain text.
const httpError = (response) => {
  const text = String(response.body || '').trim();
  let message = text;
  try {
    const json = JSON.parse(text);
    if (json && json.error) message = typeof json.error === 'string' ? json.error : json.error.message || JSON.stringify(json.error);
  } catch {
    // plain text
  }
  if (response.status === 401 || response.status === 403) {
    return Object.assign(
      new Error(`The server did not accept the auth token (HTTP ${response.status}${message ? `: ${message.slice(0, 200)}` : ''}). Turso needs a database token (turso db tokens create <db>); a sqld without JWT keys takes none.`),
      { auth: true, status: response.status },
    );
  }
  if (response.status === 404) {
    return Object.assign(new Error(`The server has no Hrana HTTP API at this URL (HTTP 404${message ? `: ${message.slice(0, 200)}` : ''}). Is this a libSQL server or Turso database URL?`), { status: 404 });
  }
  return Object.assign(new Error(message ? `${message.slice(0, 500)} (HTTP ${response.status})` : `The server answered HTTP ${response.status}`), { status: response.status });
};

// A Hrana error object as an Error: SQLite's message, with its code.
const hranaError = (error) => {
  const message = (error && error.message) || 'libSQL error';
  return Object.assign(new Error(message), { code: error && error.code });
};

// POST /v2/pipeline with these requests (a `close` is added). Answers the
// results, or throws the first error.
const pipeline = async (conn, requests, signal) => {
  const body = JSON.stringify({ baton: null, requests: [...requests, { type: 'close' }] });
  let response;
  try {
    response = await send(`${baseOf(conn)}/v2/pipeline`, { method: 'POST', headers: headersOf(conn, { 'Content-Type': 'application/json' }), body }, signal);
  } catch (error) {
    if ((signal && signal.aborted) || (error && error.cancelled)) throw Object.assign(new Error('Query cancelled'), { cancelled: true });
    throw error;
  }
  if (response.status < 200 || response.status >= 300) throw httpError(response);
  let json;
  try {
    json = JSON.parse(response.body);
  } catch {
    throw new Error(`The server at ${baseOf(conn)} did not answer with JSON. Is this a libSQL server or Turso database URL?`);
  }
  if (!json || !Array.isArray(json.results)) throw new Error('The server answered something other than a Hrana pipeline result');
  return json.results;
};

// ------------------------------------------------------------- results

// A Hrana value as a grid cell: integers as numbers (text past 2^53, so no
// digit is lost), floats as numbers, text as text, blobs as 0x and hex.
const toCell = (value) => {
  if (!value || value.type === 'null') return null;
  if (value.type === 'integer') {
    const n = Number(value.value);
    return Number.isSafeInteger(n) ? n : String(value.value);
  }
  if (value.type === 'float') return typeof value.value === 'number' ? value.value : Number(value.value);
  if (value.type === 'blob') return `0x${Buffer.from(String(value.base64 || ''), 'base64').toString('hex')}`;
  return value.value === undefined ? null : value.value;
};

const STORAGE_CLASS = { integer: 'INTEGER', float: 'REAL', text: 'TEXT', blob: 'BLOB' };

// Column names for a row object: SQL allows repeated ones (SELECT 1, 1).
const uniqueNames = (cols) => {
  const seen = new Map();
  return cols.map((col, index) => {
    const base = col && col.name ? String(col.name) : `column${index + 1}`;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
};

// A statement result as Studio's table. A column's type is its declared
// type (decltype) when it has one, else the storage class of its first value.
const toTable = (result, cap) => {
  const cols = (result && result.cols) || [];
  const rows = (result && result.rows) || [];
  const names = uniqueNames(cols);
  const limit = Math.min(cap || MAX_ROWS, MAX_ROWS);
  const fields = names.map((name, index) => {
    let type = cols[index] && cols[index].decltype ? String(cols[index].decltype) : '';
    if (!type) {
      const first = rows.find((row) => row[index] && row[index].type !== 'null');
      type = first ? STORAGE_CLASS[first[index].type] || '' : '';
    }
    return { name, type };
  });
  return {
    fields,
    data: rows.slice(0, limit).map((row) => Object.fromEntries(names.map((name, index) => [name, toCell(row[index])]))),
    affected: result ? result.affected_row_count : 0,
  };
};

// -------------------------------------------------------- the statements

// The words of `sql` outside parentheses, strings, quoted names and
// comments, upper case.
function topLevelWords(sql) {
  const words = [];
  let depth = 0;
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
      while (j < sql.length && !(sql[j] === c && sql[j + 1] !== c)) j += sql[j] === c ? 2 : 1;
      i = j + 1;
    } else if (c === '[') {
      const end = sql.indexOf(']', i + 1);
      i = end < 0 ? sql.length : end + 1;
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

// The statements of a run, split at `;` outside strings, quoted names and
// comments. A CREATE TRIGGER keeps its BEGIN ... END body whole.
function splitStatements(sql) {
  const statements = [];
  let start = 0;
  let i = 0;
  let words = [];
  let depth = 0;
  const isTrigger = () => words[0] === 'CREATE' && words.slice(1, 4).includes('TRIGGER');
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
      while (j < sql.length && !(sql[j] === c && sql[j + 1] !== c)) j += sql[j] === c ? 2 : 1;
      i = j + 1;
    } else if (c === '[') {
      const end = sql.indexOf(']', i + 1);
      i = end < 0 ? sql.length : end + 1;
    } else if (/[A-Za-z_]/.test(c)) {
      let j = i;
      while (j < sql.length && /[A-Za-z0-9_$]/.test(sql[j])) j += 1;
      const word = sql.slice(i, j).toUpperCase();
      words.push(word);
      if (isTrigger()) {
        if (word === 'BEGIN' || word === 'CASE') depth += 1;
        if (word === 'END') depth -= 1;
      }
      i = j;
    } else if (c === ';' && !(isTrigger() && depth > 0)) {
      statements.push(sql.slice(start, i));
      start = i + 1;
      words = [];
      depth = 0;
      i += 1;
    } else {
      i += 1;
    }
  }
  statements.push(sql.slice(start));
  return statements.map((s) => s.trim()).filter((s) => topLevelWords(s).length);
}

// Does the statement only return rows (SELECT, VALUES, or WITH ... SELECT),
// so that it can be read through a LIMIT?
const isQuery = (statement) => {
  const words = topLevelWords(statement);
  if (words[0] === 'SELECT' || words[0] === 'VALUES') return true;
  if (words[0] !== 'WITH') return false;
  return !words.some((word) => ['INSERT', 'UPDATE', 'DELETE', 'REPLACE'].includes(word));
};

// A query cut to `cap` rows by the server, so a large table does not come
// over the wire whole. One row more is asked for, to know it was cut.
const capped = (statement, cap) => `SELECT * FROM (\n${statement}\n) LIMIT ${cap + 1}`;

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a cell with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// SQLite could run it, but not for a cell of several statements, a PRAGMA
// or a write, so the cell is unwrapped and its n becomes the cap of the
// last statement.

const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;

function studioPaging(sql) {
  if (typeof sql !== 'string') return { sql, cap: null };
  const wrapped = ROW_CAP_WRAPPER.exec(sql);
  if (!wrapped) return { sql, cap: null };
  return { sql: wrapped[1].replace(/[\s;]+$/, ''), cap: Number(wrapped[2]) };
}

// ---------------------------------------------------------- running them

// The statements of a run in one batch: each step runs only when the one
// before it succeeded. The last one, when it is a query, is read through a
// LIMIT of the cap. Answers the last statement's table.
const runStatements = async (conn, statements, { signal, cap } = {}) => {
  const limit = Math.min(cap || MAX_ROWS, MAX_ROWS);
  const steps = statements.map((statement, index) => {
    const last = index === statements.length - 1;
    const step = { stmt: { sql: last && isQuery(statement) ? capped(statement, limit) : statement, want_rows: last } };
    if (index > 0) step.condition = { type: 'ok', step: index - 1 };
    return step;
  });
  const [result] = await pipeline(conn, [{ type: 'batch', batch: { steps } }], signal);
  if (!result || result.type === 'error') throw hranaError(result && result.error);
  const batch = result.response && result.response.result;
  const errors = (batch && batch.step_errors) || [];
  const failed = errors.findIndex((error) => error);
  if (failed >= 0) {
    const error = hranaError(errors[failed]);
    if (statements.length > 1) error.message = `Statement ${failed + 1} of ${statements.length}: ${error.message}`;
    throw error;
  }
  const results = (batch && batch.step_results) || [];
  const last = results[results.length - 1];
  // A write (INSERT, UPDATE, DELETE) answers the rows it changed.
  if (last && !(last.cols || []).length && /^(INSERT|UPDATE|DELETE|REPLACE|WITH)$/.test(topLevelWords(statements[statements.length - 1])[0] || '')) {
    return { fields: [{ name: 'rows_affected', type: 'INTEGER' }], data: [{ rows_affected: Number(last.affected_row_count) || 0 }] };
  }
  return toTable(last, limit);
};

// One statement with no cap, as rows of plain values (for the Data tree).
const rowsOf = async (conn, sql, args = []) => {
  const [result] = await pipeline(conn, [{ type: 'execute', stmt: { sql, args: args.map((value) => ({ type: 'text', value: String(value) })) } }]);
  if (!result || result.type === 'error') throw hranaError(result && result.error);
  return toTable(result.response.result, Number.MAX_SAFE_INTEGER).data;
};

// ----------------------------------------------------- what Studio calls

const validate = async (conn) => {
  if (!trimmed(conn.url)) throw new Error('Database URL is required');
  if (!baseOf(conn)) {
    throw new Error('Database URL must be a libsql://, https://, http://, wss:// or ws:// address, such as libsql://mydb-myorg.turso.io or http://localhost:8080');
  }
};

// Errors in words a user can act on.
const messageOf = (error, conn = {}) => {
  if (!error) return 'Unknown error';
  const where = baseOf(conn) || 'the server';
  if (error.code === 'ECONNREFUSED') return `Nothing answers at ${where}. Is the libSQL server (sqld) running on this port?`;
  if (error.code === 'ENOTFOUND' || error.code === 'EAI_AGAIN') return `The host of ${where} was not found`;
  if (error.code === 'ETIMEDOUT') return `Could not reach ${where} within 30 seconds`;
  if (error.code === 'ECONNRESET' || error.code === 'EPROTO' || /wrong version number|packet length/i.test(error.message || '')) {
    return `${error.message}. Does the URL use the right scheme? A local sqld answers http://, Turso https:// (libsql:// URLs are reached over https).`;
  }
  if (error.code === 'SQLITE_BUSY' || /database is locked/i.test(error.message || '')) {
    return `${error.message}. Another write is running on this database; try again when it is done.`;
  }
  return error.message || String(error);
};

// The test runs SELECT 1 with the connection's settings.
const test = async (conn) => {
  await validate(conn);
  try {
    const { data } = await runStatements(conn, ['SELECT 1 AS ok']);
    return Boolean(data[0] && Number(data[0].ok) === 1);
  } catch (error) {
    throw new Error(messageOf(error, conn));
  }
};

const query = async (conn, studioSql, ctx) => {
  const paged = studioPaging(studioSql);
  const statements = splitStatements(String(paged.sql || ''));
  if (!statements.length) return { success: true, data: [], fields: [], rowCount: 0 };
  const controller = new AbortController();
  let cancelled = false;
  if (ctx && ctx.onCancelable) {
    // Hrana over HTTP has no cancel request: Stop drops the request, and
    // sqld interrupts the statements of a request whose connection closes
    // (a write is rolled back).
    ctx.onCancelable(async () => {
      cancelled = true;
      controller.abort();
    });
  }
  try {
    const table = await runStatements(conn, statements, { signal: controller.signal, cap: paged.cap });
    if (cancelled) return { success: false, error: 'Query cancelled' };
    return { success: true, data: table.data, fields: table.fields, rowCount: table.data.length };
  } catch (error) {
    if (cancelled || (error && error.cancelled)) return { success: false, error: 'Query cancelled' };
    return { success: false, error: messageOf(error, conn) };
  }
};

// ------------------------------------------------------------ Data tree

// Tables that SQLite and libSQL keep for themselves.
const isSystemTable = (name) => /^(sqlite_|libsql_|_litestream)/i.test(String(name));

const quoteText = (value) => `'${String(value).replace(/'/g, "''")}'`;
const quoteName = (value) => `"${String(value).replace(/"/g, '""')}"`;

// The schemas of the database (main, and any attached one; temp only when
// it holds something), each with its tables and views, their columns from
// pragma_table_xinfo (declared types, NOT NULL, primary key order, hidden
// and generated columns left out unless generated) and foreign keys from
// pragma_foreign_key_list.
const extractSchema = async (conn) => {
  try {
    const databases = (await rowsOf(conn, 'PRAGMA database_list')).map((row) => row.name).filter(Boolean);
    const tables = [];
    for (const schema of databases) {
      const master = schema === 'temp' ? 'sqlite_temp_master' : 'sqlite_master';
      const objects = await rowsOf(
        conn,
        `SELECT name, type FROM ${quoteName(schema)}.${master} WHERE type IN ('table', 'view') ORDER BY name`,
      );
      const shown = objects.filter((object) => conn.showSystemTables === true || !isSystemTable(object.name));
      if (!shown.length) continue;
      const columns = await rowsOf(
        conn,
        `SELECT m.name AS table_name, p.cid, p.name, p.type, p."notnull" AS not_null, p.pk, p.hidden
FROM ${quoteName(schema)}.${master} AS m, pragma_table_xinfo(m.name, ${quoteText(schema)}) AS p
WHERE m.type IN ('table', 'view')
ORDER BY m.name, p.cid`,
      );
      let keys = [];
      try {
        keys = await rowsOf(
          conn,
          `SELECT m.name AS table_name, f."table" AS ref_table, f."from" AS from_column, f."to" AS to_column
FROM ${quoteName(schema)}.${master} AS m, pragma_foreign_key_list(m.name, ${quoteText(schema)}) AS f
WHERE m.type = 'table'`,
        );
      } catch {
        // A server too old for table-valued pragmas with a schema: no keys.
      }
      shown.forEach((object) => {
        const own = columns.filter((column) => column.table_name === object.name && Number(column.hidden) !== 1);
        tables.push({
          name: object.name,
          type: object.type === 'view' ? 'VIEW' : 'TABLE',
          schema,
          columns: own.map((column, index) => {
            const foreignKeys = keys
              .filter((key) => key.table_name === object.name && key.from_column === column.name)
              .map((key) => ({ table: key.ref_table, column: key.to_column || '', schema }));
            const pk = Number(column.pk) || 0;
            return {
              name: column.name,
              typeName: column.type || '',
              ordinalPosition: index + 1,
              primaryKeySequenceId: pk,
              columnDisplaySize: 0,
              scale: 0,
              precision: 0,
              columnProperties: [],
              autoincrement: pk > 0 && /^integer$/i.test(String(column.type || '')),
              primaryKey: pk > 0,
              nullable: Number(column.not_null) !== 1 && pk === 0,
              foreignKeys,
            };
          }),
        });
      });
    }
    return { tables };
  } catch (error) {
    throw new Error(messageOf(error, conn));
  }
};

// The tables and views of the main database, for the form's list.
const listTables = async (conn) => {
  await validate(conn);
  try {
    const rows = await rowsOf(conn, "SELECT name FROM sqlite_master WHERE type IN ('table', 'view') ORDER BY name");
    return rows.map((row) => row.name).filter((name) => !isSystemTable(name));
  } catch (error) {
    throw new Error(messageOf(error, conn));
  }
};

// The server's version (sqld answers GET /version; Turso may not), for the
// form's note. Never throws.
const serverVersion = async (conn) => {
  try {
    const response = await send(`${baseOf(conn)}/version`, { method: 'GET', headers: headersOf(conn) });
    return response.status === 200 ? String(response.body || '').trim().slice(0, 100) : '';
  } catch {
    return '';
  }
};

const sameTarget = (a, b) => baseOf(a).toLowerCase() === baseOf(b).toLowerCase();

const nameHint = (conn) => {
  const url = parseUrl(conn.url);
  return (url && url.hostname.split('.')[0]) || conn.name;
};

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to a libSQL database (a fork of SQLite; Turso or a self-hosted sqld). Write SQLite SQL. ' +
  'Quote names with "double" quotes; names keep their case but are matched case-insensitively. Limit rows with LIMIT n OFFSET m. ' +
  'Types are flexible: a column has an affinity (INTEGER, REAL, TEXT, BLOB, NUMERIC) and any value can be stored; booleans are 0 and 1. ' +
  'Dates are TEXT (ISO 8601), REAL or INTEGER: use date(), time(), datetime(), strftime(\'%Y-%m\', col), julianday(), unixepoch() and modifiers such as datetime(\'now\', \'-7 days\'). ' +
  'JSON functions: json_extract(col, \'$.a\'), col ->> \'$.a\', json_each(), json_group_array(). ' +
  'There is no RIGHT JOIN before SQLite 3.39 and no stored procedures. Window functions, CTEs (WITH, WITH RECURSIVE), UPSERT (INSERT ... ON CONFLICT DO UPDATE) and RETURNING are supported. ' +
  'libSQL adds vector search: F32_BLOB(n) columns, vector32(\'[1,2,3]\'), vector_distance_cos(a, b) and libsql_vector_idx indexes. ' +
  'Tables are listed in sqlite_master (SELECT name FROM sqlite_master WHERE type = \'table\'); columns with PRAGMA table_info(\'t\') or pragma_table_info(\'t\'). ' +
  'Each run is its own connection with auto-commit: BEGIN ... COMMIT works within one run, and ATTACH does not carry over to the next run.';

exports.activate = (api) => {
  // From here on Studio can save, test and query libSQL and Turso
  // connections and show their tables. There is no dbt adapter, so there
  // is no dbt profile. Removed again when the extension is disabled.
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
  // The form's table list. It answers { ok: true, items, version } or
  // { ok: false, error }.
  api.ipc.handle('libsql:list-tables', async (_event, conn) => {
    try {
      const items = await listTables(conn || {});
      return { ok: true, items, version: await serverVersion(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('libSQL and Turso connections are available');
};

exports.deactivate = () => {};

// For the extension's own tests.
exports.internals = {
  descriptor,
  validate,
  test,
  query,
  extractSchema,
  listTables,
  serverVersion,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  toCell,
  toTable,
  splitStatements,
  topLevelWords,
  isQuery,
  studioPaging,
  baseOf,
  MAX_ROWS,
  realTransport,
  setTransport: (fake) => {
    transport = fake;
  },
};
