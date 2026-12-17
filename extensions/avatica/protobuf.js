// Avatica's Protobuf serialization, written by hand with no protobuf
// library: the few messages of Avatica's common.proto, requests.proto and
// responses.proto that the extension sends and reads (proto3, Avatica
// 1.8 and later).
//
// A request goes out as a WireMessage { name: the Java class of the
// request, wrapped_message: its bytes }, and the answer comes back the same
// way. encodeRequest takes a request in the shape of Avatica's JSON
// serialization ({ request: 'prepareAndExecute', connectionId, ... }) and
// decodeResponse gives the answer in that shape too, so the rest of the
// extension does not care which serialization the server speaks.

// ----------------------------------------------------------- wire format

const WIRE = { VARINT: 0, I64: 1, LEN: 2, I32: 5 };

// The bytes of a varint for a non-negative BigInt below 2^64.
const varint = (value) => {
  let n = BigInt.asUintN(64, BigInt(value));
  const bytes = [];
  do {
    let byte = Number(n & 0x7fn);
    n >>= 7n;
    if (n) byte |= 0x80;
    bytes.push(byte);
  } while (n);
  return Buffer.from(bytes);
};

const zigzag = (value) => {
  const n = BigInt(value);
  return BigInt.asUintN(64, (n << 1n) ^ (n >> 63n));
};
const unzigzag = (n) => (n >> 1n) ^ -(n & 1n);

const key = (field, wire) => varint((field << 3) | wire);

// The types a field can have: scalars by name, messages by their schema.
const encodeScalar = (type, value) => {
  switch (type) {
    case 'string': {
      const bytes = Buffer.from(String(value), 'utf8');
      return [WIRE.LEN, Buffer.concat([varint(bytes.length), bytes])];
    }
    case 'bytes': {
      const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value);
      return [WIRE.LEN, Buffer.concat([varint(bytes.length), bytes])];
    }
    case 'bool':
      return [WIRE.VARINT, varint(value ? 1 : 0)];
    case 'sint32':
    case 'sint64':
      return [WIRE.VARINT, varint(zigzag(value))];
    case 'double': {
      const bytes = Buffer.alloc(8);
      bytes.writeDoubleLE(Number(value));
      return [WIRE.I64, bytes];
    }
    // int32, int64, uint32, uint64 and enums: negative numbers as 64-bit
    // two's complement, as protobuf does.
    default:
      return [WIRE.VARINT, varint(BigInt(typeof value === 'number' ? Math.trunc(value) : value))];
  }
};

// The default of a scalar in proto3: such a value is not written.
const isDefault = (type, value) => {
  if (value === undefined || value === null) return true;
  if (type === 'string') return value === '';
  if (type === 'bytes') return value.length === 0;
  if (type === 'bool') return value === false;
  return BigInt(typeof value === 'number' ? Math.trunc(value) : value) === 0n;
};

// ----------------------------------------------------------- the schemas
// field number -> [name, type, repeated?]. A type that is a key of
// SCHEMAS is a message; 'enum' is a varint.

