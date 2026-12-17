// Main-process half of the Google Cloud Datastore extension: how Studio
// reaches Google Cloud Datastore (Firestore in Datastore mode) in a Google
// Cloud project, or the Datastore emulator of the Google Cloud CLI.
//
// Queries are GQL, Datastore's own query language, sent over gRPC to the
// Datastore API (google.datastore.v1) with the generated client of
// @google-cloud/datastore, the official Node.js client (plain JavaScript:
// gRPC through @grpc/grpc-js, sign-in through google-auth-library). It is
// bundled into vendor/datastore.js, so the extension has no native parts and
// installs as it is. `.build/` holds what rebuilds that file.
//
// A saved connection looks like:
//   { type: 'datastore', name, projectId, databaseId, namespace, authType,
//     keyFile, emulatorHost }
//
// databaseId '' is the project's (default) database. namespace '' is the
// default namespace. authType is one of:
//   adc       Application Default Credentials (gcloud auth
//             application-default login, GOOGLE_APPLICATION_CREDENTIALS,
//             or the metadata server on Google Cloud)
//   keyFile   a service-account JSON key file, by its path
//   emulator  the Datastore emulator at emulatorHost (host:port, plain gRPC,
//             no sign-in)
//
// In the Data tree, namespaces are schemas (the default namespace shows as
// [default]), kinds are tables and the indexed properties of the kind's
// __property__ metadata are its columns, with types from a sample of its
// entities. Every kind has the key column __key__.
//
// There is no maintained dbt adapter for Datastore, so the extension offers
// no dbt profile.

const fs = require('node:fs');

const DEFAULT_EMULATOR_PORT = 8081;
const AUTH_TYPES = ['adc', 'keyFile', 'emulator'];
const SCOPES = ['https://www.googleapis.com/auth/datastore'];
const CLIENT_IDLE_MS = 5 * 60 * 1000;
// How long Test Connection, the namespace picker and the Data tree wait for
// one answer; a query's page waits as long as the API's own limit.
const TEST_TIMEOUT_MS = 15 * 1000;
const QUERY_TIMEOUT_MS = 60 * 1000;
// The most rows a result shows.
const MAX_ROWS = 10000;
// Entities read per kind to find the types of its properties.
const SAMPLE_SIZE = 50;
// How the Data tree names the default namespace (a real namespace cannot
// hold brackets).
const DEFAULT_NAMESPACE_LABEL = '[default]';
const NAMESPACE_PATTERN = /^[0-9A-Za-z._-]{0,100}$/;
const DATABASE_PATTERN = /^[a-z][a-z0-9-]{0,61}[a-z0-9]$|^[a-z]$/;
// gRPC status codes.
const CODE = {
  CANCELLED: 1,
  INVALID_ARGUMENT: 3,
  DEADLINE_EXCEEDED: 4,
  NOT_FOUND: 5,
  PERMISSION_DENIED: 7,
  RESOURCE_EXHAUSTED: 8,
  FAILED_PRECONDITION: 9,
  UNIMPLEMENTED: 12,
  UNAVAILABLE: 14,
  UNAUTHENTICATED: 16,
};

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'datastore',
  displayName: 'Google Cloud Datastore',
  aliases: ['datastore', 'cloud datastore', 'gcp datastore', 'firestore in datastore mode', 'gql'],
  // No maintained dbt adapter exists for Datastore.
  capabilities: { dbt: false },
  // GQL quotes names with backticks and keeps their case.
  sql: { rules: { quote: 'backtick', folding: 'none', limit: 'limit' } },
  lineageDialect: 'generic',
};

const trimmed = (value) => (value == null ? '' : String(value).trim());
const authOf = (conn) => (AUTH_TYPES.includes(conn.authType) ? conn.authType : 'adc');
// '(default)' is how Google Cloud names the default database.
const databaseOf = (conn) => {
  const text = trimmed(conn.databaseId);
  return text === '(default)' ? '' : text;
};
const namespaceOf = (conn) => {
  const text = trimmed(conn.namespace);
  return text === DEFAULT_NAMESPACE_LABEL ? '' : text;
};

// { host, port } of the emulator's address: localhost:8081, [::1]:8081 or
// http://localhost:8081. Without a port, 8081.
const emulatorOf = (conn) => {
  const text = trimmed(conn.emulatorHost).replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  if (!text) return null;
  const bracketed = /^\[([^\]]+)\](?::(\d+))?$/.exec(text);
  if (bracketed) return { host: bracketed[1], port: bracketed[2] ? Number(bracketed[2]) : DEFAULT_EMULATOR_PORT };
  const parts = /^([^:/\s]+)(?::(\d+))?$/.exec(text);
  if (!parts) return null;
  return { host: parts[1], port: parts[2] ? Number(parts[2]) : DEFAULT_EMULATOR_PORT };
};
const emulatorText = (conn) => {
  const emulator = emulatorOf(conn);
  if (!emulator) return trimmed(conn.emulatorHost);
  return emulator.host.includes(':') ? `[${emulator.host}]:${emulator.port}` : `${emulator.host}:${emulator.port}`;
};

// ------------------------------------------------------------ the client

let lib = null;
const loadLib = () => {
  if (!lib) lib = require('./vendor/datastore.js');
  return lib;
};

