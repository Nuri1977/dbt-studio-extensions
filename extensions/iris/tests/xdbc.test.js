// The xDBC client (xdbc.js): the $LIST encoding, message framing, the login
// scrambling, and a whole conversation with a stand-in superserver on a
// local TCP port (handshake, sign-in, a query fetched in two blocks, an
// update, an error, a stream).
const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');

const xdbc = require('../xdbc.js');
const { encodeItem, ListReader, decimalText, scramble, message, isQuery, leadingKeyword, ITEM, HEADER_SIZE } = xdbc;

const roundTrip = (value) => new ListReader(encodeItem(value)).next();

test('$LIST items: strings, numbers, null and doubles round-trip', () => {
  assert.equal(roundTrip('hello'), 'hello');
  assert.equal(roundTrip('žluťoučký'), 'žluťoučký'); // UTF-16 item
  assert.equal(roundTrip('café'), 'café'); // Latin-1 item
  assert.equal(roundTrip(''), '');
  assert.equal(roundTrip(null), null);
  assert.deepEqual([...encodeItem(null)], [2, ITEM.ASCII]);
  assert.deepEqual([...encodeItem('')], [3, ITEM.ASCII, 0]);
  for (const n of [0, 1, 255, 256, 65535, 1972, -1, -2, -256, -257, 2 ** 40, -(2 ** 40), Number.MAX_SAFE_INTEGER]) {
    assert.equal(roundTrip(n), n, String(n));
  }
  assert.deepEqual([...encodeItem(0)], [2, ITEM.POSINT]);
  assert.deepEqual([...encodeItem(-1)], [2, ITEM.NEGINT]);
  assert.equal(roundTrip(9007199254740993n), '9007199254740993'); // beyond 2^53 stays exact, as text
  assert.equal(roundTrip(-9007199254740993n), '-9007199254740993');
  assert.equal(roundTrip(1.5), 1.5);
  assert.equal(roundTrip(-0.1), -0.1);
  assert.equal(roundTrip(true), 1);
  assert.deepEqual([...roundTrip(Buffer.from([1, 2, 3]))].length, 3);
});

test('$LIST items: long items use the 3- and 7-byte length forms', () => {
  const mid = 'x'.repeat(300);
  const midItem = encodeItem(mid);
  assert.equal(midItem[0], 0);
  assert.equal(new ListReader(midItem).next(), mid);
  const big = 'y'.repeat(70000);
  const bigItem = encodeItem(big);
  assert.deepEqual([...bigItem.subarray(0, 3)], [0, 0, 0]);
  assert.equal(new ListReader(bigItem).next(), big);
  // Several items in a row.
  const reader = new ListReader(Buffer.concat([encodeItem(1), encodeItem(mid), encodeItem(null), encodeItem('z')]));
  assert.deepEqual([reader.next(), reader.next(), reader.next(), reader.next()], [1, mid, null, 'z']);
  assert.equal(reader.atEnd(), true);
});

test('$LIST items: scaled numbers and compact doubles from the server', () => {
  // POSNUM: scale byte -2, digits 1250 => 12.5 (IRIS keeps numbers canonical)
  const pos = Buffer.from([5, ITEM.POSNUM, 0xfe, 0xe2, 0x04]);
  assert.deepEqual(new ListReader(pos).next(), { decimal: '12.5' });
  // NEGNUM: scale -2, digits -125 => -1.25
  const neg = Buffer.from([4, ITEM.NEGNUM, 0xfe, 0x83]);
  assert.deepEqual(new ListReader(neg).next(), { decimal: '-1.25' });
  // A compact single (float 1.5 = 0x3FC00000: the zero low bytes are left out)
  assert.equal(new ListReader(Buffer.from([4, ITEM.DOUBLE, 0xc0, 0x3f])).next(), 1.5);
  assert.equal(decimalText(5n, 3), '5000');
  assert.equal(decimalText(5n, -3), '0.005');
  assert.equal(decimalText(-12345n, -2), '-123.45');
  assert.equal(decimalText(0n, -2), '0');
  // A placeholder and an undefined item read as null.
  assert.equal(new ListReader(Buffer.from([2, ITEM.PLACEHOLDER])).next(), null);
  assert.equal(new ListReader(Buffer.from([1])).next(), null);
});

