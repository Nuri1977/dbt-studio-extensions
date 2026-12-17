// Main-process half of the CUBRID extension: how Studio reaches a CUBRID
// database through its broker (port 33000 by default).
//
// Everything goes over CUBRID's broker protocol (the CAS protocol that the
// JDBC and CCI drivers speak) with Node's own net module, so the extension
// has no driver to bundle and installs as it is. The protocol is written
// here, after the BSD-licensed CUBRID JDBC driver: the broker handshake,
// opening the database (which gives the CAS process id Stop needs),
// PREPARE, EXECUTE, FETCH, READ_LOB for CLOB and BLOB values, closing a
// statement, commit and closing the connection. Values are read into grid
// cells (numbers, text, true/false or null).
//
// A statement in the SQL Editor is CUBRID SQL: SELECT, WITH, SHOW, DESC,
// INSERT, UPDATE, DELETE, MERGE, CREATE TABLE and the rest. Each run opens
// its own connection with auto-commit and closes it at the end.
//
// A saved connection looks like:
//   { type: 'cubrid', name, host, port, database, username, password,
//     owners, queryTimeout }
//
// There is no dbt adapter for CUBRID, so the extension offers no dbt
// profile.

const net = require('node:net');

const DEFAULT_PORT = 33000;
const DEFAULT_USER = 'dba';
const CONNECT_TIMEOUT_MS = 30000;
// The most rows a result shows; the statement is closed after them.
const MAX_ROWS = 10000;
const FETCH_SIZE = 1000;
// CLOB and BLOB values are read up to this many bytes.
const MAX_LOB_BYTES = 65536;
const MAX_BINARY_BYTES = 4096;

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'cubrid',
  displayName: 'CUBRID',
  aliases: ['cubrid'],
  // There is no dbt adapter for CUBRID.
  capabilities: { dbt: false },
  // CUBRID SQL: "double quoted" (or [bracketed]) names, unquoted names are
  // not case sensitive and are kept in lower case.
  sql: { rules: { quote: 'double', folding: 'lower', limit: 'limit' } },
  lineageDialect: 'generic',
};

