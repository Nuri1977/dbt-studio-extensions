// Main-process half of the Supabase extension: how Studio reaches the
// PostgreSQL database behind a Supabase project (the hosted service, a
// self-hosted Supabase stack, or the `supabase/postgres` Docker image).
//
// A Supabase project is PostgreSQL 15 or 17 with Supabase's roles (anon,
// authenticated, service_role ...), schemas (auth, storage, realtime,
// graphql, vault ...) and extensions. It is reached three ways:
//   direct            db.<ref>.supabase.co:5432, user postgres
//   session pooler    aws-0-<region>.pooler.supabase.com:5432, user postgres.<ref>
//   transaction pooler  the same host, port 6543, user postgres.<ref>
// The poolers (Supavisor) share one host per region, so the project is
// named by the user. In transaction mode a server connection is lent for one
// transaction only: session state (SET, prepared statements, temp tables)
// does not stay, so the extension keeps nothing on the session there.
//
// Queries go through node-postgres (`pg`), a pure-JavaScript driver bundled
// into vendor/pg.js; the extension has no native parts. `.build/` holds what
// rebuilds that file.
//
// A saved connection looks like:
//   { type: 'supabase', name, host, port, database, schema, username,
//     password, sslmode, mode, showSystemSchemas }

const net = require('node:net');
const tls = require('node:tls');

const DIRECT_PORT = 5432;
const TRANSACTION_PORT = 6543;
const DEFAULT_DATABASE = 'postgres';
const DEFAULT_SCHEMA = 'public';
const DEFAULT_USER = 'postgres';
const SSL_MODES = ['disable', 'require', 'verify-ca', 'verify-full'];
const MODES = ['direct', 'session', 'transaction'];
const CLIENT_IDLE_MS = 5 * 60 * 1000;
// How long Stop waits, in transaction mode, for the pooler to pass the
// cancel on before the connection is closed instead.
let transactionStopGraceMs = 5000;

// PostgreSQL's own schemas: never shown.
const PG_SCHEMAS = ['pg_catalog', 'information_schema', 'pg_toast'];
// Schemas Supabase's services and extensions keep for themselves. Hidden in
// the Data tree and the schema picker unless "Show Supabase system schemas"
// is on.
const SUPABASE_SCHEMAS = [
  'auth',
  'storage',
  'realtime',
  '_realtime',
  'graphql',
  'graphql_public',
  'extensions',
  'vault',
  'pgsodium',
  'pgsodium_masks',
  'supabase_functions',
  'supabase_migrations',
  'net',
  'cron',
  'pgbouncer',
  'pgmq',
  'pgtle',
  'repack',
  '_analytics',
  '_supavisor',
  'supabase_admin',
];

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'supabase',
  displayName: 'Supabase',
  aliases: ['supabase-postgres', 'supavisor'],
  capabilities: { dbt: true },
  sql: { rules: { quote: 'double', folding: 'lower', limit: 'limit' } },
  lineageDialect: 'postgres',
};

const hostOf = (conn) => String(conn.host || '').trim();
const isSupabaseHost = (host) => /(^|\.)supabase\.(co|com)$/i.test(String(host || '').trim());
const isPoolerHost = (host) => /(^|\.)pooler\.supabase\.com$/i.test(String(host || '').trim());
const directRefOf = (host) => {
  const match = /^db\.([a-z0-9]+)\.supabase\.co$/i.exec(String(host || '').trim());
  return match ? match[1].toLowerCase() : null;
};
// The project ref: from postgres.<ref> (pooler) or db.<ref>.supabase.co.
const projectRefOf = (conn) => {
  const user = String(conn.username || '').trim();
  const dot = user.lastIndexOf('.');
  if (dot > 0 && /^[a-z0-9]{10,40}$/i.test(user.slice(dot + 1))) return user.slice(dot + 1).toLowerCase();
  return directRefOf(hostOf(conn));
};

// The mode as saved, or guessed from the host and port.
const modeOf = (conn) => {
  if (MODES.includes(conn.mode)) return conn.mode;
  if (Number(conn.port) === TRANSACTION_PORT) return 'transaction';
  return isPoolerHost(hostOf(conn)) ? 'session' : 'direct';
};
const defaultPortFor = (mode) => (mode === 'transaction' ? TRANSACTION_PORT : DIRECT_PORT);
const portOf = (conn) => Number(conn.port) || defaultPortFor(modeOf(conn));
// Supabase's hosts take TLS only; a local stack has none.
const defaultSslModeFor = (host) => (isSupabaseHost(host) ? 'require' : 'disable');
const sslModeOf = (conn) => (SSL_MODES.includes(conn.sslmode) ? conn.sslmode : defaultSslModeFor(hostOf(conn)));
const databaseOf = (conn) => String(conn.database || '').trim() || DEFAULT_DATABASE;
const schemaOf = (conn) => String(conn.schema || '').trim() || DEFAULT_SCHEMA;
const showSystemOf = (conn) => conn.showSystemSchemas === true || conn.showSystemSchemas === 'true';
const isTemplated = (value) => typeof value === 'string' && value.includes('{{');
const quoteIdent = (name) => `"${String(name).replace(/"/g, '""')}"`;

