// Main-process half of the Trino extension: how Studio reaches Trino,
// Starburst Enterprise, Starburst Galaxy and Presto.
//
// Every query goes over the engine's own HTTP client protocol (POST
// /v1/statement, then GET each `nextUri` until there is none), with Node's
// built-in http and https modules. There is no driver to bundle, so the
// extension installs as it is.
//
// A saved connection looks like:
//   { type: 'trino', name, server, host, port, https, catalog, schema,
//     authType, username, password, token, role, sessionProperties,
//     verifyTls, caCertPath, schemaFilter }
//
// server is one of:
//   trino                 Trino (open source)
//   starburst-enterprise  Starburst Enterprise (Trino underneath)
//   starburst-galaxy      Starburst Galaxy (Trino underneath, https on 443)
//   presto                Presto (prestodb): X-Presto-* headers
//
// authType is one of:
//   none       no password; the user name is only sent as the session user
//   password   user name and password (HTTP basic, which Trino checks
//              against LDAP, a password file or Galaxy's own accounts)
//   jwt        a JSON Web Token (Authorization: Bearer), kept in `token`
//   oauth      OAuth 2.0 through the browser (Trino's external
//              authentication); not offered for Presto

const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');

const SERVERS = ['trino', 'starburst-enterprise', 'starburst-galaxy', 'presto'];
const AUTH_TYPES = ['none', 'password', 'jwt', 'oauth'];
const SOURCE = 'rosetta-dbt-studio';
const DEFAULT_SCHEMA_EXCLUDES = ['information_schema'];
// How long Studio waits for the browser sign-in of OAuth 2.0.
const OAUTH_TIMEOUT_MS = 5 * 60 * 1000;
// Transient answers of a load balancer in front of the coordinator.
const MAX_RETRIES = 10;

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'trino',
  displayName: 'Trino',
  capabilities: { dbt: true },
  // Trino folds unquoted names to lower case and quotes with "double".
  sql: { rules: { quote: 'double', folding: 'lower', limit: 'limit' } },
  lineageDialect: 'trino',
};

const serverOf = (conn) => (SERVERS.includes(conn.server) ? conn.server : 'trino');
const engineOf = (conn) => (serverOf(conn) === 'presto' ? 'presto' : 'trino');
const authOf = (conn) => {
  const auth = AUTH_TYPES.includes(conn.authType) ? conn.authType : 'none';
  // Presto has no browser sign-in in this extension.
  return auth === 'oauth' && engineOf(conn) === 'presto' ? 'none' : auth;
};
const usesHttps = (conn) => conn.https === true || serverOf(conn) === 'starburst-galaxy';
const defaultPort = (conn) => (usesHttps(conn) ? 443 : 8080);
const portOf = (conn) => Number(conn.port) || defaultPort(conn);
const isTemplated = (value) => typeof value === 'string' && value.includes('{{');
const trimmed = (value) => (value == null ? '' : String(value).trim());

// "query_max_run_time=4h, hive.insert_existing_partitions_behavior=OVERWRITE"
// (also one per line) into [[name, value], ...].
const parseSessionProperties = (text) =>
  trimmed(text)
    .split(/[,\n]/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const at = part.indexOf('=');
      if (at <= 0) throw new Error(`Session property "${part}" must look like name=value`);
      return [part.slice(0, at).trim(), part.slice(at + 1).trim()];
    });

const schemaFilterOf = (conn) =>
  trimmed(conn.schemaFilter)
    .split(/[,\n]/)
    .map((part) => part.trim())
    .filter(Boolean);

// ------------------------------------------------------------------ dbt

// dbt-trino (type `trino`), maintained by Starburst. It serves Trino and
// Starburst. dbt-presto is archived, so a Presto connection has no dbt
// support of its own (README). The v2 (Rust) engine has no Trino adapter.
const DBT_METHOD = { none: 'none', password: 'ldap', jwt: 'jwt', oauth: 'oauth' };

