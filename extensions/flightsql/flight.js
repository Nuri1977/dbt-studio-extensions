// The Arrow Flight SQL client of the extension: gRPC calls to a Flight SQL
// server (arrow.flight.protocol.FlightService) and the Arrow record batches
// they answer with, turned into rows.
//
// It has no .proto files and no protobuf library: the few Flight and Flight
// SQL messages it sends and reads are written and read by the small
// protobuf code below (field numbers from Arrow's Flight.proto and
// FlightSql.proto). gRPC itself is @grpc/grpc-js and the Arrow IPC reader is
// apache-arrow, both plain JavaScript, bundled in vendor/flight.js.
//
// A statement runs the way Flight SQL says:
//   GetFlightInfo(CommandStatementQuery)  ->  FlightInfo (schema, endpoints)
//   DoGet(ticket) for each endpoint       ->  a stream of FlightData
// and a statement without rows (DDL, INSERT, UPDATE) as
//   DoPut(CommandStatementUpdate)         ->  DoPutUpdateResult (row count)
// Sign-in is Flight's basic auth: a Handshake call with
// "authorization: Basic ..." answered with "authorization: Bearer <token>",
// which every later call carries; or a token given by the user.

const fs = require('node:fs');
const { grpc, arrow } = require('./vendor/flight.js');

const SERVICE = '/arrow.flight.protocol.FlightService/';
const SQL_TYPE_URL = 'type.googleapis.com/arrow.flight.protocol.sql.';
const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const MAX_BINARY_BYTES = 4096;
const CONTINUATION = 0xffffffff;
const identity = (value) => value;

// ------------------------------------------------------------- protobuf

const varint = (value) => {
  let rest = BigInt.asUintN(64, BigInt(value));
  const bytes = [];
  while (rest > 127n) {
    bytes.push(Number(rest & 127n) | 128);
    rest >>= 7n;
  }
  bytes.push(Number(rest));
  return Buffer.from(bytes);
};

// Writes a message field by field. A field left undefined (or null) is not
// written; an empty string is (Flight SQL's `optional string` tells the two
// apart).
class Writer {
  constructor() {
    this.parts = [];
  }

  bytes(field, value) {
    if (value === undefined || value === null) return this;
    const buffer = Buffer.isBuffer(value) ? value : Buffer.from(value);
    this.parts.push(varint((field << 3) | 2), varint(buffer.length), buffer);
    return this;
  }

  string(field, value) {
    if (value === undefined || value === null) return this;
    return this.bytes(field, Buffer.from(String(value), 'utf8'));
  }

  uint(field, value) {
    if (value === undefined || value === null) return this;
    this.parts.push(varint(field << 3), varint(value));
    return this;
  }

  bool(field, value) {
    return value ? this.uint(field, 1) : this;
  }

  finish() {
    return Buffer.concat(this.parts);
  }
}

const readVarint = (buffer, at) => {
  let result = 0n;
  let shift = 0n;
  let i = at;
  for (;;) {
    if (i >= buffer.length) throw new Error('A protobuf message ended inside a number');
    const byte = buffer[i];
    i += 1;
    result |= BigInt(byte & 127) << shift;
    if (byte < 128) return [result, i];
    shift += 7n;
  }
};

// Reads a message into a Map of field number to its values (numbers as
// BigInt, everything length-delimited as a Buffer).
const decode = (buffer) => {
  const fields = new Map();
  let i = 0;
  while (i < buffer.length) {
    const [key, next] = readVarint(buffer, i);
    i = next;
    const field = Number(key >> 3n);
    const wire = Number(key & 7n);
    let value;
    if (wire === 0) {
      [value, i] = readVarint(buffer, i);
    } else if (wire === 2) {
      let length;
      [length, i] = readVarint(buffer, i);
      value = buffer.subarray(i, i + Number(length));
      i += Number(length);
    } else if (wire === 1) {
      value = buffer.subarray(i, i + 8);
      i += 8;
    } else if (wire === 5) {
      value = buffer.subarray(i, i + 4);
      i += 4;
    } else {
      throw new Error(`Unsupported protobuf wire type ${wire}`);
    }
    if (!fields.has(field)) fields.set(field, []);
    fields.get(field).push(value);
  }
  return fields;
};
const first = (fields, field) => (fields.get(field) || [])[0];
const all = (fields, field) => fields.get(field) || [];

