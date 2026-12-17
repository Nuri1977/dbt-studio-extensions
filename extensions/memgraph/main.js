// Main-process half of the Memgraph extension: how Studio reaches Memgraph
// (the Docker image, a self-hosted server, an HA cluster through its
// coordinators, or Memgraph Cloud) over Bolt.
//
// Queries are Memgraph's Cypher, sent as typed: several statements separated
// by ';' run one after another in one session, and the last one's result is
// shown. They run with the official Neo4j JavaScript driver (neo4j-driver),
// which speaks Bolt to Memgraph; it is bundled in vendor/neo4j-driver.js so
// the extension installs without npm install.
//
// What is Memgraph's own here: Test Connection asks SHOW VERSION and SHOW
// STORAGE INFO (and refuses a server that is not Memgraph), the form's
// Server info line shows the version, storage mode, isolation level,
// replication role and memory; the Data tree reads SHOW SCHEMA INFO when the
// server has it on, and lists label and edge-type indexes (SHOW INDEX INFO),
// constraints (SHOW CONSTRAINT INFO), triggers (SHOW TRIGGERS) and streams
// (SHOW STREAMS); Stop ends the query with SHOW TRANSACTIONS and TERMINATE
// TRANSACTIONS and drops the request.
//
// A saved connection looks like:
//   { type: 'memgraph', name, connectionString, host, port, ssl,
//     trustServerCertificate, authType, username, password, database }
//
// With a connection URI (bolt://, bolt+s://, bolt+ssc://, or neo4j://,
// neo4j+s://, neo4j+ssc:// for an HA cluster's coordinators, which route),
// it names the server and the encryption, and host, port and the TLS boxes
// are not used. Without one, the URI is bolt://host:port; ssl adds +s, and
// trustServerCertificate +ssc. authType is one of:
//   none       no sign-in (Memgraph's default: no users exist yet)
//   password   user name and password
//
// Memgraph is not relational: there is no dbt adapter, and the Rosetta CLI
// has no Memgraph support, so the extension offers neither.

const crypto = require('node:crypto');
const neo4j = require('./vendor/neo4j-driver.js');

const AUTH_TYPES = ['none', 'password'];
const DEFAULT_PORT = 7687;
const DEFAULT_DATABASE = 'memgraph';
const MAX_ROWS = 10000;
const SAMPLE_SIZE = 100;
const MAX_COUNTED = 200;
const CONNECT_TIMEOUT_MS = 10000;
const APP_NAME = 'rosetta-dbt-studio';
const SCHEMES = ['bolt', 'bolt+s', 'bolt+ssc', 'neo4j', 'neo4j+s', 'neo4j+ssc'];
const NODES = 'nodes';
const RELATIONSHIPS = 'relationships';
const INDEXES = 'indexes';
const CONSTRAINTS = 'constraints';
const TRIGGERS = 'triggers';
const STREAMS = 'streams';
const META_SCHEMAS = [INDEXES, CONSTRAINTS, TRIGGERS, STREAMS];

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'memgraph',
  displayName: 'Memgraph',
  aliases: ['memgraph-cloud', 'memgraph-mage', 'mage'],
  // No dbt adapter exists for Memgraph.
  capabilities: { dbt: false },
  // Labels, edge types and property keys are case sensitive and quoted with
  // backticks in Cypher; a row cap is a LIMIT.
  sql: { rules: { quote: 'backtick', folding: 'none', limit: 'limit' } },
};

const trimmed = (value) => (value == null ? '' : String(value).trim());
const authOf = (conn) => (AUTH_TYPES.includes(conn.authType) ? conn.authType : 'none');
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const uriOf = (conn) => trimmed(conn.connectionString);
const databaseOf = (conn) => trimmed(conn.database);
const userOf = (conn) => trimmed(conn.username);