const dbtSupport = {
  adapterType: 'trino',
  adapterPackage: 'dbt-trino',
  toProfileOutput: (conn, refs) => {
    const auth = authOf(conn);
    const output = {
      type: 'trino',
      method: DBT_METHOD[auth],
      host: trimmed(conn.host),
      port: portOf(conn),
      database: trimmed(conn.catalog),
      schema: trimmed(conn.schema),
      http_scheme: usesHttps(conn) ? 'https' : 'http',
    };
    if (auth === 'none' || auth === 'password' || trimmed(conn.username)) {
      output.user = refs.env('user');
    }
    if (auth === 'password') output.password = refs.env('password');
    if (auth === 'jwt') output.jwt_token = refs.env('token');
    // Always set `cert`. Left out, dbt-trino checks its
    // require_certificate_validation flag and prints a warning on every
    // command, which Studio shows as a failed command.
    if (usesHttps(conn) && conn.verifyTls === false) {
      output.cert = false;
      // The user turned verification off, so urllib3's warning about it on
      // every request is noise too.
      output.suppress_cert_warning = true;
    } else if (usesHttps(conn) && trimmed(conn.caCertPath)) {
      output.cert = trimmed(conn.caCertPath);
    } else {
      output.cert = true;
    }
    if (trimmed(conn.role)) output.roles = { system: trimmed(conn.role) };
    const properties = parseSessionProperties(conn.sessionProperties);
    if (properties.length) output.session_properties = Object.fromEntries(properties);
    output.threads = 4;
    return output;
  },
  // For a dbt project that is cloned or imported: the connection settings
  // of its profiles.yml. Secrets are asked for.
  fromProfileOutput: (output) => {
    const method = String(output.method || 'none').toLowerCase();
    let authType = 'none';
    if (method === 'ldap') authType = 'password';
    else if (method === 'jwt') authType = 'jwt';
    else if (method === 'oauth' || method === 'oauth_console') authType = 'oauth';
    const host = String(output.host || '');
    const secure =
      String(output.http_scheme || '').toLowerCase() === 'https' ||
      ['ldap', 'jwt', 'kerberos', 'oauth', 'oauth_console'].includes(method) ||
      Number(output.port) === 443;
    const result = {
      server: /\.galaxy\.starburst\.io$|\.galaxy-dev\.io$/i.test(host) ? 'starburst-galaxy' : 'trino',
      host,
      https: secure,
      port: Number(output.port) || (secure ? 443 : 8080),
      // dbt-trino reads `database`; its OAuth examples write `catalog`.
      catalog: output.database || output.catalog || '',
      schema: output.schema || '',
      authType,
      verifyTls: output.cert !== false && String(output.cert).toLowerCase() !== 'false',
    };
    if (typeof output.cert === 'string' && !/^(true|false)$/i.test(output.cert)) {
      result.caCertPath = output.cert;
    }
    if (output.user && !isTemplated(output.user)) result.username = output.user;
    if (output.roles && output.roles.system) result.role = String(output.roles.system);
    if (output.session_properties && typeof output.session_properties === 'object') {
      result.sessionProperties = Object.entries(output.session_properties)
        .map(([name, value]) => `${name}=${value}`)
        .join(', ');
    }
    return result;
  },
};

// ------------------------------------------------------------- Rosetta

// The Trino JDBC driver (Maven io.trino:trino-jdbc), or Presto's
// (com.facebook.presto:presto-jdbc). The user name and password are not in
// the URL: Studio writes them to main.conf as `${db-user-<name>}` and
// `${db-password-<name>}`. A JWT goes in as `${db-token-<name>}`.
const rosettaSupport = {
  toJdbcUrl: (conn, refs) => {
    const engine = engineOf(conn);
    const auth = authOf(conn);
    let url = `jdbc:${engine}://${trimmed(conn.host)}:${portOf(conn)}`;
    if (trimmed(conn.catalog)) {
      url += `/${trimmed(conn.catalog)}`;
      if (trimmed(conn.schema)) url += `/${trimmed(conn.schema)}`;
    }
    const params = [];
    if (usesHttps(conn)) {
      params.push('SSL=true');
      if (engine === 'trino' && conn.verifyTls === false) params.push('SSLVerification=NONE');
      if (conn.verifyTls !== false && trimmed(conn.caCertPath)) {
        params.push(`SSLTrustStorePath=${trimmed(conn.caCertPath)}`);
      }
    }
    if (auth === 'jwt') params.push(`accessToken=${refs && refs.ref ? refs.ref('token') : ''}`);
    if (auth === 'oauth') params.push('externalAuthentication=true');
    if (engine === 'trino') {
      if (trimmed(conn.role)) params.push(`roles=system:${trimmed(conn.role)}`);
      const properties = parseSessionProperties(conn.sessionProperties);
      if (properties.length) {
        params.push(`sessionProperties=${properties.map(([k, v]) => `${k}:${v}`).join(';')}`);
      }
      params.push(`source=${SOURCE}`);
    }
    return params.length ? `${url}?${params.join('&')}` : url;
  },
};

