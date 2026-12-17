// Main-process half of the Azure Cosmos DB extension: how Studio reaches an
// Azure Cosmos DB for NoSQL account (or the Cosmos DB emulator).
//
// Everything goes over the Cosmos DB REST API with Node's own http, https
// and crypto modules, so the extension has no SDK to bundle and installs as
// it is. Every request is signed with the account key (master-key HMAC,
// SHA-256 over the verb, resource type, resource link and date).
//   - Queries are Cosmos DB's SQL (the NoSQL query language): POST
//     /dbs/{db}/colls/{coll}/docs with x-ms-documentdb-isquery and
//     cross-partition queries switched on, following x-ms-continuation
//     pages up to the row cap.
//   - The container a query reads is the one its FROM names: FROM flights
//     (with a database on the connection, or one database on the account)
//     or FROM demo.flights. It is sent to that container with the database
//     part taken off, since in Cosmos DB SQL the FROM name is only an alias.
//   - The Data tree lists databases and containers, with each container's
//     partition key and the properties of a sample of its documents.
//
// A saved connection looks like:
//   { type: 'cosmosdb', name, endpoint, accountKey, database,
//     trustServerCertificate }
//
// There is no maintained dbt adapter for Azure Cosmos DB for NoSQL, so the
// extension offers no dbt profile.

const http = require('node:http');
const https = require('node:https');
const crypto = require('node:crypto');

const API_VERSION = '2018-12-31';
const CONNECT_TIMEOUT_MS = 30000;
// The most rows a result shows, and the most asked for per page.
const MAX_ROWS = 10000;
const PAGE_SIZE = 1000;
// Documents read per container to find its properties for the Data tree.
const SAMPLE_SIZE = 100;
// How long the list of databases and containers is kept for routing queries.
const CATALOG_TTL_MS = 30000;
const USER_AGENT = 'rosetta-dbt-studio-cosmosdb/0.1.0';
// Properties Cosmos DB adds to every document; left out of results unless
// the query names them.
const SYSTEM_PROPERTIES = ['_rid', '_self', '_etag', '_attachments'];
// The emulator's account key, published by Microsoft for local use.
const EMULATOR_KEY = 'C2y6yDjf5/R+ob0N8A7Cgv30VRDJIWEHLM+4QDU5DE2nQ9nDuVTqobD4b8mGGyPMbIZnqyMsEcaGQy67XIw/Jw==';

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'cosmosdb',
  displayName: 'Azure Cosmos DB',
  aliases: ['cosmos', 'azure-cosmos-db', 'cosmosdb-nosql', 'documentdb'],
  // No maintained dbt adapter exists for Cosmos DB for NoSQL.
  capabilities: { dbt: false },
  // Cosmos DB SQL: names keep their case; a row cap is TOP, but Studio's
  // cap is read from pages instead.
  sql: { rules: { quote: 'double', folding: 'none', limit: 'limit' } },
  lineageDialect: 'generic',
};

const trimmed = (value) => (value == null ? '' : String(value).trim());
const databaseOf = (conn) => trimmed(conn.database);

