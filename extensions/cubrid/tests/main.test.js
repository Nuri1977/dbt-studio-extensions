// The main half against a stand-in CUBRID broker on a local socket that
// speaks the CAS protocol: the handshake, opening the database, PREPARE,
// EXECUTE, FETCH, READ_LOB, the values of each type, the notebook cap,
// several statements, the Data tree, the owner picker, Stop and errors.
const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');

const extension = require('../main.js');
const {
  descriptor,
  validate,
  test: testConnection,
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
  readTuples,
  Reader,
  FC,
  U,
  STMT,
  MAX_ROWS,
} = extension.internals;

// ------------------------------------------------- building answers

class Out {
  constructor() {
    this.parts = [];
  }
  byte(v) {
    this.parts.push(Buffer.from([v & 0xff]));
    return this;
  }
  short(v) {
    const b = Buffer.alloc(2);
    b.writeInt16BE(v);
    this.parts.push(b);
    return this;
  }
  int(v) {
    const b = Buffer.alloc(4);
    b.writeInt32BE(v);
    this.parts.push(b);
    return this;
  }
  long(v) {
    const b = Buffer.alloc(8);
    b.writeBigInt64BE(BigInt(v));
    this.parts.push(b);
    return this;
  }
  double(v) {
    const b = Buffer.alloc(8);
    b.writeDoubleBE(v);
    this.parts.push(b);
    return this;
  }
  float(v) {
    const b = Buffer.alloc(4);
    b.writeFloatBE(v);
    this.parts.push(b);
    return this;
  }
  raw(b) {
    this.parts.push(Buffer.from(b));
    return this;
  }
  cstr(text) {
    return this.raw(Buffer.concat([Buffer.from(text, 'utf8'), Buffer.from([0])]));
  }
  sized(text) {
    const bytes = Buffer.from(text, 'utf8');
    return this.int(bytes.length + 1).raw(bytes).byte(0);
  }
  get() {
    return Buffer.concat(this.parts);
  }
}

// A value as the server writes it in a row: its size, then its bytes.
const val = {
  null: () => new Out().int(-1).get(),
  int: (n) => new Out().int(4).int(n).get(),
  short: (n) => new Out().int(2).short(n).get(),
  long: (n) => new Out().int(8).long(n).get(),
  double: (n) => new Out().int(8).double(n).get(),
  float: (n) => new Out().int(4).float(n).get(),
  str: (s) => {
    const b = new Out().cstr(s).get();
    return new Out().int(b.length).raw(b).get();
  },
  bytes: (hex) => {
    const b = Buffer.from(hex, 'hex');
    return new Out().int(b.length).raw(b).get();
  },
  date: (y, m, d) => new Out().int(6).short(y).short(m).short(d).get(),
  time: (h, mi, s) => new Out().int(6).short(h).short(mi).short(s).get(),
  timestamp: (f) => {
    const o = new Out().int(12);
    f.forEach((n) => o.short(n));
    return o.get();
  },
  datetime: (f) => {
    const o = new Out().int(14);
    f.forEach((n) => o.short(n));
    return o.get();
  },
  tz: (f, zone) => {
    const o = new Out();
    f.forEach((n) => o.short(n));
    o.cstr(zone);
    const b = o.get();
    return new Out().int(b.length).raw(b).get();
  },
  set: (elementType, items) => {
    const o = new Out().byte(elementType).int(items.length);
    items.forEach((item) => o.raw(item));
    const b = o.get();
    return new Out().int(b.length).raw(b).get();
  },
  oid: (page, slot, volume) => new Out().int(8).int(page).short(slot).short(volume).get(),
  lob: (size, locator) => {
    const o = new Out().int(24).long(size).sized(locator);
    const b = o.get();
    return new Out().int(b.length).raw(b).get();
  },
  typed: (typeByte, inner) => {
    // CALL results: each value starts with its type byte.
    const size = inner.readInt32BE(0);
    return new Out().int(size + 1).byte(typeByte).raw(inner.subarray(4)).get();
  },
};

