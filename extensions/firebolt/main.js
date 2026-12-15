// Main-process half of the Firebolt extension: how Studio reaches
// Firebolt, in two ways:
//
//   Firebolt Core   the free, self-hosted engine (the
//                   ghcr.io/firebolt-db/firebolt-core Docker image). No
//                   login; HTTP on port 3473.
//   Firebolt Cloud  an account at firebolt.io. A service account's client
//                   ID and secret get an access token; queries go to the
//                   account's system engine, then to the chosen engine.
//
// Both take SQL over Firebolt's HTTP API, with Node's built-in http and
// https modules, so the extension has no dependencies.
//
// A saved connection looks like:
//   { type: 'firebolt', name, mode: 'core' | 'cloud', host, port, secure,
//     trustServerCertificate, account, engine, database, schema,
//     username (client ID), password (client secret) }

const http = require('node:http');
const https = require('node:https');
const { randomUUID } = require('node:crypto');

const DEFAULT_CORE_PORT = 3473;
const DEFAULT_CORE_DATABASE = 'firebolt';
const DEFAULT_SCHEMA = 'public';
const API_ENDPOINT = 'api.app.firebolt.io';
const CONNECT_TIMEOUT_MS = 30000;
const SYSTEM_SCHEMAS = ['information_schema'];
const USER_AGENT = 'rosetta-dbt-studio-firebolt/0.1.0';

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'firebolt',
  displayName: 'Firebolt',
  aliases: ['firebolt-core', 'fb'],
  capabilities: { dbt: true },
  sql: { rules: { quote: 'double', folding: 'lower', limit: 'limit' } },
  lineageDialect: 'postgres',
};

const isCloud = (conn) => conn.mode === 'cloud';
const hostOf = (conn) => String(conn.host || '').trim() || 'localhost';
const portOf = (conn) => Number(conn.port) || DEFAULT_CORE_PORT;
const isSecure = (conn) => conn.secure === true;
const coreUrl = (conn) => `${isSecure(conn) ? 'https' : 'http'}://${hostOf(conn)}:${portOf(conn)}`;
const databaseOf = (conn) => String(conn.database || '').trim() || (isCloud(conn) ? '' : DEFAULT_CORE_DATABASE);
const schemaOf = (conn) => String(conn.schema || '').trim() || DEFAULT_SCHEMA;
const accountOf = (conn) => String(conn.account || '').trim();
const engineOf = (conn) => String(conn.engine || '').trim();
const apiEndpointOf = (conn) => String(conn.apiEndpoint || '').trim() || API_ENDPOINT;
const isTemplated = (value) => typeof value === 'string' && value.includes('{{');

// ------------------------------------------------------------------ dbt

