// The main half against a stand-in MonetDB server on a local socket that
// speaks MAPI: blocks, the challenge-response sign-in (with monetdbd's
// proxy round and a redirect), handshake options, client info, the query
// command and its answers, Xexport paging, errors, Stop, the Data tree and
// the schema picker.
const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const crypto = require('node:crypto');

const extension = require('../main.js');
const {
  descriptor,
  validate,
  test: testConnection,
  query,
  extractSchema,
  listSchemas,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  studioPaging,
  isEmptySql,
  toTable,
  typeLabel,
  gridType,
  parseRow,
  unescape,
  MAX_ROWS,
} = extension.internals;

// ------------------------------------------------- building answers

// An &1 answer: names, MonetDB types and rows of cells as the server
// writes them ("quoted", NULL, 12.50...).
const table = (names, types, rows, { id = 0, total = rows.length, here = rows.length, sizes = names.map(() => '9 0') } = {}) =>
  [
    `&1 ${id} ${total} ${names.length} ${here} 1 100 10 5`,
    `% ${names.map(() => 'sys.t').join(',\t')} # table_name`,
    `% ${names.join(',\t')} # name`,
    `% ${types.join(',\t')} # type`,
    `% ${names.map(() => '1').join(',\t')} # length`,
    `% ${sizes.join(',\t')} # typesizes`,
    ...rows.slice(0, here).map((row) => `[ ${row.join(',\t')}\t]`),
    '',
  ].join('\n');
const quote = (text) => `"${String(text).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\t/g, '\\t')}"`;

// ------------------------------------------------- the stand-in server

const CHALLENGE_FULL = 'RIPEMD160,SHA512,SHA384,SHA256,SHA224,SHA1:LIT:SHA512:sql=6:BINARY=1:OOBINTR=1:CLIENTINFO:';

class FakeMonet {
  // script({ sql, client }) answers an SQL command with the text of the
  // answer (or { hang: true }); exports({ id, offset, count }) answers an
  // Xexport.
  constructor(script = () => '', options = {}) {
    this.script = script;
    this.options = { password: 'secret', proxy: true, challenge: CHALLENGE_FULL, blockSize: 8190, ...options };
    this.logins = [];
    this.commands = [];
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
    return { type: 'monetdb', name: 'local', host: '127.0.0.1', port: this.port, database: 'demo', username: 'monetdb', password: 'secret', ...extra };
  }

  send(socket, text) {
    const bytes = Buffer.from(text, 'utf8');
    const size = this.options.blockSize;
    for (let at = 0; ; at += size) {
      const piece = bytes.subarray(at, at + size);
      const last = at + size >= bytes.length;
      const header = Buffer.alloc(2);
      header.writeUInt16LE((piece.length << 1) | (last ? 1 : 0));
      socket.write(Buffer.concat([header, piece]));
      if (last) break;
    }
  }

