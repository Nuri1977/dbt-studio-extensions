// Main-process half of the Apache Drill extension: how Studio reaches an
// Apache Drill cluster (embedded or distributed Drillbits, or the
// apache/drill Docker image).
//
// Everything goes over Drill's REST API with Node's own http and https
// modules, so the extension has no driver to bundle and installs as it is:
//   POST /query.json            one SQL statement, with autoLimit for the row
//                               cap and defaultSchema for the schema
//   GET  /profiles/running.json the running queries (to find one to stop)
//   GET  /profiles/<id>.json    the error text of a failed query
//   GET  /profiles/cancel/<id>  Stop
// Drill answers a query only when it has ended, so each statement carries a
// marker comment on a line of its own (/* rosetta-studio:<uuid> */) by
// which Stop finds it among the running queries.
//
// A saved connection looks like:
//   { type: 'drill', name, host, port, https, trustServerCertificate,
//     authType, username, password, defaultSchema, fileSchemas, jdbcPort }
//
// authType is one of:
//   none    no sign-in (Drill's default: security switched off)
//   basic   user name and password sent as `Authorization: Basic` (Drill with
//           drill.exec.http.auth.mechanisms including BASIC)
//   form    user name and password through Drill's web login
//           (POST /j_security_check), then its session cookie
//           (Drill-Session-Id; FORM, the default mechanism when user
//           authentication is on)
//
// There is no maintained dbt adapter for Drill, so the extension offers no
// dbt profile.

const http = require('node:http');
const https = require('node:https');
const { randomUUID } = require('node:crypto');

const DEFAULT_PORT = 8047;
const DEFAULT_JDBC_PORT = 31010;
const AUTH_TYPES = ['none', 'basic', 'form'];
// The most rows a result shows (Drill's autoLimit).
const MAX_ROWS = 10000;
// Schemas left out of the Data tree.
const HIDDEN_SCHEMAS = ['information_schema', 'sys'];
// Files of a workspace probed for their columns in the Data tree, at most.
const MAX_FILE_TABLES = 50;
const DATA_FILE = /\.(parquet|json|csv|csvh|tsv|psv|avro|orc|seq|xlsx|xls|txt|log|pcap|pcapng|shp|h5|sas7bdat|spss|sav|xml)(\.(gz|bz2|zip|snappy|zst))?$/i;
const MARKER_PREFIX = 'rosetta-studio:';
const USER_AGENT = 'rosetta-dbt-studio-drill/0.1.0';

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'drill',
  displayName: 'Apache Drill',
  aliases: ['apache-drill', 'drillbit'],
  // No maintained dbt adapter exists for Drill.
  capabilities: { dbt: false },
  // Drill SQL (Apache Calcite): `backtick` quotes, names are case
  // insensitive and kept as written.
  sql: { rules: { quote: 'backtick', folding: 'none', limit: 'limit' } },
  lineageDialect: 'generic',
};

const trimmed = (value) => (value == null ? '' : String(value).trim());
const authOf = (conn) => (AUTH_TYPES.includes(conn.authType) ? conn.authType : 'none');
const usesHttps = (conn) => conn.https === true;
const hostOf = (conn) => trimmed(conn.host);
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const jdbcPortOf = (conn) => Number(conn.jdbcPort) || DEFAULT_JDBC_PORT;
const defaultSchemaOf = (conn) => trimmed(conn.defaultSchema);
const listOf = (value) =>
  trimmed(value)
    .split(/[,\n]/)
    .map((part) => part.trim())
    .filter(Boolean);

// ------------------------------------------------------------- Rosetta

// Drill's JDBC driver (org.apache.drill.jdbc.Driver, Maven
// org.apache.drill.exec:drill-jdbc-all) talks to a Drillbit's user port
// (31010), not to the web port. The user name and password are not in the
// URL: Studio writes them to main.conf as `${db-user-<name>}` and
// `${db-password-<name>}`.
const rosettaSupport = {
  toJdbcUrl: (conn) => {
    let url = `jdbc:drill:drillbit=${hostOf(conn)}:${jdbcPortOf(conn)}`;
    if (defaultSchemaOf(conn)) url += `;schema=${defaultSchemaOf(conn)}`;
    return url;
  },
};

// ------------------------------------------------------------ the client

// Kept by tests to stand in for the clock and for marker ids.
const hooks = {
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  newId: () => randomUUID(),
};