const URI_PATTERN = /^(bolt|bolt\+s|bolt\+ssc|neo4j|neo4j\+s|neo4j\+ssc):\/\/(?:[^@/?#]*@)?([^/?#]+)/i;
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

// The URI the driver gets: bolt:// (one server) unless a URI says otherwise.
const uriFor = (conn) => {
  const uri = uriOf(conn);
  if (uri) return uri.replace(/^([a-z0-9+]+:\/\/)[^@/?#]*@/i, '$1');
  const scheme = `bolt${conn.ssl ? (conn.trustServerCertificate ? '+ssc' : '+s') : ''}`;
  return `${scheme}://${hostPort(conn)}`;
};

const authFor = (conn) =>
  authOf(conn) === 'password' ? neo4j.auth.basic(userOf(conn), conn.password == null ? '' : String(conn.password)) : undefined;

const driverConfig = () => ({
  userAgent: `${APP_NAME}/memgraph-extension`,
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

// The database goes to the session (Memgraph's multi-tenancy); empty means
// the server's default, memgraph.
const sessionFor = (driver, database) => driver.session({ database: database || undefined });

// Runs one query to its end in its own session: { records, summary }.
const runAll = async (driver, database, text, params = {}) => {
  const session = sessionFor(driver, database);
  try {
    return await session.run(text, params);
  } finally {
    await session.close().catch(() => {});
  }
};

const cancelledError = () => Object.assign(new Error('Query cancelled'), { cancelled: true });

// --------------------------------------------------------------- values

const isInteger = (value) => neo4j.isInt(value);
const intValue = (value) => (value.inSafeRange() ? value.toNumber() : value.toString());
const numberOf = (value) => (isInteger(value) ? intValue(value) : value);
const isTemporal = (value) =>
  neo4j.isDate(value) ||
  neo4j.isDateTime(value) ||
  neo4j.isLocalDateTime(value) ||
  neo4j.isTime(value) ||
  neo4j.isLocalTime(value) ||
  neo4j.isDuration(value);

const nodeOf = (node) => ({ labels: [...node.labels], properties: plain(node.properties), elementId: node.elementId });
const relationshipOf = (rel) => ({
  type: rel.type,
  properties: plain(rel.properties),
  elementId: rel.elementId,
  startNodeElementId: rel.startNodeElementId,
  endNodeElementId: rel.endNodeElementId,
});

// A value read from Memgraph as plain JSON-able data: integers exact (a
// number in JavaScript's safe range, text outside it), nodes, edges and
// paths as objects, temporal values as ISO text, points as their text.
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
  if (isTemporal(value) || neo4j.isPoint(value)) return value.toString();
  if (ArrayBuffer.isView(value)) return Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString('base64');
  if (Array.isArray(value)) return value.map(plain);
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, plain(item)]));
}

// A value as the result grid shows it: nodes, edges, paths, lists and maps
// as JSON text.
const toCell = (value) => {
  const result = plain(value);
  return result !== null && typeof result === 'object' ? JSON.stringify(result) : result;
};

// The Cypher type name of a value read from Memgraph.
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

// Nodes or edges as rows with their properties as columns: the Data tree's
// "select rows", and any result whose every column is a node or an edge
// of one kind is shown this way too (see flattenable).
const flatRow = (value) => {
  if (neo4j.isNode(value)) return { _id: value.elementId, _labels: value.labels.join(':'), ...value.properties };
  if (neo4j.isRelationship(value)) {
    return {
      _id: value.elementId,
      _type: value.type,
      _start: value.startNodeElementId,
      _end: value.endNodeElementId,
      ...value.properties,
    };
  }
  return { value };
};
const flattened = (records) => objectsTable(records.map((record) => flatRow(record.get(0))));

// A one-column result whose every value is a node (or every value an edge)
// is flattened to their properties, so MATCH (a:Airport) RETURN a reads as a
// table. Several columns, or mixed values, stay JSON.
const flattenable = (keys, records) => {
  if (keys.length !== 1 || !records.length) return false;
  const values = records.map((record) => record.get(0));
  return values.every((value) => neo4j.isNode(value)) || values.every((value) => neo4j.isRelationship(value));
};

const COUNTER_NAMES = [
  'nodesCreated',
  'nodesDeleted',
  'relationshipsCreated',
  'relationshipsDeleted',
  'propertiesSet',
  'labelsAdded',
  'labelsRemoved',
  'indexesAdded',
  'indexesRemoved',
  'constraintsAdded',
  'constraintsRemoved',
];

// What a statement without RETURN did: the changes it made (Memgraph marks
// every statement read-write, so only the counts are shown).
const summaryRow = (summary) => {
  const row = {};
  const counters = summary && summary.counters;
  if (counters) {
    const updates = counters.updates();
    COUNTER_NAMES.forEach((key) => {
      if (updates[key]) row[key] = neo4j.int(updates[key]);
    });
  }
  if (!Object.keys(row).length) row.changes = neo4j.int(0);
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

// A script as its statements: split on ';' outside strings, comments and
// brackets. Empty and comment-only parts are left out. (A trigger body
// written after EXECUTE is one statement up to the next ';', as in mgconsole.)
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
  return `${statement.replace(/[\s;]+$/, '')}\nLIMIT ${cap}`;
};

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
// distinct values, count by value). For a label or edge type it is turned
// into Cypher; for an index, constraint, trigger or stream it shows that
// item's row of the matching SHOW ... INFO listing. Anything else is sent as
// typed.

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

const META_LISTINGS = {
  [INDEXES]: 'SHOW INDEX INFO',
  [CONSTRAINTS]: 'SHOW CONSTRAINT INFO',
  [TRIGGERS]: 'SHOW TRIGGERS',
  [STREAMS]: 'SHOW STREAMS',
};

const fromTreeSql = (statement) => {
  const match = TREE_SELECT.exec(String(statement).trim());
  if (!match) return null;
  const [, distinct, list, schemaText, nameText, groupBy, limitText] = match;
  const schema = unquote(schemaText).toLowerCase();
  const name = unquote(nameText);
  if (META_SCHEMAS.includes(schema)) return { cypher: META_LISTINGS[schema], meta: { schema, name } };
  if (schema !== NODES && schema !== RELATIONSHIPS) return null;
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
  if (columns.some((item) => !item)) return null;
  return { cypher: `${pattern}\nRETURN ${distinct ? 'DISTINCT ' : ''}${columns.join(', ')}${limit}` };
};

// ------------------------------------------------- indexes, constraints...

const listOf = (value) => {
  if (value === null || value === undefined || value === '') return [];
  return Array.isArray(value) ? value.map(String) : [String(value)];
};

// The Data tree's name of an index, constraint, trigger or stream, from its
// row of SHOW INDEX INFO / SHOW CONSTRAINT INFO / SHOW TRIGGERS / SHOW
// STREAMS. Edge-type indexes are written as an edge: [:FLIGHT](flight_no).
const indexName = (row) => {
  const kind = String(row['index type'] || '');
  const on = String(row.label || '');
  const props = listOf(row.property);
  const target = /^edge/i.test(kind) ? `[:${on}]` : on ? `:${on}` : '(all)';
  return `${target}${props.length ? `(${props.join(', ')})` : ''}${/^(label|edge-type)(\+propert(y|ies))?$/i.test(kind) ? '' : ` ${kind}`}`;
};
const constraintName = (row) =>
  `:${row.label}(${listOf(row.properties).join(', ')}) ${String(row['constraint type'] || '').toUpperCase()}${row.data_type ? ` ${row.data_type}` : ''}`;
const triggerName = (row) => String(row['trigger name']);
const streamName = (row) => String(row.name);

const META_NAMES = { [INDEXES]: indexName, [CONSTRAINTS]: constraintName, [TRIGGERS]: triggerName, [STREAMS]: streamName };

// ------------------------------------------------------------ statements

// Memgraph's parser lists every token it would have taken; that list is
// cut, the position is kept.
const shortened = (text) => text.replace(/ expecting \{[^}]{120,}\}/, ' expecting a Cypher clause or expression');

const messageOf = (error, conn) => {
  if (!error) return 'Unknown error';
  const text = shortened(error.message || String(error));
  const code = error.code || '';
  const all = `${text} ${(error.cause && error.cause.message) || ''} ${(error.cause && error.cause.code) || ''}`;
  if (/Security\.Unauthorized|AuthenticationRateLimit/.test(code) || /authentication fail|unauthorized|Authentication failure/i.test(text)) {
    return `Memgraph refused the sign-in: ${text}`;
  }
  if (/unknown database/i.test(text)) return `${text} (pick one with "List databases", or leave Database empty for memgraph)`;
  if (/ENOTFOUND|EAI_AGAIN/.test(all)) return `The host was not found: ${targetText(conn || {})} (${text})`;
  if (/ECONNREFUSED/.test(all)) {
    return `Nothing answers at ${targetText(conn || {})}. Is Memgraph running, and is this its Bolt port (7687 by default)?`;
  }
  if (/Could not perform discovery|No routing servers available|routing table/i.test(text)) {
    return `${text} (a neo4j:// URI routes through an HA cluster's coordinators; a single server needs bolt://)`;
  }
  if (/wrong version number|EPROTO|packet length too long/i.test(all)) {
    return `Memgraph at ${targetText(conn || {})} does not speak TLS on this port: turn off "Use encryption", or use bolt:// (it listens without TLS unless started with --bolt-cert-file and --bolt-key-file)`;
  }
  if (/self[- ]signed|unable to verify|certificate is not trusted|CERT_/i.test(all)) {
    const reason = /Socket responded with: (\S+)/.exec(all) || /\b([A-Z_]*CERT[A-Z_]*)\b/.exec(all);
    return `The server's certificate is not trusted${reason ? ` (${reason[1]})` : ''}: tick "Trust the server certificate" for a self-signed one, or use bolt+ssc://`;
  }
  if (/Connection was closed by server/i.test(text) && !/\+s/.test(uriFor(conn || {}))) {
    return `${text} (the server may require TLS: turn on "Use encryption", or use bolt+s://)`;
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
      throw new Error('Enter a host name only, without a scheme or a path, or put a full bolt:// URI under Connection URI');
    }
    if (conn.port !== undefined && conn.port !== '' && conn.port !== null) {
      const port = Number(conn.port);
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Port must be a number between 1 and 65535');
    }
  }
  if (authOf(conn) === 'password') {
    if (!userOf(conn)) throw new Error('User is required');
    if (!conn.password) throw new Error('Password is required');
  }
};

