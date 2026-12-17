// The main half against a stand-in for graphd: what Studio is given, the
// Thrift client (encoding, decoding, framing over a real socket), values as
// the grid shows them, the notebook row cap, the Data tree and its SQL,
// Stop, and errors.
const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');

const extension = require('../main.js');
const thrift = require('../thrift.js');
const {
  descriptor,
  validate,
  test: testConnection,
  query,
  extractSchema,
  listSpaces,
  killQueries,
  studioPaging,
  splitStatements,
  withRowCap,
  parseTreeSql,
  treeToNgql,
  quote,
  display,
  toCell,
  toTable,
  durationText,
  messageOf,
  sameTarget,
  nameHint,
  agentHint,
  hooks,
  MAX_ROWS,
} = extension.internals;

const conn = (extra = {}) => ({
  type: 'nebulagraph',
  name: 'local',
  host: 'localhost',
  port: 9669,
  username: 'root',
  password: 'nebula',
  space: 'demo',
  ...extra,
});

// Decoded values, as thrift.js gives them.
const S = (value) => ({ kind: 'string', value });
const I = (value) => ({ kind: 'int', value: BigInt(value) });
const F = (value) => ({ kind: 'float', value });
const N = () => ({ kind: 'null', value: null });
const data = (columns, rows) => ({ columns, rows });
const ok = (dataset = null, extra = {}) => ({ errorCode: 0, latencyInUs: 120n, data: dataset, spaceName: 'demo', errorMsg: null, ...extra });
const fail = (errorCode, errorMsg) => ({ errorCode, latencyInUs: 0n, data: null, errorMsg });

// A stand-in for graphd: `answer(statement, sessionId)` gives an execution
// response. Every connection and statement is kept. A statement containing
// WAIT runs until its connection is closed.
const server = (answer, { auth = { errorCode: 0, sessionId: 42n, timeZoneOffsetSeconds: 0 } } = {}) => {
  const log = { connections: [], statements: [], signouts: [] };
  hooks.makeConnection = (options) => {
    const pending = [];
    const connection = {
      options,
      closed: false,
      open: async () => {
        if (options.host === 'refused') throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
        return connection;
      },
      verifyClientVersion: async () => ({ errorCode: 0 }),
      authenticate: async (user, password) => ({ ...auth, user, password }),
      execute: (sessionId, statement) => {
        log.statements.push({ sessionId, statement, connection: log.connections.indexOf(connection) });
        if (statement.includes('WAIT')) {
          return new Promise((_resolve, reject) => pending.push(reject));
        }
        return Promise.resolve(answer(statement, sessionId));
      },
      signout: (sessionId) => log.signouts.push(sessionId),
      close: () => {
        connection.closed = true;
        pending.forEach((reject) => reject(Object.assign(new Error('Query cancelled'), { cancelled: true })));
      },
    };
    log.connections.push(connection);
    return connection;
  };
  return log;
};

const demoSpace = (statement) => {
  if (statement === 'SHOW SPACES') return ok(data(['Name'], [[S('demo')], [S('other')]]));
  if (/^USE /.test(statement)) return ok();
  if (/^DESCRIBE SPACE/.test(statement)) return ok(data(['ID', 'Name', 'Vid Type'], [[I(1), S('demo'), S('FIXED_STRING(8)')]]));
  if (statement === 'SHOW TAGS') return ok(data(['Name'], [[S('airport')]]));
  if (statement === 'SHOW EDGES') return ok(data(['Name'], [[S('flight')]]));
  if (statement === 'SHOW TAG INDEXES') {
    return ok(data(['Index Name', 'By Tag', 'Columns'], [
      [S('airport_index'), S('airport'), { kind: 'list', values: [] }],
      [S('airport_by_city'), S('airport'), { kind: 'list', values: [S('city')] }],
    ]));
  }
  if (statement === 'SHOW EDGE INDEXES') return ok(data(['Index Name', 'By Edge', 'Columns'], []));
  if (statement === 'SHOW STATS') return ok(data(['Type', 'Name', 'Count'], [[S('Tag'), S('airport'), I(6)], [S('Edge'), S('flight'), I(8)]]));
  if (/^DESCRIBE TAG/.test(statement)) {
    return ok(data(['Field', 'Type', 'Null', 'Default', 'Comment'], [
      [S('name'), S('string'), S('NO'), N(), N()],
      [S('city'), S('string'), S('YES'), N(), S('City served')],
      [S('elevation_ft'), S('int64'), S('YES'), I(0), N()],
    ]));
  }
  if (/^DESCRIBE EDGE/.test(statement)) {
    return ok(data(['Field', 'Type', 'Null', 'Default', 'Comment'], [[S('carrier'), S('string'), S('NO'), N(), N()]]));
  }
  return ok(data(['n'], [[I(1)]]));
};

