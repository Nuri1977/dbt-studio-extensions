// Main-process half of the NebulaGraph extension: how Studio reaches a
// NebulaGraph 3.x cluster (self-hosted, the Docker images, or a managed
// cluster) through its graph service, graphd.
//
// graphd speaks Thrift, not HTTP. The extension has its own small Thrift
// client (thrift.js: the binary protocol over a framed transport, the
// GraphService calls authenticate, execute and signout), so it bundles no
// driver and installs as it is.
//
// Queries are nGQL, NebulaGraph's own language, which includes openCypher
// MATCH: GO, LOOKUP, FETCH PROP, FIND PATH, GET SUBGRAPH, MATCH, SHOW and
// DESCRIBE, and writes such as INSERT VERTEX. Several statements separated by
// ';' run in one request, and the last one's result is shown. Each run has a
// session of its own, signed out at the end.
//
// A saved connection looks like:
//   { type: 'nebulagraph', name, host, port, ssl, trustServerCertificate,
//     username, password, space }
//
// NebulaGraph is not relational: there is no dbt adapter and no Rosetta
// support, so the extension offers neither: connections, the SQL editor,
// notebooks and the Data tree (graph spaces as schemas, tags and edge types
// as tables, their properties as columns).

const { GraphConnection } = require('./thrift.js');

const DEFAULT_PORT = 9669;
const DEFAULT_USER = 'root';
const MAX_ROWS = 10000;
const MAX_SPACES = 50;
const CONNECT_TIMEOUT_MS = 10000;
// Codes of common.ErrorCode that Studio tells apart.
const E_BAD_USERNAME_PASSWORD = -1001;
const E_SESSION_INVALID = -1002;
const E_SESSION_TIMEOUT = -1003;
const E_SYNTAX_ERROR = -1004;

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'nebulagraph',
  displayName: 'NebulaGraph',
  aliases: ['nebula', 'nebula-graph', 'ngql'],
  // No dbt adapter exists for NebulaGraph.
  capabilities: { dbt: false },
  // Tags, edge types and properties are case sensitive and quoted with
  // backticks; a row cap is a LIMIT.
  sql: { rules: { quote: 'backtick', folding: 'none', limit: 'limit' } },
};

const trimmed = (value) => (value == null ? '' : String(value).trim());
const hostOf = (conn) => trimmed(conn.host).replace(/^\[(.*)\]$/, '$1');
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const userOf = (conn) => trimmed(conn.username) || DEFAULT_USER;
const spaceOf = (conn) => trimmed(conn.space);
const targetText = (conn) => `${hostOf(conn).includes(':') ? `[${hostOf(conn)}]` : hostOf(conn)}:${portOf(conn)}`;

// A name in backticks, as nGQL quotes it.
const quote = (name) => `\`${String(name).replace(/\\/g, '\\\\').replace(/`/g, '\\`')}\``;

// ------------------------------------------------------------ sessions

// Kept by the tests to stand in for graphd.
const hooks = {
  makeConnection: (options) => new GraphConnection(options),
};

const cancelledError = () => Object.assign(new Error('Query cancelled'), { cancelled: true });

const nebulaError = (code, message) =>
  Object.assign(new Error(message || `NebulaGraph answered with error code ${code}`), { nebulaCode: code });

// Opens a connection and signs in. Returns { connection, sessionId,
// offset, close }. Servers before 3.0 have no verifyClientVersion; their
// "unknown method" answer is let through.
const openSession = async (conn) => {
  const connection = hooks.makeConnection({
    host: hostOf(conn),
    port: portOf(conn),
    ssl: conn.ssl === true,
    rejectUnauthorized: conn.trustServerCertificate !== true,
    timeoutMs: CONNECT_TIMEOUT_MS,
  });
  try {
    await connection.open();
    try {
      const verified = await connection.verifyClientVersion();
      if (verified.errorCode) throw nebulaError(verified.errorCode, verified.errorMsg || 'NebulaGraph did not accept this client version');
    } catch (error) {
      if (error.thriftType === undefined) throw error;
    }
    const auth = await connection.authenticate(userOf(conn), conn.password == null ? '' : String(conn.password));
    if (auth.errorCode) throw nebulaError(auth.errorCode, auth.errorMsg);
    const sessionId = auth.sessionId;
    let closed = false;
    return {
      connection,
      sessionId,
      offset: auth.timeZoneOffsetSeconds || 0,
      close: () => {
        if (closed) return;
        closed = true;
        try {
          connection.signout(sessionId);
        } catch {
          // The connection is gone already.
        }
        connection.close();
      },
    };
  } catch (error) {
    connection.close();
    throw error;
  }
};

// Runs nGQL in a session. Throws NebulaGraph's own error text.
const exec = async (session, statement) => {
  const response = await session.connection.execute(session.sessionId, statement);
  if (response.errorCode) throw nebulaError(response.errorCode, response.errorMsg);
  return response;
};

