// Main-process half of the Dremio extension: how Studio reaches Dremio
// Software (self-managed, the dremio-oss container) and Dremio Cloud.
//
// Every query goes over Dremio's REST API (submit the SQL, wait for the
// job, page through its results), with Node's built-in http and https
// modules. There is no driver to bundle, so the extension installs as it is.
//
// A saved connection looks like:
//   { type: 'dremio', name, edition, host, port, https,
//     trustServerCertificate, authType, username, password, token,
//     projectId, context, objectStorageSource, objectStoragePath,
//     dremioSpace, dremioSpaceFolder, flightPort, schemaFilter }
//
// edition is one of:
//   software   Dremio Software (REST API on port 9047, /api/v3)
//   cloud      Dremio Cloud (api.dremio.cloud, /v0/projects/<projectId>);
//              a personal access token only
//
// authType is one of:
//   password   user name and password: POST /apiv2/login gives a session
//              token, sent as `Authorization: _dremio<token>`
//   token      a personal access token, sent as `Authorization: Bearer`

const http = require('node:http');
const https = require('node:https');

const EDITIONS = ['software', 'cloud'];
const AUTH_TYPES = ['password', 'token'];
const DEFAULT_PORT = 9047;
const DEFAULT_CLOUD_HOST = 'api.dremio.cloud';
const DEFAULT_FLIGHT_PORT = 32010;
// dbt-dremio's own defaults: tables go to $scratch, views to the user's
// home space; no_schema means "no folder".
const DEFAULT_OBJECT_STORAGE_SOURCE = '$scratch';
const DEFAULT_SPACE = '@user';
const NO_FOLDER = 'no_schema';
// The REST API hands out at most 500 rows a request; the grid gets at most
// MAX_ROWS rows of a result (notebooks cap their queries below that).
const PAGE_ROWS = 500;
const MAX_ROWS = 10000;
const HIDDEN_SCHEMAS = ['INFORMATION_SCHEMA', 'sys'];
const MAX_RETRIES = 5;

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'dremio',
  displayName: 'Dremio',
  capabilities: { dbt: true },
  // Dremio quotes with "double" quotes and keeps names as written (it
  // compares them without regard to case).
  sql: { rules: { quote: 'double', folding: 'none', limit: 'limit' } },
  lineageDialect: 'dremio',
};

