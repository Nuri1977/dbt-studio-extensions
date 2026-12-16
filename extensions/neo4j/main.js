// Main-process half of the Neo4j extension: how Studio reaches Neo4j (a
// self-hosted server or cluster, the Docker image, or Neo4j AuraDB with a
// neo4j+s:// URI), and other servers that speak Bolt, such as Memgraph.
//
// Queries are Cypher, sent as typed: several statements separated by ';'
// run one after another in one session, and the last one's result is shown.
// They run with the official Neo4j JavaScript driver (neo4j-driver), bundled
// in vendor/neo4j-driver.js so the extension installs without npm install.
//
// A saved connection looks like:
//   { type: 'neo4j', name, connectionString, host, port, ssl,
//     trustServerCertificate, directConnection, authType, username, password,
//     database, readOnly }
//
// With a connection URI (neo4j://, neo4j+s://, neo4j+ssc://, bolt://,
// bolt+s://, bolt+ssc://), it names the server, the routing and the
// encryption, and host, port and the TLS boxes are not used. Without one,
// the URI is built from host and port: neo4j:// (with routing) or, with
// directConnection, bolt:// (one server); ssl adds +s, and
// trustServerCertificate +ssc. authType is one of:
//   none       no sign-in (Memgraph's default)
//   password   user name and password (basic auth)
//
// Neo4j is not relational: there is no dbt adapter, and the Rosetta CLI has
// no Neo4j support, so the extension offers neither: connections, the SQL
// editor, notebooks and the Data tree (node labels and relationship types
// as tables, their property keys as columns).

const crypto = require('node:crypto');
const neo4j = require('./vendor/neo4j-driver.js');

const AUTH_TYPES = ['none', 'password'];
const DEFAULT_PORT = 7687;
const DEFAULT_USER = 'neo4j';
const MAX_ROWS = 10000;
const SAMPLE_SIZE = 100;
const MAX_COUNTED = 200;
const CONNECT_TIMEOUT_MS = 10000;
const APP_NAME = 'rosetta-dbt-studio';
const SCHEMES = ['neo4j', 'neo4j+s', 'neo4j+ssc', 'bolt', 'bolt+s', 'bolt+ssc'];
const NODES = 'nodes';
const RELATIONSHIPS = 'relationships';

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'neo4j',
  displayName: 'Neo4j',
  aliases: ['neo4j-aura', 'auradb', 'aura', 'cypher', 'bolt', 'memgraph'],
  // No dbt adapter exists for Neo4j.
  capabilities: { dbt: false },
  // Labels, relationship types and property keys are case sensitive and
  // quoted with backticks in Cypher; a row cap is a LIMIT.
  sql: { rules: { quote: 'backtick', folding: 'none', limit: 'limit' } },
};

const trimmed = (value) => (value == null ? '' : String(value).trim());
const authOf = (conn) => (AUTH_TYPES.includes(conn.authType) ? conn.authType : 'password');
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const uriOf = (conn) => trimmed(conn.connectionString);
const databaseOf = (conn) => trimmed(conn.database);
const userOf = (conn) => trimmed(conn.username) || DEFAULT_USER;

