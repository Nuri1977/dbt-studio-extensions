// Main-process half of the Exasol extension: how Studio reaches an Exasol
// database (on premises, the exasol/docker-db container, or Exasol SaaS).
//
// Queries go through Exasol's WebSocket JSON API
// (github.com/exasol/websocket-api, protocol version 3), the protocol
// Exasol's own pyexasol and JavaScript drivers use. The WebSocket client is
// `ws`, bundled into vendor/ws.js: Studio runs this file in Electron 31
// (Node 20), which has no stable global WebSocket, and Node's own one could
// not take TLS options anyway. The extension has no native parts and
// installs as it is. `.build/` holds what rebuilds vendor/ws.js.
//
// A saved connection looks like:
//   { type: 'exasol', name, host, port, username, password, schema,
//     encryption, verifyCertificate, fingerprint, schemaFilter }
//
// Exasol has one database per cluster and schemas inside it, so the
// connection names a schema: queries start there and dbt builds models there.

const crypto = require('node:crypto');
const os = require('node:os');

const VERSION = '0.1.0';
const DEFAULT_PORT = 8563;
const DEFAULT_USER = 'sys';
const CLIENT_IDLE_MS = 5 * 60 * 1000;
const CONNECT_TIMEOUT_MS = 30 * 1000;
// The grid gets at most this many rows of one result set. Exasol keeps a
// larger result on the server and hands it out in pieces (`fetch`); the
// pieces after this cap are not fetched and the result set is closed, so a
// SELECT on a billion-row table neither waits for nor holds every row.
const MAX_ROWS = 10000;
// How much one `fetch` asks for (Exasol's maximum is 64 MiB).
const FETCH_BYTES = 4 * 1024 * 1024;

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'exasol',
  displayName: 'Exasol',
  aliases: ['exa'],
  capabilities: { dbt: true },
  sql: { rules: { quote: 'double', folding: 'upper', limit: 'limit' } },
  lineageDialect: 'exasol',
};