test('describes a NebulaGraph connection without a dbt profile', () => {
  assert.equal(descriptor.type, 'nebulagraph');
  assert.equal(descriptor.displayName, 'NebulaGraph');
  assert.deepEqual(descriptor.capabilities, { dbt: false });
  assert.equal(descriptor.sql.rules.quote, 'backtick');
  const registered = [];
  const channels = [];
  extension.activate({
    connections: { register: (item) => registered.push(item) },
    ipc: { handle: (channel) => channels.push(channel) },
    log: { info() {} },
  });
  assert.equal(registered.length, 1);
  assert.deepEqual(registered[0].integrations, {});
  assert.deepEqual(channels, ['nebulagraph:list-spaces']);
});

test('validate asks for a host, a sane port and a user', async () => {
  await validate(conn());
  await assert.rejects(validate(conn({ host: '' })), /Host is required/);
  await assert.rejects(validate(conn({ host: 'http://x' })), /host name only/);
  await assert.rejects(validate(conn({ port: 70000 })), /Port must be/);
  await assert.rejects(validate(conn({ username: ' ' })), /User is required/);
});

test('the Thrift client writes a strict binary call in a frame', () => {
  const frame = thrift.encodeCall('execute', 7, (w) => {
    w.field(thrift.T.I64, 1).i64(42n);
    w.field(thrift.T.STRING, 2).binary('YIELD 1');
  });
  assert.equal(frame.readUInt32BE(0), frame.length - 4);
  assert.equal(frame.readInt32BE(4), 0x80010000 - 0x100000000 + 1);
  assert.equal(frame.readInt32BE(8), 7);
  assert.equal(frame.subarray(12, 19).toString(), 'execute');
  assert.equal(frame.readInt32BE(19), 7);
  const reader = new thrift.Reader(frame.subarray(4));
  const message = reader.message();
  assert.equal(message.name, 'execute');
  assert.equal(message.body[1], 42n);
  assert.equal(message.body[2].toString(), 'YIELD 1');
});