const URI_PATTERN = /^(neo4j|neo4j\+s|neo4j\+ssc|bolt|bolt\+s|bolt\+ssc):\/\/(?:[^@/?#]*@)?([^/?#]+)/i;
// The server of a connection URI, for messages and lists.
const uriHost = (uri) => {
  const match = URI_PATTERN.exec(uri);
  return match ? match[2] : uri;
};
const hostOf = (conn) => trimmed(conn.host).replace(/^\[(.*)\]$/, '$1');
const hostPort = (conn) => {
  const host = trimmed(conn.host);
  if (/^\[.*\]:\d+$/.test(host) || /^[^:[\]]+:\d+$/.test(host)) return host;
  const bare = hostOf(conn);
  return `${bare.includes(':') ? `[${bare}]` : bare}:${portOf(conn)}`;
};

const targetText = (conn) => (uriOf(conn) ? uriHost(uriOf(conn)) : hostPort(conn));

// ------------------------------------------------------------ the driver

// The URI the driver gets.
const uriFor = (conn) => {
  const uri = uriOf(conn);
  if (uri) return uri.replace(/^([a-z0-9+]+:\/\/)[^@/?#]*@/i, '$1');
  const scheme = `${conn.directConnection ? 'bolt' : 'neo4j'}${conn.ssl ? (conn.trustServerCertificate ? '+ssc' : '+s') : ''}`;
  return `${scheme}://${hostPort(conn)}`;
};

const authFor = (conn) =>
  authOf(conn) === 'password' ? neo4j.auth.basic(userOf(conn), conn.password == null ? '' : String(conn.password)) : undefined;

const driverConfig = () => ({
  userAgent: `${APP_NAME}/neo4j-extension`,
  connectionTimeout: CONNECT_TIMEOUT_MS,
  connectionAcquisitionTimeout: 2 * CONNECT_TIMEOUT_MS,
  maxConnectionPoolSize: 20,
});

// Kept by tests to stand in for the driver.
const hooks = {
  makeDriver: (uri, auth, config) => neo4j.driver(uri, auth, config),
};

// One driver (with its pool of connections) per target and login, for this
// Studio session.
const drivers = new Map();
const driverKey = (conn) =>
  JSON.stringify([uriFor(conn), authOf(conn), authOf(conn) === 'password' ? userOf(conn) : '', conn.password || '']);

const driverFor = (conn, fresh) => {
  const key = driverKey(conn);
  if (!fresh && drivers.has(key)) return drivers.get(key);
  const driver = hooks.makeDriver(uriFor(conn), authFor(conn), driverConfig());
  if (!fresh) drivers.set(key, driver);
  return driver;
};

const forget = (conn) => {
  const key = driverKey(conn);
  const driver = drivers.get(key);
  drivers.delete(key);
  if (driver) driver.close().catch(() => {});
};

const closeAll = async () => {
  const all = Array.from(drivers.values());
  drivers.clear();
  await Promise.all(all.map((driver) => driver.close().catch(() => {})));
};

const sessionFor = (driver, conn, database, readOnly) =>
  driver.session({
    database: database || undefined,
    defaultAccessMode: readOnly || conn.readOnly ? neo4j.session.READ : neo4j.session.WRITE,
  });

// Runs one query to its end in its own session: { keys, records, summary }.
const runAll = async (driver, conn, database, text, params = {}, readOnly = false) => {
  const session = sessionFor(driver, conn, database, readOnly);
  try {
    const result = await session.run(text, params);
    return result;
  } finally {
    await session.close().catch(() => {});
  }
};

const cancelledError = () => Object.assign(new Error('Query cancelled'), { cancelled: true });

// --------------------------------------------------------------- values

const isInteger = (value) => neo4j.isInt(value);
const intValue = (value) => (value.inSafeRange() ? value.toNumber() : value.toString());
const isTemporal = (value) =>
  neo4j.isDate(value) ||
  neo4j.isDateTime(value) ||
  neo4j.isLocalDateTime(value) ||
  neo4j.isTime(value) ||
  neo4j.isLocalTime(value) ||
  neo4j.isDuration(value);
const isVector = (value) => typeof neo4j.isVector === 'function' && neo4j.isVector(value);
const isUuid = (value) => typeof neo4j.isUUID === 'function' && neo4j.isUUID(value);

const nodeOf = (node) => ({ labels: [...node.labels], properties: plain(node.properties), elementId: node.elementId });
const relationshipOf = (rel) => ({
  type: rel.type,
  properties: plain(rel.properties),
  elementId: rel.elementId,
  startNodeElementId: rel.startNodeElementId,
  endNodeElementId: rel.endNodeElementId,
});

// A value read from Neo4j as plain JSON-able data: integers exact (a number
// in JavaScript's safe range, text outside it), nodes, relationships and
// paths as objects, temporal values as ISO text, points as their text,
// byte arrays as base64.
function plain(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'bigint') return Number.isSafeInteger(Number(value)) ? Number(value) : value.toString();
  if (typeof value === 'number') return Number.isFinite(value) ? value : String(value);
  if (typeof value !== 'object') return value;
  if (isInteger(value)) return intValue(value);
  if (neo4j.isNode(value)) return nodeOf(value);
  if (neo4j.isRelationship(value)) return relationshipOf(value);
  if (neo4j.isUnboundRelationship && neo4j.isUnboundRelationship(value)) {
    return { type: value.type, properties: plain(value.properties), elementId: value.elementId };
  }
  if (neo4j.isPath(value)) {
    return {
      length: value.length,
      nodes: [nodeOf(value.start), ...value.segments.map((segment) => nodeOf(segment.end))],
      relationships: value.segments.map((segment) => relationshipOf(segment.relationship)),
    };
  }
  if (isTemporal(value) || neo4j.isPoint(value) || isUuid(value)) return value.toString();
  if (isVector(value)) return Array.from(value.toTypedArray(), (item) => plain(item));
  if (ArrayBuffer.isView(value)) return Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString('base64');
  if (Array.isArray(value)) return value.map(plain);
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, plain(item)]));
}

// A value as the result grid shows it: nodes, relationships, paths, lists
// and maps as JSON text.
const toCell = (value) => {
  const result = plain(value);
  return result !== null && typeof result === 'object' ? JSON.stringify(result) : result;
};

// The Cypher type name of a value read from Neo4j.
const cypherType = (value) => {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'string') return 'STRING';
  if (typeof value === 'boolean') return 'BOOLEAN';
  if (typeof value === 'number') return 'FLOAT';
  if (typeof value === 'bigint' || isInteger(value)) return 'INTEGER';
  if (neo4j.isNode(value)) return 'NODE';
  if (neo4j.isRelationship(value)) return 'RELATIONSHIP';
  if (neo4j.isPath(value)) return 'PATH';
  if (neo4j.isDate(value)) return 'DATE';
  if (neo4j.isDateTime(value)) return 'ZONED DATETIME';
  if (neo4j.isLocalDateTime(value)) return 'LOCAL DATETIME';
  if (neo4j.isTime(value)) return 'ZONED TIME';
  if (neo4j.isLocalTime(value)) return 'LOCAL TIME';
  if (neo4j.isDuration(value)) return 'DURATION';
  if (neo4j.isPoint(value)) return 'POINT';
  if (isVector(value)) return 'VECTOR';
  if (isUuid(value)) return 'UUID';
  if (ArrayBuffer.isView(value)) return 'BYTES';
  if (Array.isArray(value)) return 'LIST';
  return 'MAP';
};

// The most common type of a column, nulls aside.
const commonType = (counts) => {
  const entries = Object.entries(counts).filter(([type]) => type !== 'NULL');
  if (!entries.length) return counts.NULL ? 'NULL' : 'ANY';
  entries.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return entries[0][0];
};