// { protocol, hostname, port } of the endpoint URI, or null.
const endpointOf = (conn) => {
  let text = trimmed(conn.endpoint);
  if (!text) return null;
  if (!/^[a-z]+:\/\//i.test(text)) text = `https://${text}`;
  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  const port = Number(url.port) || (url.protocol === 'https:' ? 443 : 80);
  return { protocol: url.protocol, hostname: url.hostname.replace(/^\[|\]$/g, ''), port };
};

const endpointText = (conn) => {
  const endpoint = endpointOf(conn);
  return endpoint ? `${endpoint.protocol}//${endpoint.hostname}:${endpoint.port}/` : trimmed(conn.endpoint);
};

// ------------------------------------------------------------ signing

// The Authorization header of one request: an HMAC-SHA256, with the
// base64-decoded account key, of
//   verb \n resourceType \n resourceLink \n date \n \n
// (verb, type and date in lower case; the link keeps its case).
const authorization = (key, verb, resourceType, resourceLink, date) => {
  const text = `${verb.toLowerCase()}\n${resourceType.toLowerCase()}\n${resourceLink}\n${date.toLowerCase()}\n\n`;
  const signature = crypto.createHmac('sha256', Buffer.from(trimmed(key), 'base64')).update(text, 'utf8').digest('base64');
  return encodeURIComponent(`type=master&ver=1.0&sig=${signature}`);
};

// A key must be base64 (Azure gives 88 characters).
const isKey = (key) => /^[A-Za-z0-9+/]+={0,2}$/.test(trimmed(key)) && Buffer.from(trimmed(key), 'base64').length >= 16;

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

// Kept by the tests to fix the clock.
const hooks = { now: () => new Date() };

// JSON.parse, except that whole numbers too big for a JavaScript number
// come back as their text.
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

// The words of a Cosmos DB error. Azure answers { code, message }, where the
// message may carry the query errors as JSON after "Message: "; the
// emulator answers { errors: [{ message }] } or { Errors: [text] }.
const errorText = (json) => {
  if (!json || typeof json !== 'object') return String(json || '');
  const fromList = (list) =>
    list
      .map((item) => (typeof item === 'string' ? item : item && (item.message || item.Message)))
      .filter(Boolean)
      .join('; ');
  if (Array.isArray(json.errors) && json.errors.length) return fromList(json.errors);
  if (Array.isArray(json.Errors) && json.Errors.length) return fromList(json.Errors);
  if (typeof json.message === 'string') {
    const embedded = /Message:\s*(\{[\s\S]*?\})\s*(\r?\n|,\s*Request|ActivityId|$)/.exec(json.message);
    if (embedded) {
      try {
        const inner = JSON.parse(embedded[1]);
        const text = errorText(inner);
        if (text) return text;
      } catch {
        // Not JSON after all.
      }
    }
    return json.message.split(/\r?\n/)[0].replace(/^Message:\s*/, '');
  }
  if (json.raw) return String(json.raw).slice(0, 300);
  return '';
};

// One signed request. `path` is URL-encoded; `link` is the resource link
// that is signed, with the ids as they are.
const call = async (conn, { verb, path, type, link, body, headers = {}, signal }) => {
  const endpoint = endpointOf(conn);
  const date = hooks.now().toUTCString();
  const options = {
    protocol: endpoint.protocol,
    hostname: endpoint.hostname,
    port: endpoint.port,
    path,
    method: verb,
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'application/json',
      'x-ms-date': date,
      'x-ms-version': API_VERSION,
      authorization: authorization(conn.accountKey, verb, type, link, date),
      ...headers,
    },
  };
  if (body !== undefined) options.headers['Content-Length'] = Buffer.byteLength(body);
  if (endpoint.protocol === 'https:') {
    options.rejectUnauthorized = conn.trustServerCertificate !== true;
    options.servername = endpoint.hostname;
  }
  const response = await send(options, body, signal);
  const json = parseBody(response);
  if (response.status >= 400) {
    const text = errorText(json) || `Cosmos DB answered HTTP ${response.status}`;
    throw Object.assign(new Error(text), {
      status: response.status,
      substatus: Number((response.headers || {})['x-ms-substatus']) || 0,
      auth: response.status === 401 || response.status === 403,
    });
  }
  return { json, headers: response.headers || {} };
};

const idPath = (id) => encodeURIComponent(id);

const listDatabaseIds = async (conn) => {
  const { json } = await call(conn, { verb: 'GET', path: '/dbs', type: 'dbs', link: '' });
  return (json.Databases || []).map((db) => db.id);
};

const listContainers = async (conn, db) => {
  const { json } = await call(conn, {
    verb: 'GET',
    path: `/dbs/${idPath(db)}/colls`,
    type: 'colls',
    link: `dbs/${db}`,
  });
  return (json.DocumentCollections || []).map((coll) => ({
    id: coll.id,
    partitionKey: (coll.partitionKey && Array.isArray(coll.partitionKey.paths) && coll.partitionKey.paths) || [],
  }));
};

