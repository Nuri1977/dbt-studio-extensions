const test = require('node:test');
const assert = require('node:assert/strict');
const extension = require('../main.js');

const m = extension.internals;
const { types } = m;
const T = types.dataTypes;

// A stand-in for the driver's Client: answers from `pages` by statement.
const fakeClient = (answer) => {
  const calls = [];
  return {
    calls,
    connect: async () => {},
    shutdown: async () => {},
    execute: async (cql, params, options) => {
      calls.push({ cql, options });
      return answer(cql, options, calls.length);
    },
  };
};
const useClient = (client) => {
  m.clients.clear();
  m.hooks.makeClient = () => client;
};

test('no dbt: the descriptor says so and no rosetta.dbt block is registered', () => {
  assert.equal(m.descriptor.capabilities.dbt, false);
  let registered;
  const handlers = {};
  extension.activate({
    connections: { register: (item) => { registered = item; } },
    ipc: { handle: (name, fn) => { handlers[name] = fn; } },
    log: { info() {} },
  });
  assert.deepEqual(Object.keys(registered.integrations), ['rosetta.rosetta-cli']);
  assert.equal(typeof handlers['scylladb:list-keyspaces'], 'function');
  assert.equal(typeof handlers['scylladb:server-info'], 'function');
});

test('validate: contact points, port and the login', async () => {
  await assert.rejects(m.validate({ host: ' ' }), /Host is required/);
  await assert.rejects(m.validate({ host: 'tcp://h' }), /host names only/);
  await assert.rejects(m.validate({ host: 'h', port: 0.5 }), /Port/);
  await assert.rejects(m.validate({ host: 'h', authType: 'password' }), /User is required/);
  await m.validate({ host: 'a, b', port: 9042 });
});

test('driver options: contact points, data center, keyspace, login, TLS, consistency', () => {
  const options = m.clientOptions({
    host: 'n1, n2',
    port: 9142,
    localDataCenter: 'dc2',
    keyspace: 'demo',
    authType: 'password',
    username: 'u',
    password: 'p',
    ssl: true,
    trustServerCertificate: true,
    consistency: 'LOCAL_QUORUM',
  });
  assert.deepEqual(options.contactPoints, ['n1', 'n2']);
  assert.equal(options.protocolOptions.port, 9142);
  assert.equal(options.localDataCenter, 'dc2');
  assert.equal(options.keyspace, 'demo');
  assert.deepEqual(options.credentials, { username: 'u', password: 'p' });
  assert.deepEqual(options.sslOptions, { rejectUnauthorized: false });
  assert.equal(options.queryOptions.consistency, types.consistencies.localQuorum);
  const plain = m.clientOptions({ host: 'h' });
  assert.equal(plain.localDataCenter, 'datacenter1');
  assert.equal(plain.credentials, undefined);
  assert.equal(plain.queryOptions.consistency, types.consistencies.localOne);
});

test('the JDBC URL for the Rosetta CLI (Cassandra JDBC wrapper)', () => {
  assert.equal(
    m.rosettaSupport.toJdbcUrl({ host: 'a, b', keyspace: 'demo', localDataCenter: 'dc1' }),
    'jdbc:cassandra://a:9042--b:9042/demo?localdatacenter=dc1',
  );
  assert.match(m.rosettaSupport.toJdbcUrl({ host: 'h', ssl: true }), /enablessl=true/);
});

test('values: exact bigint and varint, decimals, dates, UUIDs, blobs and collections', () => {
  assert.equal(m.toCell(types.Long.fromString('9007199254740993')), '9007199254740993');
  assert.equal(m.toCell(types.Long.fromNumber(42)), 42);
  assert.equal(m.toCell(types.Integer.fromString('123456789012345678901234567890')), '123456789012345678901234567890');
  assert.equal(m.toCell(types.BigDecimal.fromString('12.50')), '12.50');
  assert.equal(m.toCell(types.LocalDate.fromString('2026-12-01')), '2026-12-01');
  assert.equal(m.toCell(new Date('2026-12-01T10:00:00Z')), '2026-12-01T10:00:00.000Z');
  assert.equal(m.toCell(Buffer.from([1, 171])), '0x01AB');
  assert.equal(m.toCell(types.Uuid.fromString('9f497b6e-8214-4dbb-8d1f-284b95722e49')), '9f497b6e-8214-4dbb-8d1f-284b95722e49');
  assert.equal(m.toCell(['a', 'b']), '["a","b"]');
  assert.equal(m.toCell({ src: 'ad', n: types.Long.fromNumber(2) }), '{"src":"ad","n":2}');
  assert.equal(m.toCell(new types.Tuple('x', 1)), '["x",1]');
  assert.equal(m.toCell(null), null);
});

