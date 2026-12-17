// The main half against a stand-in Ignite node on a local socket that
// speaks the thin client protocol: the handshake and its sign-in, SQL
// fields queries and their pages, the binary values, the notebook cap,
// several statements, the Data tree, the pickers, Stop and errors.
const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');

const extension = require('../main.js');
const {
  descriptor,
  rosettaSupport,
  validate,
  test: testConnection,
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
  T,
  MAX_ROWS,
} = extension.internals;

// ------------------------------------------------ values, as Ignite writes them

const v = {
  null: () => Buffer.from([T.NULL]),
  int: (n) => new Writer().byte(T.INT).int(n).toBuffer(),
  long: (n) => new Writer().byte(T.LONG).long(n).toBuffer(),
  string: (s) => new Writer().string(s).toBuffer(),
  bool: (b) => new Writer().byte(T.BOOL).bool(b).toBuffer(),
  double: (d) => {
    const b = Buffer.alloc(9);
    b[0] = T.DOUBLE;
    b.writeDoubleLE(d, 1);
    return b;
  },
  float: (d) => {
    const b = Buffer.alloc(5);
    b[0] = T.FLOAT;
    b.writeFloatLE(d, 1);
    return b;
  },
  short: (n) => new Writer().byte(T.SHORT).short(n).toBuffer(),
  byte: (n) => new Writer().byte(T.BYTE).byte(n).toBuffer(),
  char: (c) => new Writer().byte(T.CHAR).short(c.charCodeAt(0)).toBuffer(),
  timestamp: (ms, nanos) => new Writer().byte(T.TIMESTAMP).long(ms).int(nanos).toBuffer(),
  time: (ms) => new Writer().byte(T.TIME).long(ms).toBuffer(),
  date: (ms) => new Writer().byte(T.DATE).long(ms).toBuffer(),
  // java.sql.Date through the optimized marshaller, as Ignite 2.17 sends it.
  sqlDate: (ms) => {
    const body = Buffer.from('663aded54097660000000000000000', 'hex');
    body.writeBigInt64LE(BigInt(ms), 7);
    return Buffer.concat([new Writer().byte(T.OPTIMIZED).int(body.length).toBuffer(), body]);
  },
  uuid: (text) => {
    const hex = text.replace(/-/g, '');
    const b = Buffer.alloc(17);
    b[0] = T.UUID;
    b.writeBigUInt64LE(BigInt(`0x${hex.slice(0, 16)}`), 1);
    b.writeBigUInt64LE(BigInt(`0x${hex.slice(16)}`), 9);
    return b;
  },
  // BigDecimal: scale, length, big-endian magnitude with the sign bit.
  decimal: (unscaled, scale) => {
    const negative = unscaled < 0n;
    let hex = (negative ? -unscaled : unscaled).toString(16);
    if (hex.length % 2) hex = `0${hex}`;
    let bytes = Buffer.from(hex, 'hex');
    if (bytes[0] & 0x80) bytes = Buffer.concat([Buffer.from([0]), bytes]);
    if (negative) bytes[0] |= 0x80;
    return Buffer.concat([new Writer().byte(T.DECIMAL).int(scale).int(bytes.length).toBuffer(), bytes]);
  },
  bytes: (hex) => {
    const data = Buffer.from(hex, 'hex');
    return Buffer.concat([new Writer().byte(T.BYTE_ARR).int(data.length).toBuffer(), data]);
  },
};
const cell = (value) => {
  if (Buffer.isBuffer(value)) return value;
  if (value === null || value === undefined) return v.null();
  if (typeof value === 'bigint') return v.long(value);
  if (typeof value === 'boolean') return v.bool(value);
  if (typeof value === 'number') return Number.isInteger(value) ? v.int(value) : v.double(value);
  return v.string(value);
};

// --------------------------------------------------- the stand-in node