// Rows as Studio's grid takes them. `names` are the columns in order (a
// Cypher result's keys); `rows` are objects with raw driver values.
const toTable = (names, rows) => {
  const counts = new Map(names.map((name) => [name, {}]));
  rows.forEach((row) =>
    names.forEach((name) => {
      const count = counts.get(name);
      const type = cypherType(row[name]);
      count[type] = (count[type] || 0) + 1;
    }),
  );
  const data = rows.map((row) => Object.fromEntries(names.map((name) => [name, toCell(row[name])])));
  return {
    success: true,
    data,
    fields: names.map((name) => ({ name, type: -1, dataTypeName: commonType(counts.get(name)) })),
    rowCount: data.length,
  };
};

// Objects as rows, their keys as columns in the order they first appear.
const objectsTable = (objects, first = []) => {
  const names = [...first];
  const seen = new Set(names);
  objects.forEach((object) =>
    Object.keys(object).forEach((key) => {
      if (!seen.has(key)) {
        seen.add(key);
        names.push(key);
      }
    }),
  );
  return toTable(names, objects);
};

const oneRow = (object) => objectsTable([object]);

// A result of nodes or relationships (the Data tree's "select rows") with
// their properties as columns.
const flattened = (records) =>
  objectsTable(
    records.map((record) => {
      const value = record.get(0);
      if (neo4j.isNode(value)) return { elementId: value.elementId, ...value.properties };
      if (neo4j.isRelationship(value)) {
        return {
          elementId: value.elementId,
          startNodeElementId: value.startNodeElementId,
          endNodeElementId: value.endNodeElementId,
          ...value.properties,
        };
      }
      return { value };
    }),
  );

const QUERY_TYPES = { r: 'read', rw: 'read-write', w: 'write', s: 'schema' };

// What a statement without RETURN did: its kind and the changes it made.
const summaryRow = (summary) => {
  const row = { queryType: QUERY_TYPES[summary && summary.queryType] || (summary && summary.queryType) || 'unknown' };
  const counters = summary && summary.counters;
  if (counters) {
    Object.entries(counters.updates()).forEach(([key, value]) => {
      if (value) row[key] = neo4j.int(value);
    });
    const system = typeof counters.systemUpdates === 'function' ? counters.systemUpdates() : 0;
    if (system) row.systemUpdates = neo4j.int(system);
  }
  if (Object.keys(row).length === 1) row.changes = neo4j.int(0);
  return oneRow(row);
};

// ------------------------------------------------------------ Cypher text

// The tokens of Cypher text outside strings and comments, each with its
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
    } else if (c === '`') {
      let j = i + 1;
      while (j < n && !(text[j] === '`' && text[j + 1] !== '`')) j += text[j] === '`' ? 2 : 1;
      tokens.push({ kind: 'name', value: text.slice(i + 1, j).replace(/``/g, '`'), start: i, end: Math.min(j + 1, n), depth });
      i = j + 1;
    } else if (c === '(' || c === '[' || c === '{') {
      tokens.push({ kind: 'open', value: c, start: i, end: i + 1, depth });
      depth += 1;
      i += 1;
    } else if (c === ')' || c === ']' || c === '}') {
      depth = Math.max(0, depth - 1);
      tokens.push({ kind: 'close', value: c, start: i, end: i + 1, depth });
      i += 1;
    } else if (/[A-Za-z_]/.test(c)) {
      let j = i;
      while (j < n && /[A-Za-z0-9_]/.test(text[j])) j += 1;
      tokens.push({ kind: 'word', value: text.slice(i, j).toUpperCase(), start: i, end: j, depth });
      i = j;
    } else if (/\s/.test(c)) {
      i += 1;
    } else {
      let j = i;
      if (/[0-9]/.test(c)) while (j + 1 < n && /[0-9A-Za-z_.]/.test(text[j + 1])) j += 1;
      tokens.push({ kind: c === ';' ? 'semi' : 'punct', value: text.slice(i, j + 1), start: i, end: j + 1, depth });
      i = j + 1;
    }
  }
  return tokens;
};

// Neo4j Browser's own commands. A line that starts with one is a statement
// of its own (:use movies), except :auto, which only marks the statement
// after it to run in an auto-commit transaction (every statement here does).
const BROWSER_COMMANDS = ['use', 'param', 'params', 'play', 'help', 'clear', 'server', 'sysinfo', 'schema', 'history', 'config', 'style', 'auto'];

const browserCommandAt = (source, tokens, index) => {
  const token = tokens[index];
  if (token.kind !== 'punct' || token.value !== ':' || token.depth !== 0) return null;
  const lineStart = source.lastIndexOf('\n', token.start - 1) + 1;
  if (source.slice(lineStart, token.start).trim()) return null;
  const word = tokens[index + 1];
  if (!word || word.kind !== 'word' || word.start !== token.end) return null;
  const name = word.value.toLowerCase();
  return BROWSER_COMMANDS.includes(name) ? name : null;
};