const SCHEMAS = {
  // common.proto
  ConnectionProperties: {
    1: ['isDirty', 'bool'],
    2: ['autoCommit', 'bool'],
    7: ['hasAutoCommit', 'bool'],
    3: ['readOnly', 'bool'],
    8: ['hasReadOnly', 'bool'],
    4: ['transactionIsolation', 'uint32'],
    5: ['catalog', 'string'],
    6: ['schema', 'string'],
  },
  StatementHandle: { 1: ['connectionId', 'string'], 2: ['id', 'uint32'], 3: ['signature', 'Signature'] },
  Signature: {
    1: ['columns', 'ColumnMetaData', true],
    2: ['sql', 'string'],
    3: ['parameters', 'AvaticaParameter', true],
    4: ['cursorFactory', 'CursorFactory'],
    5: ['statementType', 'enum'],
  },
  ColumnMetaData: {
    1: ['ordinal', 'uint32'],
    2: ['autoIncrement', 'bool'],
    3: ['caseSensitive', 'bool'],
    4: ['searchable', 'bool'],
    5: ['currency', 'bool'],
    6: ['nullable', 'uint32'],
    7: ['signed', 'bool'],
    8: ['displaySize', 'uint32'],
    9: ['label', 'string'],
    10: ['columnName', 'string'],
    11: ['schemaName', 'string'],
    12: ['precision', 'uint32'],
    13: ['scale', 'uint32'],
    14: ['tableName', 'string'],
    15: ['catalogName', 'string'],
    16: ['readOnly', 'bool'],
    17: ['writable', 'bool'],
    18: ['definitelyWritable', 'bool'],
    19: ['columnClassName', 'string'],
    20: ['type', 'AvaticaType'],
  },
  AvaticaType: {
    1: ['id', 'uint32'],
    2: ['name', 'string'],
    3: ['rep', 'enum'],
    4: ['columns', 'ColumnMetaData', true],
    5: ['component', 'AvaticaType'],
  },
  AvaticaParameter: {
    1: ['signed', 'bool'],
    2: ['precision', 'uint32'],
    3: ['scale', 'uint32'],
    4: ['parameterType', 'uint32'],
    5: ['typeName', 'string'],
    6: ['className', 'string'],
    7: ['name', 'string'],
  },
  CursorFactory: { 1: ['style', 'enum'], 2: ['className', 'string'], 3: ['fieldNames', 'string', true] },
  Frame: { 1: ['offset', 'uint64'], 2: ['done', 'bool'], 3: ['rows', 'Row', true] },
  Row: { 1: ['value', 'ColumnValue', true] },
  DatabaseProperty: { 1: ['name', 'string'], 2: ['functions', 'string', true] },
  WireMessage: { 1: ['name', 'string'], 2: ['wrappedMessage', 'bytes'] },
  ColumnValue: {
    1: ['value', 'TypedValue', true],
    2: ['arrayValue', 'TypedValue', true],
    3: ['hasArrayValue', 'bool'],
    4: ['scalarValue', 'TypedValue'],
  },
  TypedValue: {
    1: ['type', 'enum'],
    2: ['boolValue', 'bool'],
    3: ['stringValue', 'string'],
    4: ['numberValue', 'sint64'],
    5: ['bytesValue', 'bytes'],
    6: ['doubleValue', 'double'],
    7: ['null', 'bool'],
    8: ['arrayValue', 'TypedValue', true],
    9: ['componentType', 'enum'],
    10: ['implicitlyNull', 'bool'],
  },
  RpcMetadata: { 1: ['serverAddress', 'string'] },
  MapEntry: { 1: ['key', 'string'], 2: ['value', 'string'] },

  // requests.proto
  CatalogsRequest: { 1: ['connectionId', 'string'] },
  DatabasePropertyRequest: { 1: ['connectionId', 'string'] },
  SchemasRequest: {
    1: ['catalog', 'string'],
    2: ['schemaPattern', 'string'],
    3: ['connectionId', 'string'],
    4: ['hasCatalog', 'bool'],
    5: ['hasSchemaPattern', 'bool'],
  },
  TablesRequest: {
    1: ['catalog', 'string'],
    2: ['schemaPattern', 'string'],
    3: ['tableNamePattern', 'string'],
    4: ['typeList', 'string', true],
    6: ['hasTypeList', 'bool'],
    7: ['connectionId', 'string'],
    8: ['hasCatalog', 'bool'],
    9: ['hasSchemaPattern', 'bool'],
    10: ['hasTableNamePattern', 'bool'],
  },
  TableTypesRequest: { 1: ['connectionId', 'string'] },
  ColumnsRequest: {
    1: ['catalog', 'string'],
    2: ['schemaPattern', 'string'],
    3: ['tableNamePattern', 'string'],
    4: ['columnNamePattern', 'string'],
    5: ['connectionId', 'string'],
    6: ['hasCatalog', 'bool'],
    7: ['hasSchemaPattern', 'bool'],
    8: ['hasTableNamePattern', 'bool'],
    9: ['hasColumnNamePattern', 'bool'],
  },
  PrepareAndExecuteRequest: {
    1: ['connectionId', 'string'],
    2: ['sql', 'string'],
    3: ['maxRowCount', 'uint64'],
    4: ['statementId', 'uint32'],
    5: ['maxRowsTotal', 'int64'],
    6: ['firstFrameMaxSize', 'int32'],
  },
  FetchRequest: {
    1: ['connectionId', 'string'],
    2: ['statementId', 'uint32'],
    3: ['offset', 'uint64'],
    4: ['fetchMaxRowCount', 'uint32'],
    5: ['frameMaxSize', 'int32'],
  },
  CreateStatementRequest: { 1: ['connectionId', 'string'] },
  CloseStatementRequest: { 1: ['connectionId', 'string'], 2: ['statementId', 'uint32'] },
  OpenConnectionRequest: { 1: ['connectionId', 'string'], 2: ['info', 'MapEntry', true] },
  CloseConnectionRequest: { 1: ['connectionId', 'string'] },
  ConnectionSyncRequest: { 1: ['connectionId', 'string'], 2: ['connProps', 'ConnectionProperties'] },
  CommitRequest: { 1: ['connectionId', 'string'] },
  RollbackRequest: { 1: ['connectionId', 'string'] },

  // responses.proto
  ResultSetResponse: {
    1: ['connectionId', 'string'],
    2: ['statementId', 'uint32'],
    3: ['ownStatement', 'bool'],
    4: ['signature', 'Signature'],
    5: ['firstFrame', 'Frame'],
    6: ['updateCount', 'uint64'],
    7: ['metadata', 'RpcMetadata'],
  },
  ExecuteResponse: { 1: ['results', 'ResultSetResponse', true], 2: ['missingStatement', 'bool'], 3: ['metadata', 'RpcMetadata'] },
  FetchResponse: {
    1: ['frame', 'Frame'],
    2: ['missingStatement', 'bool'],
    3: ['missingResults', 'bool'],
    4: ['metadata', 'RpcMetadata'],
  },
  CreateStatementResponse: { 1: ['connectionId', 'string'], 2: ['statementId', 'uint32'], 3: ['metadata', 'RpcMetadata'] },
  CloseStatementResponse: { 1: ['metadata', 'RpcMetadata'] },
  OpenConnectionResponse: { 1: ['metadata', 'RpcMetadata'] },
  CloseConnectionResponse: { 1: ['metadata', 'RpcMetadata'] },
  ConnectionSyncResponse: { 1: ['connProps', 'ConnectionProperties'], 2: ['metadata', 'RpcMetadata'] },
  DatabasePropertyElement: { 1: ['key', 'DatabaseProperty'], 2: ['value', 'TypedValue'], 3: ['metadata', 'RpcMetadata'] },
  DatabasePropertyResponse: { 1: ['props', 'DatabasePropertyElement', true], 2: ['metadata', 'RpcMetadata'] },
  ErrorResponse: {
    1: ['exceptions', 'string', true],
    7: ['hasExceptions', 'bool'],
    2: ['errorMessage', 'string'],
    3: ['severity', 'enum'],
    4: ['errorCode', 'uint32'],
    5: ['sqlState', 'string'],
    6: ['metadata', 'RpcMetadata'],
  },
  CommitResponse: {},
  RollbackResponse: {},
  ExecuteBatchResponse: {
    1: ['connectionId', 'string'],
    2: ['statementId', 'uint32'],
    3: ['updateCounts', 'uint64', true],
    4: ['missingStatement', 'bool'],
    5: ['metadata', 'RpcMetadata'],
  },
};