// The settings that make one client: two connections with the same ones
// share it.
const toConfig = (conn) => {
  const authType = authOf(conn);
  const emulator = authType === 'emulator' ? emulatorOf(conn) : null;
  return {
    projectId: trimmed(conn.projectId),
    databaseId: databaseOf(conn),
    authType,
    keyFile: authType === 'keyFile' ? trimmed(conn.keyFile) : '',
    emulatorHost: emulator ? emulator.host : '',
    emulatorPort: emulator ? emulator.port : 0,
  };
};

// A service-account key: read and checked here, so that only a
// service-account key signs in (a credential file of another kind, given to
// the library by name, could make it fetch from other addresses or run a
// program). Nothing of the file is logged or kept.
const serviceAccountOf = (file) => {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    throw new Error(`The key file ${file} could not be read (${error.code || error.message})`);
  }
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`The key file ${file} is not a JSON key file`);
  }
  if (!json || typeof json !== 'object' || json.type !== 'service_account') {
    throw new Error(
      `The key file ${file} is not a service-account key (its type is ${json && json.type ? `"${json.type}"` : 'missing'}). ` +
        'For other credentials, sign in with Application Default Credentials.',
    );
  }
  if (!json.client_email || !json.private_key) {
    throw new Error(`The key file ${file} has no client_email or private_key`);
  }
  return json;
};

// The options of a DatastoreClient for one config.
const clientOptions = (config, library) => {
  const options = { projectId: config.projectId };
  if (config.authType === 'emulator') {
    // The emulator speaks plain gRPC and checks no sign-in.
    options.servicePath = config.emulatorHost;
    options.port = config.emulatorPort;
    options.sslCreds = library.grpc.credentials.createInsecure();
  } else if (config.authType === 'keyFile') {
    const key = serviceAccountOf(config.keyFile);
    const jwt = new library.JWT({
      email: key.client_email,
      key: key.private_key,
      keyId: key.private_key_id,
      scopes: SCOPES,
      universeDomain: key.universe_domain,
    });
    options.auth = new library.GoogleAuth({ authClient: jwt, projectId: config.projectId, scopes: SCOPES });
  }
  return options;
};

const connectNew = async (config) => {
  const library = loadLib();
  const client = new library.DatastoreClient(clientOptions(config, library));
  try {
    await client.initialize();
  } catch (error) {
    await closeClientObject(client);
    throw error;
  }
  return client;
};

const closeClientObject = async (client) => {
  try {
    await client.close();
  } catch {
    // Already closed.
  }
};

// One client per distinct connection settings, reused for queries; a
// client unused for five minutes is closed.
const clients = new Map();
let sweeper = null;

const closeClient = async (key) => {
  const entry = clients.get(key);
  if (!entry) return;
  clients.delete(key);
  try {
    await closeClientObject(await entry.client);
  } catch {
    // It never connected.
  }
};

const sweep = () => {
  const now = Date.now();
  for (const [key, entry] of clients) {
    if (entry.active === 0 && now - entry.lastUsed > CLIENT_IDLE_MS) closeClient(key);
  }
  if (clients.size === 0 && sweeper) {
    clearInterval(sweeper);
    sweeper = null;
  }
};

const acquire = (conn) => {
  const config = toConfig(conn);
  const key = JSON.stringify(config);
  let entry = clients.get(key);
  if (!entry) {
    entry = { client: connectNew(config), active: 0, lastUsed: Date.now(), config };
    clients.set(key, entry);
    entry.client.catch(() => {
      // A client that could not be made is not kept for the next query.
      if (clients.get(key) === entry) clients.delete(key);
    });
    if (!sweeper) {
      sweeper = setInterval(sweep, 60000);
      if (sweeper.unref) sweeper.unref();
    }
  }
  entry.active += 1;
  const release = () => {
    entry.active -= 1;
    entry.lastUsed = Date.now();
  };
  return { client: entry.client, config: entry.config, release };
};

const closeAllClients = async () => {
  if (sweeper) {
    clearInterval(sweeper);
    sweeper = null;
  }
  await Promise.all(Array.from(clients.keys()).map(closeClient));
};

// One call of the Datastore API that Stop can cancel. The generated methods
// return a plain promise; their inner calls return one with cancel(). The
// routing header names the project and database, as the generated methods
// do. No retries: a server that is down answers at once instead of after a
// minute of retrying.
const call = (client, config, method, request, { state, timeout } = {}) => {
  const library = loadLib();
  const options = {
    timeout: timeout || QUERY_TIMEOUT_MS,
    retry: null,
    otherArgs: {
      headers: {
        'x-goog-request-params': library.routingHeader.fromParams({ project_id: config.projectId, database_id: config.databaseId }),
      },
    },
  };
  const pending = client.innerApiCalls[method](request, options);
  if (state) state.current = pending;
  return Promise.resolve(pending).then((answer) => (Array.isArray(answer) ? answer[0] : answer));
};

// ---------------------------------------------------- values for the grid

const VALUE_TYPES = {
  nullValue: 'null',
  booleanValue: 'boolean',
  integerValue: 'integer',
  doubleValue: 'double',
  timestampValue: 'timestamp',
  keyValue: 'key',
  stringValue: 'string',
  blobValue: 'blob',
  geoPointValue: 'geopoint',
  entityValue: 'entity',
  arrayValue: 'array',
};

