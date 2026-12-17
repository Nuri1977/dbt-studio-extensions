// The main half against a stand-in for ksqlDB's REST API: what Studio is
// given, statements, pull and push queries over /query-stream, the row and
// time limits, Stop, PRINT, /ksql answers, the Data tree and errors.
const test = require('node:test');
const assert = require('node:assert/strict');

const extension = require('../main.js');
const {
  descriptor,
  validate,
  test: testConnection,
  query,
  extractSchema,
  describeServer,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  requestOptions,
  parseJson,
  splitStatements,
  kindOf,
  studioPaging,
  withLimit,
  studioRefs,
  typeText,
  printRow,
  notHttp2,
  setTransport,
} = extension.internals;


const conn = (extra = {}) => ({ type: 'ksqldb', name: 'local', host: 'localhost', port: 8088, ssl: false, ...extra });
const json = (value, status = 200) => ({ status, headers: {}, body: typeof value === 'string' ? value : JSON.stringify(value) });
const statementOf = (call) => JSON.parse(call.body).ksql;

// A stand-in server. `ksql(statement, payload)` answers /ksql; `stream(sql,
// payload)` answers /query-stream with { lines, hang } (hang: wait for the
// request to be dropped after the lines).
const fake = ({ ksql = () => [], stream = () => ({ lines: [] }), info } = {}) => {
  const calls = [];
  setTransport(async (options, body, { signal, onLine, queryIdOf } = {}) => {
    const call = { options, body, path: options.path, payload: body ? JSON.parse(body) : null };
    // The query id /close-query is sent with when the stream is stopped.
    const closed = () => {
      call.dropped = true;
      call.closedId = queryIdOf ? queryIdOf() : undefined;
    };
    calls.push(call);
    if (options.path === '/info') return json(info || { KsqlServerInfo: { version: '0.29.0', kafkaClusterId: 'k1', ksqlServiceId: 'studio_', serverStatus: 'RUNNING' } });
    if (options.path === '/ksql') {
      const answer = ksql(call.payload.ksql.replace(/;$/, ''), call.payload);
      return answer && answer.status ? answer : json(answer);
    }
    const answer = stream(call.payload.sql.replace(/;$/, ''), call.payload);
    if (answer.status) return answer;
    if (answer.delay) await new Promise((resolve) => setTimeout(resolve, answer.delay));
    for (const line of answer.lines) {
      if (onLine(typeof line === 'string' ? line : JSON.stringify(line)) === false) {
        closed();
        return { status: 200, headers: {}, body: '', stopped: true };
      }
    }
    if (answer.hang) {
      await new Promise((resolve, reject) => {
        const stop = () => {
          closed();
          reject(Object.assign(new Error('Query cancelled'), { cancelled: true }));
        };
        if (signal.aborted) stop();
        else signal.addEventListener('abort', stop, { once: true });
      });
    }
    return { status: 200, headers: {}, body: '' };
  });
  return calls;
};

const FLIGHTS_HEADER = {
  queryId: 'transient_FLIGHTS_1',
  columnNames: ['FLIGHT_ID', 'CARRIER', 'DEP_DELAY', 'DEP_TIME'],
  columnTypes: ['STRING', 'STRING', 'INTEGER', 'TIMESTAMP'],
};
const flightRow = (i) => [`AA${100 + i}`, 'AA', i, '2026-12-01T08:00:00.000'];

test('the descriptor: ksqlDB, no dbt profile, backtick quotes, names folded to upper case', () => {
  assert.equal(descriptor.type, 'ksqldb');
  assert.equal(descriptor.displayName, 'ksqlDB');
  assert.equal(descriptor.capabilities.dbt, false);
  assert.deepEqual(descriptor.sql.rules, { quote: 'backtick', folding: 'upper', limit: 'limit' });
});