// An ExecutionResponse with every kind of value, written the way graphd does.
test('decodes an ExecutionResponse with scalars, temporals, vertices, edges and paths', () => {
  const w = new thrift.Writer();
  const value = (id, type, body) => {
    w.field(type, id);
    body();
    w.stop();
  };
  const vertex = (vid, tag, props) => {
    w.field(thrift.T.STRUCT, 1); // vid: Value
    w.field(thrift.T.STRING, 5).binary(vid).stop();
    w.field(thrift.T.LIST, 2).byte(thrift.T.STRUCT).i32(1);
    w.field(thrift.T.STRING, 1).binary(tag);
    w.field(thrift.T.MAP, 2).byte(thrift.T.STRING).byte(thrift.T.STRUCT).i32(props.length);
    props.forEach(([key, write]) => {
      w.binary(key);
      write();
      w.stop();
    });
    w.stop();
  };
  w.field(thrift.T.I32, 1).i32(0);
  w.field(thrift.T.I64, 2).i64(55n);
  w.field(thrift.T.STRUCT, 3); // DataSet
  w.field(thrift.T.LIST, 1).byte(thrift.T.STRING).i32(6);
  ['n', 'd', 'v', 'e', 'p', 'l'].forEach((name) => w.binary(name));
  w.field(thrift.T.LIST, 2).byte(thrift.T.STRUCT).i32(1);
  w.field(thrift.T.LIST, 1).byte(thrift.T.STRUCT).i32(6);
  value(3, thrift.T.I64, () => w.i64(9007199254740993n));
  value(8, thrift.T.STRUCT, () => {
    w.field(thrift.T.I16, 1).i16(2026).field(thrift.T.BYTE, 2).byte(12).field(thrift.T.BYTE, 3).byte(18);
    w.field(thrift.T.BYTE, 4).byte(7).field(thrift.T.BYTE, 5).byte(5).field(thrift.T.BYTE, 6).byte(9);
    w.field(thrift.T.I32, 7).i32(1500).stop();
  });
  value(9, thrift.T.STRUCT, () => {
    vertex('SFO', 'airport', [['city', () => w.field(thrift.T.STRING, 5).binary('San Francisco')]]);
    w.stop();
  });
  value(10, thrift.T.STRUCT, () => {
    w.field(thrift.T.STRUCT, 1).field(thrift.T.STRING, 5).binary('SFO').stop();
    w.field(thrift.T.STRUCT, 2).field(thrift.T.STRING, 5).binary('JFK').stop();
    w.field(thrift.T.I32, 3).i32(1).field(thrift.T.STRING, 4).binary('flight').field(thrift.T.I64, 5).i64(0n);
    w.field(thrift.T.MAP, 6).byte(thrift.T.STRING).byte(thrift.T.STRUCT).i32(1).binary('price');
    w.field(thrift.T.DOUBLE, 4);
    const b = Buffer.alloc(8);
    b.writeDoubleBE(389.5);
    w.raw(b).stop();
    w.stop();
  });
  value(11, thrift.T.STRUCT, () => {
    w.field(thrift.T.STRUCT, 1);
    vertex('SFO', 'airport', []);
    w.stop();
    w.field(thrift.T.LIST, 2).byte(thrift.T.STRUCT).i32(1);
    w.field(thrift.T.STRUCT, 1);
    vertex('SEA', 'airport', []);
    w.stop();
    w.field(thrift.T.I32, 2).i32(-1).field(thrift.T.STRING, 3).binary('flight').field(thrift.T.I64, 4).i64(0n).stop();
    w.stop();
  });
  value(12, thrift.T.STRUCT, () => {
    w.field(thrift.T.LIST, 1).byte(thrift.T.STRUCT).i32(2);
    w.field(thrift.T.I64, 3).i64(1n).stop();
    w.field(thrift.T.STRING, 5).binary('a').stop();
    w.stop();
  });
  w.stop(); // Row
  w.stop(); // DataSet
  w.field(thrift.T.STRING, 4).binary('demo');
  w.stop();
  const decoded = thrift.decodeExecution(new thrift.Reader(w.toBuffer()).value(thrift.T.STRUCT));
  assert.equal(decoded.errorCode, 0);
  assert.equal(decoded.spaceName, 'demo');
  const table = toTable(decoded.data);
  assert.deepEqual(table.fields.map((f) => f.dataTypeName), ['INT64', 'DATETIME', 'VERTEX', 'EDGE', 'PATH', 'LIST']);
  assert.deepEqual(table.data[0], {
    n: '9007199254740993',
    d: '2026-12-18T07:05:09.001500',
    v: '("SFO" :airport{city: "San Francisco"})',
    e: '[:flight "SFO"->"JFK" @0 {price: 389.5}]',
    p: '<("SFO" :airport{})<-[:flight@0]-("SEA" :airport{})>',
    l: '[1, "a"]',
  });
});