const partitionKeyRanges = async (conn, db, coll, signal) => {
  const { json } = await call(conn, {
    verb: 'GET',
    path: `/dbs/${idPath(db)}/colls/${idPath(coll)}/pkranges`,
    type: 'pkranges',
    link: `dbs/${db}/colls/${coll}`,
    signal,
  });
  return (json.PartitionKeyRanges || []).map((range) => range.id);
};

// --------------------------------------------- which container a query reads

// The databases and their containers, kept a little while per account.
const catalogs = new Map();
const catalogOf = async (conn, { fresh = false } = {}) => {
  const key = `${endpointText(conn)}|${trimmed(conn.accountKey).slice(0, 12)}`;
  const kept = catalogs.get(key);
  if (!fresh && kept && Date.now() - kept.at < CATALOG_TTL_MS) return kept.catalog;
  const catalog = {};
  for (const db of await listDatabaseIds(conn)) {
    catalog[db] = (await listContainers(conn, db)).map((coll) => coll.id);
  }
  catalogs.set(key, { at: Date.now(), catalog });
  return catalog;
};

// Skips a string or comment starting at i; returns the index after it, or
// -1 when sql[i] starts neither.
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
    while (j < sql.length && sql[j] !== c) j += sql[j] === '\\' ? 2 : 1;
    return j + 1;
  }
  return -1;
};

// Reads the dotted name at k: { start, end, parts }, with "double" or
// ["bracket"] quotes taken off each part; null when there is none.
const nameAt = (sql, k) => {
  while (k < sql.length && /\s/.test(sql[k])) k += 1;
  const start = k;
  const parts = [];
  for (;;) {
    if (sql[k] === '"') {
      const end = sql.indexOf('"', k + 1);
      if (end < 0) return null;
      parts.push(sql.slice(k + 1, end));
      k = end + 1;
    } else if (sql[k] === '[' && sql[k + 1] === '"') {
      const end = sql.indexOf('"]', k + 2);
      if (end < 0) return null;
      parts.push(sql.slice(k + 2, end));
      k = end + 2;
    } else {
      const m = /^[A-Za-z_][A-Za-z0-9_-]*/.exec(sql.slice(k));
      if (!m) break;
      parts.push(m[0]);
      k += m[0].length;
    }
    if (sql[k] === '.' && sql[k + 1] !== '.') k += 1;
    else break;
  }
  return parts.length ? { start, end: k, parts } : null;
};

// Where the container is named: the name after the top-level FROM (or
// after its IN, for FROM t IN flights.tags), else after the first FROM of
// a subquery (FROM (SELECT ... FROM flights f)). null when there is none.
function fromTarget(sql) {
  let depth = 0;
  let i = 0;
  let nested = null;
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
      while (j < sql.length && /[A-Za-z0-9_]/.test(sql[j])) j += 1;
      if (sql.slice(i, j).toUpperCase() === 'FROM') {
        let target = nameAt(sql, j);
        if (target) {
          const after = /^\s+IN\b/i.exec(sql.slice(target.end));
          if (after) target = nameAt(sql, target.end + after[0].length);
        }
        if (target && depth === 0) return target;
        if (target && !nested) nested = target;
      }
      i = j;
    } else {
      i += 1;
    }
  }
  return nested;
}

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

