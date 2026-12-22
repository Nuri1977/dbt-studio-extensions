// Main-process half of the MonetDB extension: how Studio reaches a MonetDB
// database through monetdbd (port 50000 by default) or an mserver5 of its
// own.
//
// Everything goes over MonetDB's MAPI protocol (version 9, the text
// protocol its own clients speak) with Node's own net and crypto modules,
// so the extension has no driver to bundle and installs as it is. The
// protocol is written here: the blocks of up to 8190 bytes, the
// challenge-response sign-in with salted password hashes (and the
// "merovingian" proxy round that monetdbd asks for, or a redirect to
// another server), the handshake options, client info, the query command
// and its answers (&1 tables, &2 counts, &3 schema changes, &6 further
// rows through Xexport) and their tab-separated rows.
//
// A statement in the SQL Editor is MonetDB SQL: SELECT, WITH, INSERT,
// UPDATE, DELETE, MERGE, CREATE ... and the rest, sent to the server as
// written; the server runs several statements separated by ; in turn.
// Each run opens its own connection with auto-commit and closes it at the
// end.
//
// A saved connection looks like:
//   { type: 'monetdb', name, host, port, database, username, password,
//     schema, showSystemTables, queryTimeout }
//
// There is no dbt adapter for MonetDB on PyPI, so the extension offers no
// dbt profile.

const net = require('node:net');
const crypto = require('node:crypto');

const DEFAULT_PORT = 50000;
const DEFAULT_USER = 'monetdb';
const CONNECT_TIMEOUT_MS = 30000;
// The most rows a result shows.
const MAX_ROWS = 10000;
// Rows asked for in the first answer and in each Xexport after it.
const FETCH_SIZE = 1000;
// MAPI blocks carry at most this many bytes.
const BLOCK_SIZE = 8190;
// Sign-in rounds (proxy rounds and redirects) before giving up.
const MAX_REDIRECTS = 10;
const CLIENT_NAME = 'Rosetta Studio';
const CLIENT_LIBRARY = 'rosetta-studio.monetdb 0.1.0';

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'monetdb',
  displayName: 'MonetDB',
  aliases: ['monetdb'],
  // There is no dbt adapter for MonetDB.
  capabilities: { dbt: false },
  // MonetDB SQL: "double quoted" names, unquoted names are kept in lower
  // case, LIMIT n caps a SELECT.
  sql: { rules: { quote: 'double', folding: 'lower', limit: 'limit' } },
  lineageDialect: 'generic',
};