// The search path: the connection's schema, then public, then extensions,
// where Supabase installs extensions (uuid_generate_v4, pgcrypto ...), as in
// Supabase's own default ("$user", public, extensions).
const searchPathOf = (conn) => {
  const schema = schemaOf(conn);
  const names = schema === DEFAULT_SCHEMA ? [DEFAULT_SCHEMA, 'extensions'] : [schema, DEFAULT_SCHEMA, 'extensions'];
  return names;
};

// ------------------------------------------------- connection strings

const PLACEHOLDER = /^\[.*\]$|^<.*>$|^YOUR[-_]PASSWORD$/i;

const decode = (text) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

// The fields of a pasted connection string, as Supabase's Connect dialog
// shows them: a URI (postgresql://postgres.<ref>:[YOUR-PASSWORD]@aws-0-...
// pooler.supabase.com:6543/postgres), keyword=value pairs
// (host=... port=... user=... dbname=...), or a psql command line
// (psql -h ... -p ... -d ... -U ...). A placeholder password is left out.
// Returns null when the text is none of these.
const parseConnectionString = (input) => {
  const text = String(input || '').trim();
  if (!text) return null;
  let fields = null;
  const uri = /^postgres(?:ql)?:\/\//i.exec(text);
  if (uri) {
    let rest = text.slice(uri[0].length);
    let query = '';
    const at = rest.lastIndexOf('@');
    let auth = '';
    if (at >= 0) {
      auth = rest.slice(0, at);
      rest = rest.slice(at + 1);
    }
    const q = rest.indexOf('?');
    if (q >= 0) {
      query = rest.slice(q + 1);
      rest = rest.slice(0, q);
    }
    const slash = rest.indexOf('/');
    const hostPort = slash >= 0 ? rest.slice(0, slash) : rest;
    const database = slash >= 0 ? decode(rest.slice(slash + 1)) : '';
    const portMatch = /^(.*):(\d+)$/.exec(hostPort);
    fields = {
      host: decode(portMatch ? portMatch[1] : hostPort).replace(/^\[(.*)\]$/, '$1'),
      port: portMatch ? portMatch[2] : '',
      database,
    };
    if (auth) {
      const colon = auth.indexOf(':');
      fields.username = decode(colon >= 0 ? auth.slice(0, colon) : auth);
      if (colon >= 0) fields.password = decode(auth.slice(colon + 1));
    }
    query.split('&').forEach((pair) => {
      const [key, value = ''] = pair.split('=');
      if (key === 'sslmode') fields.sslmode = decode(value);
      if (key === 'user' && !fields.username) fields.username = decode(value);
      if (key === 'options') {
        const path = /search_path=([^\s]+)/.exec(decode(value));
        if (path) fields.schema = path[1].split(',')[0];
      }
    });
  } else if (/^psql\s/i.test(text)) {
    fields = {};
    const flags = { '-h': 'host', '--host': 'host', '-p': 'port', '--port': 'port', '-d': 'database', '--dbname': 'database', '-U': 'username', '--username': 'username' };
    const words = text.split(/\s+/).slice(1);
    for (let i = 0; i < words.length; i += 1) {
      const [flag, inline] = words[i].split('=');
      const key = flags[flag];
      if (!key) continue;
      const value = inline !== undefined ? inline : words[i + 1];
      if (inline === undefined) i += 1;
      if (value !== undefined) fields[key] = value.replace(/^["']|["']$/g, '');
    }
    if (!fields.host) return null;
  } else if (/(^|\s)host\s*=/.test(text)) {
    fields = {};
    const keys = { host: 'host', port: 'port', user: 'username', password: 'password', dbname: 'database', sslmode: 'sslmode' };
    const pattern = /(\w+)\s*=\s*('(?:[^'\\]|\\.)*'|\S+)/g;
    let match;
    while ((match = pattern.exec(text))) {
      const key = keys[match[1]];
      if (key) fields[key] = match[2].replace(/^'(.*)'$/, '$1').replace(/\\(.)/g, '$1');
    }
  } else {
    return null;
  }
  if (!fields.host) return null;
  const result = { host: fields.host.trim() };
  if (fields.port) result.port = Number(fields.port);
  if (fields.username) result.username = fields.username;
  if (fields.password !== undefined && fields.password !== '' && !PLACEHOLDER.test(fields.password)) {
    result.password = fields.password;
  }
  result.database = fields.database || DEFAULT_DATABASE;
  if (fields.schema) result.schema = fields.schema;
  result.mode = modeOf({ host: result.host, port: result.port });
  if (!result.port) result.port = defaultPortFor(result.mode);
  result.sslmode = SSL_MODES.includes(fields.sslmode) ? fields.sslmode : defaultSslModeFor(result.host);
  const ref = projectRefOf(result);
  if (ref) result.projectRef = ref;
  return result;
};

// ------------------------------------------------------------------ dbt

// Studio sets db-password-<name> only when a password is stored, and dbt
// stops on an env_var that is not set, so the password reference gets an
// empty default: {{ env_var("db-password-x", "") }}.
const withEmptyDefault = (ref) =>
  typeof ref === 'string' ? ref.replace(/^\{\{\s*env_var\((["'])([^"']+)\1\)\s*\}\}$/, '{{ env_var("$2", "") }}') : ref;

// The port dbt uses. dbt keeps a session for a whole run (its transactions,
// temp relations, search path), so a connection in transaction-pooler mode
// on Supabase's port 6543 gives dbt port 5432 of the same host instead: the
// session pooler on a pooler host, the direct connection on
// db.<ref>.supabase.co (whose 6543 is the dedicated pooler). Any other port
// (a self-hosted pooler) is kept, and the README says to point dbt at a
// session port there.
const dbtPortOf = (conn) => (modeOf(conn) === 'transaction' && portOf(conn) === TRANSACTION_PORT ? DIRECT_PORT : portOf(conn));

// dbt runs through the PostgreSQL adapter `dbt-postgres` (type `postgres`):
// a Supabase database is PostgreSQL, and there is no separate adapter.
const dbtSupport = {
  adapterType: 'postgres',
  adapterPackage: 'dbt-postgres',
  toProfileOutput: (conn, refs) => ({
    type: 'postgres',
    host: hostOf(conn),
    port: dbtPortOf(conn),
    user: refs.env('user'),
    pass: withEmptyDefault(refs.env('password')),
    dbname: databaseOf(conn),
    schema: schemaOf(conn),
    sslmode: sslModeOf(conn),
    threads: 4,
  }),
  // For a dbt project that is cloned or imported: the connection settings
  // of its profiles.yml. Secrets are asked for.
  fromProfileOutput: (output) => {
    const user = output.user || output.username;
    const result = {
      host: output.host,
      port: Number(output.port) || DIRECT_PORT,
      database: output.dbname || output.database || DEFAULT_DATABASE,
      schema: output.schema || DEFAULT_SCHEMA,
    };
    if (user && !isTemplated(user)) result.username = user;
    result.mode = modeOf(result);
    result.sslmode = SSL_MODES.includes(output.sslmode) ? output.sslmode : defaultSslModeFor(output.host);
    return result;
  },
};

// ------------------------------------------------------------- Rosetta

// The PostgreSQL JDBC driver (org.postgresql). In transaction-pooler mode
// prepareThreshold=0 keeps it from naming server-side prepared statements,
// which the pooler does not keep between transactions. The user name and
// password are not in the URL: Studio writes them to main.conf as
// `${db-user-<name>}` and `${db-password-<name>}`.
const rosettaSupport = {
  toJdbcUrl: (conn) => {
    const properties = [`sslmode=${sslModeOf(conn)}`];
    if (conn.schema) properties.push(`currentSchema=${encodeURIComponent(schemaOf(conn))}`);
    if (modeOf(conn) === 'transaction') properties.push('prepareThreshold=0');
    return `jdbc:postgresql://${hostOf(conn)}:${portOf(conn)}/${encodeURIComponent(databaseOf(conn))}?${properties.join('&')}`;
  },
};

// ------------------------------------------------------------ the driver

let driver = null;
const loadDriver = () => {
  if (!driver) driver = require('./vendor/pg.js');
  return driver;
};

const sslOf = (conn) => {
  const mode = sslModeOf(conn);
  if (mode === 'disable') return false;
  // require: encrypted, certificate not checked (as libpq).
  if (mode === 'require') return { rejectUnauthorized: false };
  // verify-ca checks the chain; verify-full also the host name.
  if (mode === 'verify-ca') return { rejectUnauthorized: true, checkServerIdentity: () => undefined };
  return { rejectUnauthorized: true };
};

// The pg client settings of a saved connection. Only a direct connection
// sets the search path as a startup option: the poolers do not pass startup
// options on to the server connections they lend.
const toConfig = (conn) => {
  const config = {
    host: hostOf(conn),
    port: portOf(conn),
    user: String(conn.username || '').trim(),
    password: conn.password || '',
    database: databaseOf(conn),
    ssl: sslOf(conn),
    application_name: 'Rosetta DBT Studio',
    connectionTimeoutMillis: 30000,
    keepAlive: true,
  };
  if (modeOf(conn) === 'direct') config.options = `-c search_path=${searchPathOf(conn).join(',')}`;
  return config;
};

// SET for the search path, for session mode (once per connection) and
// transaction mode (SET LOCAL, in every statement's own transaction).
const searchPathSql = (conn, local) =>
  `SET ${local ? 'LOCAL ' : ''}search_path TO ${searchPathOf(conn).map(quoteIdent).join(', ')}`;

// One client per distinct connection settings, reused for queries; a
// client unused for five minutes is closed. Queries on one client run one
// after the other, as on a psql session.
const clients = new Map();
let sweeper = null;

const closeClient = async (key) => {
  const entry = clients.get(key);
  if (!entry) return;
  clients.delete(key);
  try {
    const client = await entry.client;
    await client.end();
  } catch {
    // It never connected, or is already closed.
  }
};

const sweep = () => {
  const now = Date.now();
  for (const [key, entry] of clients) {
    if (entry.active === 0 && now - entry.lastUsed > CLIENT_IDLE_MS) closeClient(key);
  }
  if (clients.size === 0 && sweeper) {
    clearInterval(sweeper);
    sweeper = null;
  }
};

const connectNew = async (config) => {
  const pg = loadDriver();
  const client = new pg.Client(config);
  await client.connect();
  return client;
};

// A new client, ready for the connection's mode: in session mode the search
// path is set once and the server process id read (the pooler's own key does
// not name the server process); in transaction mode nothing is kept.
const openClient = async (conn, config) => {
  const client = await connectNew(config);
  const mode = modeOf(conn);
  client.studioBackendPid = mode === 'direct' ? client.processID : null;
  if (mode === 'session') {
    try {
      if (schemaOf(conn) !== DEFAULT_SCHEMA) await client.query(searchPathSql(conn, false));
      const result = await client.query('SELECT pg_backend_pid() AS pid');
      client.studioBackendPid = Number(result.rows[0].pid);
    } catch (error) {
      client.end().catch(() => {});
      throw error;
    }
  }
  return client;
};

const acquire = (conn) => {
  const config = toConfig(conn);
  const mode = modeOf(conn);
  const key = JSON.stringify({ ...config, mode, schema: schemaOf(conn) });
  let entry = clients.get(key);
  if (!entry) {
    entry = { client: openClient(conn, config), active: 0, lastUsed: Date.now(), config, mode };
    clients.set(key, entry);
    entry.client
      .then((client) => {
        // A client the server dropped is not reused.
        client.on('error', () => {
          if (clients.get(key) === entry) clients.delete(key);
        });
        client.on('end', () => {
          if (clients.get(key) === entry) clients.delete(key);
        });
      })
      .catch(() => {
        if (clients.get(key) === entry) clients.delete(key);
      });
    if (!sweeper) {
      sweeper = setInterval(sweep, 60000);
      if (sweeper.unref) sweeper.unref();
    }
  }
  entry.active += 1;
  const release = () => {
    entry.active -= 1;
    entry.lastUsed = Date.now();
  };
  const drop = () => {
    if (clients.get(key) === entry) clients.delete(key);
  };
  return { client: entry.client, config: entry.config, mode, release, drop };
};

const closeAllClients = async () => {
  if (sweeper) {
    clearInterval(sweeper);
    sweeper = null;
  }
  await Promise.all(Array.from(clients.keys()).map(closeClient));
};

// The protocol's CancelRequest (what libpq's PQcancel sends): a new
// connection to the same host and port carrying the process id and secret
// key the server, or the pooler, handed out at login. With TLS it asks for
// TLS first, as libpq does. Resolves when the request is written.
const sendCancelRequest = (config, processID, secretKey, timeoutMs = 10000) =>
  new Promise((resolve, reject) => {
    const packet = Buffer.alloc(16);
    packet.writeInt32BE(16, 0);
    packet.writeInt32BE(80877102, 4);
    packet.writeInt32BE(Number(processID) | 0, 8);
    packet.writeInt32BE(Number(secretKey) | 0, 12);
    const socket = net.connect({ host: config.host, port: config.port });
    let stream = socket;
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) {
        stream.destroy();
        reject(error);
      } else {
        stream.end();
        resolve(true);
      }
    };
    const timer = setTimeout(() => finish(new Error('The cancel request timed out')), timeoutMs);
    socket.once('error', finish);
    socket.once('connect', () => {
      if (!config.ssl) {
        socket.write(packet, () => finish());
        return;
      }
      const request = Buffer.alloc(8);
      request.writeInt32BE(8, 0);
      request.writeInt32BE(80877103, 4);
      socket.write(request);
      socket.once('data', (data) => {
        if (data.toString('utf8', 0, 1) !== 'S') {
          finish(new Error('The server refused TLS for the cancel request'));
          return;
        }
        const options = { socket, ...(typeof config.ssl === 'object' ? config.ssl : {}) };
        if (!net.isIP(config.host)) options.servername = config.host;
        stream = tls.connect(options, () => stream.write(packet, () => finish()));
        stream.once('error', finish);
      });
    });
  });

let cancelTransport = sendCancelRequest;

// Errors in words a user can act on, with the server's DETAIL and HINT and
// what is known about Supabase's hosts and poolers.
const messageOf = (error, conn) => {
  if (!error) return 'Unknown error';
  const host = conn ? hostOf(conn) : '';
  if (error.code === 'ECONNREFUSED') {
    return `Nothing answers at ${error.address || 'the host'}:${error.port || ''}. Is the Supabase database running on this port?`;
  }
  if (['ENOTFOUND', 'ENETUNREACH', 'EHOSTUNREACH', 'EADDRNOTAVAIL'].includes(error.code) && directRefOf(host)) {
    return (
      `${host} could not be reached (${error.code}). The direct connection of a Supabase project is IPv6 only unless the project has the IPv4 add-on: ` +
      'on an IPv4 network use the Session pooler (Connect > Session pooler in the Supabase dashboard).'
    );
  }
  if (error.code === 'ENOTFOUND') return `The host ${error.hostname || host} was not found`;
  const parts = [error.message || String(error)];
  if (error.detail) parts.push(`DETAIL: ${error.detail}`);
  if (error.hint) parts.push(`HINT: ${error.hint}`);
  const text = parts.join('\n');
  if (/tenant or user not found/i.test(text)) {
    parts.push('On the Supabase pooler the user is <role>.<project-ref>, for example postgres.abcdefghijklmnopqrst.');
  }
  if (conn && modeOf(conn) === 'transaction' && /prepared statement/i.test(text)) {
    parts.push('The transaction pooler does not keep prepared statements between transactions: use the session pooler or the direct connection for this.');
  }
  return parts.join('\n');
};

// A value as the result grid can show it.
const toCell = (value) => {
  if (Buffer.isBuffer(value)) return `\\x${value.toString('hex')}`;
  if (value instanceof Date) return value.toISOString();
  if (value !== null && typeof value === 'object') return JSON.stringify(value);
  return value;
};

// Column names for a row object: SQL allows repeated ones (?column?).
const uniqueNames = (fields) => {
  const seen = new Map();
  return fields.map((field, index) => {
    const base = field && field.name ? field.name : `column${index + 1}`;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
};

// Dates, timestamps and big numbers come back as the text the server sent,
// so nothing is shifted into the computer's time zone or rounded.
const TEXT_TYPES = [1082, 1083, 1114, 1184, 1266, 20, 1700];
const typesFor = () => {
  const pg = loadDriver();
  return {
    getTypeParser: (oid, format) =>
      TEXT_TYPES.includes(oid) ? (value) => value : pg.types.getTypeParser(oid, format),
  };
};

// --------------------------------------------- transaction-pooler mode

// Statements PostgreSQL refuses inside a transaction block; they cannot get
// a SET LOCAL in front of them and run as they are.
const NO_TRANSACTION = [
  /^VACUUM\b/,
  /^(CREATE|DROP)\s+DATABASE\b/,
  /^(CREATE|DROP)\s+TABLESPACE\b/,
  /^ALTER\s+SYSTEM\b/,
  /^(CREATE|DROP)\s+(UNIQUE\s+)?INDEX\s+CONCURRENTLY\b/,
  /^REINDEX\b.*\bCONCURRENTLY\b/,
  /^(COMMIT|ROLLBACK)\s+PREPARED\b/,
  /^ALTER\s+TYPE\b.*\bADD\s+VALUE\b/,
];

// The statement as sent in transaction-pooler mode: when the connection
// has its own schema, SET LOCAL search_path goes in front, in the same
// query string. A query string of several statements runs as one implicit
// transaction on one server connection, so the setting holds for the
// statement and is gone after it. Nothing stays on the server connection
// the pooler lends to the next client.
const forTransactionPooler = (conn, sql) => {
  if (typeof sql !== 'string' || schemaOf(conn) === DEFAULT_SCHEMA) return sql;
  const head = topLevelWords(sql).slice(0, 12).join(' ');
  if (NO_TRANSACTION.some((pattern) => pattern.test(head))) return sql;
  return `${searchPathSql(conn, true)};\n${sql}`;
};

// ----------------------------------------------------- what Studio calls

const validate = async (conn) => {
  const host = hostOf(conn);
  if (!host) throw new Error('Host is required');
  if (conn.port !== undefined && conn.port !== '' && conn.port !== null) {
    const port = Number(conn.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Port must be a number between 1 and 65535');
    }
  }
  const user = String(conn.username || '').trim();
  if (!user) throw new Error('User is required');
  if (conn.sslmode && !SSL_MODES.includes(conn.sslmode)) throw new Error(`Unknown SSL mode "${conn.sslmode}"`);
  if (conn.mode && !MODES.includes(conn.mode)) throw new Error(`Unknown connection mode "${conn.mode}"`);
  if (isSupabaseHost(host) && sslModeOf(conn) === 'disable') {
    throw new Error('Supabase accepts only TLS connections: set SSL mode to require (or verify-full with the project\'s CA certificate)');
  }
  if (isPoolerHost(host)) {
    if (modeOf(conn) === 'direct') {
      throw new Error(`${host} is a Supabase pooler: pick Session pooler or Transaction pooler, or use db.<project-ref>.supabase.co for a direct connection`);
    }
    if (!projectRefOf(conn)) {
      throw new Error(`On the Supabase pooler the user is <role>.<project-ref> (for example ${user}.abcdefghijklmnopqrst), as shown in the dashboard's Connect dialog`);
    }
  }
  if (/[\s,"\\]/.test(schemaOf(conn))) throw new Error('The schema name cannot contain spaces, commas, quotes or backslashes');
};

// The test opens its own connection, so new settings are really tried.
const test = async (conn) => {
  await validate(conn);
  let client = null;
  try {
    client = await openClient(conn, toConfig(conn));
    const result = await client.query('SELECT 1 AS ok');
    return Boolean(result.rows && result.rows[0] && Number(result.rows[0].ok) === 1);
  } catch (error) {
    throw new Error(messageOf(error, conn));
  } finally {
    if (client) {
      try {
        await client.end();
      } catch {
        // Already closed.
      }
    }
  }
};

// Stop. Direct and session mode: pg_cancel_backend(<server process>) from
// a second connection, as psql does on Ctrl+C (in session mode the second
// connection goes through the pooler too; the process id is the one read
// with pg_backend_pid()). Transaction mode: the server process changes with
// every transaction, so the protocol's CancelRequest goes to the pooler
// with the key it handed out; if the statement still runs after a few
// seconds, the connection is closed and dropped.
const makeCancel = (handle, client, state) => async () => {
  state.cancelled = true;
  if (handle.mode === 'transaction') {
    try {
      await cancelTransport(handle.config, client.processID, client.secretKey);
    } catch {
      // The pooler may not take cancel requests; the grace period below
      // still ends the wait.
    }
    const timer = setTimeout(() => {
      if (state.done) return;
      handle.drop();
      try {
        if (client.connection && client.connection.stream) client.connection.stream.destroy();
        else client.end().catch(() => {});
      } catch {
        // Already closed.
      }
    }, transactionStopGraceMs);
    // Cleared when the statement ends first.
    state.onDone = () => clearTimeout(timer);
    return;
  }
  let other = null;
  try {
    other = await connectNew({ ...handle.config, options: undefined });
    // A literal, not a parameter: the poolers get a plain statement.
    await other.query(`SELECT pg_cancel_backend(${Number(client.studioBackendPid || client.processID) | 0})`);
  } catch {
    // The statement may already have finished.
  } finally {
    if (other) other.end().catch(() => {});
  }
};

const query = async (conn, studioSql, ctx) => {
  let sql = studioPaging(studioSql);
  const state = { cancelled: false, done: false };
  let handle = null;
  try {
    handle = acquire(conn);
    const client = await handle.client;
    if (handle.mode === 'transaction') sql = forTransactionPooler(conn, sql);
    if (ctx && ctx.onCancelable) ctx.onCancelable(makeCancel(handle, client, state));
    const result = await client.query({ text: sql, rowMode: 'array', types: typesFor() });
    // Several statements in one run return several results; the grid shows
    // the last one.
    const last = Array.isArray(result) ? result[result.length - 1] : result;
    const fields = last.fields || [];
    if (!fields.length) {
      return { success: true, data: [], fields: [], rowCount: Number(last.rowCount) || 0 };
    }
    const names = uniqueNames(fields);
    const data = (last.rows || []).map((row) =>
      Object.fromEntries(names.map((name, index) => [name, toCell(row[index])])),
    );
    return {
      success: true,
      data,
      fields: names.map((name, index) => ({ name, type: fields[index].dataTypeID })),
      rowCount: data.length,
    };
  } catch (error) {
    const code = error && error.code;
    return {
      success: false,
      // 57014 is query_canceled.
      error: state.cancelled || code === '57014' ? 'Query cancelled' : messageOf(error, conn),
    };
  } finally {
    state.done = true;
    if (state.onDone) state.onDone();
    if (handle) handle.release();
  }
};

// Readable type names from information_schema: varchar(20), numeric(10,2),
// int4[] for arrays, the type's own name for extension and enum types.
const typeLabel = (row) => {
  const type = String(row.data_type || '');
  if (type === 'ARRAY') return `${String(row.udt_name || '').replace(/^_/, '')}[]`;
  if (type === 'USER-DEFINED') return String(row.udt_name || type);
  if (row.character_maximum_length && /^(character|bit)/.test(type)) return `${type}(${row.character_maximum_length})`;
  if (type === 'numeric' && row.numeric_precision) return `numeric(${row.numeric_precision},${row.numeric_scale || 0})`;
  return type;
};

const hiddenSchemas = (showSystem) => (showSystem ? PG_SCHEMAS : [...PG_SCHEMAS, ...SUPABASE_SCHEMAS]);

const schemaFilter = (col, showSystem) =>
  `${col} NOT IN (${hiddenSchemas(showSystem).map((name) => `'${name}'`).join(', ')})` +
  ` AND ${col} NOT LIKE 'pg\\_temp\\_%'` +
  ` AND ${col} NOT LIKE 'pg\\_toast\\_temp\\_%'`;

// Tables and views that belong to an extension (pg_stat_statements' views,
// vault's decrypted_secrets ...). Shown only with the system schemas.
const notExtensionRelation = (schemaCol, tableCol, showSystem) =>
  showSystem
    ? 'TRUE'
    : `NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_depend AS d
      JOIN pg_catalog.pg_class AS k ON k.oid = d.objid
      JOIN pg_catalog.pg_namespace AS n ON n.oid = k.relnamespace
     WHERE d.classid = 'pg_catalog.pg_class'::regclass AND d.deptype = 'e'
       AND n.nspname = ${schemaCol} AND k.relname = ${tableCol})`;

const notExtensionSchema = (schemaCol, showSystem) =>
  showSystem
    ? 'TRUE'
    : `NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_depend AS d
      JOIN pg_catalog.pg_namespace AS n ON n.oid = d.objid
     WHERE d.classid = 'pg_catalog.pg_namespace'::regclass AND d.deptype = 'e'
       AND n.nspname = ${schemaCol})`;

const columnsSql = (showSystem) => `
SELECT c.table_schema, c.table_name, t.table_type, c.column_name, c.ordinal_position,
       c.data_type, c.udt_name, c.is_nullable, c.column_default, c.is_identity,
       c.character_maximum_length, c.numeric_precision, c.numeric_scale
  FROM information_schema.columns AS c
  JOIN information_schema.tables AS t
    ON t.table_catalog = c.table_catalog AND t.table_schema = c.table_schema AND t.table_name = c.table_name
 WHERE c.table_catalog = current_database()
   AND ${schemaFilter('c.table_schema', showSystem)}
   AND ${notExtensionRelation('c.table_schema', 'c.table_name', showSystem)}
 ORDER BY c.table_schema, c.table_name, c.ordinal_position`;

const keysSql = (showSystem) => `
SELECT kcu.table_schema, kcu.table_name, kcu.column_name, kcu.ordinal_position,
       tc.constraint_type, tc.constraint_name,
       ref.table_schema AS ref_schema, ref.table_name AS ref_table, ref.column_name AS ref_column
  FROM information_schema.table_constraints AS tc
  JOIN information_schema.key_column_usage AS kcu
    ON kcu.constraint_schema = tc.constraint_schema AND kcu.constraint_name = tc.constraint_name
   AND kcu.table_schema = tc.table_schema AND kcu.table_name = tc.table_name
  LEFT JOIN information_schema.referential_constraints AS rc
    ON tc.constraint_type = 'FOREIGN KEY'
   AND rc.constraint_schema = tc.constraint_schema AND rc.constraint_name = tc.constraint_name
  LEFT JOIN information_schema.key_column_usage AS ref
    ON ref.constraint_schema = rc.unique_constraint_schema AND ref.constraint_name = rc.unique_constraint_name
   AND ref.ordinal_position = kcu.position_in_unique_constraint
 WHERE tc.constraint_type IN ('PRIMARY KEY', 'FOREIGN KEY')
   AND tc.table_catalog = current_database()
   AND ${schemaFilter('tc.table_schema', showSystem)}`;

// Row Level Security of each table (on Supabase every table in an exposed
// schema is reachable through the Data API with the anon key, so whether
// RLS is on, and how many policies there are, matters), and whether a view
// runs with the caller's rights (security_invoker) or the owner's, which
// bypasses RLS of the tables under it.
const securitySql = () => `
SELECT n.nspname AS table_schema, c.relname AS table_name, c.relkind,
       c.relrowsecurity AS rls_enabled, c.relforcerowsecurity AS rls_forced,
       (SELECT count(*) FROM pg_catalog.pg_policy AS p WHERE p.polrelid = c.oid) AS policies,
       COALESCE(EXISTS (SELECT 1 FROM unnest(c.reloptions) AS o
                         WHERE lower(o) IN ('security_invoker=true', 'security_invoker=on', 'security_invoker=1')), FALSE)
         AS security_invoker
  FROM pg_catalog.pg_class AS c
  JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
 WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f')
   AND n.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast')`;

const readSecurity = async (client) => {
  const facts = new Map();
  try {
    const rows = (await client.query(securitySql())).rows || [];
    rows.forEach((row) => facts.set(`${row.table_schema}.${row.table_name}`, row));
  } catch {
    // Without access to the catalog: no marks.
  }
  return facts;
};

const truthy = (value) => value === true || value === 't' || value === 'true';

// What the Data tree shows for each column of a table or view.
const securityProperties = (fact) => {
  if (!fact) return [];
  if (fact.relkind === 'v' || fact.relkind === 'm') {
    return fact.relkind === 'v'
      ? [{ key: 'security_invoker', value: truthy(fact.security_invoker) ? 'true' : 'false' }]
      : [];
  }
  if (fact.relkind === 'f') return [];
  const properties = [{ key: 'row_level_security', value: truthy(fact.rls_enabled) ? 'enabled' : 'disabled' }];
  if (truthy(fact.rls_forced)) properties.push({ key: 'rls_forced', value: 'true' });
  properties.push({ key: 'rls_policies', value: String(Number(fact.policies) || 0) });
  return properties;
};

const isAutoIncrement = (row) => row.is_identity === 'YES' || /^nextval\(/.test(String(row.column_default || ''));

const extractSchema = async (conn) => {
  const handle = acquire(conn);
  const showSystem = showSystemOf(conn);
  try {
    const client = await handle.client;
    const columns = (await client.query(columnsSql(showSystem))).rows || [];
    const keys = (await client.query(keysSql(showSystem))).rows || [];
    const security = await readSecurity(client);
    const columnKey = (row) => `${row.table_schema}.${row.table_name}.${row.column_name}`;
    const primary = new Map();
    const foreign = new Map();
    keys.forEach((row) => {
      if (row.constraint_type === 'PRIMARY KEY') {
        primary.set(columnKey(row), Number(row.ordinal_position));
      } else if (row.ref_table) {
        const list = foreign.get(columnKey(row)) || [];
        list.push({
          name: row.constraint_name,
          schema: row.ref_schema,
          tableName: row.ref_table,
          columnName: row.ref_column,
          keySeq: Number(row.ordinal_position),
        });
        foreign.set(columnKey(row), list);
      }
    });
    const tables = new Map();
    columns.forEach((row) => {
      const key = `${row.table_schema}.${row.table_name}`;
      if (!tables.has(key)) {
        tables.set(key, {
          name: row.table_name,
          type: /VIEW/i.test(row.table_type || '') ? 'VIEW' : 'TABLE',
          schema: row.table_schema,
          columns: [],
        });
      }
      const sequence = primary.get(columnKey(row)) || 0;
      tables.get(key).columns.push({
        name: row.column_name,
        typeName: typeLabel(row),
        ordinalPosition: Number(row.ordinal_position),
        primaryKeySequenceId: sequence,
        columnDisplaySize: Number(row.character_maximum_length || row.numeric_precision) || 0,
        scale: Number(row.numeric_scale) || 0,
        precision: Number(row.numeric_precision) || 0,
        columnProperties: securityProperties(security.get(key)),
        autoincrement: isAutoIncrement(row),
        primaryKey: sequence > 0,
        nullable: row.is_nullable === 'YES',
        foreignKeys: foreign.get(columnKey(row)) || [],
      });
    });
    return { tables: Array.from(tables.values()) };
  } catch (error) {
    throw new Error(messageOf(error, conn));
  } finally {
    handle.release();
  }
};

// The schemas of the connection's database, for the form's schema picker.
const listSchemas = async (conn) => {
  await validate(conn);
  const showSystem = showSystemOf(conn);
  let client = null;
  try {
    client = await connectNew({ ...toConfig(conn), options: undefined });
    const result = await client.query(
      `SELECT schema_name FROM information_schema.schemata WHERE ${schemaFilter('schema_name', showSystem)} AND ${notExtensionSchema('schema_name', showSystem)} ORDER BY schema_name`,
    );
    return result.rows.map((row) => row.schema_name);
  } catch (error) {
    throw new Error(messageOf(error, conn));
  } finally {
    if (client) client.end().catch(() => {});
  }
};

// Two connections reach the same database when they name the same project
// (the poolers share one host per region, so the project ref in the user
// tells them apart; the direct host carries it too), or else the same host,
// port and database.
const targetOf = (conn) => {
  const ref = projectRefOf(conn);
  if (ref) return `supabase:${ref}/${databaseOf(conn)}`;
  return `${hostOf(conn).toLowerCase()}:${portOf(conn)}/${databaseOf(conn)}`;
};
const sameTarget = (a, b) => targetOf(a) === targetOf(b);

const nameHint = (conn) => projectRefOf(conn) || (conn.database && conn.database !== DEFAULT_DATABASE ? conn.database : conn.host || conn.name);

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to the PostgreSQL database of a Supabase project. Write PostgreSQL SQL: double-quoted identifiers, lower-case folding, LIMIT n OFFSET m, CTEs, window functions and JSONB work. ' +
  'Extensions live in the schema extensions (extensions.uuid_generate_v4(), gen_random_uuid(), pgcrypto); the search path is the connection\'s schema, public, extensions. ' +
  'Supabase keeps its own schemas: auth (auth.users holds the sign-ups; reference it with a foreign key from a public profiles table, never change it directly), storage (buckets and objects), realtime, graphql, vault (secrets), cron (pg_cron jobs) and net (pg_net HTTP calls); do not create tables there. ' +
  'Every table in an exposed schema (public by default) is reachable through the Data API with the anon key, so new tables need Row Level Security: ALTER TABLE t ENABLE ROW LEVEL SECURITY and CREATE POLICY ... TO authenticated USING (user_id = (select auth.uid())). ' +
  'The roles are anon (not signed in), authenticated (signed in) and service_role (bypasses RLS); auth.uid() and auth.jwt() read the caller\'s token. ' +
  'Views run with their owner\'s rights and bypass RLS unless created WITH (security_invoker = true). ' +
  'The Data tree marks each table with row_level_security (enabled or disabled) and rls_policies, and each view with security_invoker. ' +
  'On the transaction pooler (port 6543) each statement may run on a different server connection: no session state (SET, PREPARE, temp tables, advisory locks) lasts between statements.';

exports.activate = (api) => {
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
      closeAllClients();
    },
    integrations: {
      'rosetta.dbt': dbtSupport,
      'rosetta.rosetta-cli': rosettaSupport,
    },
  });
  // The form's schema picker and connection-string parser. They answer
  // { ok: true, ... } or { ok: false, error }.
  api.ipc.handle('supabase:list-schemas', async (_event, conn) => {
    try {
      return { ok: true, items: await listSchemas(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.ipc.handle('supabase:parse-connection-string', async (_event, text) => {
    const fields = parseConnectionString(text);
    return fields ? { ok: true, fields } : { ok: false, error: 'Not a PostgreSQL connection string' };
  });
  api.log.info('Supabase connections are available');
};

exports.deactivate = () => closeAllClients();

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a SELECT with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// A derived table does not keep the order of an ORDER BY inside it, so the
// cap is put on the query itself instead. A query that already limits its
// rows is left wrapped.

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
  toConfig,
  validate,
  test,
  query,
  extractSchema,
  listSchemas,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  typeLabel,
  uniqueNames,
  toCell,
  withEmptyDefault,
  studioPaging,
  closeAllClients,
  clients,
  securityProperties,
  parseConnectionString,
  forTransactionPooler,
  sendCancelRequest,
  modeOf,
  projectRefOf,
  sslModeOf,
  searchPathOf,
  SUPABASE_SCHEMAS,
  PG_SCHEMAS,
  DEFAULT_USER,
  setTransactionStopGrace: (ms) => {
    transactionStopGraceMs = ms;
  },
  setDriver: (fake) => {
    driver = fake;
  },
  setCancelTransport: (fn) => {
    cancelTransport = fn || sendCancelRequest;
  },
};