// ------------------------------------------------------ Flight messages

// A Flight SQL command packed in google.protobuf.Any.
const command = (name, body) => new Writer().string(1, `${SQL_TYPE_URL}${name}`).bytes(2, body || Buffer.alloc(0)).finish();
// FlightDescriptor { type = CMD (2), cmd }.
const descriptorOf = (cmd) => new Writer().uint(1, 2).bytes(2, cmd).finish();

const statementQuery = (sql) => command('CommandStatementQuery', new Writer().string(1, sql).finish());
const statementUpdate = (sql) => command('CommandStatementUpdate', new Writer().string(1, sql).finish());
const getCatalogs = () => command('CommandGetCatalogs');
// catalog, db_schema_filter_pattern
const getDbSchemas = (catalog, pattern) =>
  command('CommandGetDbSchemas', new Writer().string(1, catalog).string(2, pattern).finish());
// catalog, db_schema_filter_pattern, table_name_filter_pattern, table_types,
// include_schema
const getTables = ({ catalog, schemaPattern, tablePattern, tableTypes, includeSchema } = {}) => {
  const writer = new Writer().string(1, catalog).string(2, schemaPattern).string(3, tablePattern);
  (tableTypes || []).forEach((type) => writer.string(4, type));
  return command('CommandGetTables', writer.bool(5, includeSchema).finish());
};
// catalog, db_schema, table
const getPrimaryKeys = (catalog, schema, table) =>
  command('CommandGetPrimaryKeys', new Writer().string(1, catalog).string(2, schema).string(3, table).finish());

// FlightInfo { schema = 1, flight_descriptor = 2, endpoint = 3,
// total_records = 4, total_bytes = 5 }; FlightEndpoint { ticket = 1,
// location = 2 }; Ticket { ticket = 1 }; Location { uri = 1 }.
const parseFlightInfo = (buffer) => {
  const fields = decode(buffer);
  const records = first(fields, 4);
  return {
    schema: first(fields, 1) || null,
    endpoints: all(fields, 3).map((raw) => {
      const endpoint = decode(raw);
      const ticket = first(endpoint, 1);
      return {
        ticket: ticket ? first(decode(ticket), 1) || Buffer.alloc(0) : Buffer.alloc(0),
        locations: all(endpoint, 2).map((location) => String(first(decode(location), 1) || '')),
      };
    }),
    totalRecords: records === undefined ? -1 : Number(BigInt.asIntN(64, records)),
  };
};

// FlightData { flight_descriptor = 1, data_header = 2, app_metadata = 3,
// data_body = 1000 }.
const parseFlightData = (buffer) => {
  const fields = decode(buffer);
  return { header: first(fields, 2) || null, body: first(fields, 1000) || Buffer.alloc(0) };
};

// Flight sends each Arrow IPC message as a FlightData; the IPC stream format
// frames each as continuation marker, metadata length (8-byte aligned),
// metadata, body.
const frame = (header, body) => {
  const padding = (8 - (header.length % 8)) % 8;
  const prefix = Buffer.alloc(8);
  prefix.writeUInt32LE(CONTINUATION, 0);
  prefix.writeInt32LE(header.length + padding, 4);
  return [prefix, header, Buffer.alloc(padding), body || Buffer.alloc(0)];
};
const END_OF_STREAM = Buffer.from([0xff, 0xff, 0xff, 0xff, 0, 0, 0, 0]);

// The rows of a record batch message (0 for a schema or a dictionary).
const batchRows = (header) => {
  try {
    const message = arrow.Message.decode(header);
    if (!message.isRecordBatch()) return 0;
    return Number(message.header().length);
  } catch {
    return 0;
  }
};

// FlightInfo's schema is already a framed IPC message (or empty).
const schemaStream = (schema) => {
  if (!schema || !schema.length) return null;
  const framed = schema.readUInt32LE(0) === CONTINUATION ? schema : Buffer.concat([Buffer.from([0xff, 0xff, 0xff, 0xff]), schema]);
  return Buffer.concat([framed, END_OF_STREAM]);
};

