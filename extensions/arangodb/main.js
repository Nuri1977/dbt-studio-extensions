// Main-process half of the ArangoDB extension: how Studio reaches ArangoDB
// (a single server, a cluster's coordinator, the Docker image, or
// ArangoGraph) over its HTTP API, with Node's own http/https modules and no
// driver.
//
// Queries are AQL, sent as typed to POST /_db/<database>/_api/cursor; the
// rows are read a batch at a time with the cursor id, up to a row cap.
// Several queries separated by ';' run one after another and the last one's
// result is shown. Each query carries a marker comment, so Stop can find it
// in /_api/query/current and kill it (DELETE /_api/query/<id>), delete its
// cursor (DELETE /_api/cursor/<id>) and drop the request.
//
// A saved connection looks like:
//   { type: 'arangodb', name, host, port, ssl, trustServerCertificate,
//     authType, username, password, token, database }
//
// authType is one of:
//   basic   user name and password (HTTP basic auth)
//   jwt     a JSON Web Token sent as "Authorization: bearer <token>"
//   none    no sign-in (a server started with --server.authentication false)
//
// The Data tree shows each database as a schema (only the connection's
// database when one is set) with its document collections, edge collections
// (_from and _to marked as references to the vertex collections the named
// graphs give them), arangosearch and search-alias views, and named graphs.
//
// ArangoDB is not relational: there is no dbt adapter and no Rosetta CLI
// support, so the extension offers neither.

const http = require('node:http');
const https = require('node:https');
const { randomUUID } = require('node:crypto');

const AUTH_TYPES = ['basic', 'jwt', 'none'];
const DEFAULT_PORT = 8529;
const DEFAULT_USER = 'root';
const SYSTEM_DATABASE = '_system';
const MAX_ROWS = 10000;
const BATCH_SIZE = 1000;
const SAMPLE_SIZE = 100;
const MAX_COLLECTIONS = 300;
const CONNECT_TIMEOUT_MS = 15000;
const USER_AGENT = 'rosetta-dbt-studio-arangodb/0.1.0';
const GRAPH_SUFFIX = ' (graph)';
const MARKER = 'rosetta-studio';

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'arangodb',
  displayName: 'ArangoDB',
  aliases: ['arango', 'aql', 'arangograph'],
  // No dbt adapter exists for ArangoDB.
  capabilities: { dbt: false },
  // Collection and attribute names are case sensitive and quoted with
  // backticks in AQL; a row cap is a LIMIT.
  sql: { rules: { quote: 'backtick', folding: 'none', limit: 'limit' } },
};

const trimmed = (value) => (value == null ? '' : String(value).trim());
const authOf = (conn) => (AUTH_TYPES.includes(conn.authType) ? conn.authType : 'basic');
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const hostOf = (conn) => trimmed(conn.host).replace(/^\[(.*)\]$/, '$1');
const databaseOf = (conn) => trimmed(conn.database);
const queryDatabase = (conn) => databaseOf(conn) || SYSTEM_DATABASE;
const userOf = (conn) => trimmed(conn.username) || DEFAULT_USER;
const isSecure = (conn) => conn.ssl === true;
const targetText = (conn) => {
  const host = hostOf(conn);
  return `${host.includes(':') ? `[${host}]` : host}:${portOf(conn)}`;
};

// ------------------------------------------------------------ JSON values

// A whole number too big for a JavaScript number, kept as its digits.
class BigText {
  constructor(text) {
    this.text = text;
  }

  toJSON() {
    return this.text;
  }

  toString() {
    return this.text;
  }
}

// JSON.parse, except that whole numbers too big for a JavaScript number come
// back as BigText, so no digit is lost (ArangoDB keeps 64-bit integers).
const parseJson = (text) => {
  let out = '';
  let i = 0;
  let last = 0;
  const big = [];
  // A placeholder no real string starts with (a fresh one per answer).
  const tag = `@@big-${randomUUID()}@@`;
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
        out += `${text.slice(last, i)}"${tag}${big.length}"`;
        big.push(token);
        last = j;
      }
      i = j;
    } else {
      i += 1;
    }
  }
  if (!big.length) return JSON.parse(text);
  return JSON.parse(out + text.slice(last), (_key, value) => {
    if (typeof value === 'string' && value.startsWith(tag)) return new BigText(big[Number(value.slice(tag.length))]);
    return value;
  });
};

// --------------------------------------------------------- the transport

// One HTTP request: { status, headers, body }. Replaced in the tests.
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

// Kept by the tests to stand in for the network and for ids.
const hooks = {
  transport: realTransport,
  newId: () => `${MARKER}-${randomUUID()}`,
};

const authHeader = (conn) => {
  const kind = authOf(conn);
  if (kind === 'none') return {};
  if (kind === 'jwt') return { Authorization: `bearer ${trimmed(conn.token).replace(/^bearer\s+/i, '')}` };
  return { Authorization: `Basic ${Buffer.from(`${userOf(conn)}:${conn.password == null ? '' : conn.password}`).toString('base64')}` };
};