const column = (name, type, { element = null, charset = null, scale = 0, precision = 0, table = '', nonNull = 0, pk = 0 } = {}) => ({
  name,
  type,
  element,
  charset,
  scale,
  precision,
  table,
  nonNull,
  pk,
});
const writeColumns = (o, columns) => {
  columns.forEach((c) => {
    if (c.charset !== null || c.element !== null) {
      const flags = { [U.SET]: 0x20, [U.MULTISET]: 0x40, [U.SEQUENCE]: 0x60 }[c.type] || 0;
      o.byte(0x80 | flags | (c.charset || 0)).byte(c.element !== null ? c.element : c.type);
    } else {
      o.byte(c.type);
    }
    o.short(c.scale).int(c.precision).sized(c.name).sized(c.name).sized(c.table).byte(c.nonNull).sized('');
    o.byte(0).byte(0).byte(c.pk).byte(0).byte(0).byte(0).byte(0);
  });
};
const tuples = (o, rows, first = 1) => {
  o.int(rows.length);
  rows.forEach((row, i) => {
    o.int(first + i).raw(Buffer.alloc(8));
    row.forEach((v) => o.raw(v));
  });
};

// ------------------------------------------------- the stand-in broker

// `script(request)` answers each request: { sql, fc, args, state }. It
// returns { columns, rows, stmtType, changed, total, error } for an
// EXECUTE, or a Buffer body for anything else.
class FakeCas {
  constructor(script = () => ({ columns: [], rows: [] }), options = {}) {
    this.script = script;
    this.options = options;
    this.requests = [];
    this.opened = [];
    this.cancels = [];
    this.handles = new Map();
    this.nextHandle = 1;
    this.sockets = new Set();
    this.server = net.createServer((socket) => this.serve(socket));
  }

  listen() {
    return new Promise((resolve) => {
      this.server.listen(0, '127.0.0.1', () => {
        this.port = this.server.address().port;
        resolve(this);
      });
    });
  }

  close() {
    this.sockets.forEach((s) => s.destroy());
    return new Promise((resolve) => this.server.close(resolve));
  }

  conn(extra = {}) {
    return { type: 'cubrid', name: 'local', host: '127.0.0.1', port: this.port, database: 'demodb', username: 'dba', password: '', ...extra };
  }