// The adapter `dbt-firebolt` (type `firebolt`), maintained by Firebolt.
// Cloud: a service account's client_id and client_secret, account_name,
// engine_name and database. Core: `url` and no login. dbt-firebolt 1.11.0
// reads `url` only to pick Core and then connects to localhost:3473
// whatever it says, so dbt reaches only a Core on this computer's port
// 3473. It runs on the v1 (Python) engine.
const dbtSupport = {
  adapterType: 'firebolt',
  adapterPackage: 'dbt-firebolt',
  toProfileOutput: (conn, refs) => {
    if (!isCloud(conn)) {
      return { type: 'firebolt', url: coreUrl(conn), database: databaseOf(conn), schema: schemaOf(conn), threads: 4 };
    }
    const output = {
      type: 'firebolt',
      client_id: refs.env('user'),
      client_secret: refs.env('password'),
      account_name: accountOf(conn),
      engine_name: engineOf(conn),
      database: databaseOf(conn),
      schema: schemaOf(conn),
      threads: 4,
    };
    if (apiEndpointOf(conn) !== API_ENDPOINT) output.api_endpoint = apiEndpointOf(conn);
    return output;
  },
  // For a dbt project that is cloned or imported: the connection settings
  // of its profiles.yml. Secrets are asked for.
  fromProfileOutput: (output) => {
    if (output.url) {
      let parsed = null;
      try {
        parsed = new URL(/^[a-z]+:\/\//i.test(output.url) ? output.url : `http://${output.url}`);
      } catch {
        parsed = null;
      }
      return {
        mode: 'core',
        host: parsed ? parsed.hostname : 'localhost',
        port: parsed && parsed.port ? Number(parsed.port) : DEFAULT_CORE_PORT,
        secure: Boolean(parsed && parsed.protocol === 'https:'),
        database: output.database || DEFAULT_CORE_DATABASE,
        schema: output.schema || DEFAULT_SCHEMA,
      };
    }
    const result = {
      mode: 'cloud',
      account: output.account_name || '',
      engine: output.engine_name || '',
      database: output.database || '',
      schema: output.schema || DEFAULT_SCHEMA,
    };
    const endpoint = output.api_endpoint || output.host;
    if (endpoint && !isTemplated(endpoint) && endpoint !== API_ENDPOINT) result.apiEndpoint = endpoint;
    if (output.client_id && !isTemplated(output.client_id)) result.username = output.client_id;
    return result;
  },
};

// ------------------------------------------------------------- Rosetta

// The Firebolt JDBC driver (com.firebolt.FireboltDriver, version 3). Cloud:
// jdbc:firebolt:<database>?account=..&engine=.., with the client ID and
// secret as user and password (Studio writes them to main.conf as
// `${db-user-<name>}` and `${db-password-<name>}`). Core: the `url`
// parameter.
const rosettaSupport = {
  toJdbcUrl: (conn) => {
    const database = encodeURIComponent(databaseOf(conn));
    if (!isCloud(conn)) return `jdbc:firebolt:${database}?url=${encodeURIComponent(coreUrl(conn))}`;
    const params = new URLSearchParams({ account: accountOf(conn) });
    if (engineOf(conn)) params.set('engine', engineOf(conn));
    return `jdbc:firebolt:${database}?${params.toString()}`;
  },
};

// ------------------------------------------------------------ the HTTP API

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

const requestOptions = (url, method, headers, conn) => {
  const target = new URL(url);
  const options = {
    protocol: target.protocol,
    hostname: target.hostname,
    port: Number(target.port) || (target.protocol === 'https:' ? 443 : 80),
    path: `${target.pathname}${target.search}`,
    method,
    headers: { 'User-Agent': USER_AGENT, ...headers },
  };
  if (target.protocol === 'https:') {
    options.rejectUnauthorized = !(conn && !isCloud(conn) && conn.trustServerCertificate === true);
    options.servername = target.hostname;
  }
  return options;
};

const withScheme = (url) => (/^https?:\/\//i.test(url) ? url : `https://${url}`);

// Firebolt's errors: { errors: [{ description, ... }] } as JSON, or text.
const errorText = (status, body) => {
  const text = String(body || '').trim();
  if (text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text);
      if (parsed && Array.isArray(parsed.errors) && parsed.errors.length) {
        return parsed.errors.map((e) => (e && (e.description || e.message)) || JSON.stringify(e)).join('\n');
      }
      if (parsed && (parsed.error_description || parsed.message || parsed.error)) {
        return String(parsed.error_description || parsed.message || parsed.error);
      }
    } catch {
      // Not JSON after all.
    }
  }
  return text || `Firebolt answered HTTP ${status}`;
};

// Cloud sessions, one per account and client ID: the access token, the
// engine URL queries go to and the parameters the server asked to keep
// (database, engine and the like).
const sessions = new Map();
const sessionKey = (conn) =>
  isCloud(conn)
    ? `cloud|${apiEndpointOf(conn)}|${accountOf(conn)}|${String(conn.username || '')}|${engineOf(conn)}|${databaseOf(conn)}`
    : `core|${coreUrl(conn)}|${databaseOf(conn)}`;