test('the client frames calls over a real socket and matches answers by sequence id', async () => {
  const sockets = [];
  const fake = net.createServer((socket) => {
    sockets.push(socket);
    let queue = Promise.resolve();
    let buffer = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length >= 4 && buffer.length >= 4 + buffer.readUInt32BE(0)) {
        const size = buffer.readUInt32BE(0);
        const message = new thrift.Reader(buffer.subarray(4, 4 + size)).message();
        buffer = buffer.subarray(4 + size);
        if (message.name === 'signout') continue;
        const w = new thrift.Writer().message(message.name, 2, message.seqid);
        w.field(thrift.T.STRUCT, 0);
        if (message.name === 'authenticate') {
          w.field(thrift.T.I32, 1).i32(0).field(thrift.T.I64, 3).i64(77n).field(thrift.T.I32, 4).i32(3600);
        } else if (message.name === 'verifyClientVersion') {
          w.field(thrift.T.I32, 1).i32(0);
        } else {
          w.field(thrift.T.I32, 1).i32(-1004).field(thrift.T.I64, 2).i64(1n).field(thrift.T.STRING, 5).binary(`SyntaxError: ${message.body[2]}`);
        }
        w.stop().stop();
        const body = w.toBuffer();
        const frame = Buffer.alloc(4);
        frame.writeUInt32BE(body.length);
        // Sent in two pieces, so the client must join them.
        const whole = Buffer.concat([frame, body]);
        queue = queue.then(
          () =>
            new Promise((resolve) => {
              socket.write(whole.subarray(0, 3));
              setTimeout(() => {
                socket.write(whole.subarray(3));
                resolve();
              }, 5);
            }),
        );
      }
    });
  });
  await new Promise((resolve) => fake.listen(0, '127.0.0.1', resolve));
  try {
    const client = new thrift.GraphConnection({ host: '127.0.0.1', port: fake.address().port });
    await client.open();
    assert.deepEqual(await client.verifyClientVersion(), { errorCode: 0, errorMsg: null });
    const auth = await client.authenticate('root', 'nebula');
    assert.equal(auth.sessionId, 77n);
    assert.equal(auth.timeZoneOffsetSeconds, 3600);
    const [a, b] = await Promise.all([client.execute(77n, 'one'), client.execute(77n, 'two')]);
    assert.equal(a.errorMsg, 'SyntaxError: one');
    assert.equal(b.errorMsg, 'SyntaxError: two');
    client.signout(77n);
    client.close();
  } finally {
    sockets.forEach((s) => s.destroy());
    fake.close();
  }
});

test('values read as text: dates, times, durations, maps, sets, geography and nulls', () => {
  assert.equal(display({ kind: 'date', year: 1927, month: 5, day: 7 }), '1927-05-07');
  assert.equal(display({ kind: 'time', hour: 10, minute: 1, sec: 2, microsec: 30 }), '10:01:02.000030');
  // The server's time zone offset is applied, as its console does.
  assert.equal(
    display({ kind: 'datetime', year: 2026, month: 12, day: 31, hour: 23, minute: 30, sec: 0, microsec: 0 }, 3600),
    '2027-01-01T00:30:00.000000',
  );
  assert.equal(durationText({ seconds: 93600n, microseconds: 500000, months: 14 }), 'P1Y2M1DT2H0.5S');
  assert.equal(durationText({ seconds: 0n, microseconds: 0, months: 0 }), 'PT0S');
  assert.equal(display({ kind: 'map', values: { a: I(1), b: S('x') } }), '{a: 1, b: "x"}');
  assert.equal(display({ kind: 'set', values: [I(1), I(2)] }), '{1, 2}');
  assert.equal(display({ kind: 'geography', shape: 'POINT', coords: [{ x: 1.5, y: 2 }] }), 'POINT(1.5 2)');
  assert.equal(display({ kind: 'geography', shape: 'POLYGON', rings: [[{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 0 }]] }), 'POLYGON((0 0, 1 0, 0 0))');
  assert.equal(toCell(N()), null);
  assert.equal(toCell(I(5)), 5);
  assert.equal(toCell(F(Infinity)), 'Infinity');
  assert.equal(toCell({ kind: 'bool', value: false }), false);
});