test('activate registers the connection type and the Check server channel', async () => {
  const registered = [];
  const handlers = {};
  extension.activate({
    connections: { register: (item) => registered.push(item) },
    ipc: { handle: (channel, fn) => (handlers[channel] = fn) },
    log: { info() {} },
  });
  assert.equal(registered.length, 1);
  ['validate', 'test', 'query', 'extractSchema', 'sameTarget', 'nameHint', 'agentHint', 'dispose'].forEach((key) =>
    assert.equal(typeof registered[0][key], 'function', key),
  );
  fake({ ksql: (s) => (s === 'SHOW STREAMS' ? [{ '@type': 'streams', streams: [{ name: 'FLIGHTS' }] }] : [{ '@type': 'tables', tables: [] }]) });
  const answer = await handlers['ksqldb:server-info']({}, conn());
  assert.equal(answer.ok, true);
  assert.deepEqual(answer.items, ['ksqlDB 0.29.0 (RUNNING)', 'Service id: studio_', 'Kafka cluster: k1', '1 streams, 0 tables']);
  const bad = await handlers['ksqldb:server-info']({}, { host: '' });
  assert.deepEqual(bad, { ok: false, error: 'Host is required' });
});

test('validate checks the host, the port and where push queries start', async () => {
  await validate(conn());
  await validate(conn({ port: '' }));
  await assert.rejects(validate(conn({ host: ' ' })), /Host is required/);
  await assert.rejects(validate(conn({ port: 70000 })), /Port must be/);
  await assert.rejects(validate(conn({ offsetReset: 'middle' })), /earliest, latest/);
});

test('requests: Basic auth only with a user, HTTPS with an optional trusted certificate', () => {
  const plain = requestOptions(conn({ host: 'http://ksql.local/' }), 'POST', '/ksql');
  assert.equal(plain.protocol, 'http:');
  assert.equal(plain.hostname, 'ksql.local');
  assert.equal(plain.headers.Authorization, undefined);
  const signed = requestOptions(conn({ ssl: true, trustServerCertificate: true, username: 'KEY', password: 'SECRET' }), 'POST', '/ksql');
  assert.equal(signed.protocol, 'https:');
  assert.equal(signed.rejectUnauthorized, false);
  assert.equal(signed.headers.Authorization, `Basic ${Buffer.from('KEY:SECRET').toString('base64')}`);
  assert.equal(requestOptions(conn({ ssl: true }), 'GET', '/info').rejectUnauthorized, true);
});

test('BIGINT past 2^53 keeps every digit; other numbers stay numbers', () => {
  assert.deepEqual(parseJson('[9007199254740993, 12, -1.5, "9007199254740993x", 123456789012345]'), [
    '9007199254740993',
    12,
    -1.5,
    '9007199254740993x',
    123456789012345,
  ]);
});

test('statements are split on ; outside strings, names and comments, and sorted by kind', () => {
  assert.deepEqual(splitStatements("SELECT 'a;b' FROM `x;y`; -- one; more\nSHOW STREAMS;\n/* only ; */"), [
    "SELECT 'a;b' FROM `x;y`",
    '-- one; more\nSHOW STREAMS',
  ]);
  assert.equal(kindOf('SELECT * FROM flights_by_carrier'), 'pull');
  assert.equal(kindOf('SELECT * FROM flights EMIT CHANGES LIMIT 3'), 'push');
  assert.equal(kindOf("SELECT 'EMIT CHANGES' FROM t"), 'pull');
  assert.equal(kindOf("PRINT 'flights' FROM BEGINNING"), 'print');
  assert.equal(kindOf("SET 'auto.offset.reset'='latest'"), 'set');
  assert.equal(kindOf('DESCRIBE flights'), 'ksql');
});

test("Studio's notebook wrapper becomes LIMIT n, after EMIT CHANGES", () => {
  const paged = studioPaging('SELECT * FROM (\nSELECT * FROM flights EMIT CHANGES;\n) AS rs_result LIMIT 5');
  assert.deepEqual(paged, { sql: 'SELECT * FROM flights EMIT CHANGES', cap: 5 });
  assert.equal(withLimit(paged.sql, 5), 'SELECT * FROM flights EMIT CHANGES\nLIMIT 5');
  assert.equal(withLimit('SELECT * FROM t LIMIT 2', 5), 'SELECT * FROM t LIMIT 2');
  assert.deepEqual(studioPaging('SHOW STREAMS'), { sql: 'SHOW STREAMS', cap: null });
});