// answer(sql, schema) gives { columns, rows } or throws for an error.
// A statement with WAIT gets no answer until its connection closes.
// Every request is kept in `log`.
const startNode = async ({ answer = () => ({ columns: ['X'], rows: [[1]] }), users = null, caches = [], topologyFlag = false } = {}) => {
  const log = { handshakes: [], queries: [], pages: [], closes: [], connections: 0, open: 0 };
  const cursors = new Map();
  let nextCursor = 100n;
  const sockets = new Set();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    log.connections += 1;
    log.open += 1;
    let buffer = Buffer.alloc(0);
    let shaken = false;
    socket.on('close', () => {
      log.open -= 1;
    });
    socket.on('error', () => {});
    const send = (payload) => {
      const head = Buffer.alloc(4);
      head.writeInt32LE(payload.length);
      socket.write(Buffer.concat([head, payload]));
    };
    const ok = (id, body) => {
      const w = new Writer().long(id).short(topologyFlag ? 2 : 0);
      if (topologyFlag) w.long(7).int(1);
      send(Buffer.concat([w.toBuffer(), body || Buffer.alloc(0)]));
    };
    const fail = (id, status, text) => send(new Writer().long(id).short(1).int(status).string(text).toBuffer());
    const pageBody = (cursor, pageSize) => {
      const rows = cursor.rows.splice(0, pageSize);
      const parts = [new Writer().int(rows.length).toBuffer()];
      rows.forEach((row) => row.forEach((value) => parts.push(cell(value))));
      parts.push(new Writer().bool(cursor.rows.length > 0).toBuffer());
      return Buffer.concat(parts);
    };
    const onMessage = (message) => {
      const r = new Reader(message);
      if (!shaken) {
        shaken = true;
        const shake = { code: r.byte(), major: r.short(), minor: r.short(), patch: r.short(), client: r.byte() };
        if (r.remaining) {
          shake.username = r.string();
          shake.password = r.string();
        }
        log.handshakes.push(shake);
        if (users && (!Object.hasOwn(users, String(shake.username)) || users[shake.username] !== shake.password)) {
          send(new Writer().byte(0).short(1).short(7).short(0).string('The user name or password is incorrect [userName=x]').int(2000).toBuffer());
          return;
        }
        send(new Writer().byte(1).toBuffer());
        return;
      }
      const op = r.short();
      const id = r.bigint();
      if (op === 2004) {
        const q = { cacheId: r.int(), flags: r.byte(), schema: r.string(), pageSize: r.int(), maxRows: r.int(), sql: r.string() };
        q.args = r.int();
        q.statementType = r.byte();
        for (let i = 0; i < 6; i += 1) r.bool();
        q.timeout = r.bigint();
        q.fieldNames = r.bool();
        log.queries.push(q);
        if (/WAIT/.test(q.sql)) return;
        let result;
        try {
          result = answer(q.sql, q.schema);
        } catch (error) {
          fail(id, 1, error.message);
          return;
        }
        const cursorId = nextCursor;
        nextCursor += 1n;
        const cursor = { rows: [...result.rows], columns: result.columns, pageSize: q.pageSize };
        cursors.set(cursorId, cursor);
        const head = new Writer().long(cursorId).int(result.columns.length);
        result.columns.forEach((name) => head.string(name));
        const body = pageBody(cursor, q.pageSize);
        if (!cursor.rows.length) cursors.delete(cursorId);
        ok(id, Buffer.concat([head.toBuffer(), body]));
      } else if (op === 2005) {
        const cursorId = r.bigint();
        log.pages.push(cursorId);
        const cursor = cursors.get(cursorId);
        if (!cursor) return fail(id, 1, `Failed to find resource with id: ${cursorId}`);
        const body = pageBody(cursor, cursor.pageSize);
        if (!cursor.rows.length) cursors.delete(cursorId);
        ok(id, body);
      } else if (op === 0) {
        const cursorId = r.bigint();
        log.closes.push(cursorId);
        if (!cursors.delete(cursorId)) return fail(id, 1, `Failed to find resource with id: ${cursorId}`);
        ok(id);
      } else if (op === 1050) {
        const w = new Writer().int(caches.length);
        caches.forEach((name) => w.string(name));
        ok(id, w.toBuffer());
      } else {
        fail(id, 1, `Unknown op ${op}`);
      }
      return undefined;
    };
    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length >= 4) {
        const length = buffer.readInt32LE(0);
        if (buffer.length < 4 + length) break;
        const message = buffer.subarray(4, 4 + length);
        buffer = buffer.subarray(4 + length);
        onMessage(message);
      }
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    log,
    conn: (extra = {}) => ({ type: 'ignite', name: 'local', host: '127.0.0.1', port, authType: 'none', ...extra }),
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        sockets.forEach((socket) => socket.destroy());
      }),
  };
};