test('type names: collections and tuples spelled as in CQL', () => {
  assert.equal(m.typeName({ code: T.varchar }), 'text');
  assert.equal(m.typeName({ code: T.list, info: { code: T.int } }), 'list<int>');
  assert.equal(m.typeName({ code: T.map, info: [{ code: T.text }, { code: T.bigint }] }), 'map<text, bigint>');
  assert.equal(m.typeName({ code: T.tuple, info: [{ code: T.text }, { code: T.int }] }), 'tuple<text, int>');
});

test('notebook cap: LIMIT on the query itself, before ALLOW FILTERING', () => {
  const wrap = (sql) => `SELECT * FROM (\n${sql}\n) AS rs_result LIMIT 100`;
  assert.equal(m.studioPaging(wrap('SELECT * FROM t')), 'SELECT * FROM t\nLIMIT 100');
  assert.equal(m.studioPaging(wrap("SELECT * FROM t WHERE c = 'x' ALLOW FILTERING;")), "SELECT * FROM t WHERE c = 'x'\nLIMIT 100 ALLOW FILTERING");
  assert.equal(m.studioPaging(wrap('SELECT * FROM t LIMIT 5')), 'SELECT * FROM t LIMIT 5');
  assert.equal(m.studioPaging(wrap('SELECT * FROM t PER PARTITION LIMIT 1')), 'SELECT * FROM t PER PARTITION LIMIT 1\nLIMIT 100');
  assert.equal(m.studioPaging(wrap('DESCRIBE TABLES')), 'DESCRIBE TABLES');
  assert.equal(m.studioPaging('SELECT 1'), 'SELECT 1');
});

test('statements split at semicolons outside strings, $$ bodies and comments', () => {
  assert.deepEqual(
    m.splitStatements("INSERT INTO t (a) VALUES ('x;y'); // note; here\nCREATE FUNCTION f() RETURNS NULL ON NULL INPUT RETURNS int LANGUAGE java AS $$ return 1; $$;\nSELECT * FROM t"),
    [
      "INSERT INTO t (a) VALUES ('x;y')",
      '// note; here\nCREATE FUNCTION f() RETURNS NULL ON NULL INPUT RETURNS int LANGUAGE java AS $$ return 1; $$',
      'SELECT * FROM t',
    ],
  );
});

test('a query reads its rows a page at a time and names repeated columns', async () => {
  const client = fakeClient((_cql, options, n) => ({
    columns: [
      { name: 'id', type: { code: T.bigint } },
      { name: 'id', type: { code: T.bigint } },
    ],
    rows: [{ id: types.Long.fromNumber(n) }],
    pageState: n < 3 ? `page${n}` : undefined,
  }));
  useClient(client);
  const result = await m.query({ host: 'h' }, 'SELECT id, id FROM t');
  assert.equal(result.success, true);
  assert.deepEqual(result.data, [{ id: 1, id_2: 1 }, { id: 2, id_2: 2 }, { id: 3, id_2: 3 }]);
  assert.deepEqual(result.fields.map((f) => f.dataTypeName), ['bigint', 'bigint']);
  assert.deepEqual(client.calls.map((c) => c.options.pageState), [undefined, 'page1', 'page2']);
  assert.equal(client.calls[0].options.prepare, false);
});

test('a script runs statement by statement and shows the last result', async () => {
  const client = fakeClient((cql) => (cql.startsWith('SELECT') ? { columns: [{ name: 'n', type: { code: T.int } }], rows: [{ n: 1 }] } : {}));
  useClient(client);
  const result = await m.query({ host: 'h' }, "INSERT INTO t (a) VALUES (1);\nSELECT n FROM t;");
  assert.deepEqual(result.data, [{ n: 1 }]);
  assert.deepEqual(client.calls.map((c) => c.cql), ['INSERT INTO t (a) VALUES (1)', 'SELECT n FROM t']);
});

test('Stop answers at once and reads no more pages', async () => {
  let release;
  const client = fakeClient(() => new Promise((resolve) => { release = resolve; }));
  useClient(client);
  let cancel;
  const running = m.query({ host: 'h' }, 'SELECT * FROM big', { onCancelable: (fn) => { cancel = fn; } });
  while (!release) await new Promise((resolve) => setTimeout(resolve, 2));
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  release({ columns: [], rows: [], pageState: 'more' });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(client.calls.length, 1);
});

