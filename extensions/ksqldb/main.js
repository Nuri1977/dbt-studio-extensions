// Main-process half of the ksqlDB extension: how Studio reaches ksqlDB, the
// streaming SQL engine on Apache Kafka, to browse and query it.
//
// Everything goes over ksqlDB's REST API with Node's own http and https
// modules (HTTP/1.1), so the extension has no driver to bundle and installs
// as it is:
//
//   POST /query-stream  SELECT and PRINT, over HTTP/2 (node:http2; h2c
//                       on plain HTTP, ALPN on HTTPS). A pull query (no
//                       EMIT CHANGES) ends by itself; a push query (EMIT
//                       CHANGES) runs until its own LIMIT, the
//                       connection's row limit or time limit, or Stop. The
//                       answer is read line by line: a header ({ queryId,
//                       columnNames, columnTypes }), then one JSON array per
//                       row.
//   POST /close-query   ends a push query, on the same HTTP/2 connection,
//                       when the row or time limit is reached or on Stop.
//   POST /ksql          every other statement: SHOW, LIST, DESCRIBE,
//                       EXPLAIN, CREATE, INSERT, DROP, TERMINATE, ...
//   GET  /info          the server's version, for Test Connection.
//
// Ending a push query: /close-query with the query's id (from the header),
// then the stream is closed. ksqlDB lists a push query whose connection was
// only dropped for a while longer (up to a minute was seen), so the
// extension waits for the header before it stops a query. A server that
// does not take HTTP/2 is read over HTTP/1.1, where the request is dropped
// (/close-query is refused over HTTP/1.1: "On wrong context or worker").
// The extension never terminates a query: persistent queries (CREATE ... AS
// SELECT) keep running until you TERMINATE them.
//
// A saved connection looks like:
//   { type: 'ksqldb', name, host, port, ssl, trustServerCertificate,
//     username, password, offsetReset, pushRowLimit, pushSeconds }
//
// username and password are optional (Basic auth, for a server with HTTP
// Basic authentication or an API key and secret). offsetReset is where
// push queries and PRINT start ('earliest' or 'latest').
//
// This is a browse and query connection: there is no dbt adapter for
// ksqlDB and no Rosetta JDBC URL.

const http = require('node:http');
const https = require('node:https');
const http2 = require('node:http2');

const DEFAULT_PORT = 8088;
const CONNECT_TIMEOUT_MS = 30000;
// The most rows a pull query shows; the answer is dropped past that.
const MAX_ROWS = 10000;
// Defaults for push queries (EMIT CHANGES) and PRINT, which run until
// stopped: the rows to show and the seconds to wait for them.
const DEFAULT_PUSH_ROWS = 100;
const DEFAULT_PUSH_SECONDS = 10;
const MAX_PUSH_SECONDS = 600;
// How long to wait for /close-query's answer.
const CLOSE_QUERY_MS = 3000;
// How long Stop waits for a push query's header before dropping it anyway.
const HEADER_WAIT_MS = 5000;
const USER_AGENT = 'rosetta-dbt-studio-ksqldb/0.1.0';
const OFFSETS = ['earliest', 'latest'];
// The Data tree's schemas.
const STREAMS = 'STREAMS';
const TABLES = 'TABLES';
const TOPICS = 'TOPICS';

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'ksqldb',
  displayName: 'ksqlDB',
  aliases: ['ksql', 'kafka-sql'],
  // No dbt adapter exists for ksqlDB.
  capabilities: { dbt: false },
  // ksqlDB: `backtick` quotes, unquoted names folded to upper case.
  sql: { rules: { quote: 'backtick', folding: 'upper', limit: 'limit' } },
  lineageDialect: 'generic',
};

const trimmed = (value) => (value == null ? '' : String(value).trim());
const isSecure = (conn) => conn.ssl === true;
const hostOf = (conn) => trimmed(conn.host).replace(/^https?:\/\//i, '').replace(/\/+$/, '');
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const offsetOf = (conn) => (OFFSETS.includes(conn.offsetReset) ? conn.offsetReset : 'earliest');
const pushRowsOf = (conn) => {
  const n = Number(conn.pushRowLimit);
  return Number.isInteger(n) && n > 0 ? Math.min(n, MAX_ROWS) : DEFAULT_PUSH_ROWS;
};
const pushSecondsOf = (conn) => {
  const n = Number(conn.pushSeconds);
  return Number.isFinite(n) && n > 0 ? Math.min(n, MAX_PUSH_SECONDS) : DEFAULT_PUSH_SECONDS;
};

// --------------------------------------------------------- the transport

// One HTTP request. With `onLine`, the answer is handed over line by line
// as it comes (for /query-stream); onLine returns false to drop the request
// (a row cap reached), and the answer then resolves with stopped: true.
// Replaced in the tests.
const realTransport = (options, body, { signal, onLine } = {}) =>
  new Promise((resolve, reject) => {
    const client = options.protocol === 'https:' ? https : http;
    let connected = false;
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      fn(value);
    };
    const request = client.request({ ...options, agent: false }, (response) => {
      const chunks = [];
      let pending = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => {
        if (!onLine || response.statusCode >= 300) {
          chunks.push(chunk);
          return;
        }
        pending += chunk;
        let newline = pending.indexOf('\n');
        while (newline >= 0) {
          const line = pending.slice(0, newline);
          pending = pending.slice(newline + 1);
          if (line.trim() && onLine(line) === false) {
            finish(resolve, { status: response.statusCode, headers: response.headers, body: '', stopped: true });
            request.destroy();
            return;
          }
          newline = pending.indexOf('\n');
        }
      });
      response.on('end', () => {
        if (onLine && response.statusCode < 300 && pending.trim()) onLine(pending);
        finish(resolve, { status: response.statusCode, headers: response.headers, body: chunks.join('') });
      });
      response.on('error', (error) => finish(reject, error));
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
      finish(reject, error);
    });
    request.on('close', () => {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
    });
    request.end(body);
  });