const sqlOf = (log) => log.queries.map((q) => q.sql.replace(/^\/\* studio-[0-9a-f]+ \*\/ /, ''));

// ---------------------------------------------------------------- tests

test('activate registers the connection type and the two pickers', () => {
  const registered = [];
  const channels = [];
  extension.activate({
    connections: { register: (item) => registered.push(item) },
    ipc: { handle: (channel) => channels.push(channel) },
    log: { info() {} },
  });
  assert.equal(registered.length, 1);
  assert.equal(registered[0].descriptor.type, 'ignite');
  assert.equal(registered[0].descriptor.capabilities.dbt, false);
  assert.deepEqual(registered[0].descriptor.sql.rules, { quote: 'double', folding: 'upper', limit: 'limit' });
  assert.ok(registered[0].integrations['rosetta.rosetta-cli']);
  assert.ok(!registered[0].integrations['rosetta.dbt']);
  assert.deepEqual(channels, ['ignite:list-schemas', 'ignite:list-caches']);
  assert.equal(descriptor.displayName, 'Apache Ignite');
});

test('validate checks the host, the port and the user', async () => {
  await assert.rejects(validate({ host: '' }), /Host is required/);
  await assert.rejects(validate({ host: 'h', port: 70000 }), /Port must be/);
  await assert.rejects(validate({ host: 'h', authType: 'basic', username: ' ' }), /User is required/);
  await validate({ host: 'h', port: '10800' });
  await validate({ host: 'h', authType: 'basic', username: 'ignite' });
});

test('the Rosetta CLI gets a JDBC thin driver URL with the schema', () => {
  assert.equal(rosettaSupport.toJdbcUrl({ host: 'node1', port: 10800 }), 'jdbc:ignite:thin://node1:10800/PUBLIC');
  assert.equal(rosettaSupport.toJdbcUrl({ host: 'node1', schema: 'Sales', ssl: true }), 'jdbc:ignite:thin://node1:10800/Sales?sslMode=require');
});

test('the handshake asks for thin protocol 1.6.0 as a thin client, with the user and password only when chosen', async () => {
  const node = await startNode({ answer: () => ({ columns: ['1'], rows: [[1]] }) });
  try {
    assert.equal(await testConnection(node.conn()), true);
    assert.equal(await testConnection(node.conn({ authType: 'basic', username: 'ignite', password: 'pw' })), true);
    assert.deepEqual(node.log.handshakes[0], { code: 1, major: 1, minor: 6, patch: 0, client: 2 });
    assert.equal(node.log.handshakes[1].username, 'ignite');
    assert.equal(node.log.handshakes[1].password, 'pw');
    // A password kept from another sign-in is never sent without the choice.
    await testConnection(node.conn({ authType: 'none', username: 'ignite', password: 'pw' }));
    assert.equal(node.log.handshakes[2].username, undefined);
    // Every connection is closed after its work.
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(node.log.open, 0);
  } finally {
    await node.close();
  }
});

test('Test Connection runs SELECT 1 in the chosen schema, with no cache and field names on', async () => {
  const node = await startNode({ answer: () => ({ columns: ['1'], rows: [[1]] }) });
  try {
    assert.equal(await testConnection(node.conn({ schema: 'Sales' })), true);
    const [q] = node.log.queries;
    assert.equal(q.sql, 'SELECT 1');
    assert.equal(q.schema, 'Sales');
    assert.equal(q.cacheId, 0);
    assert.equal(q.args, 0);
    assert.equal(q.statementType, 0);
    assert.equal(q.fieldNames, true);
  } finally {
    await node.close();
  }
});

test('a refused sign-in tells a missing sign-in from a wrong one', async () => {
  const node = await startNode({ users: { ignite: 'right' } });
  try {
    await assert.rejects(testConnection(node.conn()), /asks for a sign-in: choose "User name and password"/);
    await assert.rejects(testConnection(node.conn({ authType: 'basic', username: 'ignite', password: 'wrong' })), /The sign-in was not accepted: The user name or password is incorrect/);
    assert.equal(await testConnection(node.conn({ authType: 'basic', username: 'ignite', password: 'right' })), true);
  } finally {
    await node.close();
  }
});

