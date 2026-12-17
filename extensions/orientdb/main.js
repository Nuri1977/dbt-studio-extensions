// Main-process half of the OrientDB extension: how Studio reaches OrientDB
// (the Docker image or a self-hosted server, 3.x) over its HTTP REST API,
// with Node's own http/https modules and no driver.
//
// Queries are OrientDB SQL:
//   - one statement goes to POST /command/<database>/sql; a query (SELECT,
//     MATCH, TRAVERSE) gets the row cap as the request's limit, so the server
//     stops there when the statement has no LIMIT of its own;
//   - several statements separated by ';' go together, as an SQL script, to
//     POST /command/<database>/script (LET, BEGIN / COMMIT, IF and WHILE
//     work); the last statement's result is shown.
// Each request carries a marker comment. Stop finds the request by that
// marker among the server's connections (GET /server, commandDetail),
// interrupts it (POST /connection/interrupt/<id>), kills the connection if
// it is still there, and drops the request.
//
// A saved connection looks like:
//   { type: 'orientdb', name, host, port, ssl, trustServerCertificate,
//     username, password, database, showSystemClasses }
//
// The Data tree shows each database as a schema (only the connection's
// database when one is set) with its classes: vertex classes (extending V),
// edge classes (extending E, with out and in as references to the vertex
// classes their records link), and document classes. A class's columns are
// @rid, @class, its declared properties (inherited ones included) and the
// schema-less fields found in a sample of its records.
//
// OrientDB is not relational: there is no dbt adapter and no Rosetta CLI
// support, so the extension offers neither.

const http = require('node:http');
const https = require('node:https');
const { randomUUID } = require('node:crypto');

const DEFAULT_PORT = 2480;
const BINARY_PORT = 2424;
const DEFAULT_USER = 'root';
const MAX_ROWS = 10000;
const SAMPLE_SIZE = 50;
const MAX_CLASSES = 300;
const CONNECT_TIMEOUT_MS = 15000;
const USER_AGENT = 'rosetta-dbt-studio-orientdb/0.1.0';
const MARKER = 'rosetta-studio';

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'orientdb',
  displayName: 'OrientDB',
  aliases: ['orient', 'orientdb-sql'],
  // No dbt adapter exists for OrientDB.
  capabilities: { dbt: false },
  // Class and property names are case sensitive and quoted with backticks;
  // a row cap is a LIMIT.
  sql: { rules: { quote: 'backtick', folding: 'none', limit: 'limit' } },
};

const trimmed = (value) => (value == null ? '' : String(value).trim());
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const hostOf = (conn) => trimmed(conn.host).replace(/^\[(.*)\]$/, '$1');
const databaseOf = (conn) => trimmed(conn.database);
const userOf = (conn) => trimmed(conn.username) || DEFAULT_USER;
const isSecure = (conn) => conn.ssl === true;
const targetText = (conn) => {
  const host = hostOf(conn);
  return `${host.includes(':') ? `[${host}]` : host}:${portOf(conn)}`;
};

// ------------------------------------------------------------ JSON values

// A number OrientDB sent that a JavaScript number cannot hold exactly (a
// LONG past 2^53), kept as its text.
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
// back as BigText, so no digit is lost.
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