const trimmed = (value) => (value == null ? '' : String(value).trim());
const hostOf = (conn) => trimmed(conn.host).replace(/^[a-z]+:\/\//i, '').replace(/[/:].*$/, '');
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const databaseOf = (conn) => trimmed(conn.database);
const userOf = (conn) => trimmed(conn.username) || DEFAULT_USER;
const schemaOf = (conn) => trimmed(conn.schema);
const timeoutOf = (conn) => {
  const seconds = Number(conn.queryTimeout);
  return Number.isInteger(seconds) && seconds > 0 ? seconds : 0;
};
const quoteName = (name) => `"${String(name).replace(/"/g, '""')}"`;
const literal = (value) => `'${String(value).replace(/'/g, "''")}'`;

// --------------------------------------------------------- the protocol

// Password hashes the client can answer with, the strongest first.
const HASHES = { SHA512: 'sha512', SHA384: 'sha384', SHA256: 'sha256', SHA224: 'sha224', SHA1: 'sha1', MD5: 'md5', RIPEMD160: 'ripemd160' };
const HASH_ORDER = ['SHA512', 'SHA384', 'SHA256', 'SHA224', 'SHA1', 'MD5'];
const available = new Set(crypto.getHashes());

// The challenge: salt:server:protocol:hashes:endianness:password hash:
// and, from an mserver5, extra fields such as sql=6, BINARY=1, OOBINTR=1
// and CLIENTINFO.
const parseChallenge = (text) => {
  const fields = String(text).replace(/\n$/, '').split(':');
  if (fields.length < 6) throw Object.assign(new Error('The server did not send a MonetDB challenge'), { code: 'ENOTMAPI' });
  const extra = fields.slice(6).filter(Boolean);
  const sql = extra.map((field) => /^sql=(\d+)$/.exec(field)).find(Boolean);
  return {
    salt: fields[0],
    server: fields[1],
    protocol: Number(fields[2]),
    hashes: fields[3].split(',').filter(Boolean),
    endian: fields[4],
    passwordHash: fields[5],
    optionsLevel: sql ? Number(sql[1]) : 0,
    clientInfo: extra.includes('CLIENTINFO'),
  };
};

// The answer: the password hashed with the server's password hash, then
// with the salt and the strongest hash both sides know.
const loginResponse = (challenge, conn, options) => {
  if (challenge.protocol !== 9) {
    throw Object.assign(new Error(`The server speaks MAPI protocol ${challenge.protocol}; this extension speaks protocol 9 (MonetDB 11.x)`), { code: 'EPROTOCOL' });
  }
  const passwordAlgorithm = HASHES[challenge.passwordHash];
  if (!passwordAlgorithm || !available.has(passwordAlgorithm)) {
    throw Object.assign(new Error(`The server hashes passwords with ${challenge.passwordHash}, which this computer does not offer`), { code: 'EPROTOCOL' });
  }
  const algorithm = HASH_ORDER.find((name) => challenge.hashes.includes(name) && available.has(HASHES[name]));
  if (!algorithm) throw Object.assign(new Error(`None of the server's hashes (${challenge.hashes.join(', ')}) is offered here`), { code: 'EPROTOCOL' });
  const password = crypto.createHash(passwordAlgorithm).update(String(conn.password || ''), 'utf8').digest('hex');
  const hash = crypto.createHash(HASHES[algorithm]).update(password + challenge.salt, 'utf8').digest('hex');
  // Handshake options, as far as the server's level goes: auto_commit (1),
  // reply_size (2), size_header (3), columnar_protocol (4), time_zone (5).
  const wanted = [
    [1, `auto_commit=1`],
    [2, `reply_size=${options.replySize}`],
    [3, 'size_header=1'],
    [5, `time_zone=${options.timeZone}`],
  ];
  const handshake = challenge.optionsLevel ? wanted.filter(([level]) => level <= challenge.optionsLevel).map(([, text]) => text).join(',') : '';
  return `LIT:${userOf(conn)}:{${algorithm}}${hash}:sql:${options.database}::${handshake}:\n`;
};

// The machine's offset from UTC in seconds, as the server takes it.
const localTimeZone = () => -new Date().getTimezoneOffset() * 60;

class Client {
  constructor(socket) {
    this.chunks = [];
    this.length = 0;
    this.waiting = null;
    this.closed = false;
    this.error = null;
    this.remark = `studio-${crypto.randomBytes(8).toString('hex')}`;
    this.clientInfo = false;
    this.attach(socket);
  }

  attach(socket) {
    this.socket = socket;
    socket.on('data', (chunk) => {
      this.chunks.push(chunk);
      this.length += chunk.length;
      this.pump();
    });
    socket.on('error', (error) => {
      this.error = error;
      this.pump();
    });
    socket.on('close', () => {
      this.closed = true;
      this.pump();
    });
  }

  // A whole message: blocks of [2-byte little-endian (length << 1 | last)]
  // and their bytes, up to the block marked last.
  pump() {
    if (!this.waiting) return;
    const buffer = this.chunks.length === 1 ? this.chunks[0] : Buffer.concat(this.chunks, this.length);
    this.chunks = [buffer];
    let at = 0;
    const parts = [];
    let complete = false;
    while (buffer.length >= at + 2) {
      const header = buffer.readUInt16LE(at);
      const size = header >> 1;
      if (buffer.length < at + 2 + size) break;
      parts.push(buffer.subarray(at + 2, at + 2 + size));
      at += 2 + size;
      if (header & 1) {
        complete = true;
        break;
      }
    }
    if (complete) {
      const rest = buffer.subarray(at);
      this.chunks = rest.length ? [rest] : [];
      this.length = rest.length;
      const { resolve } = this.waiting;
      this.waiting = null;
      resolve(Buffer.concat(parts).toString('utf8'));
      return;
    }
    if (this.error || this.closed) {
      const { reject } = this.waiting;
      this.waiting = null;
      reject(this.error || Object.assign(new Error('The server closed the connection'), { code: 'ECLOSED' }));
    }
  }

  readMessage() {
    return new Promise((resolve, reject) => {
      this.waiting = { resolve, reject };
      this.pump();
    });
  }

  writeMessage(text) {
    const bytes = Buffer.from(text, 'utf8');
    const parts = [];
    for (let at = 0; ; at += BLOCK_SIZE) {
      const piece = bytes.subarray(at, at + BLOCK_SIZE);
      const last = at + BLOCK_SIZE >= bytes.length;
      const header = Buffer.alloc(2);
      header.writeUInt16LE((piece.length << 1) | (last ? 1 : 0));
      parts.push(header, piece);
      if (last) break;
    }
    this.socket.write(Buffer.concat(parts));
  }

  async command(text) {
    this.writeMessage(text);
    return this.readMessage();
  }

  // The sign-in: answer each challenge until the server takes the login.
  // monetdbd may ask for a second round ("^mapi:merovingian://proxy") or
  // send the client to another server ("^mapi:monetdb://host:port/db").
  async login(conn, reconnect, { replySize }) {
    let database = databaseOf(conn);
    for (let round = 0; round < MAX_REDIRECTS; round += 1) {
      const challenge = parseChallenge(await this.readMessage());
      this.writeMessage(loginResponse(challenge, conn, { database, replySize, timeZone: localTimeZone() }));
      const answer = await this.readMessage();
      const errors = errorLines(answer);
      if (errors.length) throw serverError(errors, { login: true });
      const redirect = /^\^mapi:(\S+)/m.exec(answer);
      if (!redirect) {
        this.clientInfo = challenge.clientInfo;
        this.optionsLevel = challenge.optionsLevel;
        if (!challenge.optionsLevel) await this.command(`Xreply_size ${replySize}`);
        return this;
      }
      const target = redirect[1];
      if (/^merovingian:\/\/proxy/.test(target)) continue;
      const other = /^monetdb:\/\/([^:/]+)(?::(\d+))?(?:\/([^?]+))?/.exec(target);
      if (!other) throw Object.assign(new Error(`The server sent the client to ${target}, which this extension cannot follow`), { code: 'EREDIRECT' });
      this.socket.removeAllListeners();
      this.socket.destroy();
      this.chunks = [];
      this.length = 0;
      this.closed = false;
      this.error = null;
      this.attach(await reconnect(other[1], Number(other[2]) || DEFAULT_PORT));
      if (other[3]) database = decodeURIComponent(other[3]);
    }
    throw Object.assign(new Error('The server redirected the sign-in too many times'), { code: 'EREDIRECT' });
  }

  // Names this connection in sys.sessions, so Stop can find its query.
  async sendClientInfo() {
    if (!this.clientInfo) return;
    const lines = [`ApplicationName=${CLIENT_NAME}`, `ClientLibrary=${CLIENT_LIBRARY}`, `ClientRemark=${this.remark}`, `ClientPid=${process.pid}`];
    const answer = await this.command(`Xclientinfo ${lines.join('\n')}\n`);
    if (errorLines(answer).length) this.clientInfo = false;
  }

  // One SQL command: its answers, in order.
  async sql(text) {
    const answer = await this.command(`s${text}\n;`);
    return parseAnswer(answer);
  }

  // More rows of an open result.
  async exportRows(result, offset, count) {
    const answer = await this.command(`Xexport ${result.id} ${offset} ${count}`);
    const parsed = parseAnswer(answer, result);
    return parsed.length ? parsed[parsed.length - 1].rows : [];
  }

  destroy() {
    this.closed = true;
    this.socket.destroy();
  }
}

// ----------------------------------------------------- reading answers

// "!42000!syntax error, ..." lines, or "!InvalidCredentialsException:..."
const errorLines = (text) =>
  String(text)
    .split('\n')
    .filter((line) => line.startsWith('!'))
    .map((line) => line.slice(1));

const serverError = (lines, extra = {}) => {
  const messages = [];
  let sqlState = null;
  lines.forEach((line) => {
    const coded = /^([0-9A-Z]{5})!(.*)$/.exec(line);
    let message = coded ? coded[2] : line;
    if (coded && !sqlState) sqlState = coded[1];
    // Java-style prefixes from the server's sign-in check.
    message = message.replace(/^[A-Za-z]+Exception:[A-Za-z_.]+:/, '').trim();
    if (message && !messages.includes(message)) messages.push(message);
  });
  return Object.assign(new Error(messages.join('\n') || 'MonetDB error'), { sqlState, server: true, ...extra });
};

// Integer types whose values may pass 2^53.
const INTEGER_TYPES = new Set(['tinyint', 'smallint', 'int', 'bigint', 'hugeint', 'oid', 'serial', 'bigserial', 'wrd', 'lng']);
const FLOAT_TYPES = new Set(['real', 'double', 'float']);
const STRING_TYPES = new Set(['varchar', 'char', 'clob', 'json', 'url', 'str', 'xml']);

const wholeNumber = (text) => {
  if (!/^-?\d+$/.test(text)) return text;
  const value = Number(text);
  return Number.isSafeInteger(value) ? value : text;
};

// Undoes the server's escapes: \\ \" \' \n \t \r \f \b, octal \ooo and
// \xHH, \uXXXX.
const unescape = (text) => {
  if (!text.includes('\\')) return text;
  let out = '';
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch !== '\\' || i + 1 >= text.length) {
      out += ch;
      continue;
    }
    const next = text[i + 1];
    i += 1;
    if (next === 'n') out += '\n';
    else if (next === 't') out += '\t';
    else if (next === 'r') out += '\r';
    else if (next === 'f') out += '\f';
    else if (next === 'b') out += '\b';
    else if (/[0-7]/.test(next) && /^[0-7]{3}$/.test(text.slice(i, i + 3))) {
      out += String.fromCharCode(parseInt(text.slice(i, i + 3), 8));
      i += 2;
    } else if (next === 'x' && /^[0-9a-fA-F]{2}$/.test(text.slice(i + 1, i + 3))) {
      out += String.fromCharCode(parseInt(text.slice(i + 1, i + 3), 16));
      i += 2;
    } else if (next === 'u' && /^[0-9a-fA-F]{4}$/.test(text.slice(i + 1, i + 5))) {
      out += String.fromCharCode(parseInt(text.slice(i + 1, i + 5), 16));
      i += 4;
    } else out += next;
  }
  return out;
};