test('the login scrambling matches the drivers', () => {
  const codes = (text) => [...scramble(text)].map((c) => c.charCodeAt(0));
  assert.deepEqual(codes('SYS'), [158, 255, 222]);
  assert.deepEqual(codes('_SYSTEM'), [93, 124, 190, 254, 64, 63, 223]);
  assert.deepEqual(codes('pässwörd'), [120, 218, 106, 122, 27, 59, 41, 219]);
  assert.equal(scramble(''), null);
});

test('message header: body length, message id, statement id, function code', () => {
  const m = message('DQ', 7, 3, [encodeItem(1)]);
  assert.equal(m.length, HEADER_SIZE + 3);
  assert.equal(m.readUInt32LE(0), 3);
  assert.equal(m.readUInt32LE(4), 7);
  assert.equal(m.readUInt32LE(8), 3);
  assert.equal(m.toString('latin1', 12, 14), 'DQ');
});

test('queries and updates are told apart by the first keyword', () => {
  assert.equal(isQuery('SELECT 1'), true);
  assert.equal(isQuery('  -- note\n/* c */ with x as (select 1) select * from x'), true);
  assert.equal(isQuery('(SELECT 1) UNION (SELECT 2)'), true);
  assert.equal(isQuery('INSERT INTO t VALUES (1)'), false);
  assert.equal(isQuery('CREATE TABLE t (a INT)'), false);
  assert.equal(leadingKeyword('/* x */ update t set a = 1'), 'UPDATE');
});

// ------------------------------------------------ a stand-in superserver

const reply = (messageId, statementId, code, items, { more = false } = {}) => {
  const body = Buffer.concat(items.map((item) => (Buffer.isBuffer(item) && item.raw ? item : encodeItem(item))));
  const header = Buffer.alloc(HEADER_SIZE);
  header.writeUInt32LE(body.length, 0);
  header.writeUInt32LE(messageId, 4);
  header.writeUInt32LE((statementId | (more ? 0x80000000 : 0)) >>> 0, 8);
  header.writeUInt16LE(code, 12);
  return Buffer.concat([header, body]);
};
const raw = (bytes) => Object.assign(Buffer.from(bytes), { raw: true });
const column = (name, type, precision = 10, scale = 0) => [name, type, precision, scale, 1, name, 't', 'demo', null, ''];

const fakeServer = (handlers) =>
  new Promise((resolve) => {
    const seen = [];
    const server = net.createServer((socket) => {
      let pending = Buffer.alloc(0);
      socket.on('data', (data) => {
        pending = Buffer.concat([pending, data]);
        while (pending.length >= HEADER_SIZE) {
          const length = pending.readUInt32LE(0);
          if (pending.length < HEADER_SIZE + length) break;
          const header = pending.subarray(0, HEADER_SIZE);
          const body = pending.subarray(HEADER_SIZE, HEADER_SIZE + length);
          pending = pending.subarray(HEADER_SIZE + length);
          const code = header.toString('latin1', 12, 14);
          const id = header.readUInt32LE(4);
          const statementId = header.readUInt32LE(8);
          seen.push({ code, id, statementId, body: Buffer.from(body) });
          const handler = handlers[code];
          if (handler) handler({ socket, id, statementId, body, send: (buffer) => socket.write(buffer) });
        }
      });
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, seen }));
  });

const standardHandlers = (extra = {}) => ({
  HS: ({ id, send }) => {
    const protocol = Buffer.alloc(4);
    protocol.writeUInt16LE(69, 0);
    protocol.writeUInt16LE(1, 2); // unicode server
    send(reply(id, 0, 0, [raw(protocol), 'Unicode']));
  },
  CN: ({ id, body, send }) => {
    const reader = new ListReader(body);
    const namespace = reader.next();
    const user = reader.next();
    const password = reader.next();
    if (namespace !== 'USER' || user !== scramble('_SYSTEM') || password !== scramble('SYS')) {
      send(reply(id, 0, 417, ['Access Denied']));
      return;
    }
    send(reply(id, 0, 0, ['InterSystems IRIS Version 2026.1.0.234 xDBC Protocol Version 69|/usr/irissys', 1, 0, 1, 4242, 0, 0]));
  },
  ...extra,
});