const trimmed = (value) => (value == null ? '' : String(value).trim());
const hostOf = (conn) => trimmed(conn.host).replace(/^[a-z]+:\/\//i, '').replace(/[/:].*$/, '');
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const databaseOf = (conn) => trimmed(conn.database);
const userOf = (conn) => trimmed(conn.username) || DEFAULT_USER;
const timeoutOf = (conn) => {
  const seconds = Number(conn.queryTimeout);
  return Number.isInteger(seconds) && seconds > 0 ? seconds : 0;
};
// The owners (schemas) the Data tree shows; none is every owner.
const ownersOf = (conn) =>
  trimmed(conn.owners)
    .split(/[,\s]+/)
    .map((name) => name.trim().toLowerCase())
    .filter(Boolean);

// --------------------------------------------------------- the protocol

// Function codes of the CAS protocol.
const FC = {
  END_TRAN: 1,
  PREPARE: 2,
  EXECUTE: 3,
  CLOSE_REQ_HANDLE: 6,
  FETCH: 8,
  GET_DB_VERSION: 15,
  CON_CLOSE: 31,
  READ_LOB: 37,
};

// The protocol this extension speaks (CUBRID 10.0 and later answer it; the
// broker turns newer types such as JSON into text for it).
const PROTOCOL = 7;
const CAS_CLIENT_JDBC = 3;
const CAS_PROTO_INDICATOR = 0x40;
const CAS_RENEWED_ERROR_CODE = 0x80;
const BROKER_INFO_FUNCTION_FLAG = 5;
const BROKER_INFO_PROTO_VERSION = 4;
const CAS_RECONNECT_WHEN_SERVER_DOWN = 0x20;
const CAS_INFO_FLAG_MASK_NEW_SESSION_ID = 0x04;
const DRIVER_INFO = Buffer.from([0x43, 0x55, 0x42, 0x52, 0x4b, CAS_CLIENT_JDBC, CAS_PROTO_INDICATOR | PROTOCOL, CAS_RENEWED_ERROR_CODE, 0, 0]);

// Statement types the server reports.
const STMT = { SELECT: 21, CALL: 24, EVALUATE: 14, CALL_SP: 0x7e, GET_STATS: 41 };

// Value types (CCI_U_TYPE_*).
const U = {
  NULL: 0,
  CHAR: 1,
  STRING: 2,
  NCHAR: 3,
  VARNCHAR: 4,
  BIT: 5,
  VARBIT: 6,
  NUMERIC: 7,
  INT: 8,
  SHORT: 9,
  MONETARY: 10,
  FLOAT: 11,
  DOUBLE: 12,
  DATE: 13,
  TIME: 14,
  TIMESTAMP: 15,
  SET: 16,
  MULTISET: 17,
  SEQUENCE: 18,
  OBJECT: 19,
  RESULTSET: 20,
  BIGINT: 21,
  DATETIME: 22,
  BLOB: 23,
  CLOB: 24,
  ENUM: 25,
  USHORT: 26,
  UINT: 27,
  UBIGINT: 28,
  TIMESTAMPTZ: 29,
  TIMESTAMPLTZ: 30,
  DATETIMETZ: 31,
  DATETIMELTZ: 32,
  JSON: 34,
};

// The SQL type name shown for a result column.
const TYPE_NAMES = {
  [U.CHAR]: 'CHAR',
  [U.STRING]: 'VARCHAR',
  [U.NCHAR]: 'NCHAR',
  [U.VARNCHAR]: 'NCHAR VARYING',
  [U.BIT]: 'BIT',
  [U.VARBIT]: 'BIT VARYING',
  [U.NUMERIC]: 'NUMERIC',
  [U.INT]: 'INTEGER',
  [U.SHORT]: 'SMALLINT',
  [U.MONETARY]: 'MONETARY',
  [U.FLOAT]: 'FLOAT',
  [U.DOUBLE]: 'DOUBLE',
  [U.DATE]: 'DATE',
  [U.TIME]: 'TIME',
  [U.TIMESTAMP]: 'TIMESTAMP',
  [U.SET]: 'SET',
  [U.MULTISET]: 'MULTISET',
  [U.SEQUENCE]: 'LIST',
  [U.OBJECT]: 'OBJECT',
  [U.RESULTSET]: 'RESULTSET',
  [U.BIGINT]: 'BIGINT',
  [U.DATETIME]: 'DATETIME',
  [U.BLOB]: 'BLOB',
  [U.CLOB]: 'CLOB',
  [U.ENUM]: 'ENUM',
  [U.USHORT]: 'SMALLINT',
  [U.UINT]: 'INTEGER',
  [U.UBIGINT]: 'BIGINT',
  [U.TIMESTAMPTZ]: 'TIMESTAMPTZ',
  [U.TIMESTAMPLTZ]: 'TIMESTAMPLTZ',
  [U.DATETIMETZ]: 'DATETIMETZ',
  [U.DATETIMELTZ]: 'DATETIMELTZ',
  [U.JSON]: 'JSON',
};

// Collection flags in a column's type byte.
const MASK_COLLECTION = 0x60;
const MASK_TWO_BYTES = 0x80;
const MASK_SINGLE_TYPE = 0x1f;
const MASK_CHARSET = 0x07;
const COLLECTION_TYPES = { 0x20: U.SET, 0x40: U.MULTISET, 0x60: U.SEQUENCE };
const CHARSET_BINARY = 2;

// A request's arguments: each is its length (a 4-byte int), then its bytes.
// Numbers are big-endian.
class Writer {
  constructor() {
    this.parts = [];
  }

  raw(buffer) {
    this.parts.push(buffer);
    return this;
  }

  fixedInt(value) {
    const b = Buffer.alloc(4);
    b.writeInt32BE(value);
    return this.raw(b);
  }

  int(value) {
    return this.fixedInt(4).fixedInt(value);
  }

  long(value) {
    const b = Buffer.alloc(8);
    b.writeBigInt64BE(BigInt(value));
    return this.fixedInt(8).raw(b);
  }

  byte(value) {
    return this.fixedInt(1).raw(Buffer.from([value & 0xff]));
  }

  bytes(buffer) {
    return this.fixedInt(buffer.length).raw(buffer);
  }

  nul() {
    return this.fixedInt(0);
  }

  // A string with its terminating NUL.
  string(text) {
    const bytes = Buffer.from(String(text), 'utf8');
    return this.fixedInt(bytes.length + 1).raw(bytes).raw(Buffer.from([0]));
  }

  // The server cache time: two ints, both 0.
  cacheTime() {
    return this.fixedInt(8).fixedInt(0).fixedInt(0);
  }

  toBuffer() {
    return Buffer.concat(this.parts);
  }
}

class Reader {
  constructor(buffer, offset = 0) {
    this.buf = buffer;
    this.pos = offset;
  }

  need(n) {
    if (n < 0 || this.pos + n > this.buf.length) throw new Error('The server sent a message that ended too early');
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

  short() {
    this.need(2);
    const v = this.buf.readInt16BE(this.pos);
    this.pos += 2;
    return v;
  }

  int() {
    this.need(4);
    const v = this.buf.readInt32BE(this.pos);
    this.pos += 4;
    return v;
  }

  bigint() {
    this.need(8);
    const v = this.buf.readBigInt64BE(this.pos);
    this.pos += 8;
    return v;
  }

  float() {
    this.need(4);
    const v = this.buf.readFloatBE(this.pos);
    this.pos += 4;
    return v;
  }

  double() {
    this.need(8);
    const v = this.buf.readDoubleBE(this.pos);
    this.pos += 8;
    return v;
  }

  bytes(n) {
    this.need(n);
    const v = this.buf.subarray(this.pos, this.pos + n);
    this.pos += n;
    return v;
  }

  // A string of n bytes whose last byte is its NUL.
  string(n) {
    if (n <= 0) return '';
    return this.bytes(n).subarray(0, n - 1).toString('utf8');
  }

  // A length, then a string of that many bytes (NUL included).
  sizedString() {
    return this.string(this.int());
  }

  get remaining() {
    return this.buf.length - this.pos;
  }
}

// ------------------------------------------------------------- values

const pad = (n, width = 2) => String(n).padStart(width, '0');
const datePart = (y, m, d) => `${pad(y, 4)}-${pad(m)}-${pad(d)}`;
const timePart = (h, mi, s) => `${pad(h)}:${pad(mi)}:${pad(s)}`;

// A BIGINT as a number when it fits, as its digits when not.
const longValue = (big) => (big >= BigInt(Number.MIN_SAFE_INTEGER) && big <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(big) : big.toString());

const hexOf = (bytes) => {
  const shown = bytes.subarray(0, MAX_BINARY_BYTES);
  return `0x${Buffer.from(shown).toString('hex')}${bytes.length > MAX_BINARY_BYTES ? `... (${bytes.length} bytes)` : ''}`;
};

// A time with zone comes as the zone's own wall-clock time and the zone
// ("Europe/Skopje CET", "+02:00" or "UTC UTC"): shown as CUBRID shows it.
const zoned = (fields, ms, zone, withMs) => {
  const [y, mo, d, h, mi, sec] = fields;
  const text = `${datePart(y, mo, d)} ${timePart(h, mi, sec)}${withMs ? `.${pad(ms, 3)}` : ''}`;
  const tz = String(zone || '').trim();
  return tz ? `${text} ${tz}` : text;
};

// Reads one value of `type` that takes `size` bytes. CLOB and BLOB values
// come as handles: { lob: true, ... } is read later with READ_LOB.
const readData = (reader, type, size, charset) => {
  const start = reader.pos;
  const value = readDataInner(reader, type, size, charset);
  // Whatever the type, the next value starts after `size` bytes.
  reader.pos = start + size;
  return value;
};

function readDataInner(reader, type, size, charset) {
  switch (type) {
    case U.CHAR:
    case U.STRING:
    case U.NCHAR:
    case U.VARNCHAR:
    case U.ENUM:
    case U.JSON:
      if (charset === CHARSET_BINARY) return hexOf(reader.bytes(Math.max(size - 1, 0)));
      return reader.string(size);
    case U.NUMERIC:
      return reader.string(size);
    case U.BIGINT:
      return longValue(reader.bigint());
    case U.UBIGINT:
      return longValue(BigInt.asUintN(64, reader.bigint()));
    case U.INT:
      return reader.int();
    case U.UINT:
      return reader.int() >>> 0;
    case U.SHORT:
      return reader.short();
    case U.USHORT:
      return reader.short() & 0xffff;
    case U.FLOAT:
      return Number(reader.float().toPrecision(7));
    case U.DOUBLE:
    case U.MONETARY:
      return reader.double();
    case U.DATE:
      return datePart(reader.short(), reader.short(), reader.short());
    case U.TIME:
      return timePart(reader.short(), reader.short(), reader.short());
    case U.TIMESTAMP: {
      const d = datePart(reader.short(), reader.short(), reader.short());
      return `${d} ${timePart(reader.short(), reader.short(), reader.short())}`;
    }
    case U.DATETIME: {
      const d = datePart(reader.short(), reader.short(), reader.short());
      const t = timePart(reader.short(), reader.short(), reader.short());
      return `${d} ${t}.${pad(reader.short(), 3)}`;
    }
    case U.TIMESTAMPTZ:
    case U.TIMESTAMPLTZ:
    case U.DATETIMETZ:
    case U.DATETIMELTZ: {
      const withMs = type === U.DATETIMETZ || type === U.DATETIMELTZ;
      const f = [reader.short(), reader.short(), reader.short(), reader.short(), reader.short(), reader.short()];
      const ms = withMs ? reader.short() : 0;
      const used = withMs ? 14 : 12;
      const zone = reader.string(size - used);
      return zoned(f, ms, zone, withMs);
    }
    case U.BIT:
    case U.VARBIT:
      return hexOf(reader.bytes(size));
    case U.OBJECT: {
      const page = reader.int();
      const slot = reader.short();
      const volume = reader.short();
      return `OID:@${page}|${slot}|${volume}`;
    }
    case U.SET:
    case U.MULTISET:
    case U.SEQUENCE: {
      const elementType = reader.ubyte();
      const count = reader.int();
      const items = [];
      for (let i = 0; i < count; i += 1) {
        const n = reader.int();
        items.push(n <= 0 ? null : readData(reader, elementType, n, charset));
      }
      return `{${items.map((item) => (item === null ? 'NULL' : typeof item === 'string' && !/^-?\d/.test(item) ? `'${item}'` : String(item))).join(', ')}}`;
    }
    case U.BLOB:
    case U.CLOB: {
      const handle = Buffer.from(reader.bytes(size));
      return { lob: type === U.CLOB ? 'CLOB' : 'BLOB', handle, size: handle.length >= 12 ? Number(handle.readBigInt64BE(4)) : 0 };
    }
    case U.RESULTSET:
      return '(result set)';
    case U.NULL:
      return null;
    default:
      return `(CUBRID type ${type}, ${size} bytes)`;
  }
}

// A column's type: one byte (simple type, maybe with a collection flag), or
// two (flags and charset, then the type).
const readColumnType = (reader) => {
  const first = reader.ubyte();
  const collection = first & MASK_COLLECTION;
  if ((first & MASK_TWO_BYTES) === 0) {
    const base = first & MASK_SINGLE_TYPE;
    return collection ? { type: COLLECTION_TYPES[collection], element: base, charset: null, bytes: 1 } : { type: base, element: null, charset: null, bytes: 1 };
  }
  const charset = first & MASK_CHARSET;
  const base = reader.ubyte();
  return collection ? { type: COLLECTION_TYPES[collection], element: base, charset, bytes: 2 } : { type: base, element: null, charset, bytes: 2 };
};

// The result columns of PREPARE (and of EXECUTE when the server sends them
// again).
const readColumns = (reader, count) => {
  const columns = [];
  for (let i = 0; i < count; i += 1) {
    const { type, element, charset } = readColumnType(reader);
    const scale = reader.short();
    const precision = reader.int();
    const name = reader.sizedString();
    const realName = reader.sizedString();
    const table = reader.sizedString();
    const nonNull = reader.byte();
    const defaultValue = reader.sizedString();
    const flags = [];
    for (let k = 0; k < 7; k += 1) flags.push(reader.byte());
    columns.push({ type, element, charset, scale, precision, name, realName, table, nullable: nonNull === 0, defaultValue, primaryKey: flags[2] === 1 });
  }
  return columns;
};

// The rows of a fetch: count, then per row its index, its OID and its
// values (each with its size; some statements send each value's type).
const readTuples = (reader, columns, stmtType) => {
  const count = reader.int();
  const rows = [];
  const typed = stmtType === STMT.CALL || stmtType === STMT.EVALUATE || stmtType === STMT.CALL_SP;
  for (let r = 0; r < Math.max(count, 0); r += 1) {
    reader.int(); // row index
    reader.bytes(8); // OID
    const row = new Array(columns.length);
    for (let c = 0; c < columns.length; c += 1) {
      let size = reader.int();
      if (size < 0) {
        row[c] = null;
        continue;
      }
      const column = columns[c];
      let type = column.type;
      let charset = column.charset;
      if (typed || type === U.NULL) {
        if (size === 0) {
          row[c] = null;
          continue;
        }
        const t = readColumnType(reader);
        size -= t.bytes;
        type = t.type;
        if (t.charset !== null) charset = t.charset;
      }
      row[c] = size === 0 && type !== U.CHAR && type !== U.STRING ? null : readData(reader, type, size, charset);
    }
    rows.push(row);
  }
  return rows;
};

// One connection to a CAS (the broker hands the socket over to one).
class Client {
  constructor(socket) {
    this.socket = socket;
    this.chunks = [];
    this.length = 0;
    this.waiter = null;
    this.closed = false;
    this.error = null;
    this.casInfo = Buffer.from([0, 0xff, 0xff, 0xff]);
    this.processId = 0;
    this.protocol = 0;
    this.brokerInfo = Buffer.alloc(8);
    this.attach(socket);
  }

  attach(socket) {
    this.socket = socket;
    socket.on('data', (chunk) => {
      this.chunks.push(chunk);
      this.length += chunk.length;
      this.wake();
    });
    const fail = (error) => {
      if (!this.error) this.error = error;
      this.closed = true;
      this.wake();
    };
    socket.on('error', fail);
    socket.on('close', () => fail(Object.assign(new Error('The server closed the connection'), { code: 'ECLOSED' })));
  }

  wake() {
    if (!this.waiter) return;
    const { n, resolve, reject } = this.waiter;
    if (this.length >= n) {
      this.waiter = null;
      resolve(this.take(n));
    } else if (this.closed) {
      this.waiter = null;
      reject(this.error || new Error('The connection is closed'));
    }
  }

  take(n) {
    const all = this.chunks.length === 1 ? this.chunks[0] : Buffer.concat(this.chunks);
    const out = all.subarray(0, n);
    const rest = all.subarray(n);
    this.chunks = rest.length ? [rest] : [];
    this.length = rest.length;
    return out;
  }

  // The next n bytes from the server.
  read(n) {
    if (this.length >= n) return Promise.resolve(this.take(n));
    if (this.closed) return Promise.reject(this.error || new Error('The connection is closed'));
    return new Promise((resolve, reject) => {
      this.waiter = { n, resolve, reject };
    });
  }

  write(buffer) {
    if (this.closed) throw this.error || new Error('The connection is closed');
    this.socket.write(buffer);
  }

  // A message: its length, the CAS info, then the body.
  async readMessage() {
    const head = await this.read(8);
    const length = head.readInt32BE(0);
    this.casInfo = Buffer.from(head.subarray(4, 8));
    if (length < 0) throw new Error('The server sent a message with a bad length');
    return length ? this.read(length) : Buffer.alloc(0);
  }

  // Sends one request and reads its answer. Answers a Reader after the
  // result code ({ reader, code }); a negative code is an error.
  async request(fc, write) {
    const body = new Writer().raw(Buffer.from([fc]));
    if (write) write(body);
    const payload = body.toBuffer();
    const head = Buffer.alloc(8);
    head.writeInt32BE(payload.length, 0);
    this.casInfo.copy(head, 4);
    this.write(Buffer.concat([head, payload]));
    const message = await this.readMessage();
    const reader = new Reader(message);
    const code = reader.remaining >= 4 ? reader.int() : 0;
    if (code < 0) throw this.serverError(reader, code);
    return { reader, code };
  }

  serverError(reader, indicator) {
    const errorCode = reader.remaining >= 4 ? reader.int() : 0;
    let length = reader.remaining;
    const renewed =
      (this.brokerInfo[BROKER_INFO_FUNCTION_FLAG] & CAS_RECONNECT_WHEN_SERVER_DOWN) !== 0 &&
      (this.casInfo[3] & CAS_INFO_FLAG_MASK_NEW_SESSION_ID) !== 0;
    if (renewed) length -= 20;
    const message = reader.string(Math.max(length, 0)).replace(/\0+$/, '');
    return Object.assign(new Error(message || `CUBRID error ${errorCode}`), { cubridCode: errorCode, indicator, server: true });
  }

  // The broker handshake, then opening the database.
  async open(conn, reconnect) {
    this.write(DRIVER_INFO);
    const port = (await this.read(4)).readInt32BE(0);
    if (port < 0) {
      throw Object.assign(new Error(`The broker refused the connection (code ${port})`), { cubridCode: port, broker: true });
    }
    if (port > 0) {
      // The broker asks for a new connection to the CAS on its own port.
      this.socket.removeAllListeners();
      this.socket.destroy();
      this.chunks = [];
      this.length = 0;
      this.closed = false;
      this.error = null;
      this.attach(await reconnect(port));
    }
    const info = Buffer.alloc(32 + 32 + 32 + 512 + 20);
    const put = (text, offset, size) => {
      const bytes = Buffer.from(String(text), 'utf8');
      if (bytes.length >= size) throw new Error(`${size === 32 ? 'The database, user and password' : 'A value'} may be at most ${size - 1} bytes long`);
      bytes.copy(info, offset);
    };
    put(databaseOf(conn), 0, 32);
    put(userOf(conn), 32, 32);
    put(conn.password || '', 64, 32);
    info.write('0', 608);
    this.write(info);
    const head = await this.read(8);
    const length = head.readInt32BE(0);
    this.casInfo = Buffer.from(head.subarray(4, 8));
    const reader = new Reader(await this.read(Math.max(length, 0)));
    const code = reader.int();
    if (code < 0) throw this.serverError(reader, code);
    this.processId = code;
    this.brokerInfo = Buffer.from(reader.bytes(8));
    const version = this.brokerInfo[BROKER_INFO_PROTO_VERSION];
    this.protocol = version & CAS_PROTO_INDICATOR ? Math.min(version & 0x3f, PROTOCOL) : 0;
    return this;
  }

  // PREPARE: the statement handle, its type and its result columns.
  async prepare(sql) {
    const { reader, code } = await this.request(FC.PREPARE, (w) => w.string(sql).byte(0).byte(1));
    reader.int(); // result cache lifetime
    const stmtType = reader.ubyte();
    reader.int(); // parameters
    reader.byte(); // updatable
    const columns = readColumns(reader, reader.int());
    return { handle: code, stmtType, columns };
  }

  // EXECUTE with auto-commit. Answers the row count (or rows changed), the
  // first rows, whether the fetch is done, and the columns.
  async execute(statement, timeoutMs) {
    const select = statement.stmtType === STMT.SELECT;
    const { reader, code } = await this.request(FC.EXECUTE, (w) =>
      w
        .int(statement.handle)
        .byte(0) // flags
        .int(0) // max column size: all of it
        .int(0) // max rows: all
        .nul()
        .byte(select ? 1 : 0) // fetch the first rows with the answer
        .byte(1) // auto-commit
        .byte(1) // forward only
        .cacheTime()
        .int(timeoutMs),
    );
    let { columns, stmtType } = statement;
    reader.byte(); // cache reusable
    const results = reader.int();
    let changed = 0;
    for (let i = 0; i < results; i += 1) {
      reader.ubyte(); // statement type
      changed = reader.int();
      reader.bytes(8); // OID
      reader.int(); // cache seconds
      reader.int(); // cache microseconds
    }
    if (this.protocol >= 2 && reader.remaining && reader.byte() === 1) {
      reader.int();
      stmtType = reader.ubyte();
      reader.int();
      reader.byte();
      columns = readColumns(reader, reader.int());
    }
    if (this.protocol >= 5 && reader.remaining >= 4) reader.int(); // shard id
    let rows = [];
    let done = true;
    if (stmtType === STMT.SELECT && code > 0 && reader.remaining >= 4) {
      reader.int(); // fetch result code
      rows = readTuples(reader, columns, stmtType);
      done = this.protocol >= 5 && reader.remaining ? reader.byte() === 1 : rows.length >= code;
    }
    return { total: code, changed, rows, done, columns, stmtType };
  }

  // FETCH from row `start` (1-based).
  async fetch(statement, start, count) {
    const { reader } = await this.request(FC.FETCH, (w) => w.int(statement.handle).int(start).int(count).byte(0).int(0));
    const rows = readTuples(reader, statement.columns, statement.stmtType);
    const done = this.protocol >= 5 && reader.remaining ? reader.byte() === 1 : rows.length === 0;
    return { rows, done };
  }

  // READ_LOB: up to `length` bytes of a CLOB or BLOB from its handle.
  async readLob(handle, length) {
    const { reader, code } = await this.request(FC.READ_LOB, (w) => w.bytes(handle).long(0).int(length));
    return reader.bytes(Math.min(code, reader.remaining));
  }

  async closeStatement(handle) {
    try {
      await this.request(FC.CLOSE_REQ_HANDLE, (w) => w.int(handle).byte(1));
    } catch {
      // The connection is closed after the run anyway.
    }
  }

  async version() {
    const { reader } = await this.request(FC.GET_DB_VERSION, (w) => w.byte(1));
    return reader.string(reader.remaining).replace(/\0+$/, '');
  }

  async commit() {
    await this.request(FC.END_TRAN, (w) => w.byte(1));
  }

  // CON_CLOSE, then the socket; errors do not matter here.
  async close() {
    if (this.closed) return;
    try {
      const head = Buffer.alloc(8);
      head.writeInt32BE(1, 0);
      this.casInfo.copy(head, 4);
      this.socket.write(Buffer.concat([head, Buffer.from([FC.CON_CLOSE])]));
    } catch {
      // gone already
    }
    this.closed = true;
    this.socket.destroy();
  }

  destroy() {
    this.closed = true;
    this.socket.destroy();
  }
}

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

// A signed-in client. The handshake has the same time limit as reaching
// the server.
const openClient = async (conn) => {
  const host = hostOf(conn);
  const socket = await connect(host, portOf(conn));
  const client = new Client(socket);
  let timer = null;
  try {
    await Promise.race([
      client.open(conn, (port) => connect(host, port)),
      new Promise((_resolve, reject) => {
        timer = setTimeout(
          () => reject(Object.assign(new Error('handshake timeout'), { code: 'EHANDSHAKE', address: host, port: portOf(conn) })),
          CONNECT_TIMEOUT_MS,
        );
      }),
    ]);
  } catch (error) {
    client.destroy();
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
    await client.close();
  }
};

// Stop: the broker is asked, on a connection of its own, to cancel the
// running statement of the CAS process that serves this connection
// ("X1", the protocol bytes and the process id, as CUBRID's drivers do).
const cancelOnBroker = (conn, processId, protocol = PROTOCOL) =>
  new Promise((resolve) => {
    let socket = null;
    let finished = false;
    const done = (ok) => {
      if (finished) return;
      finished = true;
      if (socket) socket.destroy();
      resolve(ok);
    };
    const timer = setTimeout(() => done(false), 5000);
    connect(hostOf(conn), portOf(conn))
      .then((opened) => {
        socket = opened;
        // "X1" and the protocol bytes since protocol 4; "CANCEL" before.
        const message = Buffer.alloc(10);
        if (protocol >= 4) {
          message.write('X1', 0, 'latin1');
          DRIVER_INFO.copy(message, 2, 6, 10);
        } else {
          message.write('CANCEL', 0, 'latin1');
        }
        message.writeInt32BE(processId, 6);
        let answer = Buffer.alloc(0);
        socket.on('data', (chunk) => {
          answer = Buffer.concat([answer, chunk]);
          if (answer.length >= 4) {
            clearTimeout(timer);
            done(answer.readInt32BE(0) >= 0);
          }
        });
        socket.on('error', () => done(false));
        socket.on('close', () => done(false));
        socket.write(message);
      })
      .catch(() => {
        clearTimeout(timer);
        done(false);
      });
  });

// ------------------------------------------------------------- errors

// Errors in words a user can act on.
const messageOf = (error, conn) => {
  if (!error) return 'Unknown error';
  const where = `${(error && error.address) || hostOf(conn || {}) || 'the host'}:${(error && error.port) || portOf(conn || {})}`;
  if (error.code === 'ECONNREFUSED') {
    return `Nothing answers at ${where}. Is the CUBRID broker running (cubrid broker start), and is this its port (BROKER_PORT in cubrid_broker.conf, 33000 by default)?`;
  }
  if (error.code === 'ENOTFOUND') return `The host ${error.hostname || error.address || ''} was not found`;
  if (error.code === 'ETIMEDOUT') return `Could not reach ${where} within 30 seconds`;
  if (error.code === 'EHANDSHAKE') return `${where} did not answer the CUBRID broker handshake within 30 seconds. Is this the broker port?`;
  if (error.code === 'ECLOSED' || error.code === 'ECONNRESET' || error.code === 'EPIPE') {
    return `The server closed the connection. Is ${where} a CUBRID broker port, and is the broker's ACCESS_LIST open to this computer?`;
  }
  const text = String(error.message || error);
  const hints = [];
  if (error.broker) hints.push('The broker turned the connection away: check its ACCESS_LIST and that the broker is not shut down.');
  if (/Failed to connect to database server|database .* not found|Unknown database|-677|-985/i.test(text) || error.cubridCode === -677) {
    hints.push(`Is the database "${databaseOf(conn || {})}" started on the server (cubrid server start ${databaseOf(conn || {}) || '<name>'}) and listed in databases.txt?`);
  }
  if (/Incorrect or missing password|User .* is invalid|-171|-165/i.test(text) || error.cubridCode === -171 || error.cubridCode === -165) {
    hints.push('Check the user and password (the dba user has no password on a new database).');
  }
  if (/Has been interrupted|Query execution has been cancelled|timed out/i.test(text) && conn && timeoutOf(conn)) {
    hints.push(`This connection's query timeout (${timeoutOf(conn)} s) ended it.`);
  }
  const code = error.cubridCode ? ` (CUBRID error ${error.cubridCode})` : '';
  const message = `${text}${code}`;
  return hints.length ? `${message}\n${hints.join('\n')}` : message;
};

// ------------------------------------------------- the SQL statements

// The statements of a run: a PREPARE takes one. Strings, quoted names
// ("", ``, []) and comments (--, //, /* */) are not split.
function splitStatements(sql) {
  const statements = [];
  const text = String(sql || '');
  let start = 0;
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if ((c === '-' && text[i + 1] === '-') || (c === '/' && text[i + 1] === '/')) {
      const end = text.indexOf('\n', i);
      i = end < 0 ? text.length : end;
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 2;
    } else if (c === "'" || c === '"' || c === '`' || c === '[') {
      const close = c === '[' ? ']' : c;
      let j = i + 1;
      while (j < text.length) {
        if (text[j] === close) {
          if (close !== ']' && text[j + 1] === close) {
            j += 2;
            continue;
          }
          break;
        }
        if (c === "'" && text[j] === '\\') j += 1;
        j += 1;
      }
      i = j + 1;
    } else if (c === ';') {
      statements.push(text.slice(start, i));
      start = i + 1;
      i += 1;
    } else {
      i += 1;
    }
  }
  statements.push(text.slice(start));
  return statements
    .map((s) => s.trim())
    .filter((s) => s.replace(/--[^\n]*|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '').trim());
}

// Studio's notebooks cap a cell with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// The wrapper is taken off and the cell runs as written, with the cap as
// the most rows read, so an ORDER BY inside holds and a statement that is
// not a SELECT (SHOW, DESC, CALL) still runs.
const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;

function studioPaging(sql) {
  if (typeof sql !== 'string') return { sql, cap: null };
  const wrapped = ROW_CAP_WRAPPER.exec(sql);
  if (!wrapped) return { sql, cap: null };
  return { sql: wrapped[1].replace(/[\s;]+$/, ''), cap: Number(wrapped[2]) };
}

// ---------------------------------------------------------- running them

// A result as a grid. Duplicate and empty names get a suffix.
const toTable = (columns, rows) => {
  const names = [];
  columns.forEach((column, index) => {
    const base = column.name == null || column.name === '' ? `column${index + 1}` : String(column.name);
    let label = base;
    let n = 2;
    while (names.includes(label)) {
      label = `${base}_${n}`;
      n += 1;
    }
    names.push(label);
  });
  return {
    fields: names.map((name, index) => ({ name, type: TYPE_NAMES[columns[index].type] || '' })),
    data: rows.map((row) => Object.fromEntries(names.map((name, index) => [name, row[index] === undefined ? null : row[index]]))),
  };
};

// CLOB values as text, BLOB values as hex: each read with READ_LOB.
const readLobs = async (client, rows) => {
  for (const row of rows) {
    for (let c = 0; c < row.length; c += 1) {
      const value = row[c];
      if (!value || typeof value !== 'object' || !value.lob) continue;
      const length = Math.min(value.size, MAX_LOB_BYTES);
      const bytes = length > 0 ? await client.readLob(value.handle, length) : Buffer.alloc(0);
      const more = value.size > length ? `... (${value.size} bytes)` : '';
      row[c] = value.lob === 'CLOB' ? `${bytes.toString('utf8')}${more}` : `0x${Buffer.from(bytes).toString('hex')}${more}`;
    }
  }
};

// One statement: PREPARE, EXECUTE, then FETCH until the cap. Answers the
// grid, or the rows changed for a statement without rows.
const runStatement = async (client, sql, { cap, timeoutMs, isCancelled }) => {
  const statement = await client.prepare(sql);
  try {
    const result = await client.execute(statement, timeoutMs);
    statement.columns = result.columns;
    statement.stmtType = result.stmtType;
    if (result.stmtType !== STMT.SELECT && !result.columns.length) {
      return { fields: [], data: [], rowCount: Math.max(result.changed, 0) };
    }
    const rows = [...result.rows];
    let done = result.done || rows.length >= result.total;
    while (!done && rows.length < cap && !(isCancelled && isCancelled())) {
      const page = await client.fetch(statement, rows.length + 1, Math.min(FETCH_SIZE, cap - rows.length));
      rows.push(...page.rows);
      done = page.done || !page.rows.length || rows.length >= result.total;
    }
    const shown = rows.slice(0, cap);
    await readLobs(client, shown);
    const table = toTable(result.columns, shown);
    return { ...table, rowCount: table.data.length };
  } finally {
    await client.closeStatement(statement.handle);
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
  if (!databaseOf(conn)) throw new Error('Database is required: its name on the server, such as demodb');
  if (/[\s:;/@]/.test(databaseOf(conn))) throw new Error('Database is the name only (such as demodb): no URL, host or port');
  if (conn.queryTimeout !== undefined && conn.queryTimeout !== '' && conn.queryTimeout !== null) {
    const seconds = Number(conn.queryTimeout);
    if (!Number.isInteger(seconds) || seconds < 0) throw new Error('Query timeout must be a whole number of seconds (0 for none)');
  }
};

// Test Connection: the handshake, the sign-in and SELECT 1 FROM db_root.
const test = async (conn) => {
  await validate(conn);
  try {
    return await withClient(conn, async (client) => {
      const table = await runStatement(client, 'SELECT 1 FROM db_root', { cap: 1, timeoutMs: 0 });
      return Boolean(table.data[0] && Number(Object.values(table.data[0])[0]) === 1);
    });
  } catch (error) {
    throw new Error(messageOf(error, conn));
  }
};

// Stop answers at once: the broker cancels the running statement of this
// connection's CAS, and the connection is dropped.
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
      if (open && open.processId) await cancelOnBroker(conn, open.processId, open.protocol || PROTOCOL);
      if (open) open.destroy();
    });
  }
  const work = (async () => {
    try {
      await validate(conn);
      const statements = splitStatements(text);
      if (!statements.length) return { success: true, data: [], fields: [], rowCount: 0 };
      client = await openClient(conn);
      if (cancelled) return { success: false, error: 'Query cancelled' };
      let table = null;
      for (const statement of statements) {
        if (cancelled) break;
        table = await runStatement(client, statement, { cap, timeoutMs: timeoutOf(conn) * 1000, isCancelled: () => cancelled });
      }
      if (cancelled) return { success: false, error: 'Query cancelled' };
      if (!table) return { success: true, data: [], fields: [], rowCount: 0 };
      return { success: true, data: table.data, fields: table.fields, rowCount: table.rowCount };
    } catch (error) {
      if (cancelled) return { success: false, error: 'Query cancelled' };
      return { success: false, error: messageOf(error, conn) };
    } finally {
      if (client) await client.close();
    }
  })();
  return Promise.race([work, cancelledAnswer]);
};

