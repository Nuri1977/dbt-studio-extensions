// A small client for the InterSystems IRIS superserver (port 1972): the
// xDBC protocol that IRIS's own JDBC, ODBC and Python DB-API drivers speak.
// Written for this extension in plain JavaScript on Node's net and tls
// modules, so nothing native is bundled. It covers what Studio needs: sign
// in, run one SQL statement (a query or an update / DDL), read its columns
// and rows, and stop a running statement.
//
// Wire format, as the drivers use it:
//   message = 14-byte header + body
//   header  = length (uint32 LE, body only), message id (uint32 LE, odd,
//             +2 per request), statement id (uint32 LE; the top bit set on
//             a chunk that is followed by more), function code (2 bytes:
//             two letters in a request such as 'DQ', the SQLCODE as a
//             uint16 in an answer)
//   body    = items in IRIS's $LIST encoding (see encodeItem / ListReader)
//
// Results come back in ODBC select mode: dates as 'YYYY-MM-DD', times as
// 'HH:MM:SS', timestamps as 'YYYY-MM-DD HH:MM:SS', NULL as null.

const net = require('node:net');
const tls = require('node:tls');
const os = require('node:os');

const PROTOCOL_VERSION = 69;
const HEADER_SIZE = 14;

// $LIST item types.
const ITEM = {
  UNDEF: -1,
  PLACEHOLDER: 0,
  ASCII: 1,
  UNICODE: 2,
  POSINT: 4,
  NEGINT: 5,
  POSNUM: 6,
  NEGNUM: 7,
  DOUBLE: 8,
  COMPACT_DOUBLE: 9,
  OREF_ASCII: 25,
  OREF_UNICODE: 26,
};

// SQL types the server reports for a column (JDBC numbers, plus IRIS's own).
const SQL_TYPE = {
  BIGINT: -5,
  BINARY: -2,
  BIT: -7,
  CHAR: 1,
  DECIMAL: 3,
  DOUBLE: 8,
  FLOAT: 6,
  GUID: -11,
  INTEGER: 4,
  LONGVARBINARY: -4,
  LONGVARCHAR: -1,
  NUMERIC: 2,
  REAL: 7,
  SMALLINT: 5,
  DATE: 9,
  TIME: 10,
  TIMESTAMP: 11,
  TINYINT: -6,
  TYPE_DATE: 91,
  TYPE_TIME: 92,
  TYPE_TIMESTAMP: 93,
  VARBINARY: -3,
  VARCHAR: 12,
  WCHAR: -8,
  WLONGVARCHAR: -10,
  WVARCHAR: -9,
  DATE_HOROLOG: 1091,
  TIME_HOROLOG: 1092,
  TIMESTAMP_POSIX: 1093,
};
const SQL_TYPE_NAMES = Object.fromEntries(Object.entries(SQL_TYPE).map(([name, code]) => [code, name]));

// ------------------------------------------------------------ $LIST items

// The length prefix of an item: 1, 3 or 7 bytes, then the type byte.
const itemHead = (dataLength, type) => {
  const length = dataLength + 1;
  if (length + 1 <= 0xff) return Buffer.from([length + 1, type]);
  if (length <= 0xffff) return Buffer.from([0, length & 0xff, (length >> 8) & 0xff, type]);
  const head = Buffer.alloc(8);
  head.writeUInt32LE(length, 3);
  head[7] = type;
  return head;
};

const isLatin1 = (text) => {
  for (let i = 0; i < text.length; i += 1) if (text.charCodeAt(i) > 0xff) return false;
  return true;
};

const encodeString = (text) => {
  if (text.length === 0) return Buffer.from([3, ITEM.ASCII, 0]);
  if (isLatin1(text)) {
    const data = Buffer.from(text, 'latin1');
    return Buffer.concat([itemHead(data.length, ITEM.ASCII), data]);
  }
  const data = Buffer.from(text, 'utf16le');
  return Buffer.concat([itemHead(data.length, ITEM.UNICODE), data]);
};