// SHOW STORAGE INFO as an object ({ global_storage_mode, memory_res, ... }).
const storageInfo = (records) =>
  Object.fromEntries(records.map((record) => [String(record.get('storage info')), plain(record.get('value'))]));

const bytesText = (value) => (value === undefined || value === null ? '' : String(value));

// What the server is: version, storage mode, isolation, replication role,
// memory, and the database. Throws when the server is not Memgraph.
const describeServer = async (driver, database) => {
  let version;
  let agent = '';
  try {
    const result = await runAll(driver, database, 'SHOW VERSION');
    version = String(result.records[0].get('version'));
    agent = (result.summary && result.summary.server && result.summary.server.agent) || '';
  } catch (error) {
    if (/SyntaxError|Invalid input|mismatched input/i.test(`${error.code} ${error.message}`)) {
      throw new Error('This server answers Bolt but is not Memgraph (SHOW VERSION is unknown to it). Use the Neo4j connection for Neo4j.');
    }
    throw error;
  }
  const storage = storageInfo((await runAll(driver, database, 'SHOW STORAGE INFO')).records);
  let role = null;
  try {
    const result = await runAll(driver, database, 'SHOW REPLICATION ROLE');
    if (result.records.length) {
      const record = result.records[0];
      role = { role: String(record.get('replication role')), writeable: record.has('writeable') ? Boolean(record.get('writeable')) : null };
    }
  } catch {
    // A coordinator, or a user without the REPLICATION privilege.
  }
  let current = database || DEFAULT_DATABASE;
  try {
    const result = await runAll(driver, database, 'SHOW DATABASE');
    if (result.records.length) current = String(result.records[0].get(0));
  } catch {
    // Older servers without multi-tenancy.
  }
  return {
    memgraph: true,
    version,
    agent,
    database: current,
    storageMode: storage.global_storage_mode || storage.storage_mode || null,
    isolationLevel: storage.global_isolation_level || null,
    memory: bytesText(storage.memory_res || storage.memory_usage),
    memoryLimit: bytesText(storage.memory_limit),
    diskUsage: bytesText(storage.disk_usage),
    vertexCount: storage.vertex_count === undefined ? null : storage.vertex_count,
    edgeCount: storage.edge_count === undefined ? null : storage.edge_count,
    replicationRole: role ? role.role : null,
    writeable: role ? role.writeable : null,
  };
};