// Which member of the Value's oneof is set.
const kindOfValue = (value) => {
  if (!value || typeof value !== 'object') return 'nullValue';
  if (value.valueType && VALUE_TYPES[value.valueType]) return value.valueType;
  return Object.keys(VALUE_TYPES).find((name) => value[name] !== undefined && value[name] !== null) || 'nullValue';
};
const typeOfValue = (value) => VALUE_TYPES[kindOfValue(value)];

// An int64 (text, a number or a Long): a number when it is exact, else text.
const toInteger = (value) => {
  const text = value == null ? '0' : String(value);
  const number = Number(text);
  return Number.isSafeInteger(number) ? number : text;
};

// { seconds, nanos } as ISO 8601 in UTC, with as many decimals as it has:
// 2026-01-31T10:00:00Z, 2026-01-31T10:00:00.250Z, ...00.123456Z.
const formatTimestamp = (stamp) => {
  if (!stamp) return null;
  const seconds = Number(String(stamp.seconds == null ? 0 : stamp.seconds));
  const nanos = Number(stamp.nanos) || 0;
  const base = new Date(seconds * 1000).toISOString().replace(/\.\d{3}Z$/, '');
  if (!nanos) return `${base}Z`;
  let fraction = String(nanos).padStart(9, '0');
  if (fraction.endsWith('000000')) fraction = fraction.slice(0, 3);
  else if (fraction.endsWith('000')) fraction = fraction.slice(0, 6);
  return `${base}.${fraction}Z`;
};

const PLAIN_NAME = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
// A kind or property name as GQL writes it.
const quoteName = (name) => (PLAIN_NAME.test(name) ? name : `\`${String(name).replace(/`/g, '``')}\``);
// A GQL string literal.
const quoteString = (text) => `'${String(text).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

// A key as the GQL literal that finds it again: KEY(customers, 'c001'),
// KEY(orders, 42), KEY(customers, 'c001', orders, 7).
const keyText = (key) => {
  if (!key) return null;
  const parts = [];
  for (const element of key.path || []) {
    parts.push(quoteName(String(element.kind || '')));
    const idType = element.idType || (element.name != null && element.name !== '' ? 'name' : element.id != null ? 'id' : null);
    if (idType === 'name') parts.push(quoteString(element.name));
    else if (idType === 'id') parts.push(String(element.id));
  }
  return `KEY(${parts.join(', ')})`;
};

const blobText = (blob) => {
  if (blob == null) return null;
  if (typeof blob === 'string') return blob;
  return Buffer.from(blob).toString('base64');
};

// A value as a JavaScript value: entities as objects, arrays as arrays.
const toNative = (value) => {
  const kind = kindOfValue(value);
  switch (kind) {
    case 'nullValue':
      return null;
    case 'booleanValue':
      return Boolean(value.booleanValue);
    case 'integerValue':
      return toInteger(value.integerValue);
    case 'doubleValue': {
      const number = Number(value.doubleValue);
      return Number.isFinite(number) ? number : String(number);
    }
    case 'timestampValue':
      return formatTimestamp(value.timestampValue);
    case 'keyValue':
      return keyText(value.keyValue);
    case 'stringValue':
      return String(value.stringValue);
    case 'blobValue':
      return blobText(value.blobValue);
    case 'geoPointValue':
      return { latitude: Number(value.geoPointValue.latitude) || 0, longitude: Number(value.geoPointValue.longitude) || 0 };
    case 'entityValue': {
      const entity = value.entityValue || {};
      const out = {};
      if (entity.key && (entity.key.path || []).length) out.__key__ = keyText(entity.key);
      Object.keys(entity.properties || {})
        .sort()
        .forEach((name) => {
          out[name] = toNative(entity.properties[name]);
        });
      return out;
    }
    case 'arrayValue':
      return ((value.arrayValue && value.arrayValue.values) || []).map(toNative);
    default:
      return null;
  }
};

// A value as the result grid can show it: entities, arrays and geo points
// as JSON text.
const toCell = (value) => {
  const native = toNative(value);
  return native !== null && typeof native === 'object' ? JSON.stringify(native) : native;
};

// Column types seen in a result: the most common first, string|integer for
// a mixed column.
const typeList = (counts) => {
  const entries = Object.entries(counts).filter(([type]) => type !== 'null');
  if (!entries.length) return counts.null ? 'null' : '';
  entries.sort((a, b) => b[1] - a[1]);
  return entries.map(([type]) => type).join('|');
};

// GQL's entityResultType, as text or as its number.
const RESULT_TYPES = { 1: 'FULL', 2: 'PROJECTION', 3: 'KEY_ONLY' };
const resultTypeOf = (type) => (typeof type === 'number' ? RESULT_TYPES[type] : type) || 'FULL';
// moreResults: NOT_FINISHED (1) means another batch can be read.
const notFinished = (more) => more === 'NOT_FINISHED' || more === 1;

// Entity results as grid rows and fields. A full entity shows its key as
// __key__, then its properties by name; a projection shows the projected
// properties in the query's order; a keys-only query shows __key__.
const entitiesTable = (results, resultType, projection) => {
  const type = resultTypeOf(resultType);
  let names;
  if (type === 'KEY_ONLY') {
    names = ['__key__'];
  } else if (type === 'PROJECTION' && projection && projection.length) {
    names = [...projection];
  } else {
    const seen = new Set();
    results.forEach((result) => Object.keys((result.entity && result.entity.properties) || {}).forEach((name) => seen.add(name)));
    names = ['__key__', ...[...seen].sort()];
  }
  const types = names.map(() => ({}));
  const data = results.map((result) => {
    const entity = result.entity || {};
    const properties = entity.properties || {};
    const row = {};
    names.forEach((name, index) => {
      let cell;
      let type;
      if (name === '__key__') {
        cell = keyText(entity.key);
        type = 'key';
      } else if (Object.prototype.hasOwnProperty.call(properties, name)) {
        cell = toCell(properties[name]);
        type = typeOfValue(properties[name]);
      } else {
        cell = null;
        type = 'null';
      }
      types[index][type] = (types[index][type] || 0) + 1;
      row[name] = cell;
    });
    return row;
  });
  const fields = names.map((name, index) => ({ name, type: name === '__key__' ? 'key' : typeList(types[index]) }));
  return { data, fields };
};

// Aggregation results (COUNT, SUM, AVG): one row with a column per alias,
// in the query's order.
const aggregationTable = (results, aliases) => {
  const first = (results[0] && results[0].aggregateProperties) || {};
  const names = aliases && aliases.length ? aliases : Object.keys(first).sort();
  const data = results.map((result) => {
    const row = {};
    names.forEach((name) => {
      row[name] = toCell((result.aggregateProperties || {})[name]);
    });
    return row;
  });
  const fields = names.map((name) => ({ name, type: first[name] ? typeOfValue(first[name]) : '' }));
  return { data, fields };
};

// ------------------------------------------------------------ GQL text

// The text with the insides of '...' and "..." strings replaced by spaces,
// so that words and dots inside a string are not read as GQL. Same length
// as the text.
const maskStrings = (text) => {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      while (j < text.length) {
        if (text[j] === '\\' && c !== '`') {
          j += 2;
          continue;
        }
        if (text[j] === c) {
          if (text[j + 1] === c) {
            j += 2;
            continue;
          }
          break;
        }
        j += 1;
      }
      const end = Math.min(j + 1, text.length);
      // Backtick names stay readable (the namespace is read from them).
      out += c === '`' ? text.slice(i, end) : c + ' '.repeat(Math.max(0, end - i - 2)) + (end - i > 1 ? c : '');
      i = end;
    } else {
      out += c;
      i += 1;
    }
  }
  return out;
};