test('a whole conversation: sign-in, a query in two blocks, an update, an error, a stream', async () => {
  const { server, port, seen } = await fakeServer(
    standardHandlers({
      DQ: ({ id, statementId, body, send }) => {
        const reader = new ListReader(body);
        reader.next();
        const sql = reader.next();
        if (/nope/.test(sql)) {
          send(reply(id, statementId, 65506, [])); // SQLCODE -30 as uint16
          return;
        }
        // metadata, then the first block of rows (code 0: more to fetch)
        send(reply(id, statementId, 0, [2, ...column('id', -5), ...column('name', 12, 40), 0, 0]));
        send(reply(id, statementId, 0, [1, 'ada', 9007199254740993n, null], { more: true }));
        send(reply(id, statementId, 0, [3, 'bob']));
      },
      FD: ({ id, statementId, send }) => send(reply(id, statementId, 100, [4, 'cy'])),
      DU: ({ id, statementId, send }) => send(reply(id, statementId, 0, [0, 1, 3])),
      OE: ({ id, send }) => send(reply(id, 0, 0, ["[SQLCODE: <-30>:<Table or view not found>]\r\n[%msg: < Table 'SQLUSER.NOPE' not found>]"])),
      JS: ({ id, statementId, send }) => send(reply(id, statementId, 0, [raw(Buffer.from('stream text', 'utf8'))])),
      DC: ({ socket }) => socket.end(),
    }),
  );
  try {
    const c = await xdbc.connect({ host: '127.0.0.1', port, namespace: 'USER', user: '_SYSTEM', password: 'SYS' });
    assert.equal(c.jobNumber, 4242);
    assert.equal(c.protocol, 69);
    assert.match(c.serverVersion, /2026\.1/);

    const result = await c.execute('SELECT id, name FROM demo.t', { maxRows: 50 });
    assert.deepEqual(result.columns.map((col) => [col.name, col.typeName]), [['id', 'BIGINT'], ['name', 'VARCHAR']]);
    assert.deepEqual(result.rows, [[1, 'ada'], ['9007199254740993', null], [3, 'bob'], [4, 'cy']]);
    const dq = seen.find((m) => m.code === 'DQ');
    const fields = new ListReader(dq.body);
    assert.deepEqual([fields.next(), fields.next(), fields.next(), fields.next(), fields.next(), fields.next(), fields.next()], [1, 'SELECT id, name FROM demo.t', 0, 1, 0, 0, 50]);
    assert.equal(seen.find((m) => m.code === 'FD').statementId, dq.statementId);

    assert.deepEqual(await c.execute('UPDATE demo.t SET a = 1'), { rowCount: 3 });

    await assert.rejects(c.execute('SELECT * FROM nope'), (error) => error.sqlcode === -30 && /NOPE/.test(error.message));
    // The connection still works after an error.
    assert.equal((await c.readStream('handle', 100)).toString('utf8'), 'stream text');

    // Message ids are odd and grow by two.
    const ids = seen.filter((m) => m.code !== 'DC').map((m) => m.id);
    ids.forEach((id, index) => assert.equal(id, 1 + 2 * index));
    await c.close();
  } finally {
    server.close();
  }
});

test('a wrong password ends in the server\'s text; a silent port in ENOXDBC', async () => {
  const { server, port } = await fakeServer(standardHandlers());
  const silent = net.createServer(() => {});
  await new Promise((resolve) => silent.listen(0, '127.0.0.1', resolve));
  try {
    await assert.rejects(
      xdbc.connect({ host: '127.0.0.1', port, namespace: 'USER', user: '_SYSTEM', password: 'wrong' }),
      /Access Denied/,
    );
    await assert.rejects(
      xdbc.connect({ host: '127.0.0.1', port: silent.address().port, namespace: 'USER', user: 'u', password: 'p', handshakeTimeoutMs: 200 }),
      (error) => error.code === 'ENOXDBC',
    );
  } finally {
    server.close();
    silent.close();
  }
});