// ------------------------------------------------------------ the client

// Kept by tests to stand in for the browser and the clock.
const hooks = {
  openBrowser: (url) => {
    // Studio's main process runs in Electron; open the sign-in page in the
    // user's own browser.
    // eslint-disable-next-line global-require
    const { shell } = require('electron');
    return shell.openExternal(url);
  },
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  oauthTimeoutMs: OAUTH_TIMEOUT_MS,
};

// OAuth 2.0 tokens of this Studio session, by server and user. Never
// written to disk.
const oauthTokens = new Map();
const oauthKey = (conn) =>
  `${engineOf(conn)}|${trimmed(conn.host).toLowerCase()}|${portOf(conn)}|${trimmed(conn.username)}`;

const baseUrl = (conn) => `${usesHttps(conn) ? 'https' : 'http'}://${trimmed(conn.host)}:${portOf(conn)}`;

// JSON.parse that keeps BIGINT and DECIMAL-like integers past 2^53 as text
// instead of rounding them (Node 21+ hands the reviver the source text).
const parseJson = (text) =>
  JSON.parse(text, (_key, value, context) => {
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
  });

const tlsOptions = (conn) => {
  if (!usesHttps(conn)) return {};
  const options = { rejectUnauthorized: conn.verifyTls !== false };
  if (conn.verifyTls !== false && trimmed(conn.caCertPath)) {
    try {
      options.ca = fs.readFileSync(trimmed(conn.caCertPath));
    } catch (error) {
      throw new Error(`Cannot read the CA certificate file ${trimmed(conn.caCertPath)}: ${error.message}`);
    }
  }
  return options;
};

// One HTTP exchange. Resolves with { status, headers, body }.
const exchange = (conn, method, url, headers, body, signal) =>
  new Promise((resolve, reject) => {
    let target;
    try {
      target = new URL(url);
    } catch {
      reject(new Error(`The server sent an address that is not valid: ${url}`));
      return;
    }
    if (target.protocol !== 'http:' && target.protocol !== 'https:') {
      reject(new Error(`The server sent an address that is not http or https: ${url}`));
      return;
    }
    if (signal && signal.aborted) {
      reject(Object.assign(new Error('Query cancelled'), { cancelled: true }));
      return;
    }
    const transport = target.protocol === 'https:' ? https : http;
    const request = transport.request(
      target,
      {
        method,
        headers: body == null ? headers : { ...headers, 'Content-Length': Buffer.byteLength(body) },
        ...(target.protocol === 'https:' ? tlsOptions(conn) : {}),
        timeout: 120000,
      },
      (response) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () =>
          resolve({
            status: response.statusCode,
            headers: response.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          }),
        );
        response.on('error', reject);
      },
    );
    const onAbort = () => request.destroy(Object.assign(new Error('Query cancelled'), { cancelled: true }));
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    request.on('timeout', () => request.destroy(new Error('The server did not answer for 2 minutes')));
    request.on('error', (error) => {
      if (signal) signal.removeEventListener('abort', onAbort);
      reject(error);
    });
    request.on('close', () => {
      if (signal) signal.removeEventListener('abort', onAbort);
    });
    if (body != null) request.write(body);
    request.end();
  });

// The headers of the first request of a statement.
const statementHeaders = (conn, session) => {
  const p = engineOf(conn) === 'presto' ? 'X-Presto-' : 'X-Trino-';
  const headers = {
    [`${p}Source`]: SOURCE,
    [`${p}Client-Info`]: 'Rosetta DBT Studio (dbt-studio.trino extension)',
    'Content-Type': 'text/plain; charset=utf-8',
    Accept: 'application/json',
    'User-Agent': 'rosetta-dbt-studio-trino/0.1.0',
  };
  const user = trimmed(conn.username);
  if (user) headers[`${p}User`] = user;
  if (session.catalog) headers[`${p}Catalog`] = session.catalog;
  if (session.schema) headers[`${p}Schema`] = session.schema;
  if (trimmed(conn.role)) headers[`${p}Role`] = `system=ROLE{${trimmed(conn.role)}}`;
  const properties = parseSessionProperties(conn.sessionProperties);
  if (properties.length) {
    headers[`${p}Session`] = properties
      .map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
      .join(',');
  }
  return headers;
};

