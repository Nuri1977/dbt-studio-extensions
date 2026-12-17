// Main-process half of the Amazon DynamoDB extension: how Studio reaches
// DynamoDB (an AWS region, or DynamoDB Local in Docker).
//
// Everything goes over DynamoDB's JSON API (POST / with an X-Amz-Target
// header) with Node's own fetch, signed with AWS Signature Version 4 written
// with node:crypto, so the extension has no SDK to bundle and installs as it
// is. Queries are PartiQL, DynamoDB's own SQL-compatible language, sent with
// ExecuteStatement; the pages (NextToken) are read up to a row cap and the
// items' AttributeValues are flattened into columns.
//
// A saved connection looks like:
//   { type: 'dynamodb', name, region, endpoint, accessKeyId,
//     secretAccessKey, sessionToken, consistentRead, sampleSize,
//     tableFilter }
//
// endpoint is empty for the AWS regional endpoint
// (https://dynamodb.<region>.amazonaws.com), or a URL such as
// http://localhost:8000 for DynamoDB Local.
//
// There is no maintained dbt adapter for DynamoDB, so the extension offers
// no dbt profile: connections, the SQL editor, notebooks and the Data tree.

const crypto = require('node:crypto');

const SERVICE = 'dynamodb';
const TARGET_PREFIX = 'DynamoDB_20120810';
const CONTENT_TYPE = 'application/x-amz-json-1.0';
const USER_AGENT = 'rosetta-dbt-studio-dynamodb/0.1.0';
const MAX_ROWS = 10000;
const DEFAULT_SAMPLE = 20;
const MAX_SAMPLE = 200;
const CONNECT_TIMEOUT_MS = 30000;
const DESCRIBE_TTL_MS = 60000;

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'dynamodb',
  displayName: 'Amazon DynamoDB',
  aliases: ['dynamo', 'aws-dynamodb', 'ddb'],
  // No maintained dbt adapter exists for DynamoDB.
  capabilities: { dbt: false },
  // PartiQL quotes names with "double" quotes and keeps their case. It has
  // no LIMIT clause: a trailing LIMIT n is taken as the row cap (below).
  sql: { rules: { quote: 'double', folding: 'none', limit: 'limit' } },
  lineageDialect: 'generic',
};

const trimmed = (value) => (value == null ? '' : String(value).trim());
const regionOf = (conn) => trimmed(conn.region) || 'us-east-1';

// The endpoint URL: the one given, or the region's own.
const endpointOf = (conn) => {
  const given = trimmed(conn.endpoint).replace(/\/+$/, '');
  if (given) return /^[a-z]+:\/\//i.test(given) ? given : `https://${given}`;
  const region = regionOf(conn);
  return `https://dynamodb.${region}.amazonaws.com${region.startsWith('cn-') ? '.cn' : ''}`;
};

const isLocal = (conn) => Boolean(trimmed(conn.endpoint));

// The schema the Data tree groups tables under. It has a space, which a
// DynamoDB table name can never have, so Studio's generated SQL
// ("DynamoDB us-east-1"."flights") can be told apart and put right.
const schemaLabel = (conn) => {
  if (!isLocal(conn)) return `DynamoDB ${regionOf(conn)}`;
  try {
    return `DynamoDB ${new URL(endpointOf(conn)).host}`;
  } catch (error) {
    return `DynamoDB ${regionOf(conn)}`;
  }
};

const sampleSizeOf = (conn) => {
  if (conn.sampleSize === undefined || conn.sampleSize === null || conn.sampleSize === '') return DEFAULT_SAMPLE;
  const n = Number(conn.sampleSize);
  return Number.isInteger(n) && n >= 0 ? Math.min(n, MAX_SAMPLE) : DEFAULT_SAMPLE;
};

const tableFilterOf = (conn) =>
  trimmed(conn.tableFilter)
    .split(/[,\n]/)
    .map((part) => part.trim())
    .filter(Boolean);

// ------------------------------------------------------ Signature V4

const sha256Hex = (data) => crypto.createHash('sha256').update(data, 'utf8').digest('hex');
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data, 'utf8').digest();

// The signing key of a day, region and service.
const signingKey = (secret, date, region, service) =>
  hmac(hmac(hmac(hmac(`AWS4${secret}`, date), region), service), 'aws4_request');

// 20261217T101500Z
const amzDate = (now) => now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