test('the Data tree: key columns first and marked, system keyspaces hidden', async () => {
  const client = fakeClient((cql) => {
    if (/system_schema\.tables/.test(cql)) {
      return { rows: [{ keyspace_name: 'demo', table_name: 'orders' }, { keyspace_name: 'system', table_name: 'local' }] };
    }
    if (/system_schema\.views/.test(cql)) return { rows: [{ keyspace_name: 'demo', view_name: 'by_day' }] };
    if (/system_schema\.indexes/.test(cql)) return { rows: [] };
    return {
      rows: [
        { keyspace_name: 'demo', table_name: 'orders', column_name: 'amount', kind: 'regular', position: -1, type: 'decimal' },
        { keyspace_name: 'demo', table_name: 'orders', column_name: 'placed', kind: 'clustering', position: 0, type: 'date' },
        { keyspace_name: 'demo', table_name: 'orders', column_name: 'customer', kind: 'partition_key', position: 0, type: 'text' },
        { keyspace_name: 'system', table_name: 'local', column_name: 'key', kind: 'partition_key', position: 0, type: 'text' },
      ],
    };
  });
  useClient(client);
  const { tables } = await m.extractSchema({ host: 'h' });
  assert.deepEqual(tables.map((t) => [t.schema, t.name, t.type]), [['demo', 'by_day', 'VIEW'], ['demo', 'orders', 'TABLE']]);
  assert.deepEqual(
    tables[1].columns.map((c) => [c.name, c.typeName, c.ordinalPosition, c.primaryKey, c.primaryKeySequenceId]),
    [['customer', 'text', 1, true, 1], ['placed', 'date', 2, true, 2], ['amount', 'decimal', 3, false, 0]],
  );
  const only = await m.extractSchema({ host: 'h', keyspaceFilter: 'system' });
  assert.deepEqual(only.tables.map((t) => t.name), ['local']);
});