const authHeader = (conn) => {
  const auth = authOf(conn);
  if (auth === 'password') {
    const pair = `${trimmed(conn.username)}:${conn.password == null ? '' : conn.password}`;
    return `Basic ${Buffer.from(pair, 'utf8').toString('base64')}`;
  }
  if (auth === 'jwt') return `Bearer ${trimmed(conn.token)}`;
  if (auth === 'oauth') {
    const token = oauthTokens.get(oauthKey(conn));
    return token ? `Bearer ${token}` : null;
  }
  return null;
};

// WWW-Authenticate: Bearer x_redirect_server="...", x_token_server="..."
const parseAuthenticate = (value) => {
  const text = Array.isArray(value) ? value.join(', ') : String(value || '');
  const field = (name) => {
    const match = new RegExp(`${name}="([^"]*)"`, 'i').exec(text);
    return match ? match[1] : null;
  };
  return { redirect: field('x_redirect_server'), token: field('x_token_server') };
};

const isWebAddress = (value) => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
};

// Trino's external authentication: open the sign-in page, then ask the
// token server until it hands over the token.
const signInWithBrowser = async (conn, challenge, signal) => {
  if (!challenge.token || !isWebAddress(challenge.token)) {
    throw new Error(
      'The server asked for a sign-in but did not offer OAuth 2.0. Check that OAuth 2.0 is switched on for this cluster, or pick another sign-in method.',
    );
  }
  if (challenge.redirect) {
    if (!isWebAddress(challenge.redirect)) {
      throw new Error('The server sent a sign-in page address that is not http or https');
    }
    await hooks.openBrowser(challenge.redirect);
  }
  const deadline = Date.now() + hooks.oauthTimeoutMs;
  let next = challenge.token;
  while (Date.now() < deadline) {
    // eslint-disable-next-line no-await-in-loop
    const answer = await exchange(conn, 'GET', next, { Accept: 'application/json' }, null, signal);
    if (answer.status === 200) {
      const result = parseJson(answer.body || '{}');
      if (result.token) {
        oauthTokens.set(oauthKey(conn), result.token);
        return;
      }
      if (result.error) throw new Error(`OAuth 2.0 sign-in failed: ${result.error}`);
      if (result.nextUri) {
        next = new URL(result.nextUri, next).toString();
        // Trino holds this request open while it waits; a short pause in
        // case a proxy answers at once.
        // eslint-disable-next-line no-await-in-loop
        await hooks.sleep(200);
        continue;
      }
    } else if (answer.status !== 202 && answer.status !== 503) {
      throw new Error(`OAuth 2.0 sign-in failed: the token server answered ${answer.status}`);
    }
    // eslint-disable-next-line no-await-in-loop
    await hooks.sleep(1000);
  }
  throw new Error('The OAuth 2.0 sign-in in the browser was not finished in time');
};

const messageOfError = (error) => {
  if (!error) return 'The query failed';
  let text = error.message || error.errorName || 'The query failed';
  const location = error.errorLocation;
  if (location && location.lineNumber) {
    text += ` (line ${location.lineNumber}, column ${location.columnNumber})`;
  }
  return text;
};

// Sends one request of the protocol, with the retries the protocol asks
// for and the sign-in steps. Resolves with the parsed QueryResults.
const call = async (conn, method, url, headers, body, signal) => {
  let attempt = 0;
  let signedIn = false;
  for (;;) {
    const auth = authHeader(conn);
    const sent = auth ? { ...headers, Authorization: auth } : headers;
    // eslint-disable-next-line no-await-in-loop
    const answer = await exchange(conn, method, url, sent, body, signal);
    if (answer.status === 200) {
      try {
        return { results: answer.body.trim() ? parseJson(answer.body) : {}, headers: answer.headers };
      } catch {
        throw new Error(`The server did not answer with JSON: ${answer.body.slice(0, 200)}`);
      }
    }
    if (answer.status === 401) {
      if (authOf(conn) === 'oauth' && !signedIn) {
        oauthTokens.delete(oauthKey(conn));
        // eslint-disable-next-line no-await-in-loop
        await signInWithBrowser(conn, parseAuthenticate(answer.headers['www-authenticate']), signal);
        signedIn = true;
        continue;
      }
      const detail = answer.body.trim() ? `: ${answer.body.trim().slice(0, 300)}` : '';
      throw new Error(`The server refused the sign-in (401)${detail}`);
    }
    if ([429, 502, 503, 504].includes(answer.status) && attempt < MAX_RETRIES) {
      attempt += 1;
      const after = Number(answer.headers['retry-after']);
      // eslint-disable-next-line no-await-in-loop
      await hooks.sleep(answer.status === 429 && after > 0 ? after * 1000 : 100 * attempt);
      continue;
    }
    const text = answer.body.trim();
    throw new Error(text ? `${text.slice(0, 500)} (HTTP ${answer.status})` : `The server answered HTTP ${answer.status}`);
  }
};

