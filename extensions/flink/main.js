// Main-process half of the Apache Flink extension: how Studio reaches Flink
// SQL, through the Flink SQL Gateway's REST API.
//
// Flink is a stream and batch processing engine, not a database: its tables
// are definitions in a catalog (in memory, Hive, JDBC, Iceberg, Paimon...)
// that point at connectors (files, Kafka, JDBC...). The SQL Gateway
// (`bin/sql-gateway.sh`, port 8083) runs Flink SQL for remote clients:
//
//   POST   /v{n}/sessions                                     open a session
//   POST   /v{n}/sessions/:s/statements                       run a statement
//   GET    /v{n}/sessions/:s/operations/:o/result/:token      read its rows
//   POST   /v{n}/sessions/:s/operations/:o/cancel             Stop
//   DELETE /v{n}/sessions/:s/operations/:o/close              free it
//   POST   /v{n}/sessions/:s/heartbeat                        keep it open
//   DELETE /v{n}/sessions/:s                                   close
//
// It needs only Node's http and https modules, so the extension has no
// driver to bundle. API v2 or later is used (v2 brought rowFormat=JSON):
// the newest version the gateway lists at /api_versions (Flink 1.17+).
//
// A saved connection looks like:
//   { type: 'flink', name, host, port, ssl, trustServerCertificate,
//     username, password, catalog, database, mode, maxRows, streamSeconds,
//     initSql }
//
// Sessions. Each connection keeps one gateway session, so what a statement
// sets up (CREATE TABLE in an in-memory catalog, SET, USE) is there for the
// next one, as in Flink's own SQL client. A new session gets the
// connection's runtime mode (batch by default, so a SELECT finishes), runs
// the connection's "session init SQL" (CREATE CATALOG / DATABASE / TABLE
// statements, run on every new session: Flink's default catalog is in memory
// and per session) and then USE CATALOG / USE the connection's database.
// A heartbeat keeps the session open while Studio runs; a session the
// gateway dropped is opened again, init SQL included.

const http = require('node:http');
const https = require('node:https');

const DEFAULT_PORT = 8083;
const DEFAULT_TLS_PORT = 443;
const DEFAULT_CATALOG = 'default_catalog';
const DEFAULT_DATABASE = 'default_database';
const DEFAULT_MAX_ROWS = 1000;
const DEFAULT_STREAM_SECONDS = 30;
const MODES = ['batch', 'streaming'];
const CONNECT_TIMEOUT_MS = 30000;
const HEARTBEAT_MS = 60000;
const USER_AGENT = 'rosetta-dbt-studio-flink/0.1.0';
const SESSION_NAME = 'rosetta-dbt-studio';
// The oldest API with rowFormat=JSON (Flink 1.17).
const MIN_API_VERSION = 2;

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'flink',
  displayName: 'Apache Flink',
  aliases: ['apache-flink', 'flink-sql', 'flink-sql-gateway'],
  capabilities: { dbt: true },
  // Flink SQL (Calcite): `backtick` quotes, names keep their case.
  sql: { rules: { quote: 'backtick', folding: 'none', limit: 'limit' } },
  lineageDialect: 'mysql',
};

const trimmed = (value) => (value == null ? '' : String(value).trim());
const isSecure = (conn) => conn.ssl === true;
const portOf = (conn) => Number(conn.port) || (isSecure(conn) ? DEFAULT_TLS_PORT : DEFAULT_PORT);
const hostOf = (conn) => trimmed(conn.host);
const catalogOf = (conn) => trimmed(conn.catalog) || DEFAULT_CATALOG;
const databaseOf = (conn) => trimmed(conn.database) || DEFAULT_DATABASE;
const modeOf = (conn) => (MODES.includes(conn.mode) ? conn.mode : 'batch');
const maxRowsOf = (conn) => {
  const n = Number(conn.maxRows);
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_MAX_ROWS;
};
const streamSecondsOf = (conn) => {
  const n = Number(conn.streamSeconds);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_STREAM_SECONDS;
};
const quoteIdent = (name) => `\`${String(name).replace(/`/g, '``')}\``;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ------------------------------------------------------------------ dbt

// The adapter `dbt-flink-adapter` (type `flink`, by GetInData). It talks to
// the same SQL Gateway (API v1, plain HTTP, no login) and takes host, port,
// session_name, database (the Flink catalog) and schema (the Flink
// database). It runs on dbt-core 1.3, so it needs Python 3.10 or older.
// It keeps its session handle in ~/.dbt/flink-session.yml, shared by every
// project, so one thread is written.
const dbtSupport = {
  adapterType: 'flink',
  adapterPackage: 'dbt-flink-adapter',
  toProfileOutput: (conn) => ({
    type: 'flink',
    host: hostOf(conn),
    port: portOf(conn),
    session_name: `studio_${String(conn.name || 'flink').replace(/[^A-Za-z0-9_]+/g, '_')}`,
    database: catalogOf(conn),
    schema: databaseOf(conn),
    threads: 1,
  }),
  // For a dbt project that is cloned or imported: the connection settings
  // of its profiles.yml.
  fromProfileOutput: (output) => ({
    host: output.host,
    port: Number(output.port) || DEFAULT_PORT,
    catalog: output.database || DEFAULT_CATALOG,
    database: output.schema || DEFAULT_DATABASE,
    ssl: false,
    mode: 'batch',
  }),
};