const dbPath = (database) => `/_db/${encodeURIComponent(database)}`;

// One call to the HTTP API: the parsed JSON answer, or an error with
// ArangoDB's errorNum and message.
const call = async (conn, method, path, payload, signal) => {
  const body = payload === undefined ? undefined : JSON.stringify(payload);
  const headers = { 'User-Agent': USER_AGENT, Accept: 'application/json', ...authHeader(conn) };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    headers['Content-Length'] = Buffer.byteLength(body);
  }
  const options = { protocol: isSecure(conn) ? 'https:' : 'http:', hostname: hostOf(conn), port: portOf(conn), path, method, headers };
  if (isSecure(conn)) {
    options.rejectUnauthorized = conn.trustServerCertificate !== true;
    options.servername = /^[\d.]+$|:/.test(options.hostname) ? undefined : options.hostname;
  }
  const response = await hooks.transport(options, body, signal);
  const text = String(response.body || '').trim();
  let json = {};
  if (text) {
    try {
      json = parseJson(text);
    } catch {
      json = { raw: text };
    }
  }
  if (response.status === 401) {
    throw Object.assign(new Error(json.errorMessage || 'not authorized'), { auth: true, status: 401, errorNum: json.errorNum });
  }
  if (response.status >= 400 || json.error === true) {
    const message = json.errorMessage || (json.raw ? `HTTP ${response.status}: ${json.raw.slice(0, 200)}` : `HTTP ${response.status}`);
    throw Object.assign(new Error(message), { status: response.status, errorNum: json.errorNum });
  }
  if (json.raw !== undefined) {
    throw Object.assign(new Error(`The server did not answer with JSON (HTTP ${response.status}). Is this ArangoDB's port?`), { status: response.status });
  }
  return json;
};

// Takes the marker comment (see `marked`) out of a message, whole or as
// ArangoDB cut it in "near '...'".
const withoutMarker = (message, id) => {
  if (!id) return message;
  const full = `\n/* ${id} */`;
  let text = String(message).split(full).join('');
  for (let k = full.length - 1; k > 0; k -= 1) {
    const cut = `${full.slice(0, k)}...`;
    if (text.includes(cut)) text = text.split(cut).join('...');
  }
  return text;
};

const cancelledError = () => Object.assign(new Error('Query cancelled'), { cancelled: true });

// ------------------------------------------------------------ AQL text

// The tokens of AQL text outside strings and comments, each with its
// nesting depth in (), [] and {}. Words are upper-cased.
const scan = (text) => {
  const tokens = [];
  const n = text.length;
  let i = 0;
  let depth = 0;
  while (i < n) {
    const c = text[i];
    const d = text[i + 1];
    if (c === '/' && d === '/') {
      const end = text.indexOf('\n', i);
      i = end < 0 ? n : end;
    } else if (c === '/' && d === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? n : end + 2;
    } else if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < n && text[j] !== c) j += text[j] === '\\' ? 2 : 1;
      tokens.push({ kind: 'string', start: i, end: Math.min(j + 1, n), depth });
      i = j + 1;
    } else if (c === '`' || c === '´') {
      let j = i + 1;
      while (j < n && text[j] !== c) j += text[j] === '\\' ? 2 : 1;
      tokens.push({ kind: 'name', value: text.slice(i + 1, j), start: i, end: Math.min(j + 1, n), depth });
      i = j + 1;
    } else if (c === '(' || c === '[' || c === '{') {
      tokens.push({ kind: 'open', value: c, start: i, end: i + 1, depth });
      depth += 1;
      i += 1;
    } else if (c === ')' || c === ']' || c === '}') {
      depth = Math.max(0, depth - 1);
      tokens.push({ kind: 'close', value: c, start: i, end: i + 1, depth });
      i += 1;
    } else if (/[A-Za-z_$@]/.test(c)) {
      let j = i;
      while (j < n && /[A-Za-z0-9_$@]/.test(text[j])) j += 1;
      tokens.push({ kind: 'word', value: text.slice(i, j).toUpperCase(), start: i, end: j, depth });
      i = j;
    } else if (/\s/.test(c)) {
      i += 1;
    } else {
      tokens.push({ kind: c === ';' ? 'semi' : 'punct', value: c, start: i, end: i + 1, depth });
      i += 1;
    }
  }
  return tokens;
};

// Queries separated by ';' outside strings, comments and brackets. Empty and
// comment-only parts are left out.
const splitStatements = (text) => {
  const source = String(text || '');
  const statements = [];
  let start = 0;
  const push = (end) => {
    const piece = source.slice(start, end).trim();
    if (piece && scan(piece).length) statements.push(piece);
  };
  scan(source).forEach((token) => {
    if (token.kind === 'semi' && token.depth === 0) {
      push(token.start);
      start = token.end;
    }
  });
  push(source.length);
  return statements;
};