  serve(socket) {
    this.sockets.add(socket);
    socket.on('close', () => this.sockets.delete(socket));
    socket.on('error', () => {});
    let buffer = Buffer.alloc(0);
    // A CAS that the broker sent the client to gets the database info at once.
    let phase = this.options.direct ? 'open' : 'hello';
    const state = { socket };
    socket.on('data', async (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        if (phase === 'hello') {
          if (buffer.length < 10) return;
          const hello = buffer.subarray(0, 10);
          buffer = buffer.subarray(10);
          if (hello.subarray(0, 2).toString() === 'X1' || hello.subarray(0, 6).toString() === 'CANCEL') {
            this.cancels.push(Buffer.from(hello));
            socket.write(new Out().int(0).get());
            socket.end();
            return;
          }
          this.hello = Buffer.from(hello);
          if (this.options.refuse) {
            socket.write(new Out().int(this.options.refuse).get());
            socket.end();
            return;
          }
          if (this.options.newPort && !state.moved) {
            socket.write(new Out().int(this.options.newPort()).get());
            return;
          }
          socket.write(new Out().int(0).get());
          phase = 'open';
        } else if (phase === 'open') {
          if (buffer.length < 628) return;
          const info = buffer.subarray(0, 628);
          buffer = buffer.subarray(628);
          const text = (from, size) => info.subarray(from, from + size).toString('utf8').replace(/\0[\s\S]*$/, '');
          this.opened.push({ database: text(0, 32), user: text(32, 32), password: text(64, 32) });
          if (this.options.loginError) {
            const body = new Out().int(-2).int(this.options.loginError.code).cstr(this.options.loginError.message).get();
            socket.write(new Out().int(body.length).raw([0, 0xff, 0xff, 0xff]).raw(body).get());
            socket.end();
            return;
          }
          const brokerInfo = Buffer.from([1, 0, 1, 0, 0x40 | 7, 0x80, 0, 0]);
          const body = new Out().int(this.options.pid || 4242).raw(brokerInfo).int(1).raw(Buffer.alloc(20)).get();
          socket.write(new Out().int(body.length).raw([0, 0xff, 0xff, 0xff]).raw(body).get());
          phase = 'requests';
        } else {
          if (buffer.length < 8) return;
          const length = buffer.readInt32BE(0);
          if (buffer.length < 8 + length) return;
          const payload = buffer.subarray(8, 8 + length);
          buffer = buffer.subarray(8 + length);
          const fc = payload[0];
          const args = [];
          let at = 1;
          while (at < payload.length) {
            const n = payload.readInt32BE(at);
            args.push(Buffer.from(payload.subarray(at + 4, at + 4 + n)));
            at += 4 + n;
          }
          const answer = await this.answer(fc, args, state);
          if (answer === null) continue;
          socket.write(new Out().int(answer.length).raw([1, 0xff, 0xff, 0xff]).raw(answer).get());
        }
      }
    });
  }

  async answer(fc, args, state) {
    const request = { fc, args, state };
    this.requests.push(request);
    if (fc === FC.PREPARE) {
      const sql = args[0].subarray(0, args[0].length - 1).toString('utf8');
      request.sql = sql;
      const result = (await this.script({ ...request, sql })) || {};
      if (result.error) return new Out().int(-2).int(result.error.code).cstr(result.error.message).get();
      const handle = this.nextHandle;
      this.nextHandle += 1;
      this.handles.set(handle, { sql, result });
      const columns = result.columns || [];
      const o = new Out().int(handle).int(-1).byte(result.stmtType !== undefined ? result.stmtType : columns.length ? STMT.SELECT : 20).int(0).byte(0).int(columns.length);
      writeColumns(o, columns);
      return o.get();
    }
    if (fc === FC.EXECUTE) {
      const handle = args[0].readInt32BE(0);
      const { sql, result } = this.handles.get(handle);
      request.sql = sql;
      request.timeout = args[9].readInt32BE(0);
      if (result.hang) return null;
      if (result.executeError) return new Out().int(-2).int(result.executeError.code).cstr(result.executeError.message).get();
      const rows = result.rows || [];
      const columns = result.columns || [];
      const stmtType = result.stmtType !== undefined ? result.stmtType : columns.length ? STMT.SELECT : 20;
      const total = result.total !== undefined ? result.total : columns.length ? rows.length : result.changed || 0;
      const firstBatch = result.firstBatch !== undefined ? result.firstBatch : rows.length;
      const o = new Out().int(total).byte(0).int(1).byte(stmtType).int(result.changed !== undefined ? result.changed : total).raw(Buffer.alloc(8)).int(0).int(0);
      o.byte(0); // no column info again
      o.int(0); // shard id
      if (stmtType === STMT.SELECT && total > 0) {
        o.int(0);
        tuples(o, rows.slice(0, firstBatch));
        o.byte(firstBatch >= rows.length ? 1 : 0);
      }
      return o.get();
    }
    if (fc === FC.FETCH) {
      const handle = args[0].readInt32BE(0);
      const start = args[1].readInt32BE(0);
      const count = args[2].readInt32BE(0);
      const { result } = this.handles.get(handle);
      request.start = start;
      request.count = count;
      const rows = (result.rows || []).slice(start - 1, start - 1 + count);
      const o = new Out().int(0);
      tuples(o, rows, start);
      o.byte(start - 1 + rows.length >= (result.rows || []).length ? 1 : 0);
      return o.get();
    }
    if (fc === FC.READ_LOB) {
      const length = args[2].readInt32BE(0);
      const locator = args[0].subarray(16, args[0].length - 1).toString();
      const content = Buffer.from((this.options.lobs || {})[locator] || '');
      const data = content.subarray(0, length);
      return new Out().int(data.length).raw(data).get();
    }
    if (fc === FC.CLOSE_REQ_HANDLE || fc === FC.END_TRAN) return new Out().int(0).get();
    if (fc === FC.GET_DB_VERSION) return new Out().int(0).cstr('11.4.7.1995').get();
    return new Out().int(0).get();
  }

  sqls() {
    return this.requests.filter((r) => r.fc === FC.PREPARE).map((r) => r.sql);
  }
}

const withFake = async (script, options, fn) => {
  const fake = await new FakeCas(script, options).listen();
  try {
    return await fn(fake);
  } finally {
    await fake.close();
  }
};

const one = (sql) => (request) =>
  request.sql === 'SELECT 1 FROM db_root' ? { columns: [column('1', U.INT)], rows: [[val.int(1)]] } : sql(request);

// ----------------------------------------------------------------- tests

test('activate registers the connection type, no dbt profile, and the owner picker', () => {
  const registered = [];
  const channels = [];
  extension.activate({
    connections: { register: (d) => registered.push(d) },
    ipc: { handle: (channel) => channels.push(channel) },
    log: { info() {} },
  });
  assert.equal(registered.length, 1);
  assert.equal(registered[0].descriptor.type, 'cubrid');
  assert.equal(registered[0].descriptor.displayName, 'CUBRID');
  assert.deepEqual(registered[0].descriptor.capabilities, { dbt: false });
  assert.deepEqual(registered[0].descriptor.sql.rules, { quote: 'double', folding: 'lower', limit: 'limit' });
  assert.deepEqual(registered[0].integrations, {});
  assert.deepEqual(channels, ['cubrid:list-owners']);
});