test('a query answers typed rows for every SQL type', async () => {
  const node = await startNode({
    answer: () => ({
      columns: ['I', 'BIG', 'SMALL', 'TINY', 'D', 'DT', 'TS', 'TM', 'U', 'B', 'BIN', 'DBL', 'R', 'C', 'S', 'N'],
      rows: [
        [
          7,
          9007199254740993n,
          v.short(-2),
          v.byte(3),
          v.decimal(1250n, 2),
          v.sqlDate(Date.UTC(2026, 0, 2)),
          v.timestamp(Date.UTC(2026, 0, 2, 10, 11, 12, 345), 678000),
          v.time(Date.UTC(1970, 0, 1, 10, 11, 12)),
          v.uuid('8f1a2b3c-1111-2222-3333-444455556666'),
          true,
          v.bytes('0aff'),
          2.5,
          v.float(1.1),
          v.char('x'),
          'text',
          null,
        ],
      ],
    }),
  });
  try {
    const result = await query(node.conn(), 'SELECT * FROM t', {});
    assert.equal(result.success, true, result.error);
    assert.deepEqual(result.data[0], {
      I: 7,
      BIG: '9007199254740993',
      SMALL: -2,
      TINY: 3,
      D: '12.50',
      DT: '2026-01-02',
      TS: '2026-01-02 10:11:12.345678',
      TM: '10:11:12',
      U: '8f1a2b3c-1111-2222-3333-444455556666',
      B: true,
      BIN: '0x0aff',
      DBL: 2.5,
      R: 1.1,
      C: 'x',
      S: 'text',
      N: null,
    });
    assert.deepEqual(
      result.fields.map((f) => f.type),
      ['INTEGER', 'BIGINT', 'SMALLINT', 'TINYINT', 'DECIMAL', 'DATE', 'TIMESTAMP', 'TIME', 'UUID', 'BOOLEAN', 'BINARY', 'DOUBLE', 'REAL', 'CHAR', 'VARCHAR', ''],
    );
    assert.equal(result.rowCount, 1);
  } finally {
    await node.close();
  }
});

test('decimals keep their sign and scale, longs that fit stay numbers', () => {
  const read = (buffer) => readValue(new Reader(buffer)).value;
  assert.equal(read(v.decimal(-500n, 3)), '-0.500');
  assert.equal(read(v.decimal(123456789012345678901234567890n, 10)), '12345678901234567890.1234567890');
  assert.equal(read(v.decimal(5n, -2)), '500');
  assert.equal(read(v.decimal(0n, 2)), '0.00');
  assert.equal(read(v.decimal(255n, 0)), '255');
  assert.equal(read(v.long(-42n)), -42);
  assert.equal(read(v.long(-9007199254740993n)), '-9007199254740993');
  assert.equal(read(v.date(Date.UTC(1999, 11, 31))), '1999-12-31');
  assert.equal(read(v.timestamp(Date.UTC(2026, 0, 2), 0)), '2026-01-02 00:00:00');
});

test('arrays, collections, maps, wrapped values and binary objects become text', () => {
  const read = (buffer) => readValue(new Reader(buffer)).value;
  assert.equal(read(new Writer().byte(T.INT_ARR).int(2).int(1).int(2).toBuffer()), '[1,2]');
  assert.equal(read(Buffer.concat([new Writer().byte(T.STRING_ARR).int(2).toBuffer(), v.string('a'), v.null()])), '["a",null]');
  assert.equal(read(Buffer.concat([new Writer().byte(T.COLLECTION).int(2).byte(1).toBuffer(), v.int(1), v.string('b')])), '[1,"b"]');
  assert.equal(read(Buffer.concat([new Writer().byte(T.MAP).int(1).byte(1).toBuffer(), v.string('k'), v.int(9)])), '{"k":9}');
  const inner = v.string('inside');
  assert.equal(read(Buffer.concat([new Writer().byte(T.WRAPPED).int(inner.length).toBuffer(), inner, new Writer().int(0).toBuffer()])), 'inside');
  // A binary object is skipped by its length, and what follows still reads.
  const obj = Buffer.alloc(24);
  obj[0] = T.COMPLEX;
  obj[1] = 1;
  obj.writeInt32LE(1234, 4);
  obj.writeInt32LE(24, 12);
  const reader = new Reader(Buffer.concat([obj, v.int(5)]));
  assert.equal(readValue(reader).value, '(binary object, type 1234)');
  assert.equal(readValue(reader).value, 5);
  assert.throws(() => read(Buffer.from([200])), /type code 200/);
});