// { db, coll, sql }: the container a statement reads and the statement to
// send it, with the database part (and any quotes) taken off its FROM.
// A container whose name is no plain identifier is read as ROOT.
const route = (statement, catalog, defaultDb) => {
  const target = fromTarget(statement);
  if (!target) {
    throw new Error(
      'A Cosmos DB query reads one container: name it in FROM, as FROM <container> or FROM <database>.<container> (for example SELECT * FROM flights f).',
    );
  }
  const [first, second, ...rest] = target.parts;
  const databases = Object.keys(catalog);
  let db = null;
  let coll = null;
  let tail = [];
  if (second !== undefined && catalog[first] && catalog[first].includes(second)) {
    [db, coll, tail] = [first, second, rest];
  } else {
    const home = defaultDb || (databases.length === 1 ? databases[0] : null);
    if (home && catalog[home] && catalog[home].includes(first)) {
      [db, coll, tail] = [home, first, target.parts.slice(1)];
    }
  }
  if (!db) {
    const where = defaultDb ? `database "${defaultDb}"` : 'any database of this account';
    throw new Error(
      `No container "${target.parts.slice(0, 2).join('.')}" in ${where}. Name it in FROM as <container>` +
        `${defaultDb ? '' : ' (with a database set on the connection)'} or <database>.<container>.`,
    );
  }
  const name = IDENTIFIER.test(coll) ? coll : 'root';
  const replacement = [name, ...tail].join('.');
  return { db, coll, sql: `${statement.slice(0, target.start)}${replacement}${statement.slice(target.end)}` };
};

// --------------------------------------------------------- running them

const isGatewayRefusal = (error) =>
  error && error.status === 400 && /cross partition query can not be directly served by the gateway|query plan/i.test(error.message || '');

// One query, page by page, until there are no more pages or `limit`
// documents are in. A query the gateway cannot serve across partitions
// (ORDER BY, aggregates, GROUP BY, DISTINCT on Azure) is sent to the
// container's one partition key range when it has only one.
const runQuery = async (conn, { db, coll, sql }, { signal, limit, isCancelled = () => false }) => {
  const documents = [];
  let continuation = null;
  let range = null;
  let triedRange = false;
  for (;;) {
    const headers = {
      'Content-Type': 'application/query+json',
      'x-ms-documentdb-isquery': 'True',
      'x-ms-documentdb-query-enablecrosspartition': 'True',
      'x-ms-max-item-count': String(Math.max(1, Math.min(PAGE_SIZE, limit - documents.length))),
    };
    if (continuation) headers['x-ms-continuation'] = continuation;
    if (range !== null) headers['x-ms-documentdb-partitionkeyrangeid'] = range;
    let answer;
    try {
      answer = await call(conn, {
        verb: 'POST',
        path: `/dbs/${idPath(db)}/colls/${idPath(coll)}/docs`,
        type: 'docs',
        link: `dbs/${db}/colls/${coll}`,
        body: JSON.stringify({ query: sql, parameters: [] }),
        headers,
        signal,
      });
    } catch (error) {
      if (!triedRange && isGatewayRefusal(error)) {
        triedRange = true;
        const ranges = await partitionKeyRanges(conn, db, coll, signal);
        if (ranges.length === 1) {
          range = ranges[0];
          continue;
        }
        throw new Error(
          `${error.message}. This container has ${ranges.length} physical partitions, and Cosmos DB's REST API runs ORDER BY, ` +
            'aggregates, GROUP BY and DISTINCT across partitions only with a query plan an SDK makes. Filter on the partition key ' +
            '(WHERE c.<key> = ...) to read one partition.',
        );
      }
      throw error;
    }
    const page = Array.isArray(answer.json.Documents) ? answer.json.Documents : [];
    documents.push(...page);
    continuation = answer.headers['x-ms-continuation'] || null;
    if (!continuation || documents.length >= limit || isCancelled()) break;
  }
  return { documents: documents.slice(0, limit), truncated: documents.length > limit || Boolean(continuation) };
};

// ------------------------------------------------------------- results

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