const getToken = async (conn) => {
  const endpoint = new URL(withScheme(apiEndpointOf(conn)));
  // id.app.firebolt.io for api.app.firebolt.io.
  const idHost = ['id', ...endpoint.hostname.split('.').slice(1)].join('.');
  const body = new URLSearchParams({
    client_id: String(conn.username || ''),
    client_secret: String(conn.password || ''),
    grant_type: 'client_credentials',
    audience: 'https://api.firebolt.io',
  }).toString();
  const answer = await send(
    requestOptions(`https://${idHost}/oauth/token`, 'POST', { 'Content-Type': 'application/x-www-form-urlencoded' }),
    Buffer.from(body, 'utf8'),
  );
  if (answer.status < 200 || answer.status >= 300) {
    throw new Error(`Firebolt did not accept the client ID and secret: ${errorText(answer.status, answer.body)}`);
  }
  const parsed = JSON.parse(answer.body || '{}');
  if (!parsed.access_token) throw new Error('Firebolt gave no access token');
  return { token: parsed.access_token, expires: Date.now() + (Number(parsed.expires_in) || 3600) * 1000 - 60000 };
};

const parseUpdateParameters = (header) =>
  String(header || '')
    .split(',')
    .map((item) => item.split('='))
    .filter((pair) => pair.length >= 2 && pair[0].trim())
    .map(([key, ...rest]) => [key.trim(), rest.join('=').trim()]);

// Runs one request with the session's URL and parameters and follows the
// headers by which Firebolt changes them.
const post = async (session, conn, sql, extraParams, signal) => {
  if (isCloud(conn) && (!session.token || Date.now() > session.expires)) {
    Object.assign(session, await getToken(conn));
  }
  const params = new URLSearchParams({ ...session.params, ...extraParams, output_format: 'JSON_Compact' });
  const headers = { 'Content-Type': 'text/plain; charset=utf-8' };
  if (session.token) headers.Authorization = `Bearer ${session.token}`;
  const base = session.url.replace(/\/+$/, '');
  const answer = await send(requestOptions(`${base}/?${params.toString()}`, 'POST', headers, conn), Buffer.from(String(sql), 'utf8'), signal);
  const header = (name) => {
    const value = answer.headers && (answer.headers[name] || answer.headers[name.toLowerCase()]);
    return Array.isArray(value) ? value[0] : value;
  };
  if (answer.status === 401 && session.token && !session.retried) {
    // The token ran out early: once more with a new one.
    session.token = null;
    session.retried = true;
    try {
      return await post(session, conn, sql, extraParams, signal);
    } finally {
      session.retried = false;
    }
  }
  if (answer.status < 200 || answer.status >= 300) {
    throw Object.assign(new Error(errorText(answer.status, answer.body)), { status: answer.status });
  }
  const endpoint = header('Firebolt-Update-Endpoint');
  if (endpoint) {
    const target = new URL(withScheme(endpoint));
    session.url = `${target.protocol}//${target.host}`;
    target.searchParams.forEach((value, key) => {
      session.params[key] = value;
    });
  }
  if (header('Firebolt-Reset-Session')) {
    session.params = Object.fromEntries(Object.entries(session.params).filter(([key]) => ['database', 'engine', 'account_id'].includes(key)));
  }
  parseUpdateParameters(header('Firebolt-Update-Parameters')).forEach(([key, value]) => {
    session.params[key] = value;
  });
  String(header('Firebolt-Remove-Parameters') || '')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean)
    .forEach((name) => delete session.params[name]);
  const text = answer.body || '';
  if (!text.trim()) return null;
  let parsed = null;
  try {
    parsed = JSON.parse(text, keepBigIntegers);
  } catch {
    return { meta: [{ name: 'result', type: 'text' }], data: [[text.replace(/\n$/, '')]] };
  }
  if (parsed && Array.isArray(parsed.errors) && parsed.errors.length) throw new Error(errorText(answer.status, text));
  if (parsed && Array.isArray(parsed.meta) && Array.isArray(parsed.data)) return parsed;
  return null;
};