test("the Data tree's STREAMS. and TABLES. go, a topic is read with PRINT", () => {
  assert.equal(studioRefs('SELECT * FROM STREAMS.FLIGHTS\nLIMIT 100'), 'SELECT * FROM FLIGHTS\nLIMIT 100');
  assert.equal(
    studioRefs('SELECT * FROM `TABLES`.`flights by carrier` t JOIN streams.x s ON 1=1'),
    'SELECT * FROM `flights by carrier` t JOIN x s ON 1=1',
  );
  assert.equal(studioRefs("SELECT 'FROM STREAMS.X' FROM y"), "SELECT 'FROM STREAMS.X' FROM y");
  assert.equal(studioRefs('SELECT * FROM TOPICS.`flights`\nLIMIT 100'), "PRINT 'flights' FROM BEGINNING LIMIT 100");
  assert.throws(() => studioRefs('SELECT a FROM TOPICS.`flights` WHERE x = 1'), /PRINT 'topic' FROM BEGINNING/);
});

test("types read the way ksqlDB writes them", () => {
  assert.equal(typeText({ type: 'STRING' }), 'STRING');
  assert.equal(typeText({ type: 'DECIMAL', parameters: { precision: 10, scale: 2 } }), 'DECIMAL(10, 2)');
  assert.equal(typeText({ type: 'ARRAY', memberSchema: { type: 'DOUBLE' } }), 'ARRAY<DOUBLE>');
  assert.equal(typeText({ type: 'MAP', memberSchema: { type: 'INTEGER' } }), 'MAP<STRING, INTEGER>');
  assert.equal(
    typeText({ type: 'STRUCT', fields: [{ name: 'A', schema: { type: 'INTEGER' } }, { name: 'B', schema: { type: 'STRING' } }] }),
    'STRUCT<`A` INTEGER, `B` STRING>',
  );
});

test('a pull query reads the header and rows of /query-stream', async () => {
  const calls = fake({
    stream: () => ({
      lines: [
        { queryId: 'q1', columnNames: ['CARRIER', 'FLIGHTS', 'BIG', 'S'], columnTypes: ['STRING', 'BIGINT', 'BIGINT', 'STRUCT<`A` INTEGER>'] },
        '["AA",3,9007199254740993,{"A":1}]',
        '["DL",2,1,null]',
      ],
    }),
  });
  const result = await query(conn(), 'SELECT * FROM flights_by_carrier;');
  assert.equal(result.success, true);
  assert.deepEqual(result.fields, [
    { name: 'CARRIER', type: 'STRING' },
    { name: 'FLIGHTS', type: 'BIGINT' },
    { name: 'BIG', type: 'BIGINT' },
    { name: 'S', type: 'STRUCT<`A` INTEGER>' },
  ]);
  assert.deepEqual(result.data[0], { CARRIER: 'AA', FLIGHTS: 3, BIG: '9007199254740993', S: '{"A":1}' });
  assert.equal(result.rowCount, 2);
  assert.equal(calls[0].path, '/query-stream');
  assert.equal(calls[0].options.method, 'POST');
  assert.deepEqual(calls[0].payload, { sql: 'SELECT * FROM flights_by_carrier;', properties: { 'auto.offset.reset': 'earliest' } });
});

test('a push query stops at the row limit and is closed with its id', async () => {
  const lines = [FLIGHTS_HEADER, ...Array.from({ length: 10 }, (_, i) => flightRow(i))];
  const calls = fake({ stream: () => ({ lines, hang: true }) });
  const result = await query(conn({ pushRowLimit: 3, offsetReset: 'latest' }), 'SELECT * FROM flights EMIT CHANGES');
  assert.equal(result.success, true);
  assert.equal(result.rowCount, 3);
  assert.equal(calls[0].dropped, true);
  assert.equal(calls[0].closedId, 'transient_FLIGHTS_1');
  assert.equal(calls[0].payload.properties['auto.offset.reset'], 'latest');
  // Nothing else is sent: no TERMINATE.
  assert.equal(calls.length, 1);
});

