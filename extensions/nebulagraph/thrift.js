// A small client for NebulaGraph's GraphService (graphd), written for this
// extension so it installs without npm install.
//
// graphd speaks Apache Thrift: the binary protocol over a framed transport
// (each message is preceded by its length as a 4-byte big-endian number).
// The service and its structures are in vesoft-inc/nebula,
// src/interface/graph.thrift and src/interface/common.thrift (Apache 2.0);
// only what Studio uses is here:
//
//   VerifyClientVersionResp verifyClientVersion(1: VerifyClientVersionReq req)
//   AuthResponse authenticate(1: binary username, 2: binary password)
//   ExecutionResponse execute(1: i64 sessionId, 2: binary stmt)
//   oneway void signout(1: i64 sessionId)
//
// Answers are read generically (any Thrift value, by field id) and then
// turned into plain objects: see decodeValue and decodeDataSet.

const net = require('node:net');
const tls = require('node:tls');

// Thrift type ids.
const T = { STOP: 0, BOOL: 2, BYTE: 3, DOUBLE: 4, I16: 6, I32: 8, I64: 10, STRING: 11, STRUCT: 12, MAP: 13, SET: 14, LIST: 15 };
// Message types.
const CALL = 1;
const REPLY = 2;
const EXCEPTION = 3;
const ONEWAY = 4;
const VERSION_1 = 0x80010000;
const MAX_FRAME = 256 * 1024 * 1024;
const CLIENT_VERSION = '3.0.0';

// ------------------------------------------------------------- writing

class Writer {
  constructor() {
    this.parts = [];
  }

  raw(buffer) {
    this.parts.push(buffer);
    return this;
  }

  byte(value) {
    const b = Buffer.alloc(1);
    b.writeInt8(value);
    return this.raw(b);
  }

  i16(value) {
    const b = Buffer.alloc(2);
    b.writeInt16BE(value);
    return this.raw(b);
  }

  i32(value) {
    const b = Buffer.alloc(4);
    b.writeInt32BE(value | 0);
    return this.raw(b);
  }

  i64(value) {
    const b = Buffer.alloc(8);
    b.writeBigInt64BE(BigInt(value));
    return this.raw(b);
  }

  binary(value) {
    const b = Buffer.isBuffer(value) ? value : Buffer.from(String(value), 'utf8');
    this.i32(b.length);
    return this.raw(b);
  }

  field(type, id) {
    return this.byte(type).i16(id);
  }

  stop() {
    return this.byte(T.STOP);
  }

  message(name, type, seqid) {
    // Strict form: the version and the message type in one (negative) i32.
    return this.i32(VERSION_1 | type).binary(name).i32(seqid);
  }

  toBuffer() {
    return Buffer.concat(this.parts);
  }
}

// A call as a framed message. `args` writes the argument struct's fields.
const encodeCall = (name, seqid, args, oneway = false) => {
  const w = new Writer().message(name, oneway ? ONEWAY : CALL, seqid);
  args(w);
  w.stop();
  const body = w.toBuffer();
  const frame = Buffer.alloc(4);
  frame.writeUInt32BE(body.length);
  return Buffer.concat([frame, body]);
};

// ------------------------------------------------------------- reading

class Reader {
  constructor(buffer) {
    this.buffer = buffer;
    this.offset = 0;
  }

  need(n) {
    if (this.offset + n > this.buffer.length) throw new Error('The NebulaGraph answer was cut short');
  }

  byte() {
    this.need(1);
    const v = this.buffer.readInt8(this.offset);
    this.offset += 1;
    return v;
  }

  i16() {
    this.need(2);
    const v = this.buffer.readInt16BE(this.offset);
    this.offset += 2;
    return v;
  }

  i32() {
    this.need(4);
    const v = this.buffer.readInt32BE(this.offset);
    this.offset += 4;
    return v;
  }

  i64() {
    this.need(8);
    const v = this.buffer.readBigInt64BE(this.offset);
    this.offset += 8;
    return v;
  }

  double() {
    this.need(8);
    const v = this.buffer.readDoubleBE(this.offset);
    this.offset += 8;
    return v;
  }

  binary() {
    const n = this.i32();
    if (n < 0) throw new Error('Bad length in the NebulaGraph answer');
    this.need(n);
    const v = this.buffer.subarray(this.offset, this.offset + n);
    this.offset += n;
    return v;
  }