  serve(socket) {
    this.sockets.add(socket);
    socket.on('close', () => this.sockets.delete(socket));
    socket.on('error', () => {});
    const client = { socket, round: 0, salt: crypto.randomBytes(6).toString('hex'), loggedIn: false, info: null };
    if (this.options.raw) {
      this.send(socket, this.options.raw);
      return;
    }
    const challenge = () => {
      const proxyRound = this.options.proxy && client.round === 0;
      const tail = proxyRound ? 'RIPEMD160,SHA512,SHA384,SHA256,SHA224,SHA1:LIT:SHA512:' : this.options.challenge;
      this.send(socket, `${client.salt}:${proxyRound ? 'merovingian' : 'mserver'}:${this.options.protocol || 9}:${tail}`);
    };
    challenge();
    let buffer = Buffer.alloc(0);
    let parts = [];
    socket.on('data', async (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length >= 2) {
        const header = buffer.readUInt16LE(0);
        const size = header >> 1;
        if (buffer.length < 2 + size) return;
        parts.push(buffer.subarray(2, 2 + size));
        buffer = buffer.subarray(2 + size);
        if (!(header & 1)) continue;
        const message = Buffer.concat(parts).toString('utf8');
        parts = [];
        if (!client.loggedIn) this.login(client, message, challenge);
        else await this.command(client, message);
      }
    });
  }

  login(client, message, challenge) {
    const [endian, user, hash, language, database, filetrans, options] = message.replace(/\n$/, '').split(':');
    this.logins.push({ endian, user, hash, language, database, filetrans, options, raw: message });
    if (this.options.proxy && client.round === 0) {
      client.round = 1;
      this.send(client.socket, `^mapi:merovingian://proxy?database=${database}\n`);
      challenge();
      return;
    }
    if (this.options.redirect && !client.redirected) {
      this.send(client.socket, `^mapi:${this.options.redirect()}\n`);
      return;
    }
    if (this.options.loginError) {
      this.send(client.socket, `!${this.options.loginError}\n`);
      return;
    }
    const algorithm = /^\{(\w+)\}/.exec(hash)[1].toLowerCase();
    const password = crypto.createHash('sha512').update(this.options.password).digest('hex');
    const expected = `{${algorithm.toUpperCase()}}${crypto.createHash(algorithm).update(password + client.salt).digest('hex')}`;
    if (hash !== expected) {
      this.send(client.socket, `!InvalidCredentialsException:checkCredentials:invalid credentials for user '${user}'\n\n`);
      return;
    }
    client.loggedIn = true;
    client.database = database;
    this.send(client.socket, '');
  }

  async command(client, message) {
    const entry = { client, message };
    this.commands.push(entry);
    if (message.startsWith('Xclientinfo ')) {
      client.info = Object.fromEntries(message.slice(12).split('\n').filter(Boolean).map((line) => line.split('=')));
      this.send(client.socket, '');
      return;
    }
    if (message.startsWith('Xexport ')) {
      const [, id, offset, count] = message.split(' ').map(Number);
      entry.export = { id, offset, count };
      this.send(client.socket, (this.options.exports || (() => ''))({ id, offset, count }));
      return;
    }
    if (message.startsWith('X')) {
      this.send(client.socket, '');
      return;
    }
    const sql = message.slice(1).replace(/\n;$/, '');
    entry.sql = sql;
    if (/^CALL sys\.setquerytimeout|^SET SCHEMA/.test(sql)) {
      this.send(client.socket, '');
      return;
    }
    if (sql === 'SELECT 1') {
      this.send(client.socket, table(['%2'], ['tinyint'], [['1']]));
      return;
    }
    const answer = await this.script({ sql, client });
    if (answer && answer.hang) return;
    this.send(client.socket, answer || '');
  }

  sqls() {
    return this.commands.filter((c) => c.sql !== undefined).map((c) => c.sql);
  }
}

const withFake = async (script, options, fn) => {
  const fake = await new FakeMonet(script, options).listen();
  try {
    return await fn(fake);
  } finally {
    await fake.close();
  }
};

// ----------------------------------------------------------------- tests

test('activate registers the connection type, no dbt profile, and the schema picker', () => {
  const registered = [];
  const channels = [];
  extension.activate({
    connections: { register: (d) => registered.push(d) },
    ipc: { handle: (channel) => channels.push(channel) },
    log: { info() {} },
  });
  assert.equal(registered.length, 1);
  assert.equal(registered[0].descriptor.type, 'monetdb');
  assert.equal(registered[0].descriptor.displayName, 'MonetDB');
  assert.deepEqual(registered[0].descriptor.capabilities, { dbt: false });
  assert.deepEqual(registered[0].descriptor.sql.rules, { quote: 'double', folding: 'lower', limit: 'limit' });
  assert.deepEqual(registered[0].integrations, {});
  assert.deepEqual(channels, ['monetdb:list-schemas']);
});

test('validate checks the host, port, database and query timeout', async () => {
  await assert.rejects(validate({ database: 'd' }), /Host is required/);
  await assert.rejects(validate({ host: 'h', port: 0.5, database: 'd' }), /Port must be/);
  await assert.rejects(validate({ host: 'h' }), /Database is required/);
  await assert.rejects(validate({ host: 'h', database: 'mapi:monetdb://h/demo' }), /name only/);
  await assert.rejects(validate({ host: 'h', database: 'd', queryTimeout: 'x' }), /Query timeout/);
  await validate({ host: 'h', database: 'demo', port: '', queryTimeout: '' });
});

