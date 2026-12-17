// Main-process half of the Neon extension: how Studio reaches a Neon
// serverless Postgres database (a compute endpoint of a Neon branch).
//
// Neon speaks PostgreSQL's wire protocol behind its own proxy, so queries go
// through node-postgres (`pg`), a pure-JavaScript driver bundled into
// vendor/pg.js (no native parts). `.build/` holds what rebuilds that file.
//
// What is particular to Neon, and handled here:
// - Every connection is TLS. The proxy finds the compute from the TLS SNI
//   name (the endpoint host); for a client that cannot send SNI, the endpoint
//   id can go in the `options` startup parameter instead (endpoint=<id>).
// - Each compute has a direct host (ep-xxx.<region>.aws.neon.tech) and a
//   pooled one (ep-xxx-pooler.<region>...), which is PgBouncer in
//   transaction mode: no session state between statements.
// - An idle compute is suspended and wakes on the next connection, which can
//   take a few seconds: a longer connect timeout and one automatic retry.
// - The Neon API (console.neon.tech/api/v2) lists a project's branches,
//   their compute endpoints and databases, for the form's pickers.
//
// A saved connection looks like:
//   { type: 'neon', name, host, port, database, schema, username, password,
//     sslmode, channelBinding, pooled, endpointOption, connectTimeout,
//     neonProjectId, neonBranchId }
// The Neon API key is not in it: it is kept in Studio's keystore
// (db-neon-api-key-<name>) and only the form sends it, to list branches.

const net = require('node:net');
const tls = require('node:tls');

const DEFAULT_PORT = 5432;
const DEFAULT_DATABASE = 'neondb';
const DEFAULT_SCHEMA = 'public';
const SSL_MODES = ['disable', 'require', 'verify-ca', 'verify-full'];
const DEFAULT_CONNECT_TIMEOUT_S = 30;
const CLIENT_IDLE_MS = 5 * 60 * 1000;
const NEON_API_BASE = 'https://console.neon.tech/api/v2';
const SYSTEM_SCHEMAS = ['pg_catalog', 'information_schema', 'pg_toast'];

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'neon',
  displayName: 'Neon',
  aliases: ['neon-postgres', 'neondb'],
  capabilities: { dbt: true },
  // The user and password as for every connection, and the Neon API key
  // (only for the form's branch picker; not exported with notebooks).
  secrets: [
    { field: 'username', key: 'user' },
    { field: 'password', key: 'password' },
    { field: 'neonApiKey', key: 'neon-api-key', exportable: false },
  ],
  storedKeys: ['neon-api-key'],
  sql: { rules: { quote: 'double', folding: 'lower', limit: 'limit' } },
  lineageDialect: 'postgres',
};

// ------------------------------------------------------------- hosts

// ep-<words>-<id>[-pooler].<region>.<cloud>.neon.tech
const NEON_HOST = /^(ep-[a-z0-9]+(?:-[a-z0-9]+)*?)(-pooler)?(\..+\.neon\.tech)$/i;

const trimmed = (value) => String(value == null ? '' : value).trim();
const isNeonHost = (host) => /\.neon\.tech$/i.test(trimmed(host));
const isIp = (host) => net.isIP(trimmed(host)) !== 0;

// The compute endpoint id of a Neon host (ep-cool-darkness-123456), the
// same for its direct and pooled host; null for any other host.
const endpointIdOf = (host) => {
  const match = NEON_HOST.exec(trimmed(host));
  return match ? match[1].toLowerCase() : null;
};
const isPooledHost = (host) => Boolean((NEON_HOST.exec(trimmed(host)) || [])[2]);
// The pooled host (PgBouncer) of a Neon endpoint, and back.
const pooledHostOf = (host) => {
  const match = NEON_HOST.exec(trimmed(host));
  return match ? `${match[1]}-pooler${match[3]}` : trimmed(host);
};
const directHostOf = (host) => {
  const match = NEON_HOST.exec(trimmed(host));
  return match ? `${match[1]}${match[3]}` : trimmed(host);
};