test('validate checks the host, port, database and query timeout', async () => {
  await assert.rejects(validate({ database: 'd' }), /Host is required/);
  await assert.rejects(validate({ host: 'h', port: 70000, database: 'd' }), /Port must be/);
  await assert.rejects(validate({ host: 'h' }), /Database is required/);
  await assert.rejects(validate({ host: 'h', database: 'demodb:localhost' }), /name only/);
  await assert.rejects(validate({ host: 'h', database: 'd', queryTimeout: -1 }), /Query timeout/);
  await validate({ host: 'h', database: 'demodb', port: '', queryTimeout: '' });
});

test('the handshake says CUBRK, JDBC client, protocol 7 with renewed error codes, then the database, user and password', async () => {
  await withFake(one(() => ({})), {}, async (fake) => {
    assert.equal(await testConnection(fake.conn({ username: 'studio', password: 'secret' })), true);
    assert.deepEqual([...fake.hello], [0x43, 0x55, 0x42, 0x52, 0x4b, 3, 0x47, 0x80, 0, 0]);
    assert.deepEqual(fake.opened, [{ database: 'demodb', user: 'studio', password: 'secret' }]);
    assert.deepEqual(fake.sqls(), ['SELECT 1 FROM db_root']);
    // PREPARE has the statement, flag 0 and auto-commit on.
    const prepare = fake.requests.find((r) => r.fc === FC.PREPARE);
    assert.deepEqual([...prepare.args[1]], [0]);
    assert.deepEqual([...prepare.args[2]], [1]);
    // Every statement handle is closed.
    assert.ok(fake.requests.some((r) => r.fc === FC.CLOSE_REQ_HANDLE));
  });
});

test('when the broker names another port, the client moves to it', async () => {
  await withFake(one(() => ({})), { direct: true }, async (cas) => {
    await withFake(() => ({}), { newPort: () => cas.port }, async (broker) => {
      assert.equal(await testConnection(broker.conn()), true);
      assert.equal(cas.opened.length, 1);
    });
  });
});

test('a refused broker and a refused sign-in say what to check', async () => {
  await withFake(() => ({}), { refuse: -1018 }, async (fake) => {
    await assert.rejects(testConnection(fake.conn()), /refused the connection \(code -1018\)[\s\S]*ACCESS_LIST/);
  });
  await withFake(() => ({}), { loginError: { code: -171, message: 'Incorrect or missing password.' } }, async (fake) => {
    await assert.rejects(testConnection(fake.conn({ password: 'x' })), /Incorrect or missing password\. \(CUBRID error -171\)\nCheck the user and password/);
  });
  await withFake(() => ({}), { loginError: { code: -677, message: "Failed to connect to database server, 'nodb'" } }, async (fake) => {
    await assert.rejects(testConnection(fake.conn({ database: 'nodb' })), /cubrid server start nodb/);
  });
});

test('a query answers typed rows for each CUBRID type', async () => {
  const columns = [
    column('i', U.INT),
    column('s', U.SHORT),
    column('b', U.BIGINT),
    column('big', U.BIGINT),
    column('n', U.NUMERIC, { precision: 10, scale: 2 }),
    column('v', U.STRING),
    column('d', U.DATE),
    column('t', U.TIME),
    column('ts', U.TIMESTAMP),
    column('dt', U.DATETIME),
    column('tz', U.TIMESTAMPTZ),
    column('f', U.FLOAT),
    column('m', U.MONETARY),
    column('bits', U.VARBIT),
    column('tags', U.SET, { element: U.STRING, charset: 5 }),
    column('e', U.ENUM),
    column('o', U.OBJECT),
    column('nothing', U.STRING),
  ];
  const row = [
    val.int(-7),
    val.short(3),
    val.long(42),
    val.long('9007199254740993'),
    val.str('12.50'),
    val.str('héllo'),
    val.date(2026, 1, 2),
    val.time(13, 14, 15),
    val.timestamp([2026, 1, 2, 3, 4, 5]),
    val.datetime([2026, 1, 2, 3, 4, 5, 7]),
    val.tz([2026, 7, 2, 3, 4, 5], 'Europe/Skopje CEST'),
    val.float(1.5),
    val.double(2.75),
    val.bytes('cafe'),
    val.set(U.STRING, [val.str('a'), val.str('b'), val.null()]),
    val.str('green'),
    val.oid(897, 1, 0),
    val.null(),
  ];
  await withFake(() => ({ columns, rows: [row] }), {}, async (fake) => {
    const result = await query(fake.conn(), 'SELECT * FROM t', {});
    assert.equal(result.success, true, result.error);
    assert.deepEqual(result.data, [
      {
        i: -7,
        s: 3,
        b: 42,
        big: '9007199254740993',
        n: '12.50',
        v: 'héllo',
        d: '2026-01-02',
        t: '13:14:15',
        ts: '2026-01-02 03:04:05',
        dt: '2026-01-02 03:04:05.007',
        tz: '2026-07-02 03:04:05 Europe/Skopje CEST',
        f: 1.5,
        m: 2.75,
        bits: '0xcafe',
        tags: "{'a', 'b', NULL}",
        e: 'green',
        o: 'OID:@897|1|0',
        nothing: null,
      },
    ]);
    assert.deepEqual(result.fields.map((f) => f.type).slice(0, 6), ['INTEGER', 'SMALLINT', 'BIGINT', 'BIGINT', 'NUMERIC', 'VARCHAR']);
    assert.equal(result.fields.find((f) => f.name === 'tags').type, 'SET');
  });
});