// A script as its statements: split on ';' outside strings, comments and
// brackets, and around Neo4j Browser command lines. Empty and comment-only
// parts are left out.
const splitStatements = (text) => {
  const source = String(text || '');
  const tokens = scan(source);
  const statements = [];
  let start = 0;
  let index = 0;
  const push = (end) => {
    const piece = source.slice(start, end).trim();
    if (piece && scan(piece).length) statements.push(piece);
  };
  while (index < tokens.length) {
    const token = tokens[index];
    const command = browserCommandAt(source, tokens, index);
    if (command && command !== 'auto') {
      push(token.start);
      const newline = source.indexOf('\n', token.start);
      const end = newline < 0 ? source.length : newline;
      start = token.start;
      push(end);
      start = end;
      while (index < tokens.length && tokens[index].start < end) index += 1;
    } else if (command === 'auto') {
      push(token.start);
      start = token.start;
      index += 2;
    } else if (token.kind === 'semi' && token.depth === 0) {
      push(token.start);
      start = token.end;
      index += 1;
    } else {
      index += 1;
    }
  }
  push(source.length);
  return statements;
};

// The clause words of a statement at the top level: not inside brackets,
// not a property (n.limit), parameter ($limit) or alias (AS limit).
const topWords = (tokens) =>
  tokens.filter((token, index) => {
    if (token.kind !== 'word' || token.depth !== 0) return false;
    const before = tokens[index - 1];
    if (before && before.kind === 'punct' && (before.value === '.' || before.value === '$') && before.end === token.start) return false;
    if (before && before.kind === 'word' && before.value === 'AS') return false;
    return true;
  });

// Studio's row cap as a LIMIT on a statement that ends in RETURN without one.
// Left alone (and capped as the rows are read) when the statement has no
// top-level RETURN, already limits it, or is a UNION.
const withRowCap = (statement, cap) => {
  if (!cap) return statement;
  const words = topWords(scan(statement)).map((token) => token.value);
  if (words.includes('UNION')) return statement;
  const last = words.lastIndexOf('RETURN');
  if (last < 0 || words.slice(last + 1).includes('LIMIT')) return statement;
  // A trailing line comment would swallow the LIMIT, hence the new line.
  return `${statement.replace(/[\s;]+$/, '')}\nLIMIT ${cap}`;
};

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a SELECT with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// Cypher is not SQL: the wrapper is taken off, the last statement gets a
// LIMIT when it ends in RETURN without one, and the rows read are capped.

const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;

function studioPaging(sql) {
  if (typeof sql !== 'string') return { text: sql, cap: null };
  const match = ROW_CAP_WRAPPER.exec(sql);
  if (!match) return { text: sql, cap: null };
  return { text: match[1].replace(/[\s;]+$/, ''), cap: Number(match[2]) };
}

// --------------------------------------------------- the Data tree's SQL
// Studio's Data tree menu writes SQL for a table (select rows, count rows,
// distinct values, count by value). For a label or relationship type it is
// read here and turned into Cypher; anything else is sent as typed.

const IDENT = '(?:`(?:[^`]|``)+`|"(?:[^"]|"")+"|[A-Za-z_][A-Za-z0-9_]*)';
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
const quote = (name) => `\`${String(name).replace(/`/g, '``')}\``;
const COUNT_STAR = /^COUNT\(\*\)\s+AS\s+total_rows$/i;

const fromTreeSql = (statement) => {
  const match = TREE_SELECT.exec(String(statement).trim());
  if (!match) return null;
  const [, distinct, list, schemaText, nameText, groupBy, limitText] = match;
  const schema = unquote(schemaText).toLowerCase();
  if (schema !== NODES && schema !== RELATIONSHIPS) return null;
  const name = unquote(nameText);
  const v = schema === NODES ? 'n' : 'r';
  const pattern = schema === NODES ? `MATCH (n:${quote(name)})` : `MATCH ()-[r:${quote(name)}]->()`;
  const limit = limitText ? ` LIMIT ${Number(limitText)}` : '';
  const items = list
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  const property = (text) => {
    if (!new RegExp(`^${IDENT}$`).test(text)) return null;
    const key = unquote(text);
    return `${v}.${quote(key)} AS ${quote(key)}`;
  };
  if (items.length === 1 && items[0] === '*' && !distinct && !groupBy) {
    return { cypher: `${pattern}\nRETURN ${v}${limit}`, flatten: true };
  }
  if (items.length === 1 && COUNT_STAR.test(items[0]) && !distinct && !groupBy) {
    return { cypher: `${pattern}\nRETURN count(*) AS total_rows` };
  }
  if (groupBy && items.length === 2 && COUNT_STAR.test(items[1]) && !distinct) {
    const column = property(items[0]);
    if (!column) return null;
    return { cypher: `${pattern}\nRETURN ${column}, count(*) AS total_rows\nORDER BY total_rows DESC${limit}` };
  }
  if (groupBy) return null;
  const columns = items.map(property);
  if (columns.some((column) => !column)) return null;
  return { cypher: `${pattern}\nRETURN ${distinct ? 'DISTINCT ' : ''}${columns.join(', ')}${limit}` };
};

// ------------------------------------------------------------ statements

