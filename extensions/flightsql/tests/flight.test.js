// The Flight SQL client: the protobuf messages it writes and reads, Arrow
// values as text, and the gRPC calls against a stand-in server (sign-in,
// statements over several endpoints, the row cap, updates, cancel, errors).
const test = require('node:test');
const assert = require('node:assert/strict');

const flight = require('../flight.js');
const { fixture, tableOf, messagesOf, flightData, flightInfo, commandOf, text, startServer, servePlan, GrpcError } = require('./helpers.js');

const {
  FlightSqlClient,
  Writer,
  decode,
  varint,
  command,
  descriptorOf,
  statementQuery,
  getTables,
  getDbSchemas,
  parseFlightInfo,
  frame,
  schemaStream,
  rowsOf,
  typeName,
  decimalText,
  intervalText,
  timeText,
  timestampText,
  dateText,
  uniqueNames,
  errorOf,
  targetOf,
  grpc,
  arrow,
} = flight;

// ---------------------------------------------------------- protobuf

test('varints, including 64-bit and negative numbers', () => {
  assert.deepEqual([...varint(1)], [1]);
  assert.deepEqual([...varint(300)], [0xac, 0x02]);
  assert.equal(varint(-1).length, 10);
  const fields = decode(new Writer().uint(1, 2n ** 40n).uint(2, -1).finish());
  assert.equal(fields.get(1)[0], 2n ** 40n);
  assert.equal(BigInt.asIntN(64, fields.get(2)[0]), -1n);
});

test('a written message reads back field by field; undefined is left out, an empty string is not', () => {
  const bytes = new Writer().string(1, 'abc').string(2, undefined).string(3, '').bool(4, true).bool(5, false).bytes(6, Buffer.from([1, 2])).finish();
  const fields = decode(bytes);
  assert.equal(String(fields.get(1)[0]), 'abc');
  assert.equal(fields.has(2), false);
  assert.equal(String(fields.get(3)[0]), '');
  assert.equal(fields.get(4)[0], 1n);
  assert.equal(fields.has(5), false);
  assert.deepEqual([...fields.get(6)[0]], [1, 2]);
  assert.throws(() => decode(Buffer.from([0x08])), /ended inside a number/);
});

test('Flight SQL commands are packed in Any with their type URL, in a CMD descriptor', () => {
  const descriptor = descriptorOf(statementQuery('SELECT 1'));
  const fields = decode(descriptor);
  assert.equal(fields.get(1)[0], 2n);
  const { name, body } = commandOf(descriptor);
  assert.equal(name, 'CommandStatementQuery');
  assert.equal(text(body, 1), 'SELECT 1');
  assert.equal(String(decode(command('CommandGetCatalogs')).get(1)[0]), 'type.googleapis.com/arrow.flight.protocol.sql.CommandGetCatalogs');
  const tables = commandOf(descriptorOf(getTables({ catalog: 'tpch', tableTypes: ['TABLE', 'VIEW'], includeSchema: true })));
  assert.equal(text(tables.body, 1), 'tpch');
  assert.deepEqual(tables.body.get(4).map(String), ['TABLE', 'VIEW']);
  assert.equal(tables.body.get(5)[0], 1n);
  assert.equal(commandOf(descriptorOf(getDbSchemas())).body.size, 0);
});

test('FlightInfo: schema, endpoints with tickets and locations, total records', () => {
  const endpoint = new Writer()
    .bytes(1, new Writer().bytes(1, Buffer.from('t-1')).finish())
    .bytes(2, new Writer().string(1, 'grpc://other:1').finish())
    .finish();
  const info = parseFlightInfo(new Writer().bytes(1, Buffer.from([9])).bytes(3, endpoint).uint(4, -1).finish());
  assert.deepEqual([...info.schema], [9]);
  assert.equal(info.endpoints.length, 1);
  assert.equal(String(info.endpoints[0].ticket), 't-1');
  assert.deepEqual(info.endpoints[0].locations, ['grpc://other:1']);
  assert.equal(info.totalRecords, -1);
  assert.equal(parseFlightInfo(Buffer.alloc(0)).totalRecords, -1);
});