const cancelledError = () => Object.assign(new Error('Query cancelled'), { cancelled: true });

const tlsOptions = (conn) => ({ rejectUnauthorized: !conn.trustServerCertificate, servername: hostOf(conn) });

// One HTTP exchange. Resolves with { status, headers, body }.
const exchange = (conn, method, path, { headers = {}, body = null, signal = null } = {}) =>
  new Promise((resolve, reject) => {
    if (signal && signal.aborted) {
      reject(cancelledError());
      return;
    }
    const secure = usesHttps(conn);
    const client = secure ? https : http;
    const request = client.request(
      {
        protocol: secure ? 'https:' : 'http:',
        hostname: hostOf(conn),
        port: portOf(conn),
        path,
        method,
        headers: {
          Accept: 'application/json',
          'User-Agent': USER_AGENT,
          ...(body == null ? {} : { 'Content-Length': Buffer.byteLength(body) }),
          ...headers,
        },
        ...(secure ? tlsOptions(conn) : {}),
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
    // Reaching the server has a time limit; a query may run as long as it
    // needs (Stop ends it).
    let connected = false;
    const timer = setTimeout(() => {
      if (!connected) request.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }));
    }, 30000);
    request.on('socket', (socket) => {
      const ready = () => {
        connected = true;
      };
      if (socket.connecting) socket.once(secure ? 'secureConnect' : 'connect', ready);
      else ready();
    });
    const onAbort = () => request.destroy(cancelledError());
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    request.on('error', (error) => {
      if (!error.address && !error.cancelled) Object.assign(error, { address: hostOf(conn), port: portOf(conn) });
      reject(error);
    });
    request.on('close', () => {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
    });
    request.end(body == null ? undefined : body);
  });

// Session cookies of form sign-ins, by connection.
const cookies = new Map();
const cookieKey = (conn) =>
  JSON.stringify([hostOf(conn).toLowerCase(), portOf(conn), usesHttps(conn), trimmed(conn.username), conn.password || '']);