// --------------------------------------------------------------- values

const pad = (value, size = 2) => String(value).padStart(size, '0');
const intOf = (value) => (typeof value === 'bigint' ? (Number.isSafeInteger(Number(value)) ? Number(value) : value.toString()) : value);

// A DateTime (or Time) moved by the server's time zone offset, as
// NebulaGraph's own console shows it: values are kept in UTC.
const shiftDateTime = (v, offset) => {
  if (!offset) return v;
  const ms = Date.UTC(v.year, v.month - 1, v.day, v.hour, v.minute, v.sec) + offset * 1000;
  const d = new Date(ms);
  return {
    ...v,
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    sec: d.getUTCSeconds(),
  };
};

const dateText = (v) => `${v.year < 0 ? '-' : ''}${pad(Math.abs(v.year), 4)}-${pad(v.month)}-${pad(v.day)}`;
const timeText = (v) => `${pad(v.hour)}:${pad(v.minute)}:${pad(v.sec)}.${pad(v.microsec, 6)}`;

// A duration as ISO 8601 (P1Y2M3DT4H5M6.5S).
const durationText = (v) => {
  const months = Number(v.months || 0);
  let micros = BigInt(v.seconds || 0) * 1000000n + BigInt(v.microseconds || 0);
  const negative = micros < 0n;
  if (negative) micros = -micros;
  const days = micros / 86400000000n;
  micros %= 86400000000n;
  const hours = micros / 3600000000n;
  micros %= 3600000000n;
  const minutes = micros / 60000000n;
  micros %= 60000000n;
  const seconds = micros / 1000000n;
  const fraction = micros % 1000000n;
  let out = 'P';
  if (months) out += `${Math.trunc(months / 12) ? `${Math.trunc(months / 12)}Y` : ''}${months % 12 ? `${months % 12}M` : ''}`;
  if (days) out += `${negative ? '-' : ''}${days}D`;
  let time = '';
  if (hours) time += `${negative ? '-' : ''}${hours}H`;
  if (minutes) time += `${negative ? '-' : ''}${minutes}M`;
  if (seconds || fraction) {
    time += `${negative ? '-' : ''}${seconds}${fraction ? `.${pad(fraction, 6).replace(/0+$/, '')}` : ''}S`;
  }
  if (time) out += `T${time}`;
  return out === 'P' ? 'PT0S' : out;
};

const coord = (c) => `${c.x} ${c.y}`;
const geographyText = (v) => {
  if (v.shape === 'POINT') return `POINT(${coord(v.coords[0])})`;
  if (v.shape === 'LINESTRING') return `LINESTRING(${v.coords.map(coord).join(', ')})`;
  return `POLYGON(${(v.rings || []).map((ring) => `(${ring.map(coord).join(', ')})`).join(', ')})`;
};

// A value as nGQL writes it (strings quoted), for the inside of vertices,
// edges, paths, lists, maps and sets.
const literal = (v, offset) => {
  if (!v) return 'NULL';
  switch (v.kind) {
    case 'string':
      return JSON.stringify(v.value);
    case 'null':
      return v.nullType && v.nullType !== 'NULL' ? `__${v.nullType}__` : 'NULL';
    default:
      return display(v, offset);
  }
};

const propsText = (props, offset) => {
  const entries = Object.entries(props || {});
  return `{${entries.map(([key, value]) => `${key}: ${literal(value, offset)}`).join(', ')}}`;
};

const vertexText = (v, offset) =>
  `(${literal(v.vid, offset)}${(v.tags || []).map((tag) => ` :${tag.name}${propsText(tag.props, offset)}`).join('')})`;

// Properties after a space, or nothing when there are none.
const maybeProps = (props, offset) => (Object.keys(props || {}).length ? ` ${propsText(props, offset)}` : '');

const edgeText = (e, offset) => `[:${e.name} ${literal(e.src, offset)}->${literal(e.dst, offset)} @${e.ranking}${maybeProps(e.props, offset)}]`;

const pathText = (p, offset) => {
  let out = `<${vertexText(p.src, offset)}`;
  (p.steps || []).forEach((step) => {
    const body = `[:${step.name}@${step.ranking}${maybeProps(step.props, offset)}]`;
    out += step.type < 0 ? `<-${body}-` : `-${body}->`;
    out += vertexText(step.dst, offset);
  });
  return `${out}>`;
};