const MODIFYING = ['INSERT', 'UPDATE', 'REPLACE', 'REMOVE', 'UPSERT'];
// Whether a query changes data (a write keyword at the top level).
const isModification = (statement) =>
  scan(statement).some((token, index, tokens) => {
    if (token.kind !== 'word' || token.depth !== 0 || !MODIFYING.includes(token.value)) return false;
    const before = tokens[index - 1];
    return !(before && before.kind === 'punct' && before.value === '.' && before.end === token.start);
  });

// Studio's notebooks cap a SELECT with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// AQL is not SQL: the wrapper is taken off and the rows read are capped (the
// cursor is deleted once the cap is reached).
const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;

function studioPaging(sql) {
  if (typeof sql !== 'string') return { text: sql, cap: null };
  const match = ROW_CAP_WRAPPER.exec(sql);
  if (!match) return { text: sql, cap: null };
  return { text: match[1].replace(/[\s;]+$/, ''), cap: Number(match[2]) };
}

// The marker comment that lets Stop find the query in /_api/query/current.
// At the end, so error positions stay those of the typed text.
const marked = (statement, id) => `${statement}\n/* ${id} */`;

// --------------------------------------------------- the Data tree's SQL
// Studio's Data tree menu writes SQL for a table (select rows, count rows,
// distinct values, count by value) as <database>.<collection>. It is turned
// into AQL that runs in that database; anything else is sent as typed.

const IDENT = '(?:`(?:[^`]|``)+`|"(?:[^"]|"")+"|[A-Za-z_][A-Za-z0-9_-]*)';
const TREE_SELECT = new RegExp(
  `^SELECT\\s+(DISTINCT\\s+)?([\\s\\S]+?)\\s+FROM\\s+(${IDENT})\\.(${IDENT})` +
    `(?:\\s+GROUP\\s+BY\\s+(${IDENT})\\s+ORDER\\s+BY\\s+total_rows\\s+DESC)?(?:\\s+LIMIT\\s+(\\d+))?\\s*;?\\s*$`,
  'i',
);
const unquote = (name) => {
  if (/^`[\s\S]*`$/.test(name)) return name.slice(1, -1).replace(/``/g, '`');
  if (/^"[\s\S]*"$/.test(name)) return name.slice(1, -1).replace(/""/g, '"');
  return name;
};
// An AQL name in backticks (collection, view, attribute).
const quote = (name) => `\`${String(name).replace(/\\/g, '\\\\').replace(/`/g, '\\`')}\``;
const COUNT_STAR = /^COUNT\(\*\)\s+AS\s+total_rows$/i;

// The tree's SQL as { database, aql } or { database, graph, limit } (the
// edges of a named graph, built once its edge collections are known).
const fromTreeSql = (statement) => {
  const match = TREE_SELECT.exec(String(statement).trim());
  if (!match) return null;
  const [, distinct, list, schemaText, nameText, groupBy, limitText] = match;
  const database = unquote(schemaText);
  const name = unquote(nameText);
  const limit = limitText ? `\n  LIMIT ${Number(limitText)}` : '';
  const items = list
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  if (name.endsWith(GRAPH_SUFFIX)) {
    if (items.length === 1 && items[0] === '*' && !distinct && !groupBy) {
      return { database, graph: name.slice(0, -GRAPH_SUFFIX.length), limit: limitText ? Number(limitText) : null };
    }
    return null;
  }
  const source = `FOR d IN ${quote(name)}`;
  const attribute = (text) => (new RegExp(`^${IDENT}$`).test(text) ? unquote(text) : null);
  if (items.length === 1 && items[0] === '*' && !distinct && !groupBy) {
    return { database, aql: `${source}${limit}\n  RETURN d` };
  }
  if (items.length === 1 && COUNT_STAR.test(items[0]) && !distinct && !groupBy) {
    return { database, aql: `${source}\n  COLLECT WITH COUNT INTO total_rows\n  RETURN { total_rows }` };
  }
  if (groupBy && items.length === 2 && COUNT_STAR.test(items[1]) && !distinct) {
    const key = attribute(items[0]);
    if (!key) return null;
    return {
      database,
      aql: `${source}\n  COLLECT value = d.${quote(key)} WITH COUNT INTO total_rows\n  SORT total_rows DESC${limit}\n  RETURN { ${quote(key)}: value, total_rows }`,
    };
  }
  if (groupBy) return null;
  const keys = items.map(attribute);
  if (keys.some((key) => !key)) return null;
  const object = `{ ${keys.map((key) => `${quote(key)}: d.${quote(key)}`).join(', ')} }`;
  if (distinct) {
    return {
      database,
      aql: `${source}\n  COLLECT ${keys.map((key, i) => `v${i} = d.${quote(key)}`).join(', ')}${limit}\n  RETURN { ${keys.map((key, i) => `${quote(key)}: v${i}`).join(', ')} }`,
    };
  }
  return { database, aql: `${source}${limit}\n  RETURN ${object}` };
};