const messageOf = (error, conn) => {
  if (!error) return 'Unknown error';
  const text = error.message || String(error);
  const code = error.code || '';
  const all = `${text} ${(error.cause && error.cause.message) || ''} ${(error.cause && error.cause.code) || ''}`;
  if (/Security\.Unauthorized|AuthenticationRateLimit/.test(code) || /authentication failure|unauthorized due to authentication/i.test(text)) {
    return `Neo4j refused the sign-in: ${text}`;
  }
  if (/DatabaseNotFound/.test(code)) return `${text} (pick one with "List databases", or leave Database empty for the server's default)`;
  if (/ENOTFOUND|EAI_AGAIN/.test(all)) return `The host was not found: ${targetText(conn || {})} (${text})`;
  if (/ECONNREFUSED/.test(all)) {
    return `Nothing answers at ${targetText(conn || {})}. Is Neo4j running, and is this its Bolt port (7687 by default)?`;
  }
  if (/Could not perform discovery|No routing servers available|routing table/i.test(text) && !/bolt/i.test(uriFor(conn || {}).split(':')[0])) {
    return `${text} (a single server that does not route, such as Memgraph: use Direct connection, or a bolt:// URI)`;
  }
  if (code === 'ServiceUnavailable' && /encryption|SSL|TLS|certificate|EPROTO|wrong version/i.test(all)) {
    return `${text} (check the encryption setting: Neo4j's own Docker image and Memgraph listen without TLS; AuraDB needs neo4j+s://)`;
  }
  return text;
};

// ----------------------------------------------------- what Studio calls

const validate = async (conn) => {
  const uri = uriOf(conn);
  if (uri) {
    if (!URI_PATTERN.test(uri)) {
      throw new Error(`The connection URI must start with ${SCHEMES.map((scheme) => `${scheme}://`).join(', ')} and name a host`);
    }
  } else {
    const host = trimmed(conn.host);
    if (!host) throw new Error('Host is required (or a connection URI)');
    if (/^[a-z+]+:\/\//i.test(host) || host.includes('/')) {
      throw new Error('Enter a host name only, without a scheme or a path, or put a full neo4j:// or bolt:// URI under Connection URI');
    }
    if (conn.port !== undefined && conn.port !== '' && conn.port !== null) {
      const port = Number(conn.port);
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Port must be a number between 1 and 65535');
    }
  }
  if (authOf(conn) === 'password' && !conn.password) throw new Error('Password is required');
};

// Connects afresh, so new settings are really tried.
const test = async (conn) => {
  await validate(conn);
  const driver = driverFor(conn, true);
  try {
    const result = await runAll(driver, conn, databaseOf(conn), 'RETURN 1 AS ok', {}, true);
    const value = result.records.length ? result.records[0].get('ok') : null;
    return Boolean(value !== null && Number(isInteger(value) ? value.toNumber() : value) === 1);
  } catch (error) {
    throw new Error(messageOf(error, conn));
  } finally {
    driver.close().catch(() => {});
  }
};

// Ends the server transactions that carry `id` in their metadata: SHOW
// TRANSACTIONS and TERMINATE TRANSACTIONS (Neo4j 4.3 and later, Community
// too: a user sees and ends their own), or Memgraph's spelling of the same.
// Best effort: a few tries, as the transaction may not be listed yet.
const terminateById = async (driver, conn, database, id) => {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const listed = await runAll(
        driver,
        conn,
        database,
        'SHOW TRANSACTIONS YIELD transactionId, metaData WHERE metaData.studioQueryId = $id RETURN transactionId',
        { id },
      );
      const ids = listed.records.map((record) => record.get('transactionId'));
      if (ids.length) {
        // eslint-disable-next-line no-await-in-loop
        await runAll(driver, conn, database, 'TERMINATE TRANSACTIONS $ids', { ids });
        return ids.length;
      }
    } catch (error) {
      // Memgraph: SHOW TRANSACTIONS lists transaction_id and metadata.
      try {
        // eslint-disable-next-line no-await-in-loop
        const listed = await runAll(driver, conn, database, 'SHOW TRANSACTIONS');
        const ids = listed.records
          .filter((record) => {
            const metadata = record.has('metadata') ? record.get('metadata') : null;
            return metadata && metadata.studioQueryId === id;
          })
          .map((record) => String(record.get('transaction_id')));
        if (ids.length) {
          // eslint-disable-next-line no-await-in-loop
          await runAll(driver, conn, database, `TERMINATE TRANSACTIONS ${ids.map((item) => JSON.stringify(item)).join(', ')}`);
          return ids.length;
        }
      } catch {
        return 0;
      }
    }
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return 0;
};

// Runs one statement in `state.session`. Returns a Studio result.
const runStatement = async (statement, state, isLast) => {
  const auto = /^:auto\b\s*([\s\S]*)$/i.exec(statement);
  if (auto) return runStatement(auto[1], state, isLast);
  const command = /^:\s*([A-Za-z]+)\s*([\s\S]*)$/.exec(statement);
  if (command) {
    const [, name, rest] = command;
    if (name.toLowerCase() === 'use') {
      const database = unquote(rest.trim().replace(/;$/, '').trim());
      if (!database) throw new Error(':use needs a database name');
      await state.useDatabase(database);
      return oneRow({ database });
    }
    throw new Error(`:${name} is a Neo4j Browser command and does not run here; the editor runs Cypher (and :use <database>)`);
  }
  const tree = fromTreeSql(statement);
  const text = tree ? tree.cypher : isLast ? withRowCap(statement, state.cap) : statement;
  const most = Math.min(state.cap || MAX_ROWS, MAX_ROWS);
  const result = state.session.run(text, {}, { metadata: { app: APP_NAME, studioQueryId: state.id } });
  const records = [];
  let summary = null;
  const iterator = result[Symbol.asyncIterator]();
  for (;;) {
    // eslint-disable-next-line no-await-in-loop
    const next = await iterator.next();
    if (next.done) {
      summary = next.value;
      break;
    }
    records.push(next.value);
    if (records.length >= most) {
      // Enough rows: the rest are discarded on the server.
      // eslint-disable-next-line no-await-in-loop
      summary = (await iterator.return()).value;
      break;
    }
  }
  const keys = await result.keys();
  if (!keys.length) return summaryRow(summary);
  if (tree && tree.flatten) return flattened(records);
  return toTable(
    keys,
    records.map((record) => Object.fromEntries(keys.map((key) => [key, record.get(key)]))),
  );
};

