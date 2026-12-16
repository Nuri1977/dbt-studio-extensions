const test = require('node:test');
const assert = require('node:assert/strict');
const extension = require('../main.js');

const m = extension.internals;
const B = (text) => Buffer.from(text);

// A stand-in for node-redis's client. `answer(args)` gives each command's
// reply (args as text); every client made and every command sent is
// recorded.
const made = [];
const useServer = (answer, { connectError } = {}) => {
  m.idle.clear();
  m.resp2Targets.clear();
  made.length = 0;
  m.hooks.makeClient = (options) => {
    const client = {
      options,
      sent: [],
      isReady: true,
      destroyed: false,
      on() {},
      connect: async () => {
        if (connectError) {
          const error = connectError(options);
          if (error) throw error;
        }
      },
      sendCommand: async (args) => {
        const text = args.map((arg) => (Buffer.isBuffer(arg) ? arg.toString('utf8') : String(arg)));
        client.sent.push(text);
        if (client.destroyed) throw new Error('The client is closed');
        const value = await answer(text, client);
        if (value instanceof Error) throw value;
        return value;
      },
      destroy() {
        client.destroyed = true;
        client.isReady = false;
      },
    };
    made.push(client);
    return client;
  };
};
const sentBy = () => made.flatMap((client) => client.sent).filter((args) => !(args[0] === 'CLIENT' && args[1] === 'ID'));
const conn = { host: 'h', password: 'pw' };

test('no dbt and no Rosetta: the descriptor says so and no integration is registered', () => {
  assert.equal(m.descriptor.capabilities.dbt, false);
  assert.equal(m.descriptor.type, 'redis');
  assert.ok(m.descriptor.aliases.includes('valkey'));
  let registered;
  const handlers = {};
  extension.activate({
    connections: { register: (item) => { registered = item; } },
    ipc: { handle: (name, fn) => { handlers[name] = fn; } },
    log: { info() {} },
  });
  assert.deepEqual(registered.integrations, {});
  assert.equal(typeof handlers['redis:list-databases'], 'function');
  ['validate', 'test', 'query', 'extractSchema', 'sameTarget', 'nameHint', 'agentHint', 'dispose'].forEach((name) =>
    assert.equal(typeof registered[name], 'function', name),
  );
});

