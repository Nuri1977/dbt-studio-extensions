// Main-process half of the Azure Data Explorer (Kusto) extension: how Studio
// reaches a Kusto cluster (an Azure Data Explorer cluster, or the Kusto
// emulator in Docker) and its databases.
//
// Everything goes over Kusto's REST API with fetch, so the extension has no
// driver to bundle and installs as it is:
//   - queries (KQL, or Kusto's T-SQL subset for a run that starts with
//     SELECT or WITH) go to POST /v2/rest/query; the answer is a list of
//     frames, and the last primary result is shown;
//   - management commands (a run that starts with a dot, such as
//     `.show tables`) go to POST /v1/rest/mgmt.
// Every request carries a client request id of its own (x-ms-client-request-id),
// so Stop can end it on the server with `.cancel query "<id>"`.
//
// A saved connection looks like:
//   { type: 'kusto', name, clusterUrl, database, authType, token, tenantId,
//     clientId, password, azPath, queryTimeout }
//
// authType is one of:
//   none     no sign-in (the Kusto emulator)
//   token    an Azure AD (Microsoft Entra) access token for the cluster,
//            sent as Authorization: Bearer <token>
//   app      an app registration: tenant, client id and client secret
//            (`password`); the token comes from login.microsoftonline.com
//   azcli    the Azure CLI on this computer (`az login` first); the token
//            comes from `az account get-access-token --resource <cluster>`
//
// There is no dbt adapter for Kusto, so the extension offers no dbt profile.

const { randomUUID } = require('node:crypto');
const { execFile } = require('node:child_process');
const http = require('node:http');
const https = require('node:https');

const DEFAULT_CLUSTER = 'http://localhost:8080';
const MAX_ROWS = 10000;
const CONNECT_TIMEOUT_MS = 30000;
const CANCEL_TIMEOUT_MS = 10000;
const TOKEN_COMMAND_TIMEOUT_MS = 60000;
const AUTH_TYPES = ['none', 'token', 'app', 'azcli'];
const APP_NAME = 'RosettaDbtStudio';
const CLIENT_VERSION = 'rosetta-dbt-studio-kusto/0.1.0';
// Functions with no parameters show as views; their columns come from one
// `getschema` query each, for at most this many of them.
const MAX_FUNCTION_SCHEMAS = 100;

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'kusto',
  displayName: 'Azure Data Explorer (Kusto)',
  aliases: ['adx', 'azure-data-explorer', 'kql'],
  // There is no dbt adapter for Kusto.
  capabilities: { dbt: false },
  // Studio writes T-SQL for the Data tree menu (SELECT TOP 100 * FROM
  // [database].[table]), which Kusto's T-SQL subset runs.
  sql: { rules: { quote: 'bracket', folding: 'none', limit: 'top' } },
  lineageDialect: 'generic',
};

const trimmed = (value) => (value == null ? '' : String(value).trim());
const authOf = (conn) => (AUTH_TYPES.includes(conn.authType) ? conn.authType : 'none');