// Documents as a grid: every top-level property is a column, in order of
// appearance; nested objects and arrays are JSON text; SELECT VALUE rows
// that are not objects show in one column, `value`. The properties Cosmos
// DB adds (_rid, _self, _etag, _attachments) are left out unless the query
// names them; _ts stays.
const documentsTable = (documents, sql = '') => {
  const hidden = SYSTEM_PROPERTIES.filter((name) => !String(sql).includes(name));
  const rows = documents.map((doc) => (isPlainObject(doc) ? doc : { value: doc }));
  const names = [];
  const types = new Map();
  rows.forEach((row) => {
    Object.entries(row).forEach(([key, value]) => {
      if (hidden.includes(key)) return;
      if (!names.includes(key)) names.push(key);
      if (!types.get(key) && value !== null && value !== undefined) types.set(key, jsType(value));
    });
  });
  return {
    fields: names.map((name) => ({ name, type: types.get(name) || '' })),
    data: rows.map((row) => Object.fromEntries(names.map((name) => [name, toCell(row[name])]))),
  };
};

// ----------------------------------------------------- the SQL statements

// The statements of a run, split at semicolons outside strings and
// comments (Cosmos DB takes one query per request).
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

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a cell with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// Cosmos DB SQL has no such subquery or LIMIT, so the cell is unwrapped and
// its rows are cut to n as the pages are read.

const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;

function studioPaging(sql) {
  if (typeof sql !== 'string') return { sql, cap: null };
  const wrapped = ROW_CAP_WRAPPER.exec(sql);
  if (!wrapped) return { sql, cap: null };
  return { sql: wrapped[1].replace(/[\s;]+$/, ''), cap: Number(wrapped[2]) };
}

// ----------------------------------------------------- what Studio calls

const validate = async (conn) => {
  if (!trimmed(conn.endpoint)) throw new Error('Endpoint URI is required');
  if (!endpointOf(conn)) throw new Error('Endpoint URI must be an http:// or https:// address, such as https://<account>.documents.azure.com:443/');
  if (!trimmed(conn.accountKey)) throw new Error('Account key is required');
  if (!isKey(conn.accountKey)) throw new Error('The account key is not a base64 key (copy the primary or secondary key of the account)');
};

const messageOf = (error, conn = {}) => {
  if (!error) return 'Unknown error';
  if (error.code === 'ECONNREFUSED') {
    return `Nothing answers at ${error.address || 'the host'}:${error.port || ''}. Is the Cosmos DB endpoint (or the emulator) running on this port?`;
  }
  if (error.code === 'ENOTFOUND') return `The host ${error.hostname || error.address || ''} was not found`;
  if (error.code === 'ETIMEDOUT') return `Could not reach ${error.address || 'the host'}:${error.port || ''} within 30 seconds`;
  if (error.code === 'ECONNRESET' || error.code === 'EPROTO' || error.code === 'HPE_INVALID_CONSTANT' || /wrong version number/i.test(error.message || '')) {
    return `${error.message}. Does the endpoint's http or https match the server? The emulator started with --protocol http takes http://.`;
  }
  if (/self[- ]signed|unable to verify|certificate/i.test(error.message || '')) {
    return `${error.message}. For the emulator's own certificate, tick "Accept a self-signed certificate".`;
  }
  if (error.status === 401 || error.status === 403) {
    const emulator = endpointOf(conn) && /^(localhost|127\.0\.0\.1)$/.test(endpointOf(conn).hostname) ? ' The emulator takes its well-known key.' : '';
    return `The account key was not accepted: ${error.message}.${emulator}`;
  }
  if (error.status === 404 && /Owner resource does not exist|Resource Not Found|NotFound/i.test(error.message || '')) {
    return `${error.message}. Check the database and container names.`;
  }
  return error.message || String(error);
};

// The test lists the databases (a signed request), and reads the
// connection's database when it names one.
const test = async (conn) => {
  await validate(conn);
  try {
    const databases = await listDatabaseIds(conn);
    if (databaseOf(conn) && !databases.includes(databaseOf(conn))) {
      throw new Error(`The account has no database "${databaseOf(conn)}" (it has: ${databases.join(', ') || 'none'})`);
    }
    return true;
  } catch (error) {
    throw new Error(messageOf(error, conn));
  }
};