test('CLOB values come back as text and BLOB values as hex through READ_LOB', async () => {
  const columns = [column('c', U.CLOB), column('b', U.BLOB)];
  await withFake(
    () => ({ columns, rows: [[val.lob(9, 'file:clob1'), val.lob(2, 'file:blob1')]] }),
    { lobs: { 'file:clob1': 'long text', 'file:blob1': '\u0001\u0002' } },
    async (fake) => {
      const result = await query(fake.conn(), 'SELECT c, b FROM t', {});
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data, [{ c: 'long text', b: '0x0102' }]);
      const reads = fake.requests.filter((r) => r.fc === FC.READ_LOB);
      assert.equal(reads.length, 2);
      assert.equal(reads[0].args[2].readInt32BE(0), 9);
    },
  );
});

test('rows after the first batch come with FETCH until the server is done', async () => {
  const rows = Array.from({ length: 250 }, (_, i) => [val.int(i + 1)]);
  await withFake(() => ({ columns: [column('n', U.INT)], rows, firstBatch: 100 }), {}, async (fake) => {
    const result = await query(fake.conn(), 'SELECT n FROM big', {});
    assert.equal(result.success, true, result.error);
    assert.equal(result.data.length, 250);
    assert.equal(result.data[249].n, 250);
    const fetches = fake.requests.filter((r) => r.fc === FC.FETCH);
    assert.equal(fetches[0].start, 101);
    assert.ok(fetches.length >= 1);
  });
});

test(`a result stops at ${MAX_ROWS} rows`, async () => {
  const rows = Array.from({ length: MAX_ROWS + 50 }, (_, i) => [val.int(i)]);
  await withFake(() => ({ columns: [column('n', U.INT)], rows, firstBatch: 1000 }), {}, async (fake) => {
    const result = await query(fake.conn(), 'SELECT n FROM huge', {});
    assert.equal(result.data.length, MAX_ROWS);
    assert.equal(result.rowCount, MAX_ROWS);
  });
});

test('a notebook cell is unwrapped: it runs as written and is cut to the cap', async () => {
  const rows = Array.from({ length: 30 }, (_, i) => [val.int(i)]);
  await withFake(() => ({ columns: [column('n', U.INT)], rows, firstBatch: 5 }), {}, async (fake) => {
    const result = await query(fake.conn(), 'SELECT * FROM (\nSELECT n FROM t ORDER BY n DESC;\n) AS rs_result LIMIT 12', {});
    assert.equal(result.data.length, 12);
    assert.deepEqual(fake.sqls(), ['SELECT n FROM t ORDER BY n DESC']);
    assert.ok(fake.requests.filter((r) => r.fc === FC.FETCH).every((r) => r.start + r.count - 1 <= 12));
  });
});

test('several statements run in turn on one connection; the grid shows the last; DML shows rows changed', async () => {
  await withFake(
    ({ sql }) => (/^SELECT/.test(sql) ? { columns: [column('x', U.STRING)], rows: [[val.str('a;b')]] } : { changed: 3 }),
    {},
    async (fake) => {
      const result = await query(fake.conn(), "UPDATE t SET x = 'a;b'; SELECT x FROM t;", {});
      assert.deepEqual(result.data, [{ x: 'a;b' }]);
      assert.deepEqual(fake.sqls(), ["UPDATE t SET x = 'a;b'", 'SELECT x FROM t']);
      assert.equal(fake.opened.length, 1);
      const dml = await query(fake.conn(), 'DELETE FROM t WHERE 1 = 1', {});
      assert.deepEqual(dml, { success: true, data: [], fields: [], rowCount: 3 });
    },
  );
});