// ------------------------------------------------------------ Data tree

// Every row of a catalog query, as objects with lower-case keys.
const catalog = async (client, sql) => {
  const table = await runStatement(client, sql, { cap: 1000000, timeoutMs: 0 });
  return table.data.map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key.toLowerCase(), value])));
};

const literal = (value) => `'${String(value).replace(/'/g, "''")}'`;
const ownerFilter = (conn, column) => {
  const owners = ownersOf(conn);
  return owners.length ? ` AND LOWER(${column}) IN (${owners.map(literal).join(', ')})` : '';
};

// VARCHAR(40), NUMERIC(10,2), SET OF INTEGER, ENUM: as CUBRID names them.
const CATALOG_NAMES = { VARBIT: 'BIT VARYING', VARNCHAR: 'NCHAR VARYING', SHORT: 'SMALLINT', SEQUENCE: 'LIST' };
const typeLabel = (column) => {
  const raw = String(column.data_type || '').toUpperCase();
  const name = CATALOG_NAMES[raw] || raw;
  const prec = Number(column.prec) || 0;
  const scale = Number(column.scale) || 0;
  if (/^(SET|MULTISET|LIST)$/.test(name)) {
    const element = column.element ? ` OF ${CATALOG_NAMES[column.element] || (column.element === 'STRING' ? 'VARCHAR' : column.element)}` : '';
    return `${name}${element}`;
  }
  if (name === 'NUMERIC' && prec) return `NUMERIC(${prec},${scale})`;
  // The catalog names VARCHAR "STRING"; STRING is VARCHAR(1073741823).
  if ((name === 'STRING' || name === 'VARCHAR') && prec) return prec === 1073741823 ? 'STRING' : `VARCHAR(${prec})`;
  if (/^(CHAR|NCHAR|NCHAR VARYING|BIT|BIT VARYING)$/.test(name) && prec) return `${name}(${prec})`;
  return name;
};

