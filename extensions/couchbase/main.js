// Main-process half of the Couchbase extension: how Studio reaches a
// Couchbase Server cluster (self-managed or the Docker image).
//
// Everything goes over Couchbase's REST APIs with Node's own http and https
// modules, so the extension has no SDK to bundle and installs as it is:
//   - SQL++ (N1QL) runs through the Query service: POST /query/service on
//     port 8093 (18093 with TLS), one statement per request, each with its
//     own client_context_id so Stop can find and end it.
//   - The Data tree reads buckets, scopes and collections from the cluster
//     management API on port 8091 (18091 with TLS), and each collection's
//     fields from INFER, which samples its documents. Without access to the
//     management API it reads system:keyspaces through the Query service.
//
// A saved connection looks like:
//   { type: 'couchbase', name, host, ssl, trustServerCertificate,
//     managementPort, queryPort, username, password, bucket, scope,
//     requestPlus }
//
// bucket and scope are optional: with a bucket, statements run with the
// query_context default:`bucket`.`scope`, so a collection can be named
// alone (SELECT * FROM flights). requestPlus (on by default) asks for
// scan_consistency request_plus, so a query sees writes made just before.
//
// There is no dbt adapter for Couchbase Server's Query service, so the
// extension offers no dbt profile.

const http = require('node:http');
const https = require('node:https');
const { randomUUID } = require('node:crypto');

const DEFAULT_MANAGEMENT_PORT = 8091;
const DEFAULT_QUERY_PORT = 8093;
const TLS_MANAGEMENT_PORT = 18091;
const TLS_QUERY_PORT = 18093;
const CONNECT_TIMEOUT_MS = 30000;
// The most rows a result shows.
const MAX_ROWS = 10000;
// Documents INFER samples per collection for the Data tree.
const INFER_SAMPLE = 200;
const USER_AGENT = 'rosetta-dbt-studio-couchbase/0.1.0';
// Scopes Couchbase keeps for itself.
const SYSTEM_SCOPES = ['_system'];

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'couchbase',
  displayName: 'Couchbase',
  aliases: ['couchbase-server', 'n1ql', 'sqlpp'],
  // No dbt adapter exists for Couchbase Server.
  capabilities: { dbt: false },
  // SQL++: `backtick` quotes, names keep their case.
  sql: { rules: { quote: 'backtick', folding: 'none', limit: 'limit' } },
  lineageDialect: 'generic',
};

const trimmed = (value) => (value == null ? '' : String(value).trim());
const isSecure = (conn) => conn.ssl === true;
const hostOf = (conn) =>
  trimmed(conn.host)
    .replace(/^(https?|couchbases?):\/\//i, '')
    .replace(/[/?].*$/, '')
    .replace(/:\d+$/, '');
const managementPortOf = (conn) => Number(conn.managementPort) || (isSecure(conn) ? TLS_MANAGEMENT_PORT : DEFAULT_MANAGEMENT_PORT);
const queryPortOf = (conn) => Number(conn.queryPort) || (isSecure(conn) ? TLS_QUERY_PORT : DEFAULT_QUERY_PORT);
const bucketOf = (conn) => trimmed(conn.bucket);
const scopeOf = (conn) => trimmed(conn.scope);
const requestPlusOf = (conn) => conn.requestPlus !== false;

// A name in backticks, as SQL++ wants it.
const quoteName = (name) => `\`${String(name).replace(/`/g, '``')}\``;