// ------------------------------------------------------- encode, decode

const encode = (schemaName, message) => {
  const schema = SCHEMAS[schemaName];
  const parts = [];
  for (const [number, [name, type, repeated]] of Object.entries(schema)) {
    const value = message[name];
    if (value === undefined || value === null) continue;
    const values = repeated ? value : [value];
    for (const item of values) {
      if (SCHEMAS[type]) {
        const bytes = encode(type, item);
        parts.push(key(Number(number), WIRE.LEN), varint(bytes.length), bytes);
      } else if (repeated || !isDefault(type, item)) {
        const [wire, bytes] = encodeScalar(type, item);
        parts.push(key(Number(number), wire), bytes);
      }
    }
  }
  return Buffer.concat(parts);
};

const readVarint = (buffer, at) => {
  let result = 0n;
  let shift = 0n;
  let pos = at;
  for (;;) {
    if (pos >= buffer.length) throw new Error('Truncated protobuf message');
    const byte = buffer[pos];
    pos += 1;
    result |= BigInt(byte & 0x7f) << shift;
    if (!(byte & 0x80)) break;
    shift += 7n;
    if (shift > 70n) throw new Error('Bad protobuf varint');
  }
  return [result, pos];
};

// A 64-bit whole number as a JavaScript number when it fits exactly, else as
// its text (every digit kept).
const wholeNumber = (n) => (n >= BigInt(Number.MIN_SAFE_INTEGER) && n <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(n) : n.toString());