const key3 = (owner, table, column) => `${String(owner).toLowerCase()}.${String(table).toLowerCase()}.${String(column).toLowerCase()}`;

// The Data tree: the tables and views of each owner (CUBRID 11.2 and later
// keep tables per owner, like schemas), with their columns, primary keys,
// foreign keys and AUTO_INCREMENT columns, from the catalog views db_class,
// db_attribute, db_attr_setdomain_elm, db_index_key, db_serial and the
// foreign keys of db_index.
const extractSchema = async (conn) => {
  try {
    return await withClient(conn, async (client) => {
      const classes = await catalog(
        client,
        `SELECT c.class_name, c.owner_name, c.class_type FROM db_class c WHERE c.is_system_class = 'NO'` +
          ` AND NOT EXISTS (SELECT 1 FROM db_partition p WHERE p.partition_class_name = c.class_name AND p.owner_name = c.owner_name)` +
          `${ownerFilter(conn, 'c.owner_name')} ORDER BY c.owner_name, c.class_name`,
      );
      const attributes = await catalog(
        client,
        `SELECT a.class_name, a.owner_name, a.attr_name, a.data_type, a.prec, a.scale, a.def_order, a.is_nullable, a.default_value` +
          ` FROM db_attribute a, db_class c WHERE a.class_name = c.class_name AND a.owner_name = c.owner_name` +
          ` AND c.is_system_class = 'NO' AND a.attr_type = 'INSTANCE'${ownerFilter(conn, 'c.owner_name')}`,
      );
      const elements = await catalog(
        client,
        `SELECT e.class_name, e.owner_name, e.attr_name, e.data_type FROM db_attr_setdomain_elm e, db_class c` +
          ` WHERE e.class_name = c.class_name AND e.owner_name = c.owner_name AND c.is_system_class = 'NO'${ownerFilter(conn, 'c.owner_name')}`,
      ).catch(() => []);
      const keys = await catalog(
        client,
        `SELECT k.class_name, k.owner_name, k.key_attr_name, k.key_order, i.is_primary_key, i.is_foreign_key, i.index_name` +
          ` FROM db_index_key k, db_index i WHERE k.index_name = i.index_name AND k.class_name = i.class_name AND k.owner_name = i.owner_name` +
          ` AND (i.is_primary_key = 'YES' OR i.is_foreign_key = 'YES')${ownerFilter(conn, 'i.owner_name')}`,
      );
      const serials = await catalog(client, 'SELECT unique_name, class_name, attr_name FROM db_serial WHERE attr_name IS NOT NULL').catch(() => []);
      const references = await foreignKeyTargets(client, conn);

      const element = new Map(elements.map((e) => [key3(e.owner_name, e.class_name, e.attr_name), String(e.data_type || '').toUpperCase()]));
      const primary = new Map();
      const foreign = new Map();
      keys.forEach((k) => {
        const id = key3(k.owner_name, k.class_name, k.key_attr_name);
        if (k.is_primary_key === 'YES') primary.set(id, (Number(k.key_order) || 0) + 1);
        if (k.is_foreign_key === 'YES') {
          const target = references.get(`${String(k.owner_name).toLowerCase()}.${String(k.class_name).toLowerCase()}.${String(k.index_name).toLowerCase()}`);
          if (target) {
            const list = foreign.get(id) || [];
            const position = Number(k.key_order) || 0;
            list.push({
              name: k.index_name,
              schema: String(target.owner).toLowerCase(),
              tableName: target.table,
              columnName: target.columns[position] || target.columns[0] || '',
              keySeq: position + 1,
            });
            foreign.set(id, list);
          }
        }
      });
      // An AUTO_INCREMENT column has a serial named owner.table_ai_column.
      const auto = new Set(serials.map((s) => key3(String(s.unique_name || '').split('.')[0], s.class_name, s.attr_name)));
      const byTable = new Map();
      attributes.forEach((a) => {
        const id = `${String(a.owner_name).toLowerCase()}.${String(a.class_name).toLowerCase()}`;
        const list = byTable.get(id) || [];
        list.push(a);
        byTable.set(id, list);
      });
      const tables = classes.map((c) => {
        const id = `${String(c.owner_name).toLowerCase()}.${String(c.class_name).toLowerCase()}`;
        const columns = (byTable.get(id) || [])
          .slice()
          .sort((a, b) => Number(a.def_order) - Number(b.def_order))
          .map((a, index) => {
            const columnId = key3(a.owner_name, a.class_name, a.attr_name);
            const sequence = primary.get(columnId) || 0;
            const prec = Number(a.prec) || 0;
            return {
              name: a.attr_name,
              typeName: typeLabel({ ...a, element: element.get(columnId) }),
              ordinalPosition: index + 1,
              primaryKeySequenceId: sequence,
              columnDisplaySize: prec,
              scale: Number(a.scale) || 0,
              precision: String(a.data_type).toUpperCase() === 'NUMERIC' ? prec : 0,
              columnProperties: [],
              autoincrement: auto.has(columnId),
              primaryKey: sequence > 0,
              nullable: a.is_nullable !== 'NO',
              foreignKeys: foreign.get(columnId) || [],
            };
          });
        return {
          name: c.class_name,
          // Owners are kept in upper case; CUBRID writes them in lower case.
          schema: String(c.owner_name).toLowerCase(),
          type: String(c.class_type).toUpperCase() === 'VCLASS' ? 'VIEW' : 'TABLE',
          columns,
        };
      });
      return { tables };
    });
  } catch (error) {
    throw new Error(messageOf(error, conn));
  }
};