test('nothing listening: a plain message', () => {
  const error = Object.assign(new Error('All host(s) tried for query failed'), {
    innerErrors: { '127.0.0.1:1': Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:1'), { code: 'ECONNREFUSED' }) },
  });
  assert.match(m.messageOf(error, { host: '127.0.0.1', port: 1 }), /Is ScyllaDB running/);
});

test('the agent hint says CQL, the partition key rule and ScyllaDB indexes', () => {
  assert.match(m.agentHint(), /ScyllaDB/);
  assert.match(m.agentHint(), /CQL/);
  assert.match(m.agentHint(), /system\.topology/);
  assert.match(m.agentHint(), /partition key/);
  assert.equal(m.sameTarget({ host: 'A', keyspace: 'k' }, { host: 'a', port: 9042, keyspace: 'k' }), true);
  assert.equal(m.nameHint({ host: 'h', keyspace: 'demo' }), 'demo');
});

// ------------------------------------------------------- ScyllaDB's own

// Answers by the table a statement reads; a missing entry is an error, as
// from a server without that table.
const byTable = (tables) =>
  fakeClient((cql) => {
    const name = Object.keys(tables).find((table) => cql.includes(table));
    if (!name) throw new Error(`unconfigured table in ${cql}`);
    return { columns: [], rows: tables[name] };
  });

test('TLS: port 9142 by default, CA file read, host name for the certificate', () => {
  m.hooks.readFile = (file) => Buffer.from(`PEM of ${file}`);
  const options = m.clientOptions({ host: 'node-0.cloud.example', ssl: true, caFile: '/certs/ca.pem' });
  assert.equal(options.protocolOptions.port, 9142);
  assert.deepEqual(options.sslOptions.ca.map(String), ['PEM of /certs/ca.pem']);
  assert.equal(options.sslOptions.rejectUnauthorized, true);
  assert.equal(options.sslOptions.servername, 'node-0.cloud.example');
  assert.equal(m.clientOptions({ host: '10.0.0.1', ssl: true }).sslOptions.servername, undefined);
  assert.equal(m.clientOptions({ host: 'h' }).protocolOptions.port, 9042);
  m.hooks.readFile = () => {
    throw new Error('ENOENT');
  };
  assert.throws(() => m.clientOptions({ host: 'h', ssl: true, caFile: '/nope.pem' }), /Could not read the CA certificate file \/nope\.pem/);
});

test('validate: a CA file needs TLS', async () => {
  await assert.rejects(m.validate({ host: 'h', caFile: '/ca.pem' }), /needs "Use TLS"/);
  await m.validate({ host: 'h', ssl: true, caFile: '/ca.pem' });
});

test('index targets: global, collection and local indexes', () => {
  assert.deepEqual(m.parseIndexTarget('carrier'), { columns: ['carrier'], local: false, on: null });
  assert.deepEqual(m.parseIndexTarget('"Mixed""Case"'), { columns: ['Mixed"Case'], local: false, on: null });
  assert.deepEqual(m.parseIndexTarget('keys(tags)'), { columns: ['tags'], local: false, on: 'keys' });
  assert.deepEqual(m.parseIndexTarget('{"pk":["id"],"ck":["dest"]}'), { columns: ['dest'], local: true, on: null });
  assert.deepEqual(m.parseIndexTarget(''), { columns: [], local: false, on: null });
});

const schemaTables = {
  'system_schema.tables': [{ keyspace_name: 'demo', table_name: 'flights' }],
  'system_schema.views': [
    { keyspace_name: 'demo', view_name: 'flights_by_origin', base_table_name: 'flights' },
    { keyspace_name: 'demo', view_name: 'flights_by_carrier_index', base_table_name: 'flights' },
  ],
  'system_schema.indexes': [
    { keyspace_name: 'demo', table_name: 'flights', index_name: 'flights_by_carrier', kind: 'COMPOSITES', options: { target: 'carrier' } },
    {
      keyspace_name: 'demo',
      table_name: 'flights',
      index_name: 'flights_local_dest',
      kind: 'COMPOSITES',
      options: new Map([['target', '{"pk":["id"],"ck":["dest"]}']]),
    },
  ],
  'system_schema.columns': [
    { keyspace_name: 'demo', table_name: 'flights', column_name: 'id', kind: 'partition_key', position: 0, type: 'int' },
    { keyspace_name: 'demo', table_name: 'flights', column_name: 'carrier', kind: 'regular', position: -1, type: 'text' },
    { keyspace_name: 'demo', table_name: 'flights', column_name: 'dest', kind: 'regular', position: -1, type: 'text' },
    { keyspace_name: 'demo', table_name: 'flights_by_carrier_index', column_name: 'carrier', kind: 'partition_key', position: 0, type: 'text' },
    { keyspace_name: 'demo', table_name: 'flights_by_carrier_index', column_name: 'idx_token', kind: 'clustering', position: 0, type: 'bigint' },
    { keyspace_name: 'demo', table_name: 'flights_by_origin', column_name: 'origin', kind: 'partition_key', position: 0, type: 'text' },
  ],
};

test('the Data tree: indexed columns say so, index views are listed as views', async () => {
  useClient(byTable(schemaTables));
  const { tables } = await m.extractSchema({ host: 'h' });
  assert.deepEqual(tables.map((t) => [t.name, t.type]), [
    ['flights', 'TABLE'],
    ['flights_by_carrier_index', 'VIEW'],
    ['flights_by_origin', 'VIEW'],
  ]);
  const flights = tables[0];
  assert.deepEqual(flights.columns.map((c) => c.typeName), ['int', 'text · index flights_by_carrier', 'text · local index flights_local_dest']);
  assert.deepEqual(flights.columns[1].columnProperties, [{ name: 'index', value: 'flights_by_carrier', local: false, on: null }]);
  assert.deepEqual(tables[1].columns.map((c) => [c.name, c.primaryKey]), [['carrier', true], ['idx_token', true]]);
});

test('the Data tree: index views can be hidden', async () => {
  useClient(byTable(schemaTables));
  const { tables } = await m.extractSchema({ host: 'h', showIndexViews: false });
  assert.deepEqual(tables.map((t) => t.name), ['flights', 'flights_by_origin']);
  assert.match(tables[0].columns[1].typeName, /index flights_by_carrier/);
});

test('the Data tree works on a server without system_schema.indexes', async () => {
  const { 'system_schema.indexes': _gone, ...rest } = schemaTables;
  useClient(byTable(rest));
  const { tables } = await m.extractSchema({ host: 'h' });
  assert.equal(tables[0].columns[1].typeName, 'text');
});

const scyllaServer = {
  'system.local': [
    { cluster_name: 'prod', data_center: 'dc1', rack: 'r1', release_version: '3.0.8', cql_version: '3.3.1', native_protocol_version: '4', host_id: 'a' },
  ],
  'system.versions': [{ version: '6.2.3-0.20250119.bff9ddde1283', build_mode: 'release', build_id: '1d62472ad27cbcd54a8de19cc9171ebf3cde0af7' }],
  'system.topology': [
    { host_id: 'a', datacenter: 'dc1', rack: 'r1', shard_count: 4, node_state: 'normal' },
    { host_id: 'b', datacenter: 'dc1', rack: 'r2', shard_count: 4, node_state: 'normal' },
  ],
  'system.clients': [{ shard_id: 2 }, { shard_id: 0 }, { shard_id: 2 }],
  'system.config': [{ value: 'true' }],
};

test('server info: version, build, nodes, shards per node and tablets', async () => {
  const info = await m.describeServer(byTable(scyllaServer));
  assert.equal(info.scylla, true);
  assert.equal(info.version, '6.2.3-0.20250119.bff9ddde1283');
  assert.equal(info.shardTotal, 8);
  assert.deepEqual(info.shardsSeen, [0, 2]);
  assert.equal(info.tablets, true);
  assert.equal(
    m.summarize(info),
    'Cluster "prod": ScyllaDB 6.2.3 (release, build 1d62472) · 2 nodes in dc1 · 4 shards per node · tablets on · CQL 3.3.1, protocol v4',
  );
});

test('server info: an older ScyllaDB without system.topology falls back to peers and the shards seen', async () => {
  const { 'system.topology': _t, 'system.config': _c, ...older } = scyllaServer;
  const info = await m.describeServer(byTable({ ...older, 'system.peers': [{ peer: '10.0.0.2', data_center: 'dc1', rack: 'r1', host_id: 'b' }] }));
  assert.equal(info.nodes.length, 2);
  assert.equal(info.shardTotal, null);
  assert.equal(info.tablets, null);
  assert.match(m.summarize(info), /2 nodes in dc1 · connected to shards 0, 2 · CQL/);
});

test('server info: an Apache Cassandra server is named as such', async () => {
  const info = await m.describeServer(byTable({ 'system.local': [{ release_version: '5.0.9', cql_version: '3.4.7', native_protocol_version: '5' }] }));
  assert.equal(info.scylla, false);
  assert.match(m.summarize(info), /not ScyllaDB \(release 5\.0\.9/);
});

test('the server-info handler answers ok with a summary, or the error', async () => {
  const handlers = {};
  extension.activate({ connections: { register() {} }, ipc: { handle: (name, fn) => { handlers[name] = fn; } }, log: { info() {} } });
  m.hooks.makeClient = () => byTable(scyllaServer);
  const answer = await handlers['scylladb:server-info']({}, { host: 'h' });
  assert.equal(answer.ok, true);
  assert.match(answer.info.summary, /^Cluster "prod": ScyllaDB 6\.2\.3/);
  const refused = await handlers['scylladb:server-info']({}, { host: '' });
  assert.deepEqual(refused, { ok: false, error: 'Host is required' });
});

test('sign-in and TLS failures read plainly', () => {
  const auth = Object.assign(new Error('All host(s) tried for query failed'), {
    innerErrors: { h: Object.assign(new Error('Username and/or password are incorrect'), { name: 'AuthenticationError' }) },
  });
  assert.equal(m.messageOf(auth, { host: 'h' }), 'ScyllaDB refused the sign-in: Username and/or password are incorrect');
  // The bundled driver's error classes have minified names.
  const minified = Object.assign(new Error('x'), {
    innerErrors: { h: new extension.internals.driverErrors.AuthenticationError('Username and/or password are incorrect') },
  });
  assert.match(m.messageOf(minified, { host: 'h' }), /^ScyllaDB refused the sign-in/);
  const noLogin = Object.assign(new Error('x'), {
    innerErrors: { h: new Error('Host 1.2.3.4:9042 requires authentication, but no authenticator found in the options') },
  });
  assert.match(m.messageOf(noLogin, { host: 'h' }), /asks for a sign-in/);
  const tls = Object.assign(new Error('All host(s) tried for query failed'), {
    innerErrors: { h: new Error('self-signed certificate in certificate chain') },
  });
  assert.match(m.messageOf(tls, { host: 'h', ssl: true }), /^The TLS handshake with h:9142 failed: self-signed/);
});

test('DESCRIBE runs on the server and comes back as rows', async () => {
  const client = fakeClient(() => ({
    columns: [
      { name: 'keyspace_name', type: { code: T.text } },
      { name: 'create_statement', type: { code: T.text } },
    ],
    rows: [{ keyspace_name: 'demo', create_statement: 'CREATE KEYSPACE demo ...' }],
  }));
  useClient(client);
  const result = await m.query({ host: 'h' }, 'DESCRIBE KEYSPACE demo;');
  assert.equal(result.success, true);
  assert.equal(result.data[0].create_statement, 'CREATE KEYSPACE demo ...');
  assert.equal(client.calls[0].cql, 'DESCRIBE KEYSPACE demo');
});