  // Any value of a Thrift type: a struct is { [fieldId]: value }, a list or
  // set an array, a map an array of [key, value] pairs, an i64 a BigInt and
  // a binary a Buffer.
  value(type, depth = 0) {
    if (depth > 64) throw new Error('The NebulaGraph answer nests too deep');
    switch (type) {
      case T.BOOL:
        return this.byte() !== 0;
      case T.BYTE:
        return this.byte();
      case T.I16:
        return this.i16();
      case T.I32:
        return this.i32();
      case T.I64:
        return this.i64();
      case T.DOUBLE:
        return this.double();
      case T.STRING:
        return this.binary();
      case T.STRUCT: {
        const out = {};
        for (;;) {
          const fieldType = this.byte();
          if (fieldType === T.STOP) return out;
          const id = this.i16();
          out[id] = this.value(fieldType, depth + 1);
        }
      }
      case T.MAP: {
        const keyType = this.byte();
        const valueType = this.byte();
        const n = this.i32();
        const pairs = [];
        for (let i = 0; i < n; i += 1) pairs.push([this.value(keyType, depth + 1), this.value(valueType, depth + 1)]);
        return pairs;
      }
      case T.SET:
      case T.LIST: {
        const itemType = this.byte();
        const n = this.i32();
        const items = [];
        for (let i = 0; i < n; i += 1) items.push(this.value(itemType, depth + 1));
        return items;
      }
      default:
        throw new Error(`Unknown Thrift type ${type} in the NebulaGraph answer`);
    }
  }

  // { name, type, seqid, body } of one message (the reply struct, read).
  message() {
    const head = this.i32();
    let name;
    let type;
    if (head < 0) {
      if ((head & 0xffff0000) !== (VERSION_1 | 0)) throw new Error('Bad Thrift version in the NebulaGraph answer');
      type = head & 0xff;
      name = this.binary().toString('utf8');
    } else {
      // Old, non-strict form: the name's length comes first.
      this.need(head);
      name = this.buffer.subarray(this.offset, this.offset + head).toString('utf8');
      this.offset += head;
      type = this.byte();
    }
    const seqid = this.i32();
    const body = this.value(T.STRUCT);
    return { name, type, seqid, body };
  }
}

const text = (buffer) => (buffer === undefined || buffer === null ? null : Buffer.isBuffer(buffer) ? buffer.toString('utf8') : String(buffer));

// ------------------------------------------------------- common.Value

const NULL_TYPES = ['NULL', 'NaN', 'BAD_DATA', 'BAD_TYPE', 'ERR_OVERFLOW', 'UNKNOWN_PROP', 'DIV_BY_ZERO', 'OUT_OF_RANGE'];

// A map<binary, Value> as an object, keys in a stable order.
const decodeProps = (pairs) => {
  const out = {};
  (pairs || [])
    .map(([key, value]) => [text(key), value])
    .sort((a, b) => a[0].localeCompare(b[0]))
    .forEach(([key, value]) => {
      out[key] = decodeValue(value);
    });
  return out;
};

const decodeTag = (tag) => ({ name: text(tag[1]), props: decodeProps(tag[2]) });
const decodeVertex = (vertex) => ({ kind: 'vertex', vid: decodeValue(vertex[1]), tags: (vertex[2] || []).map(decodeTag) });
const decodeEdge = (edge) => ({
  kind: 'edge',
  src: decodeValue(edge[1]),
  dst: decodeValue(edge[2]),
  // A negative type is the edge read from its destination (reverse).
  type: edge[3] === undefined ? 0 : edge[3],
  name: text(edge[4]),
  ranking: edge[5] === undefined ? 0n : edge[5],
  props: decodeProps(edge[6]),
});
const decodeStep = (step) => ({
  dst: decodeVertex(step[1] || {}),
  type: step[2] === undefined ? 0 : step[2],
  name: text(step[3]),
  ranking: step[4] === undefined ? 0n : step[4],
  props: decodeProps(step[5]),
});
const coordinate = (c) => ({ x: (c && c[1]) || 0, y: (c && c[2]) || 0 });