// Drill's web login: POST /j_security_check, then its session cookie.
const formLogin = async (conn) => {
  const form = `j_username=${encodeURIComponent(trimmed(conn.username))}&j_password=${encodeURIComponent(
    conn.password == null ? '' : String(conn.password),
  )}`;
  const answer = await exchange(conn, 'POST', '/j_security_check', {
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'text/html' },
    body: form,
  });
  const pairs = [].concat(answer.headers['set-cookie'] || []).map((line) => String(line).split(';')[0].trim());
  // Drill 1.20+ names its cookie Drill-Session-Id; older ones JSESSIONID.
  const session = pairs.find((pair) => /^(Drill-Session-Id|JSESSIONID)=/i.test(pair)) || pairs[0];
  // A good login redirects (303) to the page asked for; a refused one
  // answers the error page itself, or redirects to the login page.
  const location = String(answer.headers.location || '');
  const redirected = answer.status >= 300 && answer.status < 400;
  if (!session || !redirected || /login|error/i.test(location.replace(/;jsessionid=[^/?#]*/i, ''))) {
    throw Object.assign(new Error('Drill refused the sign-in: check the user name and password'), { auth: true });
  }
  cookies.set(cookieKey(conn), session);
  return session;
};

const authHeaders = async (conn, { renew = false } = {}) => {
  const auth = authOf(conn);
  if (auth === 'basic') {
    const token = Buffer.from(`${trimmed(conn.username)}:${conn.password == null ? '' : String(conn.password)}`).toString('base64');
    return { Authorization: `Basic ${token}` };
  }
  if (auth === 'form') {
    const session = (!renew && cookies.get(cookieKey(conn))) || (await formLogin(conn));
    return { Cookie: session };
  }
  return {};
};

// Does the answer ask for a sign-in (a 401, or the web login page)?
const wantsLogin = (answer) =>
  answer.status === 401 ||
  (answer.status >= 300 && answer.status < 400 && /login/i.test(String(answer.headers.location || ''))) ||
  (/text\/html/i.test(String(answer.headers['content-type'] || '')) && /j_security_check/.test(answer.body));

const errorText = (answer) => {
  try {
    const parsed = JSON.parse(answer.body);
    const message = parsed.errorMessage || parsed.message || parsed.error;
    if (message) return cleanError(message);
  } catch {
    // Not JSON.
  }
  if (answer.status === 403) return 'Drill refused the request (HTTP 403): the user lacks permission for it';
  const text = answer.body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  return text ? `${text.slice(0, 300)} (HTTP ${answer.status})` : `Drill answered HTTP ${answer.status}`;
};

// One request to the REST API, signed in. Resolves with the raw body.
const call = async (conn, method, path, { body = null, signal = null, accept = null } = {}) => {
  const payload = body == null ? null : JSON.stringify(body);
  const headers = payload == null ? {} : { 'Content-Type': 'application/json' };
  if (accept) headers.Accept = accept;
  let answer = await exchange(conn, method, path, { headers: { ...headers, ...(await authHeaders(conn)) }, body: payload, signal });
  if (authOf(conn) === 'form' && wantsLogin(answer)) {
    // The session expired: sign in again once.
    answer = await exchange(conn, method, path, {
      headers: { ...headers, ...(await authHeaders(conn, { renew: true })) },
      body: payload,
      signal,
    });
  }
  if (wantsLogin(answer)) {
    throw Object.assign(
      new Error(
        authOf(conn) === 'none'
          ? 'Drill asks for a sign-in: pick "User name and password" in the form'
          : 'Drill refused the sign-in: check the user name and password (and the sign-in method)',
      ),
      { auth: true },
    );
  }
  if (answer.status >= 200 && answer.status < 300) return answer.body;
  throw Object.assign(new Error(errorText(answer)), { status: answer.status });
};

// A JSON number kept as the text the server sent, so BIGINT and DECIMAL
// values are not rounded (9007199254740993, 12345678901234567.12).
class RawNumber {
  constructor(text) {
    this.text = text;
  }
}

// JSON.parse that keeps every number as a RawNumber.
const parseJsonKeepingNumbers = (text) => {
  let i = 0;
  const fail = () => {
    throw new Error(`Drill did not answer with JSON: ${text.slice(0, 200)}`);
  };
  const space = () => {
    while (i < text.length && /\s/.test(text[i])) i += 1;
  };
  const string = () => {
    let j = i + 1;
    while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
    const result = JSON.parse(text.slice(i, j + 1));
    i = j + 1;
    return result;
  };
  const value = () => {
    space();
    const c = text[i];
    if (c === '{' || c === '[') {
      const isObject = c === '{';
      const close = isObject ? '}' : ']';
      const out = isObject ? {} : [];
      i += 1;
      space();
      if (text[i] === close) {
        i += 1;
        return out;
      }
      for (;;) {
        space();
        if (isObject) {
          if (text[i] !== '"') fail();
          const key = string();
          space();
          if (text[i] !== ':') fail();
          i += 1;
          out[key] = value();
        } else {
          out.push(value());
        }
        space();
        if (text[i] === ',') i += 1;
        else if (text[i] === close) {
          i += 1;
          return out;
        } else fail();
      }
    }
    if (c === '"') return string();
    for (const [word, result] of [['true', true], ['false', false], ['null', null]]) {
      if (text.startsWith(word, i)) {
        i += word.length;
        return result;
      }
    }
    const match = /^-?\d+(\.\d+)?([eE][+-]?\d+)?/.exec(text.slice(i, i + 400));
    if (match) {
      i += match[0].length;
      return new RawNumber(match[0]);
    }
    // Drill writes NaN and Infinity for such doubles.
    const special = /^-?(NaN|Infinity)/.exec(text.slice(i, i + 10));
    if (!special) fail();
    i += special[0].length;
    return special[0];
  };
  const result = value();
  space();
  if (i < text.length) fail();
  return result;
};

// A nested value (MAP, DICT, REPEATED, LIST) as JSON text, numbers as sent.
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

const pad = (n, width = 2) => String(n).padStart(width, '0');

// Drill sends DATE, TIME and TIMESTAMP as milliseconds (since the epoch, or
// since midnight for TIME), in UTC: shown as the text Drill would print.
const dateText = (ms) => {
  const d = new Date(ms);
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};
const timeText = (ms) => {
  const d = new Date(ms);
  const millis = d.getUTCMilliseconds();
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}${millis ? `.${pad(millis, 3)}` : ''}`;
};

const baseType = (type) => String(type || '').toUpperCase().replace(/\(.*$/, '').trim();
const INTEGER_TYPES = ['INT', 'INTEGER', 'BIGINT', 'SMALLINT', 'TINYINT', 'UINT1', 'UINT2', 'UINT4', 'UINT8'];
const FLOAT_TYPES = ['FLOAT4', 'FLOAT8', 'FLOAT', 'DOUBLE', 'REAL'];

// A value as the result grid can show it. Whole numbers stay numbers when
// they are exact in JavaScript and become text when they are not; DECIMAL
// keeps the digits Drill sent (12.50); dates and times become text; MAP,
// DICT and arrays become JSON text.
const toCell = (drillType, value) => {
  if (value === null || value === undefined) return null;
  const type = baseType(drillType);
  if (value instanceof RawNumber) {
    const number = Number(value.text);
    if (type === 'DATE') return dateText(number);
    if (type === 'TIMESTAMP') return `${dateText(number)} ${timeText(number)}`;
    if (type === 'TIME') return timeText(number);
    if (type === 'DECIMAL' || type === 'VARDECIMAL' || /^DECIMAL\d+/.test(type)) return value.text;
    if (INTEGER_TYPES.includes(type)) return Number.isSafeInteger(number) ? number : value.text;
    if (FLOAT_TYPES.includes(type)) return number;
    return Number.isSafeInteger(number) || !Number.isInteger(number) ? number : value.text;
  }
  if (typeof value === 'object') return toJsonText(value);
  return value;
};

// Drill's error text without its "Please, refer to logs" tail, the Java
// stack and the verbose error id lines.
function cleanError(text) {
  let message = String(text || '').trim();
  const stack = message.search(/\n\s*\([a-z][\w$]*(\.[\w$]+)+\)|\n\s*at [\w$.]+\(|\n\s*[\w$.]+\(\):-?\d+/);
  if (stack > 0) message = message.slice(0, stack);
  message = message
    .replace(/\n*\[Error Id: [^\]]*\]/g, '')
    .replace(/\n*Please, refer to logs for more information\.?/g, '')
    .replace(/^org\.apache\.drill\.common\.exceptions\.UserRemoteException:\s*/, '')
    .replace(/\n{2,}/g, '\n')
    .trim();
  return message || 'The query failed';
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

// Splits a script into statements at semicolons outside strings, quoted
// names and comments. Drill's REST API runs one statement per request.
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

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a SELECT with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// A derived table does not promise to keep the order of an ORDER BY inside
// it. Drill's REST API has its own row cap (autoLimit), put on top of the
// query plan, so the wrapper is taken off and the cap goes there instead.

const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;

// { sql, cap }: the text to run, and the most rows to show.
function studioPaging(sql) {
  if (typeof sql !== 'string') return { sql, cap: null };
  const wrapped = ROW_CAP_WRAPPER.exec(sql);
  if (!wrapped) return { sql, cap: null };
  return { sql: wrapped[1].replace(/[\s;]+$/, ''), cap: Number(wrapped[2]) };
}

// USE <schema> only lasts for one REST request, so a run carries it on to
// the statements after it. Answers the schema, or null.
const usedSchema = (statement) => {
  const match = /^\s*USE\s+([\s\S]+?)\s*$/i.exec(statement.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, ''));
  if (!match) return null;
  return match[1]
    .split('.')
    .map((part) => part.trim().replace(/^`([\s\S]*)`$/, '$1').replace(/``/g, '`'))
    .join('.');
};

// --------------------------------------------------------- running them

// One statement: { queryId, columns: [{ name, type }], rows: [[...]] }.
// `control.marker` is set while it runs, so Stop can find it.
const runStatement = async (conn, statement, { cap = null, schema = null, control = null, signal = null } = {}) => {
  const marker = `${MARKER_PREFIX}${hooks.newId()}`;
  if (control) control.marker = marker;
  try {
    const request = {
      queryType: 'SQL',
      query: `/* ${marker} */\n${statement}`,
      autoLimit: Math.min(cap || MAX_ROWS, MAX_ROWS),
    };
    const target = schema || defaultSchemaOf(conn);
    if (target) request.defaultSchema = target;
    const answer = parseJsonKeepingNumbers(await call(conn, 'POST', '/query.json', { body: request, signal }));
    const state = String(answer.queryState || '').toUpperCase();
    const queryId = typeof answer.queryId === 'string' ? answer.queryId : null;
    if (state === 'CANCELED' || state === 'CANCELLED') throw cancelledError();
    if (state === 'FAILED' || answer.errorMessage) {
      // The marker is a line of its own, so positions only move by a line.
      const fix = (text) => text.replace(/\bline (\d+)/g, (_all, n) => `line ${Math.max(Number(n) - 1, 1)}`);
      let message = answer.errorMessage ? cleanError(answer.errorMessage) : '';
      // The error text is in the query's profile, which Drill may write a
      // moment after it answers.
      for (let attempt = 0; !message && queryId && attempt < 8; attempt += 1) {
        if (attempt) await hooks.sleep(150 * attempt);
        try {
          // eslint-disable-next-line no-await-in-loop
          const profile = JSON.parse(await call(conn, 'GET', `/profiles/${encodeURIComponent(queryId)}.json`));
          if (profile.error || profile.verboseError) message = cleanError(profile.error || profile.verboseError);
        } catch {
          // The profile may not be readable (permissions, a lost Drillbit).
        }
      }
      throw new Error(message ? fix(message) : 'Drill reported the query as failed');
    }
    const names = Array.isArray(answer.columns) ? answer.columns.map(String) : [];
    const types = Array.isArray(answer.metadata) ? answer.metadata.map(String) : [];
    const columns = names.map((name, index) => ({ name, type: types[index] || '' }));
    const rows = (Array.isArray(answer.rows) ? answer.rows : []).map((row) =>
      columns.map((column) => toCell(column.type, row ? row[column.name] : null)),
    );
    return { queryId, columns, rows };
  } finally {
    if (control) control.marker = null;
  }
};

// Finds the running query that carries `marker` and cancels it. Answers
// whether one was found.
const cancelByMarker = async (conn, marker) => {
  // /profiles/running.json lists only the running queries; older Drillbits
  // have /profiles.json alone (which also reads every finished profile).
  let profiles;
  try {
    profiles = JSON.parse(await call(conn, 'GET', '/profiles/running.json'));
  } catch (error) {
    if (error.status !== 404) throw error;
    profiles = JSON.parse(await call(conn, 'GET', '/profiles.json'));
  }
  const running = (profiles && Array.isArray(profiles.runningQueries) ? profiles.runningQueries : []).filter((item) =>
    String(item.query || '').includes(marker),
  );
  for (const item of running) {
    // eslint-disable-next-line no-await-in-loop
    // It answers in plain text.
    await call(conn, 'GET', `/profiles/cancel/${encodeURIComponent(item.queryId)}`, { accept: 'text/plain, */*' });
  }
  return running.length > 0;
};

// Column names for row objects. Repeated names get _2, _3.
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
    return `Nothing answers at ${error.address || ''}:${error.port || ''}. Is Drill running, and is this its web port (8047)?`;
  }
  if (error.code === 'ENOTFOUND') return `The host ${error.hostname || ''} was not found`;
  if (error.code === 'ETIMEDOUT') return `Could not reach ${error.address || 'the host'}:${error.port || ''} within 30 seconds`;
  if (/EPROTO|wrong version number/i.test(`${error.code || ''} ${error.message || ''}`)) {
    return 'The server does not speak HTTPS on this port: switch off "Use HTTPS" or pick the TLS port';
  }
  if (error.code === 'ECONNRESET' || error.code === 'HPE_INVALID_CONSTANT') {
    return `${error.message}. Is "Use HTTPS" set to match the server?`;
  }
  if (/self[- ]signed|unable to verify|certificate/i.test(error.message || '')) {
    return `${error.message}. For a server with its own certificate, tick "Trust the server certificate".`;
  }
  return error.message || String(error);
};