const decodeScalar = (type, wire, raw) => {
  switch (type) {
    case 'string':
      return raw.toString('utf8');
    case 'bytes':
      return Buffer.from(raw);
    case 'bool':
      return raw !== 0n;
    case 'sint32':
    case 'sint64':
      return wholeNumber(unzigzag(raw));
    case 'double':
      return raw.readDoubleLE(0);
    case 'int32':
      return Number(BigInt.asIntN(32, raw));
    case 'int64':
      return wholeNumber(BigInt.asIntN(64, raw));
    default:
      // uint32, uint64, enum
      return wholeNumber(raw);
  }
};

// The fields of a message; unknown fields are skipped. Absent fields are
// left out (the reader applies proto3 defaults where it needs them).
const decode = (schemaName, buffer) => {
  const schema = SCHEMAS[schemaName] || {};
  const message = {};
  let pos = 0;
  while (pos < buffer.length) {
    let tag;
    [tag, pos] = readVarint(buffer, pos);
    const number = Number(tag >> 3n);
    const wire = Number(tag & 7n);
    let raw;
    if (wire === WIRE.VARINT) {
      [raw, pos] = readVarint(buffer, pos);
    } else if (wire === WIRE.I64) {
      raw = buffer.subarray(pos, pos + 8);
      pos += 8;
    } else if (wire === WIRE.I32) {
      raw = buffer.subarray(pos, pos + 4);
      pos += 4;
    } else if (wire === WIRE.LEN) {
      let length;
      [length, pos] = readVarint(buffer, pos);
      raw = buffer.subarray(pos, pos + Number(length));
      pos += Number(length);
    } else {
      throw new Error(`Unsupported protobuf wire type ${wire}`);
    }
    if (pos > buffer.length) throw new Error('Truncated protobuf message');
    const field = schema[number];
    if (!field) continue;
    const [name, type, repeated] = field;
    let values;
    if (SCHEMAS[type]) values = [decode(type, raw)];
    else if (wire === WIRE.LEN && type !== 'string' && type !== 'bytes') {
      // A packed repeated scalar.
      values = [];
      let at = 0;
      while (at < raw.length) {
        if (type === 'double') {
          values.push(raw.readDoubleLE(at));
          at += 8;
        } else {
          let n;
          [n, at] = readVarint(raw, at);
          values.push(decodeScalar(type, WIRE.VARINT, n));
        }
      }
    } else values = [decodeScalar(type, wire, raw)];
    if (repeated) message[name] = (message[name] || []).concat(values);
    else message[name] = values[values.length - 1];
  }
  return message;
};

// ------------------------------------------------- Avatica's types