// The host Studio connects to: the pooled one when the connection says so.
const hostOf = (conn) => (conn.pooled ? pooledHostOf(conn.host) : directHostOf(conn.host));
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
// Neon takes TLS only, so a Neon host never runs without it.
const sslModeOf = (conn) => {
  const mode = SSL_MODES.includes(conn.sslmode) ? conn.sslmode : 'require';
  return mode === 'disable' && isNeonHost(conn.host) ? 'require' : mode;
};
const databaseOf = (conn) => trimmed(conn.database) || DEFAULT_DATABASE;
const schemaOf = (conn) => trimmed(conn.schema) || DEFAULT_SCHEMA;
const connectTimeoutOf = (conn) => {
  const seconds = Number(conn.connectTimeout);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : DEFAULT_CONNECT_TIMEOUT_S;
};
const isTemplated = (value) => typeof value === 'string' && value.includes('{{');

// ------------------------------------------------------------------ dbt

const withEmptyDefault = (ref) =>
  typeof ref === 'string' ? ref.replace(/^\{\{\s*env_var\((["'])([^"']+)\1\)\s*\}\}$/, '{{ env_var("$2", "") }}') : ref;

// dbt runs through `dbt-postgres` (type `postgres`). Always on the direct
// host, even when Studio's own connection is pooled: dbt sets session state
// (search_path, temporary tables, advisory locks in some packages) that the
// pooler in transaction mode does not keep between statements.
const dbtSupport = {
  adapterType: 'postgres',
  adapterPackage: 'dbt-postgres',
  toProfileOutput: (conn, refs) => ({
    type: 'postgres',
    host: directHostOf(conn.host),
    port: portOf(conn),
    user: refs.env('user'),
    pass: withEmptyDefault(refs.env('password')),
    dbname: databaseOf(conn),
    schema: schemaOf(conn),
    sslmode: sslModeOf(conn),
    // A suspended compute may need a few seconds to wake.
    connect_timeout: connectTimeoutOf(conn),
    retries: 1,
    threads: 4,
  }),
  fromProfileOutput: (output) => {
    const user = output.user || output.username;
    const result = {
      host: trimmed(output.host),
      port: Number(output.port) || DEFAULT_PORT,
      database: output.dbname || output.database || DEFAULT_DATABASE,
      schema: output.schema || DEFAULT_SCHEMA,
      sslmode: SSL_MODES.includes(output.sslmode) ? output.sslmode : 'require',
      pooled: false,
    };
    if (output.connect_timeout) result.connectTimeout = Number(output.connect_timeout) || DEFAULT_CONNECT_TIMEOUT_S;
    if (user && !isTemplated(user)) result.username = user;
    return result;
  },
};

// ------------------------------------------------------------- Rosetta

// The PostgreSQL JDBC driver on the direct host (as dbt). The JDBC driver
// sends SNI for host names, so the endpoint option is not needed there.
const rosettaSupport = {
  toJdbcUrl: (conn) => {
    const properties = [`sslmode=${sslModeOf(conn)}`];
    if (conn.schema) properties.push(`currentSchema=${encodeURIComponent(schemaOf(conn))}`);
    return `jdbc:postgresql://${directHostOf(conn.host)}:${portOf(conn)}/${encodeURIComponent(databaseOf(conn))}?${properties.join('&')}`;
  },
};

// ------------------------------------------------------------ the driver

let driver = null;
const loadDriver = () => {
  if (!driver) driver = require('./vendor/pg.js');
  return driver;
};

let log = { info() {}, warn() {} };
// How long to wait before the one retry of a first connect (tests shorten it).
let retryDelayMs = 1500;

// TLS for the connection. The SNI name is the host, so Neon's proxy knows
// the compute (node-postgres would set it too; it is explicit here because
// Neon depends on it). An IP address gets no SNI name.
const sslOf = (conn) => {
  const mode = sslModeOf(conn);
  if (mode === 'disable') return false;
  const host = hostOf(conn);
  const sni = isIp(host) || !host ? {} : { servername: host };
  if (mode === 'require') return { rejectUnauthorized: false, ...sni };
  if (mode === 'verify-ca') return { rejectUnauthorized: true, checkServerIdentity: () => undefined, ...sni };
  return { rejectUnauthorized: true, ...sni };
};

// The startup `options`: the search path (direct connections only: the
// pooler does not keep session settings), and the endpoint id for
// environments without SNI, which only Neon's proxy understands.
const optionsOf = (conn, { searchPath = true } = {}) => {
  const parts = [];
  const endpoint = endpointIdOf(conn.host);
  if (conn.endpointOption && endpoint) parts.push(`endpoint=${endpoint}`);
  if (searchPath && !conn.pooled) {
    parts.push(`-c search_path=${schemaOf(conn) === DEFAULT_SCHEMA ? DEFAULT_SCHEMA : `${schemaOf(conn)},${DEFAULT_SCHEMA}`}`);
  }
  return parts.length ? parts.join(' ') : undefined;
};

const toConfig = (conn) => ({
  host: hostOf(conn),
  port: portOf(conn),
  user: trimmed(conn.username),
  password: conn.password || '',
  database: databaseOf(conn),
  ssl: sslOf(conn),
  options: optionsOf(conn),
  // SCRAM-SHA-256-PLUS when the server offers it (Neon's channel_binding=require).
  enableChannelBinding: conn.channelBinding !== false && sslModeOf(conn) !== 'disable',
  application_name: 'Rosetta DBT Studio',
  connectionTimeoutMillis: connectTimeoutOf(conn) * 1000,
  keepAlive: true,
});

// Errors that a suspended compute gives while it wakes (or a network
// hiccup), as opposed to a wrong password or database: worth one retry.
const isWakeError = (error) => {
  if (!error) return false;
  const code = String(error.code || '');
  // SQLSTATE classes 28 (authorization) and 3D (no such database) never wake.
  if (/^(28|3D|42)/.test(code)) return false;
  if (['ETIMEDOUT', 'ECONNRESET', 'EPIPE', 'ECONNABORTED', 'EAI_AGAIN', '57P03', '08006', '08001', '53300'].includes(code)) {
    return true;
  }
  return /timeout|timed out|terminated unexpectedly|compute|waking|wake up|suspend|starting up|Connection terminated/i.test(
    String(error.message || ''),
  );
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const connectOnce = async (config) => {
  const pg = loadDriver();
  const client = new pg.Client(config);
  try {
    await client.connect();
  } catch (error) {
    client.end().catch(() => {});
    throw error;
  }
  return client;
};

// A first connection gets one more try when the compute may be waking.
const connectNew = async (config, { retry = true } = {}) => {
  try {
    return await connectOnce(config);
  } catch (error) {
    if (!retry || !isWakeError(error)) throw error;
    log.info(`Waking the Neon compute at ${config.host}: the first connection failed (${error.message}); trying again`);
    await sleep(retryDelayMs);
    try {
      return await connectOnce(config);
    } catch (again) {
      throw Object.assign(again, { wakeRetried: true });
    }
  }
};

// One client per distinct connection settings, reused for queries; a
// client unused for five minutes is closed.
const clients = new Map();
let sweeper = null;

const closeClient = async (key) => {
  const entry = clients.get(key);
  if (!entry) return;
  clients.delete(key);
  try {
    const { client } = await entry.ready;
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

// Connects and, on a direct connection, reads the backend's real process
// id: behind Neon's proxy the id in the protocol's key data is the proxy's,
// so Stop names the backend from pg_backend_pid().
const open = async (config, pooled) => {
  const client = await connectNew(config);
  let backendPid = null;
  if (!pooled) {
    try {
      const result = await client.query('SELECT pg_backend_pid() AS pid');
      backendPid = Number(result.rows[0].pid) || null;
    } catch {
      backendPid = null;
    }
  }
  return { client, backendPid };
};

const acquire = (conn) => {
  const config = toConfig(conn);
  const key = JSON.stringify({ ...config, pooled: Boolean(conn.pooled) });
  let entry = clients.get(key);
  if (!entry) {
    entry = { ready: open(config, Boolean(conn.pooled)), active: 0, lastUsed: Date.now(), config, pooled: Boolean(conn.pooled) };
    clients.set(key, entry);
    entry.ready
      .then(({ client }) => {
        const drop = () => {
          if (clients.get(key) === entry) clients.delete(key);
        };
        client.on('error', drop);
        client.on('end', drop);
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
  return { ready: entry.ready, config: entry.config, pooled: entry.pooled, release };
};

const closeAllClients = async () => {
  if (sweeper) {
    clearInterval(sweeper);
    sweeper = null;
  }
  await Promise.all(Array.from(clients.keys()).map(closeClient));
};

// ------------------------------------------------------------- Stop

// PostgreSQL's CancelRequest message (what psql sends on Ctrl+C), on a new
// socket: over TLS with the SNI name when the connection uses TLS (Neon's
// proxy routes it by that name), so it reaches the backend through
// PgBouncer, which maps its own key to the server connection.
const SSL_REQUEST = Buffer.from([0, 0, 0, 8, 0x04, 0xd2, 0x16, 0x2f]);
const cancelPacket = (processID, secretKey) => {
  const packet = Buffer.alloc(16);
  packet.writeInt32BE(16, 0);
  packet.writeInt32BE(80877102, 4);
  packet.writeUInt32BE(processID >>> 0, 8);
  packet.writeUInt32BE(secretKey >>> 0, 12);
  return packet;
};

const sendCancelRequest = (config, processID, secretKey, timeoutMs = 10000) =>
  new Promise((resolve, reject) => {
    const socket = net.connect({ host: config.host, port: config.port });
    let stream = socket;
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      stream.destroy();
      socket.destroy();
      if (error) reject(error);
      else resolve(true);
    };
    const timer = setTimeout(() => finish(new Error('The cancel request got no answer')), timeoutMs);
    const send = (target) => {
      stream = target;
      target.on('error', (error) => finish(error));
      // The server closes the socket once it has the request.
      target.on('close', () => finish());
      target.on('end', () => finish());
      target.write(cancelPacket(processID, secretKey));
    };
    socket.once('error', (error) => finish(error));
    socket.once('connect', () => {
      if (!config.ssl) {
        send(socket);
        return;
      }
      socket.write(SSL_REQUEST);
      socket.once('data', (data) => {
        const answer = String.fromCharCode(data[0]);
        if (answer !== 'S') {
          // The server takes no TLS: the request goes in the clear.
          send(socket);
          return;
        }
        const secure = tls.connect({ socket, ...config.ssl });
        secure.once('secureConnect', () => send(secure));
        secure.once('error', (error) => finish(error));
      });
    });
  });

let cancelSender = sendCancelRequest;

// Errors in words a user can act on, with the server's DETAIL and HINT.
const messageOf = (error) => {
  if (!error) return 'Unknown error';
  if (error.code === 'ECONNREFUSED') {
    return `Nothing answers at ${error.address || 'the host'}:${error.port || ''}. Is the host right?`;
  }
  if (error.code === 'ENOTFOUND') return `The host ${error.hostname || ''} was not found. Copy the host from the Neon console's Connect dialog`;
  const parts = [];
  if (error.wakeRetried) {
    parts.push('The Neon compute did not answer, also after one more try (a suspended compute usually wakes within a few seconds).');
  }
  parts.push(error.message || String(error));
  if (/endpoint ID is not specified|Endpoint ID is not specified|SNI/i.test(String(error.message))) {
    parts.push('HINT: this client could not send the endpoint name (SNI): switch on "Send the endpoint id in options".');
  }
  if (/unsupported startup parameter/i.test(String(error.message))) {
    parts.push('HINT: the pooled endpoint does not take this startup setting; use the direct endpoint.');
  }
  if (error.detail) parts.push(`DETAIL: ${error.detail}`);
  if (error.hint) parts.push(`HINT: ${error.hint}`);
  return parts.join('\n');
};

const toCell = (value) => {
  if (Buffer.isBuffer(value)) return `\\x${value.toString('hex')}`;
  if (value instanceof Date) return value.toISOString();
  if (value !== null && typeof value === 'object') return JSON.stringify(value);
  return value;
};

const uniqueNames = (fields) => {
  const seen = new Map();
  return fields.map((field, index) => {
    const base = field && field.name ? field.name : `column${index + 1}`;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
};

// Dates, timestamps and big numbers come back as the text the server sent.
const TEXT_TYPES = [1082, 1083, 1114, 1184, 1266, 20, 1700];
const typesFor = () => {
  const pg = loadDriver();
  return {
    getTypeParser: (oid, format) =>
      TEXT_TYPES.includes(oid) ? (value) => value : pg.types.getTypeParser(oid, format),
  };
};

// ----------------------------------------------------- what Studio calls

const validate = async (conn) => {
  if (!trimmed(conn.host)) throw new Error('Host is required');
  if (conn.port !== undefined && conn.port !== '' && conn.port !== null) {
    const port = Number(conn.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Port must be a number between 1 and 65535');
    }
  }
  if (!trimmed(conn.username)) throw new Error('User is required');
  if (conn.sslmode && !SSL_MODES.includes(conn.sslmode)) throw new Error(`Unknown SSL mode "${conn.sslmode}"`);
  if (conn.sslmode === 'disable' && isNeonHost(conn.host)) {
    throw new Error('Neon takes only TLS connections: pick require or verify-full');
  }
  if (conn.pooled && isNeonHost(conn.host) && !endpointIdOf(conn.host)) {
    throw new Error('The pooled endpoint needs a compute host of the form ep-<name>.<region>.aws.neon.tech');
  }
  if (conn.endpointOption && !endpointIdOf(conn.host)) {
    throw new Error('"Send the endpoint id in options" works only with a Neon host (ep-<name>.<region>.aws.neon.tech)');
  }
  if (conn.connectTimeout !== undefined && conn.connectTimeout !== '' && conn.connectTimeout !== null) {
    const seconds = Number(conn.connectTimeout);
    if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 600) {
      throw new Error('Connect timeout must be a number of seconds between 1 and 600');
    }
  }
  if (/[\s,"\\]/.test(schemaOf(conn))) throw new Error('The schema name cannot contain spaces, commas, quotes or backslashes');
};

const test = async (conn) => {
  await validate(conn);
  let client = null;
  try {
    client = await connectNew(toConfig(conn));
    const result = await client.query('SELECT 1 AS ok');
    return Boolean(result.rows && result.rows[0] && Number(result.rows[0].ok) === 1);
  } catch (error) {
    throw new Error(messageOf(error));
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

const query = async (conn, studioSql, ctx) => {
  const sql = studioPaging(studioSql);
  let cancelled = false;
  let handle = null;
  try {
    handle = acquire(conn);
    const { client, backendPid } = await handle.ready;
    if (ctx && ctx.onCancelable) {
      ctx.onCancelable(async () => {
        cancelled = true;
        try {
          if (handle.pooled || !backendPid) {
            // Through the pooler: the protocol's cancel request with the
            // key the pooler gave this client.
            await cancelSender(handle.config, client.processID, client.secretKey);
          } else {
            // Direct: pg_cancel_backend on the backend's own process id,
            // from a second connection.
            let other = null;
            try {
              other = await connectNew(handle.config, { retry: false });
              await other.query('SELECT pg_cancel_backend($1::integer)', [backendPid]);
            } finally {
              if (other) other.end().catch(() => {});
            }
          }
        } catch {
          // The statement may already have finished.
        }
      });
    }
    const result = await client.query({ text: sql, rowMode: 'array', types: typesFor() });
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
      error: cancelled || code === '57014' ? 'Query cancelled' : messageOf(error),
    };
  } finally {
    if (handle) handle.release();
  }
};

const typeLabel = (row) => {
  const type = String(row.data_type || '');
  if (type === 'ARRAY') return `${String(row.udt_name || '').replace(/^_/, '')}[]`;
  if (type === 'USER-DEFINED') return String(row.udt_name || type);
  if (row.character_maximum_length && /^(character|bit)/.test(type)) return `${type}(${row.character_maximum_length})`;
  if (type === 'numeric' && row.numeric_precision) return `numeric(${row.numeric_precision},${row.numeric_scale || 0})`;
  return type;
};

// Neon's own roles and schemas are not the user's: neon_superuser objects
// stay visible, but schemas owned by an extension (pg_stat_statements,
// neon) are left out, as in the other PostgreSQL extensions.
const schemaFilter = (col) =>
  `${col} NOT IN (${SYSTEM_SCHEMAS.map((name) => `'${name}'`).join(', ')})` +
  ` AND ${col} NOT LIKE 'pg\\_temp\\_%'` +
  ` AND ${col} NOT LIKE 'pg\\_toast\\_temp\\_%'`;

const notExtensionRelation = (schemaCol, tableCol) => `NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_depend AS d
      JOIN pg_catalog.pg_class AS k ON k.oid = d.objid
      JOIN pg_catalog.pg_namespace AS n ON n.oid = k.relnamespace
     WHERE d.classid = 'pg_catalog.pg_class'::regclass AND d.deptype = 'e'
       AND n.nspname = ${schemaCol} AND k.relname = ${tableCol})`;

const notExtensionSchema = (schemaCol) => `NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_depend AS d
      JOIN pg_catalog.pg_namespace AS n ON n.oid = d.objid
     WHERE d.classid = 'pg_catalog.pg_namespace'::regclass AND d.deptype = 'e'
       AND n.nspname = ${schemaCol})`;

const columnsSql = () => `
SELECT c.table_schema, c.table_name, t.table_type, c.column_name, c.ordinal_position,
       c.data_type, c.udt_name, c.is_nullable, c.column_default, c.is_identity,
       c.character_maximum_length, c.numeric_precision, c.numeric_scale
  FROM information_schema.columns AS c
  JOIN information_schema.tables AS t
    ON t.table_catalog = c.table_catalog AND t.table_schema = c.table_schema AND t.table_name = c.table_name
 WHERE c.table_catalog = current_database()
   AND ${schemaFilter('c.table_schema')}
   AND ${notExtensionRelation('c.table_schema', 'c.table_name')}
 ORDER BY c.table_schema, c.table_name, c.ordinal_position`;

const keysSql = () => `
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
   AND ${schemaFilter('tc.table_schema')}
   AND ${notExtensionRelation('tc.table_schema', 'tc.table_name')}`;

const isAutoIncrement = (row) => row.is_identity === 'YES' || /^nextval\(/.test(String(row.column_default || ''));

const extractSchema = async (conn) => {
  const handle = acquire(conn);
  try {
    const { client } = await handle.ready;
    const columns = (await client.query(columnsSql())).rows || [];
    const keys = (await client.query(keysSql())).rows || [];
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
        columnProperties: [],
        autoincrement: isAutoIncrement(row),
        primaryKey: sequence > 0,
        nullable: row.is_nullable === 'YES',
        foreignKeys: foreign.get(columnKey(row)) || [],
      });
    });
    return { tables: Array.from(tables.values()) };
  } catch (error) {
    throw new Error(messageOf(error));
  } finally {
    handle.release();
  }
};

const listSchemas = async (conn) => {
  await validate(conn);
  let client = null;
  try {
    client = await connectNew({ ...toConfig(conn), options: optionsOf(conn, { searchPath: false }) });
    const result = await client.query(
      `SELECT schema_name FROM information_schema.schemata WHERE ${schemaFilter('schema_name')} AND ${notExtensionSchema('schema_name')} ORDER BY schema_name`,
    );
    return result.rows.map((row) => row.schema_name);
  } catch (error) {
    throw new Error(messageOf(error));
  } finally {
    if (client) client.end().catch(() => {});
  }
};

// The direct and pooled host of one endpoint are the same database.
const sameTarget = (a, b) =>
  directHostOf(a.host).toLowerCase() === directHostOf(b.host).toLowerCase() &&
  portOf(a) === portOf(b) &&
  databaseOf(a) === databaseOf(b);

const nameHint = (conn) => {
  const endpoint = endpointIdOf(conn.host);
  if (conn.database && conn.database !== DEFAULT_DATABASE) return conn.database;
  return endpoint || conn.host || conn.name;
};

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to Neon, serverless PostgreSQL (PostgreSQL 14 to 17 on Neon\'s storage). ' +
  'Write PostgreSQL SQL: double-quoted identifiers, lower-case folding, LIMIT n OFFSET m, CTEs, window functions, JSONB. ' +
  'A Neon project has branches (copy-on-write copies of the data, made in the Neon console or API, not with SQL); each branch has its own compute endpoint and databases. ' +
  'An idle compute is suspended and the first statement may take a few seconds while it wakes. ' +
  'When the connection is pooled (PgBouncer in transaction mode), there is no session state between statements: SET, temporary tables, ' +
  'prepared statements by name, LISTEN and advisory session locks do not carry over; qualify table names with their schema. ' +
  'Extensions such as pgvector (CREATE EXTENSION vector), postgis and pg_stat_statements are available with CREATE EXTENSION.';

// ------------------------------------------------------- the Neon API

let apiBase = NEON_API_BASE;
let fetchImpl = (...args) => fetch(...args);

const apiGet = async (apiKey, path) => {
  const key = trimmed(apiKey);
  if (!key) throw new Error('A Neon API key is needed (Neon console: Account settings > API keys)');
  const response = await fetchImpl(`${apiBase}${path}`, {
    headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
  });
  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (!response.ok) {
    if (response.status === 401) throw new Error('The Neon API refused the API key (401)');
    if (response.status === 404) throw new Error('Not found in the Neon API (404): check the project id');
    throw new Error(`The Neon API answered ${response.status}${body && body.message ? `: ${body.message}` : ''}`);
  }
  return body || {};
};

const listProjects = async ({ apiKey }) => {
  const body = await apiGet(apiKey, '/projects?limit=100');
  return (body.projects || []).map((p) => ({ id: p.id, name: p.name || p.id, region: p.region_id || '' }));
};

// The branches of a project with the host of each one's read-write compute
// endpoint, so picking a branch fills the host.
const listBranches = async ({ apiKey, projectId }) => {
  const project = trimmed(projectId);
  if (!project) throw new Error('The Neon project id is required (Project settings > General, e.g. cool-rain-12345678)');
  const id = encodeURIComponent(project);
  const [branches, endpoints] = await Promise.all([
    apiGet(apiKey, `/projects/${id}/branches`),
    apiGet(apiKey, `/projects/${id}/endpoints`),
  ]);
  const byBranch = new Map();
  (endpoints.endpoints || []).forEach((ep) => {
    const current = byBranch.get(ep.branch_id);
    // A read-write endpoint wins over a read replica.
    if (!current || (ep.type === 'read_write' && current.type !== 'read_write')) byBranch.set(ep.branch_id, ep);
  });
  return (branches.branches || []).map((b) => {
    const ep = byBranch.get(b.id);
    return {
      id: b.id,
      name: b.name || b.id,
      default: Boolean(b.default || b.primary),
      host: ep ? ep.host : null,
      endpointId: ep ? ep.id : null,
      endpointState: ep ? ep.current_state || null : null,
    };
  });
};

const listDatabases = async ({ apiKey, projectId, branchId }) => {
  if (!trimmed(projectId) || !trimmed(branchId)) throw new Error('Pick a project and a branch first');
  const body = await apiGet(
    apiKey,
    `/projects/${encodeURIComponent(trimmed(projectId))}/branches/${encodeURIComponent(trimmed(branchId))}/databases`,
  );
  return (body.databases || []).map((d) => ({ name: d.name, owner: d.owner_name || '' }));
};

// ---------------------------------------------------------------- activate

const answer = (fn) => async (_event, args) => {
  try {
    return { ok: true, items: await fn(args || {}) };
  } catch (error) {
    return { ok: false, error: (error && error.message) || String(error) };
  }
};

exports.activate = (api) => {
  if (api.log) log = api.log;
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
  api.ipc.handle('neon:list-schemas', answer((conn) => listSchemas(conn)));
  api.ipc.handle('neon:list-projects', answer(listProjects));
  api.ipc.handle('neon:list-branches', answer(listBranches));
  api.ipc.handle('neon:list-databases', answer(listDatabases));
  log.info('Neon connections are available');
};

exports.deactivate = () => closeAllClients();

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a SELECT with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// A derived table does not keep the order of an ORDER BY inside it, so the
// cap is put on the query itself instead.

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
  isNeonHost,
  endpointIdOf,
  isPooledHost,
  pooledHostOf,
  directHostOf,
  hostOf,
  optionsOf,
  isWakeError,
  connectNew,
  cancelPacket,
  sendCancelRequest,
  listProjects,
  listBranches,
  listDatabases,
  NEON_API_BASE,
  DEFAULT_DATABASE,
  setDriver: (fake) => {
    driver = fake;
  },
  setRetryDelay: (ms) => {
    retryDelayMs = ms;
  },
  setCancelSender: (fn) => {
    cancelSender = fn || sendCancelRequest;
  },
  setApiBase: (base) => {
    apiBase = base || NEON_API_BASE;
  },
  setFetch: (fn) => {
    fetchImpl = fn || ((...args) => fetch(...args));
  },
  setLog: (fn) => {
    log = fn || { info() {}, warn() {} };
  },
};