// ----------------------------------------------------- what Studio calls

const validate = async (conn) => {
  const host = hostOf(conn);
  if (!host) throw new Error('Host is required');
  if (/^[a-z]+:\/\//i.test(host) || host.includes('/')) throw new Error('Enter the host name only, without http:// or a path');
  for (const [field, label] of [['port', 'Port'], ['jdbcPort', 'The JDBC port']]) {
    const raw = conn[field];
    if (raw !== undefined && raw !== '' && raw !== null) {
      const port = Number(raw);
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`${label} must be a number between 1 and 65535`);
    }
  }
  if (authOf(conn) !== 'none') {
    if (!trimmed(conn.username)) throw new Error('User is required');
    if (!conn.password) throw new Error('Password is required');
  }
  if (/[;`]/.test(defaultSchemaOf(conn))) throw new Error('The default schema cannot contain ; or backticks');
};

// The test runs SELECT 1 with the connection's settings (sign-in and
// default schema).
const test = async (conn) => {
  await validate(conn);
  try {
    const { rows } = await runStatement(conn, 'SELECT 1 AS ok');
    return Number(rows[0] && rows[0][0]) === 1;
  } catch (error) {
    throw new Error(messageOf(error));
  }
};

const query = async (conn, studioSql, ctx) => {
  const paged = studioPaging(studioSql);
  const statements = splitStatements(paged.sql);
  if (!statements.length) return { success: true, data: [], fields: [], rowCount: 0 };
  const controller = new AbortController();
  const control = { cancelled: false, marker: null };
  if (ctx && ctx.onCancelable) {
    // Stop cancels the running query on the Drillbit (found by its marker),
    // then drops the request if Drill has not answered by then.
    ctx.onCancelable(async () => {
      control.cancelled = true;
      const { marker } = control;
      if (marker) {
        try {
          // The query may take a moment to show among the running ones.
          for (let attempt = 0; attempt < 5; attempt += 1) {
            // eslint-disable-next-line no-await-in-loop
            if (await cancelByMarker(conn, marker)) break;
            if (control.marker !== marker) break;
            // eslint-disable-next-line no-await-in-loop
            await hooks.sleep(300);
          }
        } catch {
          // The statement may already have finished.
        }
      }
      setTimeout(() => controller.abort(), 3000);
    });
  }
  try {
    let result = null;
    let schema = null;
    for (const statement of statements) {
      if (control.cancelled) throw cancelledError();
      // eslint-disable-next-line no-await-in-loop
      result = await runStatement(conn, statement, { cap: paged.cap, schema, control, signal: controller.signal });
      const used = usedSchema(statement);
      if (used) schema = used;
    }
    const names = uniqueNames(result.columns.map((column) => column.name));
    const data = result.rows.map((row) => Object.fromEntries(names.map((name, index) => [name, row[index]])));
    return {
      success: true,
      data,
      fields: names.map((name, index) => ({ name, type: -1, dataTypeName: result.columns[index].type })),
      rowCount: data.length,
    };
  } catch (error) {
    return { success: false, error: control.cancelled || (error && error.cancelled) ? 'Query cancelled' : messageOf(error) };
  }
};

const quoteText = (text) => `'${String(text).replace(/'/g, "''")}'`;
const quoteName = (name) => `\`${String(name).replace(/`/g, '``')}\``;
// dfs.tmp -> `dfs`.`tmp`
const quoteSchema = (schema) => String(schema).split('.').map(quoteName).join('.');