test('rows come in pages until the cursor is done, and a finished cursor is not closed again', async () => {
  const rows = Array.from({ length: 2500 }, (_, n) => [n]);
  const node = await startNode({ answer: () => ({ columns: ['N'], rows }) });
  try {
    const result = await query(node.conn(), 'SELECT n FROM big', {});
    assert.equal(result.success, true, result.error);
    assert.equal(result.rowCount, 2500);
    assert.equal(result.data[2499].N, 2499);
    assert.equal(node.log.queries[0].pageSize, 1024);
    assert.equal(node.log.pages.length, 2);
    assert.deepEqual(node.log.closes, []);
  } finally {
    await node.close();
  }
});

test(`a result stops at ${MAX_ROWS} rows and its cursor is closed`, async () => {
  const rows = Array.from({ length: MAX_ROWS + 3000 }, (_, n) => [n]);
  const node = await startNode({ answer: () => ({ columns: ['N'], rows }) });
  try {
    const result = await query(node.conn(), 'SELECT n FROM big', {});
    assert.equal(result.rowCount, MAX_ROWS);
    assert.equal(node.log.closes.length, 1);
  } finally {
    await node.close();
  }
});

test("a notebook cell is unwrapped: the cell runs as written and is cut to the cap", async () => {
  const node = await startNode({ answer: () => ({ columns: ['N'], rows: [[3], [2], [1]] }) });
  try {
    const result = await query(node.conn(), 'SELECT * FROM (\nSELECT n FROM t ORDER BY n DESC;\n) AS rs_result LIMIT 2', {});
    assert.equal(result.success, true, result.error);
    assert.deepEqual(result.data, [{ N: 3 }, { N: 2 }]);
    assert.deepEqual(sqlOf(node.log), ['SELECT n FROM t ORDER BY n DESC']);
    assert.equal(node.log.queries[0].pageSize, 2);
    assert.equal(node.log.closes.length, 1);
  } finally {
    await node.close();
  }
  assert.deepEqual(studioPaging('SELECT 1'), { sql: 'SELECT 1', cap: null });
  assert.deepEqual(studioPaging('SELECT * FROM (\nSELECT 1\n) AS rs_result LIMIT 500'), { sql: 'SELECT 1', cap: 500 });
});

test('several statements run in turn on one connection, and the grid shows the last', async () => {
  const node = await startNode({
    answer: (sql) => (/^\/\*.*\*\/ INSERT|^INSERT/.test(sql) ? { columns: ['UPDATED'], rows: [[1n]] } : { columns: ['N'], rows: [[1]] }),
  });
  try {
    const result = await query(node.conn(), "CREATE TABLE t (id INT PRIMARY KEY) WITH \"template=replicated\";\nINSERT INTO t VALUES (1); -- one\nSELECT 'a;b' AS n", {});
    assert.equal(result.success, true, result.error);
    assert.deepEqual(sqlOf(node.log), ['CREATE TABLE t (id INT PRIMARY KEY) WITH "template=replicated"', 'INSERT INTO t VALUES (1)', "-- one\nSELECT 'a;b' AS n"]);
    assert.equal(node.log.connections, 1);
    const empty = await query(node.conn(), '  ;  -- nothing\n', {});
    assert.deepEqual(empty, { success: true, data: [], fields: [], rowCount: 0 });
  } finally {
    await node.close();
  }
});

test('splitStatements keeps strings, quoted names and comments whole', () => {
  assert.deepEqual(splitStatements(`SELECT ';' AS "a;b"; /* ; */ SELECT 2;`), [`SELECT ';' AS "a;b"`, '/* ; */ SELECT 2']);
  assert.deepEqual(splitStatements("SELECT 'it''s; fine'"), ["SELECT 'it''s; fine'"]);
  assert.deepEqual(splitStatements('-- only a comment'), []);
});