// One common.Value as a tagged plain value. Scalars come back as
// { kind, value }; i64 stays a BigInt here (the caller decides how to show it).
function decodeValue(value) {
  if (!value || typeof value !== 'object') return { kind: 'null', value: null };
  if (value[1] !== undefined) return { kind: 'null', value: null, nullType: NULL_TYPES[value[1]] || 'NULL' };
  if (value[2] !== undefined) return { kind: 'bool', value: value[2] };
  if (value[3] !== undefined) return { kind: 'int', value: value[3] };
  if (value[4] !== undefined) return { kind: 'float', value: value[4] };
  if (value[5] !== undefined) return { kind: 'string', value: text(value[5]) };
  if (value[6] !== undefined) return { kind: 'date', year: value[6][1] || 0, month: value[6][2] || 0, day: value[6][3] || 0 };
  if (value[7] !== undefined) {
    const t = value[7];
    return { kind: 'time', hour: t[1] || 0, minute: t[2] || 0, sec: t[3] || 0, microsec: t[4] || 0 };
  }
  if (value[8] !== undefined) {
    const t = value[8];
    return {
      kind: 'datetime',
      year: t[1] || 0,
      month: t[2] || 0,
      day: t[3] || 0,
      hour: t[4] || 0,
      minute: t[5] || 0,
      sec: t[6] || 0,
      microsec: t[7] || 0,
    };
  }
  if (value[9] !== undefined) return decodeVertex(value[9]);
  if (value[10] !== undefined) return decodeEdge(value[10]);
  if (value[11] !== undefined) {
    const path = value[11];
    return { kind: 'path', src: decodeVertex(path[1] || {}), steps: (path[2] || []).map(decodeStep) };
  }
  if (value[12] !== undefined) return { kind: 'list', values: (value[12][1] || []).map(decodeValue) };
  if (value[13] !== undefined) return { kind: 'map', values: decodeProps(value[13][1]) };
  if (value[14] !== undefined) return { kind: 'set', values: (value[14][1] || []).map(decodeValue) };
  if (value[15] !== undefined) return { kind: 'dataset', ...decodeDataSet(value[15]) };
  if (value[16] !== undefined) {
    const g = value[16];
    if (g[1]) return { kind: 'geography', shape: 'POINT', coords: [coordinate(g[1][1])] };
    if (g[2]) return { kind: 'geography', shape: 'LINESTRING', coords: (g[2][1] || []).map(coordinate) };
    if (g[3]) return { kind: 'geography', shape: 'POLYGON', rings: (g[3][1] || []).map((ring) => ring.map(coordinate)) };
    return { kind: 'null', value: null };
  }
  if (value[17] !== undefined) {
    const d = value[17];
    return { kind: 'duration', seconds: d[1] === undefined ? 0n : d[1], microseconds: d[2] || 0, months: d[3] || 0 };
  }
  return { kind: 'null', value: null };
}

// A common.DataSet: { columns: [names], rows: [[decoded values]] }.
function decodeDataSet(dataset) {
  return {
    columns: (dataset[1] || []).map(text),
    rows: (dataset[2] || []).map((row) => (row[1] || []).map(decodeValue)),
  };
}

const decodeExecution = (body) => ({
  errorCode: body[1] || 0,
  latencyInUs: body[2] === undefined ? 0n : body[2],
  data: body[3] ? decodeDataSet(body[3]) : null,
  spaceName: text(body[4]),
  errorMsg: text(body[5]),
  comment: text(body[7]),
});

const decodeAuth = (body) => ({
  errorCode: body[1] || 0,
  errorMsg: text(body[2]),
  sessionId: body[3] === undefined ? null : body[3],
  timeZoneOffsetSeconds: body[4] || 0,
  timeZoneName: text(body[5]),
});

// A Thrift TApplicationException: { 1: message, 2: type }.
const applicationError = (body) =>
  Object.assign(new Error(text(body[1]) || 'NebulaGraph refused the call'), { thriftType: body[2] });

// ------------------------------------------------------- the connection

// One TCP (or TLS) connection to graphd. Calls are matched to answers by
// their sequence id.
class GraphConnection {
  constructor({ host, port, ssl = false, rejectUnauthorized = true, timeoutMs = 10000 } = {}) {
    this.host = host;
    this.port = port;
    this.ssl = ssl;
    this.rejectUnauthorized = rejectUnauthorized;
    this.timeoutMs = timeoutMs;
    this.socket = null;
    this.pending = new Map();
    this.seq = 0;
    this.buffer = Buffer.alloc(0);
    this.closed = false;
  }