// The query_context of the connection's bucket and scope, or null.
const queryContextOf = (conn) => {
  const bucket = bucketOf(conn);
  if (!bucket) return null;
  return `default:${quoteName(bucket)}.${quoteName(scopeOf(conn) || '_default')}`;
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

// Kept by the tests to stand in for request ids.
const hooks = { newId: () => `rosetta-studio-${randomUUID()}` };

const requestOptions = (conn, port, method, path, extraHeaders = {}) => {
  const secure = isSecure(conn);
  const headers = {
    'User-Agent': USER_AGENT,
    Accept: 'application/json',
    Authorization: `Basic ${Buffer.from(`${conn.username || ''}:${conn.password || ''}`).toString('base64')}`,
    ...extraHeaders,
  };
  const options = { protocol: secure ? 'https:' : 'http:', hostname: hostOf(conn), port, path, method, headers };
  if (secure) {
    options.rejectUnauthorized = conn.trustServerCertificate !== true;
    options.servername = options.hostname;
  }
  return options;
};

// JSON.parse, except that whole numbers too big for a JavaScript number
// come back as their text, so no digit is lost.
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

const authError = () =>
  Object.assign(new Error('The sign-in was not accepted (check the user and password)'), { auth: true });

// --------------------------------------------------------- Query service

// The first error a Query service answer carries, as text.
const queryErrorText = (json) => {
  const errors = Array.isArray(json.errors) ? json.errors : [];
  if (!errors.length) return null;
  const first = errors[0];
  const text = first.msg || first.message || JSON.stringify(first);
  return first.code ? `${text} (code ${first.code})` : text;
};

// One SQL++ statement: { signature, results, status, metrics }.
const runStatement = async (conn, statement, { signal, contextId } = {}) => {
  const payload = { statement, client_context_id: contextId || hooks.newId() };
  const context = queryContextOf(conn);
  if (context) payload.query_context = context;
  if (requestPlusOf(conn)) payload.scan_consistency = 'request_plus';
  const body = JSON.stringify(payload);
  const response = await send(
    requestOptions(conn, queryPortOf(conn), 'POST', '/query/service', {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(body),
    }),
    body,
    signal,
  );
  if (response.status === 401) throw authError();
  const json = parseBody(response);
  if (json.status === 'stopped') throw Object.assign(new Error('Query cancelled'), { cancelled: true });
  const text = queryErrorText(json);
  if (text) {
    const codes = (json.errors || []).map((e) => e.code);
    if (codes.includes(10000) || codes.includes(13014)) throw Object.assign(new Error(text), { auth: true, codes });
    throw Object.assign(new Error(text), { codes, status: response.status });
  }
  if (response.status >= 400 || json.raw !== undefined) {
    const raw = json.raw ? `: ${json.raw.slice(0, 300)}` : '';
    throw Object.assign(new Error(`The Query service answered HTTP ${response.status}${raw}`), { status: response.status });
  }
  return json;
};

// Ends the running statements that carry our client_context_id. Couchbase
// lists running statements in system:active_requests; deleting a row ends
// that statement.
const cancelStatement = async (conn, contextId) => {
  try {
    const json = await runStatement(
      { ...conn, bucket: '', requestPlus: false },
      `DELETE FROM system:active_requests WHERE clientContextID = ${JSON.stringify(contextId)}`,
    );
    return (json.metrics && json.metrics.mutationCount) || 0;
  } catch {
    // The statement may already have finished, or the user may not see it.
    return 0;
  }
};

// ---------------------------------------------------- the management API

const callManagement = async (conn, path) => {
  const response = await send(requestOptions(conn, managementPortOf(conn), 'GET', path), undefined, undefined);
  if (response.status === 401) throw authError();
  const json = parseBody(response);
  if (response.status >= 400 || json.raw !== undefined) {
    const raw = json.raw ? `: ${json.raw.slice(0, 200)}` : '';
    throw Object.assign(new Error(`The management API answered HTTP ${response.status}${raw}`), { status: response.status });
  }
  return json;
};

// [{ bucket, scope, collection }] from the management API.
const keyspacesFromManagement = async (conn) => {
  const buckets = await callManagement(conn, '/pools/default/buckets?skipMap=true');
  const names = (Array.isArray(buckets) ? buckets : [])
    .filter((bucket) => bucket && bucket.name && bucket.bucketType !== 'memcached')
    .map((bucket) => bucket.name);
  const keyspaces = [];
  for (const bucket of names) {
    const json = await callManagement(conn, `/pools/default/buckets/${encodeURIComponent(bucket)}/scopes`);
    (json.scopes || []).forEach((scope) => {
      if (SYSTEM_SCOPES.includes(scope.name)) return;
      (scope.collections || []).forEach((collection) => keyspaces.push({ bucket, scope: scope.name, collection: collection.name }));
    });
  }
  return keyspaces;
};

// The same from system:keyspaces (what the user may read), when the
// management API is closed to the user or its port.
const keyspacesFromQuery = async (conn) => {
  const json = await runStatement(
    { ...conn, bucket: '', requestPlus: false },
    'SELECT k.`bucket`, k.`scope`, k.name FROM system:keyspaces AS k WHERE k.`bucket` IS VALUED AND k.`scope` IS VALUED',
  );
  return (json.results || [])
    .filter((row) => row && !SYSTEM_SCOPES.includes(row.scope))
    .map((row) => ({ bucket: row.bucket, scope: row.scope, collection: row.name }));
};

const listKeyspaces = async (conn) => {
  try {
    return await keyspacesFromManagement(conn);
  } catch {
    // No role on the management API, or its port is closed: what the user
    // may read, from the Query service (a wrong password fails there too).
    return keyspacesFromQuery(conn);
  }
};

const keyspacePath = ({ bucket, scope, collection }) => `${quoteName(bucket)}.${quoteName(scope)}.${quoteName(collection)}`;

// ------------------------------------------------------------- results

// A value for the grid: numbers, text and booleans stay as they are,
// objects and arrays become JSON text.
const toCell = (value) => {
  if (value === null || value === undefined) return null;
  if (typeof value === 'object') return JSON.stringify(value);
  return value;
};

const jsType = (value) => {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return 'number';
  if (typeof value === 'boolean') return 'boolean';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'object') return 'object';
  return 'string';
};

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