const stripStatement = (sql) => String(sql || '').trim().replace(/(;\s*)+$/, '').trim();

// Runs one statement to the end. Resolves with
// { columns, rows, updateType, updateCount }.
const runStatement = async (conn, sql, options = {}) => {
  const { signal, onCancelable } = options;
  const statement = stripStatement(sql);
  if (!statement) throw new Error('There is no statement to run');
  const session = {
    catalog: options.catalog === undefined ? trimmed(conn.catalog) : options.catalog,
    schema: options.schema === undefined ? trimmed(conn.schema) : options.schema,
  };
  const headers = statementHeaders(conn, session);
  let nextUri = null;
  let cancelled = false;
  const cancelOnServer = () => {
    cancelled = true;
    if (nextUri) {
      const auth = authHeader(conn);
      exchange(conn, 'DELETE', nextUri, auth ? { Authorization: auth } : {}, null).catch(() => {});
    }
  };
  if (onCancelable) onCancelable(cancelOnServer);

  let { results } = await call(conn, 'POST', `${baseUrl(conn)}/v1/statement`, headers, statement, signal);
  let columns = null;
  const rows = [];
  let updateType = null;
  let updateCount = null;
  for (;;) {
    if (results.error) throw new Error(messageOfError(results.error));
    if (results.columns && !columns) columns = results.columns;
    if (Array.isArray(results.data)) rows.push(...results.data);
    if (results.updateType) updateType = results.updateType;
    if (results.updateCount != null) updateCount = results.updateCount;
    if (!results.nextUri) break;
    nextUri = new URL(results.nextUri, baseUrl(conn)).toString();
    if (cancelled || (signal && signal.aborted)) {
      cancelOnServer();
      throw Object.assign(new Error('Query cancelled'), { cancelled: true });
    }
    // Only the authorization goes with the next requests: the session is
    // the query's already.
    // eslint-disable-next-line no-await-in-loop
    ({ results } = await call(conn, 'GET', nextUri, { Accept: 'application/json' }, null, signal));
  }
  return { columns: columns || [], rows, updateType, updateCount };
};

// Unnamed columns come back as _col0 already; repeated names get _2, _3.
const uniqueNames = (columns) => {
  const seen = new Map();
  return columns.map((column) => {
    const base = column.name || 'column';
    const count = (seen.get(base) || 0) + 1;
    seen.set(base, count);
    return count === 1 ? base : `${base}_${count}`;
  });
};

// ARRAY, MAP, ROW and JSON come as JSON values: shown as their JSON text.
const displayValue = (value) => (value !== null && typeof value === 'object' ? JSON.stringify(value) : value);

// --------------------------------------------------- Studio's connection

const validate = async (conn) => {
  if (!trimmed(conn.host)) throw new Error('Host is required');
  if (/^[a-z]+:\/\//i.test(trimmed(conn.host)) || trimmed(conn.host).includes('/')) {
    throw new Error('Enter the host name only, without http:// or a path');
  }
  if (conn.port && !Number.isInteger(Number(conn.port))) throw new Error('Port must be a number');
  if (!trimmed(conn.catalog)) throw new Error('Catalog is required');
  const auth = authOf(conn);
  if ((auth === 'none' || auth === 'password') && !trimmed(conn.username)) {
    throw new Error('Username is required');
  }
  if (auth === 'jwt' && !trimmed(conn.token)) throw new Error('The token (JWT) is required');
  if (auth !== 'none' && !usesHttps(conn)) {
    throw new Error('Signing in with a password, a token or OAuth 2.0 needs HTTPS: switch on "Use HTTPS"');
  }
  parseSessionProperties(conn.sessionProperties);
};

const test = async (conn) => {
  await validate(conn);
  const { rows } = await runStatement(conn, 'SELECT 1');
  return Number(rows[0] && rows[0][0]) === 1;
};