// The same over HTTP/2, for /query-stream. When the request is to stop (a
// row cap reached, the time limit, Stop), /close-query is sent on the same
// connection with the query's id (queryIdOf), then the stream is closed.
const realStreamTransport = (options, body, { signal, onLine, queryIdOf } = {}) =>
  new Promise((resolve, reject) => {
    const secure = options.protocol === 'https:';
    const session = http2.connect(
      `${options.protocol}//${options.hostname}:${options.port}`,
      secure ? { rejectUnauthorized: options.rejectUnauthorized, servername: options.servername } : {},
    );
    const headers = Object.fromEntries(Object.entries(options.headers || {}).map(([key, value]) => [key.toLowerCase(), value]));
    let connected = false;
    let settled = false;
    let stopping = false;
    let responded = false;
    let status = 0;
    const chunks = [];
    let pending = '';
    const located = (error) => Object.assign(error, { address: error.address || options.hostname, port: error.port || options.port, beforeResponse: !responded });
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      session.close();
      setTimeout(() => session.destroy(), 1000).unref();
      fn(value);
    };
    const timer = setTimeout(() => {
      if (!connected) {
        finish(reject, located(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })));
        session.destroy();
      }
    }, CONNECT_TIMEOUT_MS);
    session.once('connect', () => {
      connected = true;
    });
    session.on('error', (error) => finish(reject, located(error)));
    const stream = session.request({ ':method': options.method, ':path': options.path, ...headers });
    // Ends the query on the server, then the stream; then `outcome`.
    const stop = async (outcome) => {
      if (stopping) return;
      stopping = true;
      const id = queryIdOf && queryIdOf();
      if (id && !session.destroyed && !session.closed) {
        await new Promise((done) => {
          const wait = setTimeout(done, CLOSE_QUERY_MS);
          const over = () => {
            clearTimeout(wait);
            done();
          };
          try {
            const close = session.request({
              ':method': 'POST',
              ':path': '/close-query',
              'content-type': 'application/json',
              ...(headers.authorization ? { authorization: headers.authorization } : {}),
              'user-agent': USER_AGENT,
            });
            close.on('error', over);
            close.on('close', over);
            close.resume();
            close.end(JSON.stringify({ queryId: id }));
          } catch {
            over();
          }
        });
      }
      if (!stream.destroyed) stream.close(http2.constants.NGHTTP2_CANCEL);
      outcome();
    };
    const onAbort = () => stop(() => finish(reject, Object.assign(new Error('Query cancelled'), { cancelled: true })));
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    stream.on('response', (answer) => {
      responded = true;
      status = Number(answer[':status']);
    });
    stream.setEncoding('utf8');
    stream.on('data', (chunk) => {
      if (stopping) return;
      if (!onLine || status >= 300) {
        chunks.push(chunk);
        return;
      }
      pending += chunk;
      let newline = pending.indexOf('\n');
      while (newline >= 0) {
        const line = pending.slice(0, newline);
        pending = pending.slice(newline + 1);
        if (line.trim() && onLine(line) === false) {
          stop(() => finish(resolve, { status, headers: {}, body: '', stopped: true }));
          return;
        }
        newline = pending.indexOf('\n');
      }
    });
    stream.on('end', () => {
      if (stopping) return;
      if (onLine && status < 300 && pending.trim()) onLine(pending);
      finish(resolve, { status, headers: {}, body: chunks.join('') });
    });
    stream.on('error', (error) => {
      if (!stopping) finish(reject, located(error));
    });
    stream.end(body);
  });

let transport = null;
const send = (options, body, extra) => (transport || realTransport)(options, body, extra || {});
let streamTransport = null;
const sendStream = (options, body, extra) => (streamTransport || realStreamTransport)(options, body, extra || {});

// HTTP/2 errors that mean the server (or a proxy before it) does not speak
// it: /query-stream is then read over HTTP/1.1.
const notHttp2 = (error) =>
  Boolean(error && error.beforeResponse && /^(ERR_HTTP2_|ECONNRESET$|EPROTO$|ERR_SSL_)/.test(String(error.code || '')) && !/certificate/i.test(error.message || ''));