// A Query service answer as a grid. Column order comes from the
// signature, then any keys only the rows have. `SELECT *` gives each row as
// { alias: document }: that one level is taken off, so the document's
// fields are the columns. RAW and scalar rows show in one column, `value`.
const resultTable = (json, cap) => {
  const limit = cap || MAX_ROWS;
  let rows = Array.isArray(json.results) ? json.results.slice(0, limit) : [];
  const signature = isPlainObject(json.signature) ? json.signature : {};
  const starOnly = Object.keys(signature).length === 1 && signature['*'] === '*';
  if (starOnly && rows.length && rows.every((row) => isPlainObject(row) && Object.keys(row).length === 1)) {
    const key = Object.keys(rows[0])[0];
    if (rows.every((row) => Object.keys(row)[0] === key && isPlainObject(row[key]))) rows = rows.map((row) => row[key]);
  }
  if (rows.some((row) => !isPlainObject(row))) {
    rows = rows.map((row) => (isPlainObject(row) ? row : { value: row }));
  }
  const names = Object.keys(signature).filter((name) => name !== '*');
  const types = new Map();
  rows.forEach((row) => {
    Object.entries(row).forEach(([key, value]) => {
      if (!names.includes(key)) names.push(key);
      if (!types.get(key) && value !== null && value !== undefined) types.set(key, jsType(value));
    });
  });
  const typeOf = (name) => {
    const declared = typeof signature[name] === 'string' ? signature[name] : '';
    return declared && declared !== 'json' && declared !== '*' ? declared : types.get(name) || declared;
  };
  return {
    fields: names.map((name) => ({ name, type: typeOf(name) })),
    data: rows.map((row) => Object.fromEntries(names.map((name) => [name, toCell(row[name])]))),
    truncated: Array.isArray(json.results) && json.results.length > limit,
  };
};

// An answer with no rows that changed documents (INSERT, UPDATE, DELETE
// without RETURNING) shows its counts.
const mutationTable = (json) => {
  const metrics = json.metrics || {};
  return {
    fields: [
      { name: 'status', type: 'string' },
      { name: 'mutationCount', type: 'number' },
      { name: 'elapsedTime', type: 'string' },
    ],
    data: [{ status: json.status || 'success', mutationCount: metrics.mutationCount || 0, elapsedTime: metrics.elapsedTime || '' }],
  };
};

// ----------------------------------------------------- the SQL statements

// Skips a string, quoted name or comment starting at i; returns the index
// after it, or -1 when sql[i] starts none of them.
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
  return -1;
};

// The statements of a run: the Query service takes one per request.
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