const STORAGE_MODES = {
  IN_MEMORY_TRANSACTIONAL: 'in-memory transactional',
  IN_MEMORY_ANALYTICAL: 'in-memory analytical (no transactions, no rollback)',
  ON_DISK_TRANSACTIONAL: 'on-disk transactional',
};

const summarize = (info) => {
  const parts = [
    `Memgraph ${info.version}`,
    `database ${info.database}`,
    info.storageMode ? `storage ${STORAGE_MODES[info.storageMode] || info.storageMode}` : null,
    info.isolationLevel ? info.isolationLevel.toLowerCase().replace(/_/g, ' ') : null,
    info.replicationRole ? `${info.replicationRole}${info.writeable === false ? ' (read-only)' : ''}` : null,
    info.memory ? `memory ${info.memory}${info.memoryLimit ? ` of ${info.memoryLimit}` : ''}` : null,
  ];
  return parts.filter(Boolean).join(' · ');
};

const serverInfo = async (conn) => {
  await validate(conn);
  const driver = driverFor(conn, true);
  try {
    const info = await describeServer(driver, databaseOf(conn));
    return { ...info, summary: summarize(info) };
  } catch (error) {
    throw new Error(messageOf(error, conn));
  } finally {
    driver.close().catch(() => {});
  }
};