// The table and columns each foreign key points at, read from SHOW CREATE
// TABLE of the tables that have one (the catalog views do not name them):
//   CONSTRAINT [fk_name] FOREIGN KEY ([a]) REFERENCES [owner].[table] ([id])
const foreignKeyTargets = async (client, conn) => {
  const map = new Map();
  const owners = await catalog(
    client,
    `SELECT DISTINCT class_name, owner_name FROM db_index WHERE is_foreign_key = 'YES'${ownerFilter(conn, 'owner_name')}`,
  ).catch(() => []);
  for (const row of owners) {
    try {
      const shown = await catalog(client, `SHOW CREATE TABLE [${String(row.owner_name).replace(/]/g, '')}].[${String(row.class_name).replace(/]/g, '')}]`);
      const ddl = String(shown[0] && (shown[0]['create table'] || Object.values(shown[0])[1] || ''));
      parseForeignKeys(ddl).forEach((fk) => {
        map.set(`${String(row.owner_name).toLowerCase()}.${String(row.class_name).toLowerCase()}.${fk.name.toLowerCase()}`, {
          owner: fk.owner || row.owner_name,
          table: fk.table,
          columns: fk.columns,
        });
      });
    } catch {
      // A table we may not read: its foreign keys are not shown.
    }
  }
  return map;
};