test("queries and DML get Stop's mark; Ignite's own commands do not", async () => {
  const node = await startNode({ answer: () => ({ columns: ['X'], rows: [] }) });
  try {
    await query(node.conn(), "SELECT 1; WITH a AS (SELECT 1) SELECT * FROM a; UPDATE t SET x = 1; KILL QUERY 'x_1'; CREATE INDEX i ON t (x); ALTER TABLE t ADD COLUMN y INT; SET STREAMING OFF", {});
    const marked = node.log.queries.map((q) => /^\/\* studio-[0-9a-f]{16} \*\/ /.test(q.sql));
    assert.deepEqual(marked, [true, true, true, false, false, false, false]);
  } finally {
    await node.close();
  }
});

test('a SQL error shows the useful part of the message', async () => {
  const node = await startNode({
    answer: () => {
      throw new Error('42000: Failed to parse query. Table "NOPE" not found; SQL statement:\n/* studio-0123456789abcdef */ SELECT * FROM nope [42102-197]');
    },
  });
  try {
    const result = await query(node.conn(), 'SELECT * FROM nope', {});
    assert.deepEqual(result, { success: false, error: 'Failed to parse query. Table "NOPE" not found' });
  } finally {
    await node.close();
  }
});

test('cleanError takes off class names, SQL states, the statement and the blanked mark', () => {
  assert.equal(cleanError('50000: class org.apache.ignite.cache.query.QueryCancelledException: The query was cancelled while executing.'), 'The query was cancelled while executing.');
  assert.equal(
    cleanError('Failed to parse query. Syntax error in SQL statement "                              SELEC[*] 1 "; expected "SELECT"'),
    'Failed to parse query. Syntax error in SQL statement "SELEC[*] 1 "; expected "SELECT"',
  );
  assert.equal(cleanError('javax.cache.CacheException: Duplicate key during INSERT [key=1]'), 'Duplicate key during INSERT [key=1]');
});

test('network errors read as something to check', () => {
  const conn = { host: 'h', port: 10800 };
  assert.match(messageOf({ code: 'ECONNREFUSED', address: 'h', port: 10800 }, conn), /Nothing answers at h:10800\. Is Ignite running/);
  assert.match(messageOf({ code: 'ENOTFOUND', hostname: 'nowhere' }, conn), /The host nowhere was not found/);
  assert.match(messageOf({ code: 'ETIMEDOUT', address: 'h', port: 1 }, conn), /within 30 seconds/);
  assert.match(messageOf({ code: 'EHANDSHAKE', address: 'h', port: 8080 }, conn), /did not answer the thin client handshake/);
  assert.match(messageOf({ code: 'ECLOSED' }, conn), /tick "Use TLS"/);
  assert.match(messageOf({ code: 'ECLOSED' }, { ...conn, ssl: true }), /sslEnabled/);
  assert.match(messageOf({ message: 'ssl3_get_record:wrong version number' }, conn), /does not answer TLS/);
  assert.match(messageOf({ message: 'self-signed certificate' }, conn), /Trust the server certificate/);
  assert.match(messageOf({ message: 'Can not perform the operation because the cluster is inactive.' }, conn), /control\.sh --set-state ACTIVE/);
});

test('Test Connection reports a closed port in words', async () => {
  const probe = net.createServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  await assert.rejects(testConnection({ host: '127.0.0.1', port }), /Nothing answers at 127\.0\.0\.1:\d+/);
});

test('a server that closes the connection at the handshake (not Ignite) gets a clear error', async () => {
  const server = net.createServer((socket) => socket.destroy());
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    await assert.rejects(testConnection({ host: '127.0.0.1', port: server.address().port }), /closed the connection/);
  } finally {
    server.close();
  }
});