test('validate: host or connection string, port, database and the login', async () => {
  await assert.rejects(m.validate({ host: ' ' }), /Host is required/);
  await assert.rejects(m.validate({ host: 'redis://h' }), /host name only/);
  await assert.rejects(m.validate({ host: 'h', port: 70000 }), /Port/);
  await assert.rejects(m.validate({ connectionString: 'http://h' }), /redis:\/\//);
  await assert.rejects(m.validate({ host: 'h', database: 'x' }), /Database must be a number/);
  await assert.rejects(m.validate({ host: 'h', username: 'ada' }), /needs a password/);
  await assert.rejects(m.validate({ host: 'h', sampleLimit: 0 }), /Keys sampled/);
  await m.validate({ host: 'h', port: 6380, database: 3 });
  await m.validate({ connectionString: 'rediss://default:pw@cache.example.com:6380/2' });
  await m.validate({ connectionString: 'valkey://h' });
});

test('client options: host or connection string, TLS, login, database, RESP3 and no timeouts', () => {
  const plain = m.clientOptions({ host: 'h', port: 6380, database: 2 });
  assert.deepEqual(plain.socket, { host: 'h', port: 6380, connectTimeout: 10000, reconnectStrategy: false });
  assert.equal(plain.RESP, 3);
  assert.equal(plain.database, 2);
  assert.equal(plain.username, undefined);
  assert.equal(plain.password, undefined);
  assert.equal(plain.commandOptions.timeout, 0);
  assert.equal(plain.commandOptions.typeMapping, m.TYPE_MAPPING);
  assert.equal(plain.name, 'rosetta-dbt-studio');
  const tls = m.clientOptions({ host: 'cache.example.com', ssl: true, trustServerCertificate: true, username: ' ada ', password: 'pw' });
  assert.equal(tls.socket.tls, true);
  assert.equal(tls.socket.servername, 'cache.example.com');
  assert.equal(tls.socket.rejectUnauthorized, false);
  assert.equal(tls.username, 'ada');
  assert.equal(tls.password, 'pw');
  assert.equal(tls.database, undefined);
  // A connection string names the server; rediss:// means TLS; the form's
  // login and database win over the string's.
  const uri = m.clientOptions({ connectionString: 'rediss://u:p@c.example.com:12345/4', host: 'ignored', password: 'form' });
  assert.deepEqual([uri.socket.host, uri.socket.port, uri.socket.tls], ['c.example.com', 12345, true]);
  assert.deepEqual([uri.username, uri.password, uri.database], ['u', 'form', 4]);
  assert.equal(m.clientOptions({ connectionString: 'redis://h/1', database: 0 }).database, undefined);
  assert.deepEqual(m.parseUri('redis://[::1]:7000'), { tls: false, host: '::1', port: 7000, username: undefined, password: undefined, database: undefined });
  assert.deepEqual(m.parseUri('redis://:secret@h'), { tls: false, host: 'h', port: 6379, username: '', password: 'secret', database: undefined });
});

test('values: UTF-8 text, binary as redis-cli escapes, int64 exact, doubles as numbers', () => {
  assert.equal(m.toCell(B('héllo')), 'héllo');
  assert.equal(m.toCell(Buffer.from([0xff, 0x00, 0x61, 0x22, 0x0a])), '"\\xff\\x00a\\"\\n"');
  assert.equal(m.toCell('42'), 42);
  assert.equal(m.toCell('9007199254740993'), '9007199254740993');
  assert.equal(m.toCell('-9223372036854775808'), '-9223372036854775808');
  assert.equal(m.toCell('1.5'), 1.5);
  assert.equal(m.toCell('inf'), 'inf');
  assert.equal(m.toCell(null), null);
  assert.equal(m.toCell(true), true);
  assert.equal(m.toCell([B('a'), '1', [B('b')]]), '["a",1,["b"]]');
  assert.equal(m.toCell(new Map([['k', B('v')], ['n', '2']])), '{"k":"v","n":2}');
  assert.equal(m.toCell(new Error('WRONGTYPE x')), '(error) WRONGTYPE x');
});

const shape = (reply, line, resp) => {
  const { names, rows } = m.shapeReply(reply, line.split(' ').map(B), resp);
  return m.toTable(names, rows);
};

test('grid shapes: scalars, arrays, maps, scores, SCAN pages, streams, arrays of maps', () => {
  assert.deepEqual(shape(B('bar'), 'GET foo').data, [{ value: 'bar' }]);
  assert.deepEqual(shape(null, 'GET none').data, [{ value: null }]);
  const count = shape('3', 'DBSIZE');
  assert.deepEqual(count.data, [{ value: 3 }]);
  assert.equal(count.fields[0].dataTypeName, 'integer');
  assert.deepEqual(shape([B('c'), B('b')], 'LRANGE l 0 -1').data, [{ index: 0, value: 'c' }, { index: 1, value: 'b' }]);
  const hash = shape(new Map([['name', B('ada')], ['age', B('36')]]), 'HGETALL user:1');
  assert.deepEqual(hash.data, [{ field: 'name', value: 'ada' }, { field: 'age', value: '36' }]);
  assert.deepEqual(hash.fields.map((f) => f.dataTypeName), ['string', 'string']);
  assert.deepEqual(shape([[B('m'), '1.5'], [B('n'), 'inf']], 'ZRANGE z 0 -1 WITHSCORES').data, [{ member: 'm', score: 1.5 }, { member: 'n', score: 'inf' }]);
  assert.deepEqual(shape([B('m'), '1.5'], 'ZPOPMIN z').data, [{ member: 'm', score: 1.5 }]);
  assert.deepEqual(shape([B('k1'), B('k2')], 'ZRANGE z 0 -1').data, [{ index: 0, value: 'k1' }, { index: 1, value: 'k2' }]);
  assert.deepEqual(shape([B('17'), [B('user:1'), B('user:2')]], 'SCAN 0 MATCH user:*').data, [
    { key: 'user:1', next_cursor: '17' },
    { key: 'user:2', next_cursor: '17' },
  ]);
  assert.deepEqual(shape([B('0'), []], 'SCAN 5').data, [{ key: null, next_cursor: '0' }]);
  assert.deepEqual(shape([B('0'), [B('f'), B('v')]], 'HSCAN h 0').data, [{ field: 'f', value: 'v', next_cursor: '0' }]);
  assert.deepEqual(shape([B('0'), [B('m'), '2']], 'ZSCAN z 0').data, [{ member: 'm', score: 2, next_cursor: '0' }]);
  assert.deepEqual(shape([[B('1-1'), [B('f'), B('v'), B('g'), B('w')]]], 'XRANGE s - +').data, [{ id: '1-1', f: 'v', g: 'w' }]);
  assert.deepEqual(shape([new Map([['name', B('g1')], ['pending', '0']]), new Map([['name', B('g2')], ['lag', '3']])], 'XINFO GROUPS s').data, [
    { name: 'g1', pending: 0, lag: null },
    { name: 'g2', pending: null, lag: 3 },
  ]);
  assert.deepEqual(shape([['1000', '2.5'], ['2000', '3']], 'TS.RANGE ts - +').data, [{ timestamp: 1000, value: 2.5 }, { timestamp: 2000, value: 3 }]);
  assert.deepEqual(shape(['1000', '2.5'], 'TS.GET ts').data, [{ timestamp: 1000, value: 2.5 }]);
  assert.deepEqual(shape([[B('f'), B('v')]], 'HRANDFIELD h 1 WITHVALUES').data, [{ field: 'f', value: 'v' }]);
  // Nested values are JSON text.
  assert.deepEqual(shape([B('a'), [B('b'), '2']], 'EXEC').data, [{ index: 0, value: 'a' }, { index: 1, value: '["b",2]' }]);
  // INFO: a row per line, under its section.
  assert.deepEqual(shape(B('# Server\r\nredis_version:7.4.1\r\n\r\n# Keyspace\r\ndb0:keys=2,expires=0\r\n'), 'INFO').data, [
    { section: 'Server', field: 'redis_version', value: '7.4.1' },
    { section: 'Keyspace', field: 'db0', value: 'keys=2,expires=0' },
  ]);
});

test('grid shapes over RESP2: flat hash, CONFIG GET and score pairs', () => {
  assert.deepEqual(shape([B('a'), B('1'), B('b'), B('2')], 'HGETALL h', 2).data, [{ field: 'a', value: '1' }, { field: 'b', value: '2' }]);
  assert.deepEqual(shape([B('maxmemory'), B('0')], 'CONFIG GET maxmemory', 2).data, [{ field: 'maxmemory', value: '0' }]);
  assert.deepEqual(shape([B('m'), B('1.5')], 'ZRANGE z 0 -1 WITHSCORES', 2).data, [{ member: 'm', score: 1.5 }]);
  // The same flat list over RESP3 is just a list.
  assert.deepEqual(shape([B('a'), B('1')], 'LRANGE l 0 -1', 2).data, [{ index: 0, value: 'a' }, { index: 1, value: '1' }]);
});

test('FT.SEARCH: one row per document, over RESP3 and RESP2', () => {
  const resp3 = new Map([
    ['attributes', []],
    ['format', B('STRING')],
    ['results', [new Map([['id', B('user:1')], ['extra_attributes', new Map([['name', B('ada')], ['age', B('36')]])], ['values', []]])]],
    ['total_results', '1'],
    ['warning', []],
  ]);
  assert.deepEqual(shape(resp3, 'FT.SEARCH idx @name:ada').data, [{ id: 'user:1', name: 'ada', age: '36' }]);
  assert.deepEqual(shape(['1', B('user:1'), [B('name'), B('ada')]], 'FT.SEARCH idx @name:ada', 2).data, [{ id: 'user:1', name: 'ada' }]);
  assert.deepEqual(shape(['2', B('a'), B('b')], 'FT.SEARCH idx * NOCONTENT', 2).data, [{ id: 'a' }, { id: 'b' }]);
});

test('notebook cap: the wrapper is taken off and the rows are capped', async () => {
  const wrap = (text, n) => `SELECT * FROM (\n${text}\n) AS rs_result LIMIT ${n}`;
  assert.deepEqual(m.studioPaging(wrap('LRANGE l 0 -1;', 100)), { text: 'LRANGE l 0 -1', cap: 100 });
  assert.deepEqual(m.studioPaging('GET a'), { text: 'GET a', cap: null });
  useServer(() => Array.from({ length: 50 }, (_v, i) => B(`v${i}`)));
  const result = await m.query(conn, wrap('LRANGE l 0 -1', 3));
  assert.equal(result.success, true, result.error);
  assert.deepEqual(result.data.map((row) => row.value), ['v0', 'v1', 'v2']);
  assert.equal((await m.query(conn, 'LRANGE l 0 -1')).rowCount, 50);
});

test('a script runs line by line on one connection; the last result is shown; an error names its line', async () => {
  useServer((args) => {
    if (args[0] === 'SET') return B('OK');
    if (args[0] === 'GET') return B('1');
    if (args[0] === 'INCR') return new Error('WRONGTYPE Operation against a key holding the wrong kind of value');
    return null;
  });
  const result = await m.query(conn, 'SET a "x y"\n# note\nGET a');
  assert.deepEqual(result.data, [{ value: '1' }]);
  assert.deepEqual(sentBy(), [['SET', 'a', 'x y'], ['GET', 'a']]);
  assert.equal(made.length, 1);
  // The connection is kept for the next query.
  await m.query(conn, 'GET a');
  assert.equal(made.length, 1);
  const failed = await m.query(conn, 'SET a 1\nINCR h\nGET a');
  assert.deepEqual(failed, { success: false, error: 'Line 2: WRONGTYPE Operation against a key holding the wrong kind of value' });
  assert.deepEqual((await m.query(conn, 'GET "a')).success, false);
  assert.deepEqual(await m.query(conn, '# nothing\n'), { success: true, data: [], fields: [], rowCount: 0 });
});

test('SELECT, MULTI and CLIENT leave the connection out of the pool', async () => {
  useServer(() => B('OK'));
  await m.query(conn, 'SELECT 2\nGET a');
  assert.equal(made[0].destroyed, true);
  assert.deepEqual(sentBy()[0], ['SELECT', '2']);
  await m.query(conn, 'GET a');
  assert.equal(made.length, 2);
  assert.equal(made[1].destroyed, false);
});

test('dangerous and never-ending commands are refused before anything is sent', async () => {
  useServer(() => B('OK'));
  for (const command of ['FLUSHALL', 'flushdb ASYNC', 'SHUTDOWN NOSAVE', 'DEBUG SLEEP 0', 'MONITOR', 'SUBSCRIBE ch', 'PSUBSCRIBE c*', 'HELLO 2', 'CLIENT REPLY OFF']) {
    const result = await m.query(conn, `GET a\n${command}`);
    assert.equal(result.success, false, command);
    assert.match(result.error, /^Line 2: .* is not run from Studio/, command);
  }
  assert.equal(made.length, 0);
  assert.equal(m.refusal([B('CLIENT'), B('LIST')]), null);
});

test('SQL is refused with a plain message, except the Data tree\'s SELECT', async () => {
  useServer(() => B('OK'));
  const sql = await m.query(conn, 'SELECT name FROM users WHERE id = 1');
  assert.equal(sql.success, false);
  assert.match(sql.error, /does not run SQL/);
  assert.deepEqual(m.parseSelect('SELECT *\nFROM db0.user\nLIMIT 100;'), { database: 0, group: 'user', columns: null, count: false, countName: 'total_rows', limit: 100 });
  assert.deepEqual(m.parseSelect('SELECT COUNT(*) AS total_rows\nFROM "db3"."my group";'), { database: 3, group: 'my group', columns: null, count: true, countName: 'total_rows', limit: null });
  assert.deepEqual(m.parseSelect('SELECT\n  key,\n  "name"\nFROM db1."(no prefix)"\nLIMIT 5;').columns, ['key', 'name']);
  assert.deepEqual(m.parseSelect('SELECT * FROM public.user').error, true);
  // Redis's own SELECT <db> is a command, not SQL.
  await m.query(conn, 'SELECT 1');
  assert.deepEqual(sentBy(), [['SELECT', '1']]);
});

test('the Data tree\'s SELECT reads a group\'s keys: type, TTL, value and hash fields', async () => {
  const keys = {
    'user:1': { type: 'hash', ttl: '-1', value: [B('0'), [B('name'), B('ada'), B('key'), B('k')]] },
    'user:2': { type: 'string', ttl: '30', value: B('plain') },
    'user:3': { type: 'zset', ttl: '-1', value: [[B('m'), '2']] },
  };
  useServer((args) => {
    if (args[0] === 'SCAN') return [B('0'), [B('user:1'), B('user:2'), B('user:3'), B('other')]];
    if (args[0] === 'TYPE') return B(keys[args[1]].type);
    if (args[0] === 'TTL') return keys[args[1]].ttl;
    if (['HSCAN', 'GET', 'ZRANGE'].includes(args[0])) return keys[args[1]].value;
    if (args[0] === 'SELECT') return B('OK');
    return null;
  });
  const result = await m.query({ ...conn, database: 0 }, 'SELECT *\nFROM db2.user\nLIMIT 100;');
  assert.equal(result.success, true, result.error);
  assert.deepEqual(result.fields.map((f) => f.name), ['key', 'type', 'ttl', 'value', 'name', 'field.key']);
  assert.deepEqual(result.data, [
    { key: 'user:1', type: 'hash', ttl: null, value: null, name: 'ada', 'field.key': 'k' },
    { key: 'user:2', type: 'string', ttl: 30, value: 'plain', name: null, 'field.key': null },
    { key: 'user:3', type: 'zset', ttl: null, value: '{"m":2}', name: null, 'field.key': null },
  ]);
  const sent = sentBy();
  assert.deepEqual(sent[0], ['SELECT', '2']);
  assert.deepEqual(sent[1], ['SCAN', '0', 'MATCH', 'user:*', 'COUNT', '1000']);
  const limited = await m.query(conn, 'SELECT key, name FROM db0.user LIMIT 1');
  assert.deepEqual(limited.data, [{ key: 'user:1', name: 'ada' }]);
  const counted = await m.query(conn, 'SELECT COUNT(*) AS total_rows FROM db0.user');
  assert.deepEqual(counted.data, [{ total_rows: 3 }]);
});

test('Stop answers at once, closes the connection and kills it and a script on the server', async () => {
  let release;
  useServer((args) => {
    if (args[0] === 'CLIENT' && args[1] === 'ID') return '41';
    if (args[0] === 'EVAL') return new Promise((resolve) => { release = resolve; });
    return B('OK');
  });
  let cancel;
  const running = m.query(conn, 'EVAL "while true do end" 0', { onCancelable: (fn) => { cancel = fn; } });
  while (!release) await new Promise((resolve) => setTimeout(resolve, 2));
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  assert.equal(made[0].destroyed, true);
  const killer = made[1];
  assert.deepEqual(killer.sent, [['SCRIPT', 'KILL'], ['CLIENT', 'KILL', 'ID', '41']]);
  assert.equal(killer.options.database, undefined);
  assert.equal(killer.destroyed, true);
  release(B('done'));
});

test('a server without HELLO (Redis 5) is reached over RESP2', async () => {
  useServer(() => B('PONG'), {
    connectError: (options) => (options.RESP === 3 ? new Error("ERR unknown command 'HELLO'") : null),
  });
  assert.equal(await m.test(conn), true);
  assert.deepEqual(made.map((c) => c.options.RESP), [3, 2]);
  await m.test(conn);
  assert.deepEqual(made.map((c) => c.options.RESP), [3, 2, 2]);
});

test('the Data tree: key groups by prefix as tables of db<N>, from a bounded SCAN', async () => {
  const db0 = { 'user:1': 'hash', 'user:2': 'hash', 'session:a': 'string', counter: 'string', 'q:jobs': 'list' };
  const db3 = { 'cache:x': 'string' };
  let selected = 0;
  useServer((args) => {
    switch (args[0]) {
      case 'INFO':
        return B('# Keyspace\r\ndb0:keys=5,expires=1,avg_ttl=0\r\ndb3:keys=1,expires=0,avg_ttl=0\r\n');
      case 'SELECT':
        selected = Number(args[1]);
        return B('OK');
      case 'SCAN':
        assert.deepEqual(args.slice(2), ['MATCH', '*', 'COUNT', '1000']);
        return [B('0'), Object.keys(selected === 3 ? db3 : db0).map(B)];
      case 'TYPE':
        return B((selected === 3 ? db3 : db0)[args[1]]);
      case 'TTL':
        return args[1] === 'session:a' ? '60' : '-1';
      case 'HSCAN':
        return [B('0'), args[1] === 'user:1' ? [B('name'), B('ada'), B('type'), B('admin')] : [B('name'), B('x'), B('city'), B('y')]];
      default:
        return new Error(`ERR unexpected ${args[0]}`);
    }
  });
  const { tables } = await m.extractSchema({ host: 'h' });
  assert.deepEqual(tables.map((t) => `${t.schema}.${t.name}`), ['db0.(no prefix)', 'db0.q', 'db0.session', 'db0.user', 'db3.cache']);
  const user = tables.find((t) => t.name === 'user');
  assert.deepEqual(user.columns.map((c) => [c.name, c.typeName, c.primaryKey, c.nullable]), [
    ['key', 'string', true, false],
    ['type', 'hash', false, false],
    ['ttl', 'integer', false, true],
    ['name', 'string', false, true],
    ['field.type', 'string', false, true],
    ['city', 'string', false, true],
  ]);
  const queue = tables.find((t) => t.name === 'q');
  assert.deepEqual(queue.columns.map((c) => [c.name, c.typeName]), [['key', 'string'], ['type', 'list'], ['ttl', 'integer'], ['value', 'list']]);
  // A key pattern and a sample limit bound the SCAN.
  useServer((args) => {
    if (args[0] === 'INFO') return B('db0:keys=3\r\n');
    if (args[0] === 'SCAN') {
      assert.equal(args[3], 'user:*');
      return [B(args[1] === '0' ? '9' : '0'), [B('user:1'), B('user:2')]];
    }
    if (args[0] === 'TYPE') return B('string');
    return '-1';
  });
  const bounded = await m.extractSchema({ host: 'h', keyPattern: 'user:*', sampleLimit: 2 });
  assert.deepEqual(bounded.tables.map((t) => t.name), ['user']);
  assert.equal(made[0].sent.filter((args) => args[0] === 'SCAN').length, 1);
});

test('the database picker lists every index with its key count', async () => {
  useServer((args) => {
    if (args[0] === 'INFO') return B('# Keyspace\r\ndb0:keys=12,expires=0\r\ndb2:keys=1,expires=0\r\n');
    if (args[0] === 'CONFIG') return new Map([['databases', B('4')]]);
    return null;
  });
  const items = await m.listDatabases({ host: 'h', database: 2 });
  assert.deepEqual(items.map((item) => item.label), ['db0 (12 keys)', 'db1 (empty)', 'db2 (1 keys)', 'db3 (empty)']);
  assert.equal(made[0].options.database, undefined);
  // Without CONFIG (managed services): the 16 default indexes.
  useServer((args) => (args[0] === 'INFO' ? B('') : new Error("ERR unknown command 'CONFIG'")));
  assert.equal((await m.listDatabases({ host: 'h' })).length, 16);
});

test('Test Connection pings, and errors read plainly', async () => {
  useServer(() => B('PONG'));
  assert.equal(await m.test(conn), true);
  assert.equal(made[0].destroyed, true);
  const refused = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:1'), { code: 'ECONNREFUSED' });
  assert.match(m.messageOf(refused, { host: '127.0.0.1', port: 1 }), /Nothing answers at 127\.0\.0\.1:1\. Is Redis running/);
  assert.match(m.messageOf(new Error('WRONGPASS invalid username-password pair or user is disabled.'), {}), /refused the sign-in/);
  assert.match(m.messageOf(new Error('NOAUTH Authentication required.'), {}), /needs a password/);
  assert.match(m.messageOf(new Error('getaddrinfo ENOTFOUND nope.example.com'), { host: 'nope.example.com' }), /host was not found: nope\.example\.com/);
  assert.match(m.messageOf(new Error('self-signed certificate'), {}), /Skip certificate check/);
  assert.match(m.messageOf(new Error('Socket closed unexpectedly'), { host: 'h' }), /turn on TLS/);
  useServer(() => B('PONG'), { connectError: () => new Error('WRONGPASS invalid username-password pair') });
  await assert.rejects(m.test(conn), /refused the sign-in/);
});

test('the agent hint says Redis commands, with examples; target and name hints', () => {
  assert.match(m.agentHint(), /NOT SQL/);
  assert.match(m.agentHint(), /SCAN 0 MATCH/);
  assert.match(m.agentHint(), /HGETALL/);
  assert.equal(m.sameTarget({ host: 'A' }, { host: 'a', port: 6379, database: 0 }), true);
  assert.equal(m.sameTarget({ host: 'a', database: 1 }, { host: 'a', database: 2 }), false);
  assert.equal(m.sameTarget({ connectionString: 'redis://a:7000' }, { host: 'a', port: 7000 }), true);
  assert.equal(m.nameHint({ host: 'cache.example.com' }), 'cache.example.com');
  assert.equal(m.nameHint({ connectionString: 'rediss://c.example.com:6380', database: 2 }), 'c.example.com-db2');
});