const query = async (conn, studioSql, ctx) => {
  const paged = studioPaging(studioSql);
  const controller = new AbortController();
  let cancelled = false;
  if (ctx && ctx.onCancelable) {
    // Cosmos DB has no call that ends a running query: Stop drops the
    // request and asks for no more pages, so the grid is free at once.
    ctx.onCancelable(async () => {
      cancelled = true;
      controller.abort();
    });
  }
  try {
    const statements = splitStatements(String(paged.sql || ''));
    if (!statements.length) return { success: true, data: [], fields: [], rowCount: 0 };
    const limit = Math.min(paged.cap || MAX_ROWS, MAX_ROWS);
    let table = null;
    for (const statement of statements) {
      if (cancelled) break;
      let catalog = await catalogOf(conn);
      let target;
      try {
        target = route(statement, catalog, databaseOf(conn));
      } catch (error) {
        // A container made since the list was read.
        catalog = await catalogOf(conn, { fresh: true });
        target = route(statement, catalog, databaseOf(conn));
      }
      const { documents } = await runQuery(conn, target, { signal: controller.signal, limit, isCancelled: () => cancelled });
      table = documentsTable(documents, statement);
    }
    if (cancelled) return { success: false, error: 'Query cancelled' };
    if (!table) return { success: true, data: [], fields: [], rowCount: 0 };
    return { success: true, data: table.data, fields: table.fields, rowCount: table.data.length };
  } catch (error) {
    if (cancelled || (error && error.cancelled)) return { success: false, error: 'Query cancelled' };
    return { success: false, error: messageOf(error, conn) };
  }
};

// ------------------------------------------------------------ Data tree

const commonType = (counts) => {
  const entries = Object.entries(counts).filter(([type]) => type !== 'null');
  if (!entries.length) return counts.null ? 'null' : '';
  entries.sort((a, b) => b[1] - a[1]);
  return entries.map(([type]) => type).join('|');
};

