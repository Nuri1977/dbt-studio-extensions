// Main-process half of the Apache Ignite extension: how Studio reaches an
// Ignite 2.x cluster (self-managed or the apacheignite/ignite Docker image).
//
// Everything goes over Ignite's thin client binary protocol (the client
// connector, port 10800) with Node's own net and tls modules, so the
// extension has no driver to bundle and installs as it is. The protocol is
// written here: the handshake (version 1.6.0, with an optional user and
// password), SQL fields queries (OP_QUERY_SQL_FIELDS), their cursor pages
// (OP_QUERY_SQL_FIELDS_CURSOR_GET_PAGE), closing a cursor
// (OP_RESOURCE_CLOSE) and the cache names (OP_CACHE_GET_NAMES), with the
// values of Ignite's binary format read into grid cells.
//
// A statement in the SQL Editor is Ignite SQL (ANSI-99, the H2-based
// engine of Ignite 2.x): SELECT, INSERT, UPDATE, DELETE, MERGE, CREATE
// TABLE ... WITH "template=replicated" and the rest.
//
// A saved connection looks like:
//   { type: 'ignite', name, host, port, ssl, trustServerCertificate,
//     authType, username, password, schema, showSystemViews }
//
// authType is one of:
//   none     no sign-in
//   basic    user name and password (authenticationEnabled, which Ignite
//            allows only with native persistence)
//
// There is no maintained dbt adapter for Ignite, so the extension offers no
// dbt profile.

const net = require('node:net');
const tls = require('node:tls');
const crypto = require('node:crypto');

const DEFAULT_PORT = 10800;
const DEFAULT_SCHEMA = 'PUBLIC';
const CONNECT_TIMEOUT_MS = 30000;
// The most rows a result shows; the cursor is closed after them.
const MAX_ROWS = 10000;
const PAGE_SIZE = 1024;
const AUTH_TYPES = ['none', 'basic'];

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'ignite',
  displayName: 'Apache Ignite',
  aliases: ['ignite', 'apache-ignite'],
  // No maintained dbt adapter exists for Ignite.
  capabilities: { dbt: false },
  // Ignite SQL: "double quoted" names, unquoted names fold to upper case.
  sql: { rules: { quote: 'double', folding: 'upper', limit: 'limit' } },
  lineageDialect: 'generic',
};