// --------------------------------------------------------------- results

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value) && !(value instanceof BigText);

const jsonText = (value) => JSON.stringify(value);

// A value as the result grid shows it: objects and arrays as JSON text,
// 64-bit integers past JavaScript's safe range as their digits.
const toCell = (value) => {
  if (value === undefined || value === null) return null;
  if (value instanceof BigText) return value.text;
  if (typeof value === 'object') return jsonText(value);
  return value;
};

// AQL's type of a value, as the column type.
const typeOf = (value) => {
  if (value === undefined || value === null) return 'NULL';
  if (value instanceof BigText) return 'INTEGER';
  if (typeof value === 'number') return Number.isInteger(value) ? 'INTEGER' : 'DOUBLE';
  if (typeof value === 'string') return 'STRING';
  if (typeof value === 'boolean') return 'BOOLEAN';
  if (Array.isArray(value)) return 'ARRAY';
  return 'OBJECT';
};

// The type of a column: its values' type, nulls aside; INTEGER and DOUBLE
// together are DOUBLE, other mixes are joined with |.
const columnType = (types) => {
  const set = new Set(types.filter((type) => type !== 'NULL'));
  if (!set.size) return types.length ? 'NULL' : 'ANY';
  if (set.size === 2 && set.has('INTEGER') && set.has('DOUBLE')) return 'DOUBLE';
  return Array.from(set).sort().join(' | ');
};

// AQL rows as Studio's grid takes them. Objects give one column per
// attribute (in the order they first appear); any other value goes in a
// column named "value".
const toTable = (rows) => {
  const names = [];
  const seen = new Set();
  const add = (name) => {
    if (!seen.has(name)) {
      seen.add(name);
      names.push(name);
    }
  };
  rows.forEach((row) => {
    if (isPlainObject(row)) Object.keys(row).forEach(add);
    else add('value');
  });
  const records = rows.map((row) => (isPlainObject(row) ? row : { value: row }));
  const data = records.map((record) => Object.fromEntries(names.map((name) => [name, toCell(record[name])])));
  return {
    success: true,
    data,
    fields: names.map((name) => ({ name, type: -1, dataTypeName: columnType(records.map((record) => typeOf(record[name]))) })),
    rowCount: data.length,
  };
};

// What a query that changes data did, from the cursor's stats.
const statsRow = (stats) =>
  toTable([
    {
      writesExecuted: (stats && stats.writesExecuted) || 0,
      writesIgnored: (stats && stats.writesIgnored) || 0,
    },
  ]);

// ------------------------------------------------------------ the cursor

// Runs one AQL query to its end or to `cap` rows: POST /_api/cursor, then
// the next batches with the cursor id. A cursor left with rows is deleted.
const runQuery = async (conn, database, aql, { cap = MAX_ROWS, signal, state = {} } = {}) => {
  const most = Math.min(cap || MAX_ROWS, MAX_ROWS);
  const first = await call(
    conn,
    'POST',
    `${dbPath(database)}/_api/cursor`,
    { query: aql, batchSize: Math.min(most, BATCH_SIZE), options: { stream: true } },
    signal,
  );
  const rows = Array.isArray(first.result) ? first.result.slice() : [];
  let answer = first;
  state.cursor = first.hasMore ? first.id : null;
  while (answer.hasMore && rows.length < most) {
    if (state.cancelled) throw cancelledError();
    // eslint-disable-next-line no-await-in-loop
    answer = await call(conn, 'POST', `${dbPath(database)}/_api/cursor/${encodeURIComponent(first.id)}`, undefined, signal);
    rows.push(...(Array.isArray(answer.result) ? answer.result : []));
  }
  if (answer.hasMore) await call(conn, 'DELETE', `${dbPath(database)}/_api/cursor/${encodeURIComponent(first.id)}`).catch(() => {});
  state.cursor = null;
  const extra = answer.extra || first.extra || {};
  return { rows: rows.slice(0, most), stats: extra.stats || {}, warnings: extra.warnings || [], truncated: Boolean(answer.hasMore) || rows.length > most };
};

// Stop: kills the running query that carries `id` in its text (found in
// /_api/query/current of that database), and deletes an open cursor.
const killQuery = async (conn, database, id, cursor) => {
  let killed = 0;
  try {
    const running = await call(conn, 'GET', `${dbPath(database)}/_api/query/current`);
    const mine = (Array.isArray(running) ? running : []).filter((item) => String(item.query || '').includes(id));
    for (const item of mine) {
      // eslint-disable-next-line no-await-in-loop
      await call(conn, 'DELETE', `${dbPath(database)}/_api/query/${encodeURIComponent(item.id)}`).catch(() => {});
      killed += 1;
    }
  } catch {
    // Query tracking may be off, or the user may not list queries.
  }
  if (cursor) {
    await call(conn, 'DELETE', `${dbPath(database)}/_api/cursor/${encodeURIComponent(cursor)}`).catch(() => {});
  }
  return killed;
};