test('the sign-in answers the proxy round and the server challenge with salted SHA-512 and handshake options', async () => {
  await withFake(() => '', {}, async (fake) => {
    assert.equal(await testConnection(fake.conn()), true);
    assert.equal(fake.logins.length, 2);
    const [proxy, server] = fake.logins;
    assert.equal(proxy.options, '', 'no handshake options for monetdbd itself');
    assert.equal(server.endian, 'LIT');
    assert.equal(server.user, 'monetdb');
    assert.equal(server.language, 'sql');
    assert.equal(server.database, 'demo');
    assert.equal(server.filetrans, '', 'no file transfer offered');
    assert.match(server.hash, /^\{SHA512\}[0-9a-f]{128}$/);
    assert.match(server.options, /^auto_commit=1,reply_size=10,size_header=1,time_zone=-?\d+$/);
    assert.deepEqual(fake.sqls(), ['SELECT 1']);
  });
});

test('an older server without handshake options gets Xreply_size, and the strongest hash it offers', async () => {
  await withFake(() => '', { proxy: false, challenge: 'MD5,SHA1,SHA256:LIT:SHA512:' }, async (fake) => {
    assert.equal(await testConnection(fake.conn()), true);
    assert.match(fake.logins[0].hash, /^\{SHA256\}/);
    assert.equal(fake.logins[0].options, '');
    assert.ok(fake.commands.some((c) => c.message === 'Xreply_size 10'));
    assert.ok(!fake.commands.some((c) => c.message.startsWith('Xclientinfo')), 'no client info without CLIENTINFO');
  });
});

test('a redirect to another server is followed, with its database', async () => {
  await withFake(() => '', { proxy: false }, async (target) => {
    await withFake(() => '', { proxy: false, redirect: () => `monetdb://127.0.0.1:${target.port}/other` }, async (front) => {
      assert.equal(await testConnection(front.conn()), true);
      assert.equal(target.logins[0].database, 'other');
    });
  });
});

