// Main-process half of the Apache Kylin extension: how Studio reaches a
// Kylin server.
//
// Queries, projects and table metadata go over Kylin's REST API
// (POST /kylin/api/query, GET /kylin/api/projects,
// GET /kylin/api/query/tables_and_columns), with Node's built-in http and
// https modules. There is no driver to bundle, so the extension installs as
// it is.
//
// A saved connection looks like:
//   { type: 'kylin', name, host, port, project, https,
//     trustServerCertificate, authType, username, password, timeoutMs }
//
// Kylin always asks for a login (ADMIN / KYLIN on a fresh install): the
// user name and password are sent with HTTP basic auth, which also serves
// Kylin's LDAP sign-in. Every query runs in a project.
//
// There is no maintained dbt adapter for Kylin, so the extension offers no
// dbt profile: connections, the SQL editor, notebooks and the Data tree.

const http = require('node:http');
const https = require('node:https');

const DEFAULT_PORT = 7070;
// Results shown in the grid, at most.
const MAX_ROWS = 10000;
const MAX_RETRIES = 3;
// The v4 public API answers { code, data, msg }; Kylin 4 answers the data
// itself. Both are read.
const ACCEPT = 'application/vnd.apache.kylin-v4-public+json';

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'kylin',
  displayName: 'Apache Kylin',
  aliases: ['apache-kylin'],
  // No maintained dbt adapter exists for Kylin.
  capabilities: { dbt: false },
  // Kylin SQL (Apache Calcite): "double" quotes, unquoted names in upper
  // case.
  sql: { rules: { quote: 'double', folding: 'upper', limit: 'limit' } },
  lineageDialect: 'kylin',
};

const trimmed = (value) => (value == null ? '' : String(value).trim());
const usesHttps = (conn) => conn.https === true;
const hostOf = (conn) => trimmed(conn.host);
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const projectOf = (conn) => trimmed(conn.project);
const timeoutOf = (conn) => Number(conn.timeoutMs) || 300000;

// ------------------------------------------------------------- Rosetta

// The Apache Kylin JDBC driver (Maven org.apache.kylin:kylin-jdbc). The
// user name and password are not in the URL: Studio writes them to
// main.conf as `${db-user-<name>}` and `${db-password-<name>}`.
const rosettaSupport = {
  toJdbcUrl: (conn) =>
    `jdbc:kylin://${hostOf(conn)}:${portOf(conn)}/${projectOf(conn)}${usesHttps(conn) ? '?ssl=true' : ''}`,
};

// ------------------------------------------------------------ the client

// Kept by tests to stand in for the clock.
const hooks = {
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

const baseUrl = (conn) => `${usesHttps(conn) ? 'https' : 'http'}://${hostOf(conn)}:${portOf(conn)}/kylin/api`;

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
          Accept: ACCEPT,
          'User-Agent': 'rosetta-dbt-studio-kylin/0.1.0',
          ...(payload == null ? {} : { 'Content-Type': 'application/json;charset=utf-8', 'Content-Length': Buffer.byteLength(payload) }),
          ...headers,
        },
        ...(target.protocol === 'https:' ? tlsOptions(conn) : {}),
        timeout: timeoutOf(conn) + 10000,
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
    request.on('timeout', () => request.destroy(new Error('The server did not answer in time')));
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
const parseJson = (text) => {
  try {
    return text.trim() ? JSON.parse(text) : {};
  } catch {
    throw new Error(`The server did not answer with JSON: ${text.slice(0, 200)}`);
  }
};

// The payload of an answer: v4 public answers wrap it as { code, data, msg }.
const dataOf = (answer) => (answer && typeof answer === 'object' && 'code' in answer && 'data' in answer ? answer.data : answer);

// Kylin's messages end with the SQL ("\nwhile executing SQL: ...") and may
// carry Java class names and a stack. Kept: what went wrong.
const cleanMessage = (text) => {
  const raw = String(text || '');
  const lines = raw
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !/^at [\w$.<>]+\(/.test(line) && !/^\.\.\./.test(line) && !/^while executing SQL:/i.test(line))
    .map((line) =>
      line
        .replace(/^(?:[a-z_$][\w$]*\.)+[A-Z][\w$]*(?:Exception|Error)(?::\s*|$)/, '')
        .replace(/^\[[A-Z ]+Exception\]\s*/, '')
        .trim(),
    )
    .filter(Boolean);
  const best = lines.find((line) => /From line \d+, column \d+/.test(line)) || lines[0];
  if (!best) return raw.slice(0, 300);
  const calcite = /(From line \d+, column \d+ to line \d+, column \d+: .*)$/.exec(best);
  return (calcite ? calcite[1] : best).slice(0, 500);
};