const unquote = (name) => String(name || '').trim().replace(/^[[`"]|[\]`"]$/g, '');
const parseForeignKeys = (ddl) => {
  const found = [];
  const pattern = /CONSTRAINT\s+(\[[^\]]+\]|`[^`]+`|"[^"]+"|\w+)\s+FOREIGN\s+KEY\s*\(([^)]*)\)\s*REFERENCES\s+((?:\[[^\]]+\]|`[^`]+`|"[^"]+"|\w+)(?:\s*\.\s*(?:\[[^\]]+\]|`[^`]+`|"[^"]+"|\w+))?)\s*\(([^)]*)\)/gi;
  let match;
  while ((match = pattern.exec(String(ddl || '')))) {
    const target = match[3].split(/\s*\.\s*/).map(unquote);
    found.push({
      name: unquote(match[1]),
      owner: target.length > 1 ? target[0] : null,
      table: target[target.length - 1],
      columns: match[4].split(',').map(unquote),
    });
  }
  return found;
};

// The users, for the form's owner picker.
const listOwners = async (conn) =>
  withClient(conn, async (client) => {
    const rows = await catalog(client, 'SELECT name FROM db_user ORDER BY name');
    return rows.map((row) => String(row.name).toLowerCase());
  });

const sameTarget = (a, b) =>
  hostOf(a).toLowerCase() === hostOf(b).toLowerCase() && portOf(a) === portOf(b) && databaseOf(a).toLowerCase() === databaseOf(b).toLowerCase();