const encodeInteger = (value) => {
  let n = BigInt(value);
  if (n > 0x7fffffffffffffffn || n < -0x8000000000000000n) return encodeString(n.toString());
  if (n === 0n) return Buffer.from([2, ITEM.POSINT]);
  const bytes = [];
  if (n > 0n) {
    while (n > 0n) {
      bytes.push(Number(n & 0xffn));
      n >>= 8n;
    }
    return Buffer.concat([itemHead(bytes.length, ITEM.POSINT), Buffer.from(bytes)]);
  }
  // Negative: as few bytes as hold it in two's complement; -1 has none.
  let length = 0;
  while (n < -(1n << BigInt(8 * length))) length += 1;
  let raw = (1n << BigInt(8 * length)) + n;
  for (let i = 0; i < length; i += 1) {
    bytes.push(Number(raw & 0xffn));
    raw >>= 8n;
  }
  return Buffer.concat([itemHead(bytes.length, ITEM.NEGINT), Buffer.from(bytes)]);
};

const encodeDouble = (value) => {
  const data = Buffer.alloc(8);
  data.writeDoubleLE(value);
  return Buffer.concat([itemHead(8, ITEM.DOUBLE), data]);
};

// One value as a $LIST item: null, a string, a whole number, a double or
// raw bytes.
const encodeItem = (value) => {
  if (value === null || value === undefined) return Buffer.from([2, ITEM.ASCII]);
  if (Buffer.isBuffer(value)) return Buffer.concat([itemHead(value.length, ITEM.ASCII), value]);
  if (typeof value === 'bigint') return encodeInteger(value);
  if (typeof value === 'boolean') return encodeInteger(value ? 1 : 0);
  if (typeof value === 'number') return Number.isInteger(value) ? encodeInteger(value) : encodeDouble(value);
  return encodeString(String(value));
};

// A whole number from little-endian bytes, as a Number when it is safe and
// a string otherwise.
const readUnsigned = (buffer, offset, length) => {
  let n = 0n;
  for (let i = length - 1; i >= 0; i -= 1) n = (n << 8n) | BigInt(buffer[offset + i]);
  return n;
};
const readSigned = (buffer, offset, length) => {
  if (length === 0) return -1n;
  return readUnsigned(buffer, offset, length) - (1n << BigInt(8 * length));
};
const bigToValue = (n) => (n >= BigInt(Number.MIN_SAFE_INTEGER) && n <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(n) : n.toString());

// digits × 10^exponent as plain decimal text, without rounding.
const decimalText = (digits, exponent) => {
  const negative = digits < 0n;
  let text = (negative ? -digits : digits).toString();
  if (exponent >= 0) {
    text = text === '0' ? '0' : text + '0'.repeat(exponent);
  } else {
    const places = -exponent;
    if (text.length <= places) text = '0'.repeat(places - text.length + 1) + text;
    text = `${text.slice(0, text.length - places)}.${text.slice(text.length - places)}`;
    // IRIS keeps numbers canonical: no trailing zeros.
    text = text.replace(/\.?0+$/, '');
  }
  return negative && text !== '0' ? `-${text}` : text;
};

// Reads the items of a $LIST buffer one after the other.
class ListReader {
  constructor(buffer, offset = 0, end = buffer.length) {
    this.buffer = buffer;
    this.offset = offset;
    this.end = end;
  }

  atEnd() {
    return this.offset >= this.end;
  }

