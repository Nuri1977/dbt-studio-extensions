// Main-process half of the Arc extension: how Studio reaches Arc, Basekick
// Labs' open source time-series database (DuckDB over Parquet files).
//
// Everything goes over Arc's HTTP API with Node's built-in http and https
// modules, so the extension has no driver to bundle and installs as it is:
//
//   POST /api/v1/query                     SQL (DuckDB), answered as JSON
//   GET  /api/v1/databases                 the databases
//   GET  /api/v1/databases/{db}/measurements          their measurements
//   GET  /api/v1/databases/{db}/measurements/{m}/schema  the columns
//
// Arc's SQL API only reads: data is written with the line protocol or
// MessagePack, not with INSERT. A measurement is a table: `db.measurement`,
// or `measurement` alone in the connection's database (sent as the
// x-arc-database header, "default" when empty).
//
// A saved connection looks like:
//   { type: 'arc', name, host, port, https, trustServerCertificate,
//     authType, token, database }
//
// authType is one of:
//   token   an Arc API token, sent as `Authorization: Bearer <token>`
//   none    no sign-in (a server started with auth disabled)
//
// There is no dbt adapter for Arc, and no JDBC driver for the Rosetta CLI,
// so the extension offers connections, the SQL editor, notebooks and the
// Data tree.

const http = require('node:http');
const https = require('node:https');

const AUTH_TYPES = ['token', 'none'];
const DEFAULT_PORT = 8000;
// The grid gets at most MAX_ROWS rows of a result: a query without its own
// LIMIT gets one.
const MAX_ROWS = 10000;
// Requests for the Data tree's columns that run at once.
const SCHEMA_CONCURRENCY = 8;
const MAX_RETRIES = 5;
const USER_AGENT = 'rosetta-dbt-studio-arc/0.1.0';

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'arc',
  displayName: 'Arc',
  aliases: ['arc-db', 'basekick-arc'],
  // No dbt adapter exists for Arc.
  capabilities: { dbt: false },
  // Arc speaks DuckDB SQL: "double" quotes, names keep their case.
  sql: { rules: { quote: 'double', folding: 'none', limit: 'limit' } },
  lineageDialect: 'duckdb',
};

const trimmed = (value) => (value == null ? '' : String(value).trim());
const authOf = (conn) => (AUTH_TYPES.includes(conn.authType) ? conn.authType : 'token');
const usesHttps = (conn) => conn.https === true;
const hostOf = (conn) => trimmed(conn.host);
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const databaseOf = (conn) => trimmed(conn.database);

// ------------------------------------------------------------ the client

// Kept by tests to stand in for the clock.
const hooks = {
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

const baseUrl = (conn) => `${usesHttps(conn) ? 'https' : 'http'}://${hostOf(conn)}:${portOf(conn)}`;

const tlsOptions = (conn) => ({ rejectUnauthorized: !conn.trustServerCertificate, servername: hostOf(conn) });

const cancelledError = () => Object.assign(new Error('Query cancelled'), { cancelled: true });

// One HTTP exchange. Resolves with { status, headers, body }.
const exchange = (conn, method, url, headers, body, signal) =>
  new Promise((resolve, reject) => {
    const target = new URL(url);
    if (signal && signal.aborted) {
      reject(cancelledError());
      return;
    }
    const transport = target.protocol === 'https:' ? https : http;
    const payload = body == null ? null : JSON.stringify(body);
    const request = transport.request(
      target,
      {
        method,
        headers: {
          Accept: 'application/json',
          'User-Agent': USER_AGENT,
          ...(payload == null ? {} : { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }),
          ...headers,
        },
        ...(target.protocol === 'https:' ? tlsOptions(conn) : {}),
        timeout: 120000,
      },
      (response) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () =>
          resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks).toString('utf8') }),
        );
        response.on('error', reject);
      },
    );
    const onAbort = () => request.destroy(cancelledError());
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    request.on('timeout', () => request.destroy(new Error('The server did not answer for 2 minutes')));
    request.on('error', (error) => {
      if (signal) signal.removeEventListener('abort', onAbort);
      reject(error);
    });
    request.on('close', () => {
      if (signal) signal.removeEventListener('abort', onAbort);
    });
    if (payload != null) request.write(payload);
    request.end();
  });