// ------------------------------------------------------------ values

const pad = (value, width = 2) => String(value).padStart(width, '0');

// A day count or milliseconds since 1970 as YYYY-MM-DD (UTC).
const dateText = (ms) => {
  const date = new Date(Number(ms));
  if (Number.isNaN(date.getTime())) return String(ms);
  return `${pad(date.getUTCFullYear(), 4)}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
};

const UNIT_DIGITS = { 0: 0, 1: 3, 2: 6, 3: 9 };
const UNIT_PER_SECOND = { 0: 1n, 1: 1000n, 2: 1000000n, 3: 1000000000n };

// A count of `unit` since midnight or 1970 as text, keeping every digit.
const splitTime = (raw, unit) => {
  const per = UNIT_PER_SECOND[unit] || 1n;
  let total = BigInt(raw);
  let seconds = total / per;
  let fraction = total % per;
  if (fraction < 0n) {
    fraction += per;
    seconds -= 1n;
  }
  total = seconds;
  const digits = UNIT_DIGITS[unit] || 0;
  const tail = digits && fraction ? `.${pad(fraction, digits).replace(/0+$/, '')}` : '';
  return { seconds: total, tail };
};

const timeText = (raw, unit) => {
  const { seconds, tail } = splitTime(raw, unit);
  const s = Number(seconds);
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}${tail}`;
};

const timestampText = (raw, unit, timezone) => {
  const { seconds, tail } = splitTime(raw, unit);
  const date = new Date(Number(seconds) * 1000);
  if (Number.isNaN(date.getTime())) return String(raw);
  const text =
    `${pad(date.getUTCFullYear(), 4)}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ` +
    `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}${tail}`;
  return timezone ? `${text}Z` : text;
};

// An interval as text, such as "1 year 2 months 3 days 04:05:06.5".
// apache-arrow answers YEAR_MONTH as [years, months], DAY_TIME as [days,
// milliseconds] and MONTH_DAY_NANO as [months, days, nanoseconds low and
// high 32 bits].
const intervalText = (value, unit) => {
  const parts = Array.from(value || [], Number);
  let months = 0;
  let days = 0;
  let nanos = 0n;
  if (unit === arrow.IntervalUnit.YEAR_MONTH) {
    months = parts.length > 1 ? parts[0] * 12 + parts[1] : parts[0] || 0;
  } else if (unit === arrow.IntervalUnit.DAY_TIME) {
    days = parts[0] || 0;
    nanos = BigInt(parts[1] || 0) * 1000000n;
  } else {
    months = parts[0] || 0;
    days = parts[1] || 0;
    nanos = (BigInt.asIntN(32, BigInt(parts[3] || 0)) << 32n) | BigInt((parts[2] || 0) >>> 0);
  }
  const words = [];
  const say = (count, word) => {
    if (count) words.push(`${count} ${word}${Math.abs(count) === 1 ? '' : 's'}`);
  };
  say(Math.trunc(months / 12), 'year');
  say(months % 12, 'month');
  say(days, 'day');
  if (nanos) words.push(`${nanos < 0n ? '-' : ''}${timeText(nanos < 0n ? -nanos : nanos, 3)}`);
  return words.length ? words.join(' ') : '00:00:00';
};