const rowsAsObjects = ({ columns, rows }) =>
  rows.map((row) => Object.fromEntries(columns.map((column, index) => [column.name, row[index]])));

const studioColumn = (name, typeName, position, extra = {}) => ({
  name,
  typeName,
  ordinalPosition: position,
  primaryKeySequenceId: 0,
  columnDisplaySize: 0,
  scale: 0,
  precision: 0,
  columnProperties: [],
  autoincrement: false,
  primaryKey: false,
  nullable: true,
  // Drill keeps no primary or foreign keys.
  foreignKeys: [],
  ...extra,
});

// The storage plugin schemas (workspaces), from INFORMATION_SCHEMA:
// [{ name, type, mutable }].
const listSchemaRows = async (conn) =>
  rowsAsObjects(
    await runStatement(conn, 'SELECT SCHEMA_NAME, TYPE, IS_MUTABLE FROM INFORMATION_SCHEMA.SCHEMATA ORDER BY SCHEMA_NAME'),
  ).map((row) => ({ name: String(row.SCHEMA_NAME), type: String(row.TYPE || ''), mutable: String(row.IS_MUTABLE).toUpperCase() === 'YES' }));

// The file workspaces whose files the Data tree lists: those named in
// "Workspaces whose files are listed", else the writable file workspaces
// (dfs.tmp by default).
const fileSchemasOf = (conn, schemaRows) => {
  const named = listOf(conn.fileSchemas);
  if (named.length) return named;
  return schemaRows.filter((row) => row.type === 'file' && row.mutable).map((row) => row.name);
};