const nameHint = (conn) => databaseOf(conn) || hostOf(conn).split('.')[0] || conn.name;

const agentHint = (conn) =>
  '\n\n## Dialect Specifics\nYou are connected to CUBRID through its broker; write CUBRID SQL. ' +
  `Unqualified tables belong to the signed-in user (${userOf(conn || {})}); name another owner's table as owner.table. ` +
  'Names are not case sensitive; quote them with "double quotes" or [brackets]. LIMIT n (and LIMIT offset, n) caps a SELECT; ' +
  'a query without a table can use FROM db_root. WITH (CTEs, also RECURSIVE), window functions, MERGE, ' +
  'INSERT ... ON DUPLICATE KEY UPDATE, REPLACE, AUTO_INCREMENT columns, SERIALs (serial_name.NEXT_VALUE), ' +
  'collection types SET, MULTISET and LIST, ENUM, JSON (JSON_EXTRACT, ->, ->>), CLOB/BLOB (CLOB_TO_CHAR), ' +
  'SYSDATE, SYSDATETIME, TO_CHAR, DATEDIFF and CONNECT BY hierarchical queries are available. ' +
  'SHOW TABLES, SHOW COLUMNS FROM t, DESC t and SHOW CREATE TABLE t describe the database; the catalog views are ' +
  'db_class, db_attribute, db_index, db_index_key, db_user and db_serial. Each run is its own session with auto-commit.';

exports.activate = (api) => {
  // From here on Studio can save, test and query CUBRID connections and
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
  // The form's owner picker. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('cubrid:list-owners', async (_event, conn) => {
    try {
      await validate(conn || {});
      return { ok: true, items: await listOwners(conn || {}) };
    } catch (error) {
      return { ok: false, error: messageOf(error, conn || {}) };
    }
  });
  api.log.info('CUBRID connections are available');
};

exports.deactivate = () => {};

// For the extension's own tests.
exports.internals = {
  descriptor,
  validate,
  test,
  query,
  extractSchema,
  listOwners,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  splitStatements,
  studioPaging,
  toTable,
  typeLabel,
  parseForeignKeys,
  readData,
  readColumns,
  readTuples,
  zoned,
  cancelOnBroker,
  Reader,
  Writer,
  Client,
  FC,
  U,
  STMT,
  DRIVER_INFO,
  PROTOCOL,
  MAX_ROWS,
  setConnector: (fake) => {
    connector = fake;
  },
};