  // The next item: { type, isNull, start, length }.
  nextItem() {
    const b = this.buffer;
    const o = this.offset;
    if (o >= this.end) throw new Error('IRIS answer ended early');
    if (b[o] === 0) {
      let length = b[o + 1] | (b[o + 2] << 8);
      let at = o + 3;
      if (length === 0) {
        length = b.readUInt32LE(o + 3);
        at = o + 7;
      }
      let type = b[at];
      if (type >= 32 && type < 64) type -= 32;
      this.offset = at + 1 + (length - 1);
      return { type, isNull: false, start: at + 1, length: length - 1 };
    }
    if (b[o] === 1) {
      this.offset = o + 1;
      return { type: ITEM.UNDEF, isNull: true, start: o + 1, length: 0 };
    }
    let type = b[o + 1];
    if (type >= 32 && type < 64) type -= 32;
    const length = b[o] - 2;
    this.offset = o + b[o];
    return {
      type,
      isNull: type === ITEM.PLACEHOLDER || (type === ITEM.ASCII && length === 0),
      start: o + 2,
      length,
    };
  }

  // The next value, decoded.
  next() {
    return decodeItem(this.buffer, this.nextItem());
  }

  raw(length) {
    const slice = this.buffer.subarray(this.offset, this.offset + length);
    this.offset += length;
    return slice;
  }
}

const decodeItem = (buffer, item) => {
  if (item.isNull) return null;
  const { start, length } = item;
  switch (item.type) {
    case ITEM.ASCII:
    case ITEM.OREF_ASCII:
      if (length === 1 && buffer[start] === 0) return '';
      return buffer.toString('latin1', start, start + length);
    case ITEM.UNICODE:
    case ITEM.OREF_UNICODE:
      return buffer.toString('utf16le', start, start + length);
    case ITEM.POSINT:
      return bigToValue(readUnsigned(buffer, start, length));
    case ITEM.NEGINT:
      return bigToValue(readSigned(buffer, start, length));
    case ITEM.POSNUM:
    case ITEM.NEGNUM: {
      const scale = buffer.readInt8(start);
      const digits =
        item.type === ITEM.POSNUM ? readUnsigned(buffer, start + 1, length - 1) : readSigned(buffer, start + 1, length - 1);
      return { decimal: decimalText(digits, scale) };
    }
    case ITEM.DOUBLE: {
      if (length === 8) return buffer.readDoubleLE(start);
      // A compact single: the low bytes that are zero are left out.
      const padded = Buffer.alloc(4);
      buffer.copy(padded, 4 - length, start, start + length);
      return padded.readFloatLE(0);
    }
    case ITEM.COMPACT_DOUBLE: {
      const padded = Buffer.alloc(8);
      buffer.copy(padded, 8 - length, start, start + length);
      return padded.readDoubleLE(0);
    }
    default:
      throw new Error(`IRIS sent a value of unknown type ${item.type}`);
  }
};

// ------------------------------------------------------------ messages

const message = (code, messageId, statementId, items) => {
  const body = Buffer.concat(items);
  const header = Buffer.alloc(HEADER_SIZE);
  header.writeUInt32LE(body.length, 0);
  header.writeUInt32LE(messageId >>> 0, 4);
  header.writeUInt32LE(statementId >>> 0, 8);
  header.write(code, 12, 2, 'latin1');
  return Buffer.concat([header, body]);
};

// The login obfuscation the drivers apply to the user name and password.
const scramble = (text) => {
  const n = text.length;
  if (n === 0) return null;
  const out = new Array(n);
  for (let i = 0; i < n; i += 1) {
    const rest = n - 1 - i;
    const c = text.charCodeAt(i);
    const t = (((c ^ 0xa7) & 0xff) + rest) & 0xff;
    out[rest] = String.fromCharCode((c & 0xff00) | (((t << 5) | (t >> 3)) & 0xff));
  }
  return out.join('');
};

// The SQLCODE of an answer: the header's code as a signed 16-bit number.
const sqlcodeOf = (code) => (code > 0x7fff ? code - 0x10000 : code);

class IrisError extends Error {
  constructor(text, sqlcode) {
    super(text);
    this.sqlcode = sqlcode;
  }
}