const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const hostOf = (conn) => String(conn.host || '').trim();
const schemaOf = (conn) => String(conn.schema || '').trim();
// TLS is on unless switched off: Exasol 7.1 and later accept only TLS
// connections by default.
const encryptionOf = (conn) => conn.encryption !== false;
// The certificate fingerprint (SHA-256 of the server certificate, in hex),
// as Exasol's drivers take it after the host: host/<fingerprint>:port.
// `nocertcheck` turns the check off, as in Exasol's drivers.
const fingerprintOf = (conn) => String(conn.fingerprint || '').trim().replace(/:/g, '').toUpperCase();
const isTemplated = (value) => typeof value === 'string' && value.includes('{{');
// Studio sets db-password-<name> before a dbt command only when the keystore
// holds a password. dbt stops on an env_var that is not set, so the password
// reference gets an empty default: {{ env_var("db-password-x", "") }}.
const withEmptyDefault = (ref) =>
  typeof ref === 'string' ? ref.replace(/^\{\{\s*env_var\((["'])([^"']+)\1\)\s*\}\}$/, '{{ env_var("$2", "") }}') : ref;
const quoteName = (name) => `"${String(name).replace(/"/g, '""')}"`;
const quoteText = (text) => `'${String(text).replace(/'/g, "''")}'`;
// A name as Exasol reads it unquoted is folded to upper case, as dbt-exasol
// writes it (no quoting). Other names are used as written, quoted.
const SIMPLE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const schemaSql = (schema) => (SIMPLE_NAME.test(schema) ? schema.toUpperCase() : quoteName(schema));
const folded = (name) => (SIMPLE_NAME.test(name) ? name.toUpperCase() : name);
// The schemas the Data tree shows: a comma-separated list, empty for all.
const schemaFilterOf = (conn) =>
  String(conn.schemaFilter || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
    .map(folded);

// ------------------------------------------------------------------ dbt

// The adapter `dbt-exasol` (type `exasol`), maintained by Exasol. It
// connects with pyexasol over the same WebSocket API. `dsn` is host:port,
// or host/<fingerprint>:port to pin the server certificate.
const dsnOf = (conn) => {
  const fingerprint = fingerprintOf(conn);
  const pinned = encryptionOf(conn) && fingerprint ? `/${fingerprint === 'NOCERTCHECK' ? 'nocertcheck' : fingerprint}` : '';
  return `${hostOf(conn)}${pinned}:${portOf(conn)}`;
};

// Whether the client checks the server certificate against the computer's
// certificate authorities. A pinned fingerprint replaces that check (a
// self-signed certificate is then accepted when its fingerprint matches).
const checksCertificate = (conn) => encryptionOf(conn) && Boolean(conn.verifyCertificate) && !fingerprintOf(conn);

const dbtSupport = {
  adapterType: 'exasol',
  adapterPackage: 'dbt-exasol',
  toProfileOutput: (conn, refs) => ({
    type: 'exasol',
    dsn: dsnOf(conn),
    user: refs.env('user'),
    password: withEmptyDefault(refs.env('password')),
    // Exasol has one database; dbt-exasol names it DB (its default).
    dbname: 'DB',
    schema: schemaOf(conn),
    encryption: encryptionOf(conn),
    // dbt-exasol checks the certificate unless told otherwise, and a local
    // server's certificate is self-signed.
    validate_server_certificate: checksCertificate(conn),
    threads: 4,
  }),
  // For a dbt project that is cloned or imported: the connection settings
  // of its profiles.yml. Secrets are asked for.
  fromProfileOutput: (output) => {
    const dsn = String(output.dsn || '').split(',')[0].trim();
    const match = /^(.*?)(?:\/([0-9A-Za-z]+))?(?::(\d+))?$/.exec(dsn) || [];
    const encryption = output.encryption === undefined ? true : output.encryption !== false && output.encryption !== 'false';
    const result = {
      host: match[1] || '',
      port: Number(match[3]) || DEFAULT_PORT,
      schema: output.schema || '',
      encryption,
      verifyCertificate:
        encryption && output.validate_server_certificate !== false && output.validate_server_certificate !== 'false',
      fingerprint: match[2] || '',
    };
    if (result.fingerprint) result.verifyCertificate = false;
    const user = output.user || output.username;
    if (user && !isTemplated(user)) result.username = user;
    return result;
  },
};

// ------------------------------------------------------------- Rosetta

// Exasol's JDBC driver (com.exasol.jdbc.EXADriver) takes
// jdbc:exa:<host>[/<fingerprint>]:<port>[;<property>=<value>]...
// The user name and password are not in the URL: Studio writes them to
// main.conf as `${db-user-<name>}` and `${db-password-<name>}`.
const rosettaSupport = {
  toJdbcUrl: (conn) => {
    const properties = [];
    if (schemaOf(conn)) properties.push(`schema=${folded(schemaOf(conn))}`);
    if (!encryptionOf(conn)) properties.push('encryption=0');
    else if (!checksCertificate(conn) && !fingerprintOf(conn)) properties.push('validateservercertificate=0');
    return `jdbc:exa:${dsnOf(conn)}${properties.map((item) => `;${item}`).join('')}`;
  },
};

// --------------------------------------------------- the WebSocket API

let WebSocketImpl = null;
const loadWebSocket = () => {
  if (!WebSocketImpl) WebSocketImpl = require('./vendor/ws.js');
  return WebSocketImpl;
};

// Exasol sends integers of up to 18 digits as JSON numbers; JSON.parse
// would round those beyond 2^53. Before parsing, such integers are turned
// into strings, so they reach the grid as Exasol sent them.
const protectBigIntegers = (text) => {
  if (!/\d{16}/.test(text)) return text;
  let out = '';
  let last = 0;
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (c === '"') {
      i += 1;
      while (i < n) {
        if (text[i] === '\\') i += 2;
        else if (text[i] === '"') {
          i += 1;
          break;
        } else i += 1;
      }
    } else if (c === '-' || (c >= '0' && c <= '9')) {
      const start = i;
      i += 1;
      while (i < n && /[0-9eE.+-]/.test(text[i])) i += 1;
      const token = text.slice(start, i);
      if (/^-?\d+$/.test(token) && !Number.isSafeInteger(Number(token))) {
        out += `${text.slice(last, start)}"${token}"`;
        last = i;
      }
    } else i += 1;
  }
  return out + text.slice(last);
};
const parseMessage = (data) => JSON.parse(protectBigIntegers(typeof data === 'string' ? data : data.toString('utf8')));

class ExasolError extends Error {
  constructor(message, sqlCode) {
    super(message);
    this.sqlCode = sqlCode;
  }
}

// The SHA-256 fingerprint of the certificate a TLS socket received, in
// upper-case hex: what Exasol shows as the certificate fingerprint.
const certificateFingerprint = (socket) => {
  const certificate = socket && socket.getPeerCertificate ? socket.getPeerCertificate(true) : null;
  if (!certificate || !certificate.raw) return '';
  return crypto.createHash('sha256').update(certificate.raw).digest('hex').toUpperCase();
};

// One login session on one WebSocket. Exasol answers the commands of a
// session one at a time and in order, so commands wait for each other here;
// only abortQuery is sent at once (Exasol reads it while a statement runs,
// and does not answer it).
class Session {
  constructor(socket) {
    this.socket = socket;
    this.waiting = [];
    this.queue = Promise.resolve();
    this.closed = false;
    this.onClose = null;
    this.schemaError = null;
    socket.on('message', (data) => this.receive(data));
    socket.on('close', () => this.fail(new ExasolError('The connection to Exasol was closed')));
    socket.on('error', (error) => this.fail(error));
  }

  receive(data) {
    let message;
    try {
      message = parseMessage(data);
    } catch {
      return;
    }
    // Anything else (a heartbeat) is not an answer.
    if (!message || typeof message.status !== 'string') return;
    const waiter = this.waiting.shift();
    if (!waiter) return;
    if (message.status === 'ok') waiter.resolve(message);
    else {
      const exception = message.exception || {};
      waiter.reject(new ExasolError(exception.text || 'Exasol reported an error', exception.sqlCode));
    }
  }

  fail(error) {
    if (!this.closed) {
      this.closed = true;
      if (this.onClose) this.onClose();
    }
    const waiting = this.waiting;
    this.waiting = [];
    waiting.forEach((waiter) => waiter.reject(error));
  }

  // Sends one command and waits for its answer.
  send(command) {
    if (this.closed) return Promise.reject(new ExasolError('The connection to Exasol was closed'));
    return new Promise((resolve, reject) => {
      this.waiting.push({ resolve, reject });
      try {
        this.socket.send(JSON.stringify(command));
      } catch (error) {
        this.waiting.pop();
        reject(error);
      }
    });
  }

  // Runs `work(session)` after the work queued before it.
  exclusive(work) {
    const turn = this.queue.then(() => work(this));
    this.queue = turn.catch(() => {});
    return turn;
  }

  abort() {
    if (this.closed) return;
    try {
      this.socket.send(JSON.stringify({ command: 'abortQuery' }));
    } catch {
      // The socket is gone; so is the statement.
    }
  }

  async close() {
    if (this.closed) return;
    // `disconnect` ends the session on the server at once; the socket is
    // closed whether or not it answers.
    const bye = this.send({ command: 'disconnect' }).catch(() => {});
    await Promise.race([bye, new Promise((resolve) => setTimeout(resolve, 1000))]);
    this.closed = true;
    try {
      this.socket.close();
    } catch {
      // Already closed.
    }
  }
}

const socketUrl = (conn) => {
  const host = hostOf(conn);
  const bracketed = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
  return `${encryptionOf(conn) ? 'wss' : 'ws'}://${bracketed}:${portOf(conn)}`;
};

// The settings that make two connections the same session.
const sessionKey = (conn) =>
  JSON.stringify([
    hostOf(conn).toLowerCase(),
    portOf(conn),
    conn.username || '',
    conn.password || '',
    schemaOf(conn),
    encryptionOf(conn),
    checksCertificate(conn),
    fingerprintOf(conn),
  ]);

const openSocket = (conn) =>
  new Promise((resolve, reject) => {
    const WebSocket = loadWebSocket();
    const options = {
      handshakeTimeout: CONNECT_TIMEOUT_MS,
      perMessageDeflate: false,
      maxPayload: 256 * 1024 * 1024,
    };
    if (encryptionOf(conn)) options.rejectUnauthorized = checksCertificate(conn);
    let socket;
    try {
      socket = new WebSocket(socketUrl(conn), options);
    } catch (error) {
      reject(error);
      return;
    }
    const failed = (error) => {
      socket.removeAllListeners('open');
      reject(error);
    };
    socket.once('error', failed);
    socket.once('open', () => {
      socket.removeListener('error', failed);
      // A connection the server drops later must not stop Studio.
      socket.on('error', () => {});
      const fingerprint = fingerprintOf(conn);
      if (encryptionOf(conn) && fingerprint && fingerprint !== 'NOCERTCHECK') {
        const actual = certificateFingerprint(socket._socket);
        if (actual !== fingerprint) {
          socket.terminate();
          reject(
            new ExasolError(
              `The server certificate's fingerprint is ${actual || 'unknown'}, not the ${fingerprint} this connection expects`,
            ),
          );
          return;
        }
      }
      resolve(socket);
    });
  });

const withTimeout = (promise, ms, message) => {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new ExasolError(message)), ms);
      if (timer.unref) timer.unref();
    }),
  ]).finally(() => clearTimeout(timer));
};

