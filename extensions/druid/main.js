// Main-process half of the Apache Druid extension: how Studio reaches a
// Druid cluster.
//
// Queries go over Druid's SQL API (POST /druid/v2/sql on the Router, or on
// a Broker), with Node's built-in http and https modules. INSERT and REPLACE
// run as SQL-based ingestion tasks (POST /druid/v2/sql/task) and are
// followed until the task ends. There is no driver to bundle, so the
// extension installs as it is.
//
// A saved connection looks like:
//   { type: 'druid', name, host, port, https, trustServerCertificate,
//     authType, username, password, timeZone }
//
// authType is one of:
//   none    no sign-in (a cluster without the basic security extension)
//   basic   user name and password (druid-basic-security), sent as
//           `Authorization: Basic`
//
// There is no maintained dbt adapter for Druid, so the extension offers no
// dbt profile: connections, the SQL editor, notebooks and the Data tree.

const http = require('node:http');
const https = require('node:https');
const { randomUUID } = require('node:crypto');

const AUTH_TYPES = ['none', 'basic'];
// The Router's port; a Broker answers SQL on 8082.
const DEFAULT_PORT = 8888;
// The grid gets at most MAX_ROWS rows of a result (Druid's sqlOuterLimit).
const MAX_ROWS = 10000;
const HIDDEN_SCHEMAS = ['INFORMATION_SCHEMA', 'sys'];
const MAX_RETRIES = 5;

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'druid',
  displayName: 'Apache Druid',
  aliases: ['apache-druid'],
  // No maintained dbt adapter exists for Druid.
  capabilities: { dbt: false },
  // Druid SQL (Apache Calcite): "double" quotes, names keep their case.
  sql: { rules: { quote: 'double', folding: 'none', limit: 'limit' } },
  lineageDialect: 'druid',
};

const trimmed = (value) => (value == null ? '' : String(value).trim());
const authOf = (conn) => (AUTH_TYPES.includes(conn.authType) ? conn.authType : 'none');
const usesHttps = (conn) => conn.https === true;
const hostOf = (conn) => trimmed(conn.host);
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;

// ------------------------------------------------------------- Rosetta

// Druid's JDBC access is the Avatica JDBC driver
// (org.apache.calcite.avatica:avatica-core) on the Router or Broker. The
// user name and password are not in the URL: Studio writes them to
// main.conf as `${db-user-<name>}` and `${db-password-<name>}`.
const rosettaSupport = {
  toJdbcUrl: (conn) =>
    `jdbc:avatica:remote:url=${usesHttps(conn) ? 'https' : 'http'}://${hostOf(conn)}:${portOf(conn)}/druid/v2/sql/avatica/;transparent_reconnection=true`,
};

// ------------------------------------------------------------ the client