// ------------------------------------------------------------ messages

const messageOf = (error, conn) => {
  if (!error) return 'Unknown error';
  const text = error.message || String(error);
  const code = error.code || '';
  if (error.auth || error.status === 401) {
    return authOf(conn || {}) === 'jwt'
      ? `ArangoDB refused the token (${text}); it may have expired`
      : `ArangoDB refused the sign-in: ${text}`;
  }
  if (error.errorNum === 1228) return `${text} (pick one with "List databases", or leave Database empty for _system)`;
  if (error.errorNum === 1203) return `${text} (the collection or view does not exist in database ${queryDatabase(conn || {})})`;
  if (code === 'ECONNREFUSED') return `Nothing answers at ${targetText(conn || {})}. Is ArangoDB running, and is this its HTTP port (8529 by default)?`;
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return `The host was not found: ${hostOf(conn || {})}`;
  if (code === 'ETIMEDOUT') return `Could not reach ${targetText(conn || {})} within ${CONNECT_TIMEOUT_MS / 1000} seconds`;
  if (/wrong version number|EPROTO|packet length too long|disconnected before secure TLS/i.test(`${code} ${text}`)) {
    return `ArangoDB at ${targetText(conn || {})} does not speak TLS on this port: turn off "Use TLS"`;
  }
  if (code === 'ECONNRESET' && !isSecure(conn || {})) {
    return `The connection was reset at ${targetText(conn || {})}; if ArangoDB listens with TLS (ssl:// endpoint), turn on "Use TLS"`;
  }
  if (/self[- ]signed|unable to verify|certificate|CERT_/i.test(`${code} ${text}`)) {
    return `The server's certificate is not trusted (${code || text}): tick "Trust the server certificate" for a self-signed one`;
  }
  return text;
};

// ----------------------------------------------------- what Studio calls