test('Flight messages framed again make the same Arrow stream', () => {
  const stream = fixture('numbers.arrows');
  const messages = messagesOf(stream);
  assert.equal(messages.length, 3);
  const rebuilt = Buffer.concat([...messages.flatMap((m) => frame(m.header, m.body)), flight.END_OF_STREAM]);
  assert.deepEqual(rowsOf(arrow.tableFromIPC(rebuilt), 100).rows.map((row) => row.n), [1, 2, 3, 4, 5, 6]);
  // A FlightInfo schema alone makes an empty table with its columns.
  const schemaOnly = schemaStream(stream.subarray(0, 8 + stream.readInt32LE(4)));
  const table = arrow.tableFromIPC(schemaOnly);
  assert.equal(table.numRows, 0);
  assert.deepEqual(table.schema.fields.map((f) => f.name), ['n']);
  assert.equal(schemaStream(Buffer.alloc(0)), null);
});

// ------------------------------------------------------------ values

test('Arrow values as JSON carries them: big integers, decimals, dates, times, bytes, nested', () => {
  const { fields, rows, truncated } = rowsOf(tableOf('types.arrows'), 100);
  assert.equal(truncated, false);
  assert.deepEqual(rows[0], {
    id: 1,
    name: 'ada',
    amount: '12.50',
    ordered: '2026-01-02',
    seen: '2026-01-02 03:04:05.123456',
    seen_utc: '2026-01-02 03:04:05Z',
    at: '01:02:03.25',
    paid: true,
    ratio: 1.5,
    code: '\\xcafe',
    tags: '[1,2]',
    point: '{"x":1,"y":"a"}',
    wait: '1 month 2 days 00:00:03',
  });
  assert.deepEqual(rows[1], {
    id: '9007199254740993',
    name: null,
    amount: '-0.05',
    ordered: null,
    seen: null,
    seen_utc: null,
    at: null,
    paid: false,
    ratio: 'NaN',
    code: null,
    tags: '[]',
    point: null,
    wait: null,
  });
  assert.deepEqual(
    fields.map((f) => f.dataTypeName),
    ['INT64', 'UTF8', 'DECIMAL(10,2)', 'DATE32<DAY>', 'TIMESTAMP(us)', 'TIMESTAMP(ns, UTC)', 'TIME64<MICROSECOND>', 'BOOL', 'FLOAT64', 'BINARY', 'LIST<INT32>', 'STRUCT<{X:INT32, Y:UTF8}>', 'INTERVAL<MONTH_DAY_NANO>'],
  );
  assert.ok(fields.every((f) => f.type === -1));
  const capped = rowsOf(tableOf('types.arrows'), 1);
  assert.equal(capped.rows.length, 1);
  assert.equal(capped.truncated, true);
});

test('text forms of decimals, times, timestamps, dates and intervals', () => {
  assert.equal(decimalText(12345n, 2), '123.45');
  assert.equal(decimalText(-5n, 3), '-0.005');
  assert.equal(decimalText(7n, 0), '7');
  assert.equal(timeText(3723500000n, 2), '01:02:03.5');
  assert.equal(timeText(59n, 0), '00:00:59');
  assert.equal(timestampText(-1n, 1, null), '1969-12-31 23:59:59.999');
  assert.equal(timestampText(-1n, 3, null), '1969-12-31 23:59:59.999999999');
  assert.equal(timestampText(1767323045123456789n, 3, 'UTC'), '2026-01-02 03:04:05.123456789Z');
  assert.equal(dateText(Date.UTC(2026, 0, 2)), '2026-01-02');
  assert.equal(intervalText(Int32Array.from([1, 2]), arrow.IntervalUnit.YEAR_MONTH), '1 year 2 months');
  assert.equal(intervalText(Int32Array.from([3, 1500]), arrow.IntervalUnit.DAY_TIME), '3 days 00:00:01.5');
  assert.equal(intervalText(Int32Array.from([0, 0, 0, 0]), arrow.IntervalUnit.MONTH_DAY_NANO), '00:00:00');
  assert.deepEqual(uniqueNames(['a', 'a', '', 'a']), ['a', 'a_2', 'column3', 'a_3']);
});