// The first word of a statement, after comments and an opening bracket.
const leadingKeyword = (sql) => {
  const text = String(sql)
    .replace(/^(\s+|--[^\n]*(\n|$)|\/\*[\s\S]*?\*\/)+/, '')
    .replace(/^\(+\s*/, '');
  const match = /^[A-Za-z]+/.exec(text);
  return match ? match[0].toUpperCase() : '';
};
// Statements that answer with rows (sent as a direct query, 'DQ'); the
// rest are sent as a direct update ('DU').
const isQuery = (sql) => ['SELECT', 'WITH', 'VALUES'].includes(leadingKeyword(sql));

class Connection {
  constructor(socket) {
    this.socket = socket;
    this.chunks = [];
    this.buffered = 0;
    this.waiters = [];
    this.failure = null;
    this.messageId = -1;
    this.statementId = 0;
    this.closed = false;
    this.busy = Promise.resolve();
    socket.on('data', (data) => {
      this.chunks.push(data);
      this.buffered += data.length;
      this.wake();
    });
    const fail = (error) => {
      if (!this.failure) this.failure = error;
      this.closed = true;
      this.wake();
    };
    socket.on('error', fail);
    socket.on('close', () => fail(Object.assign(new Error('The IRIS server closed the connection'), { code: 'ECONNRESET' })));
  }

  wake() {
    const waiters = this.waiters;
    this.waiters = [];
    waiters.forEach((fn) => fn());
  }

  // Exactly `length` bytes from the socket.
  async take(length) {
    while (this.buffered < length) {
      if (this.failure) throw this.failure;
      await new Promise((resolve) => this.waiters.push(resolve));
    }
    const all = this.chunks.length === 1 ? this.chunks[0] : Buffer.concat(this.chunks);
    const out = all.subarray(0, length);
    const rest = all.subarray(length);
    this.chunks = rest.length ? [rest] : [];
    this.buffered = rest.length;
    return out;
  }

  // One answer: its header fields and body (chunks joined).
  async receive(expectedId) {
    const parts = [];
    for (;;) {
      const header = await this.take(HEADER_SIZE);
      const length = header.readUInt32LE(0);
      const messageId = header.readUInt32LE(4);
      const word = header.readUInt32LE(8);
      const code = header.readUInt16LE(12);
      const body = length ? Buffer.from(await this.take(length)) : Buffer.alloc(0);
      // A message the server starts itself (an even id: output redirection,
      // a ping) is not an answer; skip it.
      if (messageId !== expectedId && (messageId % 2 === 0 || length === 0)) continue;
      if (messageId !== expectedId) {
        this.destroy();
        throw new Error(`IRIS answered message ${messageId}, expected ${expectedId}`);
      }
      parts.push(body);
      if (!(word & 0x80000000)) {
        return { code, sqlcode: sqlcodeOf(code), statementId: word & 0x7fffffff, body: parts.length === 1 ? parts[0] : Buffer.concat(parts) };
      }
    }
  }

  nextMessageId() {
    this.messageId += 2;
    return this.messageId;
  }

  send(code, statementId, items) {
    const id = this.nextMessageId();
    this.socket.write(message(code, id, statementId, items));
    return id;
  }

  // Runs fn alone: one statement at a time on a connection.
  exclusive(fn) {
    const run = this.busy.then(fn, fn);
    this.busy = run.catch(() => {});
    return run;
  }

  async handshake({ namespace, user, password, appName }) {
    const raw = Buffer.alloc(2);
    raw.writeUInt16LE(PROTOCOL_VERSION);
    let id = this.send('HS', 0, [raw]);
    let answer = await this.receive(id);
    const reader = new ListReader(answer.body);
    const protocol = reader.raw(2).readUInt16LE(0);
    if (protocol < 61) throw new Error(`This IRIS server speaks xDBC protocol ${protocol}; 61 or newer is needed`);
    const features = reader.raw(2).readUInt16LE(0);
    this.protocol = protocol;
    this.unicode = (features & 1) > 0;
    this.locale = reader.next();

    const hostIp = this.socket.remoteAddress || '127.0.0.1';
    id = this.send('CN', 0, [
      encodeItem(namespace),
      encodeItem(scramble(String(user || ''))),
      encodeItem(scramble(String(password || ''))),
      encodeItem(safeUser()),
      encodeItem(os.hostname()),
      encodeItem(appName || 'rosetta-dbt-studio'),
      encodeItem(Buffer.alloc(12)),
      encodeItem(hostIp),
      encodeItem(''),
      encodeItem(1), // autocommit on
      encodeItem(1), // isolation level: read committed
      encodeItem(0), // no optional features (no output redirection)
    ]);
    answer = await this.receive(id);
    const info = new ListReader(answer.body);
    if (answer.code !== 0) {
      const text = info.atEnd() ? `sign-in failed (code ${answer.sqlcode})` : String(info.next());
      throw new IrisError(text, answer.sqlcode);
    }
    this.serverVersion = String(info.next() || '').split('|')[0];
    this.delimitedIds = info.next();
    info.next();
    this.isolationLevel = info.next();
    this.jobNumber = info.next();
  }

  // The text of an error, asked of the server ('OE').
  async errorText(code) {
    const id = this.send('OE', 0, [encodeItem(code)]);
    const answer = await this.receive(id);
    const reader = new ListReader(answer.body);
    return reader.atEnd() ? `SQLCODE ${sqlcodeOf(code)}` : String(reader.next());
  }

  async fail(code) {
    const text = await this.errorText(code);
    // The text names the SQLCODE with its sign: [SQLCODE: <-30>:<...>].
    const named = /SQLCODE:\s*<(-?\d+)>/.exec(text);
    throw new IrisError(text, named ? Number(named[1]) : sqlcodeOf(code));
  }

  // One statement. A query answers { columns, rows }, anything else
  // { rowCount }. `maxRows` (0 = all) asks the server to stop early.
  execute(sql, { maxRows = 0, onStatement } = {}) {
    return this.exclusive(async () => {
      if (this.closed) throw this.failure || new Error('The connection to IRIS is closed');
      this.statementId += 1;
      const statementId = this.statementId;
      if (onStatement) onStatement({ statementId, jobNumber: this.jobNumber });
      const noParameters = encodeItem(0);
      if (isQuery(sql)) return this.directQuery(sql, statementId, noParameters, maxRows);
      return this.directUpdate(sql, statementId, noParameters);
    });
  }

  async directQuery(sql, statementId, paramInfo, maxRows) {
    const id = this.send('DQ', statementId, [
      encodeItem(1), // one statement chunk
      encodeItem(sql),
      paramInfo,
      encodeItem(1), // parameter sets
      encodeItem(0), // parameters
      encodeItem(0), // query timeout
      encodeItem(maxRows),
    ]);
    const meta = await this.receive(id);
    if (meta.code !== 0 && meta.code !== 100) await this.fail(meta.code);
    const reader = new ListReader(meta.body);
    const count = reader.next();
    const columns = [];
    for (let i = 0; i < count; i += 1) {
      const name = reader.next();
      const type = reader.next();
      const precision = reader.next();
      const scale = reader.next();
      const nullable = reader.next();
      const label = reader.next();
      const table = reader.next();
      const schema = reader.next();
      reader.next(); // catalog
      reader.next(); // additional data
      columns.push({ name: String(label || name), type, typeName: SQL_TYPE_NAMES[type] || String(type), precision, scale, nullable, table, schema });
    }
    let data = await this.receive(id);
    const rows = [];
    for (;;) {
      if (data.code !== 0 && data.code !== 100) await this.fail(data.code);
      const values = new ListReader(data.body);
      while (!values.atEnd()) {
        const row = new Array(columns.length);
        for (let c = 0; c < columns.length; c += 1) row[c] = values.next();
        rows.push(row);
      }
      if (data.code === 100) break;
      // More rows: fetch the next block ('FD').
      const next = this.send('FD', statementId, []);
      data = await this.receive(next);
    }
    return { columns, rows };
  }

  async directUpdate(sql, statementId, paramInfo) {
    const id = this.send('DU', statementId, [
      encodeItem(1),
      encodeItem(sql),
      paramInfo,
      encodeItem(-1), // no generated-key column
      encodeItem(0), // timeout
      encodeItem(1), // parameter sets
      encodeItem(0), // parameters
    ]);
    const answer = await this.receive(id);
    if (answer.code !== 0 && answer.code !== 100) await this.fail(answer.code);
    const reader = new ListReader(answer.body);
    let rowCount = 0;
    try {
      reader.next(); // parameter count (0)
      reader.next(); // add-to-cache flag
      if (!reader.atEnd()) rowCount = Number(reader.next()) || 0;
    } catch {
      rowCount = 0;
    }
    return { rowCount };
  }

  // The content of a stream column (LONGVARCHAR / LONGVARBINARY) by the
  // handle a row holds ('JS'). Up to `length` bytes; -1 for all of it.
  readStream(handle, length = -1) {
    return this.exclusive(async () => {
      if (this.closed) throw this.failure || new Error('The connection to IRIS is closed');
      this.statementId += 1;
      const id = this.send('JS', this.statementId, [encodeItem(handle), encodeItem(length)]);
      const answer = await this.receive(id);
      if (answer.code === 403) return null;
      if (answer.code !== 0) await this.fail(answer.code);
      return answer.body;
    });
  }

  destroy() {
    this.closed = true;
    this.socket.destroy();
  }

  async close() {
    if (this.closed) return;
    try {
      this.socket.write(message('DC', 0, 0, []));
    } catch {
      // already gone
    }
    this.closed = true;
    this.socket.end();
    this.socket.destroy();
  }
}

const safeUser = () => {
  try {
    return os.userInfo().username;
  } catch {
    return 'studio';
  }
};

// Opens a connection and signs in. Options: host, port, namespace, user,
// password, tls (true or tls.connect options), timeoutMs.
const connect = (options) =>
  new Promise((resolve, reject) => {
    const timeoutMs = options.timeoutMs || 30000;
    const target = { host: options.host, port: Number(options.port) || 1972 };
    const socket = options.tls
      ? tls.connect({ ...target, servername: net.isIP(target.host) ? undefined : target.host, ...(typeof options.tls === 'object' ? options.tls : {}) })
      : net.connect(target);
    socket.setNoDelay(true);
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT', address: target.host, port: target.port }));
    }, timeoutMs);
    const early = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (!error.address) Object.assign(error, { address: target.host, port: target.port });
      reject(error);
    };
    socket.once('error', early);
    socket.once(options.tls ? 'secureConnect' : 'connect', async () => {
      socket.removeListener('error', early);
      const connection = new Connection(socket);
      // Something answers on the port; an IRIS superserver answers the
      // handshake at once. A web server (port 52773) waits for HTTP.
      const silent = setTimeout(() => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        connection.destroy();
        reject(Object.assign(new Error('no xDBC answer'), { code: 'ENOXDBC', address: target.host, port: target.port }));
      }, options.handshakeTimeoutMs || 10000);
      try {
        await connection.handshake(options);
        clearTimeout(silent);
        if (settled) return connection.destroy();
        settled = true;
        clearTimeout(timer);
        resolve(connection);
      } catch (error) {
        clearTimeout(silent);
        connection.destroy();
        if (settled) return undefined;
        settled = true;
        clearTimeout(timer);
        reject(error);
      }
      return undefined;
    });
  });

module.exports = {
  connect,
  Connection,
  IrisError,
  ListReader,
  encodeItem,
  decodeItem,
  decimalText,
  scramble,
  message,
  isQuery,
  leadingKeyword,
  sqlcodeOf,
  SQL_TYPE,
  SQL_TYPE_NAMES,
  ITEM,
  HEADER_SIZE,
};