const validate = async (conn) => {
  const host = trimmed(conn.host);
  if (!host) throw new Error('Host is required');
  if (/^[a-z+]+:\/\//i.test(host) || host.includes('/')) {
    throw new Error('Enter a host name only, without http:// or a path (tick "Use TLS" for https)');
  }
  if (conn.port !== undefined && conn.port !== '' && conn.port !== null) {
    const port = Number(conn.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Port must be a number between 1 and 65535');
  }
  if (authOf(conn) === 'jwt' && !trimmed(conn.token)) throw new Error('A JWT is required');
  const database = databaseOf(conn);
  if (database && /[/]/.test(database)) throw new Error('A database name cannot contain "/"');
};

const LICENSES = { community: 'Community', enterprise: 'Enterprise' };
const ROLES = { SINGLE: 'single server', COORDINATOR: 'cluster coordinator', PRIMARY: 'DB-Server', AGENT: 'Agent' };

// What the server is: version, license, role, storage engine, database.
const describeServer = async (conn) => {
  const version = await call(conn, 'GET', '/_api/version');
  if (version.server !== 'arango') throw new Error('This server answers HTTP but is not ArangoDB');
  const database = queryDatabase(conn);
  const current = await call(conn, 'GET', `${dbPath(database)}/_api/database/current`);
  let role = null;
  try {
    role = (await call(conn, 'GET', '/_admin/server/role')).role || null;
  } catch {
    // Not every user may ask.
  }
  let engine = null;
  try {
    engine = (await call(conn, 'GET', `${dbPath(database)}/_api/engine`)).name || null;
  } catch {
    // Older servers.
  }
  const result = current.result || {};
  return {
    arangodb: true,
    version: String(version.version),
    license: version.license || null,
    role,
    engine,
    database: result.name || database,
    isSystem: Boolean(result.isSystem),
    replicationFactor: result.replicationFactor === undefined ? null : result.replicationFactor,
    sharding: result.sharding === undefined ? null : result.sharding,
  };
};

const summarize = (info) => {
  const parts = [
    `ArangoDB ${info.version}${info.license ? ` (${LICENSES[info.license] || info.license})` : ''}`,
    info.role ? ROLES[info.role] || info.role.toLowerCase() : null,
    info.engine ? (info.engine === 'rocksdb' ? 'RocksDB' : info.engine) : null,
    `database ${info.database}`,
    info.replicationFactor !== null && info.role === 'COORDINATOR' ? `replication factor ${info.replicationFactor}` : null,
  ];
  return parts.filter(Boolean).join(' · ');
};

const serverInfo = async (conn) => {
  await validate(conn);
  try {
    const info = await describeServer(conn);
    return { ...info, summary: summarize(info) };
  } catch (error) {
    throw new Error(messageOf(error, conn));
  }
};

// Test Connection: GET /_api/version (signed in), then the connection's
// database must be there and readable.
const test = async (conn) => {
  await serverInfo(conn);
  return true;
};

// The edges of a named graph, for the Data tree's "select rows".
const graphAql = async (conn, database, graph, limit, signal) => {
  const answer = await call(conn, 'GET', `${dbPath(database)}/_api/gharial/${encodeURIComponent(graph)}`, undefined, signal);
  const edges = ((answer.graph && answer.graph.edgeDefinitions) || []).map((item) => item.collection);
  if (!edges.length) throw new Error(`The graph ${graph} has no edge definitions`);
  const part = (name) => `(FOR e IN ${quote(name)} RETURN e)`;
  const source = edges.length === 1 ? quote(edges[0]) : `UNION(${edges.map(part).join(', ')})`;
  return `FOR e IN ${source}${limit ? `\n  LIMIT ${limit}` : ''}\n  RETURN e`;
};

const query = async (conn, studioSql, ctx) => {
  const { text, cap } = studioPaging(studioSql);
  const statements = splitStatements(text);
  if (!statements.length) return { success: true, data: [], fields: [], rowCount: 0 };
  const id = hooks.newId();
  const controller = new AbortController();
  const state = { cancelled: false, cursor: null, database: queryDatabase(conn) };
  if (ctx && ctx.onCancelable) {
    // Stop: kill the query on the server (by the marker in its text),
    // delete its cursor, and drop the request, so the grid is free at once.
    ctx.onCancelable(async () => {
      if (state.cancelled) return;
      state.cancelled = true;
      const { cursor, database } = state;
      await killQuery(conn, database, id, cursor);
      controller.abort();
    });
  }
  try {
    let result = null;
    for (let index = 0; index < statements.length; index += 1) {
      if (state.cancelled) throw cancelledError();
      const statement = statements[index];
      const tree = fromTreeSql(statement);
      state.database = tree ? tree.database : queryDatabase(conn);
      // eslint-disable-next-line no-await-in-loop
      const aql = tree ? (tree.graph ? await graphAql(conn, tree.database, tree.graph, tree.limit, controller.signal) : tree.aql) : statement;
      const last = index === statements.length - 1;
      // eslint-disable-next-line no-await-in-loop
      const answer = await runQuery(conn, state.database, marked(aql, id), {
        cap: last ? cap : MAX_ROWS,
        signal: controller.signal,
        state,
      });
      result = !answer.rows.length && (isModification(aql) || answer.stats.writesExecuted || answer.stats.writesIgnored)
        ? statsRow(answer.stats)
        : toTable(answer.rows);
    }
    if (state.cancelled) return { success: false, error: 'Query cancelled' };
    return result;
  } catch (error) {
    if (state.cancelled || (error && error.cancelled)) return { success: false, error: 'Query cancelled' };
    let message = withoutMarker(messageOf(error, conn), id);
    if (error && error.errorNum === 1501 && /^\s*(SELECT|WITH\s+\w+\s+AS)\b/i.test(text)) {
      message = `ArangoDB runs AQL, not SQL (FOR d IN collection LIMIT 10 RETURN d). ${message}`;
    }
    return { success: false, error: message };
  }
};

// ------------------------------------------------------------ Data tree

const column = (name, typeName, index, { key = false, nullable = true, foreignKeys = [] } = {}) => ({
  name,
  typeName,
  ordinalPosition: index + 1,
  primaryKeySequenceId: key ? 1 : 0,
  columnDisplaySize: 0,
  scale: 0,
  precision: 0,
  columnProperties: [],
  autoincrement: false,
  primaryKey: key,
  nullable,
  foreignKeys,
});

const SYSTEM_ATTRIBUTES = ['_key', '_id', '_from', '_to', '_rev'];

// Top-level attributes of sampled documents: name, type and whether every
// sampled document has it. System attributes first, the rest in the order
// they first appear.
const sampleFields = (documents) => {
  const order = [];
  const stats = new Map();
  documents.forEach((document) => {
    if (!isPlainObject(document)) return;
    Object.entries(document).forEach(([key, value]) => {
      if (!stats.has(key)) {
        stats.set(key, { seen: 0, types: [] });
        order.push(key);
      }
      const info = stats.get(key);
      info.seen += 1;
      info.types.push(typeOf(value));
    });
  });
  const system = SYSTEM_ATTRIBUTES.filter((key) => stats.has(key));
  const rest = order.filter((key) => !SYSTEM_ATTRIBUTES.includes(key));
  return [...system, ...rest].map((name) => ({
    name,
    typeName: columnType(stats.get(name).types),
    nullable: stats.get(name).seen < documents.length,
  }));
};

const reference = (schema, table, columnName, target) => ({
  name: `${table}.${columnName}`,
  schema,
  tableName: table,
  columnName,
  deleteRule: '',
  primaryTableSchema: schema,
  primaryTableName: target,
  primaryColumnName: '_id',
});

const sample = async (conn, database, source) => {
  const answer = await runQuery(conn, database, `FOR d IN ${quote(source)} LIMIT ${SAMPLE_SIZE} RETURN d`, { cap: SAMPLE_SIZE });
  return answer.rows;
};

// Up to `limit` calls at a time.
const eachLimited = async (items, limit, fn) => {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      // eslint-disable-next-line no-await-in-loop
      results[index] = await fn(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
};

// One database's entries: document collections, edge collections, views,
// named graphs.
const databaseTables = async (conn, database) => {
  const path = dbPath(database);
  const collections = ((await call(conn, 'GET', `${path}/_api/collection?excludeSystem=true`)).result || [])
    .filter((item) => !item.isSystem && !String(item.name).startsWith('_'))
    .sort((a, b) => String(a.name).localeCompare(String(b.name)))
    .slice(0, MAX_COLLECTIONS);
  let views = [];
  try {
    views = ((await call(conn, 'GET', `${path}/_api/view`)).result || []).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  } catch {
    // Views need 3.4 or later.
  }
  let graphs = [];
  try {
    graphs = ((await call(conn, 'GET', `${path}/_api/gharial`)).graphs || []).sort((a, b) => String(a._key || a.name).localeCompare(String(b._key || b.name)));
  } catch {
    // No graph module for this user.
  }
  // Where an edge collection's _from and _to point, from the graphs.
  const ends = new Map();
  graphs.forEach((graph) =>
    (graph.edgeDefinitions || []).forEach((definition) => {
      const entry = ends.get(definition.collection) || { from: new Set(), to: new Set() };
      (definition.from || []).forEach((name) => entry.from.add(name));
      (definition.to || []).forEach((name) => entry.to.add(name));
      ends.set(definition.collection, entry);
    }),
  );
  const tables = await eachLimited(collections, 4, async (item) => {
    const name = String(item.name);
    const edge = item.type === 3;
    const [documents, count] = await Promise.all([
      sample(conn, database, name).catch(() => []),
      call(conn, 'GET', `${path}/_api/collection/${encodeURIComponent(name)}/count`).then((answer) => answer.count, () => undefined),
    ]);
    const fields = sampleFields(documents);
    const names = new Set(fields.map((field) => field.name));
    // A collection with no documents still shows its system attributes.
    (edge ? ['_key', '_id', '_from', '_to', '_rev'] : ['_key', '_id', '_rev']).forEach((key) => {
      if (!names.has(key)) fields.push({ name: key, typeName: 'STRING', nullable: false });
    });
    fields.sort((a, b) => {
      const rank = (field) => (SYSTEM_ATTRIBUTES.includes(field.name) ? SYSTEM_ATTRIBUTES.indexOf(field.name) : SYSTEM_ATTRIBUTES.length);
      return rank(a) - rank(b);
    });
    const end = ends.get(name);
    const table = {
      name,
      type: 'TABLE',
      schema: database,
      columns: fields.map((field, index) => {
        if (field.name === '_key') return column('_key', 'STRING (document key)', index, { key: true, nullable: false });
        if (edge && (field.name === '_from' || field.name === '_to')) {
          const targets = end ? Array.from(field.name === '_from' ? end.from : end.to).sort() : [];
          return column(field.name, `STRING (edge ${field.name === '_from' ? 'from' : 'to'}${targets.length ? `: ${targets.join(', ')}` : ''})`, index, {
            nullable: false,
            foreignKeys: targets.map((target) => reference(database, name, field.name, target)),
          });
        }
        return column(field.name, field.typeName, index, { nullable: SYSTEM_ATTRIBUTES.includes(field.name) ? false : field.nullable });
      }),
    };
    if (count !== undefined) table.rowCount = count;
    return table;
  });
  const viewTables = await eachLimited(views, 4, async (view) => {
    const name = String(view.name);
    let linked = new Map();
    try {
      const properties = await call(conn, 'GET', `${path}/_api/view/${encodeURIComponent(name)}/properties`);
      if (properties.links) {
        Object.values(properties.links).forEach((link) => {
          Object.keys((link && link.fields) || {}).forEach((field) => linked.set(field, (link.analyzers || ['identity']).join(', ')));
        });
      }
    } catch {
      linked = new Map();
    }
    const documents = await sample(conn, database, name).catch(() => []);
    const fields = sampleFields(documents);
    const names = new Set(fields.map((field) => field.name));
    linked.forEach((_analyzers, field) => {
      if (!names.has(field)) fields.push({ name: field, typeName: 'ANY', nullable: true });
    });
    return {
      name,
      type: 'VIEW',
      schema: database,
      columns: fields.map((field, index) =>
        column(field.name, linked.has(field.name) ? `${field.typeName} (indexed: ${linked.get(field.name)})` : field.typeName, index, {
          key: field.name === '_key',
          nullable: field.name === '_key' ? false : field.nullable,
        }),
      ),
    };
  });
  const graphTables = graphs.map((graph) => {
    const name = String(graph._key || graph.name);
    const definitions = (graph.edgeDefinitions || []).map((definition) => ({
      name: definition.collection,
      typeName: `EDGES ${(definition.from || []).join(', ')} -> ${(definition.to || []).join(', ')}`,
    }));
    const orphans = (graph.orphanCollections || []).map((orphan) => ({ name: orphan, typeName: 'VERTICES (orphan)' }));
    return {
      name: `${name}${GRAPH_SUFFIX}`,
      type: 'VIEW',
      schema: database,
      columns: [...definitions, ...orphans].map((item, index) => column(item.name, item.typeName, index)),
    };
  });
  return [...tables, ...viewTables, ...graphTables];
};

// The databases this login may use (GET /_api/database/user).
const listDatabases = async (conn) => {
  await validate(conn);
  try {
    const answer = await call(conn, 'GET', '/_api/database/user');
    return (answer.result || []).map(String).sort((a, b) => (a === SYSTEM_DATABASE ? -1 : b === SYSTEM_DATABASE ? 1 : a.localeCompare(b)));
  } catch (error) {
    throw new Error(messageOf(error, conn));
  }
};

// The Data tree: the connection's database, or (with no database set) every
// database this login may use, each as a schema.
const extractSchema = async (conn) => {
  try {
    const databases = databaseOf(conn) ? [databaseOf(conn)] : (await call(conn, 'GET', '/_api/database/user')).result || [SYSTEM_DATABASE];
    const all = [];
    for (const database of databases) {
      // eslint-disable-next-line no-await-in-loop
      all.push(...(await databaseTables(conn, String(database))));
    }
    return { tables: all };
  } catch (error) {
    throw new Error(messageOf(error, conn));
  }
};

const sameTarget = (a, b) =>
  hostOf(a).toLowerCase() === hostOf(b).toLowerCase() &&
  portOf(a) === portOf(b) &&
  isSecure(a) === isSecure(b) &&
  databaseOf(a) === databaseOf(b);

const nameHint = (conn) => databaseOf(conn) || hostOf(conn).split('.')[0] || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to ArangoDB, a multi-model (document and graph) database; queries are AQL, NOT SQL. ' +
  'Several queries may be separated by semicolons; they run in order and the last one\'s result is shown. ' +
  'Read: FOR f IN flight_board FILTER f.carrier == "TK" SORT f.dep_time LIMIT 25 RETURN { flight: f.flight_no, dest: f.dest }. ' +
  'Aggregate: FOR f IN flight_board COLLECT carrier = f.carrier AGGREGATE total = SUM(f.seats) RETURN { carrier, total }; count: COLLECT WITH COUNT INTO n RETURN n. ' +
  'Join: FOR f IN flights FOR a IN airports FILTER a._id == f._to RETURN { flight: f.flight_no, to: a.city }. ' +
  'Graph traversal: FOR v, e, p IN 1..3 OUTBOUND "airports/SKP" GRAPH "flight_network" RETURN { to: v._key, via: e.flight_no }; or OUTBOUND ... flights (an edge collection). ' +
  'Shortest path: FOR v, e IN OUTBOUND SHORTEST_PATH "airports/SKP" TO "airports/LHR" GRAPH "flight_network" RETURN v._key. ' +
  'Search views: FOR d IN flights_view SEARCH ANALYZER(d.status == "delayed", "identity") RETURN d. ' +
  'Write: INSERT { ... } INTO c, UPDATE "key" WITH { ... } IN c, REMOVE "key" IN c. ' +
  'Equality is ==, strings use double or single quotes, names with odd characters use backticks. Bind parameters are not available, so write literal values. ' +
  'Return objects ({ a: d.a, b: d.b }) for tabular results: each attribute becomes a column; nested objects and arrays come back as JSON text. ' +
  'The Data tree shows each database as a schema with its collections (edge collections have _from and _to), views, and named graphs ("<name> (graph)"). Always add LIMIT to exploratory queries.';

exports.activate = (api) => {
  // From here on Studio can save, test and query ArangoDB connections and
  // show their collections, views and graphs. ArangoDB has no dbt adapter
  // and no Rosetta support, so there is no dbt profile and no JDBC URL.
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
    integrations: {},
  });
  // The form's database picker and server info. They answer
  // { ok: true, items } / { ok: true, info } or { ok: false, error }.
  api.ipc.handle('arangodb:list-databases', async (_event, conn) => {
    try {
      return { ok: true, items: await listDatabases(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.ipc.handle('arangodb:server-info', async (_event, conn) => {
    try {
      return { ok: true, info: await serverInfo(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('ArangoDB connections are available');
};

exports.deactivate = () => {};

// For the extension's own tests.
exports.internals = {
  descriptor,
  validate,
  test,
  query,
  extractSchema,
  listDatabases,
  serverInfo,
  summarize,
  call,
  runQuery,
  killQuery,
  parseJson,
  BigText,
  scan,
  splitStatements,
  isModification,
  studioPaging,
  marked,
  withoutMarker,
  fromTreeSql,
  toCell,
  typeOf,
  columnType,
  toTable,
  sampleFields,
  authHeader,
  messageOf,
  sameTarget,
  nameHint,
  agentHint,
  hooks,
};