test('Stop frees the grid at once and runs KILL QUERY for the marked query on a second connection', async () => {
  let tag = null;
  const node = await startNode({
    answer: (sql) => {
      if (/SYS\.SQL_QUERIES/.test(sql)) {
        tag = /studio-[0-9a-f]{16}/.exec(sql)[0];
        return { columns: ['QUERY_ID'], rows: [['node-1_42']] };
      }
      return { columns: ['UPDATED'], rows: [[0n]] };
    },
  });
  try {
    let cancel = null;
    const running = query(node.conn(), 'SELECT WAIT FROM big', { onCancelable: (fn) => (cancel = fn) });
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.equal(typeof cancel, 'function');
    const started = Date.now();
    await cancel();
    const answer = await running;
    assert.ok(Date.now() - started < 1000);
    assert.deepEqual(answer, { success: false, error: 'Query cancelled' });
    const mark = /studio-[0-9a-f]{16}/.exec(node.log.queries[0].sql)[0];
    assert.equal(tag, mark);
    assert.ok(node.log.queries[1].sql.includes("NOT LIKE '%SYS.SQL_QUERIES%'"));
    assert.equal(node.log.queries[2].sql, "KILL QUERY 'node-1_42'");
    assert.equal(node.log.connections, 2);
  } finally {
    await node.close();
  }
});

test('Stop before the connection is made answers Query cancelled', async () => {
  const node = await startNode();
  try {
    let cancel = null;
    const running = query(node.conn(), 'SELECT 1', { onCancelable: (fn) => (cancel = fn) });
    await cancel();
    assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  } finally {
    await node.close();
  }
});

const sysAnswer = (sql) => {
  if (/FROM SYS\.TABLES/.test(sql)) {
    return {
      columns: ['SCHEMA_NAME', 'TABLE_NAME', 'CACHE_NAME'],
      rows: [
        ['PUBLIC', 'FLIGHTS', 'FLIGHTS'],
        ['SALES', 'ORDERS', 'SQL_SALES_ORDERS'],
      ],
    };
  }
  if (/FROM SYS\.TABLE_COLUMNS/.test(sql)) {
    const col = (table, name, type, pk, nullable, precision = -1) => ['PUBLIC', table, name, type, pk, nullable, precision, -1, false];
    return {
      columns: ['SCHEMA_NAME', 'TABLE_NAME', 'COLUMN_NAME', 'TYPE', 'PK', 'NULLABLE', 'PRECISION', 'SCALE', 'AUTO_INCREMENT'],
      rows: [
        col('FLIGHTS', '_VAL', 'java.lang.Object', false, false),
        col('FLIGHTS', '_KEY', 'java.lang.Integer', true, false),
        col('FLIGHTS', 'ORIGIN', 'java.lang.String', false, true, 3),
        col('FLIGHTS', 'DEP_DATE', 'java.sql.Date', false, true),
        col('FLIGHTS', 'FLIGHT_ID', 'java.lang.Integer', true, true),
        ['SALES', 'ORDERS', 'AMOUNT', 'java.math.BigDecimal', false, true, 10, 2, false],
        ['SALES', 'ORDERS', 'ID', 'java.lang.Long', true, false, -1, -1, false],
      ],
    };
  }
  if (/FROM "PUBLIC"\."FLIGHTS" LIMIT 0/.test(sql)) return { columns: ['FLIGHT_ID', 'ORIGIN', 'DEP_DATE'], rows: [] };
  if (/FROM "SALES"\."ORDERS" LIMIT 0/.test(sql)) throw new Error('no access');
  if (/FROM SYS\.VIEWS/.test(sql)) return { columns: ['SCHEMA', 'NAME'], rows: [['SYS', 'NODES']] };
  if (/FROM SYS\.VIEW_COLUMNS/.test(sql)) {
    return { columns: ['SCHEMA_NAME', 'VIEW_NAME', 'COLUMN_NAME', 'TYPE', 'NULLABLE', 'PRECISION', 'SCALE'], rows: [['SYS', 'NODES', 'NODE_ID', 'java.util.UUID', true, -1, -1]] };
  }
  if (/FROM SYS\.SCHEMAS/.test(sql)) return { columns: ['SCHEMA_NAME'], rows: [['PUBLIC'], ['SALES'], ['SYS']] };
  return { columns: ['X'], rows: [] };
};