test('a wrong password, a missing database and a server that is not MonetDB say what to check', async () => {
  await withFake(() => '', {}, async (fake) => {
    await assert.rejects(testConnection(fake.conn({ password: 'nope' })), /^Error: invalid credentials for user 'monetdb'\nCheck the user and password/);
  });
  await withFake(() => '', { proxy: false, loginError: "monetdbd: no such database 'nodb', please create it first" }, async (fake) => {
    await assert.rejects(testConnection(fake.conn({ database: 'nodb' })), /no such database 'nodb'[\s\S]*monetdb create nodb/);
  });
  await withFake(() => '', { raw: 'HTTP/1.1 400 Bad Request' }, async (fake) => {
    await assert.rejects(testConnection(fake.conn()), /does not speak MonetDB's protocol/);
  });
  await withFake(() => '', { proxy: false, protocol: 8 }, async (fake) => {
    await assert.rejects(testConnection(fake.conn()), /MAPI protocol 8/);
  });
});

test('a query answers typed rows for each MonetDB type', async () => {
  const names = ['b', 'ti', 'i', 'big', 'huge', 'd', 'r', 'dbl', 'v', 'c', 'dt', 't', 'ts', 'tz', 'si', 'mi', 'u', 'j', 'ip', 'url', 'bl', 'n', 's_null'];
  const types = ['boolean', 'tinyint', 'int', 'bigint', 'hugeint', 'decimal', 'real', 'double', 'varchar', 'clob', 'date', 'time', 'timestamp', 'timestamptz', 'sec_interval', 'month_interval', 'uuid', 'json', 'inet', 'url', 'blob', 'int', 'varchar'];
  const row = [
    'true',
    '-5',
    '42',
    '9007199254740993',
    '170141183460469231731687303715884105727',
    '12.50',
    '1.5',
    '1e+300',
    quote('héllo, "world"\tnew\nline \\ end'),
    quote(''),
    '2026-01-02',
    '13:14:15.123',
    '2026-01-02 03:04:05.678000',
    '2026-01-02 01:04:05.000000+00:00',
    '90.000',
    '14',
    '8f1a2b3c-1111-2222-3333-444455556666',
    quote('{"a":[1,2]}'),
    '10.0.0.1/8',
    quote('https://x.org/a'),
    '0102FF',
    'NULL',
    quote('NULL'),
  ];
  const sizes = names.map((name) => (name === 'c' ? '0 0' : '9 0'));
  await withFake(() => table(names, types, [row], { sizes }), {}, async (fake) => {
    const result = await query(fake.conn(), 'SELECT * FROM t', {});
    assert.equal(result.success, true, result.error);
    assert.deepEqual(result.data, [
      {
        b: true,
        ti: -5,
        i: 42,
        big: '9007199254740993',
        huge: '170141183460469231731687303715884105727',
        d: '12.50',
        r: 1.5,
        dbl: 1e300,
        v: 'héllo, "world"\tnew\nline \\ end',
        c: '',
        dt: '2026-01-02',
        t: '13:14:15.123',
        ts: '2026-01-02 03:04:05.678000',
        tz: '2026-01-02 01:04:05.000000+00:00',
        si: '90.000',
        mi: '14',
        u: '8f1a2b3c-1111-2222-3333-444455556666',
        j: '{"a":[1,2]}',
        ip: '10.0.0.1/8',
        url: 'https://x.org/a',
        bl: '0x0102ff',
        n: null,
        s_null: 'NULL',
      },
    ]);
    assert.deepEqual(result.fields.slice(0, 5).map((f) => f.type), ['BOOLEAN', 'TINYINT', 'INTEGER', 'BIGINT', 'HUGEINT']);
    assert.equal(result.fields.find((f) => f.name === 'tz').type, 'TIMESTAMP WITH TIME ZONE');
    // A VARCHAR without a length is a CLOB.
    assert.equal(result.fields.find((f) => f.name === 'c').type, 'CLOB');
    assert.equal(result.fields.find((f) => f.name === 'v').type, 'VARCHAR');
  });
});

test('parseRow and unescape: separators inside strings, octal escapes, raw rows', () => {
  assert.deepEqual(parseRow('[ "a,\tb",\t"q\\"",\t"ctl\\001x",\tNULL\t]', ['varchar', 'varchar', 'varchar', 'int']), ['a,\tb', 'q"', 'ctl\u0001x', null]);
  assert.deepEqual(parseRow('[ 1\t]', ['int']), [1]);
  assert.equal(unescape('tab\\there\\\\ \\u00e9 \\x41'), 'tab\there\\ é A');
});

test('answers in many blocks and a statement longer than one block both travel whole', async () => {
  const rows = Array.from({ length: 300 }, (_, i) => [String(i), quote(`row ${i} ${'x'.repeat(20)}`)]);
  const long = `SELECT '${'y'.repeat(20000)}' AS s`;
  await withFake(({ sql }) => (sql === long ? table(['s'], ['varchar'], [[quote('y'.repeat(20000))]]) : table(['n', 's'], ['int', 'varchar'], rows)), { blockSize: 97 }, async (fake) => {
    const many = await query(fake.conn(), 'SELECT n, s FROM t', {});
    assert.equal(many.rowCount, 300);
    assert.deepEqual(many.data[299], { n: 299, s: `row 299 ${'x'.repeat(20)}` });
    const big = await query(fake.conn(), long, {});
    assert.equal(big.data[0].s.length, 20000);
    assert.equal(fake.sqls().at(-1), long);
  });
});

test('rows after the first answer come with Xexport until the result is read', async () => {
  const all = Array.from({ length: 2500 }, (_, i) => [String(i + 1)]);
  const exports = ({ id, offset, count }) => {
    const rows = all.slice(offset, offset + count);
    return [`&6 ${id} 1 ${rows.length} ${offset}`, ...rows.map((r) => `[ ${r[0]}\t]`), ''].join('\n');
  };
  await withFake(() => table(['n'], ['int'], all, { id: 7, here: 1000 }), { exports }, async (fake) => {
    const result = await query(fake.conn(), 'SELECT n FROM big', {});
    assert.equal(result.success, true, result.error);
    assert.equal(result.rowCount, 2500);
    assert.deepEqual(result.data[2499], { n: 2500 });
    assert.deepEqual(fake.commands.filter((c) => c.export).map((c) => c.export), [
      { id: 7, offset: 1000, count: 1000 },
      { id: 7, offset: 2000, count: 1000 },
    ]);
  });
});

test(`a result stops at ${MAX_ROWS} rows`, async () => {
  const exports = ({ id, offset, count }) => [`&6 ${id} 1 ${count} ${offset}`, ...Array.from({ length: count }, (_, i) => `[ ${offset + i}\t]`), ''].join('\n');
  await withFake(() => table(['n'], ['int'], Array.from({ length: 1000 }, (_, i) => [String(i)]), { total: 50000 }), { exports }, async (fake) => {
    const result = await query(fake.conn(), 'SELECT n FROM huge', {});
    assert.equal(result.rowCount, MAX_ROWS);
    assert.equal(result.data[MAX_ROWS - 1].n, MAX_ROWS - 1);
  });
});

test('a notebook cell is unwrapped: it runs as written, with the cap as reply size and row limit', async () => {
  const rows = Array.from({ length: 12 }, (_, i) => [String(30 - i)]);
  await withFake(() => table(['n'], ['int'], rows, { total: 30 }), {}, async (fake) => {
    const result = await query(fake.conn(), 'SELECT * FROM (\nSELECT n FROM t ORDER BY n DESC;\n) AS rs_result LIMIT 12', {});
    assert.equal(result.rowCount, 12);
    assert.equal(result.data[0].n, 30);
    assert.deepEqual(fake.sqls(), ['SELECT n FROM t ORDER BY n DESC']);
    assert.match(fake.logins[1].options, /reply_size=12,/);
    assert.ok(!fake.commands.some((c) => c.export), 'no rows past the cap');
  });
});

test('several statements go to the server as one command; the grid shows the last answer', async () => {
  await withFake(
    ({ sql }) =>
      /SELECT/.test(sql) ? ['&3 10 2', '&2 3 -1 4 5', table(['x'], ['varchar'], [[quote('a;b')]])].join('\n') : ['&3 10 2', '&2 3 -1 4 5', ''].join('\n'),
    {},
    async (fake) => {
      const result = await query(fake.conn(), "CREATE TABLE t (x VARCHAR(9)); INSERT INTO t VALUES ('a;b'), ('c'), ('d'); SELECT x FROM t LIMIT 1;", {});
      assert.deepEqual(result.data, [{ x: 'a;b' }]);
      assert.equal(fake.sqls().length, 1);
      const dml = await query(fake.conn(), 'CREATE TABLE u (i INT); UPDATE t SET x = x', {});
      assert.deepEqual(dml, { success: true, data: [], fields: [], rowCount: 3 });
    },
  );
});

test('a SQL error shows the server message and its SQLSTATE', async () => {
  await withFake(({ sql }) => (sql === 'SELEC 1' ? '!42000!syntax error, unexpected IDENT in: "selec"\n' : '!Query with tag 19 received stop signal\n'), {}, async (fake) => {
    const bad = await query(fake.conn(), 'SELEC 1', {});
    assert.deepEqual(bad, { success: false, error: 'syntax error, unexpected IDENT in: "selec" (SQLSTATE 42000)' });
    const stopped = await query(fake.conn(), 'SELECT 2', {});
    assert.equal(stopped.error, 'Query with tag 19 received stop signal');
  });
});

test('the query timeout, the schema and the client info are set after the sign-in', async () => {
  await withFake(() => '!HYT00!Query aborted due to timeout\n', {}, async (fake) => {
    const result = await query(fake.conn({ queryTimeout: 3, schema: 'my "s"' }), 'SELECT slow()', {});
    assert.equal(result.error, "Query aborted due to timeout (SQLSTATE HYT00)\nThis connection's query timeout (3 s) ended it.");
    assert.ok(fake.sqls().includes('CALL sys.setquerytimeout(3);\nSET SCHEMA "my ""s"""'), JSON.stringify(fake.sqls()));
    const info = fake.commands.find((c) => c.client.info).client.info;
    assert.equal(info.ApplicationName, 'Rosetta DBT Studio');
    assert.match(info.ClientRemark, /^studio-[0-9a-f]{16}$/);
    assert.equal(info.ClientPid, String(process.pid));
  });
});

test('Stop answers at once and stops the query of this session through sys.queue() and sys.stop', async () => {
  await withFake(
    ({ sql, client }) => {
      if (sql === 'SELECT spin()') return { hang: true };
      if (/FROM sys\.queue\(\)/.test(sql)) return table(['tag'], ['bigint'], [['41']]);
      if (/^CALL sys\.stop/.test(sql)) return '';
      return '';
    },
    {},
    async (fake) => {
      let cancel = null;
      const started = Date.now();
      const running = query(fake.conn(), 'SELECT spin()', { onCancelable: (fn) => (cancel = fn) });
      await new Promise((resolve) => setTimeout(resolve, 200));
      const stopping = cancel();
      assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
      await stopping;
      assert.ok(Date.now() - started < 3000);
      const remark = fake.commands.find((c) => c.client.info).client.info.ClientRemark;
      const lookup = fake.sqls().find((sql) => /sys\.queue\(\)/.test(sql));
      assert.match(lookup, new RegExp(`s\\.remark = '${remark}' AND q\\.status = 'running'`));
      assert.ok(fake.sqls().includes('CALL sys.stop(41)'));
    },
  );
});

test('Stop before the connection is made answers Query cancelled', async () => {
  await withFake(() => table(['n'], ['int'], [['1']]), {}, async (fake) => {
    assert.deepEqual(await query(fake.conn(), 'SELECT 1', { onCancelable: (fn) => fn() }), { success: false, error: 'Query cancelled' });
  });
});

test('a closed port and other network errors read as something to check', async () => {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  await assert.rejects(testConnection({ host: '127.0.0.1', port, database: 'demo' }), /Nothing answers at 127\.0\.0\.1:\d+\. Is monetdbd running/);
  assert.match(messageOf(Object.assign(new Error('x'), { code: 'ENOTFOUND', hostname: 'nope' }), {}), /host nope was not found/);
  assert.match(messageOf(Object.assign(new Error('x'), { code: 'EHANDSHAKE' }), { host: 'h' }), /did not answer the MonetDB sign-in/);
  assert.match(messageOf(new Error("database 'demo' is under maintenance"), { database: 'demo' }), /monetdb release demo/);
});

test('text without a statement runs nothing', async () => {
  assert.equal(isEmptySql(' ;\n-- note\n/* c */ ;'), true);
  assert.equal(isEmptySql('SELECT 1'), false);
  assert.deepEqual(await query({ host: '127.0.0.1', port: 1, database: 'demo' }, '-- nothing', {}), { success: true, data: [], fields: [], rowCount: 0 });
});

test('studioPaging recognises only the exact notebook wrapper', () => {
  assert.deepEqual(studioPaging('SELECT * FROM (\nSELECT 1\n) AS rs_result LIMIT 500'), { sql: 'SELECT 1', cap: 500 });
  assert.deepEqual(studioPaging('SELECT * FROM t LIMIT 5'), { sql: 'SELECT * FROM t LIMIT 5', cap: null });
});

// The catalog of a small database, as the stand-in answers it.
const catalogScript = (seen) => ({ sql }) => {
  seen.push(sql);
  if (/FROM sys\.tables t JOIN sys\.schemas s/.test(sql)) {
    return table(
      ['id', 'schema_name', 'table_name', 'type'],
      ['int', 'varchar', 'varchar', 'smallint'],
      [
        ['10', quote('sales'), quote('lines'), '0'],
        ['11', quote('sales'), quote('orders'), '0'],
        ['12', quote('sys'), quote('v_orders'), '1'],
      ],
    );
  }
  if (/FROM sys\.columns c/.test(sql)) {
    const c = (t, name, type, digits, scale, nullable, def, number) => [t, quote(name), quote(type), digits, scale, nullable, def === null ? 'NULL' : quote(def), number];
    return table(
      ['table_id', 'name', 'type', 'type_digits', 'type_scale', 'nullable', 'default_value', 'number'],
      ['int', 'varchar', 'varchar', 'int', 'int', 'boolean', 'varchar', 'int'],
      [
        c('10', 'order_id', 'int', '31', '0', 'false', null, '0'),
        c('10', 'n', 'int', '31', '0', 'false', null, '1'),
        c('11', 'id', 'int', '31', '0', 'false', 'next value for "sales"."seq_8019"', '0'),
        c('11', 'cust', 'varchar', '40', '0', 'false', null, '1'),
        c('11', 'amount', 'decimal', '10', '2', 'true', null, '2'),
        c('11', 'note', 'varchar', '0', '0', 'true', null, '3'),
        c('12', 'cust', 'varchar', '40', '0', 'true', null, '0'),
      ],
    );
  }
  if (/WHERE k\.type = 0/.test(sql)) {
    return table(['table_id', 'column_name', 'nr'], ['int', 'varchar', 'int'], [['10', quote('order_id'), '0'], ['10', quote('n'), '1'], ['11', quote('id'), '0']]);
  }
  if (/WHERE k\.type = 2/.test(sql)) {
    return table(
      ['table_id', 'key_name', 'column_name', 'nr', 'ref_schema', 'ref_table', 'ref_column'],
      ['int', 'varchar', 'varchar', 'int', 'varchar', 'varchar', 'varchar'],
      [['10', quote('fk_lines_order'), quote('order_id'), '0', quote('sales'), quote('orders'), quote('id')]],
    );
  }
  if (/FROM sys\.schemas ORDER BY/.test(sql)) {
    return table(['name', 'system'], ['varchar', 'boolean'], [[quote('sales'), 'false'], [quote('sys'), 'true'], [quote('tmp'), 'true']]);
  }
  return '';
};

test('the Data tree shows tables and views per schema with columns, types, keys, AUTO_INCREMENT and foreign keys', async () => {
  const seen = [];
  await withFake(catalogScript(seen), {}, async (fake) => {
    const { tables } = await extractSchema(fake.conn());
    assert.deepEqual(tables.map((t) => [t.schema, t.name, t.type]), [
      ['sales', 'lines', 'TABLE'],
      ['sales', 'orders', 'TABLE'],
      ['sys', 'v_orders', 'VIEW'],
    ]);
    const orders = tables[1];
    assert.deepEqual(orders.columns.map((c) => [c.name, c.typeName]), [
      ['id', 'INTEGER'],
      ['cust', 'VARCHAR(40)'],
      ['amount', 'DECIMAL(10,2)'],
      ['note', 'CLOB'],
    ]);
    assert.equal(orders.columns[0].primaryKey, true);
    assert.equal(orders.columns[0].autoincrement, true);
    assert.equal(orders.columns[1].nullable, false);
    assert.equal(orders.columns[2].precision, 10);
    assert.equal(orders.columns[2].scale, 2);
    const lines = tables[0];
    assert.deepEqual(lines.columns.map((c) => c.primaryKeySequenceId), [1, 2]);
    assert.deepEqual(lines.columns[0].foreignKeys, [{ name: 'fk_lines_order', schema: 'sales', tableName: 'orders', columnName: 'id', keySeq: 1 }]);
    assert.match(seen[0], /WHERE t\.system = false AND t\.type NOT IN \(30, 31\)/);
    // The catalog reads need no client info, timeout or schema.
    assert.ok(!fake.commands.some((c) => c.message.startsWith('Xclientinfo')));
  });
});

test('"Show system tables" lists them too; the schema picker lists user schemas first', async () => {
  const seen = [];
  await withFake(catalogScript(seen), {}, async (fake) => {
    await extractSchema(fake.conn({ showSystemTables: true }));
    assert.ok(!/t\.system = false/.test(seen[0]), seen[0]);
    assert.match(seen[0], / WHERE t\.type NOT IN \(30, 31\)/);
    assert.deepEqual(await listSchemas(fake.conn()), ['sales', 'sys', 'tmp']);
  });
});

test('typeLabel and gridType', () => {
  assert.equal(typeLabel({ type: 'varchar', type_digits: 12 }), 'VARCHAR(12)');
  assert.equal(typeLabel({ type: 'varchar', type_digits: 0 }), 'CLOB');
  assert.equal(typeLabel({ type: 'char', type_digits: 3 }), 'CHAR(3)');
  assert.equal(typeLabel({ type: 'decimal', type_digits: 18, type_scale: 3 }), 'DECIMAL(18,3)');
  assert.equal(typeLabel({ type: 'bigint', type_digits: 63 }), 'BIGINT');
  assert.equal(typeLabel({ type: 'timestamptz', type_digits: 7 }), 'TIMESTAMP WITH TIME ZONE');
  assert.equal(gridType('geometry'), 'GEOMETRY');
});

test('toTable names empty and repeated columns', () => {
  const { fields, data } = toTable({ names: ['a', 'a', ''], types: ['int', 'int', 'varchar'] }, [[1, 2, 'x']]);
  assert.deepEqual(fields, [{ name: 'a', type: 'INTEGER' }, { name: 'a_2', type: 'INTEGER' }, { name: 'column3', type: 'VARCHAR' }]);
  assert.deepEqual(data, [{ a: 1, a_2: 2, column3: 'x' }]);
});

test('sameTarget, nameHint and agentHint', () => {
  assert.equal(sameTarget({ host: 'DB', database: 'demo' }, { host: 'db', port: 50000, database: 'demo' }), true);
  assert.equal(sameTarget({ host: 'db', database: 'a' }, { host: 'db', database: 'b' }), false);
  assert.equal(nameHint({ host: 'db.example.com', database: 'demo' }), 'demo');
  assert.match(agentHint({}), /MonetDB SQL/);
  assert.match(agentHint({}), /sys for the monetdb user/);
  assert.match(agentHint({ schema: 'sales' }), /the schema sales/);
  assert.equal(descriptor.type, 'monetdb');
});