// One value of a row as a grid cell.
const convert = (raw, quoted, type) => {
  if (quoted) return unescape(raw);
  if (raw === 'NULL') return null;
  const t = String(type || '').toLowerCase();
  if (INTEGER_TYPES.has(t)) return wholeNumber(raw);
  if (FLOAT_TYPES.has(t)) {
    const value = Number(raw);
    return Number.isFinite(value) ? value : raw;
  }
  if (t === 'boolean') return raw === 'true' ? true : raw === 'false' ? false : raw;
  if (t === 'blob') return `0x${raw.toLowerCase()}`;
  // decimal (kept as text, every digit), dates, times, intervals, uuid,
  // inet and the rest as the server writes them.
  return raw;
};

// "[ 1,\t"a\tb",\tNULL\t]": values separated by ",\t", strings quoted.
const parseRow = (line, types) => {
  const values = [];
  let i = line.startsWith('[ ') ? 2 : 1;
  const end = line.endsWith('\t]') ? line.length - 2 : line.endsWith(']') ? line.length - 1 : line.length;
  while (i <= end) {
    let raw;
    let quoted = false;
    if (line[i] === '"') {
      quoted = true;
      let j = i + 1;
      while (j < end && line[j] !== '"') j += line[j] === '\\' ? 2 : 1;
      raw = line.slice(i + 1, j);
      i = j + 1;
    } else {
      let j = line.indexOf(',\t', i);
      if (j < 0 || j > end) j = end;
      raw = line.slice(i, j);
      i = j;
    }
    values.push(convert(raw, quoted, types[values.length]));
    if (line.startsWith(',\t', i)) i += 2;
    else break;
  }
  return values;
};