// ------------------------------------------------------------- Rosetta

// Flink's JDBC driver (org.apache.flink.table.jdbc.FlinkDriver, Maven
// org.apache.flink:flink-sql-jdbc-driver-bundle) talks to the same gateway.
const rosettaSupport = {
  toJdbcUrl: (conn) =>
    `jdbc:flink://${hostOf(conn)}:${portOf(conn)}/${encodeURIComponent(catalogOf(conn))}/${encodeURIComponent(databaseOf(conn))}`,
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
      response.on('end', () => resolve({ status: response.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
      response.on('error', reject);
    });
    // Only reaching the gateway has a time limit; a result page may take as
    // long as the job needs (Stop ends it).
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

const requestOptions = (conn, method, path) => {
  const secure = isSecure(conn);
  const headers = { 'User-Agent': USER_AGENT, Accept: 'application/json' };
  if (method === 'POST') headers['Content-Type'] = 'application/json';
  // The gateway itself has no login; a user name is sent as Basic auth for
  // a gateway behind a proxy that asks for one.
  if (trimmed(conn.username)) {
    headers.Authorization = `Basic ${Buffer.from(`${trimmed(conn.username)}:${conn.password || ''}`).toString('base64')}`;
  }
  const options = { protocol: secure ? 'https:' : 'http:', hostname: hostOf(conn), port: portOf(conn), path, method, headers };
  if (secure) {
    options.rejectUnauthorized = conn.trustServerCertificate !== true;
    options.servername = options.hostname;
  }
  return options;
};

// ------------------------------------------------- JSON without rounding
// The gateway writes BIGINT and DECIMAL values as JSON numbers, which
// JSON.parse would round (9007199254740993) or cut (12.50 -> 12.5). This
// parser keeps every number as its text, in a RawNumber.

class RawNumber {
  constructor(text) {
    this.text = text;
  }
}

function parseJson(text) {
  let i = 0;
  const fail = () => {
    throw new SyntaxError(`Bad JSON at ${i}`);
  };
  const ws = () => {
    while (i < text.length && /\s/.test(text[i])) i += 1;
  };
  const value = () => {
    ws();
    const c = text[i];
    if (c === '{') {
      i += 1;
      const out = {};
      ws();
      if (text[i] === '}') {
        i += 1;
        return out;
      }
      for (;;) {
        ws();
        if (text[i] !== '"') fail();
        const key = string();
        ws();
        if (text[i] !== ':') fail();
        i += 1;
        out[key] = value();
        ws();
        if (text[i] === ',') i += 1;
        else if (text[i] === '}') {
          i += 1;
          return out;
        } else fail();
      }
    }
    if (c === '[') {
      i += 1;
      const out = [];
      ws();
      if (text[i] === ']') {
        i += 1;
        return out;
      }
      for (;;) {
        out.push(value());
        ws();
        if (text[i] === ',') i += 1;
        else if (text[i] === ']') {
          i += 1;
          return out;
        } else fail();
      }
    }
    if (c === '"') return string();
    if (text.startsWith('true', i)) {
      i += 4;
      return true;
    }
    if (text.startsWith('false', i)) {
      i += 5;
      return false;
    }
    if (text.startsWith('null', i)) {
      i += 4;
      return null;
    }
    const match = /^-?\d+(\.\d+)?([eE][+-]?\d+)?/.exec(text.slice(i, i + 400));
    if (!match) fail();
    i += match[0].length;
    return new RawNumber(match[0]);
  };
  const string = () => {
    // From the opening quote to the closing one, decoded by JSON.parse.
    let j = i + 1;
    while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
    if (j >= text.length) fail();
    const out = JSON.parse(text.slice(i, j + 1));
    i = j + 1;
    return out;
  };
  const out = value();
  ws();
  if (i !== text.length) fail();
  return out;
}

// Back to plain JavaScript (numbers as numbers), for the parts where
// rounding does not matter (errors, handles, nested values shown as text).
const plain = (value) => {
  if (value instanceof RawNumber) return Number(value.text);
  if (Array.isArray(value)) return value.map(plain);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)]));
  return value;
};