test('splitStatements keeps strings, quoted names, brackets and comments whole', () => {
  assert.deepEqual(splitStatements("SELECT 'a;b' FROM [x;y]; -- c;\nSELECT \"q;\" /* ; */ FROM t; // x;\n"), [
    "SELECT 'a;b' FROM [x;y]",
    '-- c;\nSELECT "q;" /* ; */ FROM t',
  ]);
  assert.deepEqual(splitStatements("SELECT 'it\\'s; ok' FROM db_root"), ["SELECT 'it\\'s; ok' FROM db_root"]);
  assert.deepEqual(splitStatements(' ;; -- only a comment\n'), []);
});

test('studioPaging recognises only the exact notebook wrapper', () => {
  assert.deepEqual(studioPaging('SELECT * FROM (\nSHOW TABLES\n) AS rs_result LIMIT 500'), { sql: 'SHOW TABLES', cap: 500 });
  assert.deepEqual(studioPaging('SELECT * FROM t LIMIT 5'), { sql: 'SELECT * FROM t LIMIT 5', cap: null });
});

test('a SQL error shows the server message and the CUBRID error code', async () => {
  await withFake(() => ({ error: { code: -493, message: 'Syntax: Unknown class "dba.nosuch". select * from [dba.nosuch]' } }), {}, async (fake) => {
    const result = await query(fake.conn(), 'SELECT * FROM nosuch', {});
    assert.equal(result.success, false);
    assert.equal(result.error, 'Syntax: Unknown class "dba.nosuch". select * from [dba.nosuch] (CUBRID error -493)');
  });
});

test('the query timeout goes with EXECUTE in milliseconds, and its interruption gets a hint', async () => {
  await withFake(() => ({ columns: [column('n', U.INT)], rows: [[val.int(1)]] }), {}, async (fake) => {
    await query(fake.conn({ queryTimeout: 3 }), 'SELECT n FROM t', {});
    assert.equal(fake.requests.find((r) => r.fc === FC.EXECUTE).timeout, 3000);
  });
  assert.match(messageOf(Object.assign(new Error('Has been interrupted.'), { cubridCode: -4 }), { queryTimeout: 2 }), /query timeout \(2 s\) ended it/);
});

test('network errors read as something to check', () => {
  const conn = { host: 'db', port: 33000 };
  assert.match(messageOf(Object.assign(new Error('x'), { code: 'ECONNREFUSED', address: 'db', port: 33000 }), conn), /Nothing answers at db:33000[\s\S]*cubrid broker start/);
  assert.match(messageOf(Object.assign(new Error('x'), { code: 'ENOTFOUND', hostname: 'nope' }), conn), /host nope was not found/);
  assert.match(messageOf(Object.assign(new Error('x'), { code: 'ETIMEDOUT' }), conn), /within 30 seconds/);
  assert.match(messageOf(Object.assign(new Error('x'), { code: 'ECLOSED' }), conn), /closed the connection/);
});

test('Test Connection reports a closed port in words', async () => {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  await assert.rejects(testConnection({ host: '127.0.0.1', port, database: 'demodb' }), /Nothing answers at 127\.0\.0\.1/);
});

test('Stop answers at once and asks the broker to cancel the CAS process of the connection', async () => {
  await withFake(() => ({ columns: [column('n', U.INT)], hang: true }), { pid: 777 }, async (fake) => {
    let cancel = null;
    const started = Date.now();
    const running = query(fake.conn(), 'SELECT COUNT(*) FROM a, b, c', { onCancelable: (fn) => (cancel = fn) });
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(typeof cancel, 'function');
    const stopping = cancel();
    assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
    await stopping;
    assert.ok(Date.now() - started < 3000);
    assert.equal(fake.cancels.length, 1);
    const sent = fake.cancels[0];
    assert.equal(sent.subarray(0, 2).toString(), 'X1');
    assert.deepEqual([...sent.subarray(2, 6)], [0x47, 0x80, 0, 0]);
    assert.equal(sent.readInt32BE(6), 777);
  });
});

test('Stop before the connection is made answers Query cancelled', async () => {
  await withFake(() => ({ columns: [column('n', U.INT)], rows: [[val.int(1)]] }), {}, async (fake) => {
    const running = query(fake.conn(), 'SELECT 1 FROM db_root', { onCancelable: (fn) => fn() });
    assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  });
});

test('values of CALL results carry their own type byte', () => {
  const body = new Out().int(1).int(1).raw(Buffer.alloc(8)).raw(val.typed(U.INT, val.int(5))).get();
  const rows = readTuples(new Reader(body), [{ name: 'r', type: U.NULL, charset: null }], STMT.CALL);
  assert.deepEqual(rows, [[5]]);
});