// The words of `sql` outside brackets, strings and comments, upper case.
function topLevelWords(sql) {
  const words = [];
  let depth = 0;
  let i = 0;
  while (i < sql.length) {
    const skipped = skipQuoted(sql, i);
    const c = sql[i];
    if (skipped >= 0) {
      i = skipped;
    } else if (c === '(' || c === '[' || c === '{') {
      depth += 1;
      i += 1;
    } else if (c === ')' || c === ']' || c === '}') {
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

// The Data tree names a collection `bucket.scope` + `collection`, and
// Studio quotes the first part whole: `demo.travel`.flights. After FROM,
// JOIN, INTO, UPDATE and the like, such a name is split back into
// `demo`.`travel`.flights, which is what SQL++ means by it.
const KEYSPACE_WORDS = /\b(FROM|JOIN|INTO|UPDATE|NEST|UNNEST|KEYSPACE|ON|INFER)(\s+)`([^`.]+)\.([^`.]+)`(?=\s*\.)/gi;
const splitDataTreeNames = (sql) => {
  // The rewrite applies only to code, never inside strings or comments.
  const pieces = [];
  let last = 0;
  let i = 0;
  while (i < sql.length) {
    const c = sql[i];
    const isText = c === "'" || c === '"' || (c === '-' && sql[i + 1] === '-') || (c === '/' && sql[i + 1] === '*');
    if (isText) {
      const end = skipQuoted(sql, i);
      pieces.push({ text: sql.slice(last, i), code: true }, { text: sql.slice(i, end), code: false });
      last = end;
      i = end;
    } else if (c === '`') {
      i = skipQuoted(sql, i);
    } else {
      i += 1;
    }
  }
  pieces.push({ text: sql.slice(last), code: true });
  return pieces
    .map((piece) =>
      piece.code ? piece.text.replace(KEYSPACE_WORDS, (_m, word, space, a, b) => `${word}${space}\`${a}\`.\`${b}\``) : piece.text,
    )
    .join('');
};

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a cell with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// SQL++ would run it, but would show each row as { rs_result: {...} }, so
// the cell is unwrapped: a SELECT without LIMIT gets `LIMIT n`, and
// anything else is cut to n rows as it is read.

const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;

const isSelect = (words) => words[0] === 'SELECT' || words[0] === 'WITH';

// A SELECT without a top-level LIMIT gets one, one row past the cap, so a
// cut result can be told from a whole one. A trailing line comment would
// swallow the LIMIT, hence the new line.
const withLimit = (sql, limit) => {
  const body = sql.replace(/[\s;]+$/, '');
  const words = topLevelWords(body);
  if (isSelect(words) && !words.includes('LIMIT')) return `${body}\nLIMIT ${limit + 1}`;
  return body;
};

// { sql, cap }: the statement to run, and the most rows to show.
function studioPaging(sql) {
  if (typeof sql !== 'string') return { sql, cap: null };
  const wrapped = ROW_CAP_WRAPPER.exec(sql);
  if (!wrapped) return { sql, cap: null };
  return { sql: wrapped[1].replace(/[\s;]+$/, ''), cap: Number(wrapped[2]) };
}

// ----------------------------------------------------- what Studio calls

const validPort = (value, label) => {
  if (value === undefined || value === '' || value === null) return;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`${label} must be a number between 1 and 65535`);
};

const validate = async (conn) => {
  if (!hostOf(conn)) throw new Error('Host is required');
  validPort(conn.managementPort, 'Management port');
  validPort(conn.queryPort, 'Query port');
  if (!trimmed(conn.username)) throw new Error('User is required');
  if (scopeOf(conn) && !bucketOf(conn)) throw new Error('A scope needs a bucket');
};

// Errors in words a user can act on.
const messageOf = (error) => {
  if (!error) return 'Unknown error';
  if (error.code === 'ECONNREFUSED') {
    return `Nothing answers at ${error.address || 'the host'}:${error.port || ''}. Is Couchbase Server running, with the Query service on this port?`;
  }
  if (error.code === 'ENOTFOUND') return `The host ${error.hostname || error.address || ''} was not found`;
  if (error.code === 'ETIMEDOUT') return `Could not reach ${error.address || 'the host'}:${error.port || ''} within 30 seconds`;
  if (error.code === 'ECONNRESET' || error.code === 'EPROTO' || error.code === 'HPE_INVALID_CONSTANT') {
    return `${error.message}. Is "Use TLS" set to match the ports (8091/8093 without TLS, 18091/18093 with it)?`;
  }
  if (/self[- ]signed|unable to verify|certificate/i.test(error.message || '')) {
    return `${error.message}. For a cluster with its own certificate, tick "Trust the server certificate".`;
  }
  if (/No index available on keyspace/i.test(error.message || '')) {
    return `${error.message}. Create an index first, for example CREATE PRIMARY INDEX ON <collection>.`;
  }
  return error.message || String(error);
};

// The test runs SELECT 1 through the Query service.
const test = async (conn) => {
  await validate(conn);
  try {
    const json = await runStatement({ ...conn, requestPlus: false }, 'SELECT 1 AS ok');
    return Boolean(json.results && json.results[0] && Number(json.results[0].ok) === 1);
  } catch (error) {
    throw new Error(messageOf(error));
  }
};

const query = async (conn, studioSql, ctx) => {
  const paged = studioPaging(studioSql);
  const text = splitDataTreeNames(String(paged.sql || ''));
  const controller = new AbortController();
  const contextId = hooks.newId();
  let cancelled = false;
  if (ctx && ctx.onCancelable) {
    // Stop ends the statement on the server (by its client_context_id),
    // then drops the request, so the grid is free at once.
    ctx.onCancelable(async () => {
      cancelled = true;
      await cancelStatement(conn, contextId);
      controller.abort();
    });
  }
  try {
    const statements = splitStatements(text);
    if (!statements.length) return { success: true, data: [], fields: [], rowCount: 0 };
    const limit = Math.min(paged.cap || MAX_ROWS, MAX_ROWS);
    let table = null;
    for (const statement of statements) {
      if (cancelled) break;
      const json = await runStatement(conn, withLimit(statement, limit), { signal: controller.signal, contextId });
      const hasRows = Array.isArray(json.results) && json.results.length > 0;
      const mutated = json.metrics && json.metrics.mutationCount !== undefined;
      table = !hasRows && mutated ? mutationTable(json) : resultTable(json, limit);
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

// The fields of one collection from INFER's answer: every top-level
// property of every flavor, with its type (a field with more than one
// type shows them all, as "number|string"), nullable when some documents
// lack it.
const inferColumns = (answer) => {
  const flavors = (Array.isArray(answer) ? answer : []).flat().filter(isPlainObject);
  const columns = [];
  flavors.forEach((flavor) => {
    Object.entries(flavor.properties || {}).forEach(([name, spec]) => {
      if (name === '~meta') return;
      const type = Array.isArray(spec && spec.type) ? spec.type.join('|') : String((spec && spec.type) || '');
      const share = spec && typeof spec['%docs'] === 'number' ? spec['%docs'] : 100;
      const existing = columns.find((column) => column.name === name);
      if (existing) {
        if (type && !existing.types.includes(type)) existing.types.push(type);
        existing.partial = existing.partial || share < 100;
      } else {
        columns.push({ name, types: type ? [type] : [], partial: share < 100 });
      }
    });
  });
  // A field that is not in every flavor is missing from some documents.
  columns.forEach((column) => {
    const inAll = flavors.every((flavor) => flavor.properties && flavor.properties[column.name]);
    if (!inAll) column.partial = true;
  });
  return columns.map((column, index) => ({
    name: column.name,
    typeName: column.types.join('|'),
    ordinalPosition: index + 1,
    primaryKeySequenceId: 0,
    columnDisplaySize: 0,
    scale: 0,
    precision: 0,
    columnProperties: [],
    autoincrement: false,
    primaryKey: false,
    nullable: column.partial || column.types.some((type) => /null/.test(type)),
    foreignKeys: [],
  }));
};

const inferCollection = async (conn, keyspace) => {
  const json = await runStatement(
    { ...conn, bucket: '', requestPlus: false },
    `INFER ${keyspacePath(keyspace)} WITH {"sample_size": ${INFER_SAMPLE}, "num_sample_values": 0, "similarity_metric": 0.6}`,
  );
  return inferColumns(json.results);
};

// Runs `fn` over `items`, a few at a time.
const eachLimited = async (items, limit, fn) => {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await fn(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
};

// Collections as tables, under the schema `bucket.scope`; their fields come
// from INFER. With a bucket (and scope) on the connection, only those are
// shown. Couchbase has no primary or foreign keys on fields (each document
// is keyed by META().id).
const extractSchema = async (conn) => {
  try {
    let keyspaces = await listKeyspaces(conn);
    if (bucketOf(conn)) keyspaces = keyspaces.filter((k) => k.bucket === bucketOf(conn));
    if (scopeOf(conn)) keyspaces = keyspaces.filter((k) => k.scope === scopeOf(conn));
    const tables = await eachLimited(keyspaces, 3, async (keyspace) => {
      let columns = [];
      try {
        columns = await inferCollection(conn, keyspace);
      } catch {
        // An empty collection, or no read access: no fields.
      }
      return { name: keyspace.collection, type: 'TABLE', schema: `${keyspace.bucket}.${keyspace.scope}`, columns };
    });
    return { tables: tables.sort((a, b) => a.schema.localeCompare(b.schema) || a.name.localeCompare(b.name)) };
  } catch (error) {
    throw new Error(messageOf(error));
  }
};

// The buckets, for the form's bucket picker.
const listBuckets = async (conn) => {
  await validate({ ...conn, scope: '' });
  try {
    const keyspaces = await listKeyspaces(conn);
    return Array.from(new Set(keyspaces.map((k) => k.bucket))).sort();
  } catch (error) {
    throw new Error(messageOf(error));
  }
};

// The scopes of the form's bucket, for the scope picker.
const listScopes = async (conn) => {
  await validate(conn);
  if (!bucketOf(conn)) throw new Error('Pick a bucket first');
  try {
    const keyspaces = await listKeyspaces(conn);
    return Array.from(new Set(keyspaces.filter((k) => k.bucket === bucketOf(conn)).map((k) => k.scope))).sort();
  } catch (error) {
    throw new Error(messageOf(error));
  }
};

const sameTarget = (a, b) =>
  hostOf(a).toLowerCase() === hostOf(b).toLowerCase() &&
  queryPortOf(a) === queryPortOf(b) &&
  isSecure(a) === isSecure(b) &&
  bucketOf(a) === bucketOf(b) &&
  scopeOf(a) === scopeOf(b);

const nameHint = (conn) => bucketOf(conn) || hostOf(conn).split('.')[0] || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to Couchbase Server through its Query service: write SQL++ (N1QL), SQL for JSON documents. ' +
  'Collections are the tables: address them as `bucket`.`scope`.`collection` (for example `demo`.`travel`.`flights`); ' +
  'when the connection names a bucket and scope, the collection name alone works. A bucket name alone means its _default collection. ' +
  'Quote names with `backticks`; strings use "double" or \'single\' quotes. Give each collection an alias (FROM `demo`.`travel`.`flights` AS f) ' +
  'and select fields through it (f.carrier); SELECT * returns each document whole, SELECT f.* its fields. ' +
  'Nested fields use dot paths (f.aircraft.type) and arrays use [n], ANY x IN f.arr SATISFIES ... END, and UNNEST. ' +
  'META(f).id is the document key; USE KEYS ["key1"] reads documents by key without an index. ' +
  'A query needs an index on the collection (CREATE PRIMARY INDEX ON `demo`.`travel`.`flights`, or CREATE INDEX ... ON ...(field)). ' +
  'Use LIMIT n OFFSET m; MISSING is not NULL (IS MISSING, IS VALUED). JOINs need an ON clause; GROUP BY, HAVING, window functions and CTEs (WITH) work. ' +
  'Dates are ISO-8601 strings: DATE_PART_STR, DATE_TRUNC_STR, STR_TO_MILLIS, NOW_STR(). ' +
  'Fields are inferred from a sample of documents (INFER), so a field may be missing in some documents. ' +
  'Writes: INSERT INTO ... (KEY, VALUE) VALUES ("key", {...}), UPSERT, UPDATE ... SET ..., DELETE FROM ... WHERE ...';

exports.activate = (api) => {
  // From here on Studio can save, test and query Couchbase connections and
  // show their collections. There is no dbt adapter and no Rosetta JDBC
  // support, so there is no dbt profile and no JDBC URL. Removed again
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
    dispose: () => {},
    integrations: {},
  });
  // The form's pickers. They answer { ok: true, items } or
  // { ok: false, error }.
  const picker = (fn) => async (_event, conn) => {
    try {
      return { ok: true, items: await fn(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  };
  api.ipc.handle('couchbase:list-buckets', picker(listBuckets));
  api.ipc.handle('couchbase:list-scopes', picker(listScopes));
  api.log.info('Couchbase connections are available');
};

exports.deactivate = () => {};

// For the extension's own tests.
exports.internals = {
  descriptor,
  validate,
  test,
  query,
  extractSchema,
  listBuckets,
  listScopes,
  listKeyspaces,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  parseJson,
  resultTable,
  inferColumns,
  splitStatements,
  splitDataTreeNames,
  withLimit,
  studioPaging,
  queryContextOf,
  requestOptions,
  cancelStatement,
  hostOf,
  managementPortOf,
  queryPortOf,
  MAX_ROWS,
  hooks,
  setTransport: (fake) => {
    transport = fake;
  },
};