// A decoded value as readable text (vertices, edges and paths the way
// NebulaGraph's console writes them).
function display(v, offset = 0) {
  if (!v) return 'NULL';
  switch (v.kind) {
    case 'null':
      return 'NULL';
    case 'bool':
      return String(v.value);
    case 'int':
      return String(v.value);
    case 'float':
      return String(v.value);
    case 'string':
      return v.value;
    case 'date':
      return dateText(v);
    case 'time':
      return timeText(shiftDateTime({ year: 1970, month: 1, day: 1, ...v }, offset));
    case 'datetime': {
      const shifted = shiftDateTime(v, offset);
      return `${dateText(shifted)}T${timeText(shifted)}`;
    }
    case 'duration':
      return durationText(v);
    case 'geography':
      return geographyText(v);
    case 'vertex':
      return vertexText(v, offset);
    case 'edge':
      return edgeText(v, offset);
    case 'path':
      return pathText(v, offset);
    case 'list':
      return `[${v.values.map((item) => literal(item, offset)).join(', ')}]`;
    case 'set':
      return `{${v.values.map((item) => literal(item, offset)).join(', ')}}`;
    case 'map':
      return propsText(v.values, offset);
    case 'dataset':
      return JSON.stringify(v.rows.map((row) => Object.fromEntries(v.columns.map((name, index) => [name, toCell(row[index], offset)]))));
    default:
      return '';
  }
}

// A value for the result grid: numbers and booleans as they are (64-bit
// integers outside JavaScript's safe range as their exact text), NULL as
// null, everything else as text.
function toCell(v, offset = 0) {
  if (!v || v.kind === 'null') return null;
  if (v.kind === 'int') return intOf(v.value);
  if (v.kind === 'float') return Number.isFinite(v.value) ? v.value : String(v.value);
  if (v.kind === 'bool') return v.value;
  if (v.kind === 'string') return v.value;
  return display(v, offset);
}

const TYPE_NAMES = {
  null: 'NULL',
  bool: 'BOOL',
  int: 'INT64',
  float: 'DOUBLE',
  string: 'STRING',
  date: 'DATE',
  time: 'TIME',
  datetime: 'DATETIME',
  duration: 'DURATION',
  geography: 'GEOGRAPHY',
  vertex: 'VERTEX',
  edge: 'EDGE',
  path: 'PATH',
  list: 'LIST',
  map: 'MAP',
  set: 'SET',
  dataset: 'DATASET',
};

// The most common type of a column, nulls aside.
const commonType = (counts) => {
  const entries = Object.entries(counts).filter(([type]) => type !== 'NULL');
  if (!entries.length) return counts.NULL ? 'NULL' : 'ANY';
  entries.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return entries[0][0];
};