// The statements of `text`, split at semicolons outside strings and names.
const splitStatements = (text) => {
  const masked = maskStrings(String(text || ''));
  const statements = [];
  let start = 0;
  for (let i = 0; i < masked.length; i += 1) {
    if (masked[i] === ';' && !insideBackticks(masked, i)) {
      statements.push(text.slice(start, i));
      start = i + 1;
    }
  }
  statements.push(text.slice(start));
  return statements.map((statement) => statement.trim()).filter(Boolean);
};
const insideBackticks = (masked, at) => {
  let open = false;
  for (let i = 0; i < at; i += 1) if (masked[i] === '`') open = !open;
  return open;
};

const NAME = '(?:[A-Za-z_$][A-Za-z0-9_$]*|`(?:[^`]|``)+`)';
const QUALIFIED_FROM = new RegExp(`\\bFROM(\\s+)(${NAME})\\s*\\.\\s*(${NAME})`, 'i');
const unquote = (name) => (name.startsWith('`') ? name.slice(1, -1).replace(/``/g, '`') : name);

// GQL names no namespace in FROM. The Data tree writes
// `SELECT * FROM <namespace>.<kind>` (schema.table), so FROM ns.kind (or
// `ns`.`kind`, `[default]`.kind) runs as FROM kind in that namespace. A
// plain GQL name cannot hold a dot, so this reads no kind wrongly.
// Answers { gql, namespace } (namespace undefined: the connection's).
const routeNamespace = (gql) => {
  const masked = maskStrings(gql);
  const match = QUALIFIED_FROM.exec(masked);
  if (!match) return { gql, namespace: undefined };
  const namespace = unquote(match[2]);
  const kind = gql.substr(match.index + match[0].length - match[3].length, match[3].length);
  const rewritten = `${gql.slice(0, match.index + 4)}${match[1]}${kind}${gql.slice(match.index + match[0].length)}`;
  return { gql: rewritten, namespace: namespace === DEFAULT_NAMESPACE_LABEL ? '' : namespace };
};