const encodeRfc3986 = (text) => encodeURIComponent(text).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

const canonicalQuery = (search) =>
  Array.from(new URLSearchParams(search).entries())
    .map(([k, v]) => [encodeRfc3986(k), encodeRfc3986(v)])
    .sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');

// Signs a request with AWS Signature Version 4 and answers the headers to
// send: the given ones, plus X-Amz-Date, X-Amz-Security-Token (with a
// session token) and Authorization. `url` is a URL object; `headers` must
// not hold Host (it comes from the URL, as fetch sends it).
const signRequest = ({ method, url, headers, body, region, service, accessKeyId, secretAccessKey, sessionToken, now }) => {
  const stamp = amzDate(now || new Date());
  const date = stamp.slice(0, 8);
  const all = { ...headers, 'x-amz-date': stamp };
  if (sessionToken) all['x-amz-security-token'] = sessionToken;
  const lower = Object.fromEntries(Object.entries(all).map(([k, v]) => [k.toLowerCase(), String(v).trim().replace(/\s+/g, ' ')]));
  lower.host = url.host;
  const names = Object.keys(lower).sort();
  const signedHeaders = names.join(';');
  const canonicalRequest = [
    method,
    url.pathname || '/',
    canonicalQuery(url.search),
    names.map((name) => `${name}:${lower[name]}`).join('\n'),
    '',
    signedHeaders,
    sha256Hex(body || ''),
  ].join('\n');
  const scope = `${date}/${region}/${service}/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', stamp, scope, sha256Hex(canonicalRequest)].join('\n');
  const signature = hmac(signingKey(secretAccessKey, date, region, service), stringToSign).toString('hex');
  const out = { ...all };
  out.Authorization = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return { headers: out, canonicalRequest, stringToSign, signature };
};

// ------------------------------------------------------- the JSON API

// Kept by tests to stand in for the network and the clock.
const hooks = {
  fetch: (...args) => fetch(...args),
  now: () => new Date(),
};

const cancelledError = () => Object.assign(new Error('Query cancelled'), { cancelled: true });

// An error DynamoDB answered: its short type (ResourceNotFoundException)
// and message.
class DynamoError extends Error {
  constructor(type, message, status) {
    super(message || type);
    this.type = type;
    this.status = status;
  }
}

// Calls one operation of the DynamoDB API and answers its JSON. `signal`
// (an AbortSignal) ends the request at once.
const call = async (conn, operation, payload, { signal } = {}) => {
  const url = new URL(`${endpointOf(conn)}/`);
  const body = JSON.stringify(payload || {});
  const { headers } = signRequest({
    method: 'POST',
    url,
    headers: { 'content-type': CONTENT_TYPE, 'x-amz-target': `${TARGET_PREFIX}.${operation}` },
    body,
    region: regionOf(conn),
    service: SERVICE,
    accessKeyId: trimmed(conn.accessKeyId),
    secretAccessKey: conn.secretAccessKey == null ? '' : String(conn.secretAccessKey),
    sessionToken: trimmed(conn.sessionToken),
    now: hooks.now(),
  });
  headers['user-agent'] = USER_AGENT;
  // Only reaching the server has a time limit, and Stop ends the request.
  const controller = new AbortController();
  let connected = false;
  const timer = setTimeout(() => {
    if (!connected) controller.abort(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }));
  }, CONNECT_TIMEOUT_MS);
  const onAbort = () => controller.abort(cancelledError());
  if (signal) {
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  let response;
  let text;
  try {
    response = await hooks.fetch(url.toString(), { method: 'POST', headers, body, signal: controller.signal });
    connected = true;
    text = await response.text();
  } catch (error) {
    if (signal && signal.aborted) throw cancelledError();
    const reason = controller.signal.reason;
    if (reason && reason.code === 'ETIMEDOUT') throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT', endpoint: url.origin });
    throw Object.assign(error, { endpoint: url.origin });
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
  let json = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch (error) {
    throw new DynamoError('BadResponse', `${url.origin} did not answer as DynamoDB does (HTTP ${response.status}): ${text.slice(0, 200)}`, response.status);
  }
  if (!response.ok) {
    const type = String(json.__type || json.code || `HTTP${response.status}`).split('#').pop();
    throw new DynamoError(type, json.message || json.Message || text.slice(0, 300), response.status);
  }
  return json;
};

// ------------------------------------------------------------ values

// The DynamoDB type of an AttributeValue: S, N, B, BOOL, NULL, M, L, SS, NS
// or BS.
const kindOf = (value) => (value && typeof value === 'object' ? Object.keys(value)[0] : undefined);

// A number as a JavaScript number when it is exact, as text when not
// (DynamoDB numbers have up to 38 digits).
const toNumber = (text) => {
  const value = String(text);
  const n = Number(value);
  if (!Number.isFinite(n)) return value;
  if (/^-?\d+$/.test(value)) return Number.isSafeInteger(n) ? n : value.replace(/^(-?)0+(?=\d)/, '$1');
  // Up to 15 significant digits are exact as a JavaScript number.
  const digits = value.replace(/e.*$/i, '').replace(/[^0-9]/g, '').replace(/^0+/, '');
  return digits.length <= 15 ? n : value;
};

// An AttributeValue as plain JSON-able data: maps and lists unwrapped, sets
// as arrays, binary as base64 text.
const plain = (value) => {
  const kind = kindOf(value);
  if (!kind) return null;
  const inner = value[kind];
  switch (kind) {
    case 'S':
      return inner;
    case 'N':
      return toNumber(inner);
    case 'B':
      return String(inner);
    case 'BOOL':
      return Boolean(inner);
    case 'NULL':
      return null;
    case 'SS':
    case 'BS':
      return (inner || []).map(String);
    case 'NS':
      return (inner || []).map(toNumber);
    case 'L':
      return (inner || []).map(plain);
    case 'M':
      return Object.fromEntries(Object.entries(inner || {}).map(([k, v]) => [k, plain(v)]));
    default:
      return inner;
  }
};

// A value as the result grid can show it: maps, lists and sets as JSON
// text.
const toCell = (value) => {
  const result = plain(value);
  return result !== null && typeof result === 'object' ? JSON.stringify(result) : result;
};

const KIND_NAMES = {
  S: 'string',
  N: 'number',
  B: 'binary',
  BOOL: 'boolean',
  NULL: 'null',
  M: 'map',
  L: 'list',
  SS: 'string set',
  NS: 'number set',
  BS: 'binary set',
};
const kindName = (kind) => KIND_NAMES[kind] || String(kind || '').toLowerCase();

// The type of a column from the kinds seen in it: one name, or "mixed"
// (DynamoDB has no schema, so one attribute can hold a number in one item
// and a string in another). NULL alone does not decide it.
const columnType = (kinds) => {
  const seen = Array.from(new Set(kinds.filter((kind) => kind && kind !== 'NULL')));
  if (!seen.length) return kinds.length ? 'null' : '';
  return seen.length === 1 ? kindName(seen[0]) : 'mixed';
};

// Items as Studio's rows: one column per attribute, the `leading` ones
// first (key attributes, or the SELECT list), then the rest by name.
const itemsTable = (items, leading = []) => {
  const names = new Set();
  items.forEach((item) => Object.keys(item || {}).forEach((name) => names.add(name)));
  const first = leading.filter((name) => names.has(name));
  const rest = Array.from(names)
    .filter((name) => !first.includes(name))
    .sort((a, b) => a.localeCompare(b));
  const columns = first.concat(rest);
  const data = items.map((item) => Object.fromEntries(columns.map((name) => [name, item && item[name] !== undefined ? toCell(item[name]) : null])));
  const fields = columns.map((name) => ({
    name,
    type: -1,
    dataTypeName: columnType(items.map((item) => kindOf(item && item[name])).filter(Boolean)),
  }));
  return { data, fields };
};

// ----------------------------------------------------------- statements

// Splits a script into statements at semicolons outside 'strings',
// "names" and comments.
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
  const hasCode = (piece) =>
    piece
      .replace(/--[^\n]*/g, '')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .trim().length > 0;
  return statements.map((piece) => piece.trim()).filter(hasCode);
};

// Replaces, outside 'strings', each match of `pattern` in `sql`.
const outsideStrings = (sql, pattern, replace) =>
  sql
    .split(/('(?:[^']|'')*')/)
    .map((part, index) => (index % 2 === 1 ? part : part.replace(pattern, replace)))
    .join('');

// Puts right the names Studio writes from the Data tree:
//   "DynamoDB us-east-1"."flights"           -> "flights"
//   "flights (GSI by_carrier)"               -> "flights"."by_carrier"
// A table name never has a space, so neither can be a real name.
const studioRefs = (sql) =>
  outsideStrings(
    outsideStrings(sql, /"DynamoDB [^"]*"\s*\.\s*/g, ''),
    /"([A-Za-z0-9_.-]+) \((?:GSI|LSI) ([A-Za-z0-9_.-]+)\)"/g,
    '"$1"."$2"',
  );

const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;
const TRAILING_LIMIT = /\s+LIMIT\s+(\d+)\s*$/i;

// PartiQL for DynamoDB has no subqueries and no LIMIT. Studio's notebook
// row cap (SELECT * FROM (...) AS rs_result LIMIT n) and a trailing
// LIMIT n (as Studio's "Select top 100" writes it) become a row cap:
// answers { sql, cap }.
const studioPaging = (sql) => {
  let text = String(sql || '');
  let cap = null;
  const wrapped = ROW_CAP_WRAPPER.exec(text);
  if (wrapped) {
    text = wrapped[1];
    cap = Number(wrapped[2]);
  }
  text = text.replace(/[\s;]+$/, '');
  const limit = TRAILING_LIMIT.exec(text);
  if (limit && /^\s*SELECT\b/i.test(text)) {
    text = text.slice(0, limit.index);
    cap = cap === null ? Number(limit[1]) : Math.min(cap, Number(limit[1]));
  }
  return { sql: studioRefs(text), cap };
};

// The table (and index) a SELECT reads, and its column list, to order the
// columns: { table, index, columns }.
const selectShape = (sql) => {
  // Unquoted, table.index is a table and an index; a table name with a dot
  // must be quoted.
  const match = /^\s*SELECT\s+([\s\S]+?)\s+FROM\s+("(?:[^"]|"")+"|[A-Za-z0-9_-]+)(?:\s*\.\s*("(?:[^"]|"")+"|[A-Za-z0-9_-]+))?/i.exec(sql);
  if (!match) return null;
  const unquote = (name) => (name && name.startsWith('"') ? name.slice(1, -1).replace(/""/g, '"') : name);
  const list = match[1].trim();
  const columns =
    list === '*'
      ? []
      : list
          .split(',')
          .map((part) => unquote(part.trim().split(/[.[\s]/)[0]))
          .filter(Boolean);
  return { table: unquote(match[2]), index: unquote(match[3]) || null, columns };
};

// DescribeTable answers, kept for a minute per endpoint and table, to put
// key attributes first in results.
const described = new Map();
const describeTable = async (conn, table, options = {}) => {
  const key = `${endpointOf(conn)}\u0000${trimmed(conn.accessKeyId)}\u0000${table}`;
  const cached = described.get(key);
  if (!options.fresh && cached && Date.now() - cached.at < DESCRIBE_TTL_MS) return cached.table;
  const answer = await call(conn, 'DescribeTable', { TableName: table }, options);
  described.set(key, { at: Date.now(), table: answer.Table });
  return answer.Table;
};

const keyNames = (keySchema) => {
  const list = keySchema || [];
  return ['HASH', 'RANGE'].map((type) => (list.find((key) => key.KeyType === type) || {}).AttributeName).filter(Boolean);
};

// The key attributes of what a SELECT reads, or [] when unknown.
const leadingColumns = async (conn, shape, signal) => {
  if (!shape) return [];
  if (shape.columns.length) return shape.columns;
  try {
    const table = await describeTable(conn, shape.table, { signal });
    if (shape.index) {
      const index = (table.GlobalSecondaryIndexes || []).concat(table.LocalSecondaryIndexes || []).find((item) => item.IndexName === shape.index);
      if (index) return keyNames(index.KeySchema).concat(keyNames(table.KeySchema));
    }
    return keyNames(table.KeySchema);
  } catch (error) {
    if (error && error.cancelled) throw error;
    return [];
  }
};

// Runs one statement and reads its pages (NextToken) up to `cap` items.
const runStatement = async (conn, statement, { signal, cap, control = {} } = {}) => {
  const items = [];
  const limit = Math.min(cap || MAX_ROWS, MAX_ROWS);
  let nextToken;
  for (;;) {
    if (control.cancelled) throw cancelledError();
    const payload = { Statement: statement };
    if (conn.consistentRead) payload.ConsistentRead = true;
    if (nextToken) payload.NextToken = nextToken;
    // eslint-disable-next-line no-await-in-loop
    const answer = await call(conn, 'ExecuteStatement', payload, { signal });
    if (control.cancelled) throw cancelledError();
    items.push(...(answer.Items || []));
    nextToken = answer.NextToken;
    if (!nextToken || items.length >= limit) break;
  }
  return { items: items.slice(0, limit), truncated: Boolean(nextToken) || items.length > limit };
};

// ----------------------------------------------------- what Studio calls

const messageOf = (error, conn) => {
  if (!error) return 'Unknown error';
  if (error.cancelled) return 'Query cancelled';
  const endpoint = error.endpoint || (conn ? endpointOf(conn) : '');
  const code = error.code || (error.cause && error.cause.code);
  if (code === 'ECONNREFUSED') {
    return `Nothing answers at ${endpoint}. Is DynamoDB Local running there, and is the endpoint right (http://localhost:8000 by default)?`;
  }
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return `The endpoint's host was not found: ${endpoint}`;
  if (code === 'ETIMEDOUT' || code === 'UND_ERR_CONNECT_TIMEOUT') return `${endpoint} did not answer in time.`;
  if (code && /CERT|SELF_SIGNED|TLS|SSL/.test(code)) return `The TLS handshake with ${endpoint} failed: ${(error.cause && error.cause.message) || error.message}`;
  if (error instanceof DynamoError) {
    switch (error.type) {
      case 'UnrecognizedClientException':
        return `AWS does not know this access key ID (or session token): ${error.message}`;
      case 'InvalidSignatureException':
        return 'The secret access key does not match the access key ID (the request signature was refused).';
      case 'ExpiredTokenException':
        return 'The session token has expired: get new temporary credentials.';
      case 'AccessDeniedException':
        return `The credentials work but may not do this: ${error.message}`;
      case 'ResourceNotFoundException':
        return `Not found: ${error.message}`;
      default:
        return error.type && !/^HTTP/.test(error.type) ? `${error.type}: ${error.message}` : error.message;
    }
  }
  if (error.message === 'fetch failed' && error.cause && error.cause.message) return `${endpoint}: ${error.cause.message}`;
  return error.message || String(error);
};