test('a push query stops at the time limit with the rows that came', async () => {
  const calls = fake({ stream: () => ({ lines: [FLIGHTS_HEADER, flightRow(1), flightRow(2)], hang: true }) });
  const started = Date.now();
  const result = await query(conn({ pushSeconds: 0.2 }), 'SELECT * FROM flights EMIT CHANGES');
  assert.equal(result.success, true);
  assert.equal(result.rowCount, 2);
  assert.ok(Date.now() - started < 2000);
  assert.equal(calls[0].closedId, 'transient_FLIGHTS_1');
});

test('Stop closes the running query', async () => {
  const calls = fake({ stream: () => ({ lines: [FLIGHTS_HEADER], hang: true }) });
  let stop;
  const running = query(conn({ pushSeconds: 60 }), 'SELECT * FROM flights EMIT CHANGES', { onCancelable: (fn) => (stop = fn) });
  await new Promise((resolve) => setTimeout(resolve, 20));
  await stop();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  assert.equal(calls[0].closedId, 'transient_FLIGHTS_1');
  assert.equal(calls.length, 1);
});

test('Stop before the header waits for it, then closes the query with its id', async () => {
  const calls = fake({ stream: () => ({ lines: [FLIGHTS_HEADER], hang: true, delay: 100 }) });
  let stop;
  const running = query(conn({ pushSeconds: 60 }), 'SELECT * FROM flights EMIT CHANGES', { onCancelable: (fn) => (stop = fn) });
  await new Promise((resolve) => setTimeout(resolve, 10));
  await stop();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  assert.equal(calls[0].closedId, 'transient_FLIGHTS_1');
});

test('a server without HTTP/2 is read over HTTP/1.1', async () => {
  const paths = [];
  setTransport(
    async (options, body, { onLine }) => {
      paths.push(`http1 ${options.path}`);
      ['{"queryId":"q","columnNames":["X"],"columnTypes":["INTEGER"]}', '[1]'].forEach(onLine);
      return { status: 200, headers: {}, body: '' };
    },
    async (options) => {
      paths.push(`http2 ${options.path}`);
      throw Object.assign(new Error('Protocol error'), { code: 'ERR_HTTP2_ERROR', beforeResponse: true });
    },
  );
  const result = await query(conn(), 'SELECT * FROM t');
  assert.deepEqual(result.data, [{ X: 1 }]);
  assert.deepEqual(paths, ['http2 /query-stream', 'http1 /query-stream']);
  assert.equal(notHttp2({ code: 'ECONNREFUSED', beforeResponse: true }), false);
  assert.equal(notHttp2({ code: 'ERR_HTTP2_STREAM_ERROR', beforeResponse: false }), false);
});

test("a notebook cell gets LIMIT n and at most n rows", async () => {
  const calls = fake({ stream: () => ({ lines: [FLIGHTS_HEADER, flightRow(1), flightRow(2), flightRow(3)] }) });
  const result = await query(conn(), 'SELECT * FROM (\nSELECT * FROM STREAMS.FLIGHTS\n) AS rs_result LIMIT 2');
  assert.equal(calls[0].payload.sql, 'SELECT * FROM FLIGHTS\nLIMIT 2;');
  assert.equal(result.rowCount, 2);
});

test('SHOW and DESCRIBE answers of /ksql become rows, key columns marked', async () => {
  fake({
    ksql: (s) => {
      if (s === 'SHOW STREAMS') {
        return [{ '@type': 'streams', streams: [{ type: 'STREAM', name: 'FLIGHTS', topic: 'flights', keyFormat: 'KAFKA', valueFormat: 'JSON', isWindowed: false }] }];
      }
      if (s === 'SHOW TOPICS') return [{ '@type': 'kafka_topics', topics: [{ name: 'flights', replicaInfo: [1] }] }];
      return [
        {
          '@type': 'sourceDescription',
          sourceDescription: {
            name: 'FLIGHTS',
            fields: [
              { name: 'FLIGHT_ID', schema: { type: 'STRING' }, type: 'KEY' },
              { name: 'DEP_DELAY', schema: { type: 'INTEGER' } },
            ],
          },
        },
      ];
    },
  });
  const streams = await query(conn(), 'SHOW STREAMS');
  assert.deepEqual(streams.data, [{ type: 'STREAM', name: 'FLIGHTS', topic: 'flights', keyFormat: 'KAFKA', valueFormat: 'JSON', isWindowed: false }]);
  assert.deepEqual((await query(conn(), 'SHOW TOPICS')).data, [{ name: 'flights', partitions: 1, replicas: 1 }]);
  const described = await query(conn(), 'DESCRIBE flights');
  assert.deepEqual(described.data, [
    { column: 'FLIGHT_ID', type: 'STRING', key: 'KEY' },
    { column: 'DEP_DELAY', type: 'INTEGER', key: '' },
  ]);
});