// Column names for row objects: a result may repeat a name.
const uniqueNames = (names) => {
  const seen = new Map();
  return names.map((raw, index) => {
    const base = raw || `column${index + 1}`;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
};

// A DataSet as Studio's grid takes it, cut to `most` rows.
const toTable = (dataset, offset = 0, most = MAX_ROWS) => {
  const columns = uniqueNames((dataset && dataset.columns) || []);
  const rows = ((dataset && dataset.rows) || []).slice(0, most);
  const counts = columns.map(() => ({}));
  const data = rows.map((row) =>
    Object.fromEntries(
      columns.map((name, index) => {
        const value = row[index];
        const type = TYPE_NAMES[(value && value.kind) || 'null'] || 'ANY';
        counts[index][type] = (counts[index][type] || 0) + 1;
        return [name, toCell(value, offset)];
      }),
    ),
  );
  return {
    success: true,
    data,
    fields: columns.map((name, index) => ({ name, type: -1, dataTypeName: commonType(counts[index]) })),
    rowCount: data.length,
  };
};

// What a statement without a result did (DDL, INSERT, USE...).
const doneRow = (response) => {
  const row = { status: 'OK' };
  if (response.spaceName) row.space = response.spaceName;
  if (response.comment) row.comment = response.comment;
  row.latency_us = intOf(response.latencyInUs);
  return {
    success: true,
    data: [row],
    fields: Object.keys(row).map((name) => ({ name, type: -1, dataTypeName: name === 'latency_us' ? 'INT64' : 'STRING' })),
    rowCount: 1,
  };
};

// ------------------------------------------------------------- nGQL text

// The tokens of nGQL text outside strings and comments, each with its
// nesting depth in (), [] and {}. Words are upper-cased. Comments are
// #, // and /* */ (-- is an edge pattern, not a comment, in nGQL).
const scan = (text) => {
  const tokens = [];
  const n = text.length;
  let i = 0;
  let depth = 0;
  while (i < n) {
    const c = text[i];
    const d = text[i + 1];
    if (c === '#' || (c === '/' && d === '/')) {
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
      while (j < n && text[j] !== '`') j += text[j] === '\\' ? 2 : 1;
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
      tokens.push({ kind: c === ';' ? 'semi' : c === '|' ? 'pipe' : 'punct', value: text.slice(i, j + 1), start: i, end: j + 1, depth });
      i = j + 1;
    }
  }
  return tokens;
};

// A script as its statements: split on ';' outside strings, comments and
// brackets. Empty and comment-only parts are left out.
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

// The words of a statement at the top level: not inside brackets, not a
// property (v.limit) or variable ($-.limit, $var).
const topWords = (tokens) =>
  tokens.filter((token, index) => {
    if (token.kind !== 'word' || token.depth !== 0) return false;
    const before = tokens[index - 1];
    if (before && before.kind === 'punct' && /[.$]$/.test(before.value) && before.end === token.start) return false;
    return true;
  });

const PIPED = ['GO', 'LOOKUP', 'FETCH', 'FIND', 'GET'];

// Studio's row cap as a LIMIT on the statement. A MATCH ending in RETURN
// gets `LIMIT n`; GO, LOOKUP, FETCH PROP, FIND PATH and GET SUBGRAPH get
// `| LIMIT n`. Left alone (and capped as the rows are read) when the
// statement already limits its rows, is a UNION, or is anything else.
const withRowCap = (statement, cap) => {
  if (!cap) return statement;
  const words = topWords(scan(statement)).map((token) => token.value);
  if (!words.length || words.includes('LIMIT') || words.includes('UNION')) return statement;
  // A trailing line comment would swallow the LIMIT, hence the new line.
  const body = statement.replace(/[\s;]+$/, '');
  if (['MATCH', 'OPTIONAL', 'UNWIND', 'WITH'].includes(words[0])) {
    if (words.lastIndexOf('RETURN') < 0) return statement;
    return `${body}\nLIMIT ${cap}`;
  }
  if (PIPED.includes(words[0])) return `${body}\n| LIMIT ${cap}`;
  return statement;
};

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a SELECT with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// nGQL is not SQL: the wrapper is taken off, the last statement gets a
// LIMIT where it takes one, and the rows read are capped.

const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;

function studioPaging(sql) {
  if (typeof sql !== 'string') return { text: sql, cap: null };
  const match = ROW_CAP_WRAPPER.exec(sql);
  if (!match) return { text: sql, cap: null };
  return { text: match[1].replace(/[\s;]+$/, ''), cap: Number(match[2]) };
}

// --------------------------------------------------- the Data tree's SQL
// Studio's Data tree menu writes SQL for a table (select rows, count rows,
// distinct values, count by value). For a tag or an edge type it is read
// here and turned into a MATCH; anything else is sent as typed.

const IDENT = '(?:`(?:[^`\\\\]|\\\\.)+`|"(?:[^"]|"")+"|[A-Za-z_][A-Za-z0-9_]*)';
const TREE_SELECT = new RegExp(
  `^SELECT\\s+(DISTINCT\\s+)?([\\s\\S]+?)\\s+FROM\\s+(${IDENT})\\.(${IDENT})` +
    `(?:\\s+GROUP\\s+BY\\s+(${IDENT})\\s+ORDER\\s+BY\\s+total_rows\\s+DESC)?(?:\\s+LIMIT\\s+(\\d+))?\\s*;?\\s*$`,
  'i',
);
const unquote = (name) => {
  if (/^`[\s\S]*`$/.test(name)) return name.slice(1, -1).replace(/\\(.)/g, '$1');
  if (/^"[\s\S]*"$/.test(name)) return name.slice(1, -1).replace(/""/g, '"');
  return name;
};
const COUNT_STAR = /^COUNT\(\*\)\s+AS\s+total_rows$/i;

// The parts of a Data tree statement, or null when the text is not one.
const parseTreeSql = (statement) => {
  const match = TREE_SELECT.exec(String(statement).trim());
  if (!match) return null;
  const [, distinct, list, spaceText, nameText, groupBy, limitText] = match;
  return {
    distinct: Boolean(distinct),
    items: list
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
    space: unquote(spaceText),
    name: unquote(nameText),
    groupBy: groupBy ? unquote(groupBy) : null,
    limit: limitText ? Number(limitText) : null,
  };
};

// The MATCH for a Data tree statement on a tag (kind 'tag') or an edge type
// (kind 'edge') with the given properties. Columns _vid, _src, _dst and
// _rank are the vertex ID and the edge's ends and rank.
const treeToNgql = (tree, kind, properties) => {
  const v = kind === 'tag' ? 'v' : 'e';
  const pattern = kind === 'tag' ? `MATCH (v:${quote(tree.name)})` : `MATCH ()-[e:${quote(tree.name)}]->()`;
  const limit = tree.limit ? `\nLIMIT ${tree.limit}` : '';
  const special = kind === 'tag' ? { _vid: 'id(v)' } : { _src: 'src(e)', _dst: 'dst(e)', _rank: 'rank(e)' };
  const expression = (text) => {
    if (!new RegExp(`^${IDENT}$`).test(text)) return null;
    const key = unquote(text);
    if (special[key]) return `${special[key]} AS ${quote(key)}`;
    return kind === 'tag' ? `v.${quote(tree.name)}.${quote(key)} AS ${quote(key)}` : `e.${quote(key)} AS ${quote(key)}`;
  };
  const { items } = tree;
  if (items.length === 1 && items[0] === '*' && !tree.distinct && !tree.groupBy) {
    const columns = [...Object.entries(special).map(([key, expr]) => `${expr} AS ${quote(key)}`), ...properties.map((p) => expression(quote(p)))];
    return `${pattern}\nRETURN ${columns.join(', ')}${limit}`;
  }
  if (items.length === 1 && COUNT_STAR.test(items[0]) && !tree.distinct && !tree.groupBy) {
    return `${pattern}\nRETURN count(${v}) AS total_rows`;
  }
  if (tree.groupBy && items.length === 2 && COUNT_STAR.test(items[1]) && !tree.distinct) {
    const column = expression(items[0]);
    if (!column) return null;
    return `${pattern}\nRETURN ${column}, count(*) AS total_rows\nORDER BY total_rows DESC${limit}`;
  }
  if (tree.groupBy) return null;
  const columns = items.map(expression);
  if (columns.some((column) => !column)) return null;
  return `${pattern}\nRETURN ${tree.distinct ? 'DISTINCT ' : ''}${columns.join(', ')}${limit}`;
};

// The single values of one column of a result.
const columnValues = (response, index = 0) =>
  ((response.data && response.data.rows) || []).map((row) => toCell(row[index])).filter((value) => value !== null);

// Turns a Data tree statement into nGQL with what the space holds, or null.
const fromTreeSql = async (session, statement) => {
  const tree = parseTreeSql(statement);
  if (!tree) return null;
  await exec(session, `USE ${quote(tree.space)}`);
  const tags = columnValues(await exec(session, 'SHOW TAGS'));
  const edges = tags.includes(tree.name) ? [] : columnValues(await exec(session, 'SHOW EDGES'));
  const kind = tags.includes(tree.name) ? 'tag' : edges.includes(tree.name) ? 'edge' : null;
  if (!kind) return null;
  const described = await exec(session, `DESCRIBE ${kind === 'tag' ? 'TAG' : 'EDGE'} ${quote(tree.name)}`);
  const ngql = treeToNgql(tree, kind, columnValues(described));
  return ngql ? `USE ${quote(tree.space)};\n${ngql}` : null;
};

// ------------------------------------------------------------ messages

const messageOf = (error, conn) => {
  if (!error) return 'Unknown error';
  const text = error.message || String(error);
  const code = error.code || '';
  const target = targetText(conn || {});
  if (error.nebulaCode === E_BAD_USERNAME_PASSWORD) return `NebulaGraph refused the sign-in: ${text}`;
  if (error.nebulaCode === E_SESSION_INVALID || error.nebulaCode === E_SESSION_TIMEOUT) {
    return `${text} (the session ended on the server; run the query again)`;
  }
  if (/^SpaceNotFound/i.test(text)) return `${text} (pick a space with "List spaces", or leave Space empty)`;
  if (/IndexNotFound|No valid index found/i.test(text)) {
    return `${text}. A MATCH or LOOKUP that reads every vertex of a tag (or every edge of a type) needs an index on it: CREATE TAG INDEX <name> ON <tag>() (or CREATE EDGE INDEX ... ON <edge>()), then REBUILD TAG INDEX <name>; or add a LIMIT, or start from vertex IDs.`;
  }
  if (code === 'ECONNREFUSED') return `Nothing answers at ${target}. Is NebulaGraph's graph service (graphd) running, and is this its port (9669 by default)?`;
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return `The host ${hostOf(conn || {})} was not found`;
  if (code === 'ETIMEDOUT') return `Could not reach ${target} within ${CONNECT_TIMEOUT_MS / 1000} seconds`;
  if (code === 'ECONNRESET' || code === 'EPROTO' || /wrong version number|closed the connection/i.test(text)) {
    return `${text}. Is "Use TLS" set to match the server, and is ${target} the graph service (graphd, 9669) and not the meta or storage service?`;
  }
  if (/self[- ]signed|unable to verify|certificate/i.test(text)) {
    return `${text}. For a server with its own certificate, tick "Trust the server certificate".`;
  }
  return text;
};

// ----------------------------------------------------- what Studio calls

const validate = async (conn) => {
  const host = trimmed(conn.host);
  if (!host) throw new Error('Host is required');
  if (/^[a-z+]+:\/\//i.test(host) || host.includes('/')) throw new Error('Enter a host name only, without a scheme or a path');
  if (conn.port !== undefined && conn.port !== '' && conn.port !== null) {
    const port = Number(conn.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Port must be a number between 1 and 65535');
  }
  if (!trimmed(conn.username)) throw new Error('User is required');
};

// Signs in afresh, lists the spaces and, when one is set, uses it.
const test = async (conn) => {
  await validate(conn);
  let session = null;
  try {
    session = await openSession(conn);
    await exec(session, 'SHOW SPACES');
    if (spaceOf(conn)) await exec(session, `USE ${quote(spaceOf(conn))}`);
    return true;
  } catch (error) {
    throw new Error(messageOf(error, conn));
  } finally {
    if (session) session.close();
  }
};

// Ends the queries that a session runs. graphd lets a session be used from
// a second connection, and SHOW LOCAL QUERIES run in that session lists its
// own running queries with their plan IDs; KILL QUERY (session=..., plan=...)
// then ends them. Best effort: a few tries, as the query may not be listed
// yet. graphd checks for the kill between the steps of a query plan, so a
// single long step (one big aggregation) finishes that step first.
const LIST_QUERIES = 'SHOW LOCAL QUERIES';
const killQueries = async (conn, sessionId) => {
  const connection = hooks.makeConnection({
    host: hostOf(conn),
    port: portOf(conn),
    ssl: conn.ssl === true,
    rejectUnauthorized: conn.trustServerCertificate !== true,
    timeoutMs: CONNECT_TIMEOUT_MS,
  });
  const wanted = String(sessionId);
  try {
    await connection.open();
    await connection.verifyClientVersion().catch(() => {});
    for (let attempt = 0; attempt < 3; attempt += 1) {
      // eslint-disable-next-line no-await-in-loop
      const response = await connection.execute(sessionId, LIST_QUERIES);
      if (response.errorCode) return 0;
      const plans = rowsOf(response)
        .filter((row) => String(row.SessionID) === wanted && row.Query !== LIST_QUERIES)
        .map((row) => String(row.ExecutionPlanID));
      if (plans.length) {
        for (const plan of plans) {
          // eslint-disable-next-line no-await-in-loop
          await connection.execute(sessionId, `KILL QUERY (session=${wanted}, plan=${plan})`);
        }
        return plans.length;
      }
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    return 0;
  } catch {
    return 0;
  } finally {
    // Only the connection: the session is the run's, signed out by it.
    connection.close();
  }
};

const empty = () => ({ success: true, data: [], fields: [], rowCount: 0 });

const query = async (conn, studioSql, ctx) => {
  const { text, cap } = studioPaging(studioSql);
  const statements = splitStatements(text);
  if (!statements.length) return empty();
  const control = { cancelled: false };
  let session = null;
  // Stop answers at once; the server query is ended with KILL QUERY from a
  // second session, and this run's session is signed out.
  let stop;
  const stopped = new Promise((_resolve, reject) => {
    stop = () => reject(cancelledError());
  });
  stopped.catch(() => {});
  if (ctx && ctx.onCancelable) {
    ctx.onCancelable(async () => {
      control.cancelled = true;
      stop();
      if (session) {
        await killQueries(conn, session.sessionId);
        session.close();
      }
    });
  }
  try {
    session = await Promise.race([openSession(conn), stopped]);
    if (control.cancelled) throw cancelledError();
    if (spaceOf(conn)) await Promise.race([exec(session, `USE ${quote(spaceOf(conn))}`), stopped]);
    const tree = statements.length === 1 ? await Promise.race([fromTreeSql(session, statements[0]), stopped]) : null;
    let ngql = tree;
    if (!ngql) {
      const last = statements.length - 1;
      ngql = statements.map((statement, index) => (index === last ? withRowCap(statement, cap) : statement)).join(';\n');
    }
    const response = await Promise.race([exec(session, ngql), stopped]);
    if (!response.data) return doneRow(response);
    return toTable(response.data, session.offset, Math.min(cap || MAX_ROWS, MAX_ROWS));
  } catch (error) {
    let message = control.cancelled || (error && error.cancelled) ? 'Query cancelled' : messageOf(error, conn);
    if (!control.cancelled && error && error.nebulaCode === E_SYNTAX_ERROR && /^\s*SELECT\b/i.test(text)) {
      message = `NebulaGraph runs nGQL and openCypher, not SQL (MATCH (v:player) RETURN v LIMIT 10, or GO FROM "id" OVER follow YIELD dst(edge)). ${message}`;
    }
    if (!control.cancelled && /^\s*:/.test(text)) {
      message = `Lines that start with ':' are console commands and do not run here; the editor runs nGQL. ${message}`;
    }
    return { success: false, error: message };
  } finally {
    if (session && !control.cancelled) session.close();
  }
};

const column = (name, typeName, index, { key = 0, nullable = true, properties = [] } = {}) => ({
  name,
  typeName,
  ordinalPosition: index + 1,
  primaryKeySequenceId: key,
  columnDisplaySize: 0,
  scale: 0,
  precision: 0,
  columnProperties: properties,
  autoincrement: false,
  primaryKey: key > 0,
  nullable,
  foreignKeys: [],
});

// Rows of a SHOW or DESCRIBE answer as objects keyed by column name.
const rowsOf = (response) => {
  const columns = (response.data && response.data.columns) || [];
  return ((response.data && response.data.rows) || []).map((row) =>
    Object.fromEntries(columns.map((name, index) => [name, toCell(row[index])])),
  );
};

// Indexed properties of the space: Map<"tag:name" or "edge:name", Map<prop, [index names]>>.
const indexesOf = async (session) => {
  const found = new Map();
  const add = (kind, rows, byColumn) =>
    rows.forEach((row) => {
      const key = `${kind}:${row[byColumn]}`;
      if (!found.has(key)) found.set(key, new Map());
      const props = found.get(key);
      const columns = String(row.Columns || '')
        .replace(/^\[|\]$/g, '')
        .split(',')
        .map((item) => item.trim().replace(/^"|"$/g, ''))
        .filter(Boolean);
      // An index without columns covers the whole tag or edge type.
      (columns.length ? columns : ['']).forEach((prop) => {
        if (!props.has(prop)) props.set(prop, []);
        props.get(prop).push(row['Index Name']);
      });
    });
  try {
    add('tag', rowsOf(await exec(session, 'SHOW TAG INDEXES')), 'By Tag');
    add('edge', rowsOf(await exec(session, 'SHOW EDGE INDEXES')), 'By Edge');
  } catch {
    // A user without the right to see indexes: none shown.
  }
  return found;
};

// Counts from the last SHOW STATS job (SUBMIT JOB STATS), when there is one.
const statsOf = async (session) => {
  const counts = new Map();
  try {
    rowsOf(await exec(session, 'SHOW STATS')).forEach((row) => {
      if (row.Type === 'Tag') counts.set(`tag:${row.Name}`, row.Count);
      if (row.Type === 'Edge') counts.set(`edge:${row.Name}`, row.Count);
    });
  } catch {
    // No stats job has run in this space.
  }
  return counts;
};

// The tables of one space: tags and edge types, their properties as
// columns. A tag starts with _vid (the vertex ID), an edge type with _src,
// _dst and _rank (its key).
const spaceTables = async (session, space) => {
  await exec(session, `USE ${quote(space)}`);
  let vidType = 'vid';
  try {
    const described = rowsOf(await exec(session, `DESCRIBE SPACE ${quote(space)}`))[0];
    if (described && described['Vid Type']) vidType = String(described['Vid Type']).toLowerCase();
  } catch {
    // Older servers: the type stays "vid".
  }
  const tags = columnValues(await exec(session, 'SHOW TAGS'));
  const edges = columnValues(await exec(session, 'SHOW EDGES'));
  const indexes = await indexesOf(session);
  const stats = await statsOf(session);
  const tables = [];
  const make = async (kind, name) => {
    const described = rowsOf(await exec(session, `DESCRIBE ${kind === 'tag' ? 'TAG' : 'EDGE'} ${quote(name)}`));
    const indexed = indexes.get(`${kind}:${name}`) || new Map();
    const keys =
      kind === 'tag'
        ? [['_vid', vidType]]
        : [
            ['_src', vidType],
            ['_dst', vidType],
            ['_rank', 'int64'],
          ];
    const columns = keys.map(([key, type], index) =>
      column(key, type, index, {
        key: index + 1,
        nullable: false,
        properties: [
          { key: 'kind', value: kind === 'tag' ? 'vertex ID' : key === '_rank' ? 'edge rank' : key === '_src' ? 'source vertex ID' : 'destination vertex ID' },
          // An index on the whole tag or edge type shows on its first key column.
          ...(index === 0 && indexed.has('') ? [{ key: 'index', value: indexed.get('').join(', ') }] : []),
        ],
      }),
    );
    described.forEach((row) => {
      const properties = [{ key: 'kind', value: 'property' }];
      if (row.Default !== null && row.Default !== undefined) properties.push({ key: 'default', value: String(row.Default) });
      if (row.Comment) properties.push({ key: 'comment', value: String(row.Comment) });
      if (indexed.has(row.Field)) properties.push({ key: 'index', value: indexed.get(row.Field).join(', ') });
      columns.push(
        column(String(row.Field), String(row.Type), columns.length, {
          nullable: String(row.Null).toUpperCase() !== 'NO',
          properties,
        }),
      );
    });
    const table = { name, type: 'TABLE', schema: space, columns };
    const count = stats.get(`${kind}:${name}`);
    if (count !== undefined && count !== null) table.rowCount = Number(count);
    tables.push(table);
  };
  for (const tag of tags) {
    // eslint-disable-next-line no-await-in-loop
    await make('tag', tag);
  }
  for (const edge of edges) {
    // eslint-disable-next-line no-await-in-loop
    await make('edge', edge);
  }
  return tables;
};

const listSpaceNames = async (session) => columnValues(await exec(session, 'SHOW SPACES')).map(String).sort();

// The Data tree: every graph space (the first 50) as a schema, with its
// tags and edge types as tables.
const extractSchema = async (conn) => {
  let session = null;
  try {
    session = await openSession(conn);
    const names = (await listSpaceNames(session)).slice(0, MAX_SPACES);
    const chosen = spaceOf(conn);
    if (chosen && !names.includes(chosen)) names.unshift(chosen);
    const tables = [];
    for (const space of names) {
      try {
        // eslint-disable-next-line no-await-in-loop
        tables.push(...(await spaceTables(session, space)));
      } catch (error) {
        // A space this user may not read is left out; the chosen one is not.
        if (space === chosen) throw error;
      }
    }
    return { tables };
  } catch (error) {
    throw new Error(messageOf(error, conn));
  } finally {
    if (session) session.close();
  }
};

// The graph spaces, for the form's picker.
const listSpaces = async (conn) => {
  await validate(conn);
  let session = null;
  try {
    session = await openSession(conn);
    return await listSpaceNames(session);
  } catch (error) {
    throw new Error(messageOf(error, conn));
  } finally {
    if (session) session.close();
  }
};

const sameTarget = (a, b) =>
  hostOf(a).toLowerCase() === hostOf(b).toLowerCase() && portOf(a) === portOf(b) && spaceOf(a) === spaceOf(b);

const nameHint = (conn) => spaceOf(conn) || hostOf(conn).split('.')[0] || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to NebulaGraph, a distributed graph database; queries are nGQL (which includes openCypher MATCH), NOT SQL. ' +
  'Data lives in graph spaces; vertices carry tags (like labels, with typed properties) and edges have one edge type each, a source, a destination and a rank. ' +
  'Pick a space first with USE space_name; several statements separated by semicolons run in order and the last one\'s result is shown. ' +
  'openCypher: MATCH (a:airport)-[f:flight]->(b:airport) WHERE f.price < 300 RETURN a.airport.city AS from_city, b.airport.city AS to_city, f.price AS price ORDER BY price LIMIT 25. ' +
  'Note that a vertex property is read as v.tag.prop (a.airport.city), an edge property as e.prop, the vertex ID as id(v), and edge ends as src(e), dst(e). ' +
  'A MATCH or LOOKUP over every vertex of a tag needs a tag index (or a LIMIT); starting from IDs needs none: MATCH (v) WHERE id(v) == "SFO" RETURN v. ' +
  'Native nGQL: GO FROM "SFO" OVER flight YIELD dst(edge) AS dest, properties(edge).carrier AS carrier; GO 2 STEPS FROM ...; ' +
  'LOOKUP ON airport WHERE airport.city == "Boston" YIELD id(vertex) AS vid; FETCH PROP ON airport "SFO", "JFK" YIELD properties(vertex); ' +
  'FIND SHORTEST PATH FROM "SFO" TO "BOS" OVER flight YIELD path AS p; GET SUBGRAPH 1 STEPS FROM "SFO" YIELD VERTICES AS v, EDGES AS e. ' +
  'Pipes pass results on: GO FROM "SFO" OVER flight YIELD dst(edge) AS d | GROUP BY $-.d YIELD $-.d, count(*) AS n | ORDER BY $-.n DESC | LIMIT 10. ' +
  'Schema: SHOW SPACES, SHOW TAGS, SHOW EDGES, DESCRIBE TAG t, DESCRIBE EDGE e, SHOW TAG INDEXES. Names are case sensitive and quoted with backticks; strings use double quotes. ' +
  'Return properties for tabular results; a whole vertex, edge or path comes back as text such as ("SFO" :airport{city: "San Francisco"}). ' +
  'The Data tree shows spaces as schemas, tags and edge types as tables, with _vid (tags) or _src, _dst, _rank (edge types) before the properties. Always add LIMIT to exploratory queries.';

exports.activate = (api) => {
  // From here on Studio can save, test and query NebulaGraph connections and
  // show their spaces, tags and edge types. NebulaGraph has no dbt adapter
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
    dispose: () => {},
    integrations: {},
  });
  // The form's space picker. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('nebulagraph:list-spaces', async (_event, conn) => {
    try {
      return { ok: true, items: await listSpaces(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('NebulaGraph connections are available');
};

exports.deactivate = () => {};

// For the extension's own tests.
exports.internals = {
  descriptor,
  validate,
  test,
  query,
  extractSchema,
  listSpaces,
  killQueries,
  openSession,
  studioPaging,
  splitStatements,
  withRowCap,
  parseTreeSql,
  treeToNgql,
  scan,
  quote,
  display,
  toCell,
  toTable,
  doneRow,
  durationText,
  messageOf,
  sameTarget,
  nameHint,
  agentHint,
  hooks,
  MAX_ROWS,
};