const query = async (conn, studioSql, ctx) => {
  const sql = studioPaging(studioSql);
  const controller = new AbortController();
  // Lets the Stop button cancel the statement, on the server too.
  let cancelOnServer = null;
  if (ctx && ctx.onCancelable) {
    ctx.onCancelable(() => {
      if (cancelOnServer) cancelOnServer();
      controller.abort();
    });
  }
  try {
    const result = await runStatement(conn, sql, {
      signal: controller.signal,
      onCancelable: (fn) => {
        cancelOnServer = fn;
      },
    });
    const names = uniqueNames(result.columns);
    const data = result.rows.map((row) =>
      Object.fromEntries(names.map((name, index) => [name, displayValue(row[index])])),
    );
    return {
      success: true,
      data,
      fields: names.map((name, index) => ({
        name,
        type: -1,
        dataTypeName: result.columns[index] && result.columns[index].type,
      })),
      rowCount: names.length ? data.length : result.updateCount || 0,
    };
  } catch (error) {
    return {
      success: false,
      error: controller.signal.aborted || (error && error.cancelled) ? 'Query cancelled' : (error && error.message) || String(error),
    };
  }
};

const quoteIdent = (name) => `"${String(name).replace(/"/g, '""')}"`;
const quoteText = (text) => `'${String(text).replace(/'/g, "''")}'`;

// The tables, views and columns of the connection's catalog, for the Data
// tree and for completions, grouped by schema. A catalog can be large (a
// Hive metastore with thousands of tables): `schemaFilter` limits it.
const extractSchema = async (conn) => {
  const catalog = trimmed(conn.catalog);
  if (!catalog) return { tables: [] };
  const only = schemaFilterOf(conn);
  const where = only.length
    ? `table_schema IN (${only.map(quoteText).join(', ')})`
    : `table_schema NOT IN (${DEFAULT_SCHEMA_EXCLUDES.map(quoteText).join(', ')})`;
  const info = `${quoteIdent(catalog)}.information_schema`;
  const tablesResult = await runStatement(
    conn,
    `SELECT table_schema, table_name, table_type FROM ${info}.tables WHERE ${where} ORDER BY table_schema, table_name`,
  );
  const columnsResult = await runStatement(
    conn,
    `SELECT table_schema, table_name, column_name, data_type, ordinal_position, is_nullable FROM ${info}.columns WHERE ${where} ORDER BY table_schema, table_name, ordinal_position`,
  );
  const tables = new Map();
  tablesResult.rows.forEach(([schema, name, type]) => {
    tables.set(`${schema}.${name}`, {
      name,
      type: /VIEW/i.test(String(type)) ? 'VIEW' : 'TABLE',
      schema,
      columns: [],
    });
  });
  columnsResult.rows.forEach(([schema, table, name, type, position, nullable]) => {
    const key = `${schema}.${table}`;
    if (!tables.has(key)) tables.set(key, { name: table, type: 'TABLE', schema, columns: [] });
    tables.get(key).columns.push({
      name,
      typeName: type,
      ordinalPosition: Number(position),
      primaryKeySequenceId: 0,
      columnDisplaySize: 0,
      scale: 0,
      precision: 0,
      columnProperties: [],
      autoincrement: false,
      primaryKey: false,
      nullable: String(nullable).toUpperCase() !== 'NO',
      foreignKeys: [],
    });
  });
  return { tables: Array.from(tables.values()) };
};

// For the catalog and schema pickers of the form.
const listCatalogs = async (conn) => {
  const { rows } = await runStatement(conn, 'SHOW CATALOGS', { catalog: '', schema: '' });
  return rows.map((row) => String(row[0])).sort();
};

const listSchemas = async (conn, catalog) => {
  const name = trimmed(catalog || conn.catalog);
  if (!name) throw new Error('Pick a catalog first');
  const { rows } = await runStatement(conn, `SHOW SCHEMAS FROM ${quoteIdent(name)}`, { catalog: '', schema: '' });
  return rows.map((row) => String(row[0])).sort();
};

const sameTarget = (a, b) =>
  trimmed(a.host).toLowerCase() === trimmed(b.host).toLowerCase() &&
  portOf(a) === portOf(b) &&
  trimmed(a.catalog) === trimmed(b.catalog);