test('a result keeps its column order, repeats get a suffix, and rows are capped', () => {
  const table = toTable(data(['a', 'a', 'b'], [[I(1), I(2), N()], [I(3), I(4), S('x')]]), 0, 1);
  assert.deepEqual(table.fields.map((f) => f.name), ['a', 'a_2', 'b']);
  assert.deepEqual(table.data, [{ a: 1, a_2: 2, b: null }]);
  assert.equal(table.fields[2].dataTypeName, 'NULL');
  assert.equal(table.rowCount, 1);
});

test('splits statements on top-level semicolons only, and knows nGQL comments', () => {
  assert.deepEqual(splitStatements('USE demo; YIELD "a;b" AS s;\n# note; here\nMATCH (v) RETURN {a: 1} // x;y\n;'), [
    'USE demo',
    'YIELD "a;b" AS s',
    '# note; here\nMATCH (v) RETURN {a: 1} // x;y',
  ]);
  assert.deepEqual(splitStatements('/* only; a comment */'), []);
  // -- is an edge pattern in nGQL, not a comment.
  assert.deepEqual(splitStatements('MATCH (a)--(b) RETURN count(*); YIELD 1'), ['MATCH (a)--(b) RETURN count(*)', 'YIELD 1']);
});

test('the notebook wrapper comes off and the cap becomes LIMIT or | LIMIT', () => {
  assert.deepEqual(studioPaging('SELECT * FROM (\nGO FROM "a" OVER e YIELD dst(edge);\n) AS rs_result LIMIT 50'), {
    text: 'GO FROM "a" OVER e YIELD dst(edge)',
    cap: 50,
  });
  assert.deepEqual(studioPaging('YIELD 1'), { text: 'YIELD 1', cap: null });
  assert.equal(withRowCap('MATCH (v) RETURN v', 5), 'MATCH (v) RETURN v\nLIMIT 5');
  assert.equal(withRowCap('MATCH (v) RETURN v LIMIT 2', 5), 'MATCH (v) RETURN v LIMIT 2');
  assert.equal(withRowCap('MATCH (v) RETURN v.limit AS n', 5), 'MATCH (v) RETURN v.limit AS n\nLIMIT 5');
  assert.equal(withRowCap('GO FROM "a" OVER e YIELD dst(edge) AS d', 5), 'GO FROM "a" OVER e YIELD dst(edge) AS d\n| LIMIT 5');
  assert.equal(withRowCap('LOOKUP ON t YIELD id(vertex) | LIMIT 3', 5), 'LOOKUP ON t YIELD id(vertex) | LIMIT 3');
  assert.equal(withRowCap('MATCH (a) RETURN a UNION MATCH (b) RETURN b', 5), 'MATCH (a) RETURN a UNION MATCH (b) RETURN b');
  assert.equal(withRowCap('SHOW TAGS', 5), 'SHOW TAGS');
  assert.equal(withRowCap('MATCH (v) RETURN v', null), 'MATCH (v) RETURN v');
});

test('Data tree SQL becomes a MATCH on the tag or edge type', () => {
  const select = parseTreeSql('SELECT * FROM `demo`.`airport` LIMIT 100');
  assert.deepEqual({ ...select, items: [...select.items] }, { distinct: false, items: ['*'], space: 'demo', name: 'airport', groupBy: null, limit: 100 });
  assert.equal(
    treeToNgql(select, 'tag', ['name', 'city']),
    'MATCH (v:`airport`)\nRETURN id(v) AS `_vid`, v.`airport`.`name` AS `name`, v.`airport`.`city` AS `city`\nLIMIT 100',
  );
  assert.equal(
    treeToNgql(parseTreeSql('SELECT * FROM `demo`.`flight` LIMIT 5'), 'edge', ['carrier']),
    'MATCH ()-[e:`flight`]->()\nRETURN src(e) AS `_src`, dst(e) AS `_dst`, rank(e) AS `_rank`, e.`carrier` AS `carrier`\nLIMIT 5',
  );
  assert.equal(treeToNgql(parseTreeSql('SELECT COUNT(*) AS total_rows FROM `demo`.`airport`'), 'tag', []), 'MATCH (v:`airport`)\nRETURN count(v) AS total_rows');
  assert.equal(
    treeToNgql(parseTreeSql('SELECT `city`, COUNT(*) AS total_rows FROM `demo`.`airport` GROUP BY `city` ORDER BY total_rows DESC LIMIT 10'), 'tag', []),
    'MATCH (v:`airport`)\nRETURN v.`airport`.`city` AS `city`, count(*) AS total_rows\nORDER BY total_rows DESC\nLIMIT 10',
  );
  assert.equal(
    treeToNgql(parseTreeSql('SELECT DISTINCT `_src` FROM `demo`.`flight` LIMIT 10'), 'edge', []),
    'MATCH ()-[e:`flight`]->()\nRETURN DISTINCT src(e) AS `_src`\nLIMIT 10',
  );
  assert.equal(parseTreeSql('MATCH (v) RETURN v'), null);
  assert.equal(quote('a`b'), '`a\\`b`');
});