// JSON text with the numbers exactly as the gateway sent them.
const rawJson = (value) => {
  if (value instanceof RawNumber) return value.text;
  if (Array.isArray(value)) return `[${value.map(rawJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.entries(value).map(([k, v]) => `${JSON.stringify(k)}:${rawJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
};

// ------------------------------------------------------------- errors

// The gateway answers an error as { errors: ['Internal server error.',
// '<Exception on server side: ...stack...'] }. The message a user can act
// on is the first cause below the gateway's own wrappers ("SQL validation
// failed. ... Object 'x' not found"); for a failed job, the deepest cause.
const WRAPPERS = /(SqlGatewayException|SqlExecutionException|RestHandlerException|CompletionException|ExecutionException)$/;
const messageFromErrors = (errors) => {
  const list = Array.isArray(errors) ? errors.map(String) : [String(errors || '')];
  const text = list.join('\n');
  const causes = [];
  const pattern = /(?:^|\n)\s*(?:Caused by: )?([a-zA-Z_$][\w$.]*(?:Exception|Error)):\s*([^\n]*)/g;
  let m = pattern.exec(text);
  while (m) {
    causes.push({ cls: m[1], message: m[2].trim() });
    m = pattern.exec(text);
  }
  const useful = causes.filter((c) => !WRAPPERS.test(c.cls) && c.message);
  if (useful.length) {
    const first = useful[0];
    if (/JobExecutionException|Job execution failed|JobCancellationException|Failed to (execute|submit) job/i.test(`${first.cls} ${first.message}`)) {
      return useful[useful.length - 1].message;
    }
    return first.message;
  }
  const lines = list.filter((line) => line && !/^Internal server error\.?$/.test(line));
  return (lines[0] || list[0] || 'Flink SQL Gateway error').split('\n')[0].replace(/^<Exception on server side:\s*/, '');
};

class GatewayError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

// One call to the gateway, answered as parsed JSON (numbers kept as text).
const call = async (conn, method, path, body, signal) => {
  const response = await send(requestOptions(conn, method, path), body === undefined ? undefined : JSON.stringify(body), signal);
  const text = String(response.body || '').trim();
  let json = {};
  if (text) {
    try {
      json = parseJson(text);
    } catch {
      json = { raw: text };
    }
  }
  if (response.status === 401 || response.status === 403) {
    throw new GatewayError('The gateway (or a proxy in front of it) did not accept the user name or password', response.status);
  }
  if (response.status >= 400 || (json && json.errors)) {
    const message = json && json.errors ? messageFromErrors(json.errors) : `Flink SQL Gateway answered HTTP ${response.status}${json.raw ? `: ${json.raw.slice(0, 300)}` : ''}`;
    throw new GatewayError(message, response.status);
  }
  return json;
};

// A session the gateway no longer has (closed after it was idle, or the
// gateway restarted).
const isSessionGone = (error) =>
  Boolean(error) && /session[^\n]*(does not exist|not found|can ?not find|has been closed|expired)|Can not find the session/i.test(error.message || '');

// ------------------------------------------------------ the API version

const apiVersions = new Map();
// The newest REST API version the gateway lists (v2 or later).
const apiVersionOf = async (conn) => {
  const key = `${hostOf(conn)}:${portOf(conn)}:${isSecure(conn)}`;
  if (apiVersions.has(key)) return apiVersions.get(key);
  const json = plain(await call(conn, 'GET', '/api_versions'));
  const versions = (json.versions || [])
    .map((v) => Number(String(v).replace(/^v/i, '')))
    .filter((n) => Number.isInteger(n));
  const newest = Math.max(0, ...versions);
  if (newest < MIN_API_VERSION) {
    throw new Error(
      versions.length
        ? `This SQL Gateway offers REST API ${versions.map((v) => `v${v}`).join(', ')}; Studio needs v2 or later (Flink 1.17 or newer)`
        : 'This does not look like a Flink SQL Gateway (no /api_versions). Is the port the gateway\'s (8083), not the web UI\'s (8081)?',
    );
  }
  apiVersions.set(key, newest);
  return newest;
};

// ------------------------------------------------- statements and results

// Rows that the gateway sends as a changelog (a streaming aggregation
// sends UPDATE_BEFORE / UPDATE_AFTER pairs): the table as it stands.
const applyChangelog = (rows, entries) => {
  for (const entry of entries) {
    const kind = String(entry.kind || 'INSERT').toUpperCase();
    const fields = entry.fields || [];
    if (kind === 'INSERT' || kind === 'UPDATE_AFTER') {
      rows.push(fields);
    } else {
      const key = rawJson(fields);
      const at = rows.findIndex((row) => rawJson(row) === key);
      if (at >= 0) rows.splice(at, 1);
    }
  }
  return rows;
};

// A DECIMAL as text with its scale: 12.5 at scale 2 is "12.50".
const decimalText = (raw, scale) => {
  let text = raw;
  if (/e/i.test(text)) {
    const n = Number(text);
    text = Number.isFinite(n) ? n.toFixed(Math.max(0, scale || 0)) : text;
  }
  if (!scale || scale <= 0) return text;
  const [whole, fraction = ''] = text.split('.');
  return `${whole}.${(fraction + '0'.repeat(scale)).slice(0, Math.max(scale, fraction.length))}`;
};

const INTEGER_TYPES = ['TINYINT', 'SMALLINT', 'INTEGER', 'BIGINT'];
const FLOAT_TYPES = ['FLOAT', 'DOUBLE'];

// One value of a result, by its Flink type. Whole numbers that fit in a
// JavaScript number become numbers; bigger ones and DECIMALs stay text, so
// nothing is rounded. Arrays, maps and rows are shown as JSON text.
const toCell = (value, logicalType) => {
  if (value === null || value === undefined) return null;
  const type = String((logicalType && logicalType.type) || '').toUpperCase();
  if (value instanceof RawNumber) {
    if (INTEGER_TYPES.includes(type)) {
      const n = Number(value.text);
      return Number.isSafeInteger(n) ? n : value.text;
    }
    if (type === 'DECIMAL') return decimalText(value.text, Number(logicalType.scale) || 0);
    if (FLOAT_TYPES.includes(type)) return Number(value.text);
    return value.text;
  }
  if (Array.isArray(value) || (value && typeof value === 'object')) return rawJson(value);
  if (typeof value === 'string') {
    // TIMESTAMP '2026-01-02T03:04:05.123' reads as SQL writes it.
    if (type === 'TIMESTAMP_WITHOUT_TIME_ZONE' && /^\d{4}-\d\d-\d\dT/.test(value)) return value.replace('T', ' ');
    if (type === 'BINARY' || type === 'VARBINARY') return `x'${Buffer.from(value, 'base64').toString('hex')}'`;
  }
  return value;
};

// A column's type as Flink writes it in DDL.
const typeLabel = (logicalType) => {
  if (!logicalType) return '';
  const type = String(logicalType.type || '');
  switch (type) {
    case 'VARCHAR':
      return Number(logicalType.length) === 2147483647 ? 'STRING' : `VARCHAR(${logicalType.length})`;
    case 'CHAR':
      return `CHAR(${logicalType.length})`;
    case 'DECIMAL':
      return `DECIMAL(${logicalType.precision}, ${logicalType.scale})`;
    case 'TIMESTAMP_WITHOUT_TIME_ZONE':
      return `TIMESTAMP(${logicalType.precision === undefined ? 6 : logicalType.precision})`;
    case 'TIMESTAMP_WITH_LOCAL_TIME_ZONE':
      return `TIMESTAMP_LTZ(${logicalType.precision === undefined ? 6 : logicalType.precision})`;
    case 'ARRAY':
      return `ARRAY<${typeLabel(logicalType.elementType)}>`;
    case 'MAP':
      return `MAP<${typeLabel(logicalType.keyType)}, ${typeLabel(logicalType.valueType)}>`;
    default:
      return type;
  }
};

// Column names for a row object: SQL allows repeated ones (SELECT 1, 1).
const uniqueNames = (columns) => {
  const seen = new Map();
  return columns.map((column, index) => {
    const base = column && column.name ? column.name : `column${index + 1}`;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
};

// Runs one statement in a session and reads its result to the end, or to
// `maxRows` rows, or (streaming) to `deadline`. `onStarted` gets the
// operation as soon as the gateway names it, for Stop.
const runOperation = async (conn, session, sql, { signal, onStarted, maxRows, deadline } = {}) => {
  const base = `/v${session.version}/sessions/${session.handle}`;
  const started = plain(await call(conn, 'POST', `${base}/statements`, { statement: sql }, signal));
  const operation = started.operationHandle;
  if (!operation) throw new Error('The gateway did not start the statement');
  const opPath = `${base}/operations/${operation}`;
  if (onStarted) onStarted({ session, operation, path: opPath });
  let columns = [];
  const rows = [];
  let truncated = false;
  let resultKind = '';
  let isQueryResult = false;
  let jobId = null;
  let next = `${opPath}/result/0?rowFormat=JSON`;
  let wait = 50;
  try {
    while (next) {
      const page = await call(conn, 'GET', next, undefined, signal);
      const resultType = String(page.resultType || '');
      if (resultType === 'NOT_READY') {
        await sleep(wait);
        wait = Math.min(wait * 2, 500);
        if (deadline && Date.now() > deadline) {
          truncated = true;
          break;
        }
        continue;
      }
      if (page.resultKind) resultKind = String(page.resultKind);
      if (page.isQueryResult !== undefined) isQueryResult = page.isQueryResult === true;
      if (page.jobID) jobId = String(page.jobID);
      const results = page.results || {};
      if (Array.isArray(results.columns) && results.columns.length && !columns.length) columns = plain(results.columns);
      const data = Array.isArray(results.data) ? results.data : [];
      applyChangelog(rows, data);
      if (maxRows && rows.length >= maxRows) {
        rows.length = maxRows;
        truncated = true;
        break;
      }
      if (deadline && Date.now() > deadline) {
        truncated = true;
        break;
      }
      if (resultType === 'EOS' || !page.nextResultUri) break;
      next = String(page.nextResultUri);
      if (data.length) wait = 50;
      else {
        // A page with no rows yet: the job is still running.
        await sleep(wait);
        wait = Math.min(wait * 2, 500);
      }
    }
  } finally {
    // A result read only in part is a job still running: cancel it. Then
    // free the operation on the gateway (best effort).
    if (truncated) await call(conn, 'POST', `${opPath}/cancel`).catch(() => {});
    await call(conn, 'DELETE', `${opPath}/close`).catch(() => {});
  }
  return { columns, rows, truncated, resultKind, isQueryResult, jobId };
};

// --------------------------------------------------------------- SQL text

// The statements of a run: the gateway takes one at a time. Strings,
// quoted names and comments are not split, nor is a statement set
// (EXECUTE STATEMENT SET BEGIN ...; ...; END).
function splitStatements(sql) {
  const pieces = [];
  let start = 0;
  let i = 0;
  while (i < sql.length) {
    const c = sql[i];
    if (c === '-' && sql[i + 1] === '-') {
      const end = sql.indexOf('\n', i);
      i = end < 0 ? sql.length : end;
    } else if (c === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end < 0 ? sql.length : end + 2;
    } else if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === c) {
          if (sql[j + 1] === c) {
            j += 2;
            continue;
          }
          break;
        }
        j += 1;
      }
      i = j + 1;
    } else if (c === ';') {
      pieces.push(sql.slice(start, i));
      start = i + 1;
      i += 1;
    } else {
      i += 1;
    }
  }
  pieces.push(sql.slice(start));
  const isEmpty = (s) => /^(--[^\n]*(\n|$)|\/\*[\s\S]*?\*\/|\s)*$/.test(s);
  const statements = [];
  let set = null;
  for (const piece of pieces) {
    const text = piece.trim();
    if (set !== null) {
      set.push(piece);
      if (/^END$/i.test(text.replace(/^(--[^\n]*\n|\/\*[\s\S]*?\*\/|\s)*/, ''))) {
        statements.push(set.join(';').trim());
        set = null;
      }
      continue;
    }
    if (isEmpty(text)) continue;
    const body = text.replace(/^(--[^\n]*\n|\/\*[\s\S]*?\*\/|\s)*/, '');
    if (/^(EXECUTE\s+)?(STATEMENT\s+SET\s+BEGIN|BEGIN\s+STATEMENT\s+SET)\b/i.test(body)) {
      set = [piece];
      continue;
    }
    statements.push(text);
  }
  if (set !== null) statements.push(set.join(';').trim());
  return statements;
}

