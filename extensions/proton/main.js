// Main-process half of the Timeplus Proton extension: how Studio reaches a
// Proton server (the timeplus/proton Docker image, a single binary, or a
// self-managed server).
//
// Proton is a streaming SQL engine built on ClickHouse. It has two HTTP
// ports: 3218 (its REST API, streaming queries) and 8123 (ClickHouse's HTTP
// interface, where a SELECT on a stream reads what is stored and returns).
// Studio uses 8123, with Node's built-in http and https modules, so the
// extension has no dependencies and installs as it is. It started from this
// registry's ClickHouse extension.
//
// A saved connection looks like:
//   { type: 'proton', name, host, port, nativePort, secure,
//     trustServerCertificate, username, password, database, streamSeconds }
//
// port is the HTTP port (8123). nativePort is the native port dbt uses
// (7587, where queries also read stored data; 8463 runs streaming queries).
// streamSeconds is how long a streaming query (SETTINGS
// query_mode='streaming') may run before its rows so far are shown.

const http = require('node:http');
const https = require('node:https');
const { randomUUID } = require('node:crypto');

const DEFAULT_HTTP_PORT = 8123;
const DEFAULT_NATIVE_PORT = 7587;
const DEFAULT_USER = 'default';
const DEFAULT_DATABASE = 'default';
const DEFAULT_STREAM_SECONDS = 10;
const CONNECT_TIMEOUT_MS = 30000;
// `neutron` belongs to Timeplus itself.
const SYSTEM_DATABASES = ['system', 'INFORMATION_SCHEMA', 'information_schema', 'neutron'];
// Proton's REST API and streaming native port, which Studio does not use.
const OTHER_PORTS = { 3218: 'the REST API port', 8463: 'the native (streaming) port', 7587: 'the native port', 5432: 'the PostgreSQL port' };

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'proton',
  displayName: 'Timeplus Proton',
  aliases: ['timeplus'],
  capabilities: { dbt: true },
  sql: { rules: { quote: 'backtick', folding: 'none', limit: 'limit' } },
  // Proton's SQL is ClickHouse's, with snake_case function names.
  lineageDialect: 'clickhouse',
};

const isSecure = (conn) => conn.secure === true;
const hostOf = (conn) => String(conn.host || '').trim();
const portOf = (conn) => Number(conn.port) || DEFAULT_HTTP_PORT;
const nativePortOf = (conn) => Number(conn.nativePort) || DEFAULT_NATIVE_PORT;
const databaseOf = (conn) => String(conn.database || '').trim() || DEFAULT_DATABASE;
const userOf = (conn) => String(conn.username || '').trim() || DEFAULT_USER;
const isTemplated = (value) => typeof value === 'string' && value.includes('{{');
const streamSecondsOf = (conn) => {
  if (conn.streamSeconds === undefined || conn.streamSeconds === null || conn.streamSeconds === '') return DEFAULT_STREAM_SECONDS;
  const seconds = Number(conn.streamSeconds);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : DEFAULT_STREAM_SECONDS;
};