// A JSON number kept as the text the server sent, so BIGINT values are not
// rounded (9007199254740993) and 10.50 keeps its zero.
class RawNumber {
  constructor(text) {
    this.text = text;
  }
}

// JSON.parse that keeps every number as a RawNumber.
const parseJsonKeepingNumbers = (text) => {
  let i = 0;
  const fail = () => {
    throw new Error(`The server did not answer with JSON: ${text.slice(0, 200)}`);
  };
  const space = () => {
    while (i < text.length && /\s/.test(text[i])) i += 1;
  };
  const value = () => {
    space();
    const c = text[i];
    if (c === '{') {
      i += 1;
      const object = {};
      space();
      if (text[i] === '}') {
        i += 1;
        return object;
      }
      for (;;) {
        space();
        if (text[i] !== '"') fail();
        const key = string();
        space();
        if (text[i] !== ':') fail();
        i += 1;
        object[key] = value();
        space();
        if (text[i] === ',') i += 1;
        else if (text[i] === '}') {
          i += 1;
          return object;
        } else fail();
      }
    }
    if (c === '[') {
      i += 1;
      const array = [];
      space();
      if (text[i] === ']') {
        i += 1;
        return array;
      }
      for (;;) {
        array.push(value());
        space();
        if (text[i] === ',') i += 1;
        else if (text[i] === ']') {
          i += 1;
          return array;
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
    const result = JSON.parse(text.slice(i, j + 1));
    i = j + 1;
    return result;
  };
  const result = value();
  space();
  if (i < text.length) fail();
  return result;
};

const INTEGER_TYPES = ['BIGINT', 'HUGEINT', 'UBIGINT', 'UHUGEINT', 'INTEGER', 'UINTEGER', 'SMALLINT', 'USMALLINT', 'TINYINT', 'UTINYINT'];

// A value as the result grid can show it. Integers come back as numbers when
// they are exact in JavaScript and as text when they are not
// (9007199254740993); DATE as its day. Arc already sends LIST, STRUCT, MAP
// and INTERVAL values as JSON text.
const toCell = (sqlType, value) => {
  if (value === null || value === undefined) return null;
  const type = String(sqlType || '').toUpperCase();
  if (value instanceof RawNumber) {
    const number = Number(value.text);
    if (INTEGER_TYPES.includes(type)) return Number.isSafeInteger(number) ? number : value.text;
    if (/^(DOUBLE|FLOAT|REAL|DECIMAL|NUMERIC)/.test(type)) return number;
    return Number.isSafeInteger(number) || !Number.isInteger(number) ? number : value.text;
  }
  if (type === 'DATE' && typeof value === 'string') return value.replace(/T00:00:00(\.0+)?Z$/, '');
  if (typeof value === 'object') return JSON.stringify(value, (_key, item) => (item instanceof RawNumber ? Number(item.text) : item));
  return value;
};

// A column type guessed from the values, when Arc could not describe the
// query (SHOW statements).
const guessType = (rows, index) => {
  for (const row of rows) {
    const value = row[index];
    if (value === null || value === undefined) continue;
    if (value instanceof RawNumber) return /[.eE]/.test(value.text) ? 'DOUBLE' : 'BIGINT';
    if (typeof value === 'boolean') return 'BOOLEAN';
    if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/.test(value)) return 'TIMESTAMP';
    return 'VARCHAR';
  }
  return 'VARCHAR';
};

const parseJson = (text) => {
  try {
    return text.trim() ? JSON.parse(text) : {};
  } catch {
    throw new Error(`The server did not answer with JSON: ${text.slice(0, 200)}`);
  }
};

// Arc's own wrapper around DuckDB's message, which says nothing to the user.
const cleanMessage = (message) => String(message).replace(/^(arrow )?query failed:\s*/i, '').trim();

// The message of an error answer. Arc answers {"success": false, "error": "..."}.
const errorText = (answer) => {
  let message = '';
  try {
    const parsed = JSON.parse(answer.body);
    message = typeof parsed.error === 'string' ? parsed.error : parsed.message || '';
  } catch {
    // Not JSON.
  }
  if (answer.status === 401) {
    return `Arc refused the sign-in (HTTP 401${message ? `: ${message}` : ''}): check the API token`;
  }
  if (answer.status === 403) return `Arc refused the request (HTTP 403${message ? `: ${message}` : ''}): the token lacks permission for it`;
  if (message) return cleanMessage(message);
  const text = answer.body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  return text ? `${text.slice(0, 300)} (HTTP ${answer.status})` : `The server answered HTTP ${answer.status}`;
};

const headersOf = (conn) => {
  const headers = {};
  if (authOf(conn) === 'token') {
    const token = conn.token == null ? '' : String(conn.token).trim();
    if (token) headers.Authorization = `Bearer ${token}`;
  }
  if (databaseOf(conn)) headers['x-arc-database'] = databaseOf(conn);
  return headers;
};

// One API request; busy answers are retried. Resolves with the raw body.
const call = async (conn, method, path, body, signal) => {
  let attempt = 0;
  for (;;) {
    // eslint-disable-next-line no-await-in-loop
    const answer = await exchange(conn, method, `${baseUrl(conn)}${path}`, headersOf(conn), body, signal);
    if (answer.status >= 200 && answer.status < 300) return answer.body;
    if ([429, 502, 503, 504].includes(answer.status) && attempt < MAX_RETRIES) {
      attempt += 1;
      // eslint-disable-next-line no-await-in-loop
      await hooks.sleep(200 * attempt);
      continue;
    }
    const error = new Error(errorText(answer));
    error.status = answer.status;
    throw error;
  }
};

// Arc refuses database.measurement names in a request that names its
// database (x-arc-database): such a statement is sent again without it.
const CROSS_DATABASE = /cross-database queries/i;

// One statement: { columns: [name], rows: [[RawNumber | value]] }.
const runSql = async (conn, sql, signal) => {
  let body;
  try {
    body = await call(conn, 'POST', '/api/v1/query', { sql }, signal);
  } catch (error) {
    if (!databaseOf(conn) || !CROSS_DATABASE.test(error.message || '')) throw error;
    body = await call({ ...conn, database: '' }, 'POST', '/api/v1/query', { sql }, signal);
  }
  const answer = parseJsonKeepingNumbers(body);
  if (answer.success === false) throw new Error(cleanMessage(answer.error || 'Arc could not run the query'));
  const plain = (value) => (value instanceof RawNumber ? value.text : value == null ? '' : String(value));
  return { columns: (answer.columns || []).map(plain), rows: answer.data || [] };
};

// Statements DuckDB can DESCRIBE (to give the grid the column types).
const DESCRIBABLE = ['SELECT', 'WITH', 'FROM', 'VALUES', 'TABLE', '('];

// The column types of a query, from DESCRIBE, or null when Arc cannot
// describe it.
const describe = async (conn, sql, signal) => {
  try {
    const { rows } = await runSql(conn, `DESCRIBE ${sql}`, signal);
    return rows.map((row) => String(row[1] instanceof RawNumber ? row[1].text : row[1]));
  } catch (error) {
    if (error && error.cancelled) throw error;
    return null;
  }
};

// A query and its column types:
// { columns: [{ name, sqlType }], rows }.
const runQuery = async (conn, sql, signal) => {
  const kind = firstWord(sql);
  const [result, types] = await Promise.all([
    runSql(conn, sql, signal),
    DESCRIBABLE.includes(kind) ? describe(conn, sql, signal) : Promise.resolve(null),
  ]);
  const known = types && types.length === result.columns.length;
  return {
    columns: result.columns.map((name, index) => ({ name, sqlType: known ? types[index] : guessType(result.rows, index) })),
    rows: result.rows,
  };
};

// Splits a script into statements at semicolons outside strings, quoted
// names and comments. Arc runs one statement a request.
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

// Column names for row objects. A repeated name (two columns called a): the
// second becomes a_2.
const uniqueNames = (names) => {
  const seen = new Map();
  return names.map((raw, index) => {
    const base = raw || `column${index + 1}`;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
};

// The first word of a statement outside comments, upper case ("(" for a
// statement that starts with a parenthesis).
function firstWord(statement) {
  const text = String(statement || '')
    .replace(/^(\s|--[^\n]*\n?|\/\*[\s\S]*?\*\/)+/, '');
  if (text.startsWith('(')) return '(';
  const match = /^[A-Za-z_]+/.exec(text);
  return match ? match[0].toUpperCase() : '';
}

// A query without its own LIMIT gets one, so the grid gets at most MAX_ROWS
// rows. On the query itself, so an ORDER BY keeps its order.
const capRows = (statement) => {
  if (!DESCRIBABLE.includes(firstWord(statement))) return statement;
  const words = topLevelWords(statement);
  if (words.includes('LIMIT') || words.includes('FETCH') || words.includes('OFFSET')) return statement;
  // A trailing line comment would swallow the LIMIT, hence the new line.
  return `${statement.replace(/[\s;]+$/, '')}\nLIMIT ${MAX_ROWS}`;
};

const messageOf = (error) => {
  if (!error) return 'Unknown error';
  if (error.code === 'ECONNREFUSED') {
    return `Nothing answers at ${error.address || ''}:${error.port || ''}. Is Arc running, and is this its HTTP port (8000)?`;
  }
  if (error.code === 'ENOTFOUND') return `The host ${error.hostname || ''} was not found`;
  if (/EPROTO|wrong version number/i.test(error.message || '')) {
    return 'The server does not speak HTTPS on this port: switch off "Use HTTPS" or pick the TLS port';
  }
  return error.message || String(error);
};

// ----------------------------------------------------- what Studio calls

const validate = async (conn) => {
  const host = hostOf(conn);
  if (!host) throw new Error('Host is required');
  if (/^[a-z]+:\/\//i.test(host) || host.includes('/')) throw new Error('Enter the host name only, without http:// or a path');
  if (conn.port !== undefined && conn.port !== '' && conn.port !== null) {
    const port = Number(conn.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Port must be a number between 1 and 65535');
  }
  if (authOf(conn) === 'token' && !trimmed(conn.token)) throw new Error('API token is required');
  if (databaseOf(conn) && !/^[A-Za-z0-9_-]+$/.test(databaseOf(conn))) {
    throw new Error('Database names have only letters, digits, _ and -');
  }
};

const test = async (conn) => {
  await validate(conn);
  try {
    const { rows } = await runSql(conn, 'SELECT 1 AS ok');
    const value = rows[0] && rows[0][0];
    return Number(value instanceof RawNumber ? value.text : value) === 1;
  } catch (error) {
    throw new Error(messageOf(error));
  }
};

const query = async (conn, studioSql, ctx) => {
  const statements = splitStatements(studioPaging(studioSql));
  if (!statements.length) return { success: true, data: [], fields: [], rowCount: 0 };
  const controller = new AbortController();
  const control = { cancelled: false };
  if (ctx && ctx.onCancelable) {
    // Arc's open source server has no call that cancels a query: Stop drops
    // the request, and the server ends the query at its query timeout.
    ctx.onCancelable(async () => {
      control.cancelled = true;
      controller.abort();
    });
  }
  try {
    let result = null;
    for (const statement of statements) {
      if (control.cancelled) throw cancelledError();
      // eslint-disable-next-line no-await-in-loop
      result = await runQuery(conn, capRows(statement), controller.signal);
    }
    const names = uniqueNames(result.columns.map((column) => column.name));
    const data = result.rows.map((row) =>
      Object.fromEntries(names.map((name, index) => [name, toCell(result.columns[index].sqlType, row[index])])),
    );
    return {
      success: true,
      data,
      fields: names.map((name, index) => ({ name, type: -1, dataTypeName: result.columns[index].sqlType })),
      rowCount: data.length,
    };
  } catch (error) {
    return {
      success: false,
      error: control.cancelled || (error && error.cancelled) ? 'Query cancelled' : messageOf(error),
    };
  }
};

const quoteName = (name) => `"${String(name).replace(/"/g, '""')}"`;
const segment = (name) => encodeURIComponent(name);

// A server without the endpoint (Arc before 26.x answers "Cannot GET ...").
const routeMissing = (error) => error.status === 405 || (error.status === 404 && /cannot get/i.test(error.message || ''));

// The databases: [name]. GET /api/v1/databases; servers older than that
// answer SHOW DATABASES.
const databaseNames = async (conn) => {
  try {
    const answer = parseJson(await call(conn, 'GET', '/api/v1/databases', null, null));
    return (answer.databases || []).map((item) => String(item && typeof item === 'object' ? item.name : item));
  } catch (error) {
    if (!routeMissing(error)) throw error;
    const { rows } = await runSql(conn, 'SHOW DATABASES');
    return rows.map((row) => String(row[0]));
  }
};

// The measurements of a database: [name].
const measurementNames = async (conn, database) => {
  try {
    const answer = parseJson(await call(conn, 'GET', `/api/v1/databases/${segment(database)}/measurements`, null, null));
    return (answer.measurements || []).map((item) => String(item && typeof item === 'object' ? item.name : item));
  } catch (error) {
    if (!routeMissing(error)) throw error;
    const { rows, columns } = await runSql(conn, `SHOW TABLES FROM ${quoteName(database)}`);
    const at = Math.max(columns.indexOf('table_name'), 0);
    return rows.map((row) => String(row[at]));
  }
};

// The columns of a measurement: [{ name, type }]. The registered schema
// (Arc 26.09.2 and later), or DESCRIBE.
const measurementColumns = async (conn, database, measurement) => {
  try {
    const answer = parseJson(
      await call(conn, 'GET', `/api/v1/databases/${segment(database)}/measurements/${segment(measurement)}/schema`, null, null),
    );
    if (Array.isArray(answer.fields) && answer.fields.length) {
      return answer.fields.map((field) => ({ name: String(field.name), type: String(field.type || '') }));
    }
  } catch (error) {
    if (error.status === 401) throw error;
  }
  const { rows } = await runSql(conn, `DESCRIBE SELECT * FROM ${quoteName(database)}.${quoteName(measurement)}`);
  return rows.map((row) => ({ name: String(row[0]), type: String(row[1] instanceof RawNumber ? row[1].text : row[1]) }));
};

// Runs `work` over `items`, at most `limit` at once, keeping their order.
const mapLimited = async (items, limit, work) => {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      // eslint-disable-next-line no-await-in-loop
      results[index] = await work(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
};

const precisionOf = (type) => {
  const match = /^DECIMAL\((\d+),\s*(\d+)\)/i.exec(type);
  return match ? { precision: Number(match[1]), scale: Number(match[2]) } : { precision: 0, scale: 0 };
};

// The Data tree: each database is a schema, each measurement a table, with
// the columns of its registered schema.
const extractSchema = async (conn) => {
  try {
    const databases = await databaseNames(conn);
    const pairs = [];
    for (const database of databases.sort()) {
      // eslint-disable-next-line no-await-in-loop
      const measurements = await measurementNames(conn, database);
      measurements.sort().forEach((measurement) => pairs.push({ database, measurement }));
    }
    const tables = await mapLimited(pairs, SCHEMA_CONCURRENCY, async ({ database, measurement }) => {
      let columns = [];
      try {
        columns = await measurementColumns(conn, database, measurement);
      } catch (error) {
        if (error.status === 401) throw error;
        // A measurement that cannot be read is listed without columns.
      }
      return {
        name: measurement,
        type: 'TABLE',
        schema: database,
        columns: columns.map((column, index) => ({
          name: column.name,
          typeName: column.type,
          ordinalPosition: index + 1,
          primaryKeySequenceId: 0,
          columnDisplaySize: 0,
          ...precisionOf(column.type),
          columnProperties: [],
          autoincrement: false,
          primaryKey: false,
          // Every field of a measurement may be missing in a row; only
          // time is always there.
          nullable: column.name !== 'time',
          // Arc keeps no primary or foreign keys.
          foreignKeys: [],
        })),
      };
    });
    return { tables };
  } catch (error) {
    throw new Error(messageOf(error));
  }
};

// The databases, for the form's picker: [name].
const listDatabases = async (conn) => {
  await validate({ ...conn, database: '' });
  try {
    return (await databaseNames({ ...conn, database: '' })).sort();
  } catch (error) {
    throw new Error(messageOf(error));
  }
};

const sameTarget = (a, b) =>
  hostOf(a).toLowerCase() === hostOf(b).toLowerCase() &&
  portOf(a) === portOf(b) &&
  usesHttps(a) === usesHttps(b) &&
  databaseOf(a) === databaseOf(b);

const nameHint = (conn) => databaseOf(conn) || hostOf(conn) || conn.name;

const agentHint = (conn) =>
  '\n\n## Dialect Specifics\nYou are connected to Arc, a time-series database that stores measurements as Parquet files and runs DuckDB SQL over them. ' +
  'Each Arc database holds measurements, which are tables: query them as database.measurement (SELECT * FROM telemetry.cpu)' +
  `${conn && databaseOf(conn) ? `, or by the measurement name alone in the database ${databaseOf(conn)}` : ', or by the measurement name alone in the database "default"'}. ` +
  'Every measurement has the time column time (TIMESTAMP WITH TIME ZONE); filter on time wherever you can, as Arc prunes files by time. ' +
  'Tags and fields are plain columns. SHOW DATABASES and SHOW TABLES FROM db list what exists. ' +
  'The SQL API only reads: no INSERT, UPDATE, DELETE, CREATE, COPY, ATTACH, SET or PRAGMA, and one statement at a time. ' +
  'Quote names with "double" quotes. Limit rows with LIMIT n OFFSET m. ' +
  "Use DuckDB functions: time_bucket(INTERVAL '5 minutes', time), date_trunc('hour', time), now() - INTERVAL '1 day', " +
  'avg, min, max, quantile_cont, approx_count_distinct, arg_max(value, time) for the latest value, window functions and CTEs.';

exports.activate = (api) => {
  // From here on Studio can save, test and query Arc connections and show
  // their databases and measurements. Arc has no dbt adapter and no JDBC
  // driver, so there is no dbt profile and no Rosetta CLI URL. Removed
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
    dispose: () => {},
  });
  // The form's database picker. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('arc:list-databases', async (_event, conn) => {
    try {
      return { ok: true, items: await listDatabases(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('Arc connections are available');
};

exports.deactivate = () => {};

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a SELECT with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// A derived table does not promise to keep the order of an ORDER BY inside
// it, so the cap is put on the query itself instead. A query that already
// limits its rows is left wrapped.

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
    } else if (c === "'" || c === '"') {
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

const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;

function studioPaging(sql) {
  if (typeof sql !== 'string') return sql;
  const cap = ROW_CAP_WRAPPER.exec(sql);
  if (!cap) return sql;
  const body = cap[1].replace(/[\s;]+$/, '');
  const n = cap[2];
  const words = topLevelWords(body);
  if (words.includes('LIMIT') || words.includes('FETCH') || words.includes('OFFSET')) return sql;
  // A trailing line comment would swallow the LIMIT, hence the new line.
  return `${body}\nLIMIT ${n}`;
}

// For the extension's own tests.
exports.internals = {
  descriptor,
  validate,
  test,
  query,
  extractSchema,
  listDatabases,
  runQuery,
  runSql,
  splitStatements,
  capRows,
  firstWord,
  parseJsonKeepingNumbers,
  RawNumber,
  toCell,
  guessType,
  uniqueNames,
  sameTarget,
  nameHint,
  agentHint,
  studioPaging,
  errorText,
  headersOf,
  hooks,
  MAX_ROWS,
};