test('a binary-charset string shows as hex; unknown types are skipped by their size', () => {
  const body = new Out().int(1).int(1).raw(Buffer.alloc(8)).raw(val.str('\u0001\u0002')).raw(new Out().int(3).raw([9, 9, 9]).get()).raw(val.int(4)).get();
  const rows = readTuples(
    new Reader(body),
    [
      { name: 'b', type: U.STRING, charset: 2 },
      { name: 'x', type: 99, charset: null },
      { name: 'i', type: U.INT, charset: null },
    ],
    STMT.SELECT,
  );
  assert.deepEqual(rows, [['0x0102', '(CUBRID type 99, 3 bytes)', 4]]);
});

// The catalog of a small database, as the stand-in answers it.
const catalogScript = (seen) => ({ sql }) => {
  seen.push(sql);
  const S = U.STRING;
  if (/FROM db_class c WHERE/.test(sql)) {
    return {
      columns: [column('class_name', S), column('owner_name', S), column('class_type', S)],
      rows: [
        [val.str('lines'), val.str('DBA'), val.str('CLASS')],
        [val.str('orders'), val.str('DBA'), val.str('CLASS')],
        [val.str('v_orders'), val.str('SALES'), val.str('VCLASS')],
      ],
    };
  }
  if (/FROM db_attribute a/.test(sql)) {
    const a = (t, o, n, type, prec, scale, order, nullable) => [val.str(t), val.str(o), val.str(n), val.str(type), val.int(prec), val.int(scale), val.int(order), val.str(nullable), val.null()];
    return {
      columns: ['class_name', 'owner_name', 'attr_name', 'data_type', 'prec', 'scale', 'def_order', 'is_nullable', 'default_value'].map((n) =>
        column(n, ['prec', 'scale', 'def_order'].includes(n) ? U.INT : S),
      ),
      rows: [
        a('orders', 'DBA', 'tags', 'SET', 0, 0, 3, 'YES'),
        a('orders', 'DBA', 'id', 'BIGINT', 19, 0, 0, 'NO'),
        a('orders', 'DBA', 'cust', 'STRING', 40, 0, 1, 'NO'),
        a('orders', 'DBA', 'amount', 'NUMERIC', 10, 2, 2, 'YES'),
        a('lines', 'DBA', 'order_id', 'BIGINT', 19, 0, 0, 'NO'),
        a('lines', 'DBA', 'item', 'STRING', 1073741823, 0, 1, 'YES'),
        a('v_orders', 'SALES', 'cust', 'STRING', 40, 0, 0, 'YES'),
      ],
    };
  }
  if (/FROM db_attr_setdomain_elm/.test(sql)) {
    return {
      columns: [column('class_name', S), column('owner_name', S), column('attr_name', S), column('data_type', S)],
      rows: [[val.str('orders'), val.str('DBA'), val.str('tags'), val.str('STRING')]],
    };
  }
  if (/FROM db_index_key k, db_index i/.test(sql)) {
    const k = (t, attr, order, pk, fk, name) => [val.str(t), val.str('DBA'), val.str(attr), val.int(order), val.str(pk), val.str(fk), val.str(name)];
    return {
      columns: ['class_name', 'owner_name', 'key_attr_name', 'key_order', 'is_primary_key', 'is_foreign_key', 'index_name'].map((n) => column(n, n === 'key_order' ? U.INT : S)),
      rows: [k('orders', 'id', 0, 'YES', 'NO', 'pk_orders_id'), k('lines', 'order_id', 0, 'NO', 'YES', 'fk_lines_order')],
    };
  }
  if (/FROM db_serial/.test(sql)) {
    return { columns: [column('unique_name', S), column('class_name', S), column('attr_name', S)], rows: [[val.str('dba.orders_ai_id'), val.str('orders'), val.str('id')]] };
  }
  if (/SELECT DISTINCT class_name, owner_name FROM db_index/.test(sql)) {
    return { columns: [column('class_name', S), column('owner_name', S)], rows: [[val.str('lines'), val.str('DBA')]] };
  }
  if (/^SHOW CREATE TABLE/.test(sql)) {
    return {
      columns: [column('TABLE', S), column('CREATE TABLE', S)],
      rows: [[val.str('lines'), val.str('CREATE TABLE [lines] ([order_id] BIGINT NOT NULL, CONSTRAINT [fk_lines_order] FOREIGN KEY ([order_id]) REFERENCES [dba].[orders] ([id]) ON DELETE RESTRICT)')]],
    };
  }
  if (/FROM db_user/.test(sql)) return { columns: [column('name', S)], rows: [[val.str('DBA')], [val.str('PUBLIC')], [val.str('SALES')]] };
  return { columns: [], rows: [] };
};