const trimmed = (value) => (value == null ? '' : String(value).trim());
const hostOf = (conn) => trimmed(conn.host).replace(/^[a-z]+:\/\//i, '').replace(/[/:].*$/, '');
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const authOf = (conn) => (AUTH_TYPES.includes(conn.authType) ? conn.authType : 'none');
const schemaOf = (conn) => trimmed(conn.schema) || DEFAULT_SCHEMA;

// ------------------------------------------------------------- Rosetta

// Ignite's JDBC thin driver (org.apache.ignite.IgniteJdbcThinDriver) uses
// the same client connector port: jdbc:ignite:thin://host:10800/SCHEMA.
const rosettaSupport = {
  toJdbcUrl: (conn) => {
    const params = [];
    if (conn.ssl) params.push('sslMode=require');
    const schema = schemaOf(conn);
    return `jdbc:ignite:thin://${hostOf(conn)}:${portOf(conn)}/${encodeURIComponent(schema)}${params.length ? `?${params.join('&')}` : ''}`;
  },
};

// ---------------------------------------------------- the binary format

// Type codes of Ignite's binary format.
const T = {
  BYTE: 1,
  SHORT: 2,
  INT: 3,
  LONG: 4,
  FLOAT: 5,
  DOUBLE: 6,
  CHAR: 7,
  BOOL: 8,
  STRING: 9,
  UUID: 10,
  DATE: 11,
  BYTE_ARR: 12,
  SHORT_ARR: 13,
  INT_ARR: 14,
  LONG_ARR: 15,
  FLOAT_ARR: 16,
  DOUBLE_ARR: 17,
  CHAR_ARR: 18,
  BOOL_ARR: 19,
  STRING_ARR: 20,
  UUID_ARR: 21,
  DATE_ARR: 22,
  OBJ_ARR: 23,
  COLLECTION: 24,
  MAP: 25,
  WRAPPED: 27,
  ENUM: 28,
  ENUM_ARR: 29,
  DECIMAL: 30,
  DECIMAL_ARR: 31,
  TIMESTAMP: 33,
  TIMESTAMP_ARR: 34,
  TIME: 36,
  TIME_ARR: 37,
  BINARY_ENUM: 38,
  NULL: 101,
  HANDLE: 102,
  COMPLEX: 103,
  // A value the server could only write with its optimized marshaller (Java
  // serialization); java.sql.Date (SQL DATE) comes this way.
  OPTIMIZED: 254,
};

// The optimized marshaller's id of java.sql.Date: the Java hashCode of its
// class name.
const javaHash = (text) => {
  let h = 0;
  for (const c of text) h = (Math.imul(h, 31) + c.charCodeAt(0)) | 0;
  return h;
};
const SQL_DATE_ID = javaHash('java.sql.Date');

// The SQL type a value's binary type stands for (result columns carry no
// type in the protocol, so it is read from the first value that is not
// NULL).
const SQL_TYPES = {
  [T.BYTE]: 'TINYINT',
  [T.SHORT]: 'SMALLINT',
  [T.INT]: 'INTEGER',
  [T.LONG]: 'BIGINT',
  [T.FLOAT]: 'REAL',
  [T.DOUBLE]: 'DOUBLE',
  [T.CHAR]: 'CHAR',
  [T.BOOL]: 'BOOLEAN',
  [T.STRING]: 'VARCHAR',
  [T.UUID]: 'UUID',
  [T.DATE]: 'DATE',
  [T.DECIMAL]: 'DECIMAL',
  [T.TIMESTAMP]: 'TIMESTAMP',
  [T.TIME]: 'TIME',
  [T.BYTE_ARR]: 'BINARY',
};

// Builds a little-endian message.
class Writer {
  constructor() {
    this.parts = [];
  }

  byte(value) {
    const b = Buffer.alloc(1);
    b.writeUInt8(value & 0xff);
    this.parts.push(b);
    return this;
  }

  bool(value) {
    return this.byte(value ? 1 : 0);
  }

  short(value) {
    const b = Buffer.alloc(2);
    b.writeInt16LE(value);
    this.parts.push(b);
    return this;
  }

  int(value) {
    const b = Buffer.alloc(4);
    b.writeInt32LE(value);
    this.parts.push(b);
    return this;
  }

  long(value) {
    const b = Buffer.alloc(8);
    b.writeBigInt64LE(BigInt(value));
    this.parts.push(b);
    return this;
  }

  // A String object: type code, byte length, UTF-8; null is the NULL code.
  string(value) {
    if (value === null || value === undefined) return this.byte(T.NULL);
    const bytes = Buffer.from(String(value), 'utf8');
    this.byte(T.STRING).int(bytes.length);
    this.parts.push(bytes);
    return this;
  }

  toBuffer() {
    return Buffer.concat(this.parts);
  }
}

// Reads a little-endian message.
class Reader {
  constructor(buffer, offset = 0) {
    this.buf = buffer;
    this.pos = offset;
  }

  need(n) {
    if (this.pos + n > this.buf.length) throw new Error('The server sent a message that ended too early');
  }

  byte() {
    this.need(1);
    const v = this.buf.readInt8(this.pos);
    this.pos += 1;
    return v;
  }

  ubyte() {
    this.need(1);
    const v = this.buf.readUInt8(this.pos);
    this.pos += 1;
    return v;
  }

  bool() {
    return this.byte() !== 0;
  }

  short() {
    this.need(2);
    const v = this.buf.readInt16LE(this.pos);
    this.pos += 2;
    return v;
  }

  ushort() {
    this.need(2);
    const v = this.buf.readUInt16LE(this.pos);
    this.pos += 2;
    return v;
  }

  int() {
    this.need(4);
    const v = this.buf.readInt32LE(this.pos);
    this.pos += 4;
    return v;
  }

  bigint() {
    this.need(8);
    const v = this.buf.readBigInt64LE(this.pos);
    this.pos += 8;
    return v;
  }

  float() {
    this.need(4);
    const v = this.buf.readFloatLE(this.pos);
    this.pos += 4;
    return v;
  }

  double() {
    this.need(8);
    const v = this.buf.readDoubleLE(this.pos);
    this.pos += 8;
    return v;
  }

  bytes(n) {
    this.need(n);
    const v = this.buf.subarray(this.pos, this.pos + n);
    this.pos += n;
    return v;
  }

  rawString() {
    const n = this.int();
    return this.bytes(n).toString('utf8');
  }

  // A String object or NULL.
  string() {
    const code = this.ubyte();
    if (code === T.NULL) return null;
    if (code !== T.STRING) throw new Error(`Expected a string from the server, got type ${code}`);
    return this.rawString();
  }

  get remaining() {
    return this.buf.length - this.pos;
  }
}

const pad = (n, width = 2) => String(n).padStart(width, '0');
// Dates and times are shown in UTC, the way the server's JVM (UTC in the
// Docker image) stored them.
const isoDate = (ms) => {
  const d = new Date(Number(ms));
  if (Number.isNaN(d.getTime())) return String(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};
const isoTime = (ms) => {
  const d = new Date(Number(ms));
  if (Number.isNaN(d.getTime())) return String(ms);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
};
const isoTimestamp = (ms, nanos = 0) => {
  const d = new Date(Number(ms));
  if (Number.isNaN(d.getTime())) return String(ms);
  const base = `${isoDate(ms)} ${isoTime(ms)}`;
  // ms holds the milliseconds; nanos the rest of the fraction (0-999999).
  const fraction = d.getUTCMilliseconds() * 1000000 + (Number(nanos) || 0);
  if (!fraction) return base;
  return `${base}.${pad(fraction, 9).replace(/0+$/, '')}`;
};

// A long as a number when it fits, as its digits when not.
const longValue = (big) => (big >= BigInt(Number.MIN_SAFE_INTEGER) && big <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(big) : big.toString());

// A java.util.UUID: most then least significant bits, each a little-endian
// long.
const uuidText = (reader) => {
  const msb = BigInt.asUintN(64, reader.bigint());
  const lsb = BigInt.asUintN(64, reader.bigint());
  const hex = msb.toString(16).padStart(16, '0') + lsb.toString(16).padStart(16, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

// A BigDecimal: scale, then the unscaled value as big-endian magnitude
// bytes whose first bit is the sign.
const decimalText = (reader) => {
  const scale = reader.int();
  const length = reader.int();
  const bytes = Buffer.from(reader.bytes(length));
  let negative = false;
  if (bytes.length && bytes[0] & 0x80) {
    negative = true;
    bytes[0] &= 0x7f;
  }
  let magnitude = 0n;
  for (const b of bytes) magnitude = (magnitude << 8n) | BigInt(b);
  let digits = magnitude.toString();
  if (scale > 0) {
    digits = digits.padStart(scale + 1, '0');
    digits = `${digits.slice(0, digits.length - scale)}.${digits.slice(digits.length - scale)}`;
  } else if (scale < 0) {
    digits += '0'.repeat(-scale);
  }
  return negative && magnitude !== 0n ? `-${digits}` : digits;
};

// One value of the binary format: { value, code }. Values are grid cells:
// numbers, strings, booleans or null; arrays, collections, maps and binary
// objects are summarized as text.
const readValue = (reader) => {
  const start = reader.pos;
  const code = reader.ubyte();
  const array = (readItem) => {
    const n = reader.int();
    const items = [];
    for (let i = 0; i < n; i += 1) items.push(readItem());
    return items;
  };
  switch (code) {
    case T.NULL:
      return { value: null, code };
    case T.BYTE:
      return { value: reader.byte(), code };
    case T.SHORT:
      return { value: reader.short(), code };
    case T.INT:
      return { value: reader.int(), code };
    case T.LONG:
      return { value: longValue(reader.bigint()), code };
    case T.FLOAT:
      return { value: Number(reader.float().toPrecision(7)), code };
    case T.DOUBLE:
      return { value: reader.double(), code };
    case T.CHAR:
      return { value: String.fromCharCode(reader.ushort()), code };
    case T.BOOL:
      return { value: reader.bool(), code };
    case T.STRING:
      return { value: reader.rawString(), code };
    case T.UUID:
      return { value: uuidText(reader), code };
    case T.DATE:
      return { value: isoDate(reader.bigint()), code };
    case T.TIMESTAMP: {
      const ms = reader.bigint();
      const nanos = reader.int();
      return { value: isoTimestamp(ms, nanos), code };
    }
    case T.TIME:
      return { value: isoTime(reader.bigint()), code };
    case T.DECIMAL:
      return { value: decimalText(reader), code };
    case T.BYTE_ARR: {
      const n = reader.int();
      return { value: `0x${Buffer.from(reader.bytes(n)).toString('hex')}`, code };
    }
    case T.SHORT_ARR:
      return { value: JSON.stringify(array(() => reader.short())), code };
    case T.INT_ARR:
      return { value: JSON.stringify(array(() => reader.int())), code };
    case T.LONG_ARR:
      return { value: JSON.stringify(array(() => longValue(reader.bigint()))), code };
    case T.FLOAT_ARR:
      return { value: JSON.stringify(array(() => reader.float())), code };
    case T.DOUBLE_ARR:
      return { value: JSON.stringify(array(() => reader.double())), code };
    case T.CHAR_ARR:
      return { value: array(() => String.fromCharCode(reader.ushort())).join(''), code };
    case T.BOOL_ARR:
      return { value: JSON.stringify(array(() => reader.bool())), code };
    case T.STRING_ARR:
    case T.UUID_ARR:
    case T.DATE_ARR:
    case T.TIMESTAMP_ARR:
    case T.TIME_ARR:
    case T.DECIMAL_ARR:
      return { value: JSON.stringify(array(() => readValue(reader).value)), code };
    case T.OBJ_ARR: {
      reader.int(); // element type id
      return { value: JSON.stringify(array(() => readValue(reader).value)), code };
    }
    case T.COLLECTION: {
      const n = reader.int();
      reader.byte(); // collection kind
      const items = [];
      for (let i = 0; i < n; i += 1) items.push(readValue(reader).value);
      return { value: JSON.stringify(items), code };
    }
    case T.MAP: {
      const n = reader.int();
      reader.byte(); // map kind
      const out = {};
      for (let i = 0; i < n; i += 1) {
        const key = readValue(reader).value;
        out[String(key)] = readValue(reader).value;
      }
      return { value: JSON.stringify(out), code };
    }
    case T.ENUM:
    case T.BINARY_ENUM: {
      const typeId = reader.int();
      const ordinal = reader.int();
      return { value: `enum(${typeId}):${ordinal}`, code };
    }
    case T.ENUM_ARR: {
      reader.int();
      const items = array(() => {
        const item = readValue(reader);
        return item.value;
      });
      return { value: JSON.stringify(items), code };
    }
    case T.WRAPPED: {
      const n = reader.int();
      const inner = reader.bytes(n);
      const offset = reader.int();
      return { value: readValue(new Reader(inner, offset)).value, code };
    }
    case T.OPTIMIZED: {
      // int length, then: byte 102 (serializable), int class id, short
      // checksum, byte, and for java.sql.Date its time as a long.
      const n = reader.int();
      const body = reader.bytes(n);
      if (n === 15 && body[0] === 102 && body.readInt32LE(1) === SQL_DATE_ID) {
        return { value: isoDate(body.readBigInt64LE(7)), code: T.DATE };
      }
      return { value: '(serialized Java object)', code };
    }
    case T.HANDLE: {
      reader.int();
      return { value: '(object reference)', code };
    }
    case T.COMPLEX: {
      // version (1), flags (2), type id (4), hash (4), total length (4).
      reader.need(15);
      const typeId = reader.buf.readInt32LE(start + 4);
      const length = reader.buf.readInt32LE(start + 12);
      reader.pos = start + length;
      return { value: `(binary object, type ${typeId})`, code };
    }
    default:
      throw new Error(`The server sent a value of a type this extension does not read (type code ${code})`);
  }
};

// ---------------------------------------------------- the thin protocol

const OP = {
  HANDSHAKE: 1,
  RESOURCE_CLOSE: 0,
  CACHE_GET_NAMES: 1050,
  QUERY_SQL_FIELDS: 2004,
  QUERY_SQL_FIELDS_CURSOR_GET_PAGE: 2005,
};
const PROTOCOL = { major: 1, minor: 6, patch: 0 };
// Response flags since 1.4.0.
const FLAG_ERROR = 1;
const FLAG_TOPOLOGY_CHANGED = 2;

// One thin client connection. Requests may be sent while others wait; each
// answer is matched by its request id.
class Client {
  constructor(socket) {
    this.socket = socket;
    this.buffer = Buffer.alloc(0);
    this.pending = new Map();
    this.nextId = 1n;
    this.handshakeWaiter = null;
    this.closed = false;
    this.error = null;
    socket.on('data', (chunk) => this.onData(chunk));
    const fail = (error) => this.failAll(error);
    socket.on('error', fail);
    socket.on('close', () => fail(Object.assign(new Error('The server closed the connection'), { code: 'ECLOSED' })));
    // The server may have closed it before these listeners were added.
    if (socket.destroyed || socket.readyState === 'closed') fail(Object.assign(new Error('The server closed the connection'), { code: 'ECLOSED' }));
  }

  failAll(error) {
    if (!this.error) this.error = error;
    this.closed = true;
    if (this.handshakeWaiter) {
      this.handshakeWaiter.reject(this.error);
      this.handshakeWaiter = null;
    }
    this.pending.forEach(({ reject }) => reject(this.error));
    this.pending.clear();
  }

  onData(chunk) {
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;
    while (this.buffer.length >= 4) {
      const length = this.buffer.readInt32LE(0);
      if (this.buffer.length < 4 + length) break;
      const message = this.buffer.subarray(4, 4 + length);
      this.buffer = this.buffer.subarray(4 + length);
      try {
        this.onMessage(message);
      } catch (error) {
        this.failAll(error);
        this.socket.destroy();
        return;
      }
    }
  }

  onMessage(message) {
    if (this.handshakeWaiter) {
      const waiter = this.handshakeWaiter;
      this.handshakeWaiter = null;
      waiter.resolve(message);
      return;
    }
    const reader = new Reader(message);
    const id = reader.bigint();
    const waiter = this.pending.get(id);
    if (!waiter) return;
    this.pending.delete(id);
    const flags = reader.short();
    if (flags & FLAG_TOPOLOGY_CHANGED) {
      reader.bigint();
      reader.int();
    }
    if (flags & FLAG_ERROR) {
      const status = reader.int();
      const text = reader.string();
      waiter.reject(Object.assign(new Error(text || `Ignite answered with status ${status}`), { status, server: true }));
      return;
    }
    waiter.resolve(reader);
  }

  // The handshake: protocol 1.6.0, client code 2 (thin client), then the
  // user and password when given.
  async handshake({ username, password } = {}) {
    if (this.closed) throw this.error || Object.assign(new Error('The server closed the connection'), { code: 'ECLOSED' });
    const body = new Writer().byte(OP.HANDSHAKE).short(PROTOCOL.major).short(PROTOCOL.minor).short(PROTOCOL.patch).byte(2);
    if (username) body.string(username).string(password || '');
    const payload = body.toBuffer();
    const head = Buffer.alloc(4);
    head.writeInt32LE(payload.length);
    const answer = new Promise((resolve, reject) => {
      this.handshakeWaiter = { resolve, reject };
    });
    this.socket.write(Buffer.concat([head, payload]));
    const message = await answer;
    const reader = new Reader(message);
    if (reader.byte() === 1) return true;
    const major = reader.short();
    const minor = reader.short();
    const patch = reader.short();
    const text = reader.remaining ? reader.string() : '';
    const status = reader.remaining >= 4 ? reader.int() : 0;
    throw Object.assign(new Error(text || `The server refused the handshake (it speaks thin protocol ${major}.${minor}.${patch})`), {
      handshake: true,
      status,
      serverVersion: `${major}.${minor}.${patch}`,
    });
  }

  request(op, write) {
    if (this.closed) return Promise.reject(this.error || new Error('The connection is closed'));
    const id = this.nextId;
    this.nextId += 1n;
    const body = new Writer();
    if (write) write(body);
    const payload = body.toBuffer();
    const head = Buffer.alloc(14);
    head.writeInt32LE(payload.length + 10, 0);
    head.writeInt16LE(op, 4);
    head.writeBigInt64LE(id, 6);
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.socket.write(Buffer.concat([head, payload]));
    });
  }

  // OP_QUERY_SQL_FIELDS. Answers { cursorId, columns, rows, codes, hasMore }.
  async sqlFields(sql, { schema, pageSize = PAGE_SIZE, maxRows = 0, timeoutMs = 0 } = {}) {
    const reader = await this.request(OP.QUERY_SQL_FIELDS, (w) => {
      w.int(0) // no cache: the schema says where the tables are
        .byte(0) // flags
        .string(schema || null)
        .int(pageSize)
        .int(maxRows)
        .string(sql)
        .int(0) // arguments
        .byte(0) // statement type: any
        .bool(false) // distributed joins
        .bool(false) // local
        .bool(false) // replicated only
        .bool(false) // enforce join order
        .bool(false) // collocated
        .bool(false) // lazy
        .long(timeoutMs)
        .bool(true); // field names
    });
    const cursorId = reader.bigint();
    const count = reader.int();
    const columns = [];
    for (let i = 0; i < count; i += 1) columns.push(reader.string());
    const page = readPage(reader, count);
    return { cursorId, columns, ...page };
  }

  // OP_QUERY_SQL_FIELDS_CURSOR_GET_PAGE.
  async nextPage(cursorId, count) {
    const reader = await this.request(OP.QUERY_SQL_FIELDS_CURSOR_GET_PAGE, (w) => w.long(cursorId));
    return readPage(reader, count);
  }

  // OP_RESOURCE_CLOSE. A cursor whose last page was read is already gone,
  // so errors are ignored.
  async closeCursor(cursorId) {
    try {
      await this.request(OP.RESOURCE_CLOSE, (w) => w.long(cursorId));
    } catch {
      // already closed
    }
  }

  async cacheNames() {
    const reader = await this.request(OP.CACHE_GET_NAMES);
    const n = reader.int();
    const names = [];
    for (let i = 0; i < n; i += 1) names.push(reader.string());
    return names;
  }

  close() {
    this.closed = true;
    this.socket.destroy();
  }
}

// A page of rows: row count, the values row by row, then "has more".
const readPage = (reader, columnCount) => {
  const rowCount = reader.int();
  const rows = [];
  const codes = new Array(columnCount).fill(null);
  for (let r = 0; r < rowCount; r += 1) {
    const row = new Array(columnCount);
    for (let c = 0; c < columnCount; c += 1) {
      const { value, code } = readValue(reader);
      row[c] = value;
      if (codes[c] === null && code !== T.NULL) codes[c] = code;
    }
    rows.push(row);
  }
  const hasMore = reader.bool();
  return { rows, codes, hasMore };
};

// Opens a socket (TLS when asked). Replaced in the tests.
const realConnect = (conn) =>
  new Promise((resolve, reject) => {
    const options = { host: hostOf(conn), port: portOf(conn) };
    let socket;
    const event = conn.ssl ? 'secureConnect' : 'connect';
    if (conn.ssl) {
      socket = tls.connect({
        ...options,
        rejectUnauthorized: conn.trustServerCertificate !== true,
        servername: net.isIP(options.host) ? undefined : options.host,
      });
    } else {
      socket = net.connect(options);
    }
    socket.setNoDelay(true);
    const timer = setTimeout(() => {
      socket.destroy();
      reject(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT', address: options.host, port: options.port }));
    }, CONNECT_TIMEOUT_MS);
    socket.once(event, () => {
      clearTimeout(timer);
      socket.removeAllListeners('error');
      resolve(socket);
    });
    socket.once('error', (error) => {
      clearTimeout(timer);
      if (!error.address) Object.assign(error, { address: options.host, port: options.port });
      reject(error);
    });
  });

let connector = null;

// A connected, signed-in client. The handshake has the same time limit as
// reaching the server.
const openClient = async (conn) => {
  const socket = await (connector || realConnect)(conn);
  const client = new Client(socket);
  const credentials = authOf(conn) === 'basic' ? { username: trimmed(conn.username), password: conn.password || '' } : {};
  let timer = null;
  try {
    await Promise.race([
      client.handshake(credentials),
      new Promise((_resolve, reject) => {
        timer = setTimeout(
          () => reject(Object.assign(new Error('handshake timeout'), { code: 'EHANDSHAKE', address: hostOf(conn), port: portOf(conn) })),
          CONNECT_TIMEOUT_MS,
        );
      }),
    ]);
  } catch (error) {
    client.close();
    throw error;
  } finally {
    clearTimeout(timer);
  }
  return client;
};

const withClient = async (conn, work) => {
  const client = await openClient(conn);
  try {
    return await work(client);
  } finally {
    client.close();
  }
};

// ------------------------------------------------------------- errors

// The useful part of an Ignite SQL error: without the Java class names in
// front, the statement repeated after "; SQL statement:" and H2's
// "[42000-197]" codes.
const cleanError = (text) => {
  let out = String(text || '').trim();
  let before = null;
  while (before !== out) {
    before = out;
    out = out
      .replace(/^(?:class\s+)?(?:[a-z][\w]*\.)+[A-Z][\w$]*(?:Exception|Error):\s*/, '')
      .replace(/^\d{5}:\s*/, '')
      .trim();
  }
  out = out
    .replace(/;\s*SQL statement:[\s\S]*$/i, '')
    .replace(/\s*\[\d{5}-\d+\]\s*$/, '')
    .replace(/\s*\[\d{5}-\d+\]/g, '')
    // H2 shows the statement with the extension's mark blanked out.
    .replace(/"\s{20,}/g, '"')
    .trim();
  return out;
};

// Errors in words a user can act on.
const messageOf = (error, conn) => {
  if (!error) return 'Unknown error';
  if (error.handshake) {
    if (/authenticat|credential|password|user/i.test(error.message || '')) {
      if (conn && authOf(conn) === 'none') {
        return 'This Ignite cluster asks for a sign-in: choose "User name and password" (authenticationEnabled)';
      }
      return `The sign-in was not accepted: ${cleanError(error.message)}`;
    }
    return cleanError(error.message);
  }
  if (error.code === 'ECONNREFUSED') {
    return `Nothing answers at ${error.address || 'the host'}:${error.port || ''}. Is Ignite running, with its client connector on this port (10800)?`;
  }
  if (error.code === 'ENOTFOUND') return `The host ${error.hostname || error.address || ''} was not found`;
  if (error.code === 'ETIMEDOUT') return `Could not reach ${error.address || 'the host'}:${error.port || ''} within 30 seconds`;
  if (error.code === 'EHANDSHAKE') {
    return `${error.address || 'The host'}:${error.port || ''} did not answer the thin client handshake within 30 seconds. Is this the client connector port (10800), and is "Use TLS" set to match the server?`;
  }
  if (error.code === 'ECLOSED' || error.code === 'ECONNRESET' || error.code === 'EPIPE') {
    return conn && conn.ssl
      ? 'The server closed the connection. Is the client connector set up for TLS (sslEnabled)?'
      : 'The server closed the connection. Is this the client connector port (10800)? With TLS on the server, tick "Use TLS".';
  }
  if (/wrong version number|packet length too long|unknown protocol/i.test(error.message || '')) {
    return 'The server does not answer TLS on this port. Is "Use TLS" set to match the client connector?';
  }
  if (/self[- ]signed|unable to verify|certificate/i.test(error.message || '')) {
    return `${error.message}. For a server with its own certificate, tick "Trust the server certificate".`;
  }
  if (/is not authenticated|authentication failed|unauthenticated/i.test(error.message || '') && conn && authOf(conn) === 'none') {
    return 'This Ignite cluster asks for a sign-in: choose "User name and password" (authenticationEnabled)';
  }
  if (/cluster is not active|Can not perform the operation because the cluster is inactive/i.test(error.message || '')) {
    return `${cleanError(error.message)}. Activate the cluster (control.sh --set-state ACTIVE) first.`;
  }
  return cleanError(error.message || String(error));
};

// ------------------------------------------------- the SQL statements

// The statements of a run: a thin client SQL request takes one.
// Strings, quoted names and comments are not split.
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

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a cell with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// The wrapper is taken off and the cell runs as it is, with the cap sent
// as the query's max rows, so an ORDER BY inside holds and a statement
// that is not a SELECT still runs.

const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;

// { sql, cap }: the statement to run, and the most rows to show.
function studioPaging(sql) {
  if (typeof sql !== 'string') return { sql, cap: null };
  const wrapped = ROW_CAP_WRAPPER.exec(sql);
  if (!wrapped) return { sql, cap: null };
  return { sql: wrapped[1].replace(/[\s;]+$/, ''), cap: Number(wrapped[2]) };
}

// A mark on each query, so Stop finds it in SYS.SQL_QUERIES. Only
// queries and DML get it: Ignite's own commands (KILL, CREATE INDEX, ALTER
// TABLE, COPY, SET STREAMING, CREATE USER...) do not parse after a comment,
// and DDL needs no Stop.
const tagOf = () => `studio-${crypto.randomBytes(8).toString('hex')}`;
const TAGGABLE = new Set(['SELECT', 'WITH', 'INSERT', 'UPDATE', 'DELETE', 'MERGE', 'EXPLAIN']);
const firstWord = (statement) => {
  const bare = String(statement || '')
    .replace(/^(\s|--[^\n]*\n?|\/\*[\s\S]*?\*\/)+/, '')
    .replace(/^\(+/, '');
  const match = /^[A-Za-z]+/.exec(bare);
  return match ? match[0].toUpperCase() : '';
};
const isTaggable = (statement) => TAGGABLE.has(firstWord(statement));
const tagged = (statement, tag) => (tag ? `/* ${tag} */ ${statement}` : statement);

// ---------------------------------------------------------- running them

// The result of a cursor as a grid. Columns get the SQL type of their
// first value that is not NULL. Duplicate names get a suffix.
const toTable = (columns, rows, codes) => {
  const names = [];
  columns.forEach((name, index) => {
    let label = name == null || name === '' ? `COLUMN_${index + 1}` : String(name);
    let n = 2;
    const base = label;
    while (names.includes(label)) {
      label = `${base}_${n}`;
      n += 1;
    }
    names.push(label);
  });
  return {
    fields: names.map((name, index) => ({ name, type: (codes[index] !== null && SQL_TYPES[codes[index]]) || '' })),
    data: rows.map((row) => Object.fromEntries(names.map((name, index) => [name, row[index] === undefined ? null : row[index]]))),
  };
};

// One statement: the first page, then more pages up to the cap; the cursor
// is closed when rows are left.
const runStatement = async (client, statement, { schema, cap, isCancelled }) => {
  const first = await client.sqlFields(statement, { schema, pageSize: Math.min(PAGE_SIZE, cap), maxRows: 0 });
  const rows = [...first.rows];
  const codes = [...first.codes];
  let more = first.hasMore;
  while (more && rows.length < cap && !(isCancelled && isCancelled())) {
    const page = await client.nextPage(first.cursorId, first.columns.length);
    rows.push(...page.rows);
    page.codes.forEach((code, index) => {
      if (codes[index] === null) codes[index] = code;
    });
    more = page.hasMore;
  }
  if (more) await client.closeCursor(first.cursorId);
  return toTable(first.columns, rows.slice(0, cap), codes);
};

// Escapes a value for a SQL string literal.
const literal = (value) => `'${String(value).replace(/'/g, "''")}'`;

// Stop: finds the running statement by its mark in SYS.SQL_QUERIES and
// ends it with KILL QUERY, on a second connection (the first one waits for
// its answer).
const killTagged = async (conn, tag) => {
  try {
    await withClient(conn, async (client) => {
      const found = await client.sqlFields(
        `SELECT QUERY_ID FROM SYS.SQL_QUERIES WHERE SQL LIKE ${literal(`%/* ${tag} */%`)} AND SQL NOT LIKE ${literal('%SYS.SQL_QUERIES%')}`,
        { schema: 'SYS' },
      );
      for (const [id] of found.rows) {
        try {
          await client.sqlFields(`KILL QUERY ${literal(id)}`, { schema: 'SYS' });
        } catch {
          // it finished meanwhile
        }
      }
    });
  } catch {
    // The grid is freed either way.
  }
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
  if (authOf(conn) === 'basic' && !trimmed(conn.username)) throw new Error('User is required');
};

// The test signs in and runs SELECT 1.
const test = async (conn) => {
  await validate(conn);
  try {
    return await withClient(conn, async (client) => {
      const answer = await client.sqlFields('SELECT 1', { schema: schemaOf(conn) });
      return Boolean(answer.rows[0] && Number(answer.rows[0][0]) === 1);
    });
  } catch (error) {
    throw new Error(messageOf(error, conn));
  }
};

// Stop runs KILL QUERY for the running statement (found by its mark in
// SYS.SQL_QUERIES) and drops the connection, which also closes its cursor.
const query = async (conn, studioSql, ctx) => {
  const paged = studioPaging(studioSql);
  const text = String(paged.sql || '');
  const cap = Math.min(paged.cap || MAX_ROWS, MAX_ROWS);
  let cancelled = false;
  let client = null;
  let tag = null;
  let cancelPromise = null;
  if (ctx && ctx.onCancelable) {
    ctx.onCancelable(async () => {
      cancelled = true;
      const running = tag;
      const open = client;
      if (open) open.close();
      if (running) {
        cancelPromise = killTagged(conn, running);
        await cancelPromise;
      }
    });
  }
  try {
    await validate(conn);
    const statements = splitStatements(text);
    if (!statements.length) return { success: true, data: [], fields: [], rowCount: 0 };
    client = await openClient(conn);
    if (cancelled) {
      client.close();
      return { success: false, error: 'Query cancelled' };
    }
    let table = null;
    for (const statement of statements) {
      if (cancelled) break;
      tag = isTaggable(statement) ? tagOf() : null;
      table = await runStatement(client, tagged(statement, tag), { schema: schemaOf(conn), cap, isCancelled: () => cancelled });
      tag = null;
    }
    if (cancelled) return { success: false, error: 'Query cancelled' };
    if (!table) return { success: true, data: [], fields: [], rowCount: 0 };
    return { success: true, data: table.data, fields: table.fields, rowCount: table.data.length };
  } catch (error) {
    if (cancelled) return { success: false, error: 'Query cancelled' };
    return { success: false, error: messageOf(error, conn) };
  } finally {
    if (client) client.close();
  }
};

// ------------------------------------------------------------ Data tree

const rowsAsObjects = (answer) =>
  answer.rows.map((row) => Object.fromEntries(answer.columns.map((name, index) => [String(name).toUpperCase(), row[index]])));

// Every row of a query on SYS views.
const sysQuery = async (client, sql) => {
  const first = await client.sqlFields(sql, { schema: 'SYS', pageSize: PAGE_SIZE });
  const rows = [...first.rows];
  let more = first.hasMore;
  while (more) {
    const page = await client.nextPage(first.cursorId, first.columns.length);
    rows.push(...page.rows);
    more = page.hasMore;
  }
  return rowsAsObjects({ columns: first.columns, rows });
};

const truthy = (value) => value === true || value === 1 || /^(true|1|yes)$/i.test(String(value));

// SQL names for the Java types SYS.TABLE_COLUMNS gives.
const JAVA_TYPES = {
  'java.lang.String': 'VARCHAR',
  'java.lang.Integer': 'INTEGER',
  'java.lang.Long': 'BIGINT',
  'java.lang.Short': 'SMALLINT',
  'java.lang.Byte': 'TINYINT',
  'java.lang.Boolean': 'BOOLEAN',
  'java.lang.Double': 'DOUBLE',
  'java.lang.Float': 'REAL',
  'java.lang.Character': 'CHAR',
  'java.math.BigDecimal': 'DECIMAL',
  'java.sql.Date': 'DATE',
  'java.time.LocalDate': 'DATE',
  'java.sql.Time': 'TIME',
  'java.time.LocalTime': 'TIME',
  'java.sql.Timestamp': 'TIMESTAMP',
  'java.time.LocalDateTime': 'TIMESTAMP',
  'java.util.Date': 'TIMESTAMP',
  'java.util.UUID': 'UUID',
  '[B': 'BINARY',
  'java.lang.Object': 'OTHER',
};
const sqlTypeOf = (javaType) => {
  const text = String(javaType || '');
  if (JAVA_TYPES[text]) return JAVA_TYPES[text];
  return text.replace(/^.*\./, '').toUpperCase();
};

const toStudioColumn = (column, index) => {
  const primaryKey = truthy(column.PK);
  const precision = Number(column.PRECISION);
  const scale = Number(column.SCALE);
  return {
    name: column.COLUMN_NAME,
    typeName: sqlTypeOf(column.TYPE),
    ordinalPosition: index + 1,
    primaryKeySequenceId: primaryKey ? 1 : 0,
    columnDisplaySize: 0,
    scale: Number.isFinite(scale) && scale > 0 ? scale : 0,
    precision: Number.isFinite(precision) && precision > 0 ? precision : 0,
    columnProperties: [],
    autoincrement: truthy(column.AUTO_INCREMENT),
    primaryKey,
    nullable: !primaryKey && truthy(column.NULLABLE),
    foreignKeys: [],
  };
};

// The columns of SYS.TABLE_COLUMNS that Studio shows: _KEY and _VAL (the
// cache entry's key and value objects) are left out when a table has
// columns of its own.
const isShownColumn = (name) => !['_KEY', '_VAL'].includes(String(name).toUpperCase());

// SYS.TABLE_COLUMNS has no column order, so the order of SELECT * (the
// order of CREATE TABLE) is read for up to this many tables.
const ORDERED_TABLES = 200;
const quoteName = (name) => `"${String(name).replace(/"/g, '""')}"`;
const declaredOrder = async (client, schema, table) => {
  try {
    const answer = await client.sqlFields(`SELECT * FROM ${quoteName(schema)}.${quoteName(table)} LIMIT 0`, { schema, pageSize: 1 });
    if (answer.hasMore) await client.closeCursor(answer.cursorId);
    return answer.columns.map((name) => String(name));
  } catch {
    return [];
  }
};
const byOrder = (columns, order) => {
  if (!order.length) return columns;
  const at = (name) => {
    const i = order.indexOf(name);
    return i < 0 ? order.length : i;
  };
  return [...columns].sort((a, b) => at(a.COLUMN_NAME) - at(b.COLUMN_NAME));
};

// SQL tables (SYS.TABLES) and their columns (SYS.TABLE_COLUMNS), under
// their schemas; with "Show system views" the SYS views too.
const extractSchema = async (conn) => {
  try {
    await validate(conn);
    return await withClient(conn, async (client) => {
      const tables = await sysQuery(client, 'SELECT SCHEMA_NAME, TABLE_NAME, CACHE_NAME FROM SYS.TABLES ORDER BY SCHEMA_NAME, TABLE_NAME');
      const columns = await sysQuery(client, 'SELECT * FROM SYS.TABLE_COLUMNS');
      const bucket = new Map();
      columns.forEach((column) => {
        const key = `${column.SCHEMA_NAME}.${column.TABLE_NAME}`;
        if (!bucket.has(key)) bucket.set(key, []);
        bucket.get(key).push(column);
      });
      const out = [];
      for (const [index, table] of tables.entries()) {
        const list = bucket.get(`${table.SCHEMA_NAME}.${table.TABLE_NAME}`) || [];
        const shown = list.filter((c) => isShownColumn(c.COLUMN_NAME));
        let use = shown.length ? shown : list;
        if (index < ORDERED_TABLES) use = byOrder(use, await declaredOrder(client, table.SCHEMA_NAME, table.TABLE_NAME));
        out.push({ name: table.TABLE_NAME, type: 'TABLE', schema: table.SCHEMA_NAME, columns: use.map(toStudioColumn) });
      }
      if (conn.showSystemViews === true) {
        const views = await sysQuery(client, 'SELECT SCHEMA, NAME FROM SYS.VIEWS ORDER BY NAME').catch(() => []);
        const viewColumns = await sysQuery(client, 'SELECT * FROM SYS.VIEW_COLUMNS').catch(() => []);
        views.forEach((view) => {
          const list = viewColumns.filter((c) => c.VIEW_NAME === view.NAME && (c.SCHEMA_NAME || view.SCHEMA) === view.SCHEMA);
          out.push({
            name: view.NAME,
            type: 'VIEW',
            schema: view.SCHEMA || 'SYS',
            columns: list.map((c, index) =>
              toStudioColumn({ COLUMN_NAME: c.COLUMN_NAME, TYPE: c.TYPE, NULLABLE: c.NULLABLE, PRECISION: c.PRECISION, SCALE: c.SCALE }, index),
            ),
          });
        });
      }
      return { tables: out };
    });
  } catch (error) {
    throw new Error(messageOf(error, conn));
  }
};

// The schemas (SYS.SCHEMAS), for the form's picker.
const listSchemas = async (conn) =>
  withClient(conn, async (client) => {
    const rows = await sysQuery(client, 'SELECT SCHEMA_NAME FROM SYS.SCHEMAS ORDER BY SCHEMA_NAME');
    return rows.map((row) => row.SCHEMA_NAME).filter((name) => name && name !== 'SYS');
  });

// The caches (OP_CACHE_GET_NAMES), with the SQL table of each when it has
// one: { name, table }.
const listCaches = async (conn) =>
  withClient(conn, async (client) => {
    const names = await client.cacheNames();
    const tables = await sysQuery(client, 'SELECT SCHEMA_NAME, TABLE_NAME, CACHE_NAME FROM SYS.TABLES').catch(() => []);
    return names
      .sort((a, b) => a.localeCompare(b))
      .map((name) => {
        const table = tables.find((t) => t.CACHE_NAME === name);
        return { name, table: table ? `${table.SCHEMA_NAME}.${table.TABLE_NAME}` : null };
      });
  });

const sameTarget = (a, b) =>
  hostOf(a).toLowerCase() === hostOf(b).toLowerCase() && portOf(a) === portOf(b) && Boolean(a.ssl) === Boolean(b.ssl);

const nameHint = (conn) => hostOf(conn).split('.')[0] || conn.name;

const agentHint = (conn) =>
  '\n\n## Dialect Specifics\nYou are connected to Apache Ignite 2.x through its thin client protocol; queries are Ignite SQL ' +
  '(ANSI-99 on the H2-based engine). ' +
  `Unqualified tables are looked up in the schema ${schemaOf(conn || {})}; name others as SCHEMA.TABLE. ` +
  'Unquoted names are upper case; quote others with "double quotes". Always add LIMIT n to a SELECT. ' +
  'Joins between partitioned tables give complete results only when the data is collocated on the join key; ' +
  'replicated tables join with anything. ' +
  'A table is made with CREATE TABLE t (id INT PRIMARY KEY, ...) WITH "template=replicated" (or "template=partitioned,backups=1"); ' +
  'every table needs a PRIMARY KEY. Writes are INSERT, UPDATE, DELETE and MERGE INTO. ' +
  'System views are in the SYS schema: SYS.TABLES, SYS.TABLE_COLUMNS, SYS.CACHES, SYS.NODES, SYS.SQL_QUERIES. ' +
  'One statement runs per request; several statements separated by ; run in turn.';

exports.activate = (api) => {
  // From here on Studio can save, test and query Ignite connections and
  // show their tables. There is no maintained dbt adapter, so there is no
  // dbt profile. Removed again when the extension is disabled.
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
    integrations: {
      'rosetta.rosetta-cli': rosettaSupport,
    },
  });
  // The form's pickers. They answer { ok: true, items } or { ok: false, error }.
  api.ipc.handle('ignite:list-schemas', async (_event, conn) => {
    try {
      await validate(conn || {});
      return { ok: true, items: await listSchemas(conn || {}) };
    } catch (error) {
      return { ok: false, error: messageOf(error, conn || {}) };
    }
  });
  api.ipc.handle('ignite:list-caches', async (_event, conn) => {
    try {
      await validate(conn || {});
      return { ok: true, items: await listCaches(conn || {}) };
    } catch (error) {
      return { ok: false, error: messageOf(error, conn || {}) };
    }
  });
  api.log.info('Apache Ignite connections are available');
};

exports.deactivate = () => {};

// For the extension's own tests.
exports.internals = {
  descriptor,
  rosettaSupport,
  validate,
  test,
  query,
  extractSchema,
  listSchemas,
  listCaches,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  cleanError,
  splitStatements,
  studioPaging,
  toTable,
  readValue,
  Reader,
  Writer,
  Client,
  T,
  PROTOCOL,
  MAX_ROWS,
  setConnector: (fake) => {
    connector = fake;
  },
};