const requestOptions = (conn, method, path, extraHeaders = {}) => {
  const secure = isSecure(conn);
  const headers = { 'User-Agent': USER_AGENT, ...extraHeaders };
  const user = trimmed(conn.username);
  if (user) headers.Authorization = `Basic ${Buffer.from(`${user}:${conn.password == null ? '' : conn.password}`).toString('base64')}`;
  const options = { protocol: secure ? 'https:' : 'http:', hostname: hostOf(conn), port: portOf(conn), path, method, headers };
  if (secure) {
    options.rejectUnauthorized = conn.trustServerCertificate !== true;
    options.servername = options.hostname;
  }
  return options;
};

// JSON.parse, except that whole numbers too big for a JavaScript number
// (BIGINT past 2^53) come back as their text, so no digit is lost.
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

const parseBody = (text) => {
  const body = String(text || '').trim();
  if (!body) return null;
  try {
    return parseJson(body);
  } catch {
    return { raw: body };
  }
};

// ksqlDB's error answers: { "@type": "statement_error", error_code,
// message, statementText } (HTTP 400), 401 for a wrong sign-in, 403 for a
// user without access.
const errorFrom = (status, json) => {
  if (status === 401) return Object.assign(new Error('The user name or password was not accepted'), { auth: true, status });
  if (status === 403) {
    return Object.assign(new Error(`The user has no access to this${json && json.message ? `: ${json.message}` : ''}`), { auth: true, status });
  }
  const message = json && (json.message || json.raw);
  return Object.assign(new Error(message ? String(message).trim() : `ksqlDB answered HTTP ${status}`), {
    status,
    errorCode: json && json.error_code,
  });
};

const isErrorEntity = (json) => Boolean(json && typeof json === 'object' && !Array.isArray(json) && /error/i.test(json['@type'] || ''));

// POST /ksql with one statement: the answer's entities.
const runKsql = async (conn, statement, { signal, properties = {}, sequence } = {}) => {
  const payload = { ksql: `${statement};`, streamsProperties: properties };
  if (sequence !== undefined && sequence !== null) payload.commandSequenceNumber = sequence;
  const body = JSON.stringify(payload);
  const response = await send(
    requestOptions(conn, 'POST', '/ksql', {
      Accept: 'application/vnd.ksql.v1+json',
      'Content-Type': 'application/vnd.ksql.v1+json; charset=utf-8',
      'Content-Length': Buffer.byteLength(body),
    }),
    body,
    { signal },
  );
  const json = parseBody(response.body);
  if (response.status >= 300 || isErrorEntity(json)) throw errorFrom(response.status, json);
  if (!Array.isArray(json)) throw new Error(`ksqlDB did not answer with JSON: ${String(response.body || '').slice(0, 300)}`);
  const failed = json.find(isErrorEntity);
  if (failed) throw errorFrom(400, failed);
  return json;
};

// ----------------------------------------------------- reading statements

// Walks `text` and calls visit(kind, start, end) for each piece: 'word',
// 'string', 'quoted', 'comment', 'space', 'open', 'close', 'semicolon',
// 'other'.
// 'single' quoted strings, `backtick` names (a doubled quote escapes) and
// -- and /* */ comments are one piece each.
function scan(text, visit) {
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '-' && text[i + 1] === '-') {
      const end = text.indexOf('\n', i);
      const stop = end < 0 ? text.length : end;
      visit('comment', i, stop);
      i = stop;
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      const stop = end < 0 ? text.length : end + 2;
      visit('comment', i, stop);
      i = stop;
    } else if (c === "'" || c === '`' || c === '"') {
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
      visit(c === "'" ? 'string' : 'quoted', i, Math.min(j + 1, text.length));
      i = j + 1;
    } else if (/\s/.test(c)) {
      let j = i;
      while (j < text.length && /\s/.test(text[j])) j += 1;
      visit('space', i, j);
      i = j;
    } else if (/[A-Za-z_]/.test(c)) {
      let j = i;
      while (j < text.length && /[A-Za-z0-9_]/.test(text[j])) j += 1;
      visit('word', i, j);
      i = j;
    } else {
      visit(c === '(' ? 'open' : c === ')' ? 'close' : c === ';' ? 'semicolon' : 'other', i, i + 1);
      i += 1;
    }
  }
}

// The statements of a run, without their `;`: ksqlDB's query API takes one
// at a time. A statement of comments only is left out.
function splitStatements(text) {
  const sql = String(text || '');
  const statements = [];
  let start = 0;
  let words = 0;
  scan(sql, (kind, from, to) => {
    if (kind === 'semicolon') {
      if (words) statements.push(sql.slice(start, from).trim());
      start = to;
      words = 0;
    } else if (kind !== 'comment' && kind !== 'space') {
      words += 1;
    }
  });
  if (words) statements.push(sql.slice(start).trim());
  return statements.filter(Boolean);
}