// The message of an error answer.
const errorText = (answer) => {
  try {
    const body = JSON.parse(answer.body);
    const message = body.msg || body.exception || body.message || (body.data && body.data.exceptionMessage);
    if (message) return cleanMessage(message);
  } catch {
    // Not JSON.
  }
  if (answer.status === 401) return 'Kylin refused the sign-in (HTTP 401): check the user name and password';
  if (answer.status === 403) return 'Kylin refused the request (HTTP 403): the user lacks permission for this project';
  const text = answer.body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  return text ? `${text.slice(0, 300)} (HTTP ${answer.status})` : `The server answered HTTP ${answer.status}`;
};

const authHeaders = (conn) => {
  const token = Buffer.from(`${trimmed(conn.username)}:${conn.password == null ? '' : String(conn.password)}`).toString('base64');
  return { Authorization: `Basic ${token}` };
};

// One API request; busy answers are retried. Resolves with the parsed
// payload.
const call = async (conn, method, path, body, signal) => {
  let attempt = 0;
  for (;;) {
    // eslint-disable-next-line no-await-in-loop
    const answer = await exchange(conn, method, `${baseUrl(conn)}${path}`, authHeaders(conn), body, signal);
    if (answer.status >= 200 && answer.status < 300) {
      const parsed = parseJson(answer.body);
      if (parsed && typeof parsed === 'object' && parsed.code && parsed.code !== '000') {
        throw new Error(cleanMessage(parsed.msg || `Kylin answered code ${parsed.code}`));
      }
      return dataOf(parsed);
    }
    if ([429, 502, 503, 504].includes(answer.status) && attempt < MAX_RETRIES) {
      attempt += 1;
      // eslint-disable-next-line no-await-in-loop
      await hooks.sleep(300 * attempt);
      continue;
    }
    const error = new Error(errorText(answer));
    error.status = answer.status;
    throw error;
  }
};

const INTEGER_TYPES = ['TINYINT', 'SMALLINT', 'INTEGER', 'INT', 'BIGINT'];
const FLOAT_TYPES = ['FLOAT', 'REAL', 'DOUBLE'];

// A value as the result grid can show it. Kylin sends every value as text:
// integers become numbers when JavaScript holds them exactly (BIGINT
// 9007199254740993 stays text), FLOAT and DOUBLE become numbers, DECIMAL
// stays exact text, BOOLEAN becomes true or false.
const toCell = (typeName, value) => {
  if (value === null || value === undefined) return null;
  const type = String(typeName || '').toUpperCase();
  const text = String(value);
  if (INTEGER_TYPES.includes(type) && /^-?\d+$/.test(text)) {
    const number = Number(text);
    return Number.isSafeInteger(number) ? number : text;
  }
  if (FLOAT_TYPES.includes(type) && text !== '' && !Number.isNaN(Number(text))) return Number(text);
  if (type === 'BOOLEAN') {
    if (/^true$/i.test(text)) return true;
    if (/^false$/i.test(text)) return false;
  }
  return value;
};