// Files and folders of the file workspaces that Drill can read as tables:
// [{ schema, name }]. Hidden names, view files and Drill's own temporary
// files are left out; folders are tried as tables (Drill reads a folder of
// files as one table).
const listFileTables = async (conn, schemas) => {
  if (!schemas.length) return [];
  const { columns, rows } = await runStatement(
    conn,
    `SELECT SCHEMA_NAME, FILE_NAME, IS_DIRECTORY FROM INFORMATION_SCHEMA.\`FILES\` WHERE SCHEMA_NAME IN (${schemas
      .map(quoteText)
      .join(', ')}) AND RELATIVE_PATH = FILE_NAME ORDER BY SCHEMA_NAME, FILE_NAME`,
  );
  return rowsAsObjects({ columns, rows })
    .map((row) => ({ schema: String(row.SCHEMA_NAME), name: String(row.FILE_NAME), folder: row.IS_DIRECTORY === true }))
    .filter((item) => !/^[._]/.test(item.name) && !/\.view\.drill$/i.test(item.name) && !/^hsperfdata_/.test(item.name))
    .filter((item) => item.folder || DATA_FILE.test(item.name));
};

// A file table's columns, from a query that reads no rows (Drill learns
// the columns of files as it reads them). Null when Drill cannot read it.
const probeColumns = async (conn, schema, name) => {
  try {
    const { columns } = await runStatement(conn, `SELECT * FROM ${quoteSchema(schema)}.${quoteName(name)} LIMIT 0`);
    if (!columns.length) return null;
    return columns.map((column, index) => studioColumn(column.name, column.type, index + 1));
  } catch {
    return null;
  }
};