// Opens a socket, logs in and opens the connection's schema.
const connectNew = async (conn) => {
  let socket = null;
  let session = null;
  try {
    socket = await openSocket(conn);
    session = new Session(socket);
    const login = async () => {
      const { responseData } = await session.send({ command: 'login', protocolVersion: 3 });
      // The password goes RSA-encrypted (PKCS#1 v1.5) with the key the
      // server just sent, base64-encoded, as the protocol asks.
      const password = crypto
        .publicEncrypt(
          { key: responseData.publicKeyPem, padding: crypto.constants.RSA_PKCS1_PADDING },
          Buffer.from(String(conn.password || ''), 'utf8'),
        )
        .toString('base64');
      await session.send({
        username: String(conn.username || ''),
        password,
        useCompression: false,
        driverName: `rosetta-studio-exasol ${VERSION}`,
        clientName: 'Rosetta Studio',
        clientVersion: VERSION,
        clientOs: `${os.platform()} ${os.release()}`,
        clientRuntime: `Node.js ${process.version}`,
        attributes: {
          autocommit: true,
          // Heartbeats while a long statement runs, so proxies keep the
          // socket open.
          feedbackInterval: 10,
        },
      });
    };
    await withTimeout(login(), CONNECT_TIMEOUT_MS, 'Exasol did not answer the login in time');
    // Logging in with a schema that does not exist yet fails the whole
    // login, and dbt creates the schema on its first run. So the schema is
    // opened after the login, and a missing one is only remembered.
    const schema = schemaOf(conn);
    if (schema) {
      try {
        await session.send({ command: 'execute', sqlText: `OPEN SCHEMA ${schemaSql(schema)}` });
      } catch (error) {
        session.schemaError = error;
      }
    }
    return session;
  } catch (error) {
    if (session) session.fail(error);
    if (socket) {
      try {
        socket.terminate();
      } catch {
        // Already closed.
      }
    }
    throw error;
  }
};