test('Test Connection signs in, lists spaces, uses the space and signs out', async () => {
  const log = server(demoSpace);
  assert.equal(await testConnection(conn()), true);
  assert.deepEqual(log.statements.map((s) => s.statement), ['SHOW SPACES', 'USE `demo`']);
  assert.deepEqual(log.signouts, [42n]);
  assert.equal(log.connections[0].closed, true);
  assert.deepEqual(log.connections[0].options, { host: 'localhost', port: 9669, ssl: false, rejectUnauthorized: true, timeoutMs: 10000 });
});

test('Test Connection explains a refused sign-in, a missing space and a closed port', async () => {
  server(demoSpace, { auth: { errorCode: -1001, errorMsg: 'Invalid password' } });
  await assert.rejects(testConnection(conn()), /NebulaGraph refused the sign-in: Invalid password/);
  server((statement) => (/^USE/.test(statement) ? fail(-1005, 'SpaceNotFound: SpaceName `nope`') : demoSpace(statement)));
  await assert.rejects(testConnection(conn({ space: 'nope' })), /SpaceNotFound.*List spaces/);
  server(demoSpace);
  await assert.rejects(testConnection(conn({ host: 'refused' })), /Nothing answers at refused:9669.*graphd/);
});

test('a query runs in the chosen space and returns typed rows', async () => {
  const log = server((statement) =>
    /^MATCH/.test(statement) ? ok(data(['city', 'elevation'], [[S('Boston'), I(20)]])) : demoSpace(statement),
  );
  const result = await query(conn(), 'MATCH (v:airport) RETURN v.airport.city AS city, v.airport.elevation_ft AS elevation', {});
  assert.equal(result.success, true, result.error);
  assert.deepEqual(result.data, [{ city: 'Boston', elevation: 20 }]);
  assert.deepEqual(result.fields, [
    { name: 'city', type: -1, dataTypeName: 'STRING' },
    { name: 'elevation', type: -1, dataTypeName: 'INT64' },
  ]);
  assert.deepEqual(log.statements.map((s) => s.statement), ['USE `demo`', 'MATCH (v:airport) RETURN v.airport.city AS city, v.airport.elevation_ft AS elevation']);
  assert.deepEqual(log.signouts, [42n]);
});

test('several statements go in one request; a notebook cell is capped', async () => {
  const log = server((statement) => (/GO FROM/.test(statement) ? ok(data(['d'], [[S('a')], [S('b')], [S('c')]])) : demoSpace(statement)));
  const result = await query(conn({ space: '' }), 'SELECT * FROM (\nUSE demo; GO FROM "SFO" OVER flight YIELD dst(edge) AS d\n) AS rs_result LIMIT 2', {});
  assert.deepEqual(log.statements.map((s) => s.statement), ['USE demo;\nGO FROM "SFO" OVER flight YIELD dst(edge) AS d\n| LIMIT 2']);
  assert.deepEqual(result.data, [{ d: 'a' }, { d: 'b' }]);
});