// The words of `text` outside parentheses, strings and comments, upper case,
// with where they start.
function topLevelWords(text) {
  const sql = String(text || '');
  const words = [];
  let depth = 0;
  scan(sql, (kind, from, to) => {
    if (kind === 'open') depth += 1;
    else if (kind === 'close') depth -= 1;
    else if (kind === 'word' && depth === 0) words.push({ word: sql.slice(from, to).toUpperCase(), at: from });
  });
  return words;
}

// What a statement is: 'pull' (SELECT that ends by itself), 'push'
// (SELECT ... EMIT CHANGES or EMIT FINAL), 'print' (PRINT a topic), 'set'
// and 'unset' (a property for the next statements of the run), or 'ksql'.
function kindOf(statement) {
  const words = topLevelWords(statement).map((w) => w.word);
  const first = words[0] || '';
  if (first === 'SELECT') {
    const emit = words.indexOf('EMIT');
    return emit >= 0 && ['CHANGES', 'FINAL'].includes(words[emit + 1]) ? 'push' : 'pull';
  }
  if (first === 'PRINT') return 'print';
  if (first === 'SET') return 'set';
  if (first === 'UNSET') return 'unset';
  return 'ksql';
}

const hasLimit = (statement) => topLevelWords(statement).some((w) => w.word === 'LIMIT');

// SET 'name' = 'value' and UNSET 'name', as the ksqlDB CLI takes them.
const SET_STATEMENT = /^SET\s+'((?:[^']|'')+)'\s*=\s*'((?:[^']|'')*)'\s*$/i;
const UNSET_STATEMENT = /^UNSET\s+'((?:[^']|'')+)'\s*$/i;

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a cell with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// ksqlDB has no subqueries: the cell is unwrapped, a SELECT without its own
// LIMIT gets `LIMIT n` (after EMIT CHANGES, where ksqlDB wants it), and the
// rows are cut to n.

const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;

function studioPaging(sql) {
  if (typeof sql !== 'string') return { sql, cap: null };
  const wrapped = ROW_CAP_WRAPPER.exec(sql);
  if (!wrapped) return { sql, cap: null };
  return { sql: wrapped[1].replace(/[\s;]+$/, ''), cap: Number(wrapped[2]) };
}

const withLimit = (statement, cap) => {
  if (!cap || hasLimit(statement)) return statement;
  return `${statement.replace(/\s+$/, '')}\nLIMIT ${cap}`;
};

// --------------------------------------------------- the Data tree's SQL
// The Data tree shows streams under STREAMS, tables under TABLES and Kafka
// topics under TOPICS, and Studio's menu writes a qualified name
// (SELECT * FROM STREAMS.FLIGHTS LIMIT 100). ksqlDB names have no
// qualifier, so after FROM or JOIN the STREAMS. and TABLES. go; a topic is
// read with PRINT.

const IDENT = '(?:`(?:[^`]|``)+`|[A-Za-z_][A-Za-z0-9_]*)';
const unquote = (name) => (/^`[\s\S]*`$/.test(name) ? name.slice(1, -1).replace(/``/g, '`') : name);
const QUALIFIED = new RegExp(`\\b(FROM|JOIN)(\\s+)(\`?)(STREAMS|TABLES)\\3\\s*\\.\\s*(?=${IDENT})`, 'gi');
const TOPIC_SELECT = new RegExp(`^SELECT\\s+\\*\\s+FROM\\s+(\`?)TOPICS\\1\\s*\\.\\s*(${IDENT})(?:\\s+LIMIT\\s+(\\d+))?\\s*$`, 'i');
const TOPIC_REF = /\b(FROM|JOIN)\s+`?TOPICS`?\s*\./i;

// Puts right the names outside 'strings'.
const outsideStrings = (sql, change) =>
  String(sql)
    .split(/('(?:[^']|'')*')/)
    .map((part, index) => (index % 2 === 1 ? part : change(part)))
    .join('');