  open() {
    return new Promise((resolve, reject) => {
      const options = { host: this.host, port: this.port };
      let socket;
      const timer = setTimeout(() => {
        const error = Object.assign(new Error(`Could not reach ${this.host}:${this.port} within ${Math.round(this.timeoutMs / 1000)} seconds`), {
          code: 'ETIMEDOUT',
        });
        if (socket) socket.destroy(error);
        reject(error);
      }, this.timeoutMs);
      const ready = () => {
        clearTimeout(timer);
        socket.removeListener('error', fail);
        socket.on('error', (error) => this.fail(error));
        resolve(this);
      };
      const fail = (error) => {
        clearTimeout(timer);
        if (!error.address) Object.assign(error, { address: this.host, port: this.port });
        reject(error);
      };
      if (this.ssl) {
        socket = tls.connect({ ...options, servername: net.isIP(this.host) ? undefined : this.host, rejectUnauthorized: this.rejectUnauthorized }, ready);
      } else {
        socket = net.connect(options, ready);
      }
      socket.setNoDelay(true);
      socket.once('error', fail);
      socket.on('data', (chunk) => this.receive(chunk));
      socket.on('close', () => this.fail(Object.assign(new Error('NebulaGraph closed the connection'), { code: 'ECONNRESET' })));
      this.socket = socket;
    });
  }

  receive(chunk) {
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;
    while (this.buffer.length >= 4) {
      const size = this.buffer.readUInt32BE(0);
      if (size > MAX_FRAME) {
        this.fail(new Error('The NebulaGraph answer is too large (is this the graphd port, 9669?)'));
        return;
      }
      if (this.buffer.length < 4 + size) return;
      const frame = this.buffer.subarray(4, 4 + size);
      this.buffer = this.buffer.subarray(4 + size);
      let message;
      try {
        message = new Reader(frame).message();
      } catch (error) {
        this.fail(error);
        return;
      }
      const waiter = this.pending.get(message.seqid);
      if (!waiter) continue;
      this.pending.delete(message.seqid);
      if (message.type === EXCEPTION) waiter.reject(applicationError(message.body));
      else if (message.type !== REPLY) waiter.reject(new Error(`Unexpected Thrift message type ${message.type}`));
      else waiter.resolve(message.body);
    }
  }

  fail(error) {
    if (this.closed && !this.pending.size) return;
    this.closed = true;
    const waiting = Array.from(this.pending.values());
    this.pending.clear();
    waiting.forEach((waiter) => waiter.reject(error));
    if (this.socket && !this.socket.destroyed) this.socket.destroy();
  }

  // Sends a call and waits for its reply struct ({0: result} or {1..: error}).
  call(name, args) {
    if (this.closed || !this.socket) return Promise.reject(new Error('The NebulaGraph connection is closed'));
    this.seq = (this.seq + 1) & 0x7fffffff;
    const seqid = this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(seqid, { resolve, reject });
      this.socket.write(encodeCall(name, seqid, args));
    });
  }

  send(name, args) {
    if (this.closed || !this.socket) return;
    this.seq = (this.seq + 1) & 0x7fffffff;
    this.socket.write(encodeCall(name, this.seq, args, true));
  }

  async verifyClientVersion(version = CLIENT_VERSION) {
    const reply = await this.call('verifyClientVersion', (w) => {
      w.field(T.STRUCT, 1).field(T.STRING, 1).binary(version).stop();
    });
    const resp = reply[0] || {};
    return { errorCode: resp[1] || 0, errorMsg: text(resp[2]) };
  }

  async authenticate(username, password) {
    const reply = await this.call('authenticate', (w) => {
      w.field(T.STRING, 1).binary(username);
      w.field(T.STRING, 2).binary(password);
    });
    return decodeAuth(reply[0] || {});
  }

  async execute(sessionId, statement) {
    const reply = await this.call('execute', (w) => {
      w.field(T.I64, 1).i64(sessionId);
      w.field(T.STRING, 2).binary(statement);
    });
    return decodeExecution(reply[0] || {});
  }

  signout(sessionId) {
    this.send('signout', (w) => {
      w.field(T.I64, 1).i64(sessionId);
    });
  }

  close() {
    this.closed = true;
    const waiting = Array.from(this.pending.values());
    this.pending.clear();
    waiting.forEach((waiter) => waiter.reject(Object.assign(new Error('Query cancelled'), { cancelled: true })));
    if (this.socket && !this.socket.destroyed) {
      // Let a last oneway call (signout) go out first.
      this.socket.end();
      setTimeout(() => this.socket && this.socket.destroy(), 1000).unref();
    }
  }
}

module.exports = {
  T,
  Writer,
  Reader,
  encodeCall,
  decodeValue,
  decodeDataSet,
  decodeExecution,
  decodeAuth,
  GraphConnection,
  CLIENT_VERSION,
};
