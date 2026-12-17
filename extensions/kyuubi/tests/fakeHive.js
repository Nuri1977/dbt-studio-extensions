// A stand-in for vendor/hive-driver.js: a HiveServer2 that answers from a
// table of statements, speaking the same objects as hive-driver's client
// (TRowSet columns, operation states, status codes). The Thrift constants
// are the real ones from the bundle.
const { TCLIService_types: T } = require('../vendor/hive-driver.js').thrift;

// A 64-bit integer as node-int64 gives it: an 8-byte big-endian buffer.
const int64 = (value) => {
  const buffer = Buffer.alloc(8);
  buffer.writeBigInt64BE(BigInt(value));
  return { buffer, offset: 0 };
};

const KIND = { 0: 'boolVal', 1: 'byteVal', 2: 'i16Val', 3: 'i32Val', 4: 'i64Val', 5: 'doubleVal', 6: 'doubleVal', 9: 'binaryVal' };

// [{ name, type, qualifiers }] and rows of plain values into the protocol's
// column-based TRowSet.
const toRowSet = (columns, rows) => ({
  startRowOffset: 0,
  rows: [],
  columns: columns.map((column, c) => {
    const kind = KIND[column.type] || 'stringVal';
    const nulls = Buffer.alloc(Math.ceil(rows.length / 8));
    const values = rows.map((row, r) => {
      const value = row[c];
      if (value === null || value === undefined) {
        nulls[Math.floor(r / 8)] |= 1 << r % 8;
        return kind === 'stringVal' ? '' : kind === 'i64Val' ? int64(0) : kind === 'binaryVal' ? Buffer.alloc(0) : 0;
      }
      return kind === 'i64Val' ? int64(value) : value;
    });
    const cell = { boolVal: null, byteVal: null, i16Val: null, i32Val: null, i64Val: null, doubleVal: null, stringVal: null, binaryVal: null };
    cell[kind] = { values, nulls };
    return cell;
  }),
});

const schemaOf = (columns) => ({
  columns: columns.map((column, position) => ({
    columnName: column.name,
    position: position + 1,
    typeDesc: { types: [{ primitiveEntry: { type: column.type, typeQualifiers: { qualifiers: column.qualifiers || {} } } }] },
  })),
});

const ok = { statusCode: 0 };
const failed = (message) => ({ statusCode: 3, errorMessage: message, sqlState: '42000' });

// `answer(sql, request)` gives { columns, rows } or { error } or
// { wait: true } (runs until cancelled). Metadata calls are answered by
// `metadata(method, request)` in the same shape.
const makeHive = ({ answer, metadata = () => ({ columns: [], rows: [] }), onConnect = () => {}, info = {}, cancelWait = null }) => {
  const log = { connects: [], sessions: [], statements: [], cancels: 0, closedSessions: 0, clients: [] };
  let nextId = 0;
  const operations = new Map();

  class HiveClient {
    constructor() {
      this.listeners = {};
      log.clients.push(this);
    }
    on(event, fn) {
      this.listeners[event] = fn;
      return this;
    }
    emit(event, value) {
      if (this.listeners[event]) this.listeners[event](value);
    }
    async connect(options, connection, authentication) {
      log.connects.push({ options, connection, authentication });
      onConnect(options, authentication);
      return this;
    }
    getClient() {
      return this;
    }
    close() {
      this.closed = true;
    }
  }

  const newOperation = (result) => {
    nextId += 1;
    const handle = { operationId: { guid: Buffer.from(String(nextId)) }, hasResultSet: true, id: nextId };
    operations.set(nextId, { ...result, fetched: false, state: result.wait ? 1 : result.error ? 5 : 2 });
    return handle;
  };

  class HiveDriver {
    async openSession(request) {
      log.sessions.push(request);
      return { status: ok, sessionHandle: { sessionId: log.sessions.length }, serverProtocolVersion: 9 };
    }
    async closeSession() {
      log.closedSessions += 1;
      return { status: ok };
    }
    async executeStatement(request) {
      log.statements.push(request.statement);
      const result = answer(request.statement, request);
      if (result.syncError) return { status: failed(result.syncError) };
      return { status: ok, operationHandle: newOperation(result) };
    }
    async getOperationStatus({ operationHandle }) {
      const operation = operations.get(operationHandle.id);
      return {
        status: ok,
        operationState: operation.state,
        errorMessage: operation.error,
        hasResultSet: Boolean(operation.columns && operation.columns.length),
      };
    }
    // `cancelWait`, a promise, holds the answer back (Kyuubi answers after
    // its status long poll).
    async cancelOperation({ operationHandle }) {
      log.cancels += 1;
      if (cancelWait) await cancelWait;
      operations.get(operationHandle.id).state = 3;
      return { status: ok };
    }
    async closeOperation() {
      return { status: ok };
    }
    async getResultSetMetadata({ operationHandle }) {
      return { status: ok, schema: schemaOf(operations.get(operationHandle.id).columns || []) };
    }
    async fetchResults({ operationHandle }) {
      const operation = operations.get(operationHandle.id);
      const rows = operation.fetched ? [] : operation.rows || [];
      operation.fetched = true;
      return { status: ok, hasMoreRows: false, results: toRowSet(operation.columns || [], rows) };
    }
    // `info` maps a TGetInfoType number to the server's answer.
    async getInfo({ infoType }) {
      if (!(infoType in info)) return { status: failed('Unrecognized GetInfoType value') };
      return { status: ok, infoValue: { stringValue: info[infoType] } };
    }
    async getTables(request) {
      return { status: ok, operationHandle: newOperation(metadata('getTables', request)) };
    }
    async getColumns(request) {
      return { status: ok, operationHandle: newOperation(metadata('getColumns', request)) };
    }
  }

  class Auth {
    constructor(options) {
      this.kind = this.constructor.name;
      this.options = options;
    }
  }
  class PlainTcpAuthentication extends Auth {}
  class PlainHttpAuthentication extends Auth {}
  class NoSaslAuthentication extends Auth {}
  class TcpConnection {}
  class HttpConnection {}

  return {
    log,
    driver: {
      HiveClient,
      HiveDriver,
      thrift: { TCLIService: {}, TCLIService_types: T },
      auth: { PlainTcpAuthentication, PlainHttpAuthentication, NoSaslAuthentication },
      connections: { TcpConnection, HttpConnection },
    },
  };
};

module.exports = { makeHive, T, int64 };