// Studio sets db-password-<name> before a dbt command only when the keystore
// holds a password, and the `default` user of a new server has none. dbt
// stops on an env_var that is not set, so the password reference gets an
// empty default.
const withEmptyDefault = (ref) =>
  typeof ref === 'string' ? ref.replace(/^\{\{\s*env_var\((["'])([^"']+)\1\)\s*\}\}$/, '{{ env_var("$2", "") }}') : ref;

// ------------------------------------------------------------------ dbt

// The adapter `dbt-timeplus` (type `timeplus`), maintained by Timeplus. It
// talks Proton's native protocol (proton-driver). On port 7587 every query
// reads stored data and returns; on 8463 a SELECT on a stream never ends.
const dbtSupport = {
  adapterType: 'timeplus',
  adapterPackage: 'dbt-timeplus',
  toProfileOutput: (conn, refs) => ({
    type: 'timeplus',
    host: hostOf(conn),
    port: nativePortOf(conn),
    user: refs.env('user'),
    password: withEmptyDefault(refs.env('password')),
    schema: databaseOf(conn),
    secure: isSecure(conn),
    verify: isSecure(conn) && conn.trustServerCertificate !== true,
    threads: 4,
  }),
  // For a dbt project that is cloned or imported: the connection settings
  // of its profiles.yml. Secrets are asked for.
  fromProfileOutput: (output) => {
    const secure = output.secure === true || output.secure === 'true';
    const result = {
      host: output.host,
      port: DEFAULT_HTTP_PORT,
      nativePort: Number(output.port) || DEFAULT_NATIVE_PORT,
      secure,
      trustServerCertificate: secure && (output.verify === false || output.verify === 'false'),
      database: output.schema || output.database || DEFAULT_DATABASE,
    };
    if (output.user && !isTemplated(output.user)) result.username = output.user;
    return result;
  },
};

// ------------------------------------------------------------- Rosetta

// The Timeplus Proton JDBC driver (com.timeplus:proton-jdbc) on the HTTP
// port. The user name and password are not in the URL: Studio writes them
// to main.conf as `${db-user-<name>}` and `${db-password-<name>}`.
const rosettaSupport = {
  toJdbcUrl: (conn) => {
    const base = `jdbc:proton://${hostOf(conn)}:${portOf(conn)}/${encodeURIComponent(databaseOf(conn))}`;
    if (!isSecure(conn)) return base;
    return `${base}?ssl=true&sslmode=${conn.trustServerCertificate === true ? 'none' : 'strict'}`;
  },
};

// ------------------------------------------------------------ the HTTP API

// Settings sent with every query when the server takes them: 64-bit
// integers and decimals come back as text, so nothing is rounded. A
// read-only user (readonly = 1) cannot change settings; the query is then
// sent again without them.
const EXACT_SETTINGS = {
  output_format_json_quote_64bit_integers: '1',
  output_format_json_quote_decimals: '1',
};
const readOnlyServers = new Set();
const serverKey = (conn) => `${isSecure(conn) ? 'https' : 'http'}://${userOf(conn)}@${hostOf(conn)}:${portOf(conn)}`;

// Set by the tests: what sends one HTTP request. (options, body, signal)
// gives { status, headers, body }.
let transport = null;

const realTransport = (options, body, signal) =>
  new Promise((resolve, reject) => {
    const client = options.protocol === 'https:' ? https : http;
    let connected = false;
    const request = client.request(options, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () =>
        resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks).toString('utf8') }),
      );
      response.on('error', reject);
    });
    // Only reaching the server has a time limit; a long query may run as
    // long as it needs (Stop ends it).
    const timer = setTimeout(() => {
      if (!connected) request.destroy(new Error(`Could not reach ${options.hostname}:${options.port} within 30 seconds`));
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
    request.on('error', reject);
    request.on('close', () => {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
    });
    request.end(body);
  });

const send = (options, body, signal) => (transport || realTransport)(options, body, signal);

// Proton's messages end with the server version, which only adds noise:
// "Code: 60. DB::Exception: Stream demo.x doesn't exist. (UNKNOWN_STREAM) (version 3.0.34-rc.0)".
const cleanMessage = (text) => {
  let message = String(text || '').trim();
  if (message.startsWith('{')) {
    try {
      const parsed = JSON.parse(message);
      if (parsed && typeof parsed.exception === 'string') message = parsed.exception.trim();
    } catch {
      // Not JSON after all.
    }
  }
  return message.replace(/\s*\(version [^()]*(?:\([^)]*\))?[^()]*\)\s*$/, '').trim();
};

// When the server cannot be asked to quote 64-bit integers (a read-only
// user), a large integer is kept as the text the server sent instead of a
// rounded JavaScript number. Uses JSON.parse's source text, where Node has
// it (Node 21 and later; Studio's Electron has it).
const keepBigIntegers = (_key, value, context) => {
  if (
    typeof value === 'number' &&
    !Number.isSafeInteger(value) &&
    context &&
    typeof context.source === 'string' &&
    /^-?\d+$/.test(context.source)
  ) {
    return context.source;
  }
  return value;
};

const errorCode = (text) => {
  const match = /^Code:\s*(\d+)/.exec(String(text || '').trim());
  return match ? Number(match[1]) : null;
};

// A streaming query cut off by its time window ends mid-answer: Proton does
// not close the JSON ("data": [ [1], [2]). The rows that did arrive are kept.
const repairTruncated = (text) => {
  const trimmed = String(text || '').replace(/[\s,]+$/, '');
  if (!/^\{[\s\S]*"data":\s*\[/.test(trimmed)) return null;
  for (const ending of ['\n]}', ']\n]}', '"]\n]}']) {
    try {
      const parsed = JSON.parse(trimmed + ending, keepBigIntegers);
      if (parsed && Array.isArray(parsed.meta) && Array.isArray(parsed.data)) return parsed;
    } catch {
      // Try the next ending.
    }
  }
  return null;
};

// A statement that asks for a streaming query on the HTTP port.
const STREAMING = /\bquery_mode\s*=\s*'streaming'/i;
const isStreaming = (sql) => STREAMING.test(String(sql || ''));

// Runs one statement. Resolves with { meta, data } (JSONCompact) or null
// when the statement gives no rows (CREATE, INSERT, SET ...).
// streamSeconds > 0 lets the statement run that long and then returns the
// rows so far (max_execution_time with timeout_overflow_mode = break).
const runStatement = async (conn, sql, { signal, queryId, sessionId, exact = true, streamSeconds = 0 } = {}) => {
  const params = new URLSearchParams();
  params.set('database', databaseOf(conn));
  params.set('default_format', 'JSONCompact');
  if (queryId) params.set('query_id', queryId);
  if (sessionId) {
    params.set('session_id', sessionId);
    params.set('session_timeout', '60');
  }
  const useExact = exact && !readOnlyServers.has(serverKey(conn));
  if (useExact) Object.entries(EXACT_SETTINGS).forEach(([key, value]) => params.set(key, value));
  if (streamSeconds > 0) {
    params.set('max_execution_time', String(streamSeconds));
    params.set('timeout_overflow_mode', 'break');
  }
  // Proton reads the login from basic auth or X-Proton-User / X-Proton-Key;
  // it ignores ClickHouse's X-ClickHouse-User and runs as `default`.
  const headers = {
    Authorization: `Basic ${Buffer.from(`${userOf(conn)}:${conn.password == null ? '' : String(conn.password)}`).toString('base64')}`,
    'Content-Type': 'text/plain; charset=utf-8',
    'User-Agent': 'rosetta-dbt-studio-proton/0.1.0',
  };
  const options = {
    protocol: isSecure(conn) ? 'https:' : 'http:',
    hostname: hostOf(conn),
    port: portOf(conn),
    path: `/?${params.toString()}`,
    method: 'POST',
    headers,
  };
  if (isSecure(conn)) {
    options.rejectUnauthorized = conn.trustServerCertificate !== true;
    options.servername = hostOf(conn);
  }
  const answer = await send(options, Buffer.from(String(sql), 'utf8'), signal);
  if (answer.status < 200 || answer.status >= 300) {
    const message = cleanMessage(answer.body) || `Proton answered HTTP ${answer.status}`;
    // 164 READONLY: the user may not change settings.
    if (useExact && errorCode(message) === 164) {
      readOnlyServers.add(serverKey(conn));
      return runStatement(conn, sql, { signal, queryId, sessionId, exact: false, streamSeconds });
    }
    throw Object.assign(new Error(message), { code: errorCode(message), status: answer.status });
  }
  const text = answer.body || '';
  if (!text.trim()) return null;
  let parsed = null;
  try {
    parsed = JSON.parse(text, keepBigIntegers);
  } catch {
    parsed = repairTruncated(text);
  }
  if (parsed && typeof parsed.exception === 'string') {
    // An error after the first rows were sent still answers 200.
    const message = cleanMessage(parsed.exception);
    throw Object.assign(new Error(message), { code: errorCode(message), status: answer.status });
  }
  if (parsed && Array.isArray(parsed.meta) && Array.isArray(parsed.data)) return parsed;
  // A statement with its own FORMAT clause: the server's text in one cell.
  return { meta: [{ name: 'result', type: 'string' }], data: [[text.replace(/\n$/, '')]] };
};

// ------------------------------------------------------------- statements

// Splits a run into statements at the semicolons outside strings, quoted
// names and comments. An empty piece (a trailing semicolon) is dropped.
function splitStatements(sql) {
  const statements = [];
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
        if (sql[j] === '\\') {
          j += 2;
          continue;
        }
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
      statements.push(sql.slice(start, i));
      start = i + 1;
      i += 1;
    } else {
      i += 1;
    }
  }
  statements.push(sql.slice(start));
  return statements.map((s) => s.trim()).filter((s) => s && !/^(--[^\n]*\n?|\/\*[\s\S]*?\*\/|\s)*$/.test(s));
}

// A value as the result grid can show it. Arrays, maps and tuples come as
// JSON and are shown as JSON text.
const toCell = (value) => {
  if (value !== null && typeof value === 'object') return JSON.stringify(value);
  return value;
};

// Column names for a row object: SQL allows repeated ones (SELECT 1, 1).
const uniqueNames = (meta) => {
  const seen = new Map();
  return meta.map((column, index) => {
    const base = column && column.name ? column.name : `column${index + 1}`;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
};

// ----------------------------------------------------- what Studio calls

const checkPort = (value, label) => {
  if (value === undefined || value === '' || value === null) return null;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`${label} must be a number between 1 and 65535`);
  return port;
};

const validate = async (conn) => {
  if (!hostOf(conn)) throw new Error('Host is required');
  if (/^[a-z]+:\/\//i.test(hostOf(conn)) || hostOf(conn).includes('/')) {
    throw new Error('Host is a name only, without http:// or a path (localhost)');
  }
  const port = checkPort(conn.port, 'Port');
  if (port && OTHER_PORTS[port]) {
    throw new Error(`Port ${port} is Proton's ${OTHER_PORTS[port].replace(/^the /, '')}. Studio uses the HTTP port for historical queries: 8123`);
  }
  checkPort(conn.nativePort, 'dbt port');
  if (conn.streamSeconds !== undefined && conn.streamSeconds !== null && conn.streamSeconds !== '') {
    const seconds = Number(conn.streamSeconds);
    if (!Number.isFinite(seconds) || seconds < 0 || seconds > 3600) {
      throw new Error('The streaming query window is a number of seconds from 0 to 3600');
    }
  }
};

// The test opens its own request, so new settings are really tried.
const test = async (conn) => {
  await validate(conn);
  try {
    const answer = await runStatement(conn, 'SELECT 1 AS ok');
    const value = answer && answer.data && answer.data[0] ? answer.data[0][0] : null;
    return Number(value) === 1;
  } catch (error) {
    throw new Error(friendly(error, conn));
  }
};

// Network errors in words a user can act on.
const friendly = (error, conn) => {
  const code = error && error.code;
  const message = (error && error.message) || String(error);
  if (code === 'ECONNREFUSED') return `Nothing answers at ${hostOf(conn)}:${portOf(conn)}. Is Proton running, and is this its HTTP port (8123)?`;
  if (code === 'ENOTFOUND') return `The host ${hostOf(conn)} was not found`;
  if (code === 'ECONNRESET' && !isSecure(conn)) return `The server closed the connection. Does ${hostOf(conn)}:${portOf(conn)} need TLS?`;
  if (code === 'EPROTO' || /wrong version number/i.test(message)) return `TLS failed. Does ${hostOf(conn)}:${portOf(conn)} take plain HTTP?`;
  if (/self[- ]signed|unable to verify|certificate/i.test(message)) {
    return `${message}. Turn on "Trust the server certificate" for a self-signed certificate.`;
  }
  // 497 ACCESS_DENIED: the image's `default` user may use only the
  // `default` database.
  if (code === 497) return `${message}. The \`default\` user of the Proton image may use only the \`default\` database; sign in as a user with more grants.`;
  return message;
};

const query = async (conn, studioSql, ctx) => {
  const statements = splitStatements(studioPaging(String(studioSql || '')));
  if (!statements.length) return { success: true, data: [], fields: [], rowCount: 0 };
  const controller = new AbortController();
  // Several statements share a session, so a SET applies to the ones after
  // it. One statement needs none.
  const sessionId = statements.length > 1 ? `rosetta-studio-${randomUUID()}` : undefined;
  let queryId = null;
  let cancelled = false;
  if (ctx && ctx.onCancelable) {
    // Stop ends the statement on the server (KILL QUERY by its query_id),
    // then drops the request. Dropping the request alone leaves a
    // streaming query running on the server.
    ctx.onCancelable(async () => {
      cancelled = true;
      const running = queryId;
      if (running) {
        try {
          await runStatement(conn, `KILL QUERY WHERE query_id = '${running}' ASYNC`, { exact: false });
        } catch {
          // The statement may already have finished, or the user may not
          // be allowed to KILL; the request is dropped either way.
        }
      }
      controller.abort();
    });
  }
  const windowSeconds = streamSecondsOf(conn);
  let streaming = false;
  try {
    let answer = null;
    for (const statement of statements) {
      if (cancelled) throw Object.assign(new Error('Query cancelled'), { cancelled: true });
      // From a statement that turns streaming on (in its SETTINGS, or a
      // SET for the session) the run's statements get the time window.
      if (isStreaming(statement)) streaming = true;
      queryId = `rosetta-studio-${randomUUID()}`;
      answer = await runStatement(conn, statement, {
        signal: controller.signal,
        queryId,
        sessionId,
        streamSeconds: streaming ? windowSeconds : 0,
      });
    }
    queryId = null;
    // The grid shows the last statement's result.
    if (!answer || !answer.meta.length) return { success: true, data: [], fields: [], rowCount: 0 };
    const names = uniqueNames(answer.meta);
    const data = answer.data.map((row) => Object.fromEntries(names.map((name, index) => [name, toCell(row[index])])));
    return {
      success: true,
      data,
      fields: names.map((name, index) => ({ name, type: -1, dataTypeName: answer.meta[index].type })),
      rowCount: data.length,
    };
  } catch (error) {
    // 394 QUERY_WAS_CANCELLED.
    if (cancelled || (error && error.cancelled) || (error && error.code === 394)) {
      return { success: false, error: 'Query cancelled' };
    }
    return { success: false, error: friendly(error, conn) };
  }
};

// Readable type names: nullable(T) and low_cardinality(T) are shown as T;
// the column's nullable flag says the rest. Proton writes types in lower
// case (int64, string, nullable(...)); ClickHouse's spelling is read too.
const WRAPPERS = /^(nullable|low_cardinality|lowcardinality)\((.*)\)$/i;
const typeLabel = (type) => {
  let label = String(type || '');
  let match = WRAPPERS.exec(label);
  while (match) {
    label = match[2];
    match = WRAPPERS.exec(label);
  }
  return label;
};
const isNullableType = (type) => /^((low_cardinality|lowcardinality)\()?nullable\(/i.test(String(type || ''));

const decimalOf = (type) => {
  const match = /decimal(?:32|64|128|256)?\((\d+)(?:,\s*(\d+))?\)/i.exec(type);
  if (!match) return { precision: 0, scale: 0 };
  if (/decimal(32|64|128|256)\(/i.test(type) && match[2] === undefined) {
    // decimal64(S): the precision comes from the size.
    const size = { 32: 9, 64: 18, 128: 38, 256: 76 }[/decimal(\d+)\(/i.exec(type)[1]];
    return { precision: size, scale: Number(match[1]) || 0 };
  }
  return { precision: Number(match[1]) || 0, scale: Number(match[2]) || 0 };
};

// How each engine shows in the Data tree. Streams, external streams and
// tables show as tables; views and materialized views as views.
const kindOf = (engine) => (/View$/i.test(String(engine || '')) ? 'VIEW' : 'TABLE');

// The streams, tables and views of every user database, for the Data tree
// and for completions, grouped by database (Studio's `schema`). _tp_sn, the
// internal sequence number of every stream, is left out; _tp_time (the
// event time) stays, since queries use it.
const extractSchema = async (conn) => {
  const excluded = SYSTEM_DATABASES.map((name) => `'${name}'`).join(', ');
  try {
    const answer = await runStatement(
      conn,
      `SELECT c.database, c.table, c.name, c.type, c.position, c.is_in_primary_key, t.engine
         FROM system.columns AS c
         INNER JOIN system.tables AS t ON t.database = c.database AND t.name = c.table
        WHERE c.database NOT IN (${excluded}) AND NOT t.is_temporary AND c.name != '_tp_sn'
        ORDER BY c.database, c.table, c.position`,
    );
    const tables = new Map();
    ((answer && answer.data) || []).forEach(([database, table, name, type, position, inKey, engine]) => {
      const key = `${database}.${table}`;
      if (!tables.has(key)) {
        tables.set(key, { name: table, type: kindOf(engine), schema: database, columns: [], keys: 0 });
      }
      const entry = tables.get(key);
      const isKey = Number(inKey) === 1;
      if (isKey) entry.keys += 1;
      const { precision, scale } = decimalOf(type);
      entry.columns.push({
        name,
        typeName: typeLabel(type),
        ordinalPosition: Number(position),
        primaryKeySequenceId: isKey ? entry.keys : 0,
        columnDisplaySize: 0,
        scale,
        precision,
        columnProperties: [],
        autoincrement: false,
        primaryKey: isKey,
        nullable: isNullableType(type),
        // Proton has no foreign keys.
        foreignKeys: [],
      });
    });
    return { tables: Array.from(tables.values()).map(({ keys, ...table }) => table) };
  } catch (error) {
    throw new Error(friendly(error, conn));
  }
};

// The databases of the server, for the form's database picker.
const listDatabases = async (conn) => {
  await validate(conn);
  try {
    const answer = await runStatement(
      { ...conn, database: DEFAULT_DATABASE },
      `SELECT name FROM system.databases WHERE name NOT IN (${SYSTEM_DATABASES.map((n) => `'${n}'`).join(', ')}) ORDER BY name`,
    );
    return ((answer && answer.data) || []).map((row) => String(row[0]));
  } catch (error) {
    throw new Error(friendly(error, conn));
  }
};

const sameTarget = (a, b) =>
  hostOf(a).toLowerCase() === hostOf(b).toLowerCase() && portOf(a) === portOf(b) && databaseOf(a) === databaseOf(b);

const nameHint = (conn) => (conn.database && conn.database !== DEFAULT_DATABASE ? conn.database : conn.host || conn.name);

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to Timeplus Proton, a streaming SQL engine built on ClickHouse. ' +
  'Data lives in streams (CREATE STREAM name (col type, ...)); every stream also has _tp_time, the event time. ' +
  'Queries here run on the historical (table) port: SELECT ... FROM stream reads the stored rows and returns, the same as SELECT ... FROM table(stream). ' +
  'Do not add SETTINGS query_mode=\'streaming\' or EMIT clauses unless asked: a streaming query runs until it is stopped (Studio shows the rows of its first seconds). ' +
  'Function names are snake_case: to_date, to_start_of_month, date_diff, count_if, sum_if, group_array, array_join, unique, unique_exact, earliest, latest, lag. ' +
  'Types are lower case: int64, uint32, float64, string, date, datetime64(3), decimal(10, 2), nullable(T), array(T). ' +
  'Window aggregations: tumble(stream, 5s), hop(stream, 1s, 5s), session(...) with GROUP BY window_start. ' +
  'Quote identifiers with backticks or double quotes; names are case-sensitive. Limit rows with LIMIT n. Streams are qualified as database.stream. ' +
  'There are no transactions and no foreign keys; UPDATE and DELETE are not available on append-only streams.';

exports.activate = (api) => {
  // From here on Studio can save, test and query Proton connections, show
  // their streams, write dbt profiles and give the Rosetta CLI a JDBC URL.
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
    dispose: () => {
      readOnlyServers.clear();
    },
    integrations: {
      'rosetta.dbt': dbtSupport,
      'rosetta.rosetta-cli': rosettaSupport,
    },
  });
  // The form's database picker. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('proton:list-databases', async (_event, conn) => {
    try {
      return { ok: true, items: await listDatabases(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('Timeplus Proton connections are available');
};

exports.deactivate = () => {
  readOnlyServers.clear();
};

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a SELECT with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// A derived table does not promise the order of an ORDER BY inside it, so
// the cap is put on the query itself instead. A query that already limits
// its rows (or has its own FORMAT, SETTINGS or EMIT clause) is left wrapped.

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
        if (sql[j] === '\\') {
          j += 2;
          continue;
        }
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
  if (['LIMIT', 'OFFSET', 'FORMAT'].some((word) => words.includes(word))) return sql;
  // Proton's EMIT and SETTINGS clauses come after LIMIT: the cap goes in
  // front of the first of them.
  if (words.includes('EMIT') || words.includes('SETTINGS')) {
    const at = topLevelWordAt(body, ['EMIT', 'SETTINGS']);
    if (at < 0) return sql;
    return `${body.slice(0, at).replace(/\s+$/, '')}\nLIMIT ${n}\n${body.slice(at)}`;
  }
  // A trailing line comment would swallow the LIMIT, hence the new line.
  return `${body}\nLIMIT ${n}`;
}

// Where the first of `wanted` (upper-case words) starts, outside strings,
// comments and parentheses (-1 when there is none).
function topLevelWordAt(sql, wanted) {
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
      while (j < sql.length && sql[j] !== c) j += sql[j] === '\\' ? 2 : 1;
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
      if (depth === 0 && wanted.includes(sql.slice(i, j).toUpperCase())) return i;
      i = j;
    } else {
      i += 1;
    }
  }
  return -1;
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
  listDatabases,
  sameTarget,
  nameHint,
  agentHint,
  runStatement,
  splitStatements,
  uniqueNames,
  toCell,
  typeLabel,
  isNullableType,
  decimalOf,
  kindOf,
  cleanMessage,
  keepBigIntegers,
  repairTruncated,
  isStreaming,
  streamSecondsOf,
  withEmptyDefault,
  studioPaging,
  topLevelWordAt,
  readOnlyServers,
  setTransport: (fake) => {
    transport = fake;
  },
};