const trimmed = (value) => (value == null ? '' : String(value).trim());
const editionOf = (conn) => (EDITIONS.includes(conn.edition) ? conn.edition : 'software');
const isCloud = (conn) => editionOf(conn) === 'cloud';
const authOf = (conn) => (isCloud(conn) ? 'token' : AUTH_TYPES.includes(conn.authType) ? conn.authType : 'password');
const usesHttps = (conn) => isCloud(conn) || conn.https === true;
const hostOf = (conn) => trimmed(conn.host) || (isCloud(conn) ? DEFAULT_CLOUD_HOST : '');
const portOf = (conn) => Number(conn.port) || (isCloud(conn) ? 443 : DEFAULT_PORT);
const flightPortOf = (conn) => Number(conn.flightPort) || DEFAULT_FLIGHT_PORT;
const isTemplated = (value) => typeof value === 'string' && value.includes('{{');
// Studio sets db-password-<name> before a dbt command only when the keystore
// holds a password; dbt stops on an env_var that is not set, so the
// reference gets an empty default: {{ env_var("db-password-x", "") }}.
const withEmptyDefault = (ref) =>
  typeof ref === 'string' ? ref.replace(/^\{\{\s*env_var\((["'])([^"']+)\1\)\s*\}\}$/, '{{ env_var("$2", "") }}') : ref;

const schemaFilterOf = (conn) =>
  trimmed(conn.schemaFilter)
    .split(/[,\n]/)
    .map((part) => part.trim())
    .filter(Boolean);

// "space.folder" or "\"my source\".folder" into ["space", "folder"].
const splitPath = (text) => {
  const parts = [];
  let current = '';
  let quoted = false;
  const value = trimmed(text);
  for (let i = 0; i < value.length; i += 1) {
    const c = value[i];
    if (c === '"') {
      if (quoted && value[i + 1] === '"') {
        current += '"';
        i += 1;
      } else quoted = !quoted;
    } else if (c === '.' && !quoted) {
      parts.push(current.trim());
      current = '';
    } else current += c;
  }
  parts.push(current.trim());
  return parts.filter(Boolean);
};

// ------------------------------------------------------------------ dbt

// The adapter `dbt-dremio` (type `dremio`), maintained by Dremio. Tables
// (and incremental models) are written to an object storage source at a
// path; views go to a space and folder. It runs on the v1 (Python)
// engine; the v2 (Rust) engine has no Dremio adapter.
const dbtSupport = {
  adapterType: 'dremio',
  adapterPackage: 'dbt-dremio',
  toProfileOutput: (conn, refs) => {
    const output = { type: 'dremio' };
    if (isCloud(conn)) {
      output.cloud_host = hostOf(conn);
      output.cloud_project_id = trimmed(conn.projectId);
    } else {
      output.software_host = hostOf(conn);
      output.port = portOf(conn);
    }
    output.use_ssl = usesHttps(conn);
    if (usesHttps(conn) && conn.trustServerCertificate) output.verify_ssl = false;
    if (authOf(conn) === 'password' || trimmed(conn.username)) output.user = refs.env('user');
    // dbt-dremio signs in with the password when `password` is present at
    // all, and with `pat` otherwise: only one of them is written.
    if (authOf(conn) === 'password') output.password = withEmptyDefault(refs.env('password'));
    else output.pat = refs.env('token');
    output.object_storage_source = trimmed(conn.objectStorageSource) || DEFAULT_OBJECT_STORAGE_SOURCE;
    output.object_storage_path = trimmed(conn.objectStoragePath) || NO_FOLDER;
    output.dremio_space = trimmed(conn.dremioSpace) || DEFAULT_SPACE;
    output.dremio_space_folder = trimmed(conn.dremioSpaceFolder) || NO_FOLDER;
    output.threads = 4;
    return output;
  },
  // For a dbt project that is cloned or imported: the connection settings
  // of its profiles.yml. Secrets are asked for.
  fromProfileOutput: (output) => {
    const cloud = Boolean(output.cloud_host) && !output.software_host;
    const pick = (...names) => {
      const name = names.find((key) => output[key] != null && output[key] !== '');
      return name ? String(output[name]) : '';
    };
    const useSsl = output.use_ssl === undefined ? true : String(output.use_ssl).toLowerCase() !== 'false';
    const result = {
      edition: cloud ? 'cloud' : 'software',
      host: cloud ? output.cloud_host : output.software_host || '',
      port: cloud ? 443 : Number(output.port) || DEFAULT_PORT,
      https: cloud || useSsl,
      trustServerCertificate: String(output.verify_ssl).toLowerCase() === 'false',
      authType: cloud || (output.pat && !output.password && !output.PWD) ? 'token' : 'password',
      projectId: cloud ? pick('cloud_project_id') : '',
      objectStorageSource: pick('object_storage_source', 'datalake', 'enterprise_catalog_namespace'),
      objectStoragePath: pick('object_storage_path', 'root_path', 'enterprise_catalog_folder'),
      dremioSpace: pick('dremio_space', 'database', 'enterprise_catalog_namespace'),
      dremioSpaceFolder: pick('dremio_space_folder', 'schema', 'enterprise_catalog_folder'),
    };
    const user = pick('user', 'username', 'UID');
    if (user && !isTemplated(user)) result.username = user;
    return result;
  },
};

// ------------------------------------------------------------- Rosetta

// Dremio's current JDBC driver is the Arrow Flight SQL JDBC driver (Maven
// org.apache.arrow:flight-sql-jdbc-driver), on the Flight port 32010
// (Dremio Cloud: data.dremio.cloud:443). The older Dremio JDBC driver
// (jdbc:dremio:direct=host:31010) is deprecated by Dremio. The user name
// and password are not in the URL: Studio writes them to main.conf as
// `${db-user-<name>}` and `${db-password-<name>}`; a token goes in as
// `${db-token-<name>}`.
const rosettaSupport = {
  toJdbcUrl: (conn, refs) => {
    const ref = (field) => (refs && refs.ref ? refs.ref(field) : '');
    const params = [];
    let address;
    if (isCloud(conn)) {
      address = `${hostOf(conn).replace(/^api\./, 'data.')}:443`;
      params.push('useEncryption=true');
      if (trimmed(conn.projectId)) params.push(`catalog=${encodeURIComponent(trimmed(conn.projectId))}`);
    } else {
      address = `${hostOf(conn)}:${flightPortOf(conn)}`;
      params.push(`useEncryption=${usesHttps(conn)}`);
      if (usesHttps(conn) && conn.trustServerCertificate) params.push('disableCertificateVerification=true');
    }
    if (authOf(conn) === 'token') params.push(`token=${ref('token')}`);
    if (trimmed(conn.context)) params.push(`schema=${encodeURIComponent(trimmed(conn.context))}`);
    return `jdbc:arrow-flight-sql://${address}/?${params.join('&')}`;
  },
};

// ------------------------------------------------------------ the client

// Kept by tests to stand in for the clock.
const hooks = {
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

const baseUrl = (conn) => `${usesHttps(conn) ? 'https' : 'http'}://${hostOf(conn)}:${portOf(conn)}`;
// Where the SQL, job and catalog resources are.
const apiRoot = (conn) =>
  isCloud(conn) ? `${baseUrl(conn)}/v0/projects/${encodeURIComponent(trimmed(conn.projectId))}` : `${baseUrl(conn)}/api/v3`;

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
          'User-Agent': 'rosetta-dbt-studio-dremio/0.1.0',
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

const NUMBER_TYPES = ['INTEGER', 'INT', 'SMALLINT', 'TINYINT', 'FLOAT', 'DOUBLE', 'REAL'];

// A value as the result grid can show it. BIGINT and DECIMAL come back as
// text (exact), other numbers as numbers, VARBINARY (base64 in the API) as
// 0x hex, LIST / STRUCT / MAP as JSON text.
const toCell = (typeName, value) => {
  if (value === null || value === undefined) return null;
  const type = String(typeName || '').toUpperCase();
  if (value instanceof RawNumber) {
    if (NUMBER_TYPES.includes(type)) {
      const number = Number(value.text);
      return Number.isSafeInteger(number) || !Number.isInteger(number) ? number : value.text;
    }
    return value.text;
  }
  if (type === 'VARBINARY' || type === 'BINARY') {
    return `0x${Buffer.from(String(value), 'base64').toString('hex').toUpperCase()}`;
  }
  if (typeof value === 'object') return toJsonText(value);
  return value;
};

// DECIMAL(10,2), VARCHAR, LIST<INTEGER>.
const typeLabel = (type) => {
  if (!type || !type.name) return '';
  const name = String(type.name);
  // Numbers of the results' schema come as RawNumber too.
  const plain = (value) => (value instanceof RawNumber ? value.text : value);
  if (name === 'DECIMAL' && type.precision != null) return `DECIMAL(${plain(type.precision)},${plain(type.scale) || 0})`;
  if (name === 'LIST' && Array.isArray(type.subSchema) && type.subSchema[0]) {
    return `LIST<${typeLabel(type.subSchema[0].type)}>`;
  }
  return name;
};

const parseJson = (text) => {
  try {
    return text.trim() ? JSON.parse(text) : {};
  } catch {
    throw new Error(`The server did not answer with JSON: ${text.slice(0, 200)}`);
  }
};

// The message of an error answer: {"errorMessage": "...", "moreInfo": "..."}.
const errorText = (answer) => {
  try {
    const body = JSON.parse(answer.body);
    const message = body.errorMessage || body.message;
    if (message) return body.moreInfo ? `${message} (${body.moreInfo})` : message;
  } catch {
    // Not JSON.
  }
  const text = answer.body.trim();
  return text ? `${text.slice(0, 300)} (HTTP ${answer.status})` : `The server answered HTTP ${answer.status}`;
};

// Session tokens from /apiv2/login, by server and user, for this Studio
// session. Never written to disk.
const sessionTokens = new Map();
const tokenKey = (conn) =>
  JSON.stringify([hostOf(conn).toLowerCase(), portOf(conn), usesHttps(conn), trimmed(conn.username), conn.password || '']);

const signIn = async (conn, signal) => {
  const answer = await exchange(
    conn,
    'POST',
    `${baseUrl(conn)}/apiv2/login`,
    {},
    { userName: trimmed(conn.username), password: conn.password == null ? '' : String(conn.password) },
    signal,
  );
  if (answer.status !== 200) {
    if (answer.status === 401 || answer.status === 403) {
      throw new Error(`Dremio refused the sign-in: ${errorText(answer)}`);
    }
    throw new Error(`Signing in failed: ${errorText(answer)}`);
  }
  const { token } = parseJson(answer.body);
  if (!token) throw new Error('Dremio did not hand out a session token');
  sessionTokens.set(tokenKey(conn), token);
  return token;
};

const authHeader = async (conn, signal, fresh) => {
  if (authOf(conn) === 'token') return `Bearer ${trimmed(conn.token)}`;
  const key = tokenKey(conn);
  const token = !fresh && sessionTokens.get(key) ? sessionTokens.get(key) : await signIn(conn, signal);
  return `_dremio${token}`;
};

// One API request with the sign-in: a session token that has run out is
// renewed once; busy answers are retried. Resolves with the raw body.
const call = async (conn, method, path, body, signal) => {
  let attempt = 0;
  let renewed = false;
  for (;;) {
    // eslint-disable-next-line no-await-in-loop
    const authorization = await authHeader(conn, signal, false);
    // eslint-disable-next-line no-await-in-loop
    const answer = await exchange(conn, method, `${apiRoot(conn)}${path}`, { Authorization: authorization }, body, signal);
    if (answer.status >= 200 && answer.status < 300) return answer.body;
    if (answer.status === 401 && authOf(conn) === 'password' && !renewed) {
      sessionTokens.delete(tokenKey(conn));
      renewed = true;
      continue;
    }
    if (answer.status === 401 || answer.status === 403) {
      throw new Error(`Dremio refused the request (${answer.status}): ${errorText(answer)}`);
    }
    if ([429, 502, 503, 504].includes(answer.status) && attempt < MAX_RETRIES) {
      attempt += 1;
      // eslint-disable-next-line no-await-in-loop
      await hooks.sleep(200 * attempt);
      continue;
    }
    throw new Error(errorText(answer));
  }
};

const FINAL_STATES = ['COMPLETED', 'FAILED', 'CANCELED', 'CANCELLED'];

// Runs one statement to the end: { columns, rows, rowCount, truncated }.
// `control.jobId` is the running job (Stop cancels it on the server);
// `control.cancelled` is set by Stop.
const runStatement = async (conn, sql, control = {}, signal) => {
  const request = { sql };
  const context = splitPath(conn.context);
  if (context.length) request.context = context;
  const submitted = parseJson(await call(conn, 'POST', '/sql', request, signal));
  const jobId = submitted.id;
  if (!jobId) throw new Error('Dremio did not start a job for the statement');
  control.jobId = jobId;
  try {
    if (control.cancelled) throw cancelledError();
    let job;
    let wait = 50;
    for (;;) {
      // eslint-disable-next-line no-await-in-loop
      job = parseJson(await call(conn, 'GET', `/job/${encodeURIComponent(jobId)}`, null, signal));
      if (FINAL_STATES.includes(job.jobState)) break;
      if (control.cancelled) throw cancelledError();
      // eslint-disable-next-line no-await-in-loop
      await hooks.sleep(wait);
      wait = Math.min(wait * 2, 1000);
    }
    if (job.jobState === 'CANCELED' || job.jobState === 'CANCELLED') {
      if (control.cancelled) throw cancelledError();
      const reason = job.cancellationReason ? `: ${job.cancellationReason}` : '';
      throw new Error(`The job was cancelled on the server${reason}`);
    }
    if (job.jobState === 'FAILED') throw new Error(job.errorMessage || 'The query failed');
    const expected = Number(job.rowCount) || 0;
    let columns = [];
    const rows = [];
    let offset = 0;
    for (;;) {
      const limit = Math.min(PAGE_ROWS, MAX_ROWS - rows.length);
      // eslint-disable-next-line no-await-in-loop
      const page = parseJsonKeepingNumbers(
        await call(conn, 'GET', `/job/${encodeURIComponent(jobId)}/results?offset=${offset}&limit=${limit}`, null, signal),
      );
      if (!columns.length && Array.isArray(page.schema)) {
        columns = page.schema.map((column) => ({ name: column.name, type: column.type || {} }));
      }
      const batch = Array.isArray(page.rows) ? page.rows : [];
      rows.push(...batch);
      offset += batch.length;
      if (!batch.length || batch.length < limit || rows.length >= MAX_ROWS || offset >= expected) break;
      if (control.cancelled) throw cancelledError();
    }
    return { columns, rows, rowCount: expected, truncated: expected > rows.length && rows.length >= MAX_ROWS };
  } finally {
    control.jobId = null;
  }
};

// Splits a script into statements at semicolons outside strings, quoted
// names and comments. Dremio runs one statement per job.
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

// Column names for row objects. Dremio renames repeated names itself (x,
// x0); this only guards against an empty or repeated one.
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
    return `Nothing answers at ${error.address || ''}:${error.port || ''}. Is Dremio running, and is this its REST port (9047)?`;
  }
  if (error.code === 'ENOTFOUND') return `The host ${error.hostname || ''} was not found`;
  if (/EPROTO|wrong version number/i.test(error.message || '')) {
    return 'The server does not speak HTTPS on this port: switch off "Use HTTPS" or pick the HTTPS port';
  }
  return error.message || String(error);
};

// ----------------------------------------------------- what Studio calls

const validate = async (conn) => {
  const host = hostOf(conn);
  if (!host) throw new Error('Host is required');
  if (/^[a-z]+:\/\//i.test(host) || host.includes('/')) throw new Error('Enter the host name only, without https:// or a path');
  for (const [label, value] of [
    ['Port', conn.port],
    ['Arrow Flight port', conn.flightPort],
  ]) {
    if (value !== undefined && value !== '' && value !== null) {
      const port = Number(value);
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`${label} must be a number between 1 and 65535`);
    }
  }
  if (isCloud(conn) && !trimmed(conn.projectId)) throw new Error('The project ID is required for Dremio Cloud');
  if (authOf(conn) === 'password') {
    if (!trimmed(conn.username)) throw new Error('User is required');
    if (!conn.password) throw new Error('Password is required');
  } else if (!trimmed(conn.token)) {
    throw new Error('The personal access token is required');
  }
};

// Signs in afresh, so new settings are really tried.
const test = async (conn) => {
  await validate(conn);
  try {
    if (authOf(conn) === 'password') await authHeader(conn, null, true);
    const { rows } = await runStatement(conn, 'SELECT 1 AS ok');
    const value = rows[0] && rows[0].ok;
    return Number(value instanceof RawNumber ? value.text : value) === 1;
  } catch (error) {
    throw new Error(messageOf(error));
  }
};

const query = async (conn, studioSql, ctx) => {
  const statements = splitStatements(studioPaging(studioSql));
  if (!statements.length) return { success: true, data: [], fields: [], rowCount: 0 };
  const controller = new AbortController();
  const control = { cancelled: false, jobId: null };
  if (ctx && ctx.onCancelable) {
    ctx.onCancelable(async () => {
      control.cancelled = true;
      const { jobId } = control;
      if (jobId) {
        try {
          await call(conn, 'POST', `/job/${encodeURIComponent(jobId)}/cancel`, null, null);
        } catch {
          // The job may already have finished.
        }
      }
      // A request still waiting on the server is dropped.
      setTimeout(() => controller.abort(), 3000);
    });
  }
  try {
    let result = null;
    for (const statement of statements) {
      if (control.cancelled) throw cancelledError();
      // eslint-disable-next-line no-await-in-loop
      result = await runStatement(conn, statement, control, controller.signal);
    }
    const names = uniqueNames(result.columns.map((column) => column.name));
    const data = result.rows.map((row) =>
      Object.fromEntries(
        names.map((name, index) => [name, toCell(result.columns[index].type.name, row[result.columns[index].name])]),
      ),
    );
    return {
      success: true,
      data,
      fields: names.map((name, index) => ({ name, type: -1, dataTypeName: typeLabel(result.columns[index].type) })),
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

// The tables and views of every source, space and home space (or of the
// ones named in "Schemas shown", with their folders), from
// INFORMATION_SCHEMA. TABLE_SCHEMA is the dotted path of the container:
// demo, $scratch, Samples."samples.dremio.com".
const extractSchema = async (conn) => {
  const only = schemaFilterOf(conn);
  const where = only.length
    ? `(${only
        .map((name) => `TABLE_SCHEMA = ${quoteText(name)} OR TABLE_SCHEMA LIKE ${quoteText(`${name.replace(/[\\%_]/g, '\\$&')}.%`)} ESCAPE '\\'`)
        .join(' OR ')})`
    : `TABLE_SCHEMA NOT IN (${HIDDEN_SCHEMAS.map(quoteText).join(', ')}) AND TABLE_SCHEMA NOT LIKE 'sys.%'`;
  // Everything here comes from Dremio's own catalog and is read whole.
  const read = async (sql) => {
    const rows = [];
    let offset = 0;
    const control = {};
    const result = await runStatement({ ...conn, context: '' }, sql, control);
    rows.push(...result.rows);
    offset = rows.length;
    // A catalog larger than one result: read on with OFFSET.
    while (result.truncated && offset < result.rowCount) {
      // eslint-disable-next-line no-await-in-loop
      const more = await runStatement({ ...conn, context: '' }, `${sql} OFFSET ${offset} ROWS`, control);
      if (!more.rows.length) break;
      rows.push(...more.rows);
      offset = rows.length;
    }
    return rows;
  };
  const text = (value) => (value instanceof RawNumber ? value.text : value == null ? '' : String(value));
  try {
    const tableRows = await read(
      `SELECT TABLE_SCHEMA, TABLE_NAME, TABLE_TYPE FROM INFORMATION_SCHEMA."TABLES" WHERE TABLE_TYPE <> 'SYSTEM_TABLE' AND ${where} ORDER BY TABLE_SCHEMA, TABLE_NAME`,
    );
    const columnRows = await read(
      `SELECT TABLE_SCHEMA, TABLE_NAME, COLUMN_NAME, ORDINAL_POSITION, IS_NULLABLE, DATA_TYPE, CHARACTER_MAXIMUM_LENGTH, NUMERIC_PRECISION, NUMERIC_SCALE FROM INFORMATION_SCHEMA."COLUMNS" WHERE ${where} ORDER BY TABLE_SCHEMA, TABLE_NAME, ORDINAL_POSITION`,
    );
    const tables = new Map();
    tableRows.forEach((row) => {
      tables.set(`${row.TABLE_SCHEMA}\u0000${row.TABLE_NAME}`, {
        name: row.TABLE_NAME,
        type: /VIEW/i.test(text(row.TABLE_TYPE)) ? 'VIEW' : 'TABLE',
        schema: row.TABLE_SCHEMA,
        columns: [],
      });
    });
    columnRows.forEach((row) => {
      const table = tables.get(`${row.TABLE_SCHEMA}\u0000${row.TABLE_NAME}`);
      // Columns of system tables are not shown.
      if (!table) return;
      const dataType = text(row.DATA_TYPE);
      const precision = Number(text(row.NUMERIC_PRECISION)) || 0;
      const scale = Number(text(row.NUMERIC_SCALE)) || 0;
      table.columns.push({
        name: row.COLUMN_NAME,
        typeName: /^DECIMAL$/i.test(dataType) && precision ? `DECIMAL(${precision},${scale})` : dataType,
        ordinalPosition: Number(text(row.ORDINAL_POSITION)),
        primaryKeySequenceId: 0,
        columnDisplaySize: Number(text(row.CHARACTER_MAXIMUM_LENGTH)) || 0,
        scale,
        precision,
        columnProperties: [],
        autoincrement: false,
        primaryKey: false,
        nullable: text(row.IS_NULLABLE).toUpperCase() !== 'NO',
        // Dremio keeps no primary or foreign keys.
        foreignKeys: [],
      });
    });
    return { tables: Array.from(tables.values()) };
  } catch (error) {
    throw new Error(messageOf(error));
  }
};

// The spaces, sources and home spaces at the top of the catalog, for the
// form's pickers: [{ name, kind }] with kind space, source or home.
const listContainers = async (conn) => {
  await validate(conn);
  try {
    const answer = parseJson(await call(conn, 'GET', '/catalog', null, null));
    const items = (answer.data || [])
      .filter((entry) => entry && Array.isArray(entry.path) && entry.path.length)
      .map((entry) => ({
        name: String(entry.path[0]),
        kind: String(entry.containerType || entry.type || '').toLowerCase(),
      }))
      .filter((entry) => ['space', 'source', 'home', 'folder'].includes(entry.kind));
    // $scratch is a source that the catalog does not list.
    if (!items.some((entry) => entry.name === DEFAULT_OBJECT_STORAGE_SOURCE)) {
      items.push({ name: DEFAULT_OBJECT_STORAGE_SOURCE, kind: 'source' });
    }
    return items.sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
  } catch (error) {
    throw new Error(messageOf(error));
  }
};

const sameTarget = (a, b) =>
  editionOf(a) === editionOf(b) &&
  hostOf(a).toLowerCase() === hostOf(b).toLowerCase() &&
  portOf(a) === portOf(b) &&
  trimmed(a.projectId) === trimmed(b.projectId) &&
  trimmed(a.context) === trimmed(b.context);

const nameHint = (conn) => trimmed(conn.context) || trimmed(conn.dremioSpace) || hostOf(conn) || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to Dremio, a lakehouse query engine (Apache Calcite SQL). ' +
  'Objects are addressed by a dotted path of source or space, folders and table: "source".folder.table or space.view; ' +
  'quote a part that has dots, spaces or special characters, or starts with $ or @, with double quotes ("$scratch".orders, "@user".my_view). ' +
  'Names keep their case and are compared without regard to case. Limit rows with LIMIT n OFFSET m (or FETCH FIRST n ROWS ONLY). Run one statement at a time. ' +
  'List objects with INFORMATION_SCHEMA."TABLES" and INFORMATION_SCHEMA."COLUMNS" (TABLES and COLUMNS must be quoted), or SHOW TABLES IN path. ' +
  'Views are CREATE VIEW space.name AS ...; tables are written to a writable source (CREATE TABLE "$scratch".t AS SELECT ..., Iceberg sources also take INSERT, UPDATE, DELETE and MERGE). ' +
  'There are no primary or foreign keys. Use Dremio functions: DATE_TRUNC, DATE_ADD, DATE_DIFF, TO_DATE, TO_TIMESTAMP, EXTRACT, CAST, COALESCE, NVL, ' +
  'CONCAT or ||, REGEXP_LIKE, FLATTEN for lists, CONVERT_FROM(col, \'JSON\'), APPROX_COUNT_DISTINCT, LISTAGG.';

exports.activate = (api) => {
  // From here on Studio can save, test and query Dremio connections, show
  // their tables, write dbt profiles and give the Rosetta CLI a JDBC URL.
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
    dispose: () => sessionTokens.clear(),
    integrations: {
      'rosetta.dbt': dbtSupport,
      'rosetta.rosetta-cli': rosettaSupport,
    },
  });
  // The form's space and source pickers. It answers { ok: true, items }
  // (items: [{ name, kind }]) or { ok: false, error }.
  api.ipc.handle('dremio:list-containers', async (_event, conn) => {
    try {
      return { ok: true, items: await listContainers(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('Dremio connections are available');
};

exports.deactivate = () => sessionTokens.clear();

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
  dbtSupport,
  rosettaSupport,
  validate,
  test,
  query,
  extractSchema,
  listContainers,
  runStatement,
  splitStatements,
  splitPath,
  parseJsonKeepingNumbers,
  RawNumber,
  toCell,
  toJsonText,
  typeLabel,
  uniqueNames,
  sameTarget,
  nameHint,
  agentHint,
  withEmptyDefault,
  studioPaging,
  sessionTokens,
  hooks,
  apiRoot,
};