test('type names for the results grid', () => {
  const fields = tableOf('types.arrows').schema.fields;
  assert.equal(typeName(fields[0].type), 'INT64');
  assert.equal(typeName(fields[8].type), 'FLOAT64');
  assert.equal(typeName(fields[5].type), 'TIMESTAMP(ns, UTC)');
});

test('gRPC errors keep the server message and name the status', () => {
  const error = errorOf({ code: grpc.status.UNAUTHENTICATED, details: 'Invalid credentials' });
  assert.equal(error.message, 'Invalid credentials (UNAUTHENTICATED)');
  assert.equal(error.code, grpc.status.UNAUTHENTICATED);
  assert.equal(errorOf(new Error('plain')).message, 'plain');
  assert.equal(targetOf('::1', 5), '[::1]:5');
  assert.equal(targetOf('[::1]', 5), '[::1]:5');
  assert.equal(targetOf(' db.example.com ', 31337), 'db.example.com:31337');
});

// ------------------------------------------------- against a stand-in server

const numbers = fixture('numbers.arrows');
const numbersSchema = numbers.subarray(0, 8 + numbers.readInt32LE(4));

const basicServer = (extra = {}) =>
  startServer({
    Handshake: (call) => {
      if (call.headers.authorization !== `Basic ${Buffer.from('ada:secret').toString('base64')}`) {
        throw new GrpcError(grpc.status.UNAUTHENTICATED, 'Invalid credentials');
      }
      return { headers: { authorization: 'Bearer session-1' } };
    },
    GetFlightInfo: (call) => {
      if (call.headers.authorization !== 'Bearer session-1') throw new GrpcError(grpc.status.UNAUTHENTICATED, 'no session');
      const { name, body } = commandOf(call.messages[0]);
      if (name !== 'CommandStatementQuery') throw new GrpcError(grpc.status.UNIMPLEMENTED, name);
      if (text(body, 1) === 'SELECT bad') throw new GrpcError(grpc.status.INVALID_ARGUMENT, 'Catalog Error: Table bad does not exist');
      if (text(body, 1) === 'CREATE TABLE x') return { messages: [flightInfo({ schema: numbersSchema })] };
      return { messages: [flightInfo({ schema: numbersSchema, tickets: ['a', 'b'] })] };
    },
    DoGet: servePlan({ a: numbers, b: numbers }),
    ...extra,
  });

const client = (port, extra) =>
  new FlightSqlClient({ host: '127.0.0.1', port, authType: 'password', username: 'ada', password: 'secret', ...extra });

test('basic sign-in: the Handshake gives a bearer token that later calls carry', async () => {
  const server = await basicServer();
  const c = client(server.port);
  try {
    await c.open();
    assert.equal(c.bearer, 'Bearer session-1');
    const { table, more } = await c.fetch(statementQuery('SELECT n'));
    assert.equal(more, false);
    // Both endpoints, the second schema message skipped.
    assert.deepEqual(rowsOf(table, 100).rows.map((row) => row.n), [1, 2, 3, 4, 5, 6, 1, 2, 3, 4, 5, 6]);
    assert.deepEqual(server.calls.map((call) => call.method), ['Handshake', 'GetFlightInfo', 'DoGet', 'DoGet']);
  } finally {
    c.close();
    await server.close();
  }
});

test('the row cap stops reading after the batch that passes it', async () => {
  const server = await basicServer();
  const c = client(server.port);
  try {
    await c.open();
    const { table, more } = await c.fetch(statementQuery('SELECT n'), { maxRows: 4 });
    assert.equal(more, true);
    assert.equal(table.numRows, 6);
    assert.equal(server.calls.filter((call) => call.method === 'DoGet').length, 1);
  } finally {
    c.close();
    await server.close();
  }
});