// One session per distinct connection settings, reused for queries; a
// session unused for five minutes is closed.
const clients = new Map();
let sweeper = null;

const closeClient = async (key) => {
  const entry = clients.get(key);
  if (!entry) return;
  clients.delete(key);
  try {
    await (await entry.session).close();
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

const acquire = (conn) => {
  const key = sessionKey(conn);
  let entry = clients.get(key);
  if (!entry) {
    entry = { session: connectNew(conn), active: 0, lastUsed: Date.now() };
    clients.set(key, entry);
    const current = entry;
    entry.session
      .then((session) => {
        // A session the server closed (timeout, restart) is not reused;
        // the next query opens a new one.
        session.onClose = () => {
          if (clients.get(key) === current) clients.delete(key);
        };
      })
      .catch(() => {
        if (clients.get(key) === current) clients.delete(key);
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
  return { session: entry.session, release };
};

const closeAllClients = async () => {
  if (sweeper) {
    clearInterval(sweeper);
    sweeper = null;
  }
  await Promise.all(Array.from(clients.keys()).map(closeClient));
};

const messageOf = (error) => {
  if (!error) return 'Unknown error';
  // ws reports a refused TLS certificate in Node's words.
  if (/self[- ]signed|unable to verify|certificate/i.test(error.message || '') && error.code) {
    return `${error.message}. Turn off "Verify the server certificate" or give the certificate fingerprint for a self-signed certificate.`;
  }
  return error.message || String(error);
};

// ---------------------------------------------------- result sets

// A column's type as Exasol writes it: DECIMAL(18,2), VARCHAR(50) UTF8, ...
const typeLabel = (dataType) => {
  if (!dataType || !dataType.type) return 'UNKNOWN';
  const t = dataType.type;
  if (t === 'DECIMAL') return `DECIMAL(${dataType.precision},${dataType.scale})`;
  if (t === 'VARCHAR' || t === 'CHAR') return `${t}(${dataType.size})${dataType.characterSet ? ` ${dataType.characterSet}` : ''}`;
  if (t === 'TIMESTAMP' && dataType.withLocalTimeZone) return 'TIMESTAMP WITH LOCAL TIME ZONE';
  if (t === 'HASHTYPE' && dataType.size) return `HASHTYPE(${dataType.size} BYTE)`;
  if (t === 'GEOMETRY' && dataType.srid !== undefined) return `GEOMETRY(${dataType.srid})`;
  if (t === 'INTERVAL YEAR TO MONTH') return `INTERVAL YEAR(${dataType.precision}) TO MONTH`;
  if (t === 'INTERVAL DAY TO SECOND') return `INTERVAL DAY(${dataType.precision}) TO SECOND(${dataType.fraction})`;
  return t;
};

// Column names for a row object: SQL allows repeated ones (SELECT 1, 1).
const uniqueNames = (columns) => {
  const seen = new Map();
  return columns.map((column, index) => {
    const base = column && column.name ? column.name : `column${index + 1}`;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
};

// Exasol sends data column by column: data[column][row]. DECIMAL values
// with a scale, and integers beyond 2^53, come as text; dates and
// timestamps as the text Exasol sent (session time zone, no shifting).
const appendColumns = (target, data, columnCount) => {
  for (let c = 0; c < columnCount; c += 1) {
    const values = (data && data[c]) || [];
    for (let r = 0; r < values.length; r += 1) target[c].push(values[r]);
  }
};

const toCell = (value) => (value !== null && typeof value === 'object' ? JSON.stringify(value) : value);

// Reads a result set into rows: the rows in the answer, then `fetch` for
// the rest up to MAX_ROWS. The server's copy is closed afterwards.
const readResultSet = async (session, resultSet) => {
  const columns = resultSet.columns || [];
  const total = Number(resultSet.numRows) || 0;
  const wanted = Math.min(total, MAX_ROWS);
  const values = columns.map(() => []);
  appendColumns(values, resultSet.data, columns.length);
  const handle = resultSet.resultSetHandle;
  if (handle !== undefined && handle !== null) {
    try {
      let have = values.length ? values[0].length : 0;
      while (have < wanted) {
        const { responseData } = await session.send({
          command: 'fetch',
          resultSetHandle: handle,
          startPosition: have,
          numBytes: FETCH_BYTES,
        });
        const got = Number(responseData && responseData.numRows) || 0;
        if (!got) break;
        appendColumns(values, responseData.data, columns.length);
        have += got;
      }
    } finally {
      await session.send({ command: 'closeResultSet', resultSetHandles: [handle] }).catch(() => {});
    }
  }
  const names = uniqueNames(columns);
  const rowCount = Math.min(values.length ? values[0].length : 0, MAX_ROWS);
  const data = [];
  for (let r = 0; r < rowCount; r += 1) {
    const row = {};
    names.forEach((name, c) => {
      const value = values[c][r];
      row[name] = toCell(value === undefined ? null : value);
    });
    data.push(row);
  }
  return {
    success: true,
    data,
    fields: names.map((name, index) => ({ name, type: typeLabel(columns[index].dataType) })),
    rowCount: data.length,
  };
};

// ------------------------------------------------- statements of a run

// Splits a run into statements at semicolons outside strings, quoted names
// and comments. Exasol's `execute` takes one statement.
const splitStatements = (sql) => {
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
    } else if (c === "'" || c === '"') {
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
    } else if (c === ';') {
      statements.push(sql.slice(start, i));
      start = i + 1;
      i += 1;
    } else i += 1;
  }
  statements.push(sql.slice(start));
  // Only comments and blanks are not a statement.
  const meaningful = (text) =>
    text
      .replace(/--[^\n]*/g, '')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .trim().length > 0;
  return statements.map((text) => text.trim()).filter(meaningful);
};

// Scripts and functions (Lua, Python, ...) have semicolons in their body;
// such a run goes to Exasol as it is, without the `/` line that ends it in
// EXAplus.
const isRoutineDefinition = (sql) =>
  /^\s*(?:--[^\n]*\n\s*|\/\*[\s\S]*?\*\/\s*)*CREATE\s+(?:OR\s+REPLACE\s+)?(?:[A-Z0-9_]+\s+)*(?:SCRIPT|FUNCTION)\b/i.test(sql);

const statementsOf = (sql) => {
  if (isRoutineDefinition(sql)) {
    const text = sql.trim();
    const slash = /\n\s*\/$/;
    return [slash.test(text) ? text.replace(slash, '') : text.replace(/;$/, '')];
  }
  const statements = splitStatements(sql);
  return statements.length ? statements : [sql];
};

// The answer of one or more statements: the last result is shown.
const toResult = async (session, responseData) => {
  const results = (responseData && responseData.results) || [];
  // Result sets other than the last are closed without being read.
  for (const result of results.slice(0, -1)) {
    const handle = result.resultSet && result.resultSet.resultSetHandle;
    if (handle !== undefined && handle !== null) {
      await session.send({ command: 'closeResultSet', resultSetHandles: [handle] }).catch(() => {});
    }
  }
  const last = results[results.length - 1];
  if (last && last.resultType === 'resultSet') return readResultSet(session, last.resultSet);
  return { success: true, data: [], fields: [], rowCount: Number(last && last.rowCount) || 0 };
};

// ----------------------------------------------------- what Studio calls

// Host, port, user and the TLS settings: enough to reach the server (the
// schema picker).
const validateServer = async (conn) => {
  if (!hostOf(conn)) throw new Error('Host is required');
  if (/[\s/]/.test(hostOf(conn))) throw new Error('The host cannot contain spaces or slashes (put a fingerprint in its own field)');
  if (conn.port !== undefined && conn.port !== '' && conn.port !== null) {
    const port = Number(conn.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Port must be a number between 1 and 65535');
    }
  }
  if (!conn.username || !String(conn.username).trim()) throw new Error('User is required');
  const fingerprint = fingerprintOf(conn);
  if (fingerprint) {
    if (!encryptionOf(conn)) throw new Error('A certificate fingerprint needs encryption (TLS) on');
    if (fingerprint !== 'NOCERTCHECK' && !/^[0-9A-F]{64}$/.test(fingerprint)) {
      throw new Error('The certificate fingerprint must be the 64 hex characters of its SHA-256 hash');
    }
  }
};

// A saved connection also names its schema: dbt builds models there.
const validate = async (conn) => {
  await validateServer(conn);
  if (!schemaOf(conn)) throw new Error('Schema is required');
};

// The test opens its own session, so new settings are really tried. A
// schema that does not exist yet is not an error: dbt creates it.
const test = async (conn) => {
  await validate(conn);
  let session = null;
  try {
    session = await connectNew(conn);
    const answer = await session.send({ command: 'execute', sqlText: 'SELECT 1 AS OK' });
    const result = answer.responseData.results[0];
    return Boolean(result && result.resultSet && Number(result.resultSet.data[0][0]) === 1);
  } catch (error) {
    throw new Error(messageOf(error));
  } finally {
    if (session) await session.close();
  }
};

const query = async (conn, studioSql, ctx) => {
  const sql = studioPaging(studioSql);
  let cancelled = false;
  let running = false;
  let handle = null;
  try {
    handle = acquire(conn);
    const session = await handle.session;
    if (ctx && ctx.onCancelable) {
      // Exasol stops a running statement on `abortQuery`, sent on the same
      // connection; the session stays open for the next statement.
      ctx.onCancelable(async () => {
        cancelled = true;
        if (running) session.abort();
      });
    }
    return await session.exclusive(async () => {
      if (cancelled) throw new ExasolError('Query cancelled');
      running = true;
      try {
        const statements = statementsOf(sql);
        const answer =
          statements.length === 1
            ? await session.send({ command: 'execute', sqlText: statements[0] })
            : await session.send({ command: 'executeBatch', sqlTexts: statements });
        return await toResult(session, answer.responseData);
      } finally {
        running = false;
      }
    });
  } catch (error) {
    return { success: false, error: cancelled ? 'Query cancelled' : messageOf(error) };
  } finally {
    if (handle) handle.release();
  }
};

// Runs one SELECT on a session and gives its rows as objects.
const select = async (session, sqlText) => {
  const answer = await session.send({ command: 'execute', sqlText });
  const result = await readResultSet(session, answer.responseData.results[0].resultSet);
  return result.data;
};

// Tables and views with their columns, from the EXA_ALL_* system views (the
// objects the user can see), with primary and foreign keys from
// EXA_ALL_CONSTRAINT_COLUMNS. Virtual schemas are left out: listing them
// asks the remote system. The connection's schema filter narrows the list.
const extractSchema = async (conn) => {
  const handle = acquire(conn);
  try {
    const session = await handle.session;
    const filter = schemaFilterOf(conn);
    const inFilter = (column) => (filter.length ? ` AND ${column} IN (${filter.map(quoteText).join(', ')})` : '');
    return await session.exclusive(async () => {
      const columnRows = await select(
        session,
        `SELECT COLUMN_SCHEMA, COLUMN_TABLE, COLUMN_OBJECT_TYPE, COLUMN_NAME, COLUMN_TYPE, COLUMN_ORDINAL_POSITION,
                COLUMN_MAXSIZE, COLUMN_NUM_PREC, COLUMN_NUM_SCALE, COLUMN_IS_NULLABLE, COLUMN_IDENTITY
           FROM SYS.EXA_ALL_COLUMNS
          WHERE COLUMN_SCHEMA NOT IN (SELECT SCHEMA_NAME FROM SYS.EXA_ALL_VIRTUAL_SCHEMAS)${inFilter('COLUMN_SCHEMA')}
          ORDER BY COLUMN_SCHEMA, COLUMN_TABLE, COLUMN_ORDINAL_POSITION`,
      );
      const constraintRows = await select(
        session,
        `SELECT CONSTRAINT_SCHEMA, CONSTRAINT_TABLE, CONSTRAINT_TYPE, CONSTRAINT_NAME, COLUMN_NAME, ORDINAL_POSITION,
                REFERENCED_SCHEMA, REFERENCED_TABLE, REFERENCED_COLUMN
           FROM SYS.EXA_ALL_CONSTRAINT_COLUMNS
          WHERE CONSTRAINT_TYPE IN ('PRIMARY KEY', 'FOREIGN KEY')${inFilter('CONSTRAINT_SCHEMA')}`,
      );
      const keyOf = (schema, table, column) => `${schema}\0${table}\0${column}`;
      const primary = new Map();
      const foreign = new Map();
      constraintRows.forEach((row) => {
        const key = keyOf(row.CONSTRAINT_SCHEMA, row.CONSTRAINT_TABLE, row.COLUMN_NAME);
        if (row.CONSTRAINT_TYPE === 'PRIMARY KEY') primary.set(key, Number(row.ORDINAL_POSITION) || 1);
        else {
          if (!foreign.has(key)) foreign.set(key, []);
          foreign.get(key).push({
            name: row.CONSTRAINT_NAME,
            schema: row.CONSTRAINT_SCHEMA,
            tableName: row.CONSTRAINT_TABLE,
            columnName: row.COLUMN_NAME,
            // Exasol has no ON DELETE actions.
            deleteRule: 'NO ACTION',
            primaryTableSchema: row.REFERENCED_SCHEMA,
            primaryTableName: row.REFERENCED_TABLE,
            primaryColumnName: row.REFERENCED_COLUMN,
          });
        }
      });
      const tables = new Map();
      columnRows.forEach((row) => {
        const tableKey = `${row.COLUMN_SCHEMA}\0${row.COLUMN_TABLE}`;
        if (!tables.has(tableKey)) {
          tables.set(tableKey, {
            name: row.COLUMN_TABLE,
            type: /VIEW/i.test(String(row.COLUMN_OBJECT_TYPE || '')) ? 'VIEW' : 'TABLE',
            schema: row.COLUMN_SCHEMA,
            columns: [],
          });
        }
        const key = keyOf(row.COLUMN_SCHEMA, row.COLUMN_TABLE, row.COLUMN_NAME);
        const sequence = primary.get(key) || 0;
        tables.get(tableKey).columns.push({
          name: row.COLUMN_NAME,
          typeName: String(row.COLUMN_TYPE || ''),
          ordinalPosition: Number(row.COLUMN_ORDINAL_POSITION),
          primaryKeySequenceId: sequence,
          columnDisplaySize: Number(row.COLUMN_MAXSIZE) || 0,
          scale: Number(row.COLUMN_NUM_SCALE) || 0,
          precision: Number(row.COLUMN_NUM_PREC) || 0,
          columnProperties: [],
          autoincrement: row.COLUMN_IDENTITY !== null && row.COLUMN_IDENTITY !== undefined && row.COLUMN_IDENTITY !== '',
          primaryKey: sequence > 0,
          // A view's columns have no nullability (NULL): shown as nullable.
          nullable: row.COLUMN_IS_NULLABLE !== false,
          foreignKeys: foreign.get(key) || [],
        });
      });
      return { tables: Array.from(tables.values()) };
    });
  } catch (error) {
    throw new Error(messageOf(error));
  } finally {
    handle.release();
  }
};

// The schemas the user can see, for the form's schema picker. It needs no
// schema yet.
const listSchemas = async (conn) => {
  await validateServer(conn);
  let session = null;
  try {
    session = await connectNew({ ...conn, schema: '' });
    const rows = await select(session, 'SELECT SCHEMA_NAME FROM SYS.EXA_ALL_SCHEMAS ORDER BY SCHEMA_NAME');
    return rows.map((row) => String(row.SCHEMA_NAME));
  } catch (error) {
    throw new Error(messageOf(error));
  } finally {
    if (session) await session.close();
  }
};

const sameTarget = (a, b) =>
  hostOf(a).toLowerCase() === hostOf(b).toLowerCase() &&
  portOf(a) === portOf(b) &&
  folded(schemaOf(a)) === folded(schemaOf(b));

const nameHint = (conn) => schemaOf(conn) || hostOf(conn) || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to Exasol, an in-memory MPP analytical database. ' +
  'Unquoted identifiers are folded to UPPER case; quote names with double quotes ("My Table") to keep their case. Strings use single quotes. ' +
  'Address objects as schema.table; there is one database, so there are no three-part names. OPEN SCHEMA name sets the default schema. ' +
  'Limit rows with LIMIT n [OFFSET m] (or LIMIT m, n). Cast with CAST(x AS type) or CONVERT(type, x): the :: cast does not exist. ' +
  'Types: DECIMAL(p,s) (integers are DECIMAL(18,0)), DOUBLE, VARCHAR(n), CHAR(n), BOOLEAN, DATE, TIMESTAMP, TIMESTAMP WITH LOCAL TIME ZONE, INTERVAL, GEOMETRY, HASHTYPE. ' +
  'There is no TEXT, INT64 or JSON type: use VARCHAR(2000000) and JSON_VALUE / JSON_EXTRACT. ' +
  'Date functions: ADD_DAYS, ADD_MONTHS, DAYS_BETWEEN, MONTHS_BETWEEN, TRUNC(date, \'MM\'), TO_CHAR, TO_DATE, CURRENT_DATE, SYSTIMESTAMP. ' +
  'Exasol supports QUALIFY, GROUP BY ROLLUP/CUBE, window functions, MERGE, CREATE OR REPLACE TABLE/VIEW, and the local alias reuse of a SELECT column in WHERE and GROUP BY. ' +
  'Primary and foreign keys are metadata (they can be DISABLED and are not enforced then); there are no indexes to create. ' +
  'Metadata is in SYS.EXA_ALL_TABLES, SYS.EXA_ALL_VIEWS, SYS.EXA_ALL_COLUMNS and SYS.EXA_ALL_SCHEMAS.';

exports.activate = (api) => {
  // From here on Studio can save, test and query Exasol connections, show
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
    dispose: () => {
      closeAllClients();
    },
    integrations: {
      'rosetta.dbt': dbtSupport,
      'rosetta.rosetta-cli': rosettaSupport,
    },
  });
  // The form's schema picker. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('exasol:list-schemas', async (_event, conn) => {
    try {
      return { ok: true, items: await listSchemas(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('Exasol connections are available');
};

exports.deactivate = () => closeAllClients();

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a SELECT with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// A derived table does not keep the order of an ORDER BY inside it, so the
// cap is put on the query itself instead. A query that already limits its
// rows is left wrapped.

// The words of `sql` outside parentheses, strings, quoted names and
// comments, upper case.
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
    } else if (c === "'" || c === '"') {
      // Exasol doubles a quote inside a string or name; no backslashes.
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
      while (j < sql.length && /[A-Za-z0-9_$#]/.test(sql[j])) j += 1;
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
  validateServer,
  test,
  query,
  extractSchema,
  listSchemas,
  sameTarget,
  nameHint,
  agentHint,
  uniqueNames,
  typeLabel,
  toCell,
  withEmptyDefault,
  studioPaging,
  splitStatements,
  statementsOf,
  protectBigIntegers,
  parseMessage,
  socketUrl,
  dsnOf,
  checksCertificate,
  closeAllClients,
  clients,
  MAX_ROWS,
  setWebSocket: (impl) => {
    WebSocketImpl = impl;
  },
};