// Views and tables that INFORMATION_SCHEMA knows (views, Hive and JDBC
// tables, ...) with their columns, then the readable files and folders of
// the file workspaces as tables. Schemas (dfs.tmp, cp.default, ...) keep
// Drill's dotted names.
const extractSchema = async (conn) => {
  try {
    const where = `TABLE_SCHEMA NOT IN (${HIDDEN_SCHEMAS.map(quoteText).join(', ')})`;
    const tableRows = rowsAsObjects(
      await runStatement(
        conn,
        `SELECT TABLE_SCHEMA, TABLE_NAME, TABLE_TYPE FROM INFORMATION_SCHEMA.\`TABLES\` WHERE ${where} ORDER BY TABLE_SCHEMA, TABLE_NAME`,
      ),
    );
    const columnRows = rowsAsObjects(
      await runStatement(
        conn,
        `SELECT TABLE_SCHEMA, TABLE_NAME, COLUMN_NAME, ORDINAL_POSITION, IS_NULLABLE, DATA_TYPE, NUMERIC_PRECISION, NUMERIC_SCALE FROM INFORMATION_SCHEMA.COLUMNS WHERE ${where} ORDER BY TABLE_SCHEMA, TABLE_NAME, ORDINAL_POSITION`,
      ),
    );
    const tables = new Map();
    const keyOf = (schema, name) => `${schema}\u0000${name}`.toLowerCase();
    tableRows.forEach((row) => {
      tables.set(keyOf(row.TABLE_SCHEMA, row.TABLE_NAME), {
        name: String(row.TABLE_NAME),
        type: /VIEW/i.test(String(row.TABLE_TYPE)) ? 'VIEW' : 'TABLE',
        schema: String(row.TABLE_SCHEMA),
        columns: [],
      });
    });
    columnRows.forEach((row) => {
      const table = tables.get(keyOf(row.TABLE_SCHEMA, row.TABLE_NAME));
      if (!table) return;
      table.columns.push(
        studioColumn(String(row.COLUMN_NAME), String(row.DATA_TYPE || ''), table.columns.length + 1, {
          precision: Number(row.NUMERIC_PRECISION) || 0,
          scale: Math.max(Number(row.NUMERIC_SCALE) || 0, 0),
          nullable: String(row.IS_NULLABLE).toUpperCase() !== 'NO',
        }),
      );
    });
    // The files of the file workspaces. Best effort: a workspace that cannot
    // be listed leaves the rest of the tree as it is.
    try {
      const schemas = fileSchemasOf(conn, await listSchemaRows(conn));
      const files = (await listFileTables(conn, schemas)).slice(0, MAX_FILE_TABLES);
      for (const file of files) {
        if (tables.has(keyOf(file.schema, file.name))) continue;
        // eslint-disable-next-line no-await-in-loop
        const columns = await probeColumns(conn, file.schema, file.name);
        if (columns) tables.set(keyOf(file.schema, file.name), { name: file.name, type: 'TABLE', schema: file.schema, columns });
      }
    } catch {
      // Listing files needs read access to the workspace.
    }
    return { tables: Array.from(tables.values()) };
  } catch (error) {
    throw new Error(messageOf(error));
  }
};