const nameHint = (conn) => trimmed(conn.catalog) || trimmed(conn.host) || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to Trino (or Starburst / Presto, which share its SQL). ' +
  'Tables are named catalog.schema.table; the connection has a default catalog and schema, so ' +
  'schema.table works inside it. Quote identifiers with double quotes; unquoted names are lower case. ' +
  'Limit rows with `LIMIT n` or `OFFSET m LIMIT n`. Do not end a statement with a semicolon, and run ' +
  'one statement at a time. Use Trino functions: date_trunc, date_add, date_diff, current_date, ' +
  'from_iso8601_timestamp, format_datetime, try_cast, coalesce, approx_distinct, approx_percentile, ' +
  'array_agg, map_agg, element_at, cardinality, UNNEST, regexp_like, json_extract_scalar. Strings ' +
  'concatenate with || or concat. SHOW CATALOGS, SHOW SCHEMAS FROM c, SHOW TABLES FROM c.s and ' +
  'DESCRIBE c.s.t list objects. Whether CREATE, INSERT or DELETE work depends on the catalog\'s connector.';

exports.activate = (api) => {
  // From here on Studio can save, test and query Trino connections, show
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
    dispose: () => oauthTokens.clear(),
    // What the database declares for other extensions, by extension id.
    integrations: {
      'rosetta.dbt': dbtSupport,
      'rosetta.rosetta-cli': rosettaSupport,
    },
  });

  // The catalog and schema pickers of the form. They answer
  // { ok: true, items } or { ok: false, error }.
  const answer = (work) => async (_event, ...args) => {
    try {
      return { ok: true, items: await work(...args) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  };
  api.ipc.handle('trino:list-catalogs', answer((conn) => listCatalogs(conn || {})));
  api.ipc.handle('trino:list-schemas', answer((conn, catalog) => listSchemas(conn || {}, catalog)));

  api.log.info('Trino connections are available');
};

exports.deactivate = () => oauthTokens.clear();

// For the extension's own tests.
exports.internals = {
  studioPaging,
  descriptor,
  dbtSupport,
  rosettaSupport,
  validate,
  test,
  query,
  extractSchema,
  listCatalogs,
  listSchemas,
  runStatement,
  sameTarget,
  parseSessionProperties,
  parseJson,
  parseAuthenticate,
  uniqueNames,
  stripStatement,
  hooks,
  oauthTokens,
};

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a SELECT with ANSI-style wrappers:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
//   SELECT * FROM (<query>) AS subquery [ORDER BY ...] LIMIT <n> OFFSET <m>
// Studio has no hook for a database to give its own form, so the query
// function rewrites these two (and only these two) into this database's SQL.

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
    } else if (c === "'" || c === '"' || c === '`' || c === '[') {
      const close = c === '[' ? ']' : c;
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === close) {
          if (close !== ']' && sql[j + 1] === close) {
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
      while (j < sql.length && /[A-Za-z0-9_$#@]/.test(sql[j])) j += 1;
      if (depth === 0) words.push(sql.slice(i, j).toUpperCase());
      i = j;
    } else {
      i += 1;
    }
  }
  return words;
}

function clausesOf(body) {
  const words = topLevelWords(body);
  const has = (w) => words.includes(w);
  const orderBy = words.some((w, k) => w === 'ORDER' && words[k + 1] === 'BY');
  return {
    first: words[0] || '',
    orderBy,
    paging: has('LIMIT') || has('OFFSET') || has('FETCH') || has('TOP') || has('SAMPLE'),
  };
}

const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;
const PAGED_WRAPPER = /^SELECT \* FROM \(([\s\S]*)\) AS subquery( ORDER BY [\s\S]+)? LIMIT (\d+) OFFSET (\d+)$/;

// Trino drops an ORDER BY inside a subquery that has no LIMIT, so the
// wrapper would lose the user's sort: put the LIMIT on the query itself.
// Trino also wants OFFSET before LIMIT.
function studioPaging(sql) {
  if (typeof sql !== 'string') return sql;
  const cap = ROW_CAP_WRAPPER.exec(sql);
  if (cap) {
    const [, body, n] = cap;
    if (clausesOf(body).paging) return sql;
    return `${body}\nLIMIT ${n}`;
  }
  const paged = PAGED_WRAPPER.exec(sql);
  if (paged) {
    const [, base, orderBy, n, m] = paged;
    return `SELECT * FROM (${base}) AS subquery${orderBy || ''} OFFSET ${m} LIMIT ${n}`;
  }
  return sql;
}