// Runs one query in the connection's project:
// { columns: [{ name, type }], rows, queryId }.
const runQuery = async (conn, sql, signal) => {
  const data = await call(
    conn,
    'POST',
    '/query',
    { sql, project: projectOf(conn), offset: 0, limit: MAX_ROWS, acceptPartial: false },
    signal,
  );
  if (!data || data.isException || data.exceptionMessage) {
    throw new Error(cleanMessage((data && data.exceptionMessage) || 'The query failed'));
  }
  const metas = data.columnMetas || [];
  return {
    columns: metas.map((meta) => ({ name: String(meta.label || meta.name), type: String(meta.columnTypeName || '') })),
    rows: (data.results || []).slice(0, MAX_ROWS),
    queryId: data.queryId,
  };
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

// Column names for row objects. Kylin may answer with a repeated name (two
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

const messageOf = (error) => {
  if (!error) return 'Unknown error';
  if (error.code === 'ECONNREFUSED') {
    return `Nothing answers at ${error.address || ''}:${error.port || ''}. Is Kylin running, and is this its port (7070)?`;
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
  if (/^[a-z]+:\/\//i.test(host) || host.includes('/')) throw new Error('Host: enter the host name only, without http:// or a path');
  if (conn.port !== undefined && conn.port !== '' && conn.port !== null) {
    const port = Number(conn.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Port must be a number between 1 and 65535');
  }
  if (!projectOf(conn)) throw new Error('Project is required: every Kylin query runs in a project');
  if (!trimmed(conn.username)) throw new Error('User is required');
  if (!conn.password) throw new Error('Password is required');
};

const test = async (conn) => {
  await validate(conn);
  try {
    const { rows } = await runQuery(conn, 'SELECT 1');
    return Number(rows[0] && rows[0][0]) === 1;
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
    ctx.onCancelable(async () => {
      // Kylin's REST API cannot stop a query by a client id, so Stop drops
      // the request; Kylin ends the query at its own timeout.
      control.cancelled = true;
      controller.abort();
    });
  }
  try {
    let result = null;
    for (const statement of statements) {
      if (control.cancelled) throw Object.assign(new Error('Query cancelled'), { cancelled: true });
      // eslint-disable-next-line no-await-in-loop
      result = await runQuery(conn, statement, controller.signal);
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
      error: control.cancelled || (error && error.cancelled) ? 'Query cancelled' : messageOf(error),
    };
  }
};

// The projects the user can see.
const listProjects = async (conn) => {
  const host = hostOf(conn);
  if (!host) throw new Error('Host is required');
  try {
    const data = await call(conn, 'GET', '/projects?page_offset=0&page_size=1000', null, null);
    const items = Array.isArray(data) ? data : (data && data.value) || [];
    return items.map((item) => String(item.name)).sort((a, b) => a.localeCompare(b));
  } catch (error) {
    throw new Error(messageOf(error));
  }
};

// Every table of the project with its columns, as Kylin's JDBC driver
// reads them (GET /query/tables_and_columns). Primary keys of the project's
// models are marked.
const extractSchema = async (conn) => {
  await validate(conn);
  let data;
  try {
    data = await call(conn, 'GET', `/query/tables_and_columns?project=${encodeURIComponent(projectOf(conn))}`, null, null);
  } catch (error) {
    throw new Error(messageOf(error));
  }
  const tables = (Array.isArray(data) ? data : []).map((table) => {
    const columns = [...(table.columns || [])].sort((a, b) => (a.ordinal_POSITION || 0) - (b.ordinal_POSITION || 0));
    let keySequence = 0;
    return {
      name: String(table.table_NAME),
      type: /VIEW/i.test(table.table_TYPE || '') ? 'VIEW' : 'TABLE',
      schema: String(table.table_SCHEM || ''),
      columns: columns.map((column, position) => {
        const key = Array.isArray(column.type) && column.type.includes('PK');
        if (key) keySequence += 1;
        return {
          name: String(column.column_NAME),
          typeName: String(column.type_NAME || ''),
          ordinalPosition: position + 1,
          primaryKeySequenceId: key ? keySequence : 0,
          columnDisplaySize: column.column_SIZE > 0 ? column.column_SIZE : 0,
          scale: column.decimal_DIGITS > 0 ? column.decimal_DIGITS : 0,
          precision: column.column_SIZE > 0 ? column.column_SIZE : 0,
          columnProperties: [],
          autoincrement: false,
          primaryKey: key,
          nullable: column.nullable !== 0,
          foreignKeys: [],
        };
      }),
    };
  });
  tables.sort((a, b) => `${a.schema}.${a.name}`.localeCompare(`${b.schema}.${b.name}`));
  return { tables };
};

const sameTarget = (a, b) =>
  hostOf(a).toLowerCase() === hostOf(b).toLowerCase() && portOf(a) === portOf(b) && projectOf(a) === projectOf(b);

const nameHint = (conn) => projectOf(conn) || hostOf(conn) || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to Apache Kylin, an OLAP engine that answers SQL from pre-built models (Kylin SQL, based on Apache Calcite). ' +
  'Queries run inside one project. Qualify tables with their database: SELECT ... FROM SSB.P_LINEORDER. Unquoted names are upper case; quote with "double" quotes; strings use single quotes. ' +
  'Queries that match a model (GROUP BY its dimensions, aggregate its measures: SUM, COUNT, COUNT(DISTINCT), MIN, MAX, TOPN, PERCENTILE_APPROX) answer fastest; others need query push-down. ' +
  'Joins should follow the model\'s joins (fact table to lookup tables). Always add LIMIT n. Dates: CAST(x AS DATE), EXTRACT(YEAR FROM d), {fn YEAR(d)}, TIMESTAMPADD, TIMESTAMPDIFF. ' +
  'There is no INSERT, UPDATE or DELETE: data comes from building models. There are no foreign keys in the metadata.';

exports.activate = (api) => {
  // From here on Studio can save, test and query Kylin connections, show
  // their tables and give the Rosetta CLI a JDBC URL. Kylin has no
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
  // The form's project list. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('kylin:list-projects', async (_event, conn) => {
    try {
      return { ok: true, items: await listProjects(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('Apache Kylin connections are available');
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
  listProjects,
  runQuery,
  splitStatements,
  cleanMessage,
  errorText,
  toCell,
  uniqueNames,
  sameTarget,
  nameHint,
  agentHint,
  studioPaging,
  hooks,
};