function studioRefs(statement) {
  const topic = TOPIC_SELECT.exec(String(statement).trim());
  if (topic) {
    const name = unquote(topic[2]).replace(/'/g, "''");
    return `PRINT '${name}' FROM BEGINNING${topic[3] ? ` LIMIT ${Number(topic[3])}` : ''}`;
  }
  const fixed = outsideStrings(statement, (part) => part.replace(QUALIFIED, '$1$2'));
  if (TOPIC_REF.test(fixed.replace(/'(?:[^']|'')*'/g, "''"))) {
    throw new Error(
      "A Kafka topic has no columns to query with SQL: read it with PRINT 'topic' FROM BEGINNING LIMIT 10, or make a stream on it (CREATE STREAM ... WITH (KAFKA_TOPIC='topic', VALUE_FORMAT='JSON')).",
    );
  }
  return fixed;
}

// ------------------------------------------------------------- results

// A value for the grid: numbers as numbers (BIGINT past 2^53 as exact
// text), STRUCT, MAP and ARRAY as JSON text, the rest as ksqlDB sent it
// (TIMESTAMP 2026-12-01T08:00:00.000, DATE, TIME, BYTES in base64).
const toCell = (value) => {
  if (value === null || value === undefined) return null;
  if (typeof value === 'object') return JSON.stringify(value);
  return value;
};

// Column names for a row object: repeated ones get a suffix.
const uniqueNames = (names) => {
  const seen = new Map();
  return names.map((base, index) => {
    const name = base == null || base === '' ? `column${index + 1}` : String(base);
    const count = seen.get(name) || 0;
    seen.set(name, count + 1);
    return count === 0 ? name : `${name}_${count + 1}`;
  });
};

// A type in ksqlDB's words from a schema of DESCRIBE:
// STRUCT<`A` INTEGER, `B` STRING>, ARRAY<DOUBLE>, MAP<STRING, INTEGER>,
// DECIMAL(10, 2).
const typeText = (schema) => {
  if (!schema || typeof schema !== 'object') return '';
  const type = String(schema.type || '');
  if (type === 'STRUCT') {
    return `STRUCT<${(schema.fields || []).map((f) => `\`${f.name}\` ${typeText(f.schema)}`).join(', ')}>`;
  }
  if (type === 'ARRAY') return `ARRAY<${typeText(schema.memberSchema)}>`;
  if (type === 'MAP') return `MAP<STRING, ${typeText(schema.memberSchema)}>`;
  if (type === 'DECIMAL' && schema.parameters) return `DECIMAL(${schema.parameters.precision}, ${schema.parameters.scale})`;
  return type;
};

// Row objects as a grid: the columns are every key, in order of
// appearance; nested values become JSON text.
const objectTable = (objects) => {
  const names = [];
  const types = new Map();
  objects.forEach((object) =>
    Object.entries(object).forEach(([key, value]) => {
      if (!names.includes(key)) names.push(key);
      if (!types.get(key) && value !== null && value !== undefined) {
        types.set(key, typeof value === 'number' ? (Number.isInteger(value) ? 'BIGINT' : 'DOUBLE') : typeof value === 'boolean' ? 'BOOLEAN' : 'STRING');
      }
    }),
  );
  return {
    fields: names.map((name) => ({ name, type: types.get(name) || 'STRING' })),
    data: objects.map((object) => Object.fromEntries(names.map((name) => [name, toCell(object[name])]))),
  };
};

const OK_TABLE = () => ({ fields: [{ name: 'result', type: 'STRING' }], data: [{ result: 'OK' }] });

// One entity of a /ksql answer as a grid.
const entityTable = (entity) => {
  if (!entity || typeof entity !== 'object') return OK_TABLE();
  const type = entity['@type'];
  if (type === 'sourceDescription' && entity.sourceDescription) {
    return objectTable(
      (entity.sourceDescription.fields || []).map((field) => ({
        column: field.name,
        type: typeText(field.schema),
        key: field.type === 'KEY' ? 'KEY' : '',
      })),
    );
  }
  if (type === 'kafka_topics') {
    return objectTable(
      (entity.topics || []).map((topic) => ({
        name: topic.name,
        partitions: (topic.replicaInfo || []).length,
        replicas: (topic.replicaInfo || [])[0] === undefined ? null : topic.replicaInfo[0],
      })),
    );
  }
  if (type === 'queries') {
    return objectTable(
      (entity.queries || []).map((q) => ({
        id: q.id,
        queryType: q.queryType,
        state: q.state,
        sinks: (q.sinks || []).join(', '),
        queryString: q.queryString,
      })),
    );
  }
  if (type === 'source_descriptions') {
    return objectTable(
      (entity.sourceDescriptions || []).map((s) => ({
        name: s.name,
        type: s.type,
        topic: s.topic,
        keyFormat: s.keyFormat,
        valueFormat: s.valueFormat,
        columns: (s.fields || []).map((f) => `${f.name} ${typeText(f.schema)}${f.type === 'KEY' ? ' KEY' : ''}`).join(', '),
      })),
    );
  }
  if (type === 'currentStatus') {
    const status = entity.commandStatus || {};
    return objectTable([{ status: status.status || 'SUCCESS', message: status.message || '', commandId: entity.commandId || '' }]);
  }
  const list = Object.entries(entity).find(
    ([key, value]) => key !== 'warnings' && Array.isArray(value) && value.length && value.every((item) => item && typeof item === 'object'),
  );
  if (list) return objectTable(list[1]);
  const scalars = Object.fromEntries(
    Object.entries(entity).filter(([key, value]) => !['@type', 'warnings', 'statementText'].includes(key) && !Array.isArray(value)),
  );
  return Object.keys(scalars).length ? objectTable([scalars]) : OK_TABLE();
};

// A line of PRINT: rowtime: 2026/12/01 08:00:00.000 Z, key: AA100,
// value: {...}, partition: 0 (some versions add offset).
const PRINT_LINE = /^rowtime: (.*?), key: (.*?), value: (.*?)(?:, partition: (-?\d+))?(?:, offset: (\d+))?$/;
const PRINT_FIELDS = [
  { name: 'rowtime', type: 'STRING' },
  { name: 'key', type: 'STRING' },
  { name: 'value', type: 'STRING' },
  { name: 'partition', type: 'INTEGER' },
];
const printRow = (line) => {
  const match = PRINT_LINE.exec(line.trim());
  if (!match) return null;
  return { rowtime: match[1], key: match[2], value: match[3], partition: match[4] === undefined ? null : Number(match[4]) };
};

// ------------------------------------------------------- /query-stream

// One SELECT or PRINT through POST /query-stream: { table, queryId, limited }.
// A pull query is read to its end (at most `cap` rows); a push query or
// PRINT until `cap` rows or `seconds` have passed, then dropped.
const runQueryStream = async (conn, statement, { kind, properties, signal, cap, seconds }) => {
  const body = JSON.stringify({ sql: `${statement};`, properties });
  const streaming = kind !== 'pull';
  const controller = new AbortController();
  let header = null;
  let dropWanted = false;
  let fallback = null;
  // Ends the request. A push query is ended only once ksqlDB has sent its
  // header, which holds the query id that /close-query needs (a push query
  // dropped sooner was seen to stay listed in SHOW QUERIES).
  const drop = () => {
    if (kind !== 'push' || header) {
      controller.abort();
      return;
    }
    dropWanted = true;
    if (!fallback) fallback = setTimeout(() => controller.abort(), HEADER_WAIT_MS);
  };
  const onAbort = () => drop();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  let streamError = null;
  const rows = [];
  let limited = false;
  let timer = null;
  if (streaming) {
    timer = setTimeout(() => {
      limited = true;
      drop();
    }, seconds * 1000);
  }
  const onLine = (line) => {
    if (kind === 'print') {
      const row = printRow(line);
      if (row) rows.push(row);
    } else {
      const json = parseBody(line.replace(/,\s*$/, ''));
      if (Array.isArray(json)) rows.push(json);
      else if (isErrorEntity(json)) {
        streamError = errorFrom(400, json);
        return false;
      } else if (json && json.columnNames) {
        header = json;
        if (dropWanted) return false;
      }
    }
    if (rows.length >= cap) {
      limited = rows.length >= cap;
      return false;
    }
    return true;
  };
  let response;
  try {
    const options = requestOptions(conn, 'POST', '/query-stream', {
      Accept: 'application/vnd.ksqlapi.delimited.v1',
      'Content-Type': 'application/vnd.ksqlapi.delimited.v1',
      'Content-Length': Buffer.byteLength(body),
    });
    const extra = { signal: controller.signal, onLine, queryIdOf: () => header && header.queryId };
    try {
      response = await sendStream(options, body, extra);
    } catch (error) {
      // No HTTP/2 there: the same over HTTP/1.1.
      if (!notHttp2(error) || controller.signal.aborted) throw error;
      response = await send(options, body, extra);
    }
  } catch (error) {
    // The time limit of a push query ends it with what came.
    if (!(limited && controller.signal.aborted && !(signal && signal.aborted))) {
      throw error;
    }
    response = { status: 200, stopped: true };
  } finally {
    clearTimeout(timer);
    clearTimeout(fallback);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
  if (response.status >= 300) throw errorFrom(response.status, parseBody(response.body));
  if (streamError) throw streamError;
  const queryId = header && header.queryId;
  if (signal && signal.aborted) throw Object.assign(new Error('Query cancelled'), { cancelled: true });
  if (kind === 'print') return { table: { fields: PRINT_FIELDS, data: rows.slice(0, cap) }, queryId, limited };
  const names = uniqueNames((header && header.columnNames) || (rows[0] || []).map((_, i) => `column${i + 1}`));
  const types = (header && header.columnTypes) || [];
  return {
    table: {
      fields: names.map((name, i) => ({ name, type: String(types[i] || '') })),
      data: rows.slice(0, cap).map((row) => Object.fromEntries(names.map((name, i) => [name, toCell(row[i])]))),
    },
    queryId,
    limited,
  };
};

// ----------------------------------------------------- what Studio calls

const validate = async (conn) => {
  if (!hostOf(conn)) throw new Error('Host is required');
  const port = Number(conn.port === undefined || conn.port === '' ? DEFAULT_PORT : conn.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Port must be a number from 1 to 65535');
  if (conn.offsetReset !== undefined && conn.offsetReset !== '' && !OFFSETS.includes(conn.offsetReset)) {
    throw new Error(`Push queries start from must be one of ${OFFSETS.join(', ')}`);
  }
};

// Errors in words a user can act on.
const messageOf = (error) => {
  if (!error) return 'Unknown error';
  if (error.code === 'ECONNREFUSED') {
    return `Nothing answers at ${error.address || 'the host'}:${error.port || ''}. Is ksqlDB running, with its REST API on this port (8088 by default)?`;
  }
  if (error.code === 'ENOTFOUND') return `The host ${error.hostname || error.address || ''} was not found`;
  if (error.code === 'ETIMEDOUT') return `Could not reach ${error.address || 'the host'}:${error.port || ''} within 30 seconds`;
  if (error.code === 'ECONNRESET' || error.code === 'EPROTO' || error.code === 'HPE_INVALID_CONSTANT') {
    return `${error.message}. Is "Use HTTPS" set the way the server listens (listeners=https://...)?`;
  }
  if (/self[- ]signed|unable to verify|certificate/i.test(error.message || '')) {
    return `${error.message}. For a server with its own certificate, tick "Trust the server certificate".`;
  }
  if (/pull queries? (on|for) streams? .*(disabled|not supported)|Pull queries don't support/i.test(error.message || '')) {
    return `${error.message}. Add EMIT CHANGES to run it as a push query.`;
  }
  return error.message || String(error);
};