// Connects afresh, so new settings are really tried: SHOW VERSION and SHOW
// STORAGE INFO must answer, and the server must be Memgraph.
const test = async (conn) => {
  await serverInfo(conn);
  return true;
};

// Ends the server transactions that carry `id` in their metadata, with
// Memgraph's SHOW TRANSACTIONS (transaction_id, metadata) and TERMINATE
// TRANSACTIONS "id". A user sees their own transactions; an admin (or a
// user with TRANSACTION_MANAGEMENT) everyone's. A few tries, as the
// transaction may not be listed yet.
const terminateById = async (driver, database, id, tries = 5) => {
  for (let attempt = 0; attempt < tries; attempt += 1) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const listed = await runAll(driver, database, 'SHOW TRANSACTIONS');
      const ids = listed.records
        .filter((record) => {
          const metadata = record.has('metadata') ? record.get('metadata') : null;
          return metadata && metadata.studioQueryId === id;
        })
        .map((record) => String(record.get('transaction_id')));
      if (ids.length) {
        // eslint-disable-next-line no-await-in-loop
        await runAll(driver, database, `TERMINATE TRANSACTIONS ${ids.map((item) => JSON.stringify(item)).join(', ')}`);
        return ids.length;
      }
    } catch {
      return 0;
    }
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return 0;
};

// The rows of a SHOW ... INFO listing for one item of the Data tree.
const metaRows = (meta, keys, records) => {
  const rows = records.map((record) => Object.fromEntries(keys.map((key) => [key, record.get(key)])));
  const named = META_NAMES[meta.schema];
  return rows.filter((row) => named(Object.fromEntries(Object.entries(row).map(([key, value]) => [key, plain(value)]))) === meta.name);
};

// Runs one statement in `state.session`. Returns a Studio result.
const runStatement = async (statement, state, isLast) => {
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
    if (records.length >= most && !(tree && tree.meta)) {
      // Enough rows: the rest are discarded on the server.
      // eslint-disable-next-line no-await-in-loop
      summary = (await iterator.return()).value;
      break;
    }
  }
  const keys = await result.keys();
  if (!keys.length) return summaryRow(summary);
  if (tree && tree.meta) return toTable(keys, metaRows(tree.meta, keys, records));
  if ((tree && tree.flatten) || flattenable(keys, records)) return flattened(records);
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
    session: null,
    driver: null,
  };
  let stop;
  const stopped = new Promise((_resolve, reject) => {
    stop = () => reject(cancelledError());
  });
  stopped.catch(() => {});
  if (ctx && ctx.onCancelable) {
    // Stop: answer at once, end the transaction on the server with
    // TERMINATE TRANSACTIONS, and drop the request (the session's
    // connection goes back to the pool reset, or is closed).
    ctx.onCancelable(async () => {
      if (control.cancelled) return;
      control.cancelled = true;
      stop();
      const { driver, session } = state;
      if (driver) await terminateById(driver, databaseOf(conn), state.id).catch(() => 0);
      if (session) session.close().catch(() => {});
    });
  }
  try {
    state.driver = driverFor(conn, false);
    state.session = sessionFor(state.driver, databaseOf(conn));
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
    if (!control.cancelled && /mismatched input|SyntaxError|no viable alternative/i.test(message) && /^\s*SELECT\b/i.test(text)) {
      message = `Memgraph runs Cypher, not SQL (MATCH (n:Label) RETURN n LIMIT 10). ${message}`;
    }
    return { success: false, error: message };
  } finally {
    if (state.session && !control.cancelled) state.session.close().catch(() => {});
  }
};