// The cluster's base URL: scheme and host (and port), no path. A URL pasted
// with a database path (https://help.kusto.windows.net/Samples) keeps only
// its base; databaseOf reads the database from it when the field is empty.
const parseCluster = (value) => {
  let text = trimmed(value);
  if (!text) return null;
  if (!/^[a-z]+:\/\//i.test(text)) text = `https://${text}`;
  try {
    const url = new URL(text);
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    return url;
  } catch {
    return null;
  }
};
const clusterOf = (conn) => {
  const url = parseCluster(conn.clusterUrl);
  return url ? `${url.protocol}//${url.host}` : '';
};
const databaseOf = (conn) => {
  const own = trimmed(conn.database);
  if (own) return own;
  const url = parseCluster(conn.clusterUrl);
  const fromPath = url ? decodeURIComponent(url.pathname.replace(/^\/+|\/+$/g, '')) : '';
  return fromPath && !fromPath.includes('/') ? fromPath : '';
};
const timeoutOf = (conn) => {
  const seconds = Number(conn.queryTimeout);
  return Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
};

// A timespan as Kusto writes it: [d.]hh:mm:ss.
const timespan = (seconds) => {
  const days = Math.floor(seconds / 86400);
  const rest = seconds % 86400;
  const pad = (n) => String(n).padStart(2, '0');
  const time = `${pad(Math.floor(rest / 3600))}:${pad(Math.floor((rest % 3600) / 60))}:${pad(rest % 60)}`;
  return days ? `${days}.${time}` : time;
};

// --------------------------------------------------------- sign-in

// Kept by the tests to stand in for fetch, the Azure CLI and request ids.
const hooks = {
  fetch: (...args) => fetch(...args),
  execFile: (file, args, options) =>
    new Promise((resolve, reject) => {
      execFile(file, args, options, (error, stdout, stderr) => {
        if (error) reject(Object.assign(error, { stderr: String(stderr || '') }));
        else resolve(String(stdout || ''));
      });
    }),
  newId: () => `${APP_NAME};${randomUUID()}`,
  now: () => Date.now(),
};

// Tokens fetched for an app registration or from the Azure CLI, kept until
// five minutes before they expire. Keyed by everything that makes them.
const tokenCache = new Map();

const cachedToken = async (key, fetchToken) => {
  const hit = tokenCache.get(key);
  if (hit && hit.expiresAt - 5 * 60 * 1000 > hooks.now()) return hit.token;
  const fresh = await fetchToken();
  tokenCache.set(key, fresh);
  return fresh.token;
};

// The client credentials flow of Microsoft Entra ID, for the cluster's
// resource (scope <cluster>/.default).
const appToken = (conn) => {
  const tenant = trimmed(conn.tenantId);
  const clientId = trimmed(conn.clientId);
  const cluster = clusterOf(conn);
  return cachedToken(`app|${tenant}|${clientId}|${cluster}|${conn.password || ''}`, async () => {
    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: clientId,
      client_secret: String(conn.password || ''),
      scope: `${cluster}/.default`,
    });
    let response;
    try {
      response = await hooks.fetch(`https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: body.toString(),
        signal: AbortSignal.timeout(CONNECT_TIMEOUT_MS),
      });
    } catch (error) {
      throw new Error(`Could not reach login.microsoftonline.com for a token: ${error.message}`);
    }
    let json = {};
    try {
      json = JSON.parse(await response.text());
    } catch {
      json = {};
    }
    if (!response.ok || !json.access_token) {
      const reason = json.error_description ? String(json.error_description).split('\n')[0] : `HTTP ${response.status}`;
      throw Object.assign(new Error(`Microsoft Entra ID did not give a token for the app registration: ${reason}`), { auth: true });
    }
    return { token: json.access_token, expiresAt: hooks.now() + (Number(json.expires_in) || 3600) * 1000 };
  });
};

// A token from the Azure CLI of this computer, for the cluster.
const cliToken = (conn) => {
  const az = trimmed(conn.azPath) || (process.platform === 'win32' ? 'az.cmd' : 'az');
  const cluster = clusterOf(conn);
  const tenant = trimmed(conn.tenantId);
  return cachedToken(`azcli|${az}|${cluster}|${tenant}`, async () => {
    const args = ['account', 'get-access-token', '--resource', cluster, '--output', 'json'];
    if (tenant) args.push('--tenant', tenant);
    let stdout;
    try {
      stdout = await hooks.execFile(az, args, { timeout: TOKEN_COMMAND_TIMEOUT_MS, windowsHide: true, shell: process.platform === 'win32' });
    } catch (error) {
      if (error.code === 'ENOENT') {
        throw new Error(`The Azure CLI (${az}) was not found. Install it, run "az login", or set its path under Advanced settings.`);
      }
      const reason = trimmed(error.stderr).split('\n').find((line) => line.trim()) || error.message;
      throw Object.assign(new Error(`The Azure CLI gave no token: ${reason}. Run "az login" first.`), { auth: true });
    }
    let json;
    try {
      json = JSON.parse(stdout);
    } catch {
      throw new Error('The Azure CLI answered something that is not JSON');
    }
    const expires = Number(json.expires_on) ? Number(json.expires_on) * 1000 : Date.parse(json.expiresOn || '') || hooks.now() + 3600 * 1000;
    return { token: json.accessToken, expiresAt: expires };
  });
};

const bearerOf = async (conn) => {
  const auth = authOf(conn);
  if (auth === 'token') return trimmed(conn.token).replace(/^Bearer\s+/i, '');
  if (auth === 'app') return appToken(conn);
  if (auth === 'azcli') return cliToken(conn);
  return null;
};

// --------------------------------------------------------- the REST API

// JSON.parse, except that whole numbers too big for a JavaScript number
// (Kusto longs past 2^53) come back as their text, so no digit is lost.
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

// The words of a Kusto error object: the inner error's message when there
// is one (it says what is wrong with the query), else the error's own.
const reasonOf = (error) => {
  if (!error || typeof error !== 'object') return String(error || 'Kusto error');
  const inner = error.innererror;
  if (inner && (inner['@message'] || inner.message)) return String(inner['@message'] || inner.message);
  return String(error['@message'] || error.message || error.code || 'Kusto error');
};

const isCancelError = (error) =>
  /E_QUERY_CANCELLED|CanceledByUser|cancelled by the user/i.test(JSON.stringify(error || {}));
const isTruncation = (error) => /E_QUERY_RESULT_SET_TOO_LARGE/.test(JSON.stringify(error || {}));

const kustoError = (error, status) => {
  if (isCancelError(error)) return Object.assign(new Error('Query cancelled'), { cancelled: true });
  return Object.assign(new Error(reasonOf(error)), { status, code: error && error.code });
};

// One HTTP request with Node's own http or https. Replaced in the tests.
// Only reaching the server has a time limit: Kusto sends its answer, headers
// included, when the query is done, and a query may run as long as it needs
// (Stop ends it).
const realTransport = (url, { method, headers, body }, signal) =>
  new Promise((resolve, reject) => {
    const target = new URL(url);
    const client = target.protocol === 'https:' ? https : http;
    let connected = false;
    const request = client.request(
      target,
      { method, headers: { ...headers, 'Content-Length': Buffer.byteLength(body) } },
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

// One POST to the REST API, answered as parsed JSON. Throws with Kusto's
// words on an HTTP error.
const post = async (conn, path, body, { signal, clientRequestId } = {}) => {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    Accept: 'application/json',
    'x-ms-app': APP_NAME,
    'x-ms-client-version': CLIENT_VERSION,
    'x-ms-client-request-id': clientRequestId || hooks.newId(),
  };
  const bearer = await bearerOf(conn);
  if (bearer) headers.Authorization = `Bearer ${bearer}`;
  let response;
  try {
    response = await send(`${clusterOf(conn)}${path}`, { method: 'POST', headers, body: JSON.stringify(body) }, signal);
  } catch (error) {
    if ((signal && signal.aborted) || (error && error.cancelled)) throw Object.assign(new Error('Query cancelled'), { cancelled: true });
    throw error;
  }
  const text = String(response.body || '');
  const ok = response.status >= 200 && response.status < 300;
  let json = null;
  try {
    json = text.trim() ? parseJson(text) : {};
  } catch {
    json = null;
  }
  if (response.status === 401) {
    throw Object.assign(new Error('The cluster did not accept the sign-in (401). Check the sign-in method and that the token is for this cluster.'), { auth: true });
  }
  if (!ok) {
    if (json && json.error) throw kustoError(json.error, response.status);
    // An answer in plain text: "BadRequest_DatabaseNotExist: Request is ..."
    const first = String(text || '').split('\n')[0].trim();
    throw Object.assign(new Error(first ? `Kusto answered HTTP ${response.status}: ${first.slice(0, 300)}` : `Kusto answered HTTP ${response.status}`), {
      status: response.status,
    });
  }
  if (json === null) throw new Error(`The server at ${clusterOf(conn)} did not answer with JSON. Is this a Kusto cluster URL?`);
  return json;
};

// ------------------------------------------------------------- results

// Kusto's column types. The v1 answer of some commands gives only the .NET
// type (DataType), so that is mapped to the Kusto name.
const NET_TYPES = {
  string: 'string', boolean: 'bool', sbyte: 'bool', int32: 'int', int64: 'long', double: 'real', single: 'real',
  datetime: 'datetime', timespan: 'timespan', guid: 'guid', decimal: 'decimal', sqldecimal: 'decimal', object: 'dynamic',
};
const columnType = (column) => {
  if (column.ColumnType) return String(column.ColumnType);
  const net = String(column.DataType || '').replace(/^System\./, '').toLowerCase();
  return NET_TYPES[net] || net;
};

// A value for the grid: numbers stay numbers (longs past 2^53 are text,
// from parseJson), datetimes, timespans, guids and decimals are the text
// Kusto sent, dynamic values are JSON text.
const toCell = (value) => {
  if (value === null || value === undefined) return null;
  if (typeof value === 'object') return JSON.stringify(value);
  return value;
};

// Column names for a row object: a result can repeat one (print 1, 1).
const uniqueNames = (columns) => {
  const seen = new Map();
  return columns.map((column, index) => {
    const base = column && column.ColumnName ? String(column.ColumnName) : `Column${index + 1}`;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
};

const toTable = (columns, rows, cap) => {
  const names = uniqueNames(columns);
  const limit = Math.min(cap || MAX_ROWS, MAX_ROWS);
  return {
    fields: names.map((name, index) => ({ name, type: columnType(columns[index]) })),
    data: rows.slice(0, limit).map((row) => Object.fromEntries(names.map((name, index) => [name, toCell(row[index])]))),
    truncated: rows.length > limit,
  };
};

// The answer of /v2/rest/query: a list of frames. The shown table is the
// last primary result. Errors come in the DataSetCompletion frame, or as a
// row object { OneApiErrors } at the end of a table that broke off. A result
// cut at the row cap (E_QUERY_RESULT_SET_TOO_LARGE) is not an error.
const readV2 = (frames, cap) => {
  if (!Array.isArray(frames)) {
    if (frames && frames.error) throw kustoError(frames.error);
    throw new Error('Kusto answered something other than a v2 result');
  }
  let primary = null;
  const errors = [];
  frames.forEach((frame) => {
    if (!frame || typeof frame !== 'object') return;
    if (frame.FrameType === 'DataTable' && frame.TableKind === 'PrimaryResult') {
      const rows = [];
      (frame.Rows || []).forEach((row) => {
        if (Array.isArray(row)) rows.push(row);
        else if (row && Array.isArray(row.OneApiErrors)) errors.push(...row.OneApiErrors.map((e) => e.error || e));
      });
      primary = { columns: frame.Columns || [], rows };
    }
    if (frame.FrameType === 'DataSetCompletion') {
      if (frame.Cancelled) errors.push({ '@message': 'E_QUERY_CANCELLED' });
      if (frame.HasErrors && Array.isArray(frame.OneApiErrors)) errors.push(...frame.OneApiErrors.map((e) => e.error || e));
    }
  });
  const real = errors.filter((error) => !isTruncation(error));
  if (real.length) throw kustoError(real[0]);
  if (!primary) return { fields: [], data: [], truncated: false };
  const table = toTable(primary.columns, primary.rows, cap);
  if (errors.length) table.truncated = true;
  return table;
};

// The answer of /v1/rest/mgmt (and of /v1/rest/query): Tables, the first
// being the command's result.
const readV1 = (json, cap) => {
  const tables = (json && json.Tables) || [];
  if (!tables.length) return { fields: [], data: [], truncated: false };
  return toTable(tables[0].Columns || [], tables[0].Rows || [], cap);
};

// ------------------------------------------------------ the language of a run

// The text with its leading blank lines and comments (// and --) taken off.
const leadingCode = (text) => String(text || '').replace(/^(\s+|\/\/[^\n]*(\n|$)|--[^\n]*(\n|$))*/, '');

// What a run is: 'command' (a management command, from its leading dot),
// 'sql' (Kusto's T-SQL subset: SELECT or WITH first), or 'kql'.
const languageOf = (text) => {
  const code = leadingCode(text);
  if (code.startsWith('.')) return 'command';
  if (/^(select|with)\b/i.test(code)) return 'sql';
  return 'kql';
};

// The database a T-SQL run is about. Studio's Data tree menu writes
// `[database].[table]`, and Kusto's T-SQL reads a two-part name only in the
// database of the request, so a run whose FROM and JOIN names all have one
// qualifier (other than dbo) goes to that database.
const sqlDatabase = (sql) => {
  const name = '(?:\\[((?:[^\\]]|\\]\\])+)\\]|([A-Za-z_][\\w-]*))';
  const pattern = new RegExp(`\\b(?:FROM|JOIN)\\s+${name}\\s*\\.\\s*${name}(?![\\w-])(?!\\s*\\.)`, 'gi');
  const found = new Set();
  let match;
  while ((match = pattern.exec(sql))) {
    const qualifier = (match[1] !== undefined ? match[1].replace(/\]\]/g, ']') : match[2]) || '';
    if (qualifier.toLowerCase() !== 'dbo') found.add(qualifier);
  }
  return found.size === 1 ? [...found][0] : null;
};

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a cell with a wrapper:
//   SELECT * FROM (\n<cell>\n) AS rs_result LIMIT <n>
// KQL has no such subquery and Kusto's T-SQL has no LIMIT, so the cell is
// unwrapped and run as written, with n as the most rows the server sends
// (the truncationmaxrecords request option) and the most rows shown.

const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;

function studioPaging(text) {
  if (typeof text !== 'string') return { text, cap: null };
  const wrapped = ROW_CAP_WRAPPER.exec(text);
  if (!wrapped) return { text, cap: null };
  return { text: wrapped[1].replace(/[\s;]+$/, ''), cap: Number(wrapped[2]) };
}

// ---------------------------------------------------------- running them

const requestBody = (conn, csl, { db, cap, language } = {}) => {
  const options = {};
  if (language === 'sql') options.query_language = 'sql';
  if (cap) options.truncationmaxrecords = cap;
  const seconds = timeoutOf(conn);
  if (seconds) options.servertimeout = timespan(seconds);
  const body = { db: db || databaseOf(conn), csl };
  if (Object.keys(options).length) body.properties = { Options: options };
  return body;
};

// A KQL or T-SQL query through /v2/rest/query.
const runQuery = async (conn, csl, { signal, clientRequestId, cap, language = 'kql', db } = {}) => {
  const limit = Math.min(cap || MAX_ROWS, MAX_ROWS);
  const frames = await post(conn, '/v2/rest/query', requestBody(conn, csl, { db, cap: limit, language }), { signal, clientRequestId });
  return readV2(frames, limit);
};

// A management command through /v1/rest/mgmt.
const runCommand = async (conn, csl, { signal, clientRequestId, cap, db } = {}) => {
  const json = await post(conn, '/v1/rest/mgmt', requestBody(conn, csl, { db }), { signal, clientRequestId });
  return readV1(json, cap);
};

// Ends a running query on the server by its client request id. Best effort:
// the query may have finished, or the user may not be allowed to cancel.
const cancelQuery = async (conn, clientRequestId) => {
  try {
    const id = clientRequestId.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    const table = await runCommand(conn, `.cancel query "${id}"`, { signal: AbortSignal.timeout(CANCEL_TIMEOUT_MS) });
    return Boolean(table.data[0] && table.data[0].RunningQueryCanceled === true);
  } catch {
    return false;
  }
};

// ----------------------------------------------------- what Studio calls

const validate = async (conn) => {
  if (!trimmed(conn.clusterUrl)) throw new Error('Cluster URL is required');
  if (!clusterOf(conn)) throw new Error('Cluster URL must be an http:// or https:// address, such as https://mycluster.westeurope.kusto.windows.net');
  if (!databaseOf(conn)) throw new Error('Database is required');
  const auth = authOf(conn);
  if (auth === 'token' && !trimmed(conn.token)) throw new Error('Access token is required');
  if (auth === 'app') {
    if (!trimmed(conn.tenantId)) throw new Error('Tenant is required');
    if (!trimmed(conn.clientId)) throw new Error('Client ID is required');
    if (!trimmed(conn.password)) throw new Error('Client secret is required');
  }
  if (conn.queryTimeout !== undefined && conn.queryTimeout !== null && trimmed(conn.queryTimeout) !== '') {
    const seconds = Number(conn.queryTimeout);
    if (!Number.isFinite(seconds) || seconds < 0) throw new Error('Query timeout must be a number of seconds');
  }
};

// A message with its last full stop taken off, for a hint to follow it.
const bare = (message) => String(message || '').replace(/[.\s]+$/, '');

// Errors in words a user can act on.
const messageOf = (error, conn = {}) => {
  if (!error) return 'Unknown error';
  const where = clusterOf(conn) || 'the cluster';
  if (error.code === 'ECONNREFUSED') return `Nothing answers at ${where}. Is the cluster (or the Kusto emulator) running on this port?`;
  if (error.code === 'ENOTFOUND' || error.code === 'EAI_AGAIN') return `The host of ${where} was not found`;
  if (error.code === 'ETIMEDOUT' || error.code === 'UND_ERR_CONNECT_TIMEOUT') return `Could not reach ${where} within 30 seconds`;
  if (error.code === 'ECONNRESET' || error.code === 'EPROTO' || /wrong version number|packet length/i.test(error.message || '')) {
    return `${error.message}. Does the Cluster URL use the right scheme? The emulator answers http://, a cluster in Azure https://.`;
  }
  if (/BadRequest_DatabaseNotExist|database .* (does not exist|not found)|of kind 'Database' was not found/i.test(error.message || '')) {
    return `${bare(error.message)}. Check the database name (List databases shows them).`;
  }
  if (/^Query timed out/i.test(error.message || '') && timeoutOf(conn)) {
    return `${bare(error.message)} (the query timeout of this connection is ${timeoutOf(conn)} seconds, under Advanced settings).`;
  }
  if (error.status === 403 || /Forbidden|Principal .* is not authorized/i.test(error.message || '')) {
    return `${bare(error.message)}. The signed-in principal has no access to this database; ask for the viewer role on it.`;
  }
  return error.message || String(error);
};

// The test signs in and runs `print ok=1` in the database.
const test = async (conn) => {
  await validate(conn);
  try {
    const { data } = await runQuery(conn, 'print ok=1');
    return Boolean(data[0] && Number(data[0].ok) === 1);
  } catch (error) {
    throw new Error(messageOf(error, conn));
  }
};

const query = async (conn, studioText, ctx) => {
  const paged = studioPaging(studioText);
  const text = String(paged.text || '');
  if (!leadingCode(text).trim()) return { success: true, data: [], fields: [], rowCount: 0 };
  const controller = new AbortController();
  const clientRequestId = hooks.newId();
  const language = languageOf(text);
  let cancelled = false;
  if (ctx && ctx.onCancelable) {
    // Stop ends the query on the server (.cancel query by its client
    // request id), then drops the request, so the grid is free at once.
    ctx.onCancelable(async () => {
      cancelled = true;
      if (language !== 'command') await cancelQuery(conn, clientRequestId);
      controller.abort();
    });
  }
  try {
    const options = { signal: controller.signal, clientRequestId, cap: paged.cap };
    let table;
    if (language === 'command') table = await runCommand(conn, text, options);
    else table = await runQuery(conn, text, { ...options, language, db: language === 'sql' ? sqlDatabase(text) || undefined : undefined });
    if (cancelled) return { success: false, error: 'Query cancelled' };
    return { success: true, data: table.data, fields: table.fields, rowCount: table.data.length };
  } catch (error) {
    if (cancelled || (error && error.cancelled)) return { success: false, error: 'Query cancelled' };
    return { success: false, error: messageOf(error, conn) };
  }
};

// ------------------------------------------------------------ Data tree

const toStudioColumns = (columns) =>
  columns.map((column, index) => ({
    name: column.name,
    typeName: column.type,
    ordinalPosition: index + 1,
    primaryKeySequenceId: 0,
    columnDisplaySize: 0,
    scale: 0,
    precision: 0,
    columnProperties: [],
    autoincrement: false,
    primaryKey: false,
    nullable: true,
    foreignKeys: [],
  }));

const orderedColumns = (entity) =>
  ((entity && entity.OrderedColumns) || []).map((column) => ({ name: column.Name, type: column.CslType || columnType({ DataType: column.Type }) }));

// A KQL name in brackets, for a function call in getschema.
const bracketName = (name) => `['${String(name).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}']`;

// The databases of the cluster from `.show databases schema as json` (one
// command; per database when the cluster refuses it): each database is a
// schema, its tables are tables, its external tables are external tables,
// its materialized views and its functions without parameters are views.
// Kusto has no primary or foreign keys.
const extractSchema = async (conn) => {
  try {
    let databases = {};
    try {
      const table = await runCommand(conn, '.show databases schema as json', { cap: MAX_ROWS });
      table.data.forEach((row) => Object.assign(databases, (JSON.parse(Object.values(row)[0] || '{}').Databases) || {}));
    } catch (error) {
      if (error.auth) throw error;
      databases = {};
      const names = await listDatabases(conn, { raw: true });
      for (const name of names) {
        try {
          const table = await runCommand(conn, `.show database ${bracketName(name)} schema as json`);
          Object.assign(databases, (JSON.parse(Object.values(table.data[0] || {})[0] || '{}').Databases) || {});
        } catch {
          // A database the user cannot see the schema of is left out.
        }
      }
    }
    const tables = [];
    const functions = [];
    Object.values(databases).forEach((database) => {
      const schema = database.Name;
      Object.values(database.Tables || {}).forEach((entity) =>
        tables.push({ name: entity.Name, type: 'TABLE', schema, columns: toStudioColumns(orderedColumns(entity)) }),
      );
      Object.values(database.ExternalTables || {}).forEach((entity) =>
        tables.push({ name: entity.Name, type: 'EXTERNAL TABLE', schema, columns: toStudioColumns(orderedColumns(entity)) }),
      );
      Object.values(database.MaterializedViews || {}).forEach((entity) =>
        tables.push({ name: entity.Name, type: 'VIEW', schema, columns: toStudioColumns(orderedColumns(entity)) }),
      );
      Object.values(database.Functions || {}).forEach((entity) => {
        if ((entity.InputParameters || []).length) return;
        const view = { name: entity.Name, type: 'VIEW', schema, columns: toStudioColumns(orderedColumns({ OrderedColumns: entity.OutputColumns })) };
        tables.push(view);
        if (!view.columns.length) functions.push(view);
      });
    });
    // The columns of a function come from `F() | getschema`, which runs no
    // data; a function that fails (it reads a table that is gone) stays
    // without columns.
    for (const view of functions.slice(0, MAX_FUNCTION_SCHEMAS)) {
      try {
        const schema = await runQuery(conn, `${bracketName(view.name)}() | getschema`, { db: view.schema });
        view.columns = toStudioColumns(schema.data.map((row) => ({ name: row.ColumnName, type: row.ColumnType || columnType({ DataType: row.DataType }) })));
      } catch {
        // left without columns
      }
    }
    return { tables };
  } catch (error) {
    throw new Error(messageOf(error, conn));
  }
};

// The databases of the cluster the user can see, for the form's picker.
async function listDatabases(conn, { raw = false } = {}) {
  if (!raw) {
    if (!trimmed(conn.clusterUrl) || !clusterOf(conn)) throw new Error('Cluster URL is required');
  }
  const run = async () => {
    // The database of the request need not exist for .show databases; the
    // emulator's own NetDefaultDB is used when none is set yet.
    const table = await runCommand({ ...conn, database: databaseOf(conn) || 'NetDefaultDB' }, '.show databases', { cap: MAX_ROWS });
    return Array.from(new Set(table.data.map((row) => row.DatabaseName).filter(Boolean))).sort((a, b) => a.localeCompare(b));
  };
  if (raw) return run();
  try {
    return await run();
  } catch (error) {
    throw new Error(messageOf(error, conn));
  }
}

const sameTarget = (a, b) =>
  clusterOf(a).toLowerCase() === clusterOf(b).toLowerCase() && databaseOf(a).toLowerCase() === databaseOf(b).toLowerCase();

const nameHint = (conn) => {
  const url = parseCluster(conn.clusterUrl);
  const host = url ? url.hostname.split('.')[0] : '';
  return [host, databaseOf(conn)].filter(Boolean).join('-') || conn.name;
};

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to Azure Data Explorer (Kusto). Write KQL (Kusto Query Language), not SQL: ' +
  'a query starts with a table name and pipes it through operators: Flights | where delay_minutes > 15 | summarize avg(delay_minutes) by carrier | order by carrier asc | take 100. ' +
  'Common operators: where, project, extend, summarize ... by, order by / sort by (desc is the default, write asc or desc), top n by, take / limit, distinct, count, join kind=inner (T2) on key, union, mv-expand, parse, make-series, render is ignored. ' +
  'Names are case sensitive. Quote names with spaces or keywords as [\'my name\']. Strings use "double" or \'single\' quotes; == is case sensitive, =~ is not; has, contains, startswith, matches regex. ' +
  'Types: string, int, long, real, decimal, bool, datetime, timespan, guid, dynamic. Dates: now(), ago(7d), datetime(2026-01-31), bin(ts, 1h), startofday(), format_datetime(). ' +
  'let x = ...; statements come first, separated by semicolons. Another database of the cluster: database("name").Table. ' +
  'Management commands start with a dot and run one per request: .show tables, .show table T schema as json, .show functions, .create table, .ingest inline into table T <| a,b. ' +
  'A run that starts with SELECT or WITH goes to Kusto\'s T-SQL subset (SELECT TOP 10 * FROM [Table]), but prefer KQL.';

exports.activate = (api) => {
  // From here on Studio can save, test and query Kusto connections and show
  // their databases. There is no dbt adapter, so there is no dbt profile.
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
    dispose: () => tokenCache.clear(),
  });
  // The form's database list. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('kusto:list-databases', async (_event, conn) => {
    try {
      return { ok: true, items: await listDatabases(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('Azure Data Explorer (Kusto) connections are available');
};

exports.deactivate = () => {
  tokenCache.clear();
};

// For the extension's own tests.
exports.internals = {
  descriptor,
  validate,
  test,
  query,
  extractSchema,
  listDatabases,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  parseJson,
  readV1,
  readV2,
  languageOf,
  sqlDatabase,
  studioPaging,
  requestBody,
  clusterOf,
  databaseOf,
  timespan,
  bearerOf,
  cancelQuery,
  tokenCache,
  MAX_ROWS,
  DEFAULT_CLUSTER,
  hooks,
  realTransport,
  setTransport: (fake) => {
    transport = fake;
  },
};
