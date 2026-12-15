// Main-process half of the Apache Pinot extension: how Studio reaches a
// Pinot cluster.
//
// Queries go to a Broker (POST /query/sql), the Data tree is read from the
// Controller (GET /tables, GET /tables/<table>/schema), both over HTTP with
// Node's built-in http and https modules. There is no driver to bundle, so
// the extension installs as it is.
//
// A saved connection looks like:
//   { type: 'pinot', name, host, port, controllerHost, controllerPort,
//     https, trustServerCertificate, authType, username, password, token,
//     multistage, timeoutMs }
//
// host and port are the Broker's (8099 by default); the Controller is on
// controllerHost (the same host when empty) and controllerPort (9000).
// authType is one of:
//   none    no sign-in
//   basic   user name and password (Pinot's basic access control)
//   token   a bearer token (`Authorization: Bearer`, as StarTree Cloud and
//           Pinot's JWT access control take it)
//
// There is no maintained dbt adapter for Pinot, so the extension offers no
// dbt profile: connections, the SQL editor, notebooks and the Data tree.

const http = require('node:http');
const https = require('node:https');
const { randomUUID } = require('node:crypto');

const AUTH_TYPES = ['none', 'basic', 'token'];
const DEFAULT_PORT = 8099;
const DEFAULT_CONTROLLER_PORT = 9000;
// The grid gets at most MAX_ROWS rows: a SELECT without its own LIMIT is
// given this one (Pinot's single-stage engine would otherwise stop at 10).
const MAX_ROWS = 10000;
const MAX_RETRIES = 5;
const SCHEMA_READS_AT_ONCE = 8;

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'pinot',
  displayName: 'Apache Pinot',
  aliases: ['apache-pinot'],
  // No maintained dbt adapter exists for Pinot.
  capabilities: { dbt: false },
  // Pinot SQL (Apache Calcite): "double" quotes, names keep their case.
  sql: { rules: { quote: 'double', folding: 'none', limit: 'limit' } },
  lineageDialect: 'pinot',
};

const trimmed = (value) => (value == null ? '' : String(value).trim());
const authOf = (conn) => (AUTH_TYPES.includes(conn.authType) ? conn.authType : 'none');
const usesHttps = (conn) => conn.https === true;
const hostOf = (conn) => trimmed(conn.host);
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const controllerHostOf = (conn) => trimmed(conn.controllerHost) || hostOf(conn);
const controllerPortOf = (conn) => Number(conn.controllerPort) || DEFAULT_CONTROLLER_PORT;
// The multi-stage engine (joins, subqueries, window functions) unless
// switched off.
const multistageOf = (conn) => conn.multistage !== false;
const timeoutOf = (conn) => Number(conn.timeoutMs) || 120000;

// ------------------------------------------------------------- Rosetta

// The Apache Pinot JDBC driver (Maven org.apache.pinot:pinot-jdbc-client),
// which finds the Brokers through the Controller. The user name and
// password are not in the URL: Studio writes them to main.conf as
// `${db-user-<name>}` and `${db-password-<name>}`.
const rosettaSupport = {
  toJdbcUrl: (conn) => {
    const params = [];
    if (usesHttps(conn)) params.push('scheme=https');
    if (!multistageOf(conn)) params.push('useMultistageEngine=false');
    else params.push('useMultistageEngine=true');
    return `jdbc:pinot://${controllerHostOf(conn)}:${controllerPortOf(conn)}?${params.join('&')}`;
  },
};

// ------------------------------------------------------------ the client

// Kept by tests to stand in for the clock and for query ids.
const hooks = {
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  newId: () => `studio-${randomUUID()}`,
};

const brokerUrl = (conn) => `${usesHttps(conn) ? 'https' : 'http'}://${hostOf(conn)}:${portOf(conn)}`;
const controllerUrl = (conn) => `${usesHttps(conn) ? 'https' : 'http'}://${controllerHostOf(conn)}:${controllerPortOf(conn)}`;

const tlsOptions = (conn) => ({ rejectUnauthorized: !conn.trustServerCertificate });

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
          'User-Agent': 'rosetta-dbt-studio-pinot/0.1.0',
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

const INTEGER_TYPES = ['INT', 'LONG', 'TIMESTAMP_MS'];
const NUMBER_TYPES = ['INT', 'LONG', 'FLOAT', 'DOUBLE'];