// Studio's type names for the property types Memgraph reports in SHOW
// SCHEMA INFO (String, Integer, LocalDateTime, List, Map, Point2d...).
const PROPERTY_TYPES = {
  String: 'STRING',
  Integer: 'INTEGER',
  Int: 'INTEGER',
  Float: 'FLOAT',
  Double: 'FLOAT',
  Boolean: 'BOOLEAN',
  Bool: 'BOOLEAN',
  Date: 'DATE',
  LocalTime: 'LOCAL TIME',
  LocalDateTime: 'LOCAL DATETIME',
  ZonedDateTime: 'ZONED DATETIME',
  Duration: 'DURATION',
  List: 'LIST',
  Map: 'MAP',
  Point2d: 'POINT',
  Point3d: 'POINT',
  Enum: 'ENUM',
  Null: 'NULL',
};
const propertyTypeName = (types) => {
  const names = (types || []).map((type) => {
    const text = String(type);
    if (PROPERTY_TYPES[text]) return PROPERTY_TYPES[text];
    const nested = /^(List|Map)\[(.*)\]$/.exec(text);
    if (nested) return nested[1].toUpperCase();
    return text.toUpperCase();
  });
  const unique = Array.from(new Set(names.filter((name) => name !== 'NULL')));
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

// SHOW SCHEMA INFO (Memgraph started with --schema-info-enabled): labels
// and edge types with their properties, types, fill factors and counts.
// Map<name, { columns: [{ name, typeName, nullable }], count }>.
const fromSchemaInfo = async (driver, database) => {
  const result = await runAll(driver, database, 'SHOW SCHEMA INFO');
  const raw = result.records.length ? result.records[0].get(0) : '{}';
  const schema = typeof raw === 'string' ? JSON.parse(raw) : plain(raw);
  const toColumns = (properties) =>
    (properties || []).map((prop) => ({
      name: String(prop.key),
      typeName: propertyTypeName((prop.types || []).map((type) => type.type)),
      nullable: !(Number(prop.filling_factor) >= 100),
    }));
  const nodes = new Map();
  (schema.nodes || []).forEach((item) => {
    // A node "type" is one combination of labels: each label gets the
    // properties of every combination it is part of.
    (item.labels || []).forEach((label) => {
      const entry = nodes.get(label) || { columns: new Map(), count: 0, combos: 0 };
      entry.count += Number(item.count) || 0;
      entry.combos += 1;
      toColumns(item.properties).forEach((col) => {
        const seen = entry.columns.get(col.name);
        if (!seen) entry.columns.set(col.name, { ...col, in: 1 });
        else {
          seen.in += 1;
          seen.nullable = seen.nullable || col.nullable;
          if (!seen.typeName.split(' | ').includes(col.typeName)) seen.typeName = `${seen.typeName} | ${col.typeName}`;
        }
      });
      nodes.set(label, entry);
    });
  });
  const rels = new Map();
  (schema.edges || []).forEach((item) => {
    const entry = rels.get(item.type) || { columns: new Map(), count: 0, combos: 0, ends: [] };
    entry.count += Number(item.count) || 0;
    entry.combos += 1;
    entry.ends.push(`(:${(item.start_node_labels || []).join(':')})->(:${(item.end_node_labels || []).join(':')})`);
    toColumns(item.properties).forEach((col) => {
      const seen = entry.columns.get(col.name);
      if (!seen) entry.columns.set(col.name, { ...col, in: 1 });
      else {
        seen.in += 1;
        seen.nullable = seen.nullable || col.nullable;
      }
    });
    rels.set(item.type, entry);
  });
  const finish = (map) =>
    new Map(
      Array.from(map.entries()).map(([name, entry]) => [
        name,
        {
          count: entry.count,
          columns: Array.from(entry.columns.values()).map((col) => ({
            name: col.name,
            typeName: col.typeName,
            nullable: col.nullable || col.in < entry.combos,
          })),
        },
      ]),
    );
  return { nodes: finish(nodes), rels: finish(rels), source: 'schema info' };
};

// Without SHOW SCHEMA INFO: labels and edge types from the data, property
// keys and types from a sample of 100 of each, counts by counting.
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

const countOf = async (driver, database, cypher) => {
  try {
    const result = await runAll(driver, database, cypher);
    return numberOf(result.records[0].get(0));
  } catch {
    return undefined;
  }
};

const fromSamples = async (driver, database) => {
  const labels = (await runAll(driver, database, 'MATCH (n) UNWIND labels(n) AS label RETURN DISTINCT label')).records.map((record) =>
    String(record.get('label')),
  );
  const types = (await runAll(driver, database, 'MATCH ()-[r]->() RETURN DISTINCT type(r) AS type')).records.map((record) =>
    String(record.get('type')),
  );
  const nodes = new Map();
  const rels = new Map();
  for (const [index, label] of labels.entries()) {
    // eslint-disable-next-line no-await-in-loop
    const sample = await runAll(driver, database, `MATCH (n:${quote(label)}) RETURN n LIMIT ${SAMPLE_SIZE}`);
    // eslint-disable-next-line no-await-in-loop
    const count = index < MAX_COUNTED ? await countOf(driver, database, `MATCH (n:${quote(label)}) RETURN count(n)`) : undefined;
    nodes.set(label, { columns: sampleColumns(sample.records), count });
  }
  for (const [index, type] of types.entries()) {
    // eslint-disable-next-line no-await-in-loop
    const sample = await runAll(driver, database, `MATCH ()-[r:${quote(type)}]->() RETURN r LIMIT ${SAMPLE_SIZE}`);
    // eslint-disable-next-line no-await-in-loop
    const count = index < MAX_COUNTED ? await countOf(driver, database, `MATCH ()-[r:${quote(type)}]->() RETURN count(r)`) : undefined;
    rels.set(type, { columns: sampleColumns(sample.records), count });
  }
  return { nodes, rels, source: 'sample' };
};

// The rows of a SHOW ... listing as plain objects; [] when the server or
// the user may not list them (a replica, a missing privilege, no streams
// support).
const listing = async (driver, database, text) => {
  try {
    const result = await runAll(driver, database, text);
    return result.records.map((record) => Object.fromEntries(record.keys.map((key) => [key, plain(record.get(key))])));
  } catch {
    return [];
  }
};

// One Data tree entry with columns that describe it: a property and its
// type for an index or a constraint, a setting and its value for a trigger
// or a stream.
const metaTable = (schema, name, columns, extra = {}) => ({
  name,
  type: 'VIEW',
  schema,
  columns: columns.map((item, index) => column(item.name, item.typeName, index, { nullable: item.nullable !== false })),
  ...extra,
});

// The Data tree: node labels as tables in the schema "nodes", edge types as
// tables in "relationships", their property keys as columns with counts;
// then the database's indexes, constraints, triggers and streams, each in a
// schema of its own (only when there are some).
const extractSchema = async (conn) => {
  try {
    const driver = driverFor(conn, false);
    const database = databaseOf(conn);
    let found;
    try {
      found = await fromSchemaInfo(driver, database);
    } catch {
      found = await fromSamples(driver, database);
    }
    const [indexes, constraints, triggers, streams] = await Promise.all([
      listing(driver, database, 'SHOW INDEX INFO'),
      listing(driver, database, 'SHOW CONSTRAINT INFO'),
      listing(driver, database, 'SHOW TRIGGERS'),
      listing(driver, database, 'SHOW STREAMS'),
    ]);
    // Single-property unique constraints mark keys; existence constraints
    // mark properties that every node has.
    const keys = new Set();
    const required = new Set();
    constraints.forEach((row) => {
      const props = listOf(row.properties);
      const kind = String(row['constraint type'] || '').toLowerCase();
      if (kind === 'unique' && props.length === 1) keys.add(`${row.label}.${props[0]}`);
      if (kind === 'exists') props.forEach((prop) => required.add(`${row.label}.${prop}`));
    });
    const typeOf = (label, prop) => {
      const entry = found.nodes.get(label) || found.rels.get(label);
      const col = entry && entry.columns.find((item) => item.name === prop);
      return col ? col.typeName : 'ANY';
    };
    const tables = [];
    const make = (schema, name, entry) => {
      const table = {
        name,
        type: 'TABLE',
        schema,
        columns: entry.columns
          .slice()
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((item, index) => {
            const key = keys.has(`${name}.${item.name}`);
            const mustHave = key || required.has(`${name}.${item.name}`);
            return column(item.name, item.typeName, index, { key, nullable: mustHave ? false : item.nullable });
          }),
      };
      if (entry.count !== undefined && entry.count !== null) table.rowCount = entry.count;
      tables.push(table);
    };
    Array.from(found.nodes.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .forEach(([label, entry]) => make(NODES, label, entry));
    Array.from(found.rels.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .forEach(([type, entry]) => make(RELATIONSHIPS, type, entry));
    indexes.forEach((row) => {
      const props = listOf(row.property);
      tables.push(
        metaTable(INDEXES, indexName(row), props.map((prop) => ({ name: prop, typeName: typeOf(row.label, prop) })), {
          rowCount: row.count === undefined || row.count === null ? undefined : row.count,
        }),
      );
    });
    constraints.forEach((row) => {
      tables.push(
        metaTable(
          CONSTRAINTS,
          constraintName(row),
          listOf(row.properties).map((prop) => ({ name: prop, typeName: row.data_type || typeOf(row.label, prop), nullable: false })),
        ),
      );
    });
    triggers.forEach((row) => {
      tables.push(
        metaTable(TRIGGERS, triggerName(row), [
          { name: 'event', typeName: String(row['event type'] || 'ANY') },
          { name: 'phase', typeName: String(row.phase || '') },
          { name: 'runs as', typeName: String(row['privilege context'] || '') },
        ]),
      );
    });
    streams.forEach((row) => {
      tables.push(
        metaTable(STREAMS, streamName(row), [
          { name: 'source', typeName: String(row.type || '') },
          { name: 'topics', typeName: listOf(row.topics).join(', ') || '-' },
          { name: 'transform', typeName: String(row.transformation || '') },
          { name: 'status', typeName: row['is running'] === true ? 'running' : row['is running'] === false ? 'stopped' : String(row.status || '') },
        ]),
      );
    });
    tables.forEach((table) => {
      if (table.rowCount === undefined) delete table.rowCount;
    });
    return { tables };
  } catch (error) {
    throw new Error(messageOf(error, conn));
  }
};

// The databases, for the form's database picker (SHOW DATABASES; one,
// memgraph, unless multi-tenancy is in use).
const listDatabases = async (conn) => {
  await validate(conn);
  const driver = driverFor(conn, true);
  try {
    const result = await runAll(driver, '', 'SHOW DATABASES');
    const names = result.records.map((record) => String(record.has('Name') ? record.get('Name') : record.get(0)));
    return Array.from(new Set(names.filter(Boolean))).sort();
  } catch (error) {
    throw new Error(messageOf(error, conn));
  } finally {
    driver.close().catch(() => {});
  }
};

const sameTarget = (a, b) =>
  uriFor(a).toLowerCase() === uriFor(b).toLowerCase() && (databaseOf(a) || DEFAULT_DATABASE) === (databaseOf(b) || DEFAULT_DATABASE);

const nameHint = (conn) =>
  (databaseOf(conn) && databaseOf(conn) !== DEFAULT_DATABASE ? databaseOf(conn) : '') || hostOf(conn) || uriHost(uriOf(conn)).split(':')[0] || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to Memgraph, an in-memory graph database; queries are Memgraph\'s Cypher, NOT SQL. ' +
  'Several statements may be separated by semicolons; they run in order and the last one\'s result is shown. ' +
  'Read: MATCH (a:Airport)-[f:FLIGHT]->(b:Airport) WHERE f.distance_km > 1000 RETURN a.code AS origin, b.code AS dest, f.flight_no ORDER BY origin LIMIT 25. ' +
  'Aggregate: MATCH (a:Airport)-[f:FLIGHT]->() RETURN a.code, count(f) AS departures ORDER BY departures DESC (grouping is implicit). ' +
  'Paths, Memgraph\'s own: MATCH p = (a {code: "SKP"})-[:FLIGHT *BFS ..3]->(b {code: "LHR"}) RETURN p; weighted: -[:FLIGHT *WSHORTEST (r, n | r.distance_km) total]-> ; all shortest: *ALLSHORTEST. ' +
  'Write: CREATE, MERGE, SET, DETACH DELETE. Schema: SHOW INDEX INFO, SHOW CONSTRAINT INFO, SHOW TRIGGERS, SHOW STREAMS, SHOW STORAGE INFO, SHOW SCHEMA INFO (if enabled); ' +
  'CREATE INDEX ON :Label(prop), CREATE EDGE INDEX ON :TYPE(prop), CREATE CONSTRAINT ON (n:Label) ASSERT n.prop IS UNIQUE, ... ASSERT EXISTS (n.prop). ' +
  'Procedures: CALL mg.procedures() YIELD name; MAGE algorithms (pagerank.get(), ...) only where installed. There is no APOC and no db.schema.* procedure. ' +
  'RETURN n for a single column of nodes gives one column per property; several columns of nodes, edges and paths come back as JSON text. ' +
  'Names with spaces are quoted with backticks. Parameters are not available, so write literal values. ' +
  'The Data tree shows node labels in the schema "nodes", edge types in "relationships" (columns are property keys), and indexes, constraints, triggers and streams in schemas of their own. ' +
  'Always add LIMIT to exploratory queries.';

exports.activate = (api) => {
  // From here on Studio can save, test and query Memgraph connections and
  // show their labels, edge types, indexes, constraints, triggers and
  // streams. Memgraph has no dbt adapter and no Rosetta support, so there is
  // no dbt profile and no JDBC URL. Removed again when the extension is
  // disabled.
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
  // The form's database picker and server info. They answer
  // { ok: true, items } / { ok: true, info } or { ok: false, error }.
  api.ipc.handle('memgraph:list-databases', async (_event, conn) => {
    try {
      return { ok: true, items: await listDatabases(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.ipc.handle('memgraph:server-info', async (_event, conn) => {
    try {
      return { ok: true, info: await serverInfo(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('Memgraph connections are available');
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
  serverInfo,
  describeServer,
  summarize,
  storageInfo,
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
  flattenable,
  propertyTypeName,
  indexName,
  constraintName,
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