// COUNT, COUNT_UP_TO, SUM and AVG run as aggregation queries:
//   AGGREGATE COUNT(*) AS n OVER (SELECT * FROM orders)
//   SELECT COUNT(*) AS n FROM orders WHERE ...
const isAggregation = (gql) => {
  const masked = maskStrings(gql).trim();
  return /^AGGREGATE\b/i.test(masked) || /^SELECT\s+(?:COUNT|COUNT_UP_TO|SUM|AVG)\s*\(/i.test(masked);
};

// The Datastore emulator has no aggregation queries. A plain COUNT(*) is
// counted there from a keys-only query instead: answers { gql, alias } of
// that query, or null for any other aggregation.
const COUNT_ALIAS = `(?:\\s+AS\\s+(${NAME}))?`;
const countFallbackOf = (gql) => {
  const masked = maskStrings(gql).trim();
  const text = gql.trim();
  const simple = new RegExp(`^SELECT\\s+COUNT\\s*\\(\\s*\\*\\s*\\)${COUNT_ALIAS}\\s+FROM\\b`, 'i').exec(masked);
  if (simple) {
    return { gql: `SELECT __key__ FROM${text.slice(simple[0].length)}`, alias: simple[1] ? unquote(simple[1]) : 'property_1' };
  }
  const over = new RegExp(`^AGGREGATE\\s+COUNT\\s*\\(\\s*\\*\\s*\\)${COUNT_ALIAS}\\s+OVER\\s*\\(\\s*SELECT\\s+\\*\\s+FROM\\b([\\s\\S]*)\\)$`, 'i').exec(masked);
  if (over) {
    const innerStart = over[0].length - over[2].length - 1;
    const inner = text.slice(innerStart, text.length - 1);
    return { gql: `SELECT __key__ FROM${inner}`, alias: over[1] ? unquote(over[1]) : 'property_1' };
  }
  return null;
};

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a SELECT with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// GQL has no subqueries, so the wrapper is taken off and reading stops at n
// rows. Answers { sql, cap }.
const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;
const studioPaging = (sql) => {
  if (typeof sql !== 'string') return { sql, cap: null };
  const cap = ROW_CAP_WRAPPER.exec(sql);
  if (!cap) return { sql, cap: null };
  return { sql: cap[1].replace(/[\s;]+$/, ''), cap: Number(cap[2]) };
};

// --------------------------------------------------- running statements

const partitionOf = (config, namespace) => ({ projectId: config.projectId, databaseId: config.databaseId, namespaceId: namespace });

// Runs a GQL query and reads its batches (Datastore answers in batches of a
// few hundred entities) until the query is done, `limit` rows are read or
// Stop is pressed. A later batch is asked for with the structured query
// Datastore made of the GQL, from the end cursor of the one before, with
// what is left of the query's own LIMIT and OFFSET.
const runEntityQuery = async (client, config, namespace, gql, { limit = MAX_ROWS, state, timeout } = {}) => {
  const partitionId = partitionOf(config, namespace);
  let request = { projectId: config.projectId, databaseId: config.databaseId, partitionId, gqlQuery: { queryString: gql, allowLiterals: true } };
  let structured = null;
  let resultType = null;
  let read = 0;
  let skipped = 0;
  const results = [];
  for (;;) {
    if (state && state.cancelled) break;
    const response = await call(client, config, 'runQuery', request, { state, timeout });
    if (!structured && response.query) structured = response.query;
    const batch = response.batch || {};
    if (!resultType && batch.entityResultType) resultType = batch.entityResultType;
    const found = batch.entityResults || [];
    read += found.length;
    skipped += Number(batch.skippedResults) || 0;
    for (const result of found) {
      if (results.length >= limit) break;
      results.push(result);
    }
    if (results.length >= limit || !notFinished(batch.moreResults) || !structured) break;
    // A batch that moved nothing on would be asked for again and again.
    if (!found.length && !Number(batch.skippedResults)) break;
    const next = { ...structured, startCursor: batch.endCursor };
    const ownLimit = structured.limit && structured.limit.value != null ? Number(structured.limit.value) : null;
    if (ownLimit !== null) next.limit = { value: Math.max(0, ownLimit - read) };
    next.offset = Math.max(0, (Number(structured.offset) || 0) - skipped);
    request = { projectId: config.projectId, databaseId: config.databaseId, partitionId, query: next };
  }
  const projection = structured && structured.projection ? structured.projection.map((item) => item.property && item.property.name).filter(Boolean) : [];
  return { results, resultType, projection };
};

const runAggregation = async (client, config, namespace, gql, { state } = {}) => {
  const request = {
    projectId: config.projectId,
    databaseId: config.databaseId,
    partitionId: partitionOf(config, namespace),
    gqlQuery: { queryString: gql, allowLiterals: true },
  };
  const response = await call(client, config, 'runAggregationQuery', request, { state });
  const batch = response.batch || {};
  const aggregations = (response.query && response.query.aggregations) || [];
  return aggregationTable(batch.aggregationResults || [], aggregations.map((item) => item.alias).filter(Boolean));
};

// One GQL statement as a grid table.
const runStatement = async (client, config, namespace, gql, options = {}) => {
  if (isAggregation(gql)) {
    try {
      return await runAggregation(client, config, namespace, gql, options);
    } catch (error) {
      if (error.code !== CODE.UNIMPLEMENTED) throw error;
      const fallback = countFallbackOf(gql);
      if (!fallback) {
        throw new Error(
          'This server runs no aggregation queries (the Datastore emulator does not). Only a plain COUNT(*) is counted here; SUM, AVG and COUNT_UP_TO need Datastore itself.',
        );
      }
      const { results } = await runEntityQuery(client, config, namespace, fallback.gql, { ...options, limit: Number.MAX_SAFE_INTEGER });
      if (options.state && options.state.cancelled) throw Object.assign(new Error('Query cancelled'), { code: CODE.CANCELLED });
      return { data: [{ [fallback.alias]: results.length }], fields: [{ name: fallback.alias, type: 'integer' }] };
    }
  }
  const { results, resultType, projection } = await runEntityQuery(client, config, namespace, gql, options);
  return entitiesTable(results, resultType, projection);
};

// ----------------------------------------------------------- errors

const statusText = (error) => {
  const details = trimmed(error.details);
  if (details) return details;
  return trimmed(error.message).replace(/^\d+ [A-Z_]+:\s*/, '');
};

// Errors in words a user can act on.
const messageOf = (error, conn = {}) => {
  if (!error) return 'Unknown error';
  const text = statusText(error);
  const where = authOf(conn) === 'emulator' ? `the Datastore emulator at ${emulatorText(conn)}` : 'Datastore';
  if (/Could not load the default credentials/i.test(error.message || '')) {
    return 'No Application Default Credentials were found on this computer. Run "gcloud auth application-default login", or sign in with a service-account key file.';
  }
  switch (error.code) {
    case CODE.CANCELLED:
      return 'Query cancelled';
    case CODE.UNAVAILABLE:
      if (/ECONNREFUSED/.test(text)) return `Nothing answers at ${where}. Is it running on this host and port?`;
      if (/ENOTFOUND|Name resolution failed|DNS resolution failed/i.test(text)) return `The host of ${where} was not found (${text})`;
      return `Could not reach ${where}: ${text || 'unavailable'}`;
    case CODE.DEADLINE_EXCEEDED:
      return `${where} did not answer in time: ${text}`;
    case CODE.UNAUTHENTICATED:
      return `The credentials were not accepted: ${text}`;
    case CODE.PERMISSION_DENIED:
      return `Permission denied: ${text}. The account needs a Datastore role on the project (Cloud Datastore Viewer to browse and query).`;
    case CODE.NOT_FOUND:
      return `${text || 'Not found'}. Check the project id and the database id.`;
    case CODE.INVALID_ARGUMENT:
      return text ? `GQL error: ${text}` : 'Datastore did not accept the query (INVALID_ARGUMENT): check the GQL syntax and the names in it.';
    case CODE.FAILED_PRECONDITION:
      return `${text}. Datastore needs a composite index for this query (or the database is not in Datastore mode).`;
    case CODE.UNIMPLEMENTED:
      return `${where} does not offer this: ${text}`;
    default:
      return text || error.message || String(error);
  }
};

// ----------------------------------------------------- what Studio calls

const validate = async (conn) => {
  const projectId = trimmed(conn.projectId);
  if (!projectId) throw new Error('Project ID is required');
  if (/[\s/]/.test(projectId)) throw new Error('The project ID has no spaces or slashes (such as my-project-123)');
  const databaseId = databaseOf(conn);
  if (databaseId && !DATABASE_PATTERN.test(databaseId)) {
    throw new Error('A database ID is lower-case letters, digits and hyphens (empty for the (default) database)');
  }
  const namespace = namespaceOf(conn);
  if (!NAMESPACE_PATTERN.test(namespace) || namespace.startsWith('__')) {
    throw new Error('A namespace is up to 100 letters, digits, dots, underscores and hyphens, and does not start with __');
  }
  if (conn.authType && !AUTH_TYPES.includes(conn.authType)) throw new Error(`Unknown sign-in: ${conn.authType}`);
  const auth = authOf(conn);
  if (auth === 'keyFile') {
    const file = trimmed(conn.keyFile);
    if (!file) throw new Error('The service-account key file is required');
    if (!fs.existsSync(file)) throw new Error(`The key file ${file} was not found`);
  }
  if (auth === 'emulator') {
    if (!trimmed(conn.emulatorHost)) throw new Error('The emulator host is required (such as localhost:8081)');
    const emulator = emulatorOf(conn);
    if (!emulator || !Number.isInteger(emulator.port) || emulator.port < 1 || emulator.port > 65535) {
      throw new Error('The emulator host is host:port, such as localhost:8081');
    }
  }
};

// The test makes its own client, so new settings are really tried: it reads
// one kind name of the connection's namespace.
const test = async (conn) => {
  await validate(conn);
  let client = null;
  try {
    const config = toConfig(conn);
    client = await connectNew(config);
    await runEntityQuery(client, config, namespaceOf(conn), 'SELECT __key__ FROM __kind__ LIMIT 1', { limit: 1, timeout: TEST_TIMEOUT_MS });
    return true;
  } catch (error) {
    throw new Error(messageOf(error, conn));
  } finally {
    if (client) await closeClientObject(client);
  }
};

const query = async (conn, studioSql, ctx) => {
  const paged = studioPaging(studioSql);
  const state = { cancelled: false, current: null };
  let handle = null;
  if (ctx && ctx.onCancelable) {
    // Stop cancels the gRPC call that is running (Datastore then stops the
    // query) and asks for no more batches.
    ctx.onCancelable(async () => {
      state.cancelled = true;
      if (state.current && typeof state.current.cancel === 'function') state.current.cancel();
    });
  }
  try {
    await validate(conn);
    const statements = splitStatements(String(paged.sql || ''));
    if (!statements.length) return { success: true, data: [], fields: [], rowCount: 0 };
    handle = acquire(conn);
    const client = await handle.client;
    const limit = Math.min(paged.cap || MAX_ROWS, MAX_ROWS);
    let table = null;
    // Several statements in one run show the last result.
    for (const statement of statements) {
      if (state.cancelled) break;
      const routed = routeNamespace(statement);
      const namespace = routed.namespace === undefined ? namespaceOf(conn) : routed.namespace;
      table = await runStatement(client, handle.config, namespace, routed.gql, { limit, state });
    }
    if (state.cancelled) return { success: false, error: 'Query cancelled' };
    if (!table) return { success: true, data: [], fields: [], rowCount: 0 };
    return { success: true, data: table.data, fields: table.fields, rowCount: table.data.length };
  } catch (error) {
    if (state.cancelled || error.code === CODE.CANCELLED) return { success: false, error: 'Query cancelled' };
    return { success: false, error: messageOf(error, conn) };
  } finally {
    if (handle) handle.release();
  }
};

// ------------------------------------------------------------ Data tree

const lastElement = (key) => {
  const path = (key && key.path) || [];
  return path[path.length - 1] || {};
};
const elementName = (element) => (element.name != null && element.name !== '' ? String(element.name) : element.id != null ? String(element.id) : '');

// The namespaces of the database: '' (the default namespace) first, then
// the named ones. __namespace__ names the default namespace by the id 1.
const namespaceIds = async (client, config, options) => {
  const { results } = await runEntityQuery(client, config, '', 'SELECT __key__ FROM __namespace__', { limit: Number.MAX_SAFE_INTEGER, ...options });
  const names = results
    .map((result) => {
      const element = lastElement(result.entity && result.entity.key);
      return element.name != null && element.name !== '' ? String(element.name) : '';
    })
    .filter(Boolean)
    .sort();
  return ['', ...new Set(names)];
};

// Metadata kinds and properties: kinds that start with __ are Datastore's own.
const userKind = (name) => Boolean(name) && !name.startsWith('__');

// __property__ representations in the Data tree's words.
const REPRESENTATIONS = { INT64: 'integer', DOUBLE: 'double', BOOLEAN: 'boolean', STRING: 'string', REFERENCE: 'key', POINT: 'geopoint', NULL: 'null' };
const representationType = (reps) =>
  reps
    .map((rep) => REPRESENTATIONS[rep] || String(rep).toLowerCase())
    .filter((type) => type !== 'null')
    .join('|') || (reps.length ? 'null' : '');

const keyColumn = () => ({
  name: '__key__',
  typeName: 'key',
  ordinalPosition: 1,
  primaryKeySequenceId: 1,
  columnDisplaySize: 0,
  scale: 0,
  precision: 0,
  columnProperties: [],
  autoincrement: false,
  primaryKey: true,
  nullable: false,
  foreignKeys: [],
});

// The columns of one kind: __key__, then its properties by name. A
// property's type is what a sample of entities holds (an INT64 in the
// metadata can be an integer or a timestamp); a property missing from the
// sample takes the metadata's representation. Unindexed properties are not
// in the metadata and show only when the sample has them. Every property can
// be missing from an entity, so all are nullable.
const kindColumns = (metadata, sample) => {
  const types = new Map();
  for (const result of sample) {
    const properties = (result.entity && result.entity.properties) || {};
    for (const [name, value] of Object.entries(properties)) {
      if (!types.has(name)) types.set(name, {});
      const counts = types.get(name);
      const type = typeOfValue(value);
      counts[type] = (counts[type] || 0) + 1;
    }
  }
  const names = [...new Set([...metadata.keys(), ...types.keys()])].sort();
  return [
    keyColumn(),
    ...names.map((name, index) => ({
      name,
      typeName: types.has(name) ? typeList(types.get(name)) : representationType(metadata.get(name) || []),
      ordinalPosition: index + 2,
      primaryKeySequenceId: 0,
      columnDisplaySize: 0,
      scale: 0,
      precision: 0,
      columnProperties: [],
      autoincrement: false,
      primaryKey: false,
      nullable: true,
      foreignKeys: [],
    })),
  ];
};

// The kinds of one namespace with their columns.
const namespaceTables = async (client, config, namespace) => {
  const options = { limit: Number.MAX_SAFE_INTEGER, timeout: TEST_TIMEOUT_MS };
  const kinds = (await runEntityQuery(client, config, namespace, 'SELECT __key__ FROM __kind__', options)).results
    .map((result) => elementName(lastElement(result.entity && result.entity.key)))
    .filter(userKind);
  if (!kinds.length) return [];
  // __property__ keys are KEY(__kind__, kind, __property__, property);
  // property_representation lists the stored representations.
  const metadata = new Map(kinds.map((kind) => [kind, new Map()]));
  try {
    const { results } = await runEntityQuery(client, config, namespace, 'SELECT * FROM __property__', options);
    for (const result of results) {
      const path = (result.entity && result.entity.key && result.entity.key.path) || [];
      if (path.length < 2) continue;
      const kind = elementName(path[path.length - 2]);
      const property = elementName(path[path.length - 1]);
      if (!metadata.has(kind) || !property) continue;
      const reps = toNative((result.entity.properties || {}).property_representation);
      metadata.get(kind).set(property, Array.isArray(reps) ? reps.map(String) : reps ? [String(reps)] : []);
    }
  } catch {
    // No metadata: the sample alone gives the columns.
  }
  const schema = namespace || DEFAULT_NAMESPACE_LABEL;
  const tables = [];
  for (const kind of kinds.sort()) {
    let sample = [];
    try {
      sample = (
        await runEntityQuery(client, config, namespace, `SELECT * FROM ${quoteName(kind)} LIMIT ${SAMPLE_SIZE}`, {
          limit: SAMPLE_SIZE,
          timeout: TEST_TIMEOUT_MS,
        })
      ).results;
    } catch {
      // Not readable: the metadata alone gives the columns.
    }
    tables.push({ name: kind, type: 'TABLE', schema, columns: kindColumns(metadata.get(kind), sample) });
  }
  return tables;
};

// Namespaces as schemas and kinds as tables. With a namespace on the
// connection, only that one; otherwise every namespace that has kinds.
const extractSchema = async (conn) => {
  await validate(conn);
  const handle = acquire(conn);
  try {
    const client = await handle.client;
    const config = handle.config;
    const namespaces = trimmed(conn.namespace)
      ? [namespaceOf(conn)]
      : await namespaceIds(client, config, { timeout: TEST_TIMEOUT_MS });
    const tables = [];
    for (const namespace of namespaces) tables.push(...(await namespaceTables(client, config, namespace)));
    return { tables };
  } catch (error) {
    throw new Error(messageOf(error, conn));
  } finally {
    handle.release();
  }
};

// The named namespaces, for the form's namespace picker.
const listNamespaces = async (conn) => {
  await validate(conn);
  let client = null;
  try {
    const config = toConfig(conn);
    client = await connectNew(config);
    return (await namespaceIds(client, config, { timeout: TEST_TIMEOUT_MS })).filter(Boolean);
  } catch (error) {
    throw new Error(messageOf(error, conn));
  } finally {
    if (client) await closeClientObject(client);
  }
};

const sameTarget = (a, b) =>
  trimmed(a.projectId) === trimmed(b.projectId) &&
  databaseOf(a) === databaseOf(b) &&
  namespaceOf(a) === namespaceOf(b) &&
  (authOf(a) === 'emulator') === (authOf(b) === 'emulator') &&
  (authOf(a) !== 'emulator' || emulatorText(a).toLowerCase() === emulatorText(b).toLowerCase());

const nameHint = (conn) => namespaceOf(conn) || databaseOf(conn) || trimmed(conn.projectId) || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to Google Cloud Datastore (Firestore in Datastore mode): write GQL, Datastore\'s query language, not SQL. ' +
  'A query reads ONE kind: SELECT * FROM customers WHERE country = \'GB\' ORDER BY name LIMIT 20 OFFSET 0. There are no joins, no subqueries, no GROUP BY, no OR across different properties on older databases, and no writes (GQL only reads). ' +
  'The Data tree shows namespaces as schemas and kinds as tables; FROM studio_demo.customers reads kind customers in namespace studio_demo (the default namespace is [default]); a plain FROM customers reads the connection\'s namespace. ' +
  'Quote names with backticks (`my-kind`), strings with single or double quotes. Projections: SELECT name, city FROM customers (only indexed properties); keys only: SELECT __key__ FROM customers; DISTINCT ON (city) city. ' +
  'Filters: =, !=, <, <=, >, >=, IN (ARRAY(...)), NOT IN, CONTAINS (array contains), HAS ANCESTOR; AND joins filters, and inequality filters plus ORDER BY need a composite index. ' +
  'Literals: true, false, NULL, integers, floats, \'text\', DATETIME(\'2026-01-31T10:00:00Z\'), KEY(customers, \'c001\'), KEY(orders, 42), ARRAY(1, 2). ' +
  'Aggregations: SELECT COUNT(*) AS n FROM customers WHERE active = true, or AGGREGATE COUNT(*) AS n, SUM(orders) AS s, AVG(lifetime_value) AS a OVER (SELECT * FROM customers). ' +
  'Each row shows the entity key as __key__ (a KEY(...) literal); nested entities and arrays show as JSON text.';

exports.activate = (api) => {
  // From here on Studio can save, test and query Datastore connections and
  // show their namespaces and kinds. There is no dbt adapter and no Rosetta
  // JDBC support, so there is no dbt profile and no JDBC URL. Removed again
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
    dispose: () => {
      closeAllClients();
    },
    integrations: {},
  });
  // The form's namespace picker. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('datastore:list-namespaces', async (_event, conn) => {
    try {
      return { ok: true, items: await listNamespaces(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('Google Cloud Datastore connections are available');
};

exports.deactivate = () => closeAllClients();

// For the extension's own tests.
exports.internals = {
  descriptor,
  validate,
  test,
  query,
  extractSchema,
  listNamespaces,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  toConfig,
  clientOptions,
  serviceAccountOf,
  emulatorOf,
  toNative,
  toCell,
  keyText,
  formatTimestamp,
  entitiesTable,
  aggregationTable,
  kindColumns,
  maskStrings,
  splitStatements,
  routeNamespace,
  isAggregation,
  countFallbackOf,
  studioPaging,
  runEntityQuery,
  call,
  connectNew,
  closeAllClients,
  clients,
  MAX_ROWS,
  SCOPES,
  loadLib,
  setLib: (fake) => {
    lib = fake;
  },
};