// common.proto's Rep enum.
const REP = {
  0: 'PRIMITIVE_BOOLEAN',
  1: 'PRIMITIVE_BYTE',
  2: 'PRIMITIVE_CHAR',
  3: 'PRIMITIVE_SHORT',
  4: 'PRIMITIVE_INT',
  5: 'PRIMITIVE_LONG',
  6: 'PRIMITIVE_FLOAT',
  7: 'PRIMITIVE_DOUBLE',
  8: 'BOOLEAN',
  9: 'BYTE',
  10: 'CHARACTER',
  11: 'SHORT',
  12: 'INTEGER',
  13: 'LONG',
  14: 'FLOAT',
  15: 'DOUBLE',
  16: 'JAVA_SQL_TIME',
  17: 'JAVA_SQL_TIMESTAMP',
  18: 'JAVA_SQL_DATE',
  19: 'JAVA_UTIL_DATE',
  20: 'BYTE_STRING',
  21: 'STRING',
  22: 'NUMBER',
  23: 'OBJECT',
  24: 'NULL',
  25: 'BIG_INTEGER',
  26: 'BIG_DECIMAL',
  27: 'ARRAY',
  28: 'STRUCT',
  29: 'MULTISET',
};
const repName = (value) => REP[value || 0] || 'OBJECT';

// A TypedValue as the value Avatica's JSON would carry: booleans, numbers
// (whole numbers past 2^53 as text), text, bytes as base64, arrays.
const typedValue = (tv) => {
  if (!tv || tv.null || tv.implicitlyNull) return null;
  const rep = repName(tv.type);
  switch (rep) {
    case 'NULL':
      return null;
    case 'PRIMITIVE_BOOLEAN':
    case 'BOOLEAN':
      return Boolean(tv.boolValue);
    case 'PRIMITIVE_CHAR':
    case 'CHARACTER':
    case 'STRING':
      return tv.stringValue !== undefined ? tv.stringValue : '';
    case 'PRIMITIVE_FLOAT':
    case 'PRIMITIVE_DOUBLE':
    case 'FLOAT':
    case 'DOUBLE':
      return tv.doubleValue !== undefined ? tv.doubleValue : 0;
    case 'BYTE_STRING':
      if (tv.bytesValue) return tv.bytesValue.toString('base64');
      return tv.stringValue !== undefined ? tv.stringValue : '';
    case 'ARRAY':
      return (tv.arrayValue || []).map(typedValue);
    case 'NUMBER':
    case 'BIG_DECIMAL':
    case 'BIG_INTEGER':
    case 'OBJECT':
      // Decimals come as text; some servers send a whole number or a double.
      if (tv.stringValue !== undefined) return tv.stringValue;
      if (tv.numberValue !== undefined) return tv.numberValue;
      if (tv.doubleValue !== undefined) return tv.doubleValue;
      if (tv.boolValue !== undefined) return tv.boolValue;
      if (tv.bytesValue) return tv.bytesValue.toString('base64');
      return 0;
    default:
      // Whole numbers, and DATE (days), TIME and TIMESTAMP (milliseconds).
      return tv.numberValue !== undefined ? tv.numberValue : 0;
  }
};

// A cell of a row: a scalar, or an array.
const columnValue = (cv) => {
  if (cv.hasArrayValue || (cv.arrayValue && cv.arrayValue.length)) return (cv.arrayValue || []).map(typedValue);
  if (cv.scalarValue) return typedValue(cv.scalarValue);
  // Servers before Avatica 1.8 send the deprecated value list.
  if (cv.value && cv.value.length === 1) return typedValue(cv.value[0]);
  if (cv.value && cv.value.length) return cv.value.map(typedValue);
  return null;
};

const avaticaType = (type) =>
  type && {
    // java.sql.Types ids are signed (BIGINT is -5) but sent as uint32.
    id: Number(BigInt.asIntN(32, BigInt(type.id || 0))),
    name: type.name || '',
    rep: repName(type.rep),
    ...(type.component ? { component: avaticaType(type.component) } : {}),
  };

const column = (c) => ({
  ordinal: c.ordinal || 0,
  label: c.label || '',
  columnName: c.columnName || '',
  schemaName: c.schemaName || '',
  tableName: c.tableName || '',
  precision: c.precision || 0,
  scale: c.scale || 0,
  nullable: c.nullable || 0,
  columnClassName: c.columnClassName || '',
  type: avaticaType(c.type) || { id: 0, name: '', rep: 'OBJECT' },
});