const query = async (conn, studioSql, ctx) => {
  const { text, cap } = studioPaging(studioSql);
  const statements = splitStatements(text);
  if (!statements.length) return { success: true, data: [], fields: [], rowCount: 0 };
  const control = { cancelled: false };
  const state = {
    id: `rosetta-studio-${crypto.randomUUID()}`,
    cap,
    database: databaseOf(conn),
    session: null,
    driver: null,
  };
  state.useDatabase = async (database) => {
    if (state.session) await state.session.close().catch(() => {});
    state.database = database;
    state.session = sessionFor(state.driver, conn, database);
  };
  // Stop answers at once; the server transaction is ended with TERMINATE
  // TRANSACTIONS, and the session is closed.
  let stop;
  const stopped = new Promise((_resolve, reject) => {
    stop = () => reject(cancelledError());
  });
  stopped.catch(() => {});
  if (ctx && ctx.onCancelable) {
    ctx.onCancelable(async () => {
      control.cancelled = true;
      stop();
      if (state.driver) await terminateById(state.driver, conn, state.database, state.id);
      if (state.session) state.session.close().catch(() => {});
    });
  }
  try {
    state.driver = driverFor(conn, false);
    state.session = sessionFor(state.driver, conn, state.database);
    let result = null;
    for (let index = 0; index < statements.length; index += 1) {
      if (control.cancelled) throw cancelledError();
      // eslint-disable-next-line no-await-in-loop
      result = await Promise.race([runStatement(statements[index], state, index === statements.length - 1), stopped]);
    }
    return result;
  } catch (error) {
    if (!control.cancelled && error && /ServiceUnavailable|SessionExpired/.test(error.code || '')) forget(conn);
    let message = control.cancelled || (error && error.cancelled) ? 'Query cancelled' : messageOf(error, conn);
    if (!control.cancelled && /SyntaxError/.test((error && error.code) || '') && /^\s*SELECT\b/i.test(text)) {
      message = `Neo4j runs Cypher, not SQL (MATCH (n:Label) RETURN n LIMIT 10). ${message}`;
    }
    return { success: false, error: message };
  } finally {
    if (state.session && !control.cancelled) state.session.close().catch(() => {});
  }
};

// Studio's type names for the property types db.schema.*TypeProperties()
// reports (String, Long, DateTime, StringArray...).
const PROPERTY_TYPES = {
  String: 'STRING',
  Long: 'INTEGER',
  Integer: 'INTEGER',
  Int: 'INTEGER',
  Short: 'INTEGER',
  Byte: 'INTEGER',
  Double: 'FLOAT',
  Float: 'FLOAT',
  Boolean: 'BOOLEAN',
  Date: 'DATE',
  DateTime: 'ZONED DATETIME',
  LocalDateTime: 'LOCAL DATETIME',
  Time: 'ZONED TIME',
  LocalTime: 'LOCAL TIME',
  Duration: 'DURATION',
  Point: 'POINT',
  ByteArray: 'BYTES',
  Char: 'STRING',
  Bool: 'BOOLEAN',
  ZonedDateTime: 'ZONED DATETIME',
  Point2d: 'POINT',
  Point3d: 'POINT',
  Map: 'MAP',
  List: 'LIST',
  Any: 'ANY',
};
const propertyTypeName = (types) => {
  const names = (types || []).map((type) => {
    const text = String(type);
    if (PROPERTY_TYPES[text]) return PROPERTY_TYPES[text];
    const list = /^(.+)Array$/.exec(text);
    if (list) return `LIST<${PROPERTY_TYPES[list[1]] || list[1].toUpperCase()}>`;
    // Memgraph: List[Any], Map[Any].
    const nested = /^(List|Map)\[(.*)\]$/.exec(text);
    if (nested) {
      const inner = nested[2] === 'Any' || !nested[2] ? '' : `<${propertyTypeName([nested[2]])}>`;
      return `${nested[1].toUpperCase()}${nested[1] === 'List' ? inner : ''}`;
    }
    // Neo4j 5.x spells them the Cypher way already (STRING, INTEGER, LIST<STRING NOT NULL>...).
    return text.replace(/ NOT NULL/g, '');
  });
  const unique = Array.from(new Set(names));
  return unique.length ? unique.join(' | ') : 'ANY';
};

const column = (name, typeName, index, { key = false, nullable = true } = {}) => ({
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
  foreignKeys: [],
});