const headerValues = (line) => {
  const hash = line.lastIndexOf(' # ');
  return { key: line.slice(hash + 3).trim(), values: line.slice(2, hash).split(',\t').map((value) => value.trim()) };
};

// The answers of one command:
//   &1 id rows columns rows-here ...  a table, then % headers and rows
//   &2 count last-id ...              rows changed
//   &3 ...                            a schema change
//   &4 t|f                            auto-commit switched
//   &5 id ...                         a prepared statement (shown as a table)
//   &6 id columns rows offset         more rows of an open table
// Lines starting with ! are errors; they end the command.
const parseAnswer = (text, open = null) => {
  const results = [];
  const errors = [];
  let current = null;
  for (const line of String(text).split('\n')) {
    if (!line) continue;
    const head = line[0];
    if (head === '&') {
      const parts = line.slice(1).split(' ');
      const kind = parts[0];
      if (kind === '1' || kind === '5') {
        current = { kind: 'table', id: Number(parts[1]), total: Number(parts[2]), columnCount: Number(parts[3]), here: Number(parts[4]), names: [], types: [], tables: [], sizes: [], rows: [] };
        results.push(current);
      } else if (kind === '6') {
        current = { ...(open || {}), kind: 'table', id: Number(parts[1]), offset: Number(parts[4]), rows: [] };
        results.push(current);
      } else if (kind === '2') {
        current = { kind: 'count', count: Number(parts[1]) };
        results.push(current);
      } else if (kind === '3') {
        current = { kind: 'schema' };
        results.push(current);
      } else {
        current = null;
      }
    } else if (head === '%' && current && current.kind === 'table') {
      const { key, values } = headerValues(line);
      if (key === 'name') current.names = values;
      else if (key === 'type') current.types = values;
      else if (key === 'table_name') current.tables = values;
      else if (key === 'typesizes') current.sizes = values.map((value) => value.split(' ').map(Number));
    } else if (head === '[' && current && current.kind === 'table') {
      current.rows.push(parseRow(line, current.types));
    } else if (head === '=' && current && current.kind === 'table') {
      current.rows.push([line.slice(1)]);
    } else if (head === '!') {
      errors.push(line.slice(1));
    }
  }
  if (errors.length) throw serverError(errors);
  return results;
};

// --------------------------------------------------------- connections