// The schemas, for the form's default schema picker.
const listSchemas = async (conn) => {
  await validate(conn);
  try {
    return (await listSchemaRows({ ...conn, defaultSchema: '' }))
      .map((row) => row.name)
      .filter((name) => !HIDDEN_SCHEMAS.includes(name.toLowerCase()));
  } catch (error) {
    throw new Error(messageOf(error));
  }
};

// The Drillbit's version (sys.version), for the form's message.
const serverVersion = async (conn) => {
  const { rows } = await runStatement({ ...conn, defaultSchema: '' }, 'SELECT version FROM sys.version');
  return rows[0] ? String(rows[0][0]) : '';
};

const sameTarget = (a, b) =>
  hostOf(a).toLowerCase() === hostOf(b).toLowerCase() &&
  portOf(a) === portOf(b) &&
  usesHttps(a) === usesHttps(b) &&
  defaultSchemaOf(a) === defaultSchemaOf(b);

const nameHint = (conn) => defaultSchemaOf(conn) || hostOf(conn) || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to Apache Drill, a schema-free SQL engine over files and other stores (Drill SQL, based on Apache Calcite). ' +
  'Schemas are storage plugins and their workspaces, written with dots: dfs.tmp, dfs.root, cp.default, hive.default. ' +
  'Files and folders are tables: SELECT * FROM dfs.tmp.`flights` or dfs.`/data/sales/*.parquet` or cp.`employee.json`; quote names with `backticks`. ' +
  'Names are case insensitive. Limit rows with LIMIT n OFFSET m. Run one statement at a time. ' +
  'File columns have no declared types: CAST them (CAST(col AS INT), TO_DATE(col, \'yyyy-MM-dd\'), TO_TIMESTAMP). CSV files without a header give a columns array (columns[0]); use a .csvh file or the csvh format for named columns. ' +
  'Nested JSON: dot paths (t.address.city), FLATTEN(array_col), KVGEN(map_col), REPEATED_COUNT. ' +
  'Write data with CREATE TABLE dfs.tmp.name AS SELECT ... (Parquet by default) and CREATE OR REPLACE VIEW dfs.tmp.v AS SELECT ...; only writable workspaces (dfs.tmp) take them. There is no INSERT, UPDATE or DELETE on files. ' +
  'SHOW SCHEMAS, SHOW TABLES IN dfs.tmp, SHOW FILES IN dfs.tmp and DESCRIBE describe the data; INFORMATION_SCHEMA and sys (sys.version, sys.options) hold the catalog.';

exports.activate = (api) => {
  // From here on Studio can save, test and query Drill connections, show
  // their views and files and give the Rosetta CLI a JDBC URL. Drill has no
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
    dispose: () => {
      cookies.clear();
    },
    integrations: {
      'rosetta.rosetta-cli': rosettaSupport,
    },
  });
  // The form's schema picker. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('drill:list-schemas', async (_event, conn) => {
    try {
      return { ok: true, items: await listSchemas(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  // The Drillbit's version, shown after a successful test.
  api.ipc.handle('drill:server-version', async (_event, conn) => {
    try {
      await validate(conn || {});
      return { ok: true, version: await serverVersion(conn || {}) };
    } catch (error) {
      return { ok: false, error: messageOf(error) };
    }
  });
  api.log.info('Apache Drill connections are available');
};

exports.deactivate = () => {
  cookies.clear();
};

// For the extension's own tests.
exports.internals = {
  descriptor,
  rosettaSupport,
  validate,
  test,
  query,
  extractSchema,
  listSchemas,
  serverVersion,
  runStatement,
  cancelByMarker,
  splitStatements,
  studioPaging,
  usedSchema,
  parseJsonKeepingNumbers,
  RawNumber,
  toCell,
  toJsonText,
  cleanError,
  uniqueNames,
  listFileTables,
  fileSchemasOf,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  cookies,
  hooks,
  MAX_ROWS,
};