// Property keys and their types from Neo4j's schema procedures:
// Map<name, { props: Map<prop, { types:Set, mandatoryIn }>, combos }>.
const fromSchemaProcedures = async (driver, conn, database) => {
  const nodes = new Map();
  const rels = new Map();
  const entry = (map, name) => {
    if (!map.has(name)) map.set(name, { props: new Map(), combos: 0 });
    return map.get(name);
  };
  const add = (item, prop, types, mandatory) => {
    if (prop === null || prop === undefined) return;
    if (!item.props.has(prop)) item.props.set(prop, { types: new Set(), mandatoryIn: 0, seenIn: 0 });
    const info = item.props.get(prop);
    (types || []).forEach((type) => info.types.add(String(type)));
    info.seenIn += 1;
    if (mandatory) info.mandatoryIn += 1;
  };
  const nodeRows = await runAll(
    driver,
    conn,
    database,
    'CALL db.schema.nodeTypeProperties() YIELD nodeType, nodeLabels, propertyName, propertyTypes, mandatory RETURN nodeType, nodeLabels, propertyName, propertyTypes, mandatory',
    {},
    true,
  );
  // A node type is one combination of labels; a label's property is
  // mandatory when every combination with that label has it on every node.
  const combosOf = new Map();
  nodeRows.records.forEach((record) => {
    const labels = record.get('nodeLabels') || [];
    labels.forEach((label) => {
      const item = entry(nodes, label);
      if (!combosOf.has(label)) combosOf.set(label, new Set());
      combosOf.get(label).add(record.get('nodeType'));
      add(item, record.get('propertyName'), record.get('propertyTypes'), record.get('mandatory'));
    });
  });
  combosOf.forEach((combos, label) => {
    nodes.get(label).combos = combos.size;
  });
  const relRows = await runAll(
    driver,
    conn,
    database,
    'CALL db.schema.relTypeProperties() YIELD relType, propertyName, propertyTypes, mandatory RETURN relType, propertyName, propertyTypes, mandatory',
    {},
    true,
  );
  relRows.records.forEach((record) => {
    const name = unquote(String(record.get('relType') || '').replace(/^:/, ''));
    const item = entry(rels, name);
    item.combos = 1;
    add(item, record.get('propertyName'), record.get('propertyTypes'), record.get('mandatory'));
  });
  const toColumns = (item) =>
    Array.from(item.props.entries()).map(([name, info]) => ({
      name,
      typeName: propertyTypeName(Array.from(info.types)),
      nullable: !(info.mandatoryIn >= item.combos && info.seenIn >= item.combos),
    }));
  return {
    nodes: new Map(Array.from(nodes.entries()).map(([name, item]) => [name, toColumns(item)])),
    rels: new Map(Array.from(rels.entries()).map(([name, item]) => [name, toColumns(item)])),
  };
};

// Without the schema procedures (Memgraph, or a user that may not call
// them): labels and types from the data, property keys from a sample.
const sampleColumns = (records) => {
  const order = [];
  const stats = new Map();
  records.forEach((record) => {
    const properties = record.get(0).properties || {};
    Object.entries(properties).forEach(([key, value]) => {
      if (!stats.has(key)) {
        stats.set(key, { seen: 0, types: {} });
        order.push(key);
      }
      const info = stats.get(key);
      info.seen += 1;
      const type = cypherType(value);
      info.types[type] = (info.types[type] || 0) + 1;
    });
  });
  return order.map((name) => ({
    name,
    typeName: commonType(stats.get(name).types),
    nullable: stats.get(name).seen < records.length,
  }));
};

const fromSamples = async (driver, conn, database) => {
  const names = async (procedure, fallback, key) => {
    try {
      return (await runAll(driver, conn, database, procedure, {}, true)).records.map((record) => record.get(key));
    } catch {
      return (await runAll(driver, conn, database, fallback, {}, true)).records.map((record) => record.get(key));
    }
  };
  const labels = await names('CALL db.labels() YIELD label RETURN label', 'MATCH (n) UNWIND labels(n) AS label RETURN DISTINCT label', 'label');
  const types = await names(
    'CALL db.relationshipTypes() YIELD relationshipType RETURN relationshipType AS type',
    'MATCH ()-[r]->() RETURN DISTINCT type(r) AS type',
    'type',
  );
  const nodes = new Map();
  const rels = new Map();
  for (const label of labels) {
    // eslint-disable-next-line no-await-in-loop
    const sample = await runAll(driver, conn, database, `MATCH (n:${quote(label)}) RETURN n LIMIT ${SAMPLE_SIZE}`, {}, true);
    nodes.set(label, sampleColumns(sample.records));
  }
  for (const type of types) {
    // eslint-disable-next-line no-await-in-loop
    const sample = await runAll(driver, conn, database, `MATCH ()-[r:${quote(type)}]->() RETURN r LIMIT ${SAMPLE_SIZE}`, {}, true);
    rels.set(type, sampleColumns(sample.records));
  }
  return { nodes, rels };
};

// Properties under a key or uniqueness constraint, as "label.property".
const keyProperties = async (driver, conn, database) => {
  const keys = new Set();
  try {
    const result = await runAll(driver, conn, database, 'SHOW CONSTRAINTS YIELD type, labelsOrTypes, properties RETURN type, labelsOrTypes, properties', {}, true);
    result.records.forEach((record) => {
      if (!/KEY|UNIQUE/i.test(String(record.get('type')))) return;
      const properties = record.get('properties') || [];
      if (properties.length !== 1) return;
      (record.get('labelsOrTypes') || []).forEach((name) => keys.add(`${name}.${properties[0]}`));
    });
  } catch {
    // An older server or Memgraph: no keys shown.
  }
  return keys;
};

// How many nodes have a label, or relationships a type (Neo4j answers these
// from its count store). Not counted past MAX_COUNTED labels and types.
const countOf = async (driver, conn, database, cypher) => {
  try {
    const result = await runAll(driver, conn, database, cypher, {}, true);
    return intValue(result.records[0].get(0));
  } catch {
    return undefined;
  }
};