// The server's facts from GET /info: { version, kafkaClusterId,
// ksqlServiceId, serverStatus }.
const serverInfo = async (conn) => {
  const response = await send(requestOptions(conn, 'GET', '/info', { Accept: 'application/json' }));
  const json = parseBody(response.body);
  if (response.status >= 300) throw errorFrom(response.status, json);
  return (json && json.KsqlServerInfo) || {};
};

// The test reads /info and runs SHOW STREAMS (which needs the sign-in).
const test = async (conn) => {
  await validate(conn);
  try {
    const info = await serverInfo(conn);
    await runKsql(conn, 'SHOW STREAMS');
    return Boolean(info.version);
  } catch (error) {
    throw new Error(messageOf(error));
  }
};

const query = async (conn, studioSql, ctx) => {
  const paged = studioPaging(studioSql);
  const controller = new AbortController();
  let cancelled = false;
  if (ctx && ctx.onCancelable) {
    // Stop drops the request: ksqlDB ends a query whose connection closes,
    // and the grid is free at once.
    ctx.onCancelable(async () => {
      cancelled = true;
      controller.abort();
    });
  }
  try {
    const statements = splitStatements(paged.sql);
    if (!statements.length) return { success: true, data: [], fields: [], rowCount: 0 };
    const properties = { 'auto.offset.reset': offsetOf(conn) };
    let sequence;
    let table = null;
    for (const original of statements) {
      if (cancelled) break;
      const statement = studioRefs(original);
      const kind = kindOf(statement);
      if (kind === 'set' || kind === 'unset') {
        const set = SET_STATEMENT.exec(statement);
        const unset = UNSET_STATEMENT.exec(statement);
        if (set) properties[set[1].replace(/''/g, "'")] = set[2].replace(/''/g, "'");
        else if (unset) delete properties[unset[1].replace(/''/g, "'")];
        else throw new Error("Write it as SET 'property' = 'value' (or UNSET 'property')");
        table = { fields: [{ name: 'property', type: 'STRING' }, { name: 'value', type: 'STRING' }], data: [] };
        table.data = Object.entries(properties).map(([property, value]) => ({ property, value }));
        continue;
      }
      if (kind === 'ksql') {
        const entities = await runKsql(conn, statement, { signal: controller.signal, properties, sequence });
        const status = entities.find((entity) => entity && entity.commandSequenceNumber !== undefined);
        if (status) sequence = status.commandSequenceNumber;
        table = entities.length ? entityTable(entities[entities.length - 1]) : OK_TABLE();
        continue;
      }
      const streaming = kind !== 'pull';
      const cap = streaming ? Math.min(paged.cap || pushRowsOf(conn), pushRowsOf(conn), MAX_ROWS) : Math.min(paged.cap || MAX_ROWS, MAX_ROWS);
      const sql = paged.cap && kind !== 'print' ? withLimit(statement, paged.cap) : statement;
      ({ table } = await runQueryStream(conn, sql, { kind, properties, signal: controller.signal, cap, seconds: pushSecondsOf(conn) }));
    }
    if (cancelled) return { success: false, error: 'Query cancelled' };
    if (!table) return { success: true, data: [], fields: [], rowCount: 0 };
    if (paged.cap) table.data = table.data.slice(0, paged.cap);
    return { success: true, data: table.data, fields: table.fields, rowCount: table.data.length };
  } catch (error) {
    if (cancelled || (error && error.cancelled)) return { success: false, error: 'Query cancelled' };
    return { success: false, error: messageOf(error) };
  }
};