test('a statement without a result answers one status row', async () => {
  server((statement) => (/^INSERT/.test(statement) ? ok(null, { latencyInUs: 640n }) : demoSpace(statement)));
  const result = await query(conn(), 'INSERT VERTEX airport(name) VALUES "X":("x")', {});
  assert.deepEqual(result.data, [{ status: 'OK', space: 'demo', latency_us: 640 }]);
  assert.deepEqual(await query(conn(), '  # nothing\n', {}), { success: true, data: [], fields: [], rowCount: 0 });
});

test('Data tree SQL runs as a MATCH with the properties in order', async () => {
  const log = server((statement) =>
    /^USE `demo`;\nMATCH \(v:`airport`\)/.test(statement)
      ? ok(data(['_vid', 'name', 'city', 'elevation_ft'], [[S('SFO'), S('San Francisco International'), S('San Francisco'), I(13)]]))
      : demoSpace(statement),
  );
  const result = await query(conn(), 'SELECT * FROM `demo`.`airport` LIMIT 100', {});
  assert.equal(result.success, true, result.error);
  assert.deepEqual(Object.keys(result.data[0]), ['_vid', 'name', 'city', 'elevation_ft']);
  assert.equal(
    log.statements[log.statements.length - 1].statement,
    'USE `demo`;\nMATCH (v:`airport`)\nRETURN id(v) AS `_vid`, v.`airport`.`name` AS `name`, v.`airport`.`city` AS `city`, v.`airport`.`elevation_ft` AS `elevation_ft`\nLIMIT 100',
  );
});

test('errors are NebulaGraph\'s own words, with hints for SQL, console commands and missing indexes', async () => {
  server((statement) => (/^SELECT|^:/.test(statement) ? fail(-1004, 'SyntaxError: syntax error near `SELECT\'') : demoSpace(statement)));
  const sql = await query(conn(), 'SELECT 1', {});
  assert.equal(sql.success, false);
  assert.match(sql.error, /runs nGQL and openCypher, not SQL/);
  const command = await query(conn(), ':play basketballplayer', {});
  assert.match(command.error, /console commands/);
  server((statement) => (/^MATCH/.test(statement) ? fail(-1005, 'IndexNotFound: No valid index found') : demoSpace(statement)));
  const index = await query(conn(), 'MATCH (v:airport) RETURN count(v)', {});
  assert.match(index.error, /CREATE TAG INDEX/);
});

test('Stop answers at once, kills the query from the same session and signs out', async () => {
  let listed = 0;
  const log = server((statement) => {
    if (statement === 'SHOW LOCAL QUERIES') {
      listed += 1;
      return ok(data(['SessionID', 'ExecutionPlanID', 'Query'], [
        [I(42), I(7), S('UNWIND range(1, 100) AS x WAIT')],
        [I(42), I(8), S('SHOW LOCAL QUERIES')],
      ]));
    }
    if (/^KILL/.test(statement)) return ok();
    return demoSpace(statement);
  });
  let cancel;
  const running = query(conn(), 'UNWIND range(1, 100) AS x WAIT', { onCancelable: (fn) => { cancel = fn; } });
  await new Promise((resolve) => setTimeout(resolve, 20));
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  assert.equal(listed, 1);
  const kill = log.statements.find((s) => /^KILL/.test(s.statement));
  assert.equal(kill.statement, 'KILL QUERY (session=42, plan=7)');
  // The kill goes over a second connection, in the run's own session.
  assert.equal(kill.sessionId, 42n);
  assert.notEqual(kill.connection, 0);
  assert.deepEqual(log.signouts, [42n]);
  assert.ok(log.connections.every((c) => c.closed));
});

test('killQueries tries a few times and gives up quietly', async () => {
  server((statement) => (statement === 'SHOW LOCAL QUERIES' ? ok(data(['SessionID', 'ExecutionPlanID', 'Query'], [])) : ok()));
  assert.equal(await killQueries(conn(), 42n), 0);
  server(demoSpace);
  assert.equal(await killQueries(conn({ host: 'refused' }), 42n), 0);
});