test('a statement without endpoints answers its schema with no rows', async () => {
  const server = await basicServer();
  const c = client(server.port);
  try {
    await c.open();
    const { table } = await c.fetch(statementQuery('CREATE TABLE x'));
    assert.equal(table.numRows, 0);
    assert.deepEqual(table.schema.fields.map((f) => f.name), ['n']);
  } finally {
    c.close();
    await server.close();
  }
});

test('a wrong password and a bad query say why', async () => {
  const server = await basicServer();
  try {
    await assert.rejects(client(server.port, { password: 'wrong' }).open(), (error) => {
      assert.match(error.message, /Invalid credentials \(UNAUTHENTICATED\)/);
      assert.equal(error.code, grpc.status.UNAUTHENTICATED);
      return true;
    });
    const c = client(server.port);
    await c.open();
    await assert.rejects(c.fetch(statementQuery('SELECT bad')), /Table bad does not exist \(INVALID_ARGUMENT\)/);
    c.close();
  } finally {
    await server.close();
  }
});

test('a token is sent as a bearer header, with no Handshake', async () => {
  const server = await basicServer();
  const c = new FlightSqlClient({ host: '127.0.0.1', port: server.port, authType: 'token', token: 'session-1' });
  try {
    await c.open();
    const { table } = await c.fetch(statementQuery('SELECT n'));
    assert.equal(table.numRows, 12);
    assert.deepEqual(server.calls.map((call) => call.method), ['GetFlightInfo', 'DoGet', 'DoGet']);
  } finally {
    c.close();
    await server.close();
  }
});

test('updates go through DoPut and answer the row count', async () => {
  const server = await basicServer({
    DoPut: (call) => {
      const descriptor = decode(call.messages[0]).get(1)[0];
      const { name, body } = commandOf(descriptor);
      assert.equal(name, 'CommandStatementUpdate');
      assert.equal(text(body, 1), 'DELETE FROM t');
      const result = new Writer().uint(1, 3).finish();
      return { messages: [new Writer().bytes(1, result).finish()] };
    },
  });
  const c = client(server.port);
  try {
    await c.open();
    assert.equal(await c.update('DELETE FROM t'), 3);
  } finally {
    c.close();
    await server.close();
  }
});

test('cancel sends CancelFlightInfo, then CancelQuery where that is missing', async () => {
  const seen = [];
  const server = await basicServer({
    DoAction: (call) => {
      const fields = decode(call.messages[0]);
      const type = String(fields.get(1)[0]);
      seen.push(type);
      if (type === 'CancelFlightInfo') throw new GrpcError(grpc.status.UNIMPLEMENTED, 'no');
      return { messages: [new Writer().bytes(1, Buffer.from([8, 1])).finish()] };
    },
  });
  const c = client(server.port);
  try {
    await c.open();
    await c.cancel(Buffer.from('info'));
    assert.deepEqual(seen, ['CancelFlightInfo', 'CancelQuery']);
  } finally {
    c.close();
    await server.close();
  }
});

test('a slow stream is cut when the call is cancelled', async () => {
  const server = await basicServer({
    DoGet: () => ({ messages: messagesOf(numbers).map(flightData), delayMs: 3000 }),
  });
  const c = client(server.port);
  try {
    await c.open();
    const calls = [];
    const started = Date.now();
    const running = c.fetch(statementQuery('SELECT n'), { track: ({ call }) => call && calls.push(call) });
    await new Promise((resolve) => setTimeout(resolve, 300));
    calls[calls.length - 1].cancel();
    await assert.rejects(running, (error) => error.code === grpc.status.CANCELLED);
    assert.ok(Date.now() - started < 2500);
  } finally {
    c.close();
    await server.close();
  }
});

test('a server that is not there is UNAVAILABLE', async () => {
  const server = await basicServer();
  const port = server.port;
  await server.close();
  const c = client(port, { connectTimeoutMs: 3000 });
  await assert.rejects(c.open(), (error) => error.code === grpc.status.UNAVAILABLE || error.code === grpc.status.DEADLINE_EXCEEDED);
});