// A session: for Core the server's URL; for Cloud the system engine's URL
// (from the account), then USE ENGINE moves it to the chosen engine.
const openSession = async (conn) => {
  if (!isCloud(conn)) {
    return { url: coreUrl(conn), params: { database: databaseOf(conn) } };
  }
  const session = { url: '', params: {}, ...(await getToken(conn)) };
  const answer = await send(
    requestOptions(
      `${withScheme(apiEndpointOf(conn)).replace(/\/+$/, '')}/web/v3/account/${encodeURIComponent(accountOf(conn))}/engineUrl`,
      'GET',
      { Authorization: `Bearer ${session.token}`, Accept: 'application/json' },
    ),
    undefined,
  );
  if (answer.status === 404) throw new Error(`Firebolt has no account "${accountOf(conn)}", or this service account may not use it`);
  if (answer.status < 200 || answer.status >= 300) throw new Error(errorText(answer.status, answer.body));
  const engineUrl = new URL(withScheme(JSON.parse(answer.body || '{}').engineUrl || ''));
  session.url = `${engineUrl.protocol}//${engineUrl.host}${engineUrl.pathname}`.replace(/\/+$/, '');
  engineUrl.searchParams.forEach((value, key) => {
    session.params[key] = value;
  });
  if (databaseOf(conn)) await post(session, conn, `USE DATABASE "${databaseOf(conn).replace(/"/g, '""')}"`, {});
  if (engineOf(conn)) await post(session, conn, `USE ENGINE "${engineOf(conn).replace(/"/g, '""')}"`, {});
  return session;
};

const sessionFor = async (conn) => {
  const key = sessionKey(conn);
  if (!sessions.has(key)) {
    const pending = openSession(conn);
    sessions.set(key, pending);
    pending.catch(() => {
      if (sessions.get(key) === pending) sessions.delete(key);
    });
  }
  return sessions.get(key);
};