test('Stop before the session opens still answers', async () => {
  server(demoSpace);
  const slow = hooks.makeConnection;
  hooks.makeConnection = (options) => {
    const c = slow(options);
    c.open = () => new Promise(() => {});
    return c;
  };
  let cancel;
  const running = query(conn(), 'YIELD 1', { onCancelable: (fn) => { cancel = fn; } });
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
});

test('the Data tree has every space, tags and edge types with keys, types, indexes and counts', async () => {
  server(demoSpace);
  const { tables } = await extractSchema(conn());
  const airport = tables.find((t) => t.schema === 'demo' && t.name === 'airport');
  assert.equal(airport.type, 'TABLE');
  assert.equal(airport.rowCount, 6);
  assert.deepEqual(airport.columns.map((c) => `${c.name}:${c.typeName}`), ['_vid:fixed_string(8)', 'name:string', 'city:string', 'elevation_ft:int64']);
  assert.equal(airport.columns[0].primaryKey, true);
  assert.equal(airport.columns[1].nullable, false);
  assert.deepEqual(airport.columns[0].columnProperties, [{ key: 'kind', value: 'vertex ID' }, { key: 'index', value: 'airport_index' }]);
  assert.deepEqual(airport.columns[2].columnProperties, [
    { key: 'kind', value: 'property' },
    { key: 'comment', value: 'City served' },
    { key: 'index', value: 'airport_by_city' },
  ]);
  assert.deepEqual(airport.columns[3].columnProperties[1], { key: 'default', value: '0' });
  const flight = tables.find((t) => t.schema === 'demo' && t.name === 'flight');
  assert.deepEqual(flight.columns.map((c) => c.name), ['_src', '_dst', '_rank', 'carrier']);
  assert.deepEqual(flight.columns.slice(0, 3).map((c) => c.primaryKeySequenceId), [1, 2, 3]);
  assert.ok(tables.some((t) => t.schema === 'other'));
});

test('a space that cannot be read is left out, unless it is the chosen one', async () => {
  server((statement) => {
    if (statement === 'USE `other`') return fail(-1008, 'PermissionError: No permission to read space.');
    return demoSpace(statement);
  });
  const { tables } = await extractSchema(conn({ space: '' }));
  assert.ok(!tables.some((t) => t.schema === 'other'));
  await assert.rejects(extractSchema(conn({ space: 'other' })), /PermissionError/);
});

test('the space picker lists spaces in order', async () => {
  server(demoSpace);
  assert.deepEqual(await listSpaces(conn()), ['demo', 'other']);
  await assert.rejects(listSpaces(conn({ host: '' })), /Host is required/);
});

test('messages for unreachable hosts, TLS mismatches and certificates', () => {
  const c = conn({ host: 'graph.local', port: 29669 });
  assert.match(messageOf(Object.assign(new Error('x'), { code: 'ENOTFOUND' }), c), /graph.local was not found/);
  assert.match(messageOf(Object.assign(new Error('x'), { code: 'ETIMEDOUT' }), c), /within 10 seconds/);
  assert.match(messageOf(Object.assign(new Error('NebulaGraph closed the connection'), { code: 'ECONNRESET' }), c), /Use TLS/);
  assert.match(messageOf(new Error('self-signed certificate'), c), /Trust the server certificate/);
  assert.match(messageOf(Object.assign(new Error('Session not existed!'), { nebulaCode: -1002 }), c), /run the query again/);
});

test('names, targets and the assistant hint', () => {
  assert.equal(sameTarget(conn(), conn({ host: 'LOCALHOST' })), true);
  assert.equal(sameTarget(conn(), conn({ space: 'other' })), false);
  assert.equal(nameHint(conn()), 'demo');
  assert.equal(nameHint(conn({ space: '', host: 'graph.example.com' })), 'graph');
  assert.match(agentHint(), /nGQL/);
  assert.match(agentHint(), /v\.tag\.prop/);
  assert.equal(MAX_ROWS, 10000);
});