const decimalText = (raw, scale) => {
  const value = typeof raw === 'bigint' ? raw : arrow.bigNumToBigInt(raw);
  if (!scale) return value.toString();
  const negative = value < 0n;
  const digits = (negative ? -value : value).toString().padStart(scale + 1, '0');
  return `${negative ? '-' : ''}${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
};

const hex = (bytes) => {
  const shown = bytes.subarray(0, MAX_BINARY_BYTES);
  return `\\x${Buffer.from(shown.buffer, shown.byteOffset, shown.byteLength).toString('hex')}${bytes.length > MAX_BINARY_BYTES ? '...' : ''}`;
};

const integer = (value) => {
  if (typeof value !== 'bigint') return value;
  return value <= MAX_SAFE && value >= -MAX_SAFE ? Number(value) : value.toString();
};

// One Arrow value as JSON carries it without losing anything: big integers
// and decimals as text, dates and times as ISO text, bytes as \x hex, lists,
// structs and maps as JSON text.
const plain = (value, type) => {
  if (value === null || value === undefined) return null;
  const T = arrow.Type;
  switch (type.typeId) {
    case T.Int:
      return integer(value);
    case T.Float: {
      const number = Number(value);
      return Number.isFinite(number) ? number : String(number);
    }
    case T.Decimal:
      return decimalText(value, type.scale);
    case T.Bool:
      return Boolean(value);
    case T.Date:
      return dateText(value);
    case T.Time:
      return timeText(value, type.unit);
    case T.Timestamp:
      // apache-arrow answers milliseconds; the raw value keeps micro- and
      // nanoseconds (see rowsOf).
      return timestampText(BigInt(Math.round(Number(value))), 1, type.timezone);
    case T.Binary:
    case T.LargeBinary:
    case T.FixedSizeBinary:
    case T.BinaryView:
      return value instanceof Uint8Array ? hex(value) : String(value);
    case T.Utf8:
    case T.LargeUtf8:
    case T.Utf8View:
      return String(value);
    case T.List:
    case T.LargeList:
    case T.FixedSizeList:
    case T.Struct:
    case T.Map:
      return JSON.stringify(nested(value, type));
    case T.Interval:
      return intervalText(value, type.unit);
    case T.Duration:
      return `${integer(BigInt(value))} ${['s', 'ms', 'us', 'ns'][type.unit] || ''}`.trim();
    case T.Null:
      return null;
    default:
      if (typeof value === 'bigint') return integer(value);
      if (value && typeof value === 'object') return JSON.stringify(jsonSafe(value));
      return typeof value === 'number' || typeof value === 'boolean' ? value : String(value);
  }
};

// Any other value (a union, an interval, an extension type) as plain JSON,
// without knowing its type.
const jsonSafe = (value) => {
  if (value === null || value === undefined) return null;
  if (typeof value === 'bigint') return integer(value);
  if (value instanceof Uint8Array) return hex(value);
  if (ArrayBuffer.isView(value)) return Array.from(value, jsonSafe);
  if (typeof value !== 'object') return typeof value === 'number' && !Number.isFinite(value) ? String(value) : value;
  if (Array.isArray(value)) return value.map(jsonSafe);
  if (typeof value.toJSON === 'function') {
    const json = value.toJSON();
    if (json !== value) return jsonSafe(json);
  }
  if (typeof value[Symbol.iterator] === 'function') return Array.from(value, jsonSafe);
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, jsonSafe(item)]));
};

// Types plain() turns into one JSON value of their own.
const SCALARS = new Set(
  ['Int', 'Float', 'Decimal', 'Bool', 'Date', 'Time', 'Timestamp', 'Binary', 'LargeBinary', 'FixedSizeBinary', 'BinaryView', 'Utf8', 'LargeUtf8', 'Utf8View', 'Null']
    .map((name) => arrow.Type[name])
    .filter((id) => id !== undefined),
);

// The inside of a list, struct or map, as plain JSON values.
const nested = (value, type) => {
  if (value === null || value === undefined) return null;
  const T = arrow.Type;
  const children = type.children || [];
  switch (type.typeId) {
    case T.List:
    case T.LargeList:
    case T.FixedSizeList:
      return Array.from(value, (item) => nested(item, children[0].type));
    case T.Struct: {
      const out = {};
      children.forEach((child) => {
        out[child.name] = nested(value[child.name], child.type);
      });
      return out;
    }
    case T.Map: {
      const json = typeof value.toJSON === 'function' ? value.toJSON() : value;
      const entry = children[0] && children[0].type.children ? children[0].type.children : [];
      const out = {};
      Object.entries(json).forEach(([key, item]) => {
        out[key] = nested(item, entry[1] ? entry[1].type : { typeId: -1 });
      });
      return out;
    }
    default:
      return SCALARS.has(type.typeId) ? plain(value, type) : jsonSafe(value);
  }
};

// A timestamp column's raw 64-bit values, so micro- and nanoseconds are
// kept (apache-arrow's get() answers milliseconds as a float).
const rawTimestamps = (vector) => {
  const values = [];
  vector.data.forEach((chunk) => {
    const valid = (i) => chunk.nullCount === 0 || (chunk.nullBitmap && (chunk.nullBitmap[(chunk.offset + i) >> 3] & (1 << ((chunk.offset + i) & 7))));
    const raw = chunk.values;
    for (let i = 0; i < chunk.length; i += 1) values.push(valid(i) ? raw[chunk.offset + i] : null);
  });
  return values;
};

// The short Arrow type name shown in the results grid, such as INT64,
// DECIMAL(15,2), TIMESTAMP(us, UTC).
const typeName = (type) => {
  const T = arrow.Type;
  const units = ['s', 'ms', 'us', 'ns'];
  switch (type.typeId) {
    case T.Int:
      return `${type.isSigned ? 'INT' : 'UINT'}${type.bitWidth}`;
    case T.Float:
      return ['FLOAT16', 'FLOAT32', 'FLOAT64'][type.precision] || 'FLOAT';
    case T.Decimal:
      return `DECIMAL(${type.precision},${type.scale})`;
    case T.Timestamp:
      return `TIMESTAMP(${units[type.unit]}${type.timezone ? `, ${type.timezone}` : ''})`;
    case T.Utf8:
    case T.LargeUtf8:
    case T.Utf8View:
      return 'UTF8';
    default:
      return String(type).toUpperCase();
  }
};

// Rows of an Arrow table, at most maxRows of them. Column names may repeat
// in SQL, so later ones get _2, _3.
const rowsOf = (table, maxRows) => {
  const fields = table.schema.fields;
  const names = uniqueNames(fields.map((field) => field.name));
  const count = Math.min(table.numRows, maxRows);
  const columns = fields.map((field, index) => {
    const vector = table.getChildAt(index);
    if (field.type.typeId === arrow.Type.Timestamp) {
      const raw = rawTimestamps(vector);
      return (row) => (raw[row] === null || raw[row] === undefined ? null : timestampText(raw[row], field.type.unit, field.type.timezone));
    }
    return (row) => plain(vector.get(row), field.type);
  });
  const rows = [];
  for (let row = 0; row < count; row += 1) {
    const out = {};
    names.forEach((name, index) => {
      out[name] = columns[index](row);
    });
    rows.push(out);
  }
  return {
    fields: names.map((name, index) => ({ name, type: -1, dataTypeName: typeName(fields[index].type) })),
    rows,
    truncated: table.numRows > maxRows,
  };
};

const uniqueNames = (names) => {
  const seen = new Map();
  return names.map((name, index) => {
    const base = name || `column${index + 1}`;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
};

// ------------------------------------------------------------ the client

// A gRPC error as a sentence: the server's own message, with the status.
const errorOf = (error) => {
  if (!error || typeof error !== 'object' || error.code === undefined) return error instanceof Error ? error : new Error(String(error));
  const names = Object.fromEntries(Object.entries(grpc.status).map(([name, code]) => [code, name]));
  const result = new Error(`${error.details || error.message} (${names[error.code] || `gRPC ${error.code}`})`);
  result.code = error.code;
  return result;
};

const targetOf = (host, port) => {
  const name = String(host).trim();
  const bare = name.replace(/^\[|\]$/g, '');
  return `${bare.includes(':') ? `[${bare}]` : bare}:${port}`;
};

class FlightSqlClient {
  // options: { host, port, tls, skipVerify, caFile, authType ('password' |
  // 'token' | 'none'), username, password, token, connectTimeoutMs }
  constructor(options) {
    this.options = options;
    this.bearer = null;
    this.client = null;
  }

  credentials() {
    const { tls, skipVerify, caFile } = this.options;
    if (!tls) return grpc.credentials.createInsecure();
    const ca = caFile ? fs.readFileSync(caFile) : null;
    const verify = skipVerify ? { rejectUnauthorized: false, checkServerIdentity: () => undefined } : {};
    return grpc.credentials.createSsl(ca, null, null, verify);
  }

  async open() {
    if (this.client) return this;
    this.client = new grpc.Client(targetOf(this.options.host, this.options.port), this.credentials(), {
      'grpc.max_receive_message_length': -1,
      'grpc.max_send_message_length': -1,
      'grpc.keepalive_time_ms': 30000,
      'grpc.keepalive_permit_without_calls': 0,
      'grpc.enable_retries': 0,
    });
    try {
      if (this.options.authType === 'password') await this.handshake();
    } catch (error) {
      this.close();
      throw error;
    }
    return this;
  }

  close() {
    if (this.client) this.client.close();
    this.client = null;
    this.bearer = null;
  }

  deadline(ms) {
    return ms ? new Date(Date.now() + ms) : undefined;
  }

  metadata() {
    const metadata = new grpc.Metadata();
    if (this.bearer) metadata.set('authorization', this.bearer);
    else if (this.options.authType === 'token' && this.options.token) metadata.set('authorization', `Bearer ${this.options.token}`);
    else if (this.options.authType === 'password') metadata.set('authorization', this.basic());
    return metadata;
  }

  basic() {
    return `Basic ${Buffer.from(`${this.options.username || ''}:${this.options.password || ''}`, 'utf8').toString('base64')}`;
  }

  // A server may hand out (or renew) the bearer token in any answer's
  // headers or trailers.
  remember(metadata) {
    if (!metadata || typeof metadata.get !== 'function') return;
    const value = metadata.get('authorization').map(String).find((item) => /^Bearer /i.test(item));
    if (value) this.bearer = value;
  }

  // Flight's basic sign-in: Handshake with the Basic header; the Bearer
  // token comes back in the headers.
  handshake() {
    return new Promise((resolve, reject) => {
      const metadata = new grpc.Metadata();
      metadata.set('authorization', this.basic());
      const call = this.client.makeBidiStreamRequest(`${SERVICE}Handshake`, identity, identity, metadata, {
        deadline: this.deadline(this.options.connectTimeoutMs || 20000),
      });
      call.on('metadata', (headers) => this.remember(headers));
      call.on('data', () => {});
      call.on('error', (error) => reject(errorOf(error)));
      call.on('status', (status) => {
        this.remember(status.metadata);
        if (status.code === grpc.status.OK) resolve();
      });
      call.end();
    });
  }

  unary(method, request, options = {}) {
    return new Promise((resolve, reject) => {
      const call = this.client.makeUnaryRequest(
        `${SERVICE}${method}`,
        identity,
        identity,
        request,
        this.metadata(),
        { deadline: this.deadline(options.timeoutMs) },
        (error, answer) => (error ? reject(errorOf(error)) : resolve(answer)),
      );
      call.on('metadata', (headers) => this.remember(headers));
      call.on('status', (status) => this.remember(status.metadata));
      if (options.onCall) options.onCall(call);
    });
  }

  // A server-streaming call. onMessage may answer false to stop reading:
  // the call is cancelled and the promise resolves.
  serverStream(method, request, options = {}) {
    return new Promise((resolve, reject) => {
      let stopped = false;
      const call = this.client.makeServerStreamRequest(`${SERVICE}${method}`, identity, identity, request, this.metadata(), {
        deadline: this.deadline(options.timeoutMs),
      });
      if (options.onCall) options.onCall(call);
      call.on('metadata', (headers) => this.remember(headers));
      call.on('data', (message) => {
        if (stopped) return;
        let more;
        try {
          more = options.onMessage(message);
        } catch (error) {
          stopped = true;
          call.cancel();
          reject(error);
          return;
        }
        if (more === false) {
          stopped = true;
          call.cancel();
          resolve();
        }
      });
      call.on('error', (error) => {
        if (stopped) return;
        reject(errorOf(error));
      });
      call.on('end', () => {
        if (!stopped) resolve();
      });
      call.on('status', (status) => this.remember(status.metadata));
    });
  }

  // DoPut with only a descriptor: the update commands of Flight SQL. Answers
  // the PutResult messages (their app_metadata).
  put(descriptor, options = {}) {
    return new Promise((resolve, reject) => {
      const results = [];
      const call = this.client.makeBidiStreamRequest(`${SERVICE}DoPut`, identity, identity, this.metadata(), {
        deadline: this.deadline(options.timeoutMs),
      });
      if (options.onCall) options.onCall(call);
      call.on('metadata', (headers) => this.remember(headers));
      call.on('data', (message) => results.push(first(decode(message), 1) || Buffer.alloc(0)));
      call.on('error', (error) => reject(errorOf(error)));
      call.on('status', (status) => {
        this.remember(status.metadata);
        if (status.code === grpc.status.OK) resolve(results);
      });
      call.write(new Writer().bytes(1, descriptor).finish());
      call.end();
    });
  }

  // Action { type = 1, body = 2 } -> stream of Result { body = 1 }.
  async action(type, body, options = {}) {
    const results = [];
    await this.serverStream('DoAction', new Writer().string(1, type).bytes(2, body || Buffer.alloc(0)).finish(), {
      ...options,
      onMessage: (message) => {
        results.push(first(decode(message), 1) || Buffer.alloc(0));
      },
    });
    return results;
  }

  // GetFlightInfo for a command, then DoGet of every endpoint. Answers an
  // Arrow table of at most about maxRows rows (whole record batches) and
  // whether more were left unread.
  async fetch(cmd, options = {}) {
    const maxRows = options.maxRows || Infinity;
    const track = options.track || (() => {});
    const infoBytes = await this.unary('GetFlightInfo', descriptorOf(cmd), {
      timeoutMs: options.timeoutMs,
      onCall: (call) => track({ call }),
    });
    track({ info: infoBytes });
    const info = parseFlightInfo(infoBytes);
    const parts = [];
    let sawSchema = false;
    let rows = 0;
    let more = false;
    for (const endpoint of info.endpoints) {
      if (rows > maxRows) {
        more = true;
        break;
      }
      // An endpoint elsewhere is fetched from this server too: the ticket is
      // the server's, and most servers answer with no location (or this one).
      await this.serverStream('DoGet', new Writer().bytes(1, endpoint.ticket).finish(), {
        timeoutMs: options.timeoutMs,
        onCall: (call) => track({ call }),
        onMessage: (message) => {
          const data = parseFlightData(message);
          if (!data.header || !data.header.length) return true;
          const kind = arrow.Message.decode(data.header).headerType;
          if (kind === arrow.MessageHeader.Schema) {
            // Every endpoint starts with the schema: keep the first.
            if (sawSchema) return true;
            sawSchema = true;
          }
          parts.push(...frame(data.header, data.body));
          rows += batchRows(data.header);
          if (rows > maxRows) {
            more = true;
            return false;
          }
          return true;
        },
      });
    }
    let stream;
    if (sawSchema) stream = Buffer.concat([...parts, END_OF_STREAM]);
    else stream = schemaStream(info.schema);
    const table = stream ? arrow.tableFromIPC(stream) : null;
    return { table, more, info };
  }

  async update(sql, options = {}) {
    const results = await this.put(descriptorOf(statementUpdate(sql)), options);
    // DoPutUpdateResult { record_count = 1 }; -1 is "unknown".
    const counts = results.map((body) => first(decode(body), 1)).filter((value) => value !== undefined);
    return counts.length ? Number(BigInt.asIntN(64, counts[0])) : -1;
  }

  // CancelFlightInfo (Flight 14+), then the older CancelQuery action, for a
  // FlightInfo whose statement is still running. Errors are ignored: not
  // every server has either.
  async cancel(infoBytes) {
    if (!infoBytes || !this.client) return;
    const body = new Writer().bytes(1, infoBytes).finish();
    try {
      await this.action('CancelFlightInfo', body, { timeoutMs: 5000 });
      return;
    } catch {
      // Try the older action.
    }
    try {
      await this.action('CancelQuery', body, { timeoutMs: 5000 });
    } catch {
      // Not supported.
    }
  }
}

module.exports = {
  FlightSqlClient,
  Writer,
  decode,
  varint,
  command,
  descriptorOf,
  statementQuery,
  statementUpdate,
  getCatalogs,
  getDbSchemas,
  getTables,
  getPrimaryKeys,
  parseFlightInfo,
  parseFlightData,
  frame,
  schemaStream,
  rowsOf,
  plain,
  typeName,
  decimalText,
  intervalText,
  timeText,
  timestampText,
  dateText,
  uniqueNames,
  errorOf,
  targetOf,
  END_OF_STREAM,
  arrow,
  grpc,
};
