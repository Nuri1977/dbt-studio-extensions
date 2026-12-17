// The hand-written Protobuf codec (protobuf.js) on its own: the wire
// format, Avatica's requests as a server reads them, and its answers.
const test = require('node:test');
const assert = require('node:assert/strict');

const pb = require('../protobuf.js');

test('a request is a WireMessage naming its Java class, with proto3 defaults left out', () => {
  const bytes = pb.encodeRequest({ request: 'createStatement', connectionId: 'c1' });
  const wire = pb.decode('WireMessage', bytes);
  assert.equal(wire.name, 'org.apache.calcite.avatica.proto.Requests$CreateStatementRequest');
  // Field 1, length 2, "c1".
  assert.deepEqual([...wire.wrappedMessage], [0x0a, 0x02, 0x63, 0x31]);
  const empty = pb.decode('WireMessage', pb.encodeRequest({ request: 'createStatement', connectionId: '' }));
  assert.equal(empty.wrappedMessage, undefined);
  assert.throws(() => pb.encodeRequest({ request: 'nope' }), /No Protobuf form/);
});

test('prepareAndExecute sends maxRowsTotal -1 as a 64-bit two\'s complement varint and the first frame size', () => {
  const wire = pb.decode('WireMessage', pb.encodeRequest({ request: 'prepareAndExecute', connectionId: 'c', statementId: 7, sql: 'SELECT 1', maxRowsTotal: -1, maxRowsInFirstFrame: 500 }));
  const fields = pb.decode('PrepareAndExecuteRequest', wire.wrappedMessage);
  assert.deepEqual({ ...fields }, { connectionId: 'c', sql: 'SELECT 1', statementId: 7, maxRowsTotal: -1, firstFrameMaxSize: 500 });
  // Tag 5 (varint) then ten bytes for -1.
  const at = wire.wrappedMessage.indexOf(0x28);
  assert.deepEqual([...wire.wrappedMessage.subarray(at + 1, at + 11)], [255, 255, 255, 255, 255, 255, 255, 255, 255, 1]);
});

test('openConnection carries the info map; connectionSync marks autoCommit as set', () => {
  const open = pb.decode('OpenConnectionRequest', pb.decode('WireMessage', pb.encodeRequest({ request: 'openConnection', connectionId: 'c', info: { user: 'SCOTT', password: 'TIGER' } })).wrappedMessage);
  assert.deepEqual(open.info.map((e) => [e.key, e.value]), [['user', 'SCOTT'], ['password', 'TIGER']]);
  const sync = pb.decode('ConnectionSyncRequest', pb.decode('WireMessage', pb.encodeRequest({ request: 'connectionSync', connectionId: 'c', connProps: { autoCommit: true } })).wrappedMessage);
  assert.deepEqual({ ...sync.connProps }, { isDirty: true, autoCommit: true, hasAutoCommit: true });
});

test('metadata patterns: null is "any" (has_x false), a value sets has_x', () => {
  const tables = pb.decode('TablesRequest', pb.decode('WireMessage', pb.encodeRequest({ request: 'getTables', connectionId: 'c', catalog: null, schemaPattern: 'DEMO', tableNamePattern: null, typeList: ['TABLE', 'VIEW'] })).wrappedMessage);
  assert.deepEqual({ ...tables }, { schemaPattern: 'DEMO', typeList: ['TABLE', 'VIEW'], hasTypeList: true, connectionId: 'c', hasSchemaPattern: true });
  const columns = pb.decode('ColumnsRequest', pb.decode('WireMessage', pb.encodeRequest({ request: 'getColumns', connectionId: 'c', catalog: null, schemaPattern: null, tableNamePattern: null, columnNamePattern: null })).wrappedMessage);
  assert.deepEqual({ ...columns }, { connectionId: 'c' });
  const schemas = pb.decode('SchemasRequest', pb.decode('WireMessage', pb.encodeRequest({ request: 'getSchemas', connectionId: 'c', catalog: '', schemaPattern: null })).wrappedMessage);
  assert.equal(schemas.hasCatalog, true);
});

test('a result set answer reads back in the JSON shape, with update count -1 and signed type ids', () => {
  const bytes = pb.encodeResponse('ExecuteResponse', {
    results: [
      {
        connectionId: 'c',
        statementId: 3,
        ownStatement: true,
        signature: { columns: [{ label: 'BIG', columnName: 'BIG', type: { id: -5 >>> 0, name: 'BIGINT', rep: 5 } }] },
        firstFrame: { offset: 0, done: true, rows: [{ value: [{ scalarValue: { type: 5, numberValue: '-9007199254740993' } }] }] },
        updateCount: 2n ** 64n - 1n,
      },
    ],
  });
  const answer = pb.decodeResponse(bytes);
  assert.equal(answer.response, 'executeResults');
  assert.equal(answer.missingStatement, false);
  const [result] = answer.results;
  assert.equal(result.updateCount, -1);
  assert.deepEqual(result.signature.columns[0].type, { id: -5, name: 'BIGINT', rep: 'PRIMITIVE_LONG' });
  assert.deepEqual(result.firstFrame.rows, [['-9007199254740993']]);
});