// Kept by the tests to stand in for the network, for ids and for waits.
const hooks = {
  transport: realTransport,
  newId: () => `${MARKER}-${randomUUID()}`,
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

const authHeader = (conn) => ({
  Authorization: `Basic ${Buffer.from(`${userOf(conn)}:${conn.password == null ? '' : conn.password}`).toString('base64')}`,
});

const enc = (name) => encodeURIComponent(name);

// What OrientDB says in an error answer ({ errors: [{ code, content }] }),
// without the Java exception's class name and the "DB name" tail.
const serverMessage = (json, status) => {
  const first = json && Array.isArray(json.errors) && json.errors[0];
  let text = first ? String(first.content || first.reason || '') : '';
  text = text
    .split('\t')[0]
    .replace(/^(?:[a-z][\w$]*\.)+[A-Z][\w$]*(?:Exception|Error):\s*/, '')
    // A parse error's list of every token the parser would take says little.
    .replace(/\nWas expecting one of:[\s\S]*$/, '')
    .trim();
  return text || `HTTP ${status}`;
};

// One request: the answer's status, headers and text. 401 is an error that
// says so; other statuses are left to the caller.
const request = async (conn, method, path, { payload, signal, headers = {} } = {}) => {
  const body = payload === undefined ? undefined : JSON.stringify(payload);
  const all = { 'User-Agent': USER_AGENT, Accept: 'application/json', ...authHeader(conn), ...headers };
  if (body !== undefined) {
    all['Content-Type'] = 'application/json; charset=utf-8';
    all['Content-Length'] = Buffer.byteLength(body);
  }
  // A connection of its own per request (agent: false): OrientDB closes a
  // kept-alive connection after some answers (a refused sign-in), and Stop
  // ends one request's connection only.
  const options = { protocol: isSecure(conn) ? 'https:' : 'http:', hostname: hostOf(conn), port: portOf(conn), path, method, headers: all, agent: false };
  if (isSecure(conn)) {
    options.rejectUnauthorized = conn.trustServerCertificate !== true;
    options.servername = /^[\d.]+$|:/.test(options.hostname) ? undefined : options.hostname;
  }
  const response = await hooks.transport(options, body, signal);
  return { status: response.status, headers: response.headers || {}, text: String(response.body || '').trim() };
};

// One call that answers JSON: the parsed answer, or an error with
// OrientDB's message and the HTTP status.
const call = async (conn, method, path, options = {}) => {
  const answer = await request(conn, method, path, options);
  let json = null;
  if (answer.text) {
    try {
      json = parseJson(answer.text);
    } catch {
      json = null;
    }
  }
  if (answer.status === 401) {
    throw Object.assign(new Error(serverMessage(json, 401)), { auth: true, status: 401 });
  }
  if (answer.status >= 400) {
    const message = json ? serverMessage(json, answer.status) : `HTTP ${answer.status}${answer.text ? `: ${answer.text.slice(0, 200)}` : ''}`;
    throw Object.assign(new Error(message), { status: answer.status });
  }
  if (answer.text && json === null) {
    throw Object.assign(new Error(`The server did not answer with JSON (HTTP ${answer.status}). Is this OrientDB's HTTP port?`), { status: answer.status });
  }
  return json || {};
};

// Takes the marker comment (see `marked`) out of a message.
const withoutMarker = (message, id) => {
  if (!id) return message;
  return String(message).split(`\n/* ${id} */`).join('').split(`/* ${id} */`).join('');
};

const cancelledError = () => Object.assign(new Error('Query cancelled'), { cancelled: true });

// ------------------------------------------------------------ SQL text

// The tokens of OrientDB SQL outside strings and comments, each with its
// nesting depth in (), [] and {}. Words are upper-cased; `names` keep their
// text. '-- ...' comments are tokens of their own, so they can be taken out
// (OrientDB's parser does not take them inside a statement).
const scan = (text) => {
  const tokens = [];
  const n = text.length;
  let i = 0;
  let depth = 0;
  while (i < n) {
    const c = text[i];
    const d = text[i + 1];
    if (c === '-' && d === '-') {
      const end = text.indexOf('\n', i);
      tokens.push({ kind: 'comment', start: i, end: end < 0 ? n : end, depth });
      i = end < 0 ? n : end;
    } else if (c === '/' && d === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? n : end + 2;
    } else if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < n && text[j] !== c) j += text[j] === '\\' ? 2 : 1;
      tokens.push({ kind: 'string', start: i, end: Math.min(j + 1, n), depth });
      i = j + 1;
    } else if (c === '`') {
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
      tokens.push({ kind: 'word', value: text.slice(i, j).toUpperCase(), text: text.slice(i, j), start: i, end: j, depth });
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

const code = (tokens) => tokens.filter((token) => token.kind !== 'comment');

// Statements separated by ';' outside strings, comments and brackets (a
// WHILE or IF block's statements stay in their block). Empty and
// comment-only parts are left out.
const splitStatements = (text) => {
  const source = String(text || '');
  const statements = [];
  let start = 0;
  const push = (end) => {
    const piece = source.slice(start, end).trim();
    if (piece && code(scan(piece)).length) statements.push(piece);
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

// The text without '-- ...' comments (outside strings).
const withoutLineComments = (text) => {
  let out = '';
  let last = 0;
  scan(text).forEach((token) => {
    if (token.kind === 'comment') {
      out += text.slice(last, token.start);
      last = token.end;
    }
  });
  return (out + text.slice(last)).replace(/[ \t]+$/gm, '').trim();
};

const firstWord = (statement) => {
  const token = code(scan(statement))[0];
  return token && token.kind === 'word' ? token.value : '';
};

// Statements that read: the request's limit caps their rows.
const READS = ['SELECT', 'MATCH', 'TRAVERSE'];
const isRead = (statement) => READS.includes(firstWord(statement));

// Studio's notebooks cap a SELECT with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// OrientDB does not name a subquery with AS: the wrapper is taken off and the
// cap is sent as the request's limit (and the rows are cut to it).
const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;

function studioPaging(sql) {
  if (typeof sql !== 'string') return { text: sql, cap: null };
  const match = ROW_CAP_WRAPPER.exec(sql);
  if (!match) return { text: sql, cap: null };
  return { text: match[1].replace(/[\s;]+$/, ''), cap: Number(match[2]) };
}

// The marker comment that lets Stop find the request among the server's
// connections. At the end, so error positions stay those of the typed text.
const marked = (statement, id) => `${statement}\n/* ${id} */`;

// --------------------------------------------------- the Data tree's SQL
// Studio's Data tree menu writes SQL for a class as <database>.<class>
// (SELECT ... FROM, INSERT INTO, UPDATE). OrientDB names a class alone, in
// the database the request goes to: the database part is taken off and the
// statement runs in that database. With a database set on the connection,
// only that database's name is taken off.

const QUALIFYING = ['FROM', 'INTO', 'UPDATE'];

// { text, database } with every <database>.<class> after FROM, INTO or
// UPDATE written as `class`; database is null when there was none.
const unqualify = (statement, connDatabase) => {
  const tokens = code(scan(statement));
  let out = '';
  let last = 0;
  let database = null;
  for (let k = 0; k + 3 < tokens.length; k += 1) {
    const [keyword, schema, dot, name] = tokens.slice(k, k + 4);
    const isName = (token) => token.kind === 'name' || (token.kind === 'word' && /^[A-Za-z_]/.test(token.text));
    if (
      keyword.kind === 'word' &&
      QUALIFYING.includes(keyword.value) &&
      isName(schema) &&
      dot.kind === 'punct' &&
      dot.value === '.' &&
      isName(name) &&
      schema.end === dot.start &&
      dot.end === name.start
    ) {
      const schemaName = schema.kind === 'name' ? schema.value : schema.text;
      const className = name.kind === 'name' ? name.value : name.text;
      if (connDatabase && schemaName !== connDatabase) continue;
      if (database && database !== schemaName) {
        throw new Error(`One statement names two databases (${database} and ${schemaName}); a request runs in one database`);
      }
      database = schemaName;
      out += `${statement.slice(last, schema.start)}${quote(className)}`;
      last = name.end;
      k += 3;
    }
  }
  return { text: out + statement.slice(last), database };
};

// A class or property name in backticks.
const quote = (name) => `\`${String(name).replace(/\\/g, '\\\\').replace(/`/g, '\\`')}\``;

// --------------------------------------------------------------- results

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value) && !(value instanceof BigText);

// Keys OrientDB's JSON adds to a record that are not its fields.
const META = ['@type', '@fieldTypes'];
const RID = /^#-?\d+:-?\d+$/;

// A value as JSON text without OrientDB's @type, @fieldTypes and the
// @version of embedded documents.
const clean = (value) => {
  if (Array.isArray(value)) return value.map(clean);
  if (!isPlainObject(value)) return value;
  const out = {};
  Object.entries(value).forEach(([key, item]) => {
    if (META.includes(key)) return;
    if (key === '@version' && value['@rid'] === undefined) return;
    out[key] = clean(item);
  });
  return out;
};

// A value as the result grid shows it: objects and arrays as JSON text,
// LONGs past JavaScript's safe range as their digits.
const toCell = (value) => {
  if (value === undefined || value === null) return null;
  if (value instanceof BigText) return value.text;
  if (typeof value === 'object') return JSON.stringify(clean(value));
  return value;
};

// OrientDB's own type codes in a record's @fieldTypes.
const FIELD_TYPES = {
  s: 'SHORT',
  l: 'LONG',
  f: 'FLOAT',
  d: 'DOUBLE',
  c: 'DECIMAL',
  t: 'DATETIME',
  a: 'DATE',
  e: 'EMBEDDEDSET',
  x: 'LINK',
  z: 'LINKLIST',
  n: 'LINKSET',
  m: 'LINKMAP',
  g: 'LINKBAG',
  u: 'CUSTOM',
};

// "since=t,out_Bought=g" as { since: 't', out_Bought: 'g' }.
const fieldTypesOf = (record) => {
  const out = {};
  String((record && record['@fieldTypes']) || '')
    .split(',')
    .forEach((part) => {
      const at = part.indexOf('=');
      if (at > 0) out[part.slice(0, at)] = part.slice(at + 1);
    });
  return out;
};

const INT_MAX = 2147483647;

// The type of a value: OrientDB's when the record says it (@fieldTypes),
// otherwise read from the JSON value.
const typeOf = (value, fieldType) => {
  if (value === undefined || value === null) return 'NULL';
  if (fieldType === 'b') return typeof value === 'string' ? 'BINARY' : 'BYTE';
  if (fieldType && FIELD_TYPES[fieldType]) return FIELD_TYPES[fieldType];
  if (value instanceof BigText) return 'LONG';
  if (typeof value === 'number') {
    if (!Number.isInteger(value)) return 'DOUBLE';
    return Math.abs(value) > INT_MAX ? 'LONG' : 'INTEGER';
  }
  if (typeof value === 'string') return RID.test(value) ? 'LINK' : 'STRING';
  if (typeof value === 'boolean') return 'BOOLEAN';
  if (Array.isArray(value)) return value.length && value.every((item) => typeof item === 'string' && RID.test(item)) ? 'LINKLIST' : 'EMBEDDEDLIST';
  return value['@rid'] !== undefined ? 'LINK' : 'EMBEDDED';
};

// The type of a column: its values' type, nulls aside. Whole numbers and
// decimals together are the wider type; other mixes are joined with |.
const NUMERIC = ['BYTE', 'SHORT', 'INTEGER', 'LONG', 'FLOAT', 'DOUBLE', 'DECIMAL'];
const columnType = (types) => {
  const set = new Set(types.filter((type) => type !== 'NULL'));
  if (!set.size) return types.length ? 'NULL' : 'ANY';
  if (set.size > 1 && Array.from(set).every((type) => NUMERIC.includes(type))) {
    return NUMERIC.filter((type) => set.has(type)).pop();
  }
  return Array.from(set).sort().join(' | ');
};

// OrientDB rows as Studio's grid takes them: one column per field (in the
// order they first appear), @rid, @class and @version included; a row that
// is not an object goes in a column named "value".
// The record attributes have fixed types.
const ATTRIBUTE_TYPES = { '@rid': 'RID', '@class': 'STRING', '@version': 'INTEGER' };

const toTable = (rows) => {
  const names = [];
  const seen = new Set();
  const add = (name) => {
    // ORDER BY on a field that is not projected leaves a helper column
    // (_$$$ORDER_BY_ALIAS$$$_0) in the answer: not shown.
    if (!seen.has(name) && !META.includes(name) && !name.startsWith('_$$$')) {
      seen.add(name);
      names.push(name);
    }
  };
  rows.forEach((row) => {
    if (isPlainObject(row)) Object.keys(row).forEach(add);
    else add('value');
  });
  const records = rows.map((row) => (isPlainObject(row) ? row : { value: row }));
  const fieldTypes = records.map(fieldTypesOf);
  const data = records.map((record) => Object.fromEntries(names.map((name) => [name, toCell(record[name])])));
  return {
    success: true,
    data,
    fields: names.map((name) => ({
      name,
      type: -1,
      dataTypeName: ATTRIBUTE_TYPES[name] || columnType(records.map((record, index) => typeOf(record[name], fieldTypes[index][name]))),
    })),
    rowCount: data.length,
  };
};

// ------------------------------------------------------- running a request

const COMMAND_HEADERS = { 'return-execution-plan': 'false' };

// Runs one statement (language sql) or a script (language script) in a
// database: the rows of its result.
const runCommand = async (conn, database, text, { language = 'sql', limit = null, signal } = {}) => {
  const path = `/command/${enc(database)}/${language}${limit ? `/-/${limit}` : ''}`;
  const answer = await call(conn, 'POST', path, { payload: { command: text }, signal, headers: COMMAND_HEADERS });
  return Array.isArray(answer.result) ? answer.result : [];
};

// Stop: interrupts the request that carries `id` in its text (found among
// the server's connections in GET /server), then kills its connection if it
// is still there. Answers how many were found. Needs a server user (root);
// for other users it finds nothing and Studio only drops the request.
const killQuery = async (conn, id) => {
  const mine = async () => {
    const server = await call(conn, 'GET', '/server');
    return (Array.isArray(server.connections) ? server.connections : []).filter((item) => String(item.commandDetail || '').includes(id));
  };
  let found = [];
  try {
    found = await mine();
    for (const item of found) {
      // eslint-disable-next-line no-await-in-loop
      await request(conn, 'POST', `/connection/interrupt/${enc(item.connectionId)}`).catch(() => {});
    }
    if (found.length) {
      await hooks.wait(500);
      const left = await mine();
      for (const item of left) {
        // eslint-disable-next-line no-await-in-loop
        await request(conn, 'POST', `/connection/kill/${enc(item.connectionId)}`).catch(() => {});
      }
    }
  } catch {
    // Not a server user: the server's connections cannot be listed.
  }
  return found.length;
};

// ------------------------------------------------------------ messages

const NO_DATABASE = 'Pick a Database on the connection (or name the class as <database>.<class>): OrientDB runs each statement in one database';

const messageOf = (error, conn) => {
  if (!error) return 'Unknown error';
  const text = error.message || String(error);
  const errorCode = error.code || '';
  // OrientDB answers 401 to a missing permission too, with its own words.
  if (error.auth && /does not have permission/i.test(text)) return text;
  if (error.auth || error.status === 401) {
    return databaseOf(conn || {})
      ? `OrientDB refused the sign-in to database ${databaseOf(conn)} (check the user and password; database users and server users are different)`
      : 'OrientDB refused the sign-in: check the user and password (with no Database set, the user must be a server user such as root)';
  }
  if (errorCode === 'ECONNREFUSED') return `Nothing answers at ${targetText(conn || {})}. Is OrientDB running, and is this its HTTP port (2480 by default)?`;
  if (errorCode === 'ENOTFOUND' || errorCode === 'EAI_AGAIN') return `The host was not found: ${hostOf(conn || {})}`;
  if (errorCode === 'ETIMEDOUT') return `Could not reach ${targetText(conn || {})} within ${CONNECT_TIMEOUT_MS / 1000} seconds`;
  if (/^HPE_/.test(errorCode) || /Parse Error/i.test(text)) {
    return `${targetText(conn || {})} does not answer HTTP${portOf(conn || {}) === BINARY_PORT ? ': 2424 is the binary port, use the HTTP port (2480)' : ''}. Is this OrientDB's HTTP port?`;
  }
  if (/wrong version number|EPROTO|packet length too long|disconnected before secure TLS/i.test(`${errorCode} ${text}`)) {
    return `OrientDB at ${targetText(conn || {})} does not speak TLS on this port: turn off "Use TLS"`;
  }
  if (errorCode === 'ECONNRESET' && !isSecure(conn || {})) {
    return `The connection was reset at ${targetText(conn || {})}; if OrientDB listens with TLS here, turn on "Use TLS"`;
  }
  if (/self[- ]signed|unable to verify|certificate|CERT_/i.test(`${errorCode} ${text}`)) {
    return `The server's certificate is not trusted (${errorCode || text}): tick "Trust the server certificate" for a self-signed one`;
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
  const database = databaseOf(conn);
  if (database && /[/\\?#]/.test(database)) throw new Error('A database name cannot contain "/", "\\", "?" or "#"');
};

// The databases on the server (GET /listDatabases, which OrientDB answers
// without a sign-in), sorted.
const databaseNames = async (conn) => {
  const answer = await call(conn, 'GET', '/listDatabases');
  return (Array.isArray(answer.databases) ? answer.databases : []).map(String).sort((a, b) => a.localeCompare(b));
};

// Whether the server is OrientDB, and its version (GET /server/version,
// which answers the version as plain text without a sign-in).
const serverVersion = async (conn) => {
  const answer = await request(conn, 'GET', '/server/version');
  if (answer.status >= 400 || !/^\d+\.\d+[\w.-]*$/.test(answer.text)) {
    throw new Error('This server answers HTTP but is not OrientDB (GET /server/version gave no version)');
  }
  return answer.text;
};

// Signs in to the database (GET /connect/<database>, 204), or, with no
// database, as a server user (GET /server). A database that is not there
// answers 401 too, so the list of databases tells the two apart.
const signIn = async (conn) => {
  const database = databaseOf(conn);
  if (!database) {
    await call(conn, 'GET', '/server');
    return;
  }
  try {
    await call(conn, 'GET', `/connect/${enc(database)}`);
  } catch (error) {
    if (error.auth) {
      const names = await databaseNames(conn).catch(() => null);
      if (names && !names.includes(database)) {
        throw new Error(`There is no database ${database} on this server${names.length ? ` (it has ${names.join(', ')})` : ''}`);
      }
    }
    throw error;
  }
};

// A class's kind, from its chain of superclasses: vertex (V), edge (E) or
// document.
const superclassesOf = (item) => {
  if (Array.isArray(item.superClasses) && item.superClasses.length) return item.superClasses.map(String);
  return item.superClass ? [String(item.superClass)] : [];
};

const ancestry = (byName, name) => {
  const out = [];
  const visit = (current) => {
    const item = byName.get(current);
    if (!item) return;
    superclassesOf(item).forEach((parent) => {
      if (!out.includes(parent)) {
        out.push(parent);
        visit(parent);
      }
    });
  };
  visit(name);
  return out;
};

const kindOf = (byName, name) => {
  if (name === 'V') return 'vertex';
  if (name === 'E') return 'edge';
  const chain = ancestry(byName, name);
  if (chain.includes('V')) return 'vertex';
  if (chain.includes('E')) return 'edge';
  return 'document';
};

// OrientDB's own classes: users, roles, functions, sequences, the scheduler,
// security policies and the spatial shapes.
const SYSTEM_CLASSES = ['OUser', 'ORole', 'OIdentity', 'OFunction', 'OSequence', 'OSchedule', 'OTriggered', 'ORestricted', 'OSecurityPolicy', 'OShape', 'OSecurityResource'];
const isSystemClass = (byName, name) => SYSTEM_CLASSES.includes(name) || ancestry(byName, name).some((parent) => SYSTEM_CLASSES.includes(parent));

// What the server is: version, Java, database and its classes.
const describeServer = async (conn) => {
  const version = await serverVersion(conn);
  await signIn(conn);
  const database = databaseOf(conn);
  if (!database) {
    const names = await databaseNames(conn);
    return { orientdb: true, version, database: null, databases: names.length };
  }
  const info = await call(conn, 'GET', `/database/${enc(database)}`);
  const classes = Array.isArray(info.classes) ? info.classes : [];
  const byName = new Map(classes.map((item) => [String(item.name), item]));
  const counts = { vertex: 0, edge: 0, document: 0 };
  classes.forEach((item) => {
    const name = String(item.name);
    if (name === 'V' || name === 'E' || isSystemClass(byName, name)) return;
    counts[kindOf(byName, name)] += 1;
  });
  const server = info.server || {};
  return {
    orientdb: true,
    version: String(server.version || version),
    java: server.javaVersion ? String(server.javaVersion) : null,
    database,
    classes: counts,
  };
};

const classCount = (count, kind) => `${count} ${kind} class${count === 1 ? '' : 'es'}`;

const summarize = (info) => {
  if (!info.database) return `OrientDB ${info.version} · ${info.databases} database${info.databases === 1 ? '' : 's'}`;
  const { vertex, edge, document } = info.classes;
  return [
    `OrientDB ${info.version}`,
    info.java ? `Java ${info.java.split(/[.+-]/)[0]}` : null,
    `database ${info.database}`,
    `${classCount(vertex, 'vertex')}, ${classCount(edge, 'edge')}, ${classCount(document, 'document')}`,
  ]
    .filter(Boolean)
    .join(' · ');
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

// Test Connection: the server must be OrientDB and the sign-in must work
// (in the connection's database, or as a server user without one).
const test = async (conn) => {
  await validate(conn);
  try {
    await serverVersion(conn);
    await signIn(conn);
  } catch (error) {
    throw new Error(messageOf(error, conn));
  }
  return true;
};

// The statements to send and where: { database, text, language, limit }.
const plan = (conn, statements, cap) => {
  const prepared = statements.map((statement) => unqualify(withoutLineComments(statement), databaseOf(conn)));
  const named = Array.from(new Set(prepared.map((item) => item.database).filter(Boolean)));
  if (named.length > 1) throw new Error(`The statements name two databases (${named.join(' and ')}); a request runs in one database`);
  const database = named[0] || databaseOf(conn);
  if (!database) throw new Error(NO_DATABASE);
  const most = Math.min(cap || MAX_ROWS, MAX_ROWS);
  if (prepared.length === 1) {
    const [only] = prepared;
    return { database, text: only.text, language: 'sql', limit: isRead(only.text) ? most : null, most };
  }
  return { database, text: prepared.map((item) => item.text).join(';\n'), language: 'script', limit: null, most };
};

const query = async (conn, studioSql, ctx) => {
  const { text, cap } = studioPaging(studioSql);
  const statements = splitStatements(text);
  if (!statements.length) return { success: true, data: [], fields: [], rowCount: 0 };
  const id = hooks.newId();
  const controller = new AbortController();
  const state = { cancelled: false };
  if (ctx && ctx.onCancelable) {
    // Stop: interrupt the request on the server (found by the marker in its
    // text), and drop it, so the grid is free at once.
    ctx.onCancelable(async () => {
      if (state.cancelled) return;
      state.cancelled = true;
      await killQuery(conn, id);
      controller.abort();
    });
  }
  try {
    const planned = plan(conn, statements, cap);
    const rows = await runCommand(conn, planned.database, marked(planned.text, id), {
      language: planned.language,
      limit: planned.limit,
      signal: controller.signal,
    });
    if (state.cancelled) return { success: false, error: 'Query cancelled' };
    return toTable(rows.slice(0, planned.most));
  } catch (error) {
    if (state.cancelled || (error && error.cancelled)) return { success: false, error: 'Query cancelled' };
    return { success: false, error: withoutMarker(messageOf(error, conn), id) };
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

const reference = (schema, table, columnName, target) => ({
  name: `${table}.${columnName}`,
  schema,
  tableName: table,
  columnName,
  deleteRule: '',
  primaryTableSchema: schema,
  primaryTableName: target,
  primaryColumnName: '@rid',
});

const RECORD_KEYS = ['@type', '@rid', '@version', '@class', '@fieldTypes'];

// Fields of sampled records that are not declared: name, type, whether every
// sampled record has them, and the classes their links point to (from the
// cluster of each record id).
const sampleFields = (records, clusterClass) => {
  const order = [];
  const stats = new Map();
  records.forEach((record) => {
    if (!isPlainObject(record)) return;
    const types = fieldTypesOf(record);
    Object.entries(record).forEach(([key, value]) => {
      if (RECORD_KEYS.includes(key)) return;
      if (!stats.has(key)) {
        stats.set(key, { seen: 0, types: [], targets: new Set() });
        order.push(key);
      }
      const info = stats.get(key);
      info.seen += 1;
      info.types.push(typeOf(value, types[key]));
      const rids = typeof value === 'string' ? [value] : Array.isArray(value) ? value : [];
      rids.forEach((rid) => {
        const match = typeof rid === 'string' && /^#(-?\d+):/.exec(rid);
        if (match && clusterClass.has(Number(match[1]))) info.targets.add(clusterClass.get(Number(match[1])));
      });
    });
  });
  return order.map((name) => ({
    name,
    typeName: columnType(stats.get(name).types),
    nullable: stats.get(name).seen < records.length,
    targets: Array.from(stats.get(name).targets).sort(),
  }));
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

// A declared property's type: LINK Customer, EMBEDDEDLIST STRING, ...
const propertyType = (property) => {
  const base = String(property.type || 'ANY');
  const linked = property.linkedClass || property.linkedType;
  return linked ? `${base} ${linked}` : base;
};

// One database's classes as tables.
const databaseTables = async (conn, database) => {
  const info = await call(conn, 'GET', `/database/${enc(database)}`);
  const classes = Array.isArray(info.classes) ? info.classes : [];
  const byName = new Map(classes.map((item) => [String(item.name), item]));
  const clusterClass = new Map();
  classes.forEach((item) => (item.clusters || []).forEach((cluster) => clusterClass.set(Number(cluster), String(item.name))));
  // Single-field unique indexes, by class and field.
  const unique = new Set();
  const indexes = [...(Array.isArray(info.indexes) ? info.indexes : []), ...classes.flatMap((item) => (item.indexes || []).map((index) => ({ ...index, className: item.name })))];
  indexes.forEach((index) => {
    const fields = index.fields || [];
    const className = index.className || String(index.name || '').split('.')[0];
    if (fields.length === 1 && /UNIQUE/i.test(String(index.type || ''))) unique.add(`${className}.${fields[0]}`);
  });
  const shown = classes
    .map((item) => String(item.name))
    .filter((name) => {
      if (conn.showSystemClasses === true) return true;
      if (isSystemClass(byName, name)) return false;
      // The base classes V and E hold every vertex and every edge (their
      // count includes the subclasses'): left out unless system classes
      // are shown.
      return name !== 'V' && name !== 'E';
    })
    .sort((a, b) => a.localeCompare(b))
    .slice(0, MAX_CLASSES);
  return eachLimited(shown, 4, async (name) => {
    const item = byName.get(name);
    const kind = kindOf(byName, name);
    // Declared properties, the superclasses' first.
    const owners = [...ancestry(byName, name).reverse(), name];
    const declared = [];
    const declaredNames = new Set();
    owners.forEach((owner) => {
      ((byName.get(owner) || {}).properties || []).forEach((property) => {
        const propertyName = String(property.name);
        if (declaredNames.has(propertyName)) return;
        declaredNames.add(propertyName);
        declared.push({ ...property, name: propertyName, owner });
      });
    });
    // A sample of its records (an abstract class's come from its subclasses).
    const records = await call(conn, 'POST', `/command/${enc(database)}/sql/-/${SAMPLE_SIZE}`, {
      payload: { command: `SELECT FROM ${quote(name)} LIMIT ${SAMPLE_SIZE}` },
      headers: COMMAND_HEADERS,
    }).then((answer) => (Array.isArray(answer.result) ? answer.result : []), () => []);
    const sampled = sampleFields(records, clusterClass);
    const sampledByName = new Map(sampled.map((field) => [field.name, field]));
    // Declared properties in the order the sampled records have them (the
    // server lists them in no order), the others by name.
    const rank = (propertyName) => {
      const at = sampled.findIndex((field) => field.name === propertyName);
      return at < 0 ? sampled.length : at;
    };
    declared.sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));
    const columns = [
      column('@rid', `RID (${kind} class${superclassesOf(item).length ? `, extends ${superclassesOf(item).join(', ')}` : ''})`, 0, { key: true, nullable: false }),
      column('@class', 'STRING', 1, { nullable: false }),
    ];
    const addLink = (fieldName, label, targets, nullable) => {
      const typeName = `LINK (${label}${targets.length ? `: ${targets.join(', ')}` : ''})`;
      columns.push(column(fieldName, typeName, columns.length, { nullable, foreignKeys: targets.map((target) => reference(database, name, fieldName, target)) }));
    };
    if (kind === 'edge') {
      // Every edge has out (where it starts) and in (where it ends).
      [['out', 'edge from'], ['in', 'edge to']].forEach(([fieldName, label]) => {
        const property = declared.find((p) => p.name === fieldName);
        const fromSample = sampledByName.get(fieldName);
        const targets = property && property.linkedClass ? [String(property.linkedClass)] : fromSample ? fromSample.targets : [];
        addLink(fieldName, label, targets, false);
      });
    }
    declared.forEach((property) => {
      if (kind === 'edge' && (property.name === 'out' || property.name === 'in')) return;
      let typeName = propertyType(property);
      if (unique.has(`${property.owner}.${property.name}`)) typeName += ' (unique)';
      const nullable = !(property.notNull === true || property.mandatory === true);
      const targets = /^LINK/.test(String(property.type)) && property.linkedClass ? [String(property.linkedClass)] : [];
      columns.push(column(property.name, typeName, columns.length, { nullable, foreignKeys: targets.map((target) => reference(database, name, property.name, target)) }));
    });
    sampled.forEach((field) => {
      if (declaredNames.has(field.name) || (kind === 'edge' && (field.name === 'out' || field.name === 'in'))) return;
      const edges = /^(out|in)_(.+)$/.exec(field.name);
      if (kind === 'vertex' && edges && field.typeName === 'LINKBAG') {
        columns.push(column(field.name, `LINKBAG (${edges[1] === 'out' ? 'outgoing' : 'incoming'} ${edges[2]} edges)`, columns.length, { nullable: true }));
        return;
      }
      const typeName = `${field.typeName} (schema-less)`;
      columns.push(column(field.name, typeName, columns.length, {
        nullable: field.nullable,
        foreignKeys: /^LINK(LIST|SET)?$/.test(field.typeName) ? field.targets.map((target) => reference(database, name, field.name, target)) : [],
      }));
    });
    const table = { name, type: 'TABLE', schema: database, columns };
    if (typeof item.records === 'number') table.rowCount = item.records;
    return table;
  });
};

// The databases for the form's picker.
const listDatabases = async (conn) => {
  await validate(conn);
  try {
    return await databaseNames(conn);
  } catch (error) {
    throw new Error(messageOf(error, conn));
  }
};

// The Data tree: the connection's database, or (with no database set) every
// database on the server that this login may read, each as a schema.
const extractSchema = async (conn) => {
  try {
    const database = databaseOf(conn);
    if (database) return { tables: await databaseTables(conn, database) };
    const all = [];
    for (const name of await databaseNames(conn)) {
      try {
        // eslint-disable-next-line no-await-in-loop
        all.push(...(await databaseTables(conn, name)));
      } catch (error) {
        // A database this login may not read is left out.
        if (!error.auth) throw error;
      }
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
  '\n\n## Dialect Specifics\nYou are connected to OrientDB, a multi-model (graph and document) database with its own SQL dialect. ' +
  'Records live in classes (no tables): vertex classes extend V, edge classes extend E (each edge has out and in links), document classes extend nothing. ' +
  'Every record has a record id @rid (#cluster:position) and @class. ' +
  'Read: SELECT name, city FROM Customer WHERE city = \'London\' ORDER BY name LIMIT 25. SELECT * works; SELECT FROM Customer returns whole records. ' +
  'Aggregate: SELECT city, count(*) AS n FROM Customer GROUP BY city. ' +
  'Graph: SELECT name, out(\'Bought\').title AS bought FROM Customer; SELECT expand(out(\'Bought\')) FROM Customer WHERE id = 1; ' +
  'MATCH {class: Customer, as: c}-Bought->{class: Product, as: p} RETURN c.name, p.title; TRAVERSE out() FROM #12:0 MAXDEPTH 3; ' +
  'SELECT shortestPath(#12:0, #13:1) AS path. Follow links with dots (SELECT address.city FROM Customer). ' +
  'Write: INSERT INTO Note SET text = \'x\'; CREATE VERTEX Customer SET name = \'Ada\'; CREATE EDGE Bought FROM (SELECT FROM Customer WHERE id = 1) TO (SELECT FROM Product WHERE sku = \'P-1\') SET qty = 2; ' +
  'UPDATE Customer SET city = \'Paris\' WHERE id = 1; DELETE VERTEX Customer WHERE id = 9. Schema: CREATE CLASS X EXTENDS V; CREATE PROPERTY X.name STRING. ' +
  'Names are case sensitive and quoted with backticks; strings use single quotes. JOIN, subqueries with AS and -- comments inside a statement are not OrientDB SQL. ' +
  'Several statements separated by semicolons run as one SQL script (LET $a = ...; BEGIN; COMMIT work) and the last result is shown. ' +
  'The Data tree shows each database as a schema with its classes; their columns are @rid, @class, the declared properties and fields found in sampled records. Always add LIMIT to exploratory queries.';

exports.activate = (api) => {
  // From here on Studio can save, test and query OrientDB connections and
  // show their classes. OrientDB has no dbt adapter and no Rosetta support,
  // so there is no dbt profile and no JDBC URL. Removed again when the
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
    integrations: {},
  });
  // The form's database picker and server info. They answer
  // { ok: true, items } / { ok: true, info } or { ok: false, error }.
  api.ipc.handle('orientdb:list-databases', async (_event, conn) => {
    try {
      return { ok: true, items: await listDatabases(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.ipc.handle('orientdb:server-info', async (_event, conn) => {
    try {
      return { ok: true, info: await serverInfo(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('OrientDB connections are available');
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
  request,
  runCommand,
  killQuery,
  parseJson,
  BigText,
  scan,
  splitStatements,
  withoutLineComments,
  isRead,
  studioPaging,
  marked,
  withoutMarker,
  unqualify,
  plan,
  serverMessage,
  clean,
  toCell,
  typeOf,
  columnType,
  toTable,
  sampleFields,
  kindOf,
  isSystemClass,
  authHeader,
  messageOf,
  sameTarget,
  nameHint,
  agentHint,
  hooks,
};