const frame = (f) =>
  f && {
    offset: f.offset || 0,
    done: Boolean(f.done),
    rows: (f.rows || []).map((row) => (row.value || []).map(columnValue)),
  };

// update_count is a uint64 holding -1 for a result set.
const updateCount = (value) => {
  if (value === undefined) return 0;
  if (value === '18446744073709551615') return -1;
  return value;
};

const resultSet = (r) => ({
  response: 'resultSet',
  connectionId: r.connectionId || '',
  statementId: r.statementId || 0,
  ownStatement: Boolean(r.ownStatement),
  signature: r.signature ? { columns: (r.signature.columns || []).map(column), sql: r.signature.sql || null } : null,
  firstFrame: frame(r.firstFrame) || null,
  updateCount: updateCount(r.updateCount),
});

// ------------------------------------------------------ requests

const REQUEST_PACKAGE = 'org.apache.calcite.avatica.proto.Requests$';
const RESPONSE_PACKAGE = 'org.apache.calcite.avatica.proto.Responses$';

// A pattern argument: null means "any" and is sent as has_x = false.
const pattern = (value) => value !== null && value !== undefined;

// JSON-shaped request -> [message name, fields].
const REQUESTS = {
  openConnection: (r) => [
    'OpenConnectionRequest',
    { connectionId: r.connectionId, info: Object.entries(r.info || {}).map(([k, v]) => ({ key: k, value: String(v) })) },
  ],
  closeConnection: (r) => ['CloseConnectionRequest', { connectionId: r.connectionId }],
  connectionSync: (r) => {
    const props = r.connProps || {};
    const fields = { isDirty: true };
    if (props.autoCommit !== undefined && props.autoCommit !== null) Object.assign(fields, { autoCommit: props.autoCommit, hasAutoCommit: true });
    if (props.readOnly !== undefined && props.readOnly !== null) Object.assign(fields, { readOnly: props.readOnly, hasReadOnly: true });
    if (props.catalog) fields.catalog = props.catalog;
    if (props.schema) fields.schema = props.schema;
    return ['ConnectionSyncRequest', { connectionId: r.connectionId, connProps: fields }];
  },
  createStatement: (r) => ['CreateStatementRequest', { connectionId: r.connectionId }],
  closeStatement: (r) => ['CloseStatementRequest', { connectionId: r.connectionId, statementId: r.statementId }],
  prepareAndExecute: (r) => [
    'PrepareAndExecuteRequest',
    {
      connectionId: r.connectionId,
      statementId: r.statementId,
      sql: r.sql,
      maxRowsTotal: r.maxRowsTotal === undefined ? -1 : r.maxRowsTotal,
      firstFrameMaxSize: r.maxRowsInFirstFrame,
    },
  ],
  fetch: (r) => [
    'FetchRequest',
    {
      connectionId: r.connectionId,
      statementId: r.statementId,
      offset: r.offset,
      fetchMaxRowCount: r.fetchMaxRowCount,
      frameMaxSize: r.frameMaxSize === undefined ? r.fetchMaxRowCount : r.frameMaxSize,
    },
  ],
  databaseProperties: (r) => ['DatabasePropertyRequest', { connectionId: r.connectionId }],
  getCatalogs: (r) => ['CatalogsRequest', { connectionId: r.connectionId }],
  getTableTypes: (r) => ['TableTypesRequest', { connectionId: r.connectionId }],
  getSchemas: (r) => [
    'SchemasRequest',
    {
      connectionId: r.connectionId,
      catalog: r.catalog,
      hasCatalog: pattern(r.catalog),
      schemaPattern: r.schemaPattern,
      hasSchemaPattern: pattern(r.schemaPattern),
    },
  ],
  getTables: (r) => [
    'TablesRequest',
    {
      connectionId: r.connectionId,
      catalog: r.catalog,
      hasCatalog: pattern(r.catalog),
      schemaPattern: r.schemaPattern,
      hasSchemaPattern: pattern(r.schemaPattern),
      tableNamePattern: r.tableNamePattern,
      hasTableNamePattern: pattern(r.tableNamePattern),
      typeList: r.typeList || undefined,
      hasTypeList: Array.isArray(r.typeList),
    },
  ],
  getColumns: (r) => [
    'ColumnsRequest',
    {
      connectionId: r.connectionId,
      catalog: r.catalog,
      hasCatalog: pattern(r.catalog),
      schemaPattern: r.schemaPattern,
      hasSchemaPattern: pattern(r.schemaPattern),
      tableNamePattern: r.tableNamePattern,
      hasTableNamePattern: pattern(r.tableNamePattern),
      columnNamePattern: r.columnNamePattern,
      hasColumnNamePattern: pattern(r.columnNamePattern),
    },
  ],
  commit: (r) => ['CommitRequest', { connectionId: r.connectionId }],
  rollback: (r) => ['RollbackRequest', { connectionId: r.connectionId }],
};