// ------------------------------------------------------------ Data tree

const toStudioColumns = (fields, { keysArePrimary }) =>
  fields.map((field, index) => {
    const key = field.type === 'KEY';
    return {
      name: field.name,
      typeName: typeText(field.schema),
      ordinalPosition: index + 1,
      primaryKeySequenceId: key && keysArePrimary ? index + 1 : 0,
      columnDisplaySize: 0,
      scale: field.schema && field.schema.parameters ? Number(field.schema.parameters.scale) || 0 : 0,
      precision: field.schema && field.schema.parameters ? Number(field.schema.parameters.precision) || 0 : 0,
      // key: the column is (part of) the Kafka record's key.
      columnProperties: key ? [{ key: 'key', value: 'true' }] : [],
      autoincrement: false,
      primaryKey: key && keysArePrimary,
      nullable: !(key && keysArePrimary),
      foreignKeys: [],
    };
  });

// The columns PRINT answers for a topic.
const TOPIC_COLUMNS = PRINT_FIELDS.map((field, index) => ({
  name: field.name,
  typeName: field.type,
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

// Streams under STREAMS (as tables), tables under TABLES (as views: each is
// kept up to date from its source), with their columns, key columns marked
// (a table's key is its primary key); Kafka topics under TOPICS, with the
// columns PRINT gives. Topics whose name starts with _ (internal topics of
// Kafka and ksqlDB) are left out.
const extractSchema = async (conn) => {
  try {
    const [streamsEntity] = await runKsql(conn, 'SHOW STREAMS EXTENDED');
    const [tablesEntity] = await runKsql(conn, 'SHOW TABLES EXTENDED');
    const [topicsEntity] = await runKsql(conn, 'SHOW TOPICS');
    const describe = (entity, schema, type) =>
      ((entity && entity.sourceDescriptions) || []).map((source) => ({
        name: source.name,
        type,
        schema,
        columns: toStudioColumns(source.fields || [], { keysArePrimary: schema === TABLES }),
      }));
    const tables = [...describe(streamsEntity, STREAMS, 'TABLE'), ...describe(tablesEntity, TABLES, 'VIEW')];
    ((topicsEntity && topicsEntity.topics) || [])
      .filter((topic) => topic && topic.name && !String(topic.name).startsWith('_'))
      .forEach((topic) => tables.push({ name: topic.name, type: 'TABLE', schema: TOPICS, columns: TOPIC_COLUMNS }));
    return { tables };
  } catch (error) {
    throw new Error(messageOf(error));
  }
};

// The server's facts, for the form's Check server button.
const describeServer = async (conn) => {
  await validate(conn);
  try {
    const info = await serverInfo(conn);
    const [streams] = await runKsql(conn, 'SHOW STREAMS');
    const [tables] = await runKsql(conn, 'SHOW TABLES');
    return [
      `ksqlDB ${info.version || '?'} (${info.serverStatus || 'status unknown'})`,
      `Service id: ${info.ksqlServiceId || '?'}`,
      `Kafka cluster: ${info.kafkaClusterId || '?'}`,
      `${((streams && streams.streams) || []).length} streams, ${((tables && tables.tables) || []).length} tables`,
    ];
  } catch (error) {
    throw new Error(messageOf(error));
  }
};

const sameTarget = (a, b) =>
  hostOf(a).toLowerCase() === hostOf(b).toLowerCase() && portOf(a) === portOf(b) && isSecure(a) === isSecure(b);

const nameHint = (conn) => hostOf(conn).split('.')[0] || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to ksqlDB, streaming SQL on Apache Kafka, through its REST API. ' +
  'Streams (append-only, one per Kafka topic) and tables (the latest value per key) are addressed by name alone, never with a schema; ' +
  'unquoted names are folded to upper case, quote others with `backticks`; strings use \'single\' quotes. ' +
  'A pull query reads the current state and ends: SELECT * FROM flights_by_carrier WHERE carrier = \'AA\'; SELECT * FROM flights LIMIT 10. ' +
  'A push query follows new rows: SELECT carrier, dep_delay FROM flights EMIT CHANGES LIMIT 20 (LIMIT comes after EMIT CHANGES); ' +
  'Studio stops it after a row and time limit. There are no subqueries; joins are stream-stream (WITHIN a time window), stream-table and table-table on keys. ' +
  'Windowed aggregations: GROUP BY carrier with WINDOW TUMBLING (SIZE 1 HOUR), and WINDOWSTART / WINDOWEND columns. ' +
  'SHOW STREAMS, SHOW TABLES, SHOW TOPICS, SHOW QUERIES, DESCRIBE <name>, and PRINT \'topic\' FROM BEGINNING LIMIT 10 describe the server. ' +
  'Prefer reading: CREATE ... AS SELECT starts a persistent query that runs on the server until TERMINATE.';

exports.activate = (api) => {
  // From here on Studio can save, test and query ksqlDB connections and show
  // their streams, tables and topics. There is no dbt adapter and no
  // Rosetta JDBC driver for ksqlDB, so there is no dbt profile or JDBC URL.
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
  });
  // The form's Check server button. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('ksqldb:server-info', async (_event, conn) => {
    try {
      return { ok: true, items: await describeServer(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('ksqlDB connections are available');
};

exports.deactivate = () => {};

// For the extension's own tests.
exports.internals = {
  descriptor,
  validate,
  test,
  query,
  extractSchema,
  describeServer,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  requestOptions,
  parseJson,
  splitStatements,
  topLevelWords,
  kindOf,
  studioPaging,
  withLimit,
  studioRefs,
  typeText,
  entityTable,
  printRow,
  MAX_ROWS,
  DEFAULT_PUSH_ROWS,
  DEFAULT_PUSH_SECONDS,
  notHttp2,
  setTransport: (fake, fakeStream) => {
    transport = fake;
    streamTransport = fakeStream === undefined ? fake : fakeStream;
  },
};