test('the Data tree shows SQL tables under their schemas, columns in CREATE TABLE order, the key as primary key', async () => {
  const node = await startNode({ answer: sysAnswer });
  try {
    const { tables } = await extractSchema(node.conn());
    assert.deepEqual(tables.map((t) => `${t.schema}.${t.name}:${t.type}`), ['PUBLIC.FLIGHTS:TABLE', 'SALES.ORDERS:TABLE']);
    const flights = tables[0].columns;
    assert.deepEqual(flights.map((c) => c.name), ['FLIGHT_ID', 'ORIGIN', 'DEP_DATE']);
    assert.deepEqual(flights.map((c) => c.typeName), ['INTEGER', 'VARCHAR', 'DATE']);
    assert.equal(flights[0].primaryKey, true);
    assert.equal(flights[0].nullable, false);
    assert.equal(flights[1].precision, 3);
    assert.deepEqual(flights.map((c) => c.ordinalPosition), [1, 2, 3]);
    // Without the SELECT * order the columns stay as SYS lists them.
    const orders = tables[1].columns;
    assert.deepEqual(orders.map((c) => `${c.name}:${c.typeName}:${c.precision}:${c.scale}`), ['AMOUNT:DECIMAL:10:2', 'ID:BIGINT:0:0']);
    assert.ok(node.log.queries.every((q) => q.schema === 'SYS' || /LIMIT 0/.test(q.sql)));
  } finally {
    await node.close();
  }
});

test('with "Show system views" the SYS views are listed too', async () => {
  const node = await startNode({ answer: sysAnswer });
  try {
    const { tables } = await extractSchema(node.conn({ showSystemViews: true }));
    const view = tables.find((t) => t.name === 'NODES');
    assert.equal(view.type, 'VIEW');
    assert.equal(view.schema, 'SYS');
    assert.deepEqual(view.columns.map((c) => `${c.name}:${c.typeName}`), ['NODE_ID:UUID']);
  } finally {
    await node.close();
  }
});

test('the pickers list the schemas (without SYS) and the caches with their tables', async () => {
  const node = await startNode({ answer: sysAnswer, caches: ['SQL_SALES_ORDERS', 'FLIGHTS', 'kv-store'] });
  try {
    assert.deepEqual(await listSchemas(node.conn()), ['PUBLIC', 'SALES']);
    assert.deepEqual(await listCaches(node.conn()), [
      { name: 'FLIGHTS', table: 'PUBLIC.FLIGHTS' },
      { name: 'kv-store', table: null },
      { name: 'SQL_SALES_ORDERS', table: 'SALES.ORDERS' },
    ]);
    const handlers = new Map();
    extension.activate({ connections: { register() {} }, ipc: { handle: (c, fn) => handlers.set(c, fn) }, log: { info() {} } });
    const answer = await handlers.get('ignite:list-schemas')({}, node.conn());
    assert.deepEqual(answer, { ok: true, items: ['PUBLIC', 'SALES'] });
    const bad = await handlers.get('ignite:list-caches')({}, { host: '' });
    assert.deepEqual(bad, { ok: false, error: 'Host is required' });
  } finally {
    await node.close();
  }
});

test('an answer that says the topology changed is still read', async () => {
  const node = await startNode({ topologyFlag: true, answer: () => ({ columns: ['A'], rows: [['x']] }) });
  try {
    const result = await query(node.conn(), 'SELECT a FROM t', {});
    assert.deepEqual(result.data, [{ A: 'x' }]);
  } finally {
    await node.close();
  }
});

test('toTable names empty and repeated columns', () => {
  const table = toTable(['A', 'A', '', null], [[1, 2, 3, 4]], [T.INT, T.INT, null, T.STRING]);
  assert.deepEqual(table.fields, [
    { name: 'A', type: 'INTEGER' },
    { name: 'A_2', type: 'INTEGER' },
    { name: 'COLUMN_3', type: '' },
    { name: 'COLUMN_4', type: 'VARCHAR' },
  ]);
  assert.deepEqual(table.data, [{ A: 1, A_2: 2, COLUMN_3: 3, COLUMN_4: 4 }]);
});

test('sameTarget, nameHint and agentHint', () => {
  assert.equal(sameTarget({ host: 'H', port: 10800 }, { host: 'h' }), true);
  assert.equal(sameTarget({ host: 'h', ssl: true }, { host: 'h' }), false);
  assert.equal(nameHint({ host: 'ignite1.example.com' }), 'ignite1');
  const hint = agentHint({ schema: 'SALES' });
  assert.match(hint, /Ignite SQL/);
  assert.match(hint, /schema SALES/);
  assert.match(hint, /template=replicated/);
});