// Kept by tests to stand in for the clock and for query ids.
const hooks = {
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  newId: () => `studio-${randomUUID()}`,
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
          'User-Agent': 'rosetta-dbt-studio-druid/0.1.0',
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

// A JSON number kept as the text the server sent, so BIGINT and DECIMAL
// values are not rounded (9007199254740993, 12345678901234567.123) and
// 10.50 keeps its zero.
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

// A nested value (LIST, STRUCT, MAP) as JSON text, numbers as sent.
const toJsonText = (value) => {
  if (value instanceof RawNumber) return value.text;
  if (Array.isArray(value)) return `[${value.map(toJsonText).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.entries(value)
      .map(([key, item]) => `${JSON.stringify(key)}:${toJsonText(item)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
};

const NUMBER_TYPES = ['INTEGER', 'SMALLINT', 'TINYINT', 'FLOAT', 'DOUBLE', 'REAL', 'DECIMAL'];

// A value as the result grid can show it. BIGINT comes back as a number
// when it is exact in JavaScript and as text when it is not
// (9007199254740993); DATE as its day; arrays and JSON as JSON text.
const toCell = (sqlType, value) => {
  if (value === null || value === undefined) return null;
  const type = String(sqlType || '').toUpperCase();
  if (value instanceof RawNumber) {
    const number = Number(value.text);
    if (type === 'BIGINT' || type === 'INTEGER' || type === 'SMALLINT' || type === 'TINYINT') {
      return Number.isSafeInteger(number) ? number : value.text;
    }
    if (NUMBER_TYPES.includes(type)) return number;
    return Number.isSafeInteger(number) || !Number.isInteger(number) ? number : value.text;
  }
  if (type === 'DATE' && typeof value === 'string') return value.replace(/T00:00:00(\.000)?Z$/, '');
  if (typeof value === 'object') return toJsonText(value);
  return value;
};

const parseJson = (text) => {
  try {
    return text.trim() ? JSON.parse(text) : {};
  } catch {
    throw new Error(`The server did not answer with JSON: ${text.slice(0, 200)}`);
  }
};

// The message of an error answer. Druid answers
// {"error": "druidException", "errorCode": "invalidInput", "errorMessage": "..."}
// (older versions: {"error": "...", "errorMessage": "...", "errorClass": "..."}).
const errorText = (answer) => {
  try {
    const parsed = JSON.parse(answer.body);
    // The ingestion endpoint wraps it: {"taskId", "state": "FAILED", "error": {...}}.
    const body = parsed.error && typeof parsed.error === 'object' ? parsed.error : parsed;
    const message = body.errorMessage || body.message || (typeof body.error === 'string' ? body.error : '');
    if (message) return message;
  } catch {
    // Not JSON.
  }
  if (answer.status === 401) return 'Druid refused the sign-in (HTTP 401): check the user name and password';
  if (answer.status === 403) return 'Druid refused the request (HTTP 403): the user lacks permission for it';
  const text = answer.body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  return text ? `${text.slice(0, 300)} (HTTP ${answer.status})` : `The server answered HTTP ${answer.status}`;
};

const authHeaders = (conn) => {
  if (authOf(conn) !== 'basic') return {};
  const token = Buffer.from(`${trimmed(conn.username)}:${conn.password == null ? '' : String(conn.password)}`).toString('base64');
  return { Authorization: `Basic ${token}` };
};

// One API request; busy answers are retried. Resolves with the raw body.
const call = async (conn, method, path, body, signal) => {
  let attempt = 0;
  for (;;) {
    // eslint-disable-next-line no-await-in-loop
    const answer = await exchange(conn, method, `${baseUrl(conn)}${path}`, authHeaders(conn), body, signal);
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

const queryContext = (conn, extra) => {
  const context = { ...extra };
  if (trimmed(conn.timeZone)) context.sqlTimeZone = trimmed(conn.timeZone);
  return context;
};

// A SELECT (or EXPLAIN, or anything else the SQL API answers at once):
// { columns: [{ name, sqlType, druidType }], rows }.
// `control.queryId` is the running query (Stop cancels it on the server).
const runQuery = async (conn, sql, control = {}, signal) => {
  const queryId = hooks.newId();
  control.queryId = queryId;
  try {
    const body = await call(
      conn,
      'POST',
      '/druid/v2/sql',
      {
        query: sql,
        resultFormat: 'array',
        header: true,
        typesHeader: true,
        sqlTypesHeader: true,
        context: queryContext(conn, { sqlQueryId: queryId, sqlOuterLimit: MAX_ROWS }),
      },
      signal,
    );
    const all = parseJsonKeepingNumbers(body);
    if (!Array.isArray(all) || all.length < 3) throw new Error('Druid answered without a result header');
    const [names, druidTypes, sqlTypes] = all;
    const plain = (value) => (value instanceof RawNumber ? value.text : value == null ? '' : String(value));
    const columns = names.map((name, index) => ({
      name: plain(name),
      druidType: plain(druidTypes[index]),
      sqlType: plain(sqlTypes[index]),
    }));
    return { columns, rows: all.slice(3) };
  } finally {
    control.queryId = null;
  }
};

const FINAL_TASK_STATES = ['SUCCESS', 'FAILED'];

// INSERT or REPLACE: an SQL-based ingestion task, followed to its end.
// Answers one row: { task_id, status, duration_ms }.
const runIngestion = async (conn, sql, control = {}, signal) => {
  const submitted = parseJson(
    await call(conn, 'POST', '/druid/v2/sql/task', { query: sql, context: queryContext(conn, {}) }, signal),
  );
  const { taskId } = submitted;
  if (!taskId) throw new Error('Druid did not start an ingestion task for the statement');
  control.taskId = taskId;
  try {
    let wait = 250;
    for (;;) {
      if (control.cancelled) throw cancelledError();
      // eslint-disable-next-line no-await-in-loop
      await hooks.sleep(wait);
      wait = Math.min(wait * 2, 2000);
      // eslint-disable-next-line no-await-in-loop
      const answer = parseJson(await call(conn, 'GET', `/druid/indexer/v1/task/${encodeURIComponent(taskId)}/status`, null, signal));
      const status = answer.status || {};
      const state = String(status.statusCode || status.status || '').toUpperCase();
      if (FINAL_TASK_STATES.includes(state)) {
        if (state === 'FAILED') {
          if (control.cancelled) throw cancelledError();
          throw new Error(status.errorMsg || `The ingestion task ${taskId} failed`);
        }
        return {
          columns: [
            { name: 'task_id', sqlType: 'VARCHAR' },
            { name: 'status', sqlType: 'VARCHAR' },
            { name: 'duration_ms', sqlType: 'BIGINT' },
          ],
          rows: [[taskId, state, new RawNumber(String(Number(status.duration) || 0))]],
        };
      }
    }
  } finally {
    control.taskId = null;
  }
};


// Splits a script into statements at semicolons outside strings, quoted
// names and comments. Druid takes SET statements ahead of one statement.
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
    } else if (c === "'" || c === '"' || c === '`') {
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

// Column names for row objects. Druid may answer with a repeated name (two
// columns called a): the second becomes a_2.
const uniqueNames = (names) => {
  const seen = new Map();
  return names.map((raw, index) => {
    const base = raw || `column${index + 1}`;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
};

// The first word of a statement outside comments, upper case.
const firstWord = (statement) => {
  const words = topLevelWords(statement);
  return words.length ? words[0] : '';
};

// Groups each run of SET statements with the statement after it, as Druid
// takes them in one request ("SET sqlTimeZone = 'Europe/Skopje'; SELECT ...").
const groupStatements = (statements) => {
  const groups = [];
  let sets = [];
  statements.forEach((statement) => {
    if (firstWord(statement) === 'SET') sets.push(statement);
    else {
      groups.push({ text: [...sets, statement].join(';\n'), kind: firstWord(statement) });
      sets = [];
    }
  });
  if (sets.length) groups.push({ text: sets.join(';\n'), kind: 'SET' });
  return groups;
};

const messageOf = (error) => {
  if (!error) return 'Unknown error';
  if (error.code === 'ECONNREFUSED') {
    return `Nothing answers at ${error.address || ''}:${error.port || ''}. Is Druid running, and is this its Router (8888) or Broker (8082) port?`;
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
  if (authOf(conn) === 'basic') {
    if (!trimmed(conn.username)) throw new Error('User is required');
    if (!conn.password) throw new Error('Password is required');
  }
};

const test = async (conn) => {
  await validate(conn);
  try {
    const { rows } = await runQuery(conn, 'SELECT 1 AS ok');
    const value = rows[0] && rows[0][0];
    return Number(value instanceof RawNumber ? value.text : value) === 1;
  } catch (error) {
    throw new Error(messageOf(error));
  }
};

const query = async (conn, studioSql, ctx) => {
  const groups = groupStatements(splitStatements(studioPaging(studioSql)));
  if (!groups.length) return { success: true, data: [], fields: [], rowCount: 0 };
  const controller = new AbortController();
  const control = { cancelled: false, queryId: null, taskId: null };
  if (ctx && ctx.onCancelable) {
    ctx.onCancelable(async () => {
      control.cancelled = true;
      const { queryId, taskId } = control;
      try {
        if (queryId) await call(conn, 'DELETE', `/druid/v2/sql/${encodeURIComponent(queryId)}`, null, null);
        if (taskId) await call(conn, 'POST', `/druid/indexer/v1/task/${encodeURIComponent(taskId)}/shutdown`, null, null);
      } catch {
        // The query may already have finished.
      }
      // A request still waiting on the server is dropped.
      setTimeout(() => controller.abort(), 3000);
    });
  }
  try {
    let result = null;
    for (const group of groups) {
      if (control.cancelled) throw cancelledError();
      const ingest = group.kind === 'INSERT' || group.kind === 'REPLACE';
      // eslint-disable-next-line no-await-in-loop
      result = ingest
        ? await runIngestion(conn, group.text, control, controller.signal)
        : await runQuery(conn, group.text, control, controller.signal);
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

const quoteText = (text) => `'${String(text).replace(/'/g, "''")}'`;

const rowsAsObjects = ({ columns, rows }) =>
  rows.map((row) =>
    Object.fromEntries(
      columns.map((column, index) => {
        const value = row[index];
        return [column.name, value instanceof RawNumber ? value.text : value];
      }),
    ),
  );

// The datasources, lookups and views, from INFORMATION_SCHEMA. Datasources
// are in the schema druid; system tables are not shown.
const extractSchema = async (conn) => {
  const where = `TABLE_SCHEMA NOT IN (${HIDDEN_SCHEMAS.map(quoteText).join(', ')})`;
  try {
    const tableRows = rowsAsObjects(
      await runQuery(
        conn,
        `SELECT TABLE_SCHEMA, TABLE_NAME, TABLE_TYPE FROM INFORMATION_SCHEMA.TABLES WHERE ${where} ORDER BY TABLE_SCHEMA, TABLE_NAME`,
      ),
    );
    const columnRows = rowsAsObjects(
      await runQuery(
        conn,
        `SELECT TABLE_SCHEMA, TABLE_NAME, COLUMN_NAME, ORDINAL_POSITION, IS_NULLABLE, DATA_TYPE, NUMERIC_PRECISION, NUMERIC_SCALE FROM INFORMATION_SCHEMA.COLUMNS WHERE ${where} ORDER BY TABLE_SCHEMA, TABLE_NAME, ORDINAL_POSITION`,
      ),
    );
    const tables = new Map();
    tableRows.forEach((row) => {
      tables.set(`${row.TABLE_SCHEMA}\u0000${row.TABLE_NAME}`, {
        name: row.TABLE_NAME,
        type: /VIEW/i.test(String(row.TABLE_TYPE)) ? 'VIEW' : 'TABLE',
        schema: row.TABLE_SCHEMA,
        columns: [],
      });
    });
    columnRows.forEach((row) => {
      const table = tables.get(`${row.TABLE_SCHEMA}\u0000${row.TABLE_NAME}`);
      if (!table) return;
      const precision = Number(row.NUMERIC_PRECISION) || 0;
      // Druid gives DOUBLE and FLOAT the scale -2147483648.
      const scale = Math.max(Number(row.NUMERIC_SCALE) || 0, 0);
      table.columns.push({
        name: row.COLUMN_NAME,
        typeName: String(row.DATA_TYPE || ''),
        ordinalPosition: table.columns.length + 1,
        primaryKeySequenceId: 0,
        columnDisplaySize: 0,
        scale,
        precision,
        columnProperties: [],
        autoincrement: false,
        primaryKey: false,
        nullable: String(row.IS_NULLABLE).toUpperCase() !== 'NO',
        // Druid keeps no primary or foreign keys.
        foreignKeys: [],
      });
    });
    return { tables: Array.from(tables.values()) };
  } catch (error) {
    throw new Error(messageOf(error));
  }
};

// The datasources, for the form's check: [name].
const listDatasources = async (conn) => {
  await validate(conn);
  try {
    const answer = parseJson(await call(conn, 'GET', '/druid/v2/datasources', null, null));
    return Array.isArray(answer) ? answer.map(String).sort() : [];
  } catch (error) {
    throw new Error(messageOf(error));
  }
};

const sameTarget = (a, b) =>
  hostOf(a).toLowerCase() === hostOf(b).toLowerCase() && portOf(a) === portOf(b) && usesHttps(a) === usesHttps(b);

const nameHint = (conn) => hostOf(conn) || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to Apache Druid, a real-time analytics database (Druid SQL, based on Apache Calcite). ' +
  'Datasources are tables in the schema druid (SELECT ... FROM orders or druid.orders); lookups are in lookup, views in view; system tables in sys and INFORMATION_SCHEMA. ' +
  'Every datasource has the time column __time (TIMESTAMP); filter on __time wherever you can, as Druid prunes segments by time. ' +
  'Quote names with "double" quotes; names keep their case. Limit rows with LIMIT n OFFSET m. Run one statement at a time; SET statements may come before it. ' +
  'Joins work best with a small right side (a lookup or a subquery). There are no primary or foreign keys, no UPDATE or DELETE. ' +
  'Write data with INSERT INTO ds SELECT ... PARTITIONED BY DAY or REPLACE INTO ds OVERWRITE ALL SELECT ... PARTITIONED BY DAY, which run as ingestion tasks. ' +
  'Use Druid functions: TIME_FLOOR(__time, \'PT1H\'), TIME_PARSE, TIME_FORMAT, DATE_TRUNC, MILLIS_TO_TIMESTAMP, APPROX_COUNT_DISTINCT, APPROX_QUANTILE_DS, ' +
  'LATEST, EARLIEST, ARRAY_AGG, STRING_AGG, JSON_VALUE, LOOKUP(col, \'name\'), COALESCE, CAST.';

exports.activate = (api) => {
  // From here on Studio can save, test and query Druid connections, show
  // their datasources and give the Rosetta CLI a JDBC URL. Druid has no
  // maintained dbt adapter, so there is no dbt profile. Removed again when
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
    dispose: () => {},
    integrations: {
      'rosetta.rosetta-cli': rosettaSupport,
    },
  });
  // The form's datasource list. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('druid:list-datasources', async (_event, conn) => {
    try {
      return { ok: true, items: await listDatasources(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('Apache Druid connections are available');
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
  rosettaSupport,
  validate,
  test,
  query,
  extractSchema,
  listDatasources,
  runQuery,
  runIngestion,
  splitStatements,
  groupStatements,
  parseJsonKeepingNumbers,
  RawNumber,
  toCell,
  toJsonText,
  uniqueNames,
  sameTarget,
  nameHint,
  agentHint,
  studioPaging,
  errorText,
  hooks,
};