// Opens a socket. Replaced in the tests.
const realConnect = (host, port) =>
  new Promise((resolve, reject) => {
    const socket = net.connect({ host, port });
    socket.setNoDelay(true);
    const timer = setTimeout(() => {
      socket.destroy();
      reject(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT', address: host, port }));
    }, CONNECT_TIMEOUT_MS);
    socket.once('connect', () => {
      clearTimeout(timer);
      socket.removeAllListeners('error');
      resolve(socket);
    });
    socket.once('error', (error) => {
      clearTimeout(timer);
      if (!error.address) Object.assign(error, { address: host, port });
      reject(error);
    });
  });

let connector = null;
const connect = (host, port) => (connector || realConnect)(host, port);

// A signed-in client with the connection's settings. The sign-in has the
// same time limit as reaching the server.
const openClient = async (conn, { replySize = FETCH_SIZE, settings = true } = {}) => {
  const host = hostOf(conn);
  const socket = await connect(host, portOf(conn));
  const client = new Client(socket);
  let timer = null;
  try {
    await Promise.race([
      client.login(conn, (otherHost, otherPort) => connect(otherHost, otherPort), { replySize }),
      new Promise((_resolve, reject) => {
        timer = setTimeout(
          () => reject(Object.assign(new Error('handshake timeout'), { code: 'EHANDSHAKE', address: host, port: portOf(conn) })),
          CONNECT_TIMEOUT_MS,
        );
      }),
    ]);
    clearTimeout(timer);
    if (settings) {
      await client.sendClientInfo();
      const setup = [];
      if (timeoutOf(conn)) setup.push(`CALL sys.setquerytimeout(${timeoutOf(conn)})`);
      if (schemaOf(conn)) setup.push(`SET SCHEMA ${quoteName(schemaOf(conn))}`);
      if (setup.length) await client.sql(setup.join(';\n'));
    }
  } catch (error) {
    client.destroy();
    throw error;
  } finally {
    clearTimeout(timer);
  }
  return client;
};

const withClient = async (conn, work, options) => {
  const client = await openClient(conn, options);
  try {
    return await work(client);
  } finally {
    client.destroy();
  }
};

// Stop: on a connection of its own, finds the running queries of the
// session named by this connection's client remark in sys.queue() and
// ends each with CALL sys.stop(tag).
const STOP_TIME_LIMIT_MS = 5000;
const stopOnServer = async (conn, remark) => {
  let other = null;
  const work = (async () => {
    other = await openClient({ ...conn, queryTimeout: '' }, { replySize: 100, settings: false });
    const [found] = await other.sql(
      `SELECT q.tag FROM sys.queue() q JOIN sys.sessions s ON s.sessionid = q.sessionid WHERE s.remark = ${literal(remark)} AND q.status = 'running'`,
    );
    const tags = found && found.rows ? found.rows.map((row) => row[0]) : [];
    for (const tag of tags) await other.sql(`CALL sys.stop(${Number(tag)})`);
    return tags.length;
  })();
  let timer = null;
  try {
    return await Promise.race([work, new Promise((resolve) => (timer = setTimeout(() => resolve(0), STOP_TIME_LIMIT_MS)))]);
  } catch {
    return 0;
  } finally {
    clearTimeout(timer);
    if (other) other.destroy();
  }
};

// ------------------------------------------------------------- errors

// Errors in words a user can act on.
const messageOf = (error, conn) => {
  if (!error) return 'Unknown error';
  const where = `${(error && error.address) || hostOf(conn || {}) || 'the host'}:${(error && error.port) || portOf(conn || {})}`;
  if (error.code === 'ECONNREFUSED') {
    return `Nothing answers at ${where}. Is monetdbd running (monetdbd start <dbfarm>) with listenaddr open to this computer, and is this its port (50000 by default)?`;
  }
  if (error.code === 'ENOTFOUND') return `The host ${error.hostname || error.address || ''} was not found`;
  if (error.code === 'ETIMEDOUT') return `Could not reach ${where} within 30 seconds`;
  if (error.code === 'EHANDSHAKE') return `${where} did not answer the MonetDB sign-in within 30 seconds. Is this a MonetDB port?`;
  if (error.code === 'ENOTMAPI') return `${where} does not speak MonetDB's protocol. Is this the monetdbd port (50000 by default)?`;
  if (error.code === 'ECLOSED' || error.code === 'ECONNRESET' || error.code === 'EPIPE') {
    return `The server closed the connection. Is ${where} a MonetDB port?`;
  }
  const text = String(error.message || error);
  const hints = [];
  if (/invalid credentials/i.test(text)) hints.push('Check the user and password (the first user of a new database is monetdb).');
  if (/no such database/i.test(text)) hints.push(`Is the database name right? "monetdb status" on the server lists its databases; "monetdb create ${databaseOf(conn || {}) || '<name>'}" makes one.`);
  if (/under maintenance|is locked/i.test(text)) hints.push(`The database is locked for maintenance: "monetdb release ${databaseOf(conn || {}) || '<name>'}" on the server opens it.`);
  if (/aborted due to timeout/i.test(text) && conn && timeoutOf(conn)) hints.push(`This connection's query timeout (${timeoutOf(conn)} s) ended it.`);
  const code = error.sqlState ? ` (SQLSTATE ${error.sqlState})` : '';
  const message = `${text}${code}`;
  return hints.length ? `${message}\n${hints.join('\n')}` : message;
};

// ------------------------------------------------- the SQL statements

// Studio's notebooks cap a cell with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// The wrapper is taken off and the cell runs as written, with the cap as
// the most rows read, so an ORDER BY inside holds and a statement that is
// not a SELECT still runs.
const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;

function studioPaging(sql) {
  if (typeof sql !== 'string') return { sql, cap: null };
  const wrapped = ROW_CAP_WRAPPER.exec(sql);
  if (!wrapped) return { sql, cap: null };
  return { sql: wrapped[1].replace(/[\s;]+$/, ''), cap: Number(wrapped[2]) };
}

// Text that holds no statement: blanks, ; and comments.
const isEmptySql = (sql) =>
  !String(sql)
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ')
    .replace(/[\s;]+/g, '');

// MonetDB's type names as SQL type names in the grid.
const TYPE_NAMES = {
  int: 'INTEGER',
  tinyint: 'TINYINT',
  smallint: 'SMALLINT',
  bigint: 'BIGINT',
  hugeint: 'HUGEINT',
  oid: 'OID',
  decimal: 'DECIMAL',
  real: 'REAL',
  double: 'DOUBLE',
  boolean: 'BOOLEAN',
  varchar: 'VARCHAR',
  char: 'CHAR',
  clob: 'CLOB',
  blob: 'BLOB',
  date: 'DATE',
  time: 'TIME',
  timetz: 'TIME WITH TIME ZONE',
  timestamp: 'TIMESTAMP',
  timestamptz: 'TIMESTAMP WITH TIME ZONE',
  sec_interval: 'INTERVAL SECOND',
  day_interval: 'INTERVAL DAY',
  month_interval: 'INTERVAL MONTH',
  uuid: 'UUID',
  json: 'JSON',
  url: 'URL',
  inet: 'INET',
};
const gridType = (type) => TYPE_NAMES[String(type || '').toLowerCase()] || String(type || '').toUpperCase();

// A result as a grid. Duplicate and empty names get a suffix.
const toTable = (result, rows) => {
  const names = [];
  const count = Math.max(result.names.length, rows.length ? rows[0].length : 0);
  for (let index = 0; index < count; index += 1) {
    const raw = result.names[index];
    const base = raw == null || raw === '' ? `column${index + 1}` : String(raw);
    let label = base;
    let n = 2;
    while (names.includes(label)) {
      label = `${base}_${n}`;
      n += 1;
    }
    names.push(label);
  }
  return {
    fields: names.map((name, index) => {
      const type = String(result.types[index] || '').toLowerCase();
      // A VARCHAR without a length (CLOB, STRING, TEXT) has 0 digits.
      const digits = result.sizes && result.sizes[index] ? result.sizes[index][0] : null;
      return { name, type: type === 'varchar' && digits === 0 ? 'CLOB' : gridType(type) };
    }),
    data: rows.map((row) => Object.fromEntries(names.map((name, index) => [name, row[index] === undefined ? null : row[index]]))),
  };
};

// The grid of a command: the last answer, with more rows read through
// Xexport up to the cap.
const runSql = async (client, sql, { cap, isCancelled }) => {
  const results = await client.sql(sql);
  const last = results[results.length - 1];
  if (!last) return { fields: [], data: [], rowCount: 0 };
  if (last.kind === 'count') return { fields: [], data: [], rowCount: Math.max(last.count, 0) };
  if (last.kind !== 'table') return { fields: [], data: [], rowCount: 0 };
  const rows = last.rows.slice(0, cap);
  while (rows.length < Math.min(cap, last.total) && !(isCancelled && isCancelled())) {
    const more = await client.exportRows(last, rows.length, Math.min(FETCH_SIZE, cap - rows.length));
    if (!more.length) break;
    rows.push(...more);
  }
  const table = toTable(last, rows.slice(0, cap));
  return { ...table, rowCount: table.data.length };
};

// ----------------------------------------------------- what Studio calls

const validate = async (conn) => {
  if (!hostOf(conn)) throw new Error('Host is required');
  if (conn.port !== undefined && conn.port !== '' && conn.port !== null) {
    const port = Number(conn.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Port must be a number between 1 and 65535');
    }
  }
  if (!databaseOf(conn)) throw new Error('Database is required: its name on the server, such as demo');
  if (/[\s:;/@]/.test(databaseOf(conn))) throw new Error('Database is the name only (such as demo): no URL, host or port');
  if (conn.queryTimeout !== undefined && conn.queryTimeout !== '' && conn.queryTimeout !== null) {
    const seconds = Number(conn.queryTimeout);
    if (!Number.isInteger(seconds) || seconds < 0) throw new Error('Query timeout must be a whole number of seconds (0 for none)');
  }
};

// Test Connection: the sign-in, the settings and SELECT 1.
const test = async (conn) => {
  await validate(conn);
  try {
    return await withClient(conn, async (client) => {
      const table = await runSql(client, 'SELECT 1', { cap: 1 });
      return Boolean(table.data[0] && Number(Object.values(table.data[0])[0]) === 1);
    }, { replySize: 10 });
  } catch (error) {
    throw new Error(messageOf(error, conn));
  }
};

// Stop answers at once: the server is asked to stop the running query of
// this connection, and the connection is dropped.
const query = async (conn, studioSql, ctx) => {
  const paged = studioPaging(studioSql);
  const text = String(paged.sql || '');
  const cap = Math.min(paged.cap || MAX_ROWS, MAX_ROWS);
  let cancelled = false;
  let client = null;
  let resolveCancelled = null;
  const cancelledAnswer = new Promise((resolve) => {
    resolveCancelled = resolve;
  });
  if (ctx && ctx.onCancelable) {
    ctx.onCancelable(async () => {
      if (cancelled) return;
      cancelled = true;
      resolveCancelled({ success: false, error: 'Query cancelled' });
      const open = client;
      if (open && open.clientInfo) await stopOnServer(conn, open.remark);
      if (open) open.destroy();
    });
  }
  const work = (async () => {
    try {
      await validate(conn);
      if (isEmptySql(text)) return { success: true, data: [], fields: [], rowCount: 0 };
      client = await openClient(conn, { replySize: Math.min(cap, FETCH_SIZE) });
      if (cancelled) return { success: false, error: 'Query cancelled' };
      const table = await runSql(client, text, { cap, isCancelled: () => cancelled });
      if (cancelled) return { success: false, error: 'Query cancelled' };
      return { success: true, data: table.data, fields: table.fields, rowCount: table.rowCount };
    } catch (error) {
      if (cancelled) return { success: false, error: 'Query cancelled' };
      return { success: false, error: messageOf(error, conn) };
    } finally {
      if (client) client.destroy();
    }
  })();
  return Promise.race([work, cancelledAnswer]);
};

// ------------------------------------------------------------ Data tree

// Every row of a catalog query, as objects keyed by column name.
const catalog = async (client, sql) => {
  const table = await runSql(client, sql, { cap: Number.MAX_SAFE_INTEGER });
  return table.data;
};

// VARCHAR(40), DECIMAL(10,2), CLOB, TIMESTAMP: as MonetDB SQL names them.
// The catalog keeps bits for whole numbers in type_digits, and 0 for a
// VARCHAR without a length (CLOB, TEXT, STRING).
const typeLabel = (column) => {
  const raw = String(column.type || '').toLowerCase();
  const digits = Number(column.type_digits) || 0;
  const scale = Number(column.type_scale) || 0;
  if (raw === 'varchar') return digits ? `VARCHAR(${digits})` : 'CLOB';
  if (raw === 'char') return digits ? `CHAR(${digits})` : 'CHAR';
  if (raw === 'decimal') return `DECIMAL(${digits},${scale})`;
  if (raw === 'blob' && digits) return `BLOB(${digits})`;
  return gridType(raw);
};

const TABLE_TYPES_VIEW = new Set([1, 11, 31]);

// The Data tree: every schema's tables and views (system tables only with
// "Show system tables"), with columns in order, types, nullability,
// AUTO_INCREMENT (a default from a sequence), primary keys and foreign
// keys, from sys.schemas, sys.tables, sys.columns, sys.keys and
// sys.objects.
const extractSchema = async (conn) => {
  const system = conn.showSystemTables ? '' : ' WHERE t.system = false';
  try {
    return await withClient(conn, async (client) => {
      const tables = await catalog(
        client,
        `SELECT t.id, s.name AS schema_name, t.name AS table_name, t.type FROM sys.tables t JOIN sys.schemas s ON s.id = t.schema_id${system}` +
          `${system ? ' AND' : ' WHERE'} t.type NOT IN (30, 31) ORDER BY s.name, t.name`,
      );
      const columns = await catalog(
        client,
        `SELECT c.table_id, c.name, c.type, c.type_digits, c.type_scale, c."null" AS nullable, c."default" AS default_value, c.number` +
          ` FROM sys.columns c JOIN sys.tables t ON t.id = c.table_id${system} ORDER BY c.table_id, c.number`,
      );
      const primary = await catalog(
        client,
        'SELECT k.table_id, o.name AS column_name, o.nr FROM sys.keys k JOIN sys.objects o ON o.id = k.id WHERE k.type = 0',
      );
      const foreign = await catalog(
        client,
        'SELECT k.table_id, k.name AS key_name, o.name AS column_name, o.nr, ps.name AS ref_schema, pt.name AS ref_table, po.name AS ref_column' +
          ' FROM sys.keys k JOIN sys.objects o ON o.id = k.id JOIN sys.keys pk ON pk.id = k.rkey' +
          ' JOIN sys.objects po ON po.id = pk.id AND po.nr = o.nr JOIN sys.tables pt ON pt.id = pk.table_id' +
          ' JOIN sys.schemas ps ON ps.id = pt.schema_id WHERE k.type = 2',
      );
      const key = (tableId, column) => `${tableId}.${column}`;
      const primaryOf = new Map(primary.map((p) => [key(p.table_id, p.column_name), (Number(p.nr) || 0) + 1]));
      const foreignOf = new Map();
      foreign.forEach((f) => {
        const id = key(f.table_id, f.column_name);
        const list = foreignOf.get(id) || [];
        list.push({ name: f.key_name, schema: f.ref_schema, tableName: f.ref_table, columnName: f.ref_column, keySeq: (Number(f.nr) || 0) + 1 });
        foreignOf.set(id, list);
      });
      const byTable = new Map();
      columns.forEach((c) => {
        const list = byTable.get(c.table_id) || [];
        list.push(c);
        byTable.set(c.table_id, list);
      });
      return {
        tables: tables.map((t) => ({
          name: t.table_name,
          schema: t.schema_name,
          type: TABLE_TYPES_VIEW.has(Number(t.type)) ? 'VIEW' : 'TABLE',
          columns: (byTable.get(t.id) || []).map((c, index) => {
            const sequence = primaryOf.get(key(t.id, c.name)) || 0;
            const raw = String(c.type || '').toLowerCase();
            const digits = Number(c.type_digits) || 0;
            return {
              name: c.name,
              typeName: typeLabel(c),
              ordinalPosition: index + 1,
              primaryKeySequenceId: sequence,
              columnDisplaySize: /^(var)?char$/.test(raw) ? digits : 0,
              scale: Number(c.type_scale) || 0,
              precision: raw === 'decimal' ? digits : 0,
              columnProperties: [],
              autoincrement: /^next value for /i.test(String(c.default_value || '')),
              primaryKey: sequence > 0,
              nullable: c.nullable !== false,
              foreignKeys: foreignOf.get(key(t.id, c.name)) || [],
            };
          }),
        })),
      };
    }, { replySize: FETCH_SIZE, settings: false });
  } catch (error) {
    throw new Error(messageOf(error, conn));
  }
};

// The form's schema picker: the schemas of the database, user schemas
// first.
const listSchemas = async (conn) =>
  withClient(conn, async (client) => {
    const rows = await catalog(client, 'SELECT name, system FROM sys.schemas ORDER BY system, name');
    return rows.map((row) => row.name);
  }, { replySize: 1000, settings: false });

const sameTarget = (a, b) =>
  hostOf(a).toLowerCase() === hostOf(b).toLowerCase() && portOf(a) === portOf(b) && databaseOf(a) === databaseOf(b);

const nameHint = (conn) => databaseOf(conn) || hostOf(conn).split('.')[0] || conn.name;

const agentHint = (conn) =>
  '\n\n## Dialect Specifics\nYou are connected to MonetDB, a column store; write MonetDB SQL. ' +
  `Unqualified tables are looked up in ${schemaOf(conn || {}) ? `the schema ${schemaOf(conn)}` : "the user's default schema (sys for the monetdb user)"}; ` +
  'name another schema\'s table as schema.table. Unquoted names fold to lower case; quote others with "double quotes". ' +
  'LIMIT n OFFSET m (or SAMPLE n) caps a SELECT; a SELECT needs no FROM. WITH (also RECURSIVE), window functions, MERGE, ' +
  'GROUP BY ROLLUP/CUBE/GROUPING SETS, AUTO_INCREMENT and SERIAL columns, sequences, HUGEINT, DECIMAL up to 38 digits, ' +
  'TIMESTAMP WITH TIME ZONE, INTERVAL, UUID, JSON (json.filter, json.text), INET and URL types, string functions such as ' +
  'SPLITPART, generate_series(a, b) and COPY INTO are available. The catalog is sys.schemas, sys.tables (system = false for ' +
  'user tables), sys.columns, sys.keys and sys.objects, and information_schema. Each run is its own session with auto-commit.';

exports.activate = (api) => {
  // From here on Studio can save, test and query MonetDB connections and
  // show their tables. There is no dbt adapter, so there is no dbt profile.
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
    dispose: () => {},
    integrations: {},
  });
  // The form's schema picker. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('monetdb:list-schemas', async (_event, conn) => {
    try {
      await validate(conn || {});
      return { ok: true, items: await listSchemas(conn || {}) };
    } catch (error) {
      return { ok: false, error: messageOf(error, conn || {}) };
    }
  });
  api.log.info('MonetDB connections are available');
};

exports.deactivate = () => {};

// For the extension's own tests.
exports.internals = {
  descriptor,
  validate,
  test,
  query,
  extractSchema,
  listSchemas,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  studioPaging,
  isEmptySql,
  toTable,
  typeLabel,
  gridType,
  parseChallenge,
  loginResponse,
  parseAnswer,
  parseRow,
  unescape,
  convert,
  serverError,
  stopOnServer,
  Client,
  MAX_ROWS,
  FETCH_SIZE,
  BLOCK_SIZE,
  setConnector: (fn) => {
    connector = fn;
  },
};