// The Data tree: node labels as tables in the schema "nodes", relationship
// types as tables in the schema "relationships", their property keys as
// columns, with counts.
const extractSchema = async (conn) => {
  try {
    const driver = driverFor(conn, false);
    const database = databaseOf(conn);
    let found;
    try {
      found = await fromSchemaProcedures(driver, conn, database);
    } catch {
      found = await fromSamples(driver, conn, database);
    }
    const keys = await keyProperties(driver, conn, database);
    const tables = [];
    const make = async (schema, name, columns, count) => {
      const table = {
        name,
        type: 'TABLE',
        schema,
        columns: columns
          .slice()
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((item, index) => {
            const key = keys.has(`${name}.${item.name}`);
            return column(item.name, item.typeName, index, { key, nullable: key ? false : item.nullable });
          }),
      };
      if (tables.length < MAX_COUNTED) {
        const rows = await countOf(driver, conn, database, count);
        if (rows !== undefined) table.rowCount = rows;
      }
      tables.push(table);
    };
    for (const [label, columns] of Array.from(found.nodes.entries()).sort((a, b) => a[0].localeCompare(b[0]))) {
      // eslint-disable-next-line no-await-in-loop
      await make(NODES, label, columns, `MATCH (n:${quote(label)}) RETURN count(n)`);
    }
    for (const [type, columns] of Array.from(found.rels.entries()).sort((a, b) => a[0].localeCompare(b[0]))) {
      // eslint-disable-next-line no-await-in-loop
      await make(RELATIONSHIPS, type, columns, `MATCH ()-[r:${quote(type)}]->() RETURN count(r)`);
    }
    return { tables };
  } catch (error) {
    throw new Error(messageOf(error, conn));
  }
};

// The databases, for the form's database picker (system left out).
const listDatabases = async (conn) => {
  await validate(conn);
  const driver = driverFor(conn, true);
  try {
    let names;
    try {
      const result = await runAll(driver, conn, 'system', 'SHOW DATABASES YIELD name RETURN DISTINCT name', {}, true);
      names = result.records.map((record) => record.get('name'));
    } catch (error) {
      // Memgraph: SHOW DATABASES without the system database.
      try {
        const result = await runAll(driver, conn, '', 'SHOW DATABASES', {}, true);
        names = result.records.map((record) => String(record.get(0)));
      } catch {
        throw error;
      }
    }
    return Array.from(new Set(names.filter((name) => name && name !== 'system'))).sort();
  } catch (error) {
    throw new Error(messageOf(error, conn));
  } finally {
    driver.close().catch(() => {});
  }
};

const sameTarget = (a, b) =>
  uriFor(a).toLowerCase() === uriFor(b).toLowerCase() && databaseOf(a) === databaseOf(b);

const nameHint = (conn) => databaseOf(conn) || hostOf(conn) || uriHost(uriOf(conn)).split(':')[0] || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to Neo4j, a graph database; queries are Cypher, NOT SQL. ' +
  'Several statements may be separated by semicolons; they run in order and the last one\'s result is shown. ' +
  'Read: MATCH (p:Person)-[r:ACTED_IN]->(m:Movie) WHERE m.released >= 2000 RETURN p.name AS actor, m.title AS movie ORDER BY movie LIMIT 25. ' +
  'Aggregate: MATCH (p:Person)-[:ACTED_IN]->(m) RETURN p.name, count(m) AS movies ORDER BY movies DESC LIMIT 10 (grouping is implicit). ' +
  'Optional matches: OPTIONAL MATCH; paths: MATCH p = shortestPath((a:Person {name: "A"})-[*..6]-(b:Person {name: "B"})) RETURN p. ' +
  'Write: CREATE (n:Label {key: "value"}), MERGE, SET n.prop = 1, DETACH DELETE n. Schema: SHOW INDEXES, SHOW CONSTRAINTS, CALL db.labels(), CALL db.relationshipTypes(), CALL db.schema.visualization(). ' +
  'Return properties (RETURN n.name, n.age) for tabular results; RETURN n gives each node as JSON text {"labels","properties","elementId"}; relationships and paths are JSON text too. ' +
  'Names with spaces or odd characters are quoted with backticks: MATCH (n:`My Label`) RETURN n.`first name`. Strings use single or double quotes; parameters are not available, so write literal values. ' +
  'The Data tree shows node labels as tables in the schema "nodes" and relationship types as tables in the schema "relationships"; their columns are property keys (not every node has every property). ' +
  'There is no SQL, no FROM and no JOIN: connect nodes with patterns instead. Always add LIMIT to exploratory queries.';

exports.activate = (api) => {
  // From here on Studio can save, test and query Neo4j connections and show
  // their labels and relationship types. Neo4j has no dbt adapter and no
  // Rosetta support, so there is no dbt profile and no JDBC URL. Removed
  // again when the extension is disabled.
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
      closeAll();
    },
    integrations: {},
  });
  // The form's database picker. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('neo4j:list-databases', async (_event, conn) => {
    try {
      return { ok: true, items: await listDatabases(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('Neo4j connections are available');
};

exports.deactivate = () => closeAll();

// For the extension's own tests.
exports.internals = {
  descriptor,
  validate,
  test,
  query,
  extractSchema,
  listDatabases,
  studioPaging,
  splitStatements,
  withRowCap,
  fromTreeSql,
  scan,
  uriFor,
  authFor,
  plain,
  toCell,
  cypherType,
  toTable,
  summaryRow,
  propertyTypeName,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  terminateById,
  hooks,
  drivers,
  closeAll,
  neo4j,
};