// A JSON-shaped request as the bytes of its WireMessage.
const encodeRequest = (request) => {
  const build = REQUESTS[request.request];
  if (!build) throw new Error(`No Protobuf form for the Avatica request ${request.request}`);
  const [name, fields] = build(request);
  return encode('WireMessage', { name: `${REQUEST_PACKAGE}${name}`, wrappedMessage: encode(name, fields) });
};

// ------------------------------------------------------ responses

const RESPONSES = {
  ResultSetResponse: resultSet,
  ExecuteResponse: (r) => ({
    response: 'executeResults',
    missingStatement: Boolean(r.missingStatement),
    results: (r.results || []).map(resultSet),
  }),
  FetchResponse: (r) => ({
    response: 'fetch',
    frame: frame(r.frame) || null,
    missingStatement: Boolean(r.missingStatement),
    missingResults: Boolean(r.missingResults),
  }),
  CreateStatementResponse: (r) => ({ response: 'createStatement', connectionId: r.connectionId || '', statementId: r.statementId || 0 }),
  CloseStatementResponse: () => ({ response: 'closeStatement' }),
  OpenConnectionResponse: () => ({ response: 'openConnection' }),
  CloseConnectionResponse: () => ({ response: 'closeConnection' }),
  ConnectionSyncResponse: () => ({ response: 'connectionSync' }),
  CommitResponse: () => ({ response: 'commit' }),
  RollbackResponse: () => ({ response: 'rollback' }),
  DatabasePropertyResponse: (r) => ({
    response: 'databaseProperties',
    map: Object.fromEntries((r.props || []).filter((p) => p.key && p.key.name).map((p) => [p.key.name, typedValue(p.value)])),
  }),
  ErrorResponse: (r) => ({
    response: 'error',
    exceptions: r.exceptions || [],
    errorMessage: r.errorMessage || '',
    errorCode: r.errorCode || 0,
    sqlState: r.sqlState || '',
    severity: r.severity || 0,
  }),
};

// The bytes of an answer as a JSON-shaped response.
const decodeResponse = (buffer) => {
  const wire = decode('WireMessage', buffer);
  const name = String(wire.name || '');
  if (!name.startsWith(RESPONSE_PACKAGE)) throw new Error(`Not an Avatica Protobuf response (${name.slice(0, 80) || 'no name'})`);
  const short = name.slice(RESPONSE_PACKAGE.length);
  const message = decode(short, wire.wrappedMessage || Buffer.alloc(0));
  const adapt = RESPONSES[short];
  return adapt ? adapt(message) : { response: short };
};

// For the tests: a response the way a server writes it.
const encodeResponse = (short, fields) =>
  encode('WireMessage', { name: `${RESPONSE_PACKAGE}${short}`, wrappedMessage: encode(short, fields) });

module.exports = {
  encodeRequest,
  decodeResponse,
  encodeResponse,
  encode,
  decode,
  typedValue,
  REP,
  REQUEST_PACKAGE,
  RESPONSE_PACKAGE,
};