// The schema is the search path: unqualified names look there first.
const runStatement = async (conn, sql, { signal, label } = {}) => {
  const session = await sessionFor(conn);
  const extra = {};
  if (schemaOf(conn) !== DEFAULT_SCHEMA) extra.search_path = schemaOf(conn);
  if (label) extra.query_label = label;
  return post(session, conn, sql, extra, signal);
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


// A value as the result grid can show it. Arrays and structs come as JSON
// and are shown as JSON text.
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
  if (isCloud(conn)) {
    if (!accountOf(conn)) throw new Error('Account is required');
    if (!String(conn.username || '').trim()) throw new Error('Client ID is required');
    if (/[\s/]/.test(accountOf(conn))) throw new Error('The account is a name only (as in the Firebolt console)');
    return;
  }
  if (!String(conn.host || '').trim()) throw new Error('Host is required');
  if (/^[a-z]+:\/\//i.test(hostOf(conn)) || hostOf(conn).includes('/')) {
    throw new Error('Host is a name only, without http:// or a path (localhost)');
  }
  if (conn.port !== undefined && conn.port !== '' && conn.port !== null) {
    const port = Number(conn.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Port must be a number between 1 and 65535');
  }
};

// Network errors in words a user can act on.
const friendly = (error, conn) => {
  const code = error && error.code;
  const where = isCloud(conn) ? apiEndpointOf(conn) : `${hostOf(conn)}:${portOf(conn)}`;
  if (code === 'ECONNREFUSED') return `Nothing answers at ${where}. Is Firebolt Core running on this port?`;
  if (code === 'ENOTFOUND') return `The host ${error.hostname || where} was not found`;
  if (/self[- ]signed|unable to verify|certificate/i.test((error && error.message) || '')) {
    return `${error.message}. Turn on "Trust the server certificate" for a self-signed certificate.`;
  }
  return (error && error.message) || String(error);
};

// The test opens a new session, so new settings are really tried.
const test = async (conn) => {
  await validate(conn);
  sessions.delete(sessionKey(conn));
  try {
    const answer = await runStatement(conn, 'SELECT 1 AS ok');
    const value = answer && answer.data && answer.data[0] ? answer.data[0][0] : null;
    return Number(value) === 1;
  } catch (error) {
    sessions.delete(sessionKey(conn));
    throw new Error(friendly(error, conn));
  }
};

const sqlString = (value) => `'${String(value).replace(/'/g, "''")}'`;

const query = async (conn, studioSql, ctx) => {
  const statements = splitStatements(studioPaging(String(studioSql || '')));
  if (!statements.length) return { success: true, data: [], fields: [], rowCount: 0 };
  const controller = new AbortController();
  let label = null;
  let cancelled = false;
  if (ctx && ctx.onCancelable) {
    // Stop finds the running statement by its query label and ends it with
    // CANCEL QUERY, then drops the request.
    ctx.onCancelable(async () => {
      cancelled = true;
      const running = label;
      if (running) {
        try {
          const found = await runStatement(
            conn,
            `SELECT query_id FROM information_schema.engine_running_queries WHERE query_label = ${sqlString(running)}`,
          );
          for (const row of (found && found.data) || []) {
            await runStatement(conn, `CANCEL QUERY WHERE query_id = ${sqlString(row[0])}`);
          }
        } catch {
          // The statement may already have finished.
        }
      }
      controller.abort();
    });
  }
  try {
    let answer = null;
    for (const statement of statements) {
      if (cancelled) throw Object.assign(new Error('Query cancelled'), { cancelled: true });
      label = `rosetta-studio-${randomUUID()}`;
      answer = await runStatement(conn, statement, { signal: controller.signal, label });
    }
    label = null;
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
    if (cancelled || (error && error.cancelled) || /cancel+ed/i.test(String(error && error.message))) {
      return { success: false, error: 'Query cancelled' };
    }
    if (error && error.status === 401) sessions.delete(sessionKey(conn));
    return { success: false, error: friendly(error, conn) };
  }
};

// Readable type names: `text null` is shown as text; the column's nullable
// flag says the rest.
const typeLabel = (type) => String(type || '').replace(/\s+null$/i, '').trim();

// The tables and views of the connection's database, from
// information_schema. Firebolt has no primary or foreign keys; the columns
// of a table's primary index are shown as its key.
const extractSchema = async (conn) => {
  const excluded = SYSTEM_SCHEMAS.map((name) => `'${name}'`).join(', ');
  try {
    const answer = await runStatement(
      conn,
      `SELECT c.table_schema, c.table_name, t.table_type, c.column_name, c.ordinal_position, c.data_type,
              c.is_nullable, c.numeric_precision, c.numeric_scale, c.is_in_primary_index
         FROM information_schema.columns AS c
         JOIN information_schema.tables AS t
           ON t.table_schema = c.table_schema AND t.table_name = c.table_name
        WHERE c.table_schema NOT IN (${excluded})
        ORDER BY c.table_schema, c.table_name, c.ordinal_position`,
    );
    const tables = new Map();
    ((answer && answer.data) || []).forEach(([schema, table, kind, name, position, type, nullable, precision, scale, inIndex]) => {
      const key = `${schema}.${table}`;
      if (!tables.has(key)) {
        tables.set(key, { name: table, type: /VIEW/i.test(kind || '') ? 'VIEW' : 'TABLE', schema, columns: [], keys: 0 });
      }
      const entry = tables.get(key);
      const isKey = inIndex === true || inIndex === 'YES' || Number(inIndex) === 1;
      if (isKey) entry.keys += 1;
      entry.columns.push({
        name,
        typeName: typeLabel(type),
        ordinalPosition: Number(position),
        primaryKeySequenceId: isKey ? entry.keys : 0,
        columnDisplaySize: 0,
        scale: Number(scale) || 0,
        precision: Number(precision) || 0,
        columnProperties: [],
        autoincrement: false,
        primaryKey: isKey,
        nullable: nullable === true || nullable === 'YES',
        foreignKeys: [],
      });
    });
    return { tables: Array.from(tables.values()).map(({ keys, ...table }) => table) };
  } catch (error) {
    throw new Error(friendly(error, conn));
  }
};

// The databases the login may use, for the form's database picker.
const listDatabases = async (conn) => {
  await validate(conn);
  try {
    const answer = await runStatement(
      { ...conn, database: isCloud(conn) ? '' : DEFAULT_CORE_DATABASE },
      'SELECT catalog_name FROM information_schema.catalogs ORDER BY catalog_name',
    );
    return ((answer && answer.data) || []).map((row) => String(row[0])).filter((name) => name !== 'system');
  } catch (error) {
    throw new Error(friendly(error, conn));
  }
};

// The schemas of the connection's database, for the schema picker.
const listSchemas = async (conn) => {
  await validate(conn);
  try {
    const answer = await runStatement(
      conn,
      `SELECT schema_name FROM information_schema.schemata WHERE schema_name NOT IN (${SYSTEM_SCHEMAS.map((n) => `'${n}'`).join(', ')}) ORDER BY schema_name`,
    );
    return ((answer && answer.data) || []).map((row) => String(row[0]));
  } catch (error) {
    throw new Error(friendly(error, conn));
  }
};

const sameTarget = (a, b) =>
  isCloud(a) === isCloud(b) &&
  (isCloud(a)
    ? accountOf(a) === accountOf(b) && engineOf(a) === engineOf(b)
    : hostOf(a).toLowerCase() === hostOf(b).toLowerCase() && portOf(a) === portOf(b)) &&
  databaseOf(a) === databaseOf(b);

const nameHint = (conn) =>
  (conn.database && conn.database !== DEFAULT_CORE_DATABASE ? conn.database : isCloud(conn) ? accountOf(conn) : conn.host) || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to Firebolt, a cloud data warehouse for analytics (Firebolt Core is its free self-hosted engine). ' +
  'Write PostgreSQL-style SQL: double-quoted identifiers, lower-case folding, LIMIT n OFFSET m. ' +
  'Tables are FACT or DIMENSION tables with a PRIMARY INDEX (the sort order that prunes reads; put its columns in WHERE). ' +
  'There are no primary or foreign key constraints. Use aggregating indexes for repeated GROUP BY queries. ' +
  'Useful functions: DATE_TRUNC, EXTRACT, ARRAY_AGG, ARRAY functions with lambdas (TRANSFORM, FILTER), APPROX_COUNT_DISTINCT, JSON_EXTRACT. ' +
  'Metadata lives in information_schema (tables, columns, indexes, engine_running_queries).';

exports.activate = (api) => {
  // From here on Studio can save, test and query Firebolt connections,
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
      sessions.clear();
    },
    integrations: {
      'rosetta.dbt': dbtSupport,
      'rosetta.rosetta-cli': rosettaSupport,
    },
  });
  // The form's pickers. They answer { ok: true, items } or { ok: false, error }.
  api.ipc.handle('firebolt:list-databases', async (_event, conn) => {
    try {
      return { ok: true, items: await listDatabases(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.ipc.handle('firebolt:list-schemas', async (_event, conn) => {
    try {
      return { ok: true, items: await listSchemas(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('Firebolt connections are available');
};

exports.deactivate = () => {
  sessions.clear();
};

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a SELECT with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// A derived table does not promise the order of an ORDER BY inside it, so
// the cap is put on the query itself instead. A query that already limits
// its rows is left wrapped.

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
  if (['LIMIT', 'OFFSET', 'FETCH'].some((word) => words.includes(word))) return sql;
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
  listSchemas,
  sameTarget,
  nameHint,
  agentHint,
  runStatement,
  splitStatements,
  uniqueNames,
  toCell,
  typeLabel,
  errorText,
  keepBigIntegers,
  studioPaging,
  sessions,
  setTransport: (fake) => {
    transport = fake;
  },
};
