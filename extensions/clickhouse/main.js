// Main-process half of the ClickHouse extension: how Studio reaches a
// ClickHouse server (ClickHouse Cloud, self-managed, the Docker image, or
// the public playground at play.clickhouse.com).
//
// It talks to ClickHouse's HTTP interface with Node's built-in http and
// https modules, so the extension has no dependencies and installs as it
// is. It started from the ClickHouse example in dbt Studio's extension
// guide (docs/extensions/examples/clickhouse) and adds TLS options, Stop
// on the server, several statements per run, exact numbers, a database
// picker, the Rosetta CLI and its own tests.
//
// A saved connection looks like:
//   { type: 'clickhouse', name, host, port, secure, trustServerCertificate,
//     username, password, database }
//
// Ports: 8123 (HTTP) and 8443 (HTTPS) on a self-managed server; ClickHouse
// Cloud and the playground take HTTPS on 8443 or 443.

const http = require('node:http');
const https = require('node:https');
const { randomUUID } = require('node:crypto');

const DEFAULT_HTTP_PORT = 8123;
const DEFAULT_HTTPS_PORT = 8443;
const DEFAULT_USER = 'default';
const DEFAULT_DATABASE = 'default';
const CONNECT_TIMEOUT_MS = 30000;
const SYSTEM_DATABASES = ['system', 'INFORMATION_SCHEMA', 'information_schema'];

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'clickhouse',
  displayName: 'ClickHouse',
  aliases: ['ch'],
  capabilities: { dbt: true },
  sql: { rules: { quote: 'backtick', folding: 'none', limit: 'limit' } },
  lineageDialect: 'clickhouse',
};

const isSecure = (conn) => conn.secure === true;
const hostOf = (conn) => String(conn.host || '').trim();
const portOf = (conn) => Number(conn.port) || (isSecure(conn) ? DEFAULT_HTTPS_PORT : DEFAULT_HTTP_PORT);
const databaseOf = (conn) => String(conn.database || '').trim() || DEFAULT_DATABASE;
const userOf = (conn) => String(conn.username || '').trim() || DEFAULT_USER;
const isTemplated = (value) => typeof value === 'string' && value.includes('{{');