const REGION = /^[a-z]{2}(-[a-z]+)+-\d+$/;

const validate = async (conn) => {
  if (!trimmed(conn.region)) throw new Error('Region is required (us-east-1 also works for DynamoDB Local)');
  if (!REGION.test(trimmed(conn.region))) throw new Error('Region must look like us-east-1 or eu-west-2');
  const endpoint = trimmed(conn.endpoint);
  if (endpoint) {
    let url;
    try {
      url = new URL(/^[a-z]+:\/\//i.test(endpoint) ? endpoint : `https://${endpoint}`);
    } catch (error) {
      throw new Error('Endpoint must be a URL such as http://localhost:8000');
    }
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Endpoint must start with http:// or https://');
  }
  if (!trimmed(conn.accessKeyId)) throw new Error('Access key ID is required (any value for DynamoDB Local)');
  if (!conn.secretAccessKey) throw new Error('Secret access key is required (any value for DynamoDB Local)');
  if (conn.sampleSize !== undefined && conn.sampleSize !== '' && conn.sampleSize !== null) {
    const n = Number(conn.sampleSize);
    if (!Number.isInteger(n) || n < 0 || n > MAX_SAMPLE) throw new Error(`Items sampled must be a whole number from 0 to ${MAX_SAMPLE}`);
  }
};

const test = async (conn) => {
  await validate(conn);
  try {
    const answer = await call(conn, 'ListTables', { Limit: 1 });
    return Array.isArray(answer.TableNames);
  } catch (error) {
    throw new Error(messageOf(error, conn));
  }
};

const query = async (conn, studioSql, ctx) => {
  const { sql, cap } = studioPaging(studioSql);
  const statements = splitStatements(sql);
  if (!statements.length) return { success: true, data: [], fields: [], rowCount: 0 };
  const controller = new AbortController();
  const control = { cancelled: false };
  if (ctx && ctx.onCancelable) {
    ctx.onCancelable(async () => {
      control.cancelled = true;
      controller.abort();
    });
  }
  try {
    let result = null;
    let shape = null;
    for (const statement of statements) {
      if (control.cancelled) throw cancelledError();
      shape = selectShape(statement);
      // eslint-disable-next-line no-await-in-loop
      result = await runStatement(conn, statement, { signal: controller.signal, cap, control });
    }
    const leading = await leadingColumns(conn, shape, controller.signal);
    if (control.cancelled) throw cancelledError();
    const { data, fields } = itemsTable(result.items, leading);
    return { success: true, data, fields, rowCount: data.length };
  } catch (error) {
    return { success: false, error: control.cancelled ? 'Query cancelled' : messageOf(error, conn) };
  }
};

// Every table name, a page of 100 at a time.
const listAllTables = async (conn) => {
  const names = [];
  let start;
  do {
    // eslint-disable-next-line no-await-in-loop
    const answer = await call(conn, 'ListTables', start ? { Limit: 100, ExclusiveStartTableName: start } : { Limit: 100 });
    names.push(...(answer.TableNames || []));
    start = answer.LastEvaluatedTableName;
  } while (start);
  return names;
};

const tablesShown = (conn, names) => {
  const only = tableFilterOf(conn);
  return only.length ? names.filter((name) => only.includes(name)) : names;
};

// Attribute names and their kinds, from a few items (Scan with Limit).
const sampleAttributes = async (conn, table, indexName) => {
  const size = sampleSizeOf(conn);
  if (!size) return new Map();
  const payload = { TableName: table, Limit: size };
  if (indexName) payload.IndexName = indexName;
  const answer = await call(conn, 'Scan', payload);
  const kinds = new Map();
  (answer.Items || []).forEach((item) =>
    Object.entries(item).forEach(([name, value]) => {
      if (!kinds.has(name)) kinds.set(name, []);
      kinds.get(name).push(kindOf(value));
    }),
  );
  return kinds;
};

const column = (name, typeName, index, isKey) => ({
  name,
  typeName,
  ordinalPosition: index + 1,
  primaryKeySequenceId: isKey ? index + 1 : 0,
  columnDisplaySize: 0,
  scale: 0,
  precision: 0,
  columnProperties: [],
  autoincrement: false,
  primaryKey: isKey,
  nullable: !isKey,
  foreignKeys: [],
});

const KEY_ROLE = { HASH: 'partition key', RANGE: 'sort key' };

// The columns of a table, or of one of its indexes: key attributes first
// (with their role), then the attributes that index keys use, then those
// seen in sampled items.
const tableColumns = (table, sampled, index) => {
  const types = Object.fromEntries((table.AttributeDefinitions || []).map((item) => [item.AttributeName, kindName(item.AttributeType)]));
  const indexes = (table.GlobalSecondaryIndexes || [])
    .map((item) => ({ ...item, kind: 'GSI' }))
    .concat((table.LocalSecondaryIndexes || []).map((item) => ({ ...item, kind: 'LSI' })));
  const keySchema = index ? index.KeySchema : table.KeySchema;
  const columns = [];
  const add = (name, typeName, isKey) => {
    if (!columns.some((item) => item.name === name)) columns.push(column(name, typeName, columns.length, isKey));
  };
  (keySchema || [])
    .slice()
    .sort((a, b) => (a.KeyType === 'HASH' ? -1 : b.KeyType === 'HASH' ? 1 : 0))
    .forEach((key) => add(key.AttributeName, `${types[key.AttributeName] || ''} · ${KEY_ROLE[key.KeyType] || key.KeyType}`, true));
  if (index) {
    // The table's own keys are always projected into an index.
    keyNames(table.KeySchema).forEach((name) => add(name, `${types[name] || ''} · table key`, false));
  } else {
    indexes.forEach((item) =>
      (item.KeySchema || []).forEach((key) => {
        const existing = columns.find((col) => col.name === key.AttributeName);
        const role = `${item.kind} ${item.IndexName} ${KEY_ROLE[key.KeyType] || key.KeyType}`;
        if (existing) existing.typeName = `${existing.typeName}, ${role}`;
        else add(key.AttributeName, `${types[key.AttributeName] || ''} · ${role}`, false);
      }),
    );
  }
  const projection = index ? index.Projection || {} : { ProjectionType: 'ALL' };
  if (projection.ProjectionType === 'INCLUDE') {
    (projection.NonKeyAttributes || []).forEach((name) => add(name, columnType((sampled.get(name) || [])) || 'attribute', false));
  } else if (projection.ProjectionType === 'ALL') {
    Array.from(sampled.keys())
      .sort((a, b) => a.localeCompare(b))
      .forEach((name) => add(name, columnType(sampled.get(name)), false));
  }
  return columns;
};

// Tables, each with its key schema, the attributes of its indexes and the
// attributes seen in a few items; and each GSI and LSI as a view named
// "<table> (GSI <index>)", whose generated SQL Studio sends is put right to
// "<table>"."<index>" (PartiQL's way to read an index).
const extractSchema = async (conn) => {
  try {
    const schema = schemaLabel(conn);
    const names = tablesShown(conn, await listAllTables(conn));
    const out = [];
    for (const name of names) {
      // eslint-disable-next-line no-await-in-loop
      const table = await describeTable(conn, name, { fresh: true });
      let sampled = new Map();
      try {
        // eslint-disable-next-line no-await-in-loop
        sampled = await sampleAttributes(conn, name);
      } catch (error) {
        // A user who may describe but not scan still sees the keys.
      }
      out.push({ name, type: 'TABLE', schema, columns: tableColumns(table, sampled) });
      const indexes = (table.GlobalSecondaryIndexes || [])
        .map((item) => ({ ...item, kind: 'GSI' }))
        .concat((table.LocalSecondaryIndexes || []).map((item) => ({ ...item, kind: 'LSI' })));
      indexes.forEach((index) => {
        out.push({ name: `${name} (${index.kind} ${index.IndexName})`, type: 'VIEW', schema, columns: tableColumns(table, sampled, index) });
      });
    }
    return { tables: out };
  } catch (error) {
    throw new Error(messageOf(error, conn));
  }
};

// The table names, for the form's "List tables" button.
const listTables = async (conn) => {
  await validate(conn);
  try {
    return await listAllTables(conn);
  } catch (error) {
    throw new Error(messageOf(error, conn));
  }
};

const sameTarget = (a, b) => endpointOf(a) === endpointOf(b) && regionOf(a) === regionOf(b) && trimmed(a.accessKeyId) === trimmed(b.accessKeyId);

const nameHint = (conn) => (isLocal(conn) ? 'dynamodb-local' : `dynamodb-${regionOf(conn)}`);

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to Amazon DynamoDB; queries are PartiQL for DynamoDB, not full SQL. ' +
  'SELECT a, b FROM "table" WHERE pk = \'x\' AND sk BETWEEN 1 AND 5; read an index with FROM "table"."index". ' +
  'Quote table and attribute names with "double" quotes and strings with \'single\' quotes; names are case-sensitive. ' +
  'A WHERE on the partition key (= or IN) is a cheap Query; any other WHERE, or none, scans the whole table. ' +
  'There are no joins, subqueries, GROUP BY, ORDER BY without a partition key condition, aggregates (COUNT, SUM...) or LIMIT; Studio takes a trailing LIMIT n as a row cap. ' +
  'Functions: EXISTS, BEGINS_WITH, CONTAINS, ATTRIBUTE_TYPE, SIZE, MISSING. Nested values: a.b, list[0]. ' +
  "Writes: INSERT INTO \"t\" VALUE {'pk': 'x', 'n': 1}; UPDATE \"t\" SET a = 1 WHERE pk = 'x'; DELETE FROM \"t\" WHERE pk = 'x'. " +
  'Items have no fixed schema: attributes other than the keys can be missing or differ in type between items.';

exports.activate = (api) => {
  // From here on Studio can save, test and query DynamoDB connections and
  // show their tables and indexes. There is no maintained dbt adapter, so
  // there is no dbt profile. Removed again when the extension is disabled.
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
      described.clear();
    },
  });
  // The form's "List tables" button. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('dynamodb:list-tables', async (_event, conn) => {
    try {
      return { ok: true, items: await listTables(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('Amazon DynamoDB connections are available');
};

exports.deactivate = () => {
  described.clear();
};

// For the extension's own tests.
exports.internals = {
  descriptor,
  validate,
  test,
  query,
  extractSchema,
  listTables,
  call,
  signRequest,
  signingKey,
  amzDate,
  endpointOf,
  schemaLabel,
  studioPaging,
  studioRefs,
  splitStatements,
  selectShape,
  runStatement,
  itemsTable,
  tableColumns,
  plain,
  toCell,
  toNumber,
  columnType,
  messageOf,
  sameTarget,
  nameHint,
  agentHint,
  hooks,
  described,
  DynamoError,
};