test('the Data tree shows tables and views per owner, columns in order with types, keys, AUTO_INCREMENT and foreign keys', async () => {
  const seen = [];
  await withFake(catalogScript(seen), {}, async (fake) => {
    const { tables } = await extractSchema(fake.conn());
    assert.deepEqual(tables.map((t) => [t.schema, t.name, t.type]), [
      ['dba', 'lines', 'TABLE'],
      ['dba', 'orders', 'TABLE'],
      ['sales', 'v_orders', 'VIEW'],
    ]);
    const orders = tables[1];
    assert.deepEqual(orders.columns.map((c) => [c.name, c.typeName]), [
      ['id', 'BIGINT'],
      ['cust', 'VARCHAR(40)'],
      ['amount', 'NUMERIC(10,2)'],
      ['tags', 'SET OF VARCHAR'],
    ]);
    assert.equal(orders.columns[0].primaryKey, true);
    assert.equal(orders.columns[0].autoincrement, true);
    assert.equal(orders.columns[0].nullable, false);
    assert.equal(orders.columns[2].precision, 10);
    const lines = tables[0];
    assert.equal(lines.columns[1].typeName, 'STRING');
    assert.deepEqual(lines.columns[0].foreignKeys, [{ name: 'fk_lines_order', schema: 'dba', tableName: 'orders', columnName: 'id', keySeq: 1 }]);
    // Partitions are left out of the tables.
    assert.ok(seen[0].includes('db_partition'));
  });
});

test('the owners field limits the Data tree; the picker lists the users in lower case', async () => {
  const seen = [];
  await withFake(catalogScript(seen), {}, async (fake) => {
    await extractSchema(fake.conn({ owners: 'DBA, sales' }));
    assert.match(seen[0], /AND LOWER\(c\.owner_name\) IN \('dba', 'sales'\)/);
    assert.deepEqual(await listOwners(fake.conn()), ['dba', 'public', 'sales']);
  });
});

test('typeLabel and parseForeignKeys', () => {
  assert.equal(typeLabel({ data_type: 'VARBIT', prec: 32 }), 'BIT VARYING(32)');
  assert.equal(typeLabel({ data_type: 'VARNCHAR', prec: 10 }), 'NCHAR VARYING(10)');
  assert.equal(typeLabel({ data_type: 'CHAR', prec: 3 }), 'CHAR(3)');
  assert.equal(typeLabel({ data_type: 'SHORT' }), 'SMALLINT');
  assert.equal(typeLabel({ data_type: 'SEQUENCE', element: 'INTEGER' }), 'LIST OF INTEGER');
  assert.deepEqual(parseForeignKeys('CONSTRAINT [fk_a] FOREIGN KEY ([x], [y]) REFERENCES [sales].[t] ([a], [b]), CONSTRAINT fk2 FOREIGN KEY (z) REFERENCES u (id)'), [
    { name: 'fk_a', owner: 'sales', table: 't', columns: ['a', 'b'] },
    { name: 'fk2', owner: null, table: 'u', columns: ['id'] },
  ]);
});

test('toTable names empty and repeated columns', () => {
  const { fields, data } = toTable([{ name: 'a', type: U.INT }, { name: 'a', type: U.INT }, { name: '', type: U.STRING }], [[1, 2, 'x']]);
  assert.deepEqual(fields, [{ name: 'a', type: 'INTEGER' }, { name: 'a_2', type: 'INTEGER' }, { name: 'column3', type: 'VARCHAR' }]);
  assert.deepEqual(data, [{ a: 1, a_2: 2, column3: 'x' }]);
});

test('sameTarget, nameHint and agentHint', () => {
  assert.equal(sameTarget({ host: 'DB', database: 'demodb' }, { host: 'db', port: 33000, database: 'DemoDB' }), true);
  assert.equal(sameTarget({ host: 'db', database: 'a' }, { host: 'db', database: 'b' }), false);
  assert.equal(nameHint({ host: 'db.example.com', database: 'demodb' }), 'demodb');
  const hint = agentHint({ username: 'studio' });
  assert.match(hint, /CUBRID SQL/);
  assert.match(hint, /signed-in user \(studio\)/);
  assert.match(hint, /FROM db_root/);
  assert.equal(descriptor.type, 'cubrid');
});
