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
  assert.equal(typeof handlers['cassandra:list-keyspaces'], 'function');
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
  assert.match(m.messageOf(error, { host: '127.0.0.1', port: 1 }), /Is Cassandra running/);
});

test('the agent hint says CQL and the partition key rule', () => {
  assert.match(m.agentHint(), /CQL/);
  assert.match(m.agentHint(), /partition key/);
  assert.equal(m.sameTarget({ host: 'A', keyspace: 'k' }, { host: 'a', port: 9042, keyspace: 'k' }), true);
  assert.equal(m.nameHint({ host: 'h', keyspace: 'demo' }), 'demo');
});