// The columns of a container from a sample of its documents: id first,
// then the partition key's top-level property, then the rest in order of
// appearance. id and the partition key are the key columns (a document is
// found by both). System properties are left out; _ts stays.
const sampleColumns = (documents, partitionKey = []) => {
  const keyField = partitionKey[0] ? partitionKey[0].replace(/^\//, '').split('/')[0] : null;
  const order = [];
  const stats = new Map();
  documents.filter(isPlainObject).forEach((doc) => {
    Object.entries(doc).forEach(([name, value]) => {
      if (SYSTEM_PROPERTIES.includes(name)) return;
      if (!stats.has(name)) {
        stats.set(name, { seen: 0, types: {} });
        order.push(name);
      }
      const entry = stats.get(name);
      entry.seen += 1;
      const type = value === null ? 'null' : jsType(value);
      entry.types[type] = (entry.types[type] || 0) + 1;
    });
  });
  ['id', keyField].filter(Boolean).forEach((name) => {
    if (!stats.has(name)) {
      stats.set(name, { seen: documents.length, types: { string: 1 } });
      order.push(name);
    }
  });
  const rank = (name) => (name === 'id' ? 0 : name === keyField ? 1 : name === '_ts' ? 3 : 2);
  const sorted = [...order].sort((a, b) => rank(a) - rank(b) || order.indexOf(a) - order.indexOf(b));
  return sorted.map((name, index) => {
    const entry = stats.get(name);
    const isKey = name === 'id' || name === keyField;
    return {
      name,
      typeName: commonType(entry.types),
      ordinalPosition: index + 1,
      primaryKeySequenceId: name === keyField ? 1 : name === 'id' ? (keyField && keyField !== 'id' ? 2 : 1) : 0,
      columnDisplaySize: 0,
      scale: 0,
      precision: 0,
      columnProperties: [],
      autoincrement: false,
      primaryKey: isKey,
      nullable: !isKey && (entry.seen < documents.length || Boolean(entry.types.null)),
      foreignKeys: [],
    };
  });
};

// Databases as schemas and containers as tables, with columns from a
// sample of each container's documents. With a database on the connection,
// only that one.
const extractSchema = async (conn) => {
  try {
    const databases = databaseOf(conn) ? [databaseOf(conn)] : await listDatabaseIds(conn);
    const tables = [];
    for (const db of databases) {
      for (const coll of await listContainers(conn, db)) {
        let documents = [];
        try {
          documents = (
            await runQuery(conn, { db, coll: coll.id, sql: `SELECT TOP ${SAMPLE_SIZE} * FROM c` }, { limit: SAMPLE_SIZE })
          ).documents;
        } catch {
          // No read access: only the key columns.
        }
        tables.push({ name: coll.id, type: 'TABLE', schema: db, columns: sampleColumns(documents, coll.partitionKey) });
      }
    }
    return { tables: tables.sort((a, b) => a.schema.localeCompare(b.schema) || a.name.localeCompare(b.name)) };
  } catch (error) {
    throw new Error(messageOf(error, conn));
  }
};

// The databases, for the form's database picker.
const listDatabases = async (conn) => {
  await validate(conn);
  try {
    return (await listDatabaseIds(conn)).sort();
  } catch (error) {
    throw new Error(messageOf(error, conn));
  }
};

const sameTarget = (a, b) => endpointText(a).toLowerCase() === endpointText(b).toLowerCase() && databaseOf(a) === databaseOf(b);

const nameHint = (conn) => {
  const endpoint = endpointOf(conn);
  return databaseOf(conn) || (endpoint && endpoint.hostname.split('.')[0]) || conn.name;
};

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to Azure Cosmos DB for NoSQL: write Cosmos DB SQL (the NoSQL query language), which queries JSON documents of ONE container. ' +
  'Name the container in FROM with an alias: SELECT * FROM flights f, or FROM <database>.<container> f when the connection names no database; ' +
  'there are no joins between containers (JOIN only iterates an array inside each document: FROM f JOIN s IN f.segments). ' +
  'Select properties through the alias (f.carrier, f.aircraft.type, f["odd-name"]); SELECT VALUE f.origin returns bare values. ' +
  'Limit rows with TOP n (SELECT TOP 10 * FROM f) or OFFSET m LIMIT n after ORDER BY; there is no LIMIT alone. ' +
  'Filters: =, !=, <, >, AND, OR, NOT, IN, BETWEEN, LIKE, IS_DEFINED(f.x), IS_NULL(f.x), ARRAY_CONTAINS(f.tags, "x"), CONTAINS(f.name, "a", true), STARTSWITH. ' +
  'Aggregates: COUNT(1), SUM, AVG, MIN, MAX, with GROUP BY f.field (no HAVING; aggregate in a subquery instead). ' +
  'Strings use "double" or \'single\' quotes. Dates are ISO-8601 strings: GetCurrentDateTime(), DateTimeAdd, DateTimePart. ' +
  'Every document has id and the container\'s partition key; filter on the partition key when you can. Results are flattened: top-level properties are columns, nested objects and arrays are JSON text.';

exports.activate = (api) => {
  // From here on Studio can save, test and query Cosmos DB connections and
  // show their containers. There is no dbt adapter and no Rosetta JDBC
  // support, so there is no dbt profile and no JDBC URL. Removed again when
  // the extension is disabled.
  api.connections.register({
    descriptor,
    validate,
    test,
    query,
    extractSchema,
    sameTarget,
    nameHint,
    agentHint,
    dispose: () => catalogs.clear(),
    integrations: {},
  });
  // The form's database picker. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('cosmosdb:list-databases', async (_event, conn) => {
    try {
      return { ok: true, items: await listDatabases(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('Azure Cosmos DB connections are available');
};

exports.deactivate = () => catalogs.clear();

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
  errorText,
  authorization,
  endpointOf,
  parseJson,
  documentsTable,
  sampleColumns,
  splitStatements,
  studioPaging,
  fromTarget,
  route,
  runQuery,
  call,
  catalogs,
  EMULATOR_KEY,
  MAX_ROWS,
  hooks,
  setTransport: (fake) => {
    transport = fake;
  },
};