test('a run of statements: SET carries over, CREATE reports its status and command number', async () => {
  const payloads = [];
  const calls = fake({
    ksql: (s, payload) => {
      payloads.push(payload);
      return [{ '@type': 'currentStatus', commandId: 'stream/X/create', commandStatus: { status: 'SUCCESS', message: 'Stream created' }, commandSequenceNumber: 7 }];
    },
    stream: () => ({ lines: [{ queryId: 'q', columnNames: ['X'], columnTypes: ['INTEGER'] }, '[1]'] }),
  });
  const result = await query(
    conn(),
    "SET 'auto.offset.reset' = 'latest';\nCREATE STREAM x (a INT) WITH (KAFKA_TOPIC='x', VALUE_FORMAT='JSON', PARTITIONS=1);\nINSERT INTO x (a) VALUES (1);\nSELECT * FROM x",
  );
  assert.equal(result.success, true);
  assert.deepEqual(result.data, [{ X: 1 }]);
  assert.equal(payloads[0].streamsProperties['auto.offset.reset'], 'latest');
  assert.equal(payloads[0].commandSequenceNumber, undefined);
  assert.equal(payloads[1].commandSequenceNumber, 7);
  assert.equal(calls[calls.length - 1].payload.properties['auto.offset.reset'], 'latest');
  fake({ ksql: () => [{ '@type': 'currentStatus', commandId: 'c', commandStatus: { status: 'SUCCESS', message: 'Stream created' } }] });
  assert.deepEqual((await query(conn(), 'CREATE STREAM y (a INT) WITH (KAFKA_TOPIC=\'y\', VALUE_FORMAT=\'JSON\', PARTITIONS=1)')).data, [
    { status: 'SUCCESS', message: 'Stream created', commandId: 'c' },
  ]);
  assert.match((await query(conn(), 'SET auto.offset.reset = latest')).error, /SET 'property' = 'value'/);
});

test('PRINT reads a topic as rowtime, key, value and partition rows', async () => {
  const line = 'rowtime: 2026/12/01 08:00:00.000 Z, key: AA100, value: {"CARRIER":"AA","DEP_DELAY":5}, partition: 0';
  assert.deepEqual(printRow(line), { rowtime: '2026/12/01 08:00:00.000 Z', key: 'AA100', value: '{"CARRIER":"AA","DEP_DELAY":5}', partition: 0 });
  const calls = fake({ stream: () => ({ lines: ['Key format: KAFKA_STRING', 'Value format: JSON', line, line], hang: true }), ksql: () => [] });
  const result = await query(conn({ pushRowLimit: 2 }), "PRINT 'flights' FROM BEGINNING");
  assert.deepEqual(result.fields.map((f) => f.name), ['rowtime', 'key', 'value', 'partition']);
  assert.equal(result.rowCount, 2);
  assert.equal(calls[0].dropped, true);
});