test('TypedValues become the values Avatica JSON carries', () => {
  const R = Object.fromEntries(Object.entries(pb.REP).map(([n, name]) => [name, Number(n)]));
  assert.equal(pb.typedValue({ type: R.NULL, null: true }), null);
  assert.equal(pb.typedValue({ type: R.STRING, null: true }), null);
  assert.equal(pb.typedValue({ type: R.BOOLEAN }), false);
  assert.equal(pb.typedValue({ type: R.PRIMITIVE_BOOLEAN, boolValue: true }), true);
  assert.equal(pb.typedValue({ type: R.STRING }), '');
  assert.equal(pb.typedValue({ type: R.INTEGER, numberValue: 42 }), 42);
  assert.equal(pb.typedValue({ type: R.JAVA_SQL_DATE }), 0);
  assert.equal(pb.typedValue({ type: R.DOUBLE, doubleValue: 1.5 }), 1.5);
  assert.equal(pb.typedValue({ type: R.NUMBER, stringValue: '12.50' }), '12.50');
  assert.equal(pb.typedValue({ type: R.NUMBER, numberValue: 7 }), 7);
  assert.equal(pb.typedValue({ type: R.BYTE_STRING, bytesValue: Buffer.from([1, 2]) }), 'AQI=');
  assert.deepEqual(pb.typedValue({ type: R.ARRAY, arrayValue: [{ type: R.INTEGER, numberValue: 1 }, { type: R.NULL, null: true }] }), [1, null]);
});

test('older servers send a row value in the deprecated list; arrays come as array_value', () => {
  const bytes = pb.encodeResponse('FetchResponse', {
    frame: {
      offset: 5,
      done: false,
      rows: [
        {
          value: [
            { value: [{ type: 21, stringValue: 'old' }] },
            { hasArrayValue: true, arrayValue: [{ type: 21, stringValue: 'a' }] },
            {},
          ],
        },
      ],
    },
    missingResults: true,
  });
  const answer = pb.decodeResponse(bytes);
  assert.deepEqual(answer.frame, { offset: 5, done: false, rows: [['old', ['a'], null]] });
  assert.equal(answer.missingResults, true);
});

test('errors, database properties and plain answers', () => {
  const error = pb.decodeResponse(pb.encodeResponse('ErrorResponse', { exceptions: ['java.lang.X\n\tat a'], errorMessage: 'boom', errorCode: 5, sqlState: '42000' }));
  assert.deepEqual(error, { response: 'error', exceptions: ['java.lang.X\n\tat a'], errorMessage: 'boom', errorCode: 5, sqlState: '42000', severity: 0 });
  const props = pb.decodeResponse(
    pb.encodeResponse('DatabasePropertyResponse', {
      props: [
        { key: { name: 'GET_DATABASE_PRODUCT_NAME' }, value: { type: 21, stringValue: 'HSQL Database Engine' } },
        { key: { name: 'GET_DRIVER_MAJOR_VERSION' }, value: { type: 4, numberValue: 2 } },
      ],
    }),
  );
  assert.deepEqual(props.map, { GET_DATABASE_PRODUCT_NAME: 'HSQL Database Engine', GET_DRIVER_MAJOR_VERSION: 2 });
  assert.deepEqual(pb.decodeResponse(pb.encodeResponse('CloseConnectionResponse', { metadata: { serverAddress: 'vm:8765' } })), { response: 'closeConnection' });
  // An answer the extension has no use for is named, not read.
  const other = pb.encode('WireMessage', { name: `${pb.RESPONSE_PACKAGE}SyncResultsResponse`, wrappedMessage: Buffer.from([0x08, 0x01]) });
  assert.deepEqual(pb.decodeResponse(other), { response: 'SyncResultsResponse' });
});

test('decoding skips unknown fields, reads packed scalars and refuses what is not an Avatica answer', () => {
  // ResultSetResponse with an unknown field 15 (varint) and 16 (fixed64).
  const known = pb.encode('CreateStatementResponse', { connectionId: 'c', statementId: 2 });
  const extra = Buffer.from([0x78, 0x01, 0x81, 0x01, 1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual({ ...pb.decode('CreateStatementResponse', Buffer.concat([known, extra])) }, { connectionId: 'c', statementId: 2 });
  // Packed update counts: field 3, length 3, values 1, 2, 3.
  const packed = pb.decode('ExecuteBatchResponse', Buffer.from([0x1a, 0x03, 0x01, 0x02, 0x03, 0x18, 0x04]));
  assert.deepEqual(packed.updateCounts, [1, 2, 3, 4]);
  assert.throws(() => pb.decodeResponse(Buffer.from('{"response":"error"}')), /./);
  assert.throws(() => pb.decodeResponse(pb.encode('WireMessage', { name: 'something.Else' })), /Not an Avatica Protobuf response/);
  assert.throws(() => pb.decode('Frame', Buffer.from([0x0a, 0x05, 0x01])), /Truncated/);
});