// Studio sets db-password-<name> before a dbt command only when the keystore
// holds a password, and the `default` user of a new server (and the
// playground's `explorer`) has none. dbt stops on an env_var that is not
// set, so the password reference gets an empty default.
const withEmptyDefault = (ref) =>
  typeof ref === 'string' ? ref.replace(/^\{\{\s*env_var\((["'])([^"']+)\1\)\s*\}\}$/, '{{ env_var("$2", "") }}') : ref;

// ------------------------------------------------------------------ dbt

// The adapter `dbt-clickhouse` (type `clickhouse`), maintained by
// ClickHouse. It is told to use the HTTP interface, as Studio does, so the
// same port works for both. It runs on the v1 (Python) engine; the v2
// (Rust) engine has no ClickHouse adapter.
const dbtSupport = {
  adapterType: 'clickhouse',
  adapterPackage: 'dbt-clickhouse',
  toProfileOutput: (conn, refs) => ({
    type: 'clickhouse',
    driver: 'http',
    host: hostOf(conn),
    port: portOf(conn),
    user: refs.env('user'),
    password: withEmptyDefault(refs.env('password')),
    schema: databaseOf(conn),
    secure: isSecure(conn),
    verify: !(isSecure(conn) && conn.trustServerCertificate === true),
    threads: 4,
  }),
  // For a dbt project that is cloned or imported: the connection settings
  // of its profiles.yml. Secrets are asked for. A profile for the native
  // protocol (ports 9000 / 9440) is moved to the HTTP ports.
  fromProfileOutput: (output) => {
    const secure = output.secure === true || output.secure === 'true';
    let port = Number(output.port) || (secure ? DEFAULT_HTTPS_PORT : DEFAULT_HTTP_PORT);
    if (output.driver === 'native' || port === 9000 || port === 9440) port = secure ? DEFAULT_HTTPS_PORT : DEFAULT_HTTP_PORT;
    const result = {
      host: output.host,
      port,
      secure,
      trustServerCertificate: secure && (output.verify === false || output.verify === 'false'),
      database: output.schema || output.database || DEFAULT_DATABASE,
    };
    if (output.user && !isTemplated(output.user)) result.username = output.user;
    return result;
  },
};

// ------------------------------------------------------------- Rosetta

// The ClickHouse JDBC driver (com.clickhouse:clickhouse-jdbc) over HTTP or
// HTTPS. The user name and password are not in the URL: Studio writes them
// to main.conf as `${db-user-<name>}` and `${db-password-<name>}`.
const rosettaSupport = {
  toJdbcUrl: (conn) => {
    const protocol = isSecure(conn) ? 'https' : 'http';
    const base = `jdbc:clickhouse:${protocol}://${hostOf(conn)}:${portOf(conn)}/${encodeURIComponent(databaseOf(conn))}`;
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

// ClickHouse's messages end with the server version, which only adds noise:
// "Code: 60. DB::Exception: Unknown table ... (UNKNOWN_TABLE) (version 25.8.1.1)".
// With a JSON default format, newer servers put the message in a JSON
// object ({ "exception": "Code: 60. ..." }).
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
  return message.replace(/\s*\(version [\d.]+(?: \([^)]*\))?\)\s*$/, '').trim();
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

// Runs one statement. Resolves with { meta, data } (JSONCompact) or null
// when the statement gives no rows (CREATE, INSERT, SET ...).
const runStatement = async (conn, sql, { signal, queryId, sessionId, exact = true } = {}) => {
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
  const headers = {
    'X-ClickHouse-User': userOf(conn),
    'Content-Type': 'text/plain; charset=utf-8',
    'User-Agent': 'rosetta-dbt-studio-clickhouse/0.1.0',
  };
  if (conn.password) headers['X-ClickHouse-Key'] = String(conn.password);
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
    const message = cleanMessage(answer.body) || `ClickHouse answered HTTP ${answer.status}`;
    // 164 READONLY: the user may not change settings.
    if (useExact && errorCode(message) === 164) {
      readOnlyServers.add(serverKey(conn));
      return runStatement(conn, sql, { signal, queryId, sessionId, exact: false });
    }
    throw Object.assign(new Error(message), { code: errorCode(message), status: answer.status });
  }
  const text = answer.body || '';
  if (!text.trim()) return null;
  try {
    const parsed = JSON.parse(text, keepBigIntegers);
    // An error after the first rows were sent still answers 200.
    if (parsed && typeof parsed.exception === 'string') {
      const message = cleanMessage(parsed.exception);
      throw Object.assign(new Error(message), { code: errorCode(message), status: answer.status });
    }
    if (parsed && Array.isArray(parsed.meta) && Array.isArray(parsed.data)) return parsed;
  } catch (error) {
    if (error && error.status) throw error;
    // A statement with its own FORMAT clause: see below.
  }
  return { meta: [{ name: 'result', type: 'String' }], data: [[text.replace(/\n$/, '')]] };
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
    } else if (c === '#' && (sql[i + 1] === ' ' || sql[i + 1] === '!')) {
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

const validate = async (conn) => {
  if (!hostOf(conn)) throw new Error('Host is required');
  if (/^[a-z]+:\/\//i.test(hostOf(conn)) || hostOf(conn).includes('/')) {
    throw new Error('Host is a name only, without https:// or a path (play.clickhouse.com)');
  }
  if (conn.port !== undefined && conn.port !== '' && conn.port !== null) {
    const port = Number(conn.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Port must be a number between 1 and 65535');
    }
    if (port === 9000 || port === 9440) {
      throw new Error(`Port ${port} is ClickHouse's native protocol. Studio uses the HTTP interface: 8123, or 8443 with TLS`);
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
  if (code === 'ECONNREFUSED') return `Nothing answers at ${hostOf(conn)}:${portOf(conn)}. Is ClickHouse running, and is this its HTTP port?`;
  if (code === 'ENOTFOUND') return `The host ${hostOf(conn)} was not found`;
  if (code === 'ECONNRESET' && !isSecure(conn)) return `The server closed the connection. Does ${hostOf(conn)}:${portOf(conn)} need TLS?`;
  if (code === 'EPROTO' || /wrong version number/i.test((error && error.message) || '')) {
    return `TLS failed. Does ${hostOf(conn)}:${portOf(conn)} take plain HTTP?`;
  }
  if (/self[- ]signed|unable to verify|certificate/i.test((error && error.message) || '')) {
    return `${error.message}. Turn on "Trust the server certificate" for a self-signed certificate.`;
  }
  return (error && error.message) || String(error);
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
    // then drops the request.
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
  try {
    let answer = null;
    for (const statement of statements) {
      if (cancelled) throw Object.assign(new Error('Query cancelled'), { cancelled: true });
      queryId = `rosetta-studio-${randomUUID()}`;
      answer = await runStatement(conn, statement, { signal: controller.signal, queryId, sessionId });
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

// Readable type names: Nullable(T) and LowCardinality(T) are shown as T;
// the column's nullable flag says the rest.
const typeLabel = (type) => {
  let label = String(type || '');
  let changed = true;
  while (changed) {
    changed = false;
    const match = /^(Nullable|LowCardinality)\((.*)\)$/.exec(label);
    if (match) {
      label = match[2];
      changed = true;
    }
  }
  return label;
};

const decimalOf = (type) => {
  const match = /Decimal(?:32|64|128|256)?\((\d+)(?:,\s*(\d+))?\)/.exec(type);
  if (!match) return { precision: 0, scale: 0 };
  return { precision: Number(match[1]) || 0, scale: Number(match[2]) || 0 };
};

// The tables and views of every user database, for the Data tree and for
// completions, grouped by database (Studio's `schema`). A table's sorting
// key columns that are also its primary key are shown as the key.
const extractSchema = async (conn) => {
  const excluded = SYSTEM_DATABASES.map((name) => `'${name}'`).join(', ');
  try {
    const answer = await runStatement(
      conn,
      `SELECT c.database, c.table, c.name, c.type, c.position, c.is_in_primary_key, t.engine
         FROM system.columns AS c
         INNER JOIN system.tables AS t ON t.database = c.database AND t.name = c.table
        WHERE c.database NOT IN (${excluded}) AND NOT t.is_temporary
        ORDER BY c.database, c.table, c.position`,
    );
    const tables = new Map();
    ((answer && answer.data) || []).forEach(([database, table, name, type, position, inKey, engine]) => {
      const key = `${database}.${table}`;
      if (!tables.has(key)) {
        tables.set(key, {
          name: table,
          // View, MaterializedView, LiveView and WindowView show as views.
          type: /View$/.test(engine) ? 'VIEW' : 'TABLE',
          schema: database,
          columns: [],
          keys: 0,
        });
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
        nullable: /^(LowCardinality\()?Nullable\(/.test(type),
        // ClickHouse has no foreign keys.
        foreignKeys: [],
      });
    });
    return {
      tables: Array.from(tables.values()).map(({ keys, ...table }) => table),
    };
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
  '\n\n## Dialect Specifics\nYou are connected to ClickHouse, a column-oriented analytics database. ' +
  'Quote identifiers with backticks or double quotes; names are case-sensitive. Limit rows with LIMIT n OFFSET m (also LIMIT n BY col). ' +
  'Use ClickHouse functions: toDate, toStartOfMonth, toYYYYMM, uniq/uniqExact, countIf/sumIf, arrayJoin, groupArray, any, argMax, quantile. ' +
  'Tables are qualified as database.table. Prefer the table\'s sorting key columns in WHERE. ' +
  'UPDATE and DELETE are ALTER TABLE ... UPDATE / DELETE mutations or lightweight DELETE FROM; there are no transactions and no foreign keys. ' +
  'Settings can be added per query with SETTINGS name = value.';

exports.activate = (api) => {
  // From here on Studio can save, test and query ClickHouse connections,
  // show their tables, write dbt profiles and give the Rosetta CLI a JDBC
  // URL. Removed again when the extension is disabled.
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
  api.ipc.handle('clickhouse:list-databases', async (_event, conn) => {
    try {
      return { ok: true, items: await listDatabases(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('ClickHouse connections are available');
};

exports.deactivate = () => {
  readOnlyServers.clear();
};

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a SELECT with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// A derived table does not promise the order of an ORDER BY inside it, so
// the cap is put on the query itself instead. A query that already limits
// its rows (or has its own FORMAT or SETTINGS clause) is left wrapped.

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
  if (['LIMIT', 'OFFSET', 'FORMAT', 'SETTINGS'].some((word) => words.includes(word))) return sql;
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
  listDatabases,
  sameTarget,
  nameHint,
  agentHint,
  runStatement,
  splitStatements,
  uniqueNames,
  toCell,
  typeLabel,
  cleanMessage,
  keepBigIntegers,
  withEmptyDefault,
  studioPaging,
  readOnlyServers,
  setTransport: (fake) => {
    transport = fake;
  },
};