test('errors read the way ksqlDB says them', async () => {
  fake({
    stream: () =>
      json({ '@type': 'statement_error', error_code: 40001, message: "Line: 1, Col: 15: FLIGHTZ does not exist." }, 400),
    ksql: () => json({ '@type': 'statement_error', error_code: 40001, message: 'Exception while preparing statement: NOPE does not exist.' }, 400),
  });
  assert.deepEqual(await query(conn(), 'SELECT * FROM flightz'), { success: false, error: 'Line: 1, Col: 15: FLIGHTZ does not exist.' });
  assert.match((await query(conn(), 'DESCRIBE nope')).error, /NOPE does not exist/);
  fake({ ksql: () => json('', 401) });
  assert.equal((await query(conn(), 'SHOW STREAMS')).error, 'The user name or password was not accepted');
  fake({ stream: () => ({ lines: [FLIGHTS_HEADER, { '@type': 'generic_error', error_code: 50000, message: 'Query failed' }] }) });
  assert.equal((await query(conn(), 'SELECT * FROM flights')).error, 'Query failed');
  assert.match(messageOf({ code: 'ECONNREFUSED', address: '127.0.0.1', port: 8088 }), /Nothing answers at 127\.0\.0\.1:8088\. Is ksqlDB running/);
  assert.match(messageOf(new Error('self-signed certificate')), /Trust the server certificate/);
});

test('Test Connection reads /info and runs SHOW STREAMS', async () => {
  const calls = fake({ ksql: () => [{ '@type': 'streams', streams: [] }] });
  assert.equal(await testConnection(conn()), true);
  assert.deepEqual(calls.map((c) => c.path), ['/info', '/ksql']);
  assert.equal(statementOf(calls[1]), 'SHOW STREAMS;');
  fake({ ksql: () => json('', 401) });
  await assert.rejects(testConnection(conn({ username: 'x', password: 'y' })), /not accepted/);
});

test('the Data tree: streams as tables, tables as views with their key, topics with PRINT columns', async () => {
  const field = (name, type, key) => ({ name, schema: { type }, ...(key ? { type: 'KEY' } : {}) });
  fake({
    ksql: (s) => {
      if (s === 'SHOW STREAMS EXTENDED') {
        return [{ '@type': 'source_descriptions', sourceDescriptions: [{ name: 'FLIGHTS', fields: [field('FLIGHT_ID', 'STRING', true), field('DEP_DELAY', 'INTEGER')] }] }];
      }
      if (s === 'SHOW TABLES EXTENDED') {
        return [{ '@type': 'source_descriptions', sourceDescriptions: [{ name: 'FLIGHTS_BY_CARRIER', fields: [field('CARRIER', 'STRING', true), field('FLIGHTS', 'BIGINT')] }] }];
      }
      return [{ '@type': 'kafka_topics', topics: [{ name: 'flights', replicaInfo: [1] }, { name: '_ksql_internal_cmd', replicaInfo: [1] }] }];
    },
  });
  const { tables } = await extractSchema(conn());
  assert.deepEqual(tables.map((t) => [t.schema, t.name, t.type]), [
    ['STREAMS', 'FLIGHTS', 'TABLE'],
    ['TABLES', 'FLIGHTS_BY_CARRIER', 'VIEW'],
    ['TOPICS', 'flights', 'TABLE'],
  ]);
  const [stream, table, topic] = tables;
  assert.equal(stream.columns[0].primaryKey, false);
  assert.deepEqual(stream.columns[0].columnProperties, [{ key: 'key', value: 'true' }]);
  assert.equal(table.columns[0].primaryKey, true);
  assert.equal(table.columns[0].primaryKeySequenceId, 1);
  assert.equal(table.columns[1].primaryKey, false);
  assert.deepEqual(topic.columns.map((c) => c.name), ['rowtime', 'key', 'value', 'partition']);
});

test('the server facts, sameTarget, nameHint and the agent hint', async () => {
  fake({ ksql: (s) => (s === 'SHOW STREAMS' ? [{ '@type': 'streams', streams: [] }] : [{ '@type': 'tables', tables: [{}, {}] }]) });
  assert.equal((await describeServer(conn()))[3], '0 streams, 2 tables');
  assert.equal(sameTarget(conn(), conn({ host: 'LOCALHOST', name: 'other' })), true);
  assert.equal(sameTarget(conn(), conn({ port: 28088 })), false);
  assert.equal(nameHint(conn({ host: 'ksql.example.com' })), 'ksql');
  assert.match(agentHint(), /EMIT CHANGES/);
  assert.match(agentHint(), /never with a schema/);
});