// A value as the result grid can show it. LONG comes back as a number when
// it is exact in JavaScript and as text when not (9007199254740993);
// BIG_DECIMAL as exact text; arrays and JSON objects as JSON text.
const toCell = (pinotType, value) => {
  if (value === null || value === undefined) return null;
  const type = String(pinotType || '').toUpperCase();
  if (value instanceof RawNumber) {
    const number = Number(value.text);
    if (type === 'BIG_DECIMAL') return value.text;
    if (INTEGER_TYPES.includes(type)) return Number.isSafeInteger(number) ? number : value.text;
    if (NUMBER_TYPES.includes(type)) return number;
    return Number.isSafeInteger(number) || !Number.isInteger(number) ? number : value.text;
  }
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

// Pinot's messages carry a Java stack and class names:
//   "UnknownColumnError:\norg...BadQueryRequestException: Unknown columnName 'x' found in the query\n\tat ..."
// Kept: the first line that says what went wrong, without class names.
const cleanMessage = (text) => {
  const lines = String(text || '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !/^at [\w$.<>]+\(/.test(line) && !/^\.\.\./.test(line));
  const meaningful = lines
    .map((line) =>
      line
        .replace(/^ProcessingException\(errorCode:\d+, message:/, '')
        .replace(/^(?:[a-z_$][\w$]*\.)+[A-Z][\w$]*(?:Exception|Error)(?::\s*|$)/, '')
        .replace(/^(?:[A-Z][A-Za-z]*(?:Error|Exception)):\s*/, '')
        .trim(),
    )
    .filter((line) => line && !/^(?:[a-z_$][\w$]*\.)+[\w$]+\(.*\)$/.test(line));
  const best = meaningful.find((line) => /From line \d+, column \d+/.test(line)) || meaningful[0];
  if (!best) return String(text || '').slice(0, 300);
  // "Error composing query plan for '...': From line 1, column 8 ...: Column 'x' not found in any table'"
  const calcite = /(From line \d+, column \d+ to line \d+, column \d+: .*?)'?$/.exec(best);
  return (calcite ? calcite[1] : best).slice(0, 500);
};

// The message of an error answer.
const errorText = (answer) => {
  try {
    const body = JSON.parse(answer.body);
    if (Array.isArray(body.exceptions) && body.exceptions.length) return cleanMessage(body.exceptions[0].message);
    const message = body.error || body.message;
    if (message) return cleanMessage(message);
  } catch {
    // Not JSON.
  }
  if (answer.status === 401) return 'Pinot refused the sign-in (HTTP 401): check the user name and password, or the token';
  if (answer.status === 403) return 'Pinot refused the request (HTTP 403): the user lacks permission for it';
  const text = answer.body.replace(/<[^>]+>/g, ' ').trim();
  return text ? `${cleanMessage(text)} (HTTP ${answer.status})` : `The server answered HTTP ${answer.status}`;
};

const authHeaders = (conn) => {
  if (authOf(conn) === 'basic') {
    const token = Buffer.from(`${trimmed(conn.username)}:${conn.password == null ? '' : String(conn.password)}`).toString('base64');
    return { Authorization: `Basic ${token}` };
  }
  if (authOf(conn) === 'token') {
    const token = trimmed(conn.token);
    return { Authorization: /^(Bearer|Basic) /i.test(token) ? token : `Bearer ${token}` };
  }
  return {};
};

// One API request; busy answers are retried. Resolves with the raw body.
const call = async (conn, base, method, path, body, signal) => {
  let attempt = 0;
  for (;;) {
    // eslint-disable-next-line no-await-in-loop
    const answer = await exchange(conn, method, `${base}${path}`, authHeaders(conn), body, signal);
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

// Runs one query on the Broker: { columns: [{ name, type }], rows }.
// `control.queryId` is the running query's client id (Stop cancels it).
const runQuery = async (conn, sql, control = {}, signal) => {
  const queryId = hooks.newId();
  control.queryId = queryId;
  try {
    const options = [
      `useMultistageEngine=${multistageOf(conn)}`,
      `timeoutMs=${timeoutOf(conn)}`,
      `clientQueryId=${queryId}`,
    ];
    const body = await call(conn, brokerUrl(conn), 'POST', '/query/sql', { sql, queryOptions: options.join(';') }, signal);
    const answer = parseJsonKeepingNumbers(body);
    if (Array.isArray(answer.exceptions) && answer.exceptions.length) {
      const first = answer.exceptions[0];
      throw new Error(cleanMessage(first && first.message));
    }
    const table = answer.resultTable;
    if (!table) return { columns: [], rows: [] };
    const schema = table.dataSchema || {};
    const names = schema.columnNames || [];
    const types = schema.columnDataTypes || [];
    return {
      columns: names.map((name, index) => ({ name: String(name), type: String(types[index] || '') })),
      rows: (table.rows || []).slice(0, MAX_ROWS),
    };
  } finally {
    control.queryId = null;
  }
};


// Splits a script into statements at semicolons outside strings, quoted
// names and comments. Pinot takes SET statements ahead of one statement.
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

// Column names for row objects. Pinot may answer with a repeated name (two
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

const firstWord = (statement) => {
  const words = topLevelWords(statement);
  return words.length ? words[0] : '';
};

// Groups each run of SET statements with the statement after it, as Pinot
// takes them in one request ("SET timeoutMs = 300000; SELECT ...").
const groupStatements = (statements) => {
  const groups = [];
  let sets = [];
  statements.forEach((statement) => {
    if (firstWord(statement) === 'SET') sets.push(statement);
    else {
      groups.push({ sets, statement });
      sets = [];
    }
  });
  if (sets.length) groups.push({ sets, statement: '' });
  return groups;
};

// A SELECT without a LIMIT of its own gets LIMIT MAX_ROWS.
const withRowCap = (statement) => {
  const words = topLevelWords(statement);
  if (!['SELECT', 'WITH'].includes(words[0]) || words.includes('LIMIT')) return statement;
  // A trailing line comment would swallow the LIMIT, hence the new line.
  return `${statement}\nLIMIT ${MAX_ROWS}`;
};

const groupText = (group) =>
  [...group.sets, group.statement ? withRowCap(group.statement) : ''].filter(Boolean).join(';\n');

const messageOf = (error, which) => {
  if (!error) return 'Unknown error';
  if (error.code === 'ECONNREFUSED') {
    const what = which === 'controller' ? "Controller (9000)" : 'Broker (8099)';
    return `Nothing answers at ${error.address || ''}:${error.port || ''}. Is Pinot running, and is this its ${what} port?`;
  }
  if (error.code === 'ENOTFOUND') return `The host ${error.hostname || ''} was not found`;
  if (/EPROTO|wrong version number/i.test(error.message || '')) {
    return 'The server does not speak HTTPS on this port: switch off "Use HTTPS" or pick the TLS port';
  }
  return error.message || String(error);
};

// ----------------------------------------------------- what Studio calls

const validate = async (conn) => {
  for (const [label, host] of [
    ['Broker host', hostOf(conn)],
    ['Controller host', trimmed(conn.controllerHost)],
  ]) {
    if (label === 'Broker host' && !host) throw new Error('Host is required');
    if (host && (/^[a-z]+:\/\//i.test(host) || host.includes('/'))) throw new Error(`${label}: enter the host name only, without http:// or a path`);
  }
  for (const [label, value] of [
    ['Port', conn.port],
    ['Controller port', conn.controllerPort],
  ]) {
    if (value !== undefined && value !== '' && value !== null) {
      const port = Number(value);
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`${label} must be a number between 1 and 65535`);
    }
  }
  if (authOf(conn) === 'basic') {
    if (!trimmed(conn.username)) throw new Error('User is required');
    if (!conn.password) throw new Error('Password is required');
  }
  if (authOf(conn) === 'token' && !trimmed(conn.token)) throw new Error('The token is required');
};

const test = async (conn) => {
  await validate(conn);
  try {
    const { rows } = await runQuery(conn, 'SELECT 1 AS ok');
    const value = rows[0] && rows[0][0];
    return Number(value instanceof RawNumber ? value.text : value) === 1;
  } catch (error) {
    throw new Error(messageOf(error, 'broker'));
  }
};

const query = async (conn, studioSql, ctx) => {
  const groups = groupStatements(splitStatements(studioPaging(studioSql)));
  if (!groups.length) return { success: true, data: [], fields: [], rowCount: 0 };
  const controller = new AbortController();
  const control = { cancelled: false, queryId: null };
  if (ctx && ctx.onCancelable) {
    ctx.onCancelable(async () => {
      control.cancelled = true;
      const { queryId } = control;
      if (queryId) {
        try {
          // Works where the Broker allows cancelling
          // (pinot.broker.enable.query.cancellation).
          await call(conn, brokerUrl(conn), 'DELETE', `/clientQuery/${encodeURIComponent(queryId)}`, null, null);
        } catch {
          // Not allowed, or already finished: the request is dropped below.
        }
      }
      controller.abort();
    });
  }
  try {
    let result = null;
    for (const group of groups) {
      if (control.cancelled) throw cancelledError();
      // eslint-disable-next-line no-await-in-loop
      result = await runQuery(conn, groupText(group), control, controller.signal);
    }
    const names = uniqueNames(result.columns.map((column) => column.name));
    const data = result.rows.map((row) =>
      Object.fromEntries(names.map((name, index) => [name, toCell(result.columns[index].type, row[index])])),
    );
    return {
      success: true,
      data,
      fields: names.map((name, index) => ({ name, type: -1, dataTypeName: result.columns[index].type })),
      rowCount: data.length,
    };
  } catch (error) {
    return {
      success: false,
      error: control.cancelled || (error && error.cancelled) ? 'Query cancelled' : messageOf(error, 'broker'),
    };
  }
};

// The tables on the Controller.
const listTables = async (conn) => {
  await validate(conn);
  try {
    const answer = parseJson(await call(conn, controllerUrl(conn), 'GET', '/tables', null, null));
    return (answer.tables || []).map(String).sort((a, b) => a.localeCompare(b));
  } catch (error) {
    throw new Error(messageOf(error, 'controller'));
  }
};

// Every table with its columns, from the Controller's schemas: dimension,
// metric, date-time and complex fields in the schema's order. Multi-value
// columns read as STRING_ARRAY and so on; upsert primary keys are marked.
const extractSchema = async (conn) => {
  const names = await listTables(conn);
  const schemas = new Array(names.length);
  let next = 0;
  const worker = async () => {
    while (next < names.length) {
      const index = next;
      next += 1;
      try {
        // eslint-disable-next-line no-await-in-loop
        schemas[index] = parseJson(
          await call(conn, controllerUrl(conn), 'GET', `/tables/${encodeURIComponent(names[index])}/schema`, null, null),
        );
      } catch {
        schemas[index] = null;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(SCHEMA_READS_AT_ONCE, names.length) }, worker));
  const tables = names.map((name, index) => {
    const schema = schemas[index] || {};
    const keys = Array.isArray(schema.primaryKeyColumns) ? schema.primaryKeyColumns : [];
    const fields = [
      ...(schema.dimensionFieldSpecs || []),
      ...(schema.metricFieldSpecs || []),
      ...(schema.dateTimeFieldSpecs || []),
      ...(schema.timeFieldSpec && schema.timeFieldSpec.incomingGranularitySpec ? [schema.timeFieldSpec.incomingGranularitySpec] : []),
      ...(schema.complexFieldSpecs || []),
    ];
    return {
      name,
      type: 'TABLE',
      schema: 'default',
      columns: fields.map((field, position) => {
        const key = keys.indexOf(field.name);
        const dataType = String(field.dataType || '');
        return {
          name: field.name,
          typeName: field.singleValueField === false ? `${dataType}_ARRAY` : dataType,
          ordinalPosition: position + 1,
          primaryKeySequenceId: key >= 0 ? key + 1 : 0,
          columnDisplaySize: 0,
          scale: 0,
          precision: 0,
          columnProperties: [],
          autoincrement: false,
          primaryKey: key >= 0,
          nullable: field.notNull !== true,
          foreignKeys: [],
        };
      }),
    };
  });
  return { tables };
};

const sameTarget = (a, b) =>
  hostOf(a).toLowerCase() === hostOf(b).toLowerCase() &&
  portOf(a) === portOf(b) &&
  controllerHostOf(a).toLowerCase() === controllerHostOf(b).toLowerCase() &&
  controllerPortOf(a) === controllerPortOf(b);

const nameHint = (conn) => hostOf(conn) || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to Apache Pinot, a real-time OLAP database (Pinot SQL, based on Apache Calcite). ' +
  'Tables have no schema prefix (SELECT ... FROM baseballStats). Quote names with "double" quotes; names keep their case; strings use single quotes. ' +
  'Queries run on the multi-stage engine, which takes joins, subqueries, window functions and UNION. Always add LIMIT n. ' +
  'Time columns are often LONG epoch milliseconds or TIMESTAMP: use DATETRUNC(\'DAY\', ts), DATETIMECONVERT, FROMDATETIME, TODATETIME, ago(\'P1D\'), now(). ' +
  'Aggregations: COUNT, SUM, AVG, MIN, MAX, DISTINCTCOUNT, DISTINCTCOUNTHLL, PERCENTILE(col, 95), PERCENTILETDIGEST, LASTWITHTIME. ' +
  'JSON columns: JSON_EXTRACT_SCALAR(col, \'$.a\', \'STRING\'), JSON_MATCH. Multi-value columns: ARRAYLENGTH, VALUEIN, filters match any value. ' +
  'There is no INSERT, UPDATE or DELETE in SQL: data comes from ingestion. There are no foreign keys.';

exports.activate = (api) => {
  // From here on Studio can save, test and query Pinot connections, show
  // their tables and give the Rosetta CLI a JDBC URL. Pinot has no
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
  // The form's table list. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('pinot:list-tables', async (_event, conn) => {
    try {
      return { ok: true, items: await listTables(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('Apache Pinot connections are available');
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
  listTables,
  runQuery,
  splitStatements,
  groupStatements,
  groupText,
  withRowCap,
  cleanMessage,
  errorText,
  parseJsonKeepingNumbers,
  RawNumber,
  toCell,
  uniqueNames,
  sameTarget,
  nameHint,
  agentHint,
  studioPaging,
  hooks,
};