// The words of `sql` outside parentheses, strings and comments, upper case.
function topLevelWords(sql) {
  const words = [];
  let depth = 0;
  let i = 0;
  while (i < sql.length) {
    const c = sql[i];
    if (c === '-' && sql[i + 1] === '-') {
      const end = sql.indexOf('\n', i);
      i = end < 0 ? sql.length : end;
    } else if (c === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end < 0 ? sql.length : end + 2;
    } else if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === c) {
          if (sql[j + 1] === c) {
            j += 2;
            continue;
          }
          break;
        }
        j += 1;
      }
      i = j + 1;
    } else if (c === '(') {
      depth += 1;
      i += 1;
    } else if (c === ')') {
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

// Studio's notebooks cap a SELECT with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// A derived table does not keep the order of an ORDER BY inside it, so the
// cap is put on the query itself instead. A query that already limits its
// rows, or is not a query (SHOW, DESCRIBE...), is left alone or unwrapped.
const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;

function studioPaging(sql) {
  if (typeof sql !== 'string') return sql;
  const cap = ROW_CAP_WRAPPER.exec(sql);
  if (!cap) return sql;
  const body = cap[1].replace(/[\s;]+$/, '');
  const n = cap[2];
  const words = topLevelWords(body);
  if (!['SELECT', 'WITH', 'VALUES', 'TABLE'].includes(words[0])) return body;
  if (words.includes('LIMIT') || words.includes('FETCH') || words.includes('OFFSET')) return sql;
  // A trailing line comment would swallow the LIMIT, hence the new line.
  return `${body}\nLIMIT ${n}`;
}

// ---------------------------------------------------------------- sessions

// Session properties: the runtime mode, and in batch mode INSERT waits for
// its job (so the next SELECT sees the rows).
const sessionProperties = (conn) => {
  const properties = { 'execution.runtime-mode': modeOf(conn) };
  if (modeOf(conn) === 'batch') properties['table.dml-sync'] = 'true';
  return properties;
};

// The statements a new session runs: the init SQL, then USE CATALOG and
// USE the database (after the init SQL, which may create them).
const initStatements = (conn) => {
  const statements = splitStatements(String(conn.initSql || ''));
  if (catalogOf(conn) !== DEFAULT_CATALOG || databaseOf(conn) !== DEFAULT_DATABASE) {
    statements.push(`USE CATALOG ${quoteIdent(catalogOf(conn))}`);
    statements.push(`USE ${quoteIdent(databaseOf(conn))}`);
  }
  return statements;
};

const openSession = async (conn) => {
  const version = await apiVersionOf(conn);
  const json = plain(
    await call(conn, 'POST', `/v${version}/sessions`, { sessionName: SESSION_NAME, properties: sessionProperties(conn) }),
  );
  if (!json.sessionHandle) throw new Error('The gateway did not open a session');
  const session = { version, handle: String(json.sessionHandle) };
  const statements = initStatements(conn);
  for (let index = 0; index < statements.length; index += 1) {
    try {
      await runOperation(conn, session, statements[index]);
    } catch (error) {
      await closeSession(conn, session);
      const isUse = index >= statements.length - 2 && /^USE\b/i.test(statements[index]);
      throw new Error(
        isUse
          ? `Could not use ${catalogOf(conn)}.${databaseOf(conn)}: ${error.message}`
          : `Session init SQL, statement ${index + 1}, failed: ${error.message}`,
      );
    }
  }
  return session;
};

const closeSession = async (conn, session) => {
  if (!session) return;
  await call(conn, 'DELETE', `/v${session.version}/sessions/${session.handle}`).catch(() => {});
};

// One session per connection settings, opened when first needed.
const sessions = new Map();
const sessionKey = (conn) =>
  JSON.stringify([
    hostOf(conn).toLowerCase(),
    portOf(conn),
    isSecure(conn),
    trimmed(conn.username),
    catalogOf(conn),
    databaseOf(conn),
    modeOf(conn),
    String(conn.initSql || ''),
  ]);

let heartbeat = null;
const beat = () => {
  for (const entry of sessions.values()) {
    entry.promise
      .then((session) => call(entry.conn, 'POST', `/v${session.version}/sessions/${session.handle}/heartbeat`))
      .catch(() => {});
  }
};

const sessionFor = (conn) => {
  const key = sessionKey(conn);
  let entry = sessions.get(key);
  if (!entry) {
    entry = { conn: { ...conn }, promise: openSession(conn) };
    // A session that failed to open is not kept.
    entry.promise.catch(() => {
      if (sessions.get(key) === entry) sessions.delete(key);
    });
    sessions.set(key, entry);
    if (!heartbeat) {
      heartbeat = setInterval(beat, HEARTBEAT_MS);
      if (heartbeat.unref) heartbeat.unref();
    }
  }
  return entry.promise;
};

const forgetSession = (conn, session) => {
  const key = sessionKey(conn);
  const entry = sessions.get(key);
  if (entry) {
    entry.promise
      .then((current) => {
        if (!session || current.handle === session.handle) sessions.delete(key);
      })
      .catch(() => sessions.delete(key));
    if (!session) sessions.delete(key);
  }
};

// Runs `fn(session)` in the connection's session; when the gateway no
// longer has that session, opens a new one (init SQL included) and tries
// once more.
const inSession = async (conn, fn) => {
  let session = await sessionFor(conn);
  try {
    return await fn(session);
  } catch (error) {
    if (!isSessionGone(error)) throw error;
    forgetSession(conn, session);
    sessions.delete(sessionKey(conn));
    session = await sessionFor(conn);
    return fn(session);
  }
};

// A session of its own, closed after `fn`: Test Connection and the form's
// pickers (for settings that are not saved yet).
const withTemporarySession = async (conn, fn) => {
  const session = await openSession(conn);
  try {
    return await fn(session);
  } finally {
    await closeSession(conn, session);
  }
};

const closeAll = async () => {
  const entries = Array.from(sessions.values());
  sessions.clear();
  if (heartbeat) clearInterval(heartbeat);
  heartbeat = null;
  await Promise.all(entries.map((entry) => entry.promise.then((s) => closeSession(entry.conn, s)).catch(() => {})));
};

// ----------------------------------------------------- what Studio calls

const validate = async (conn) => {
  if (!hostOf(conn)) throw new Error('Host is required');
  if (conn.port !== undefined && conn.port !== '' && conn.port !== null) {
    const port = Number(conn.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Port must be a number between 1 and 65535');
  }
  if (conn.mode !== undefined && conn.mode !== '' && !MODES.includes(conn.mode)) {
    throw new Error('Execution mode must be batch or streaming');
  }
  if (conn.maxRows !== undefined && conn.maxRows !== '' && conn.maxRows !== null) {
    const n = Number(conn.maxRows);
    if (!Number.isInteger(n) || n < 1) throw new Error('Row limit must be a whole number above 0');
  }
  if (conn.streamSeconds !== undefined && conn.streamSeconds !== '' && conn.streamSeconds !== null) {
    const n = Number(conn.streamSeconds);
    if (!Number.isFinite(n) || n <= 0) throw new Error('Streaming time limit must be a number of seconds above 0');
  }
};

// Errors in words a user can act on.
const messageOf = (error) => {
  if (!error) return 'Unknown error';
  if (error.code === 'ECONNREFUSED') {
    return `Nothing answers at ${error.address || 'the host'}:${error.port || ''}. Is the Flink SQL Gateway running (bin/sql-gateway.sh start) on this port?`;
  }
  if (error.code === 'ENOTFOUND') return `The host ${error.hostname || error.address || ''} was not found`;
  if (error.code === 'ETIMEDOUT') return `Could not reach ${error.address || 'the host'}:${error.port || ''} within 30 seconds`;
  if (error.code === 'ECONNRESET' || error.code === 'EPROTO') {
    return `${error.message}. Is "Use HTTPS" set to match the gateway? A local gateway uses HTTP on 8083.`;
  }
  if (/self[- ]signed|unable to verify|certificate/i.test(error.message || '')) {
    return `${error.message}. For a gateway with its own certificate, tick "Trust the server certificate".`;
  }
  return error.message || String(error);
};

// The test opens a session of its own (init SQL included), runs SELECT 1
// and closes it.
const test = async (conn) => {
  await validate(conn);
  try {
    return await withTemporarySession(conn, async (session) => {
      const { rows } = await runOperation(conn, session, 'SELECT 1 AS ok');
      return Boolean(rows[0] && plain(rows[0][0]) === 1);
    });
  } catch (error) {
    throw new Error(messageOf(error));
  }
};

const cancelOperation = async (conn, started) => {
  if (!started) return;
  await call(conn, 'POST', `${started.path}/cancel`).catch(() => {});
};

const query = async (conn, studioSql, ctx) => {
  const sql = studioPaging(studioSql);
  const statements = splitStatements(String(sql || ''));
  if (!statements.length) return { success: true, data: [], fields: [], rowCount: 0 };
  const controller = new AbortController();
  let cancelled = false;
  let started = null;
  if (ctx && ctx.onCancelable) {
    // Stop cancels the running operation on the gateway (which cancels its
    // Flink job), then drops the request, so the grid is free at once.
    ctx.onCancelable(async () => {
      cancelled = true;
      await cancelOperation(conn, started);
      controller.abort();
    });
  }
  const streaming = modeOf(conn) === 'streaming';
  try {
    let result = null;
    for (const statement of statements) {
      if (cancelled) break;
      started = null;
      result = await inSession(conn, (session) =>
        runOperation(conn, session, statement, {
          signal: controller.signal,
          onStarted: (info) => {
            started = info;
          },
          maxRows: maxRowsOf(conn),
          // A streaming query may never end: it is read for this long.
          deadline: streaming ? Date.now() + streamSecondsOf(conn) * 1000 : undefined,
        }),
      );
    }
    if (cancelled) return { success: false, error: 'Query cancelled' };
    // DDL, SET, USE...: the gateway answers "OK".
    if (!result.columns.length || (result.resultKind === 'SUCCESS' && !result.isQueryResult)) {
      return { success: true, data: [], fields: [], rowCount: 0 };
    }
    const names = uniqueNames(result.columns);
    const data = result.rows.map((row) =>
      Object.fromEntries(names.map((name, index) => [name, toCell(row[index], result.columns[index].logicalType)])),
    );
    return {
      success: true,
      data,
      fields: names.map((name, index) => ({ name, type: typeLabel(result.columns[index].logicalType) })),
      rowCount: data.length,
    };
  } catch (error) {
    if (cancelled || (error && error.cancelled)) return { success: false, error: 'Query cancelled' };
    return { success: false, error: messageOf(error) };
  }
};

// The first column of every row of a statement, as text.
const firstColumn = async (conn, session, sql) => {
  const { rows } = await runOperation(conn, session, sql);
  return rows.map((row) => String(plain(row[0])));
};

// "DECIMAL(10, 2) NOT NULL" -> precision 10, scale 2; VARCHAR(40) -> 40.
const typeNumbers = (type) => {
  const match = /\((\d+)(?:\s*,\s*(\d+))?\)/.exec(type);
  if (!match) return { precision: 0, scale: 0 };
  return { precision: Number(match[1]) || 0, scale: Number(match[2]) || 0 };
};

// Runs `fn` over `items`, a few at a time.
const mapLimit = async (items, limit, fn) => {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      out[index] = await fn(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
};

// The tables and views of every catalog and database the session sees,
// with their columns (DESCRIBE). The connection's catalog shows its
// databases by name; other catalogs as catalog.database. A catalog that
// cannot be read (a Hive metastore that is down) is left out.
const extractSchema = async (conn) => {
  try {
    return await inSession(conn, async (session) => {
      const own = catalogOf(conn);
      const catalogs = await firstColumn(conn, session, 'SHOW CATALOGS');
      const current = await firstColumn(conn, session, 'SHOW CURRENT DATABASE').catch(() => []);
      const currentCatalog = await firstColumn(conn, session, 'SHOW CURRENT CATALOG').catch(() => []);
      const targets = [];
      for (const catalog of catalogs.sort((a, b) => (a === own ? -1 : b === own ? 1 : a.localeCompare(b)))) {
        let databases = [];
        try {
          databases = await firstColumn(conn, session, `SHOW DATABASES FROM ${quoteIdent(catalog)}`);
        } catch {
          continue;
        }
        for (const database of databases) targets.push({ catalog, database });
      }
      const tables = [];
      await mapLimit(targets, 4, async ({ catalog, database }) => {
        const where = `${quoteIdent(catalog)}.${quoteIdent(database)}`;
        let names = [];
        try {
          names = await firstColumn(conn, session, `SHOW TABLES FROM ${where}`);
        } catch {
          return;
        }
        // SHOW VIEWS FROM came with Flink 2.0; before it only the current
        // database's views can be told apart.
        let views = [];
        try {
          views = await firstColumn(conn, session, `SHOW VIEWS FROM ${where}`);
        } catch {
          if (currentCatalog[0] === catalog && current[0] === database) {
            views = await firstColumn(conn, session, 'SHOW VIEWS').catch(() => []);
          }
        }
        const schema = catalog === own ? database : `${catalog}.${database}`;
        const described = await mapLimit(names, 4, async (name) => {
          try {
            const { rows } = await runOperation(conn, session, `DESCRIBE ${where}.${quoteIdent(name)}`);
            return { name, rows: rows.map(plain) };
          } catch {
            return { name, rows: [] };
          }
        });
        for (const { name, rows } of described) {
          tables.push({
            name,
            type: views.includes(name) ? 'VIEW' : 'TABLE',
            schema,
            columns: rows.map((row, index) => {
              // DESCRIBE: name, type, null, key, extras, watermark.
              const type = String(row[1] || '');
              const numbers = typeNumbers(type);
              const key = row[3] ? String(row[3]) : '';
              return {
                name: String(row[0]),
                typeName: type,
                ordinalPosition: index + 1,
                primaryKeySequenceId: key.startsWith('PRI') ? 1 : 0,
                columnDisplaySize: numbers.precision,
                scale: numbers.scale,
                precision: numbers.precision,
                columnProperties: [],
                autoincrement: false,
                primaryKey: key.startsWith('PRI'),
                nullable: row[2] !== false,
                foreignKeys: [],
              };
            }),
          });
        }
      });
      tables.sort((a, b) => a.schema.localeCompare(b.schema) || a.name.localeCompare(b.name));
      return { tables };
    });
  } catch (error) {
    throw new Error(messageOf(error));
  }
};

// The form's pickers, in a session of their own (without the database, which
// may not exist yet).
const listCatalogs = async (conn) => {
  if (!hostOf(conn)) throw new Error('Host is required');
  try {
    return await withTemporarySession({ ...conn, catalog: '', database: '' }, (session) =>
      firstColumn(conn, session, 'SHOW CATALOGS'),
    ).then((items) => items.sort());
  } catch (error) {
    throw new Error(messageOf(error));
  }
};

const listDatabases = async (conn, catalog) => {
  if (!hostOf(conn)) throw new Error('Host is required');
  const name = trimmed(catalog) || catalogOf(conn);
  try {
    return await withTemporarySession({ ...conn, catalog: '', database: '' }, (session) =>
      firstColumn(conn, session, `SHOW DATABASES FROM ${quoteIdent(name)}`),
    ).then((items) => items.sort());
  } catch (error) {
    throw new Error(messageOf(error));
  }
};

const sameTarget = (a, b) =>
  hostOf(a).toLowerCase() === hostOf(b).toLowerCase() &&
  portOf(a) === portOf(b) &&
  catalogOf(a) === catalogOf(b) &&
  databaseOf(a) === databaseOf(b);

const nameHint = (conn) => (databaseOf(conn) !== DEFAULT_DATABASE ? databaseOf(conn) : hostOf(conn) || conn.name);

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to Apache Flink SQL through the Flink SQL Gateway. Flink is a stream and batch ' +
  'processing engine: a table is a definition in a catalog that points at a connector (filesystem, Kafka, JDBC, datagen...), ' +
  'declared with CREATE TABLE ... WITH (\'connector\' = ...). Names are catalog.database.table, quoted with `backticks`, and keep ' +
  'their case. The session runs in ' +
  'batch mode unless the connection says streaming; SET \'execution.runtime-mode\' = \'streaming\' changes it. In streaming ' +
  'mode a query on an unbounded source never ends and ORDER BY needs a time attribute. Limit rows with LIMIT n. ' +
  'Use window table functions (TUMBLE, HOP, CUMULATE over TABLE t, DESCRIPTOR(ts), INTERVAL ...), OVER windows, MATCH_RECOGNIZE, ' +
  'temporal joins (FOR SYSTEM_TIME AS OF), and functions such as DATE_FORMAT, TO_TIMESTAMP, TIMESTAMPADD, TIMESTAMPDIFF. ' +
  'SHOW CATALOGS / DATABASES / TABLES and DESCRIBE t list objects. There are no UPDATE or DELETE on most connectors.';

exports.activate = (api) => {
  // From here on Studio can save, test and query Flink connections, show
  // their tables, write dbt profiles and give the Rosetta CLI a JDBC URL.
  api.connections.register({
    descriptor,
    validate,
    test,
    query,
    extractSchema,
    sameTarget,
    nameHint,
    agentHint,
    // Closes the gateway sessions when the extension is switched off.
    dispose: () => {
      closeAll();
    },
    integrations: {
      'rosetta.dbt': dbtSupport,
      'rosetta.rosetta-cli': rosettaSupport,
    },
  });
  const answer = (fn) => async (_event, ...args) => {
    try {
      return { ok: true, items: await fn(...args) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  };
  // The form's catalog and database pickers. They answer { ok: true, items }
  // or { ok: false, error }.
  api.ipc.handle('flink:list-catalogs', answer((conn) => listCatalogs(conn || {})));
  api.ipc.handle('flink:list-databases', answer((conn, catalog) => listDatabases(conn || {}, catalog)));
  api.log.info('Apache Flink connections are available');
};

exports.deactivate = () => closeAll();

// For the extension's own tests.
exports.internals = {
  descriptor,
  dbtSupport,
  rosettaSupport,
  validate,
  test,
  query,
  extractSchema,
  listCatalogs,
  listDatabases,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  messageFromErrors,
  parseJson,
  rawJson,
  RawNumber,
  toCell,
  typeLabel,
  decimalText,
  applyChangelog,
  uniqueNames,
  splitStatements,
  studioPaging,
  sessionProperties,
  initStatements,
  requestOptions,
  closeAll,
  resetApiVersions: () => apiVersions.clear(),
  setTransport: (fake) => {
    transport = fake;
  },
};
