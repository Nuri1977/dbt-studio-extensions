// The main half against a stand-in for the Datastore client: what Studio is
// given, validation, the client's options for each sign-in (the key file is
// checked before use), values and rows, batches and the row cap, the
// namespace in FROM, aggregations and the emulator's COUNT(*), the notebook
// wrapper, Stop, the Data tree, the namespace picker and errors.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const extension = require('../main.js');
const {
  descriptor,
  validate,
  test: testConnection,
  query,
  extractSchema,
  listNamespaces,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  toConfig,
  clientOptions,
  serviceAccountOf,
  emulatorOf,
  toNative,
  toCell,
  keyText,
  formatTimestamp,
  entitiesTable,
  aggregationTable,
  maskStrings,
  splitStatements,
  routeNamespace,
  isAggregation,
  countFallbackOf,
  studioPaging,
  closeAllClients,
  MAX_ROWS,
  SCOPES,
  setLib,
} = extension.internals;

const conn = (extra = {}) => ({
  type: 'datastore',
  name: 'local',
  projectId: 'studio-demo',
  authType: 'emulator',
  emulatorHost: 'localhost:8081',
  ...extra,
});

// Values the way the client decodes them.
const v = {
  s: (text) => ({ stringValue: text, valueType: 'stringValue' }),
  i: (number) => ({ integerValue: String(number), valueType: 'integerValue' }),
  d: (number) => ({ doubleValue: number, valueType: 'doubleValue' }),
  b: (flag) => ({ booleanValue: flag, valueType: 'booleanValue' }),
  n: () => ({ nullValue: 'NULL_VALUE', valueType: 'nullValue' }),
  t: (seconds, nanos = 0) => ({ timestampValue: { seconds: String(seconds), nanos }, valueType: 'timestampValue' }),
  a: (...values) => ({ arrayValue: { values }, valueType: 'arrayValue' }),
};
const key = (...pairs) => {
  const path = [];
  for (let i = 0; i < pairs.length; i += 2) {
    const id = pairs[i + 1];
    path.push(typeof id === 'number' ? { kind: pairs[i], id: String(id), idType: 'id' } : { kind: pairs[i], name: id, idType: 'name' });
  }
  return { path, partitionId: { projectId: 'studio-demo', databaseId: '', namespaceId: '' } };
};
const entity = (k, properties = {}) => ({ entity: { key: k, properties } });
const answer = (results, { more = 'NO_MORE_RESULTS', type = 'FULL', query: structured, skipped = 0, endCursor = Buffer.from('c') } = {}) => [
  { batch: { entityResults: results, moreResults: more, entityResultType: type, skippedResults: skipped, endCursor }, query: structured },
];
const grpcError = (code, message, details = '') => Object.assign(new Error(`${code} ${message}`), { code, details });

// A stand-in for vendor/datastore.js. `onQuery(request, options)` answers
// runQuery, `onAggregate` runAggregationQuery. Every call and every client
// made is kept. A query reading kind `slow` runs until cancelled.
const fakeLib = ({ onQuery = () => answer([]), onAggregate, failInit } = {}) => {
  const calls = [];
  const made = [];
  class DatastoreClient {
    constructor(options) {
      this.options = options;
      this.closed = false;
      made.push(this);
      const run = (method, handler) => (request, options) => {
        calls.push({ method, request, options, client: this });
        if (request.gqlQuery && /FROM slow/.test(request.gqlQuery.queryString)) {
          let reject;
          const pending = new Promise((_resolve, no) => {
            reject = no;
          });
          pending.cancel = () => reject(grpcError(1, 'CANCELLED: Call cancelled'));
          return pending;
        }
        const pending = Promise.resolve().then(() => handler(request, options));
        pending.cancel = () => {};
        return pending;
      };
      this.innerApiCalls = {
        runQuery: run('runQuery', onQuery),
        runAggregationQuery: run('runAggregationQuery', onAggregate || (() => Promise.reject(grpcError(12, 'UNIMPLEMENTED: Method google.datastore.v1.Datastore/RunAggregationQuery is unimplemented')))),
      };
    }

    async initialize() {
      if (failInit) throw failInit;
    }

    async close() {
      this.closed = true;
    }
  }
  return {
    calls,
    made,
    lib: {
      DatastoreClient,
      grpc: { credentials: { createInsecure: () => 'insecure-credentials' } },
      routingHeader: { fromParams: (params) => Object.entries(params).map(([k, value]) => `${k}=${value}`).join('&') },
      JWT: class {
        constructor(options) {
          this.options = options;
        }
      },
      GoogleAuth: class {
        constructor(options) {
          this.options = options;
        }
      },
    },
  };
};
const useFake = (options) => {
  // Clients made with an earlier stand-in are not reused.
  extension.internals.clients.clear();
  const fake = fakeLib(options);
  setLib(fake.lib);
  return fake;
};
const gqlOf = (call) => call.request.gqlQuery && call.request.gqlQuery.queryString;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'datastore-test-'));
const writeKey = (name, content) => {
  const file = path.join(tmp, name);
  fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
  return file;
};

test.afterEach(async () => {
  await closeAllClients();
  setLib(null);
});
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('activate registers the connection type and the namespace picker, with no dbt profile', () => {
  const registered = [];
  const handlers = new Map();
  extension.activate({
    connections: { register: (d) => registered.push(d) },
    ipc: { handle: (channel, fn) => handlers.set(channel, fn) },
    log: { info: () => {} },
  });
  assert.equal(registered.length, 1);
  const def = registered[0];
  assert.equal(def.descriptor.type, 'datastore');
  assert.equal(def.descriptor.displayName, 'Google Cloud Datastore');
  assert.deepEqual(def.descriptor.capabilities, { dbt: false });
  assert.deepEqual(def.descriptor.sql.rules, { quote: 'backtick', folding: 'none', limit: 'limit' });
  assert.deepEqual(def.integrations, {});
  ['validate', 'test', 'query', 'extractSchema', 'sameTarget', 'nameHint', 'agentHint', 'dispose'].forEach((name) =>
    assert.equal(typeof def[name], 'function', name),
  );
  assert.deepEqual([...handlers.keys()], ['datastore:list-namespaces']);
  assert.equal(descriptor, def.descriptor);
});

test('validate asks for the project, a sign-in and its field, and checks the names', async () => {
  await validate(conn());
  await validate(conn({ databaseId: '(default)', namespace: '[default]' }));
  await validate(conn({ databaseId: 'analytics-db', namespace: 'studio_demo.v2-x' }));
  await assert.rejects(validate(conn({ projectId: ' ' })), /Project ID is required/);
  await assert.rejects(validate(conn({ projectId: 'my project' })), /no spaces or slashes/);
  await assert.rejects(validate(conn({ databaseId: 'Bad_DB' })), /database ID/);
  await assert.rejects(validate(conn({ namespace: '__kind__' })), /namespace/);
  await assert.rejects(validate(conn({ namespace: 'a b' })), /namespace/);
  await assert.rejects(validate(conn({ authType: 'password' })), /Unknown sign-in/);
  await assert.rejects(validate(conn({ authType: 'keyFile', keyFile: '' })), /key file is required/);
  await assert.rejects(validate(conn({ authType: 'keyFile', keyFile: path.join(tmp, 'missing.json') })), /was not found/);
  await assert.rejects(validate(conn({ emulatorHost: '' })), /emulator host is required/);
  await assert.rejects(validate(conn({ emulatorHost: 'localhost:99999' })), /host:port/);
  await validate(conn({ authType: 'adc', emulatorHost: '' }));
});

test('the emulator host takes host:port, a bracketed IPv6 address or an http:// address', () => {
  assert.deepEqual(emulatorOf({ emulatorHost: 'localhost:18081' }), { host: 'localhost', port: 18081 });
  assert.deepEqual(emulatorOf({ emulatorHost: 'http://127.0.0.1:8081/' }), { host: '127.0.0.1', port: 8081 });
  assert.deepEqual(emulatorOf({ emulatorHost: 'emulator' }), { host: 'emulator', port: 8081 });
  assert.deepEqual(emulatorOf({ emulatorHost: '[::1]:9000' }), { host: '::1', port: 9000 });
  assert.equal(emulatorOf({ emulatorHost: 'a b:1' }), null);
  assert.equal(emulatorOf({}), null);
  assert.deepEqual(toConfig(conn({ databaseId: '(default)', keyFile: '/ignored' })), {
    projectId: 'studio-demo',
    databaseId: '',
    authType: 'emulator',
    keyFile: '',
    emulatorHost: 'localhost',
    emulatorPort: 8081,
  });
});

test('client options: the emulator over plain gRPC, ADC by the library, a key file as a checked service account', () => {
  const { lib } = fakeLib();
  const emulator = clientOptions(toConfig(conn({ emulatorHost: '127.0.0.1:18081' })), lib);
  assert.deepEqual(emulator, { projectId: 'studio-demo', servicePath: '127.0.0.1', port: 18081, sslCreds: 'insecure-credentials' });
  assert.deepEqual(clientOptions(toConfig(conn({ authType: 'adc' })), lib), { projectId: 'studio-demo' });
  const file = writeKey('sa.json', {
    type: 'service_account',
    client_email: 'reader@studio-demo.iam.gserviceaccount.com',
    private_key: 'not-a-real-key',
    private_key_id: 'kid-1',
  });
  const signed = clientOptions(toConfig(conn({ authType: 'keyFile', keyFile: file })), lib);
  assert.equal(signed.projectId, 'studio-demo');
  assert.equal(signed.servicePath, undefined);
  const jwt = signed.auth.options.authClient;
  assert.deepEqual(jwt.options, {
    email: 'reader@studio-demo.iam.gserviceaccount.com',
    key: 'not-a-real-key',
    keyId: 'kid-1',
    scopes: SCOPES,
    universeDomain: undefined,
  });
  assert.deepEqual(signed.auth.options.scopes, ['https://www.googleapis.com/auth/datastore']);
});

test('a key file that is not a service-account key is refused without showing its contents', () => {
  const external = writeKey('external.json', { type: 'external_account', credential_source: { file: '/secret/token-path' } });
  assert.throws(() => serviceAccountOf(external), (error) => /not a service-account key \(its type is "external_account"\)/.test(error.message) && !/secret/.test(error.message));
  assert.throws(() => serviceAccountOf(writeKey('broken.json', '{ secret-text')), (error) => /not a JSON key file/.test(error.message) && !/secret-text/.test(error.message));
  assert.throws(() => serviceAccountOf(writeKey('partial.json', { type: 'service_account' })), /no client_email or private_key/);
  assert.throws(() => serviceAccountOf(path.join(tmp, 'nope.json')), /could not be read \(ENOENT\)/);
});

test('values: numbers exact, timestamps in ISO 8601, keys as GQL literals, nested values as JSON text', () => {
  assert.equal(toNative(v.i(42)), 42);
  assert.equal(toNative(v.i('9007199254740993')), '9007199254740993');
  assert.equal(toNative(v.i('-12')), -12);
  assert.equal(toNative(v.d(1.5)), 1.5);
  assert.equal(toNative({ doubleValue: NaN, valueType: 'doubleValue' }), 'NaN');
  assert.equal(toNative(v.b(false)), false);
  assert.equal(toNative(v.n()), null);
  assert.equal(toNative(null), null);
  assert.equal(toNative(v.t(1736847000)), '2025-01-14T09:30:00Z');
  assert.equal(formatTimestamp({ seconds: '1736847000', nanos: 250000000 }), '2025-01-14T09:30:00.250Z');
  assert.equal(formatTimestamp({ seconds: 1736847000, nanos: 123456000 }), '2025-01-14T09:30:00.123456Z');
  assert.equal(formatTimestamp({ seconds: '0', nanos: 1 }), '1970-01-01T00:00:00.000000001Z');
  assert.equal(toNative({ blobValue: Buffer.from('hi'), valueType: 'blobValue' }), 'aGk=');
  assert.equal(toNative({ keyValue: key('customers', 'c001'), valueType: 'keyValue' }), "KEY(customers, 'c001')");
  assert.equal(keyText(key('customers', "o'neil", 'orders', 7)), "KEY(customers, 'o\\'neil', orders, 7)");
  assert.equal(keyText(key('my-kind', 'a\\b')), "KEY(`my-kind`, 'a\\\\b')");
  assert.equal(keyText({ path: [{ kind: 'k' }] }), 'KEY(k)');
  assert.equal(toCell({ geoPointValue: { latitude: 51.5, longitude: -0.12 }, valueType: 'geoPointValue' }), '{"latitude":51.5,"longitude":-0.12}');
  assert.equal(toCell(v.a(v.s('vip'), v.i(2), v.n())), '["vip",2,null]');
  assert.equal(
    toCell({ entityValue: { properties: { zip: v.s('N1'), city: v.s('London') } }, valueType: 'entityValue' }),
    '{"city":"London","zip":"N1"}',
  );
  // Without valueType (as a value written by hand), the set member counts.
  assert.equal(toNative({ stringValue: 'x' }), 'x');
});

test('rows: a full entity shows __key__ and its properties by name; projections keep their order; keys only', () => {
  const results = [
    entity(key('customers', 'c001'), { name: v.s('Ada'), orders: v.i(12), tags: v.a(v.s('vip')) }),
    entity(key('customers', 'c002'), { name: v.s('Linus'), orders: v.s('three'), city: v.s('Helsinki') }),
  ];
  const full = entitiesTable(results, 'FULL', []);
  assert.deepEqual(full.fields, [
    { name: '__key__', type: 'key' },
    { name: 'city', type: 'string' },
    { name: 'name', type: 'string' },
    { name: 'orders', type: 'integer|string' },
    { name: 'tags', type: 'array' },
  ]);
  assert.deepEqual(full.data[0], { __key__: "KEY(customers, 'c001')", city: null, name: 'Ada', orders: 12, tags: '["vip"]' });
  const projected = entitiesTable([entity(key('customers', 'c001'), { name: v.s('Ada'), city: v.s('London') })], 2, ['name', 'city']);
  assert.deepEqual(projected.fields.map((f) => f.name), ['name', 'city']);
  assert.deepEqual(projected.data, [{ name: 'Ada', city: 'London' }]);
  const keys = entitiesTable([entity(key('customers', 7))], 'KEY_ONLY', ['__key__']);
  assert.deepEqual(keys, { data: [{ __key__: 'KEY(customers, 7)' }], fields: [{ name: '__key__', type: 'key' }] });
  assert.deepEqual(entitiesTable([], 'FULL', []).fields, [{ name: '__key__', type: 'key' }]);
});

test('GQL text: strings are masked, statements split, FROM namespace.kind read as a namespace', () => {
  assert.equal(maskStrings("a = 'x;y' AND b = \"q\""), "a = '   ' AND b = \" \"");
  assert.equal(maskStrings('`a;b`'), '`a;b`');
  assert.deepEqual(splitStatements("SELECT * FROM a WHERE b = ';'; SELECT * FROM `x;y`;\n"), ["SELECT * FROM a WHERE b = ';'", 'SELECT * FROM `x;y`']);
  assert.deepEqual(splitStatements(' ; '), []);
  assert.deepEqual(routeNamespace('SELECT *\nFROM studio_demo.customers\nLIMIT 100'), { gql: 'SELECT *\nFROM customers\nLIMIT 100', namespace: 'studio_demo' });
  assert.deepEqual(routeNamespace('SELECT * FROM `[default]`.`my-kind`'), { gql: 'SELECT * FROM `my-kind`', namespace: '' });
  assert.deepEqual(routeNamespace("select * from `ns-1` . k where a = 'FROM x.y'"), { gql: "select * from k where a = 'FROM x.y'", namespace: 'ns-1' });
  assert.deepEqual(routeNamespace("SELECT * FROM k WHERE a = 'FROM x.y'"), { gql: "SELECT * FROM k WHERE a = 'FROM x.y'", namespace: undefined });
  assert.deepEqual(routeNamespace('SELECT * FROM `a.b`'), { gql: 'SELECT * FROM `a.b`', namespace: undefined });
});

test('aggregations are recognised, and a plain COUNT(*) has a keys-only stand-in', () => {
  assert.equal(isAggregation('SELECT COUNT(*) AS total_rows FROM k'), true);
  assert.equal(isAggregation(' aggregate sum(x) over (select * from k)'), true);
  assert.equal(isAggregation("SELECT name FROM k WHERE name = 'COUNT('"), false);
  assert.deepEqual(countFallbackOf('SELECT COUNT(*) AS total_rows\nFROM k WHERE a = 1'), { gql: 'SELECT __key__ FROM k WHERE a = 1', alias: 'total_rows' });
  assert.deepEqual(countFallbackOf('SELECT COUNT(*) FROM k'), { gql: 'SELECT __key__ FROM k', alias: 'property_1' });
  assert.deepEqual(countFallbackOf("AGGREGATE COUNT(*) AS `n` OVER (SELECT * FROM k WHERE x = ')')"), { gql: "SELECT __key__ FROM k WHERE x = ')'", alias: 'n' });
  assert.equal(countFallbackOf('SELECT SUM(x) FROM k'), null);
  assert.equal(countFallbackOf('AGGREGATE COUNT(*) OVER (SELECT a FROM k)'), null);
  assert.deepEqual(
    aggregationTable([{ aggregateProperties: { s: v.d(3.5), n: v.i(2) } }], ['n', 's']),
    { data: [{ n: 2, s: 3.5 }], fields: [{ name: 'n', type: 'integer' }, { name: 's', type: 'double' }] },
  );
});

test("Studio's notebook wrapper is taken off and its LIMIT becomes the row cap", () => {
  assert.deepEqual(studioPaging('SELECT * FROM (\nSELECT * FROM k;\n) AS rs_result LIMIT 500'), { sql: 'SELECT * FROM k', cap: 500 });
  assert.deepEqual(studioPaging('SELECT * FROM k'), { sql: 'SELECT * FROM k', cap: null });
});

test('a query runs GQL with literals in the connection namespace, through one client with the routing header', async () => {
  const fake = useFake({ onQuery: () => answer([entity(key('customers', 'c001'), { name: v.s('Ada') })]) });
  const result = await query(conn({ databaseId: 'db-1', namespace: 'studio_demo' }), "SELECT * FROM customers WHERE name = 'Ada'", {});
  assert.deepEqual(result, {
    success: true,
    data: [{ __key__: "KEY(customers, 'c001')", name: 'Ada' }],
    fields: [{ name: '__key__', type: 'key' }, { name: 'name', type: 'string' }],
    rowCount: 1,
  });
  const [call] = fake.calls;
  assert.deepEqual(call.request, {
    projectId: 'studio-demo',
    databaseId: 'db-1',
    partitionId: { projectId: 'studio-demo', databaseId: 'db-1', namespaceId: 'studio_demo' },
    gqlQuery: { queryString: "SELECT * FROM customers WHERE name = 'Ada'", allowLiterals: true },
  });
  assert.equal(call.options.retry, null);
  assert.equal(call.options.otherArgs.headers['x-goog-request-params'], 'project_id=studio-demo&database_id=db-1');
  assert.deepEqual(fake.made[0].options, { projectId: 'studio-demo', servicePath: 'localhost', port: 8081, sslCreds: 'insecure-credentials' });
  await query(conn({ databaseId: 'db-1', namespace: 'studio_demo' }), 'SELECT * FROM customers', {});
  assert.equal(fake.made.length, 1, 'the client is reused');
});

test('FROM namespace.kind (as the Data tree writes it) reads that namespace; [default] is the default one', async () => {
  const fake = useFake();
  await query(conn({ namespace: 'other' }), 'SELECT *\nFROM studio_demo.customers\nLIMIT 100;', {});
  await query(conn({ namespace: 'other' }), 'SELECT * FROM `[default]`.customers', {});
  assert.deepEqual(
    fake.calls.map((c) => [c.request.partitionId.namespaceId, gqlOf(c)]),
    [
      ['studio_demo', 'SELECT *\nFROM customers\nLIMIT 100'],
      ['', 'SELECT * FROM customers'],
    ],
  );
});

test('batches are read on with the structured query, the end cursor, and what is left of LIMIT and OFFSET', async () => {
  const structured = { kind: [{ name: 'big' }], projection: [], limit: { value: 5 }, offset: 3 };
  const fake = useFake({
    onQuery: (request) => {
      if (request.gqlQuery) return answer([entity(key('big', 1)), entity(key('big', 2))], { more: 'NOT_FINISHED', query: structured, skipped: 2, endCursor: Buffer.from('one') });
      if (request.query.startCursor.toString() === 'one') return answer([entity(key('big', 3)), entity(key('big', 4))], { more: 1, skipped: 1, endCursor: Buffer.from('two') });
      return answer([entity(key('big', 5))], { more: 'MORE_RESULTS_AFTER_LIMIT' });
    },
  });
  const result = await query(conn(), 'SELECT * FROM big LIMIT 5 OFFSET 3', {});
  assert.deepEqual(result.data.map((r) => r.__key__), [1, 2, 3, 4, 5].map((n) => `KEY(big, ${n})`));
  assert.equal(fake.calls.length, 3);
  assert.deepEqual(
    fake.calls.slice(1).map((c) => [c.request.query.startCursor.toString(), c.request.query.limit, c.request.query.offset]),
    [
      ['one', { value: 3 }, 1],
      ['two', { value: 1 }, 0],
    ],
  );
  assert.deepEqual(fake.calls[1].request.query.kind, [{ name: 'big' }]);
});

test('reading stops at the notebook cap and at 10,000 rows, and after a batch that moved nothing', async () => {
  let n = 0;
  const fake = useFake({
    onQuery: () => answer(Array.from({ length: 300 }, () => entity(key('big', (n += 1)))), { more: 'NOT_FINISHED', query: { kind: [{ name: 'big' }] } }),
  });
  const capped = await query(conn(), 'SELECT * FROM (\nSELECT * FROM big\n) AS rs_result LIMIT 450', {});
  assert.equal(capped.data.length, 450);
  assert.equal(fake.calls.length, 2);
  assert.equal(gqlOf(fake.calls[0]), 'SELECT * FROM big');
  const all = await query(conn(), 'SELECT * FROM big', {});
  assert.equal(all.data.length, MAX_ROWS);
  const empty = useFake({ onQuery: () => answer([], { more: 'NOT_FINISHED', query: { kind: [{ name: 'k' }] } }) });
  assert.equal((await query(conn(), 'SELECT * FROM k', {})).data.length, 0);
  assert.equal(empty.calls.length, 1);
});

test('several statements run in turn; the last result is shown', async () => {
  const fake = useFake({ onQuery: (request) => answer([entity(key(request.gqlQuery.queryString.slice(-1), 1))]) });
  const result = await query(conn(), 'SELECT * FROM a; SELECT * FROM b', {});
  assert.deepEqual(result.data, [{ __key__: 'KEY(b, 1)' }]);
  assert.equal(fake.calls.length, 2);
  assert.deepEqual(await query(conn(), ' ; ', {}), { success: true, data: [], fields: [], rowCount: 0 });
});

test('an aggregation runs as an aggregation query, columns in the order of its aliases', async () => {
  const fake = useFake({
    onAggregate: () => [
      {
        batch: { aggregationResults: [{ aggregateProperties: { total: v.i(6), orders: v.i(83) } }] },
        query: { aggregations: [{ alias: 'total' }, { alias: 'orders' }] },
      },
    ],
  });
  const result = await query(conn(), 'AGGREGATE COUNT(*) AS total, SUM(orders) AS orders OVER (SELECT * FROM studio_demo.customers)', {});
  assert.deepEqual(result.data, [{ total: 6, orders: 83 }]);
  assert.deepEqual(result.fields.map((f) => f.name), ['total', 'orders']);
  assert.equal(fake.calls[0].method, 'runAggregationQuery');
  assert.equal(fake.calls[0].request.partitionId.namespaceId, 'studio_demo');
  assert.equal(gqlOf(fake.calls[0]), 'AGGREGATE COUNT(*) AS total, SUM(orders) AS orders OVER (SELECT * FROM customers)');
});

test('where aggregation queries are missing (the emulator), COUNT(*) is counted from keys; others say why', async () => {
  const fake = useFake({ onQuery: () => answer([entity(key('k', 1)), entity(key('k', 2)), entity(key('k', 3))], { type: 'KEY_ONLY' }) });
  const count = await query(conn(), 'SELECT COUNT(*) AS total_rows\nFROM studio_demo.k;', {});
  assert.deepEqual(count, { success: true, data: [{ total_rows: 3 }], fields: [{ name: 'total_rows', type: 'integer' }], rowCount: 1 });
  assert.deepEqual(fake.calls.map((c) => [c.method, gqlOf(c)]), [
    ['runAggregationQuery', 'SELECT COUNT(*) AS total_rows\nFROM k'],
    ['runQuery', 'SELECT __key__ FROM k'],
  ]);
  const sum = await query(conn(), 'SELECT SUM(orders) FROM k', {});
  assert.equal(sum.success, false);
  assert.match(sum.error, /no aggregation queries.*SUM, AVG and COUNT_UP_TO need Datastore itself/);
});

test('Stop cancels the running call and answers Query cancelled', async () => {
  const fake = useFake();
  let cancel = null;
  const running = query(conn(), 'SELECT * FROM slow', { onCancelable: (fn) => (cancel = fn) });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(typeof cancel, 'function');
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  assert.equal(fake.calls.length, 1);
});

test('errors come back in words, and a bad setting before any call', async () => {
  useFake({ onQuery: () => Promise.reject(grpcError(3, 'INVALID_ARGUMENT: ')) });
  assert.deepEqual(await query(conn(), 'SELEC *', {}), {
    success: false,
    error: 'Datastore did not accept the query (INVALID_ARGUMENT): check the GQL syntax and the names in it.',
  });
  useFake({ onQuery: () => Promise.reject(grpcError(3, 'INVALID_ARGUMENT: Disallowed literal: 1.', 'Disallowed literal: 1.')) });
  assert.equal((await query(conn(), 'SELECT * FROM k WHERE a = 1', {})).error, 'GQL error: Disallowed literal: 1.');
  assert.match((await query(conn({ projectId: '' }), 'SELECT * FROM k', {})).error, /Project ID is required/);
});

test('messageOf: unreachable emulator, missing credentials, permissions, unknown project, missing index, timeouts', () => {
  const refused = grpcError(14, 'UNAVAILABLE: No connection established. Last error: Error: connect ECONNREFUSED 127.0.0.1:8081.', 'No connection established. Last error: Error: connect ECONNREFUSED 127.0.0.1:8081.');
  assert.equal(messageOf(refused, conn()), 'Nothing answers at the Datastore emulator at localhost:8081. Is it running on this host and port?');
  assert.equal(messageOf(refused, conn({ authType: 'adc' })), 'Nothing answers at Datastore. Is it running on this host and port?');
  assert.match(messageOf(new Error('Could not load the default credentials. Browse to ...'), conn({ authType: 'adc' })), /gcloud auth application-default login/);
  assert.match(messageOf(grpcError(7, 'PERMISSION_DENIED: Missing permissions.', 'Missing permissions.')), /^Permission denied: Missing permissions\..*Cloud Datastore Viewer/);
  assert.match(messageOf(grpcError(16, 'UNAUTHENTICATED: bad token', 'bad token')), /credentials were not accepted: bad token/);
  assert.match(messageOf(grpcError(5, "NOT_FOUND: The project nope does not exist", "The project nope does not exist")), /does not exist\. Check the project id and the database id/);
  assert.match(messageOf(grpcError(9, 'FAILED_PRECONDITION: no matching index found.', 'no matching index found.')), /composite index/);
  assert.match(messageOf(grpcError(4, 'DEADLINE_EXCEEDED: Deadline exceeded', 'Deadline exceeded'), conn()), /did not answer in time/);
  assert.equal(messageOf(grpcError(1, 'CANCELLED: x')), 'Query cancelled');
  assert.equal(messageOf(null), 'Unknown error');
  assert.equal(messageOf(new Error('plain')), 'plain');
});

test('Test Connection reads one kind name with its own client and closes it', async () => {
  const fake = useFake({ onQuery: () => answer([entity(key('__kind__', 'customers'))], { type: 'KEY_ONLY' }) });
  assert.equal(await testConnection(conn({ namespace: 'studio_demo' })), true);
  assert.equal(gqlOf(fake.calls[0]), 'SELECT __key__ FROM __kind__ LIMIT 1');
  assert.equal(fake.calls[0].request.partitionId.namespaceId, 'studio_demo');
  assert.equal(fake.calls[0].options.timeout, 15000);
  assert.equal(fake.made[0].closed, true);
  useFake({ onQuery: () => Promise.reject(grpcError(14, 'UNAVAILABLE: x', 'connect ECONNREFUSED 127.0.0.1:18089')) });
  await assert.rejects(testConnection(conn({ emulatorHost: '127.0.0.1:18089' })), /Nothing answers at the Datastore emulator at 127\.0\.0\.1:18089/);
  useFake({ failInit: new Error('Could not load the default credentials.') });
  await assert.rejects(testConnection(conn({ authType: 'adc' })), /No Application Default Credentials/);
});

// Metadata the way Datastore answers it: namespaces, kinds and properties.
const metadataServer = () => {
  const namespaces = [entity(key('__namespace__', 1)), entity(key('__namespace__', 'studio_demo')), entity(key('__namespace__', 'empty_ns'))];
  const kinds = { '': ['orders'], studio_demo: ['customers', '__Stat_Total__'], empty_ns: [] };
  const properties = {
    '': [['orders', 'total', ['DOUBLE']]],
    studio_demo: [
      ['customers', 'name', ['STRING']],
      ['customers', 'signup_at', ['INT64']],
      ['customers', 'orders', ['INT64']],
      ['customers', 'home', ['POINT', 'NULL']],
    ],
  };
  const samples = {
    'studio_demo/customers': [entity(key('customers', 'c001'), { name: v.s('Ada'), signup_at: v.t(1736847000), notes: v.s('unindexed') })],
    '/orders': [],
  };
  return (request) => {
    const gql = request.gqlQuery.queryString;
    const ns = request.partitionId.namespaceId;
    if (gql === 'SELECT __key__ FROM __namespace__') return answer(namespaces, { type: 'KEY_ONLY' });
    if (gql === 'SELECT __key__ FROM __kind__') return answer((kinds[ns] || []).map((k) => entity(key('__kind__', k))), { type: 'KEY_ONLY' });
    if (gql === 'SELECT * FROM __property__') {
      return answer(
        (properties[ns] || []).map(([k, p, reps]) =>
          entity(key('__kind__', k, '__property__', p), { property_representation: v.a(...reps.map(v.s)) }),
        ),
      );
    }
    const sample = /^SELECT \* FROM (\S+) LIMIT 50$/.exec(gql);
    if (sample) return answer(samples[`${ns}/${sample[1]}`] || []);
    throw new Error(`unexpected ${gql}`);
  };
};

test('the Data tree: namespaces as schemas, kinds as tables, __key__ and the properties as columns', async () => {
  useFake({ onQuery: metadataServer() });
  const { tables } = await extractSchema(conn());
  assert.deepEqual(tables.map((t) => [t.schema, t.name, t.type]), [
    ['[default]', 'orders', 'TABLE'],
    ['studio_demo', 'customers', 'TABLE'],
  ]);
  const customers = tables[1].columns;
  assert.deepEqual(customers.map((c) => [c.name, c.typeName, c.ordinalPosition]), [
    ['__key__', 'key', 1],
    ['home', 'geopoint', 2],
    ['name', 'string', 3],
    ['notes', 'string', 4],
    ['orders', 'integer', 5],
    ['signup_at', 'timestamp', 6],
  ]);
  assert.deepEqual([customers[0].primaryKey, customers[0].nullable, customers[1].primaryKey, customers[1].nullable], [true, false, false, true]);
  assert.deepEqual(tables[0].columns.map((c) => [c.name, c.typeName]), [['__key__', 'key'], ['total', 'double']]);
});

test('with a namespace on the connection, the Data tree shows only it', async () => {
  const fake = useFake({ onQuery: metadataServer() });
  const { tables } = await extractSchema(conn({ namespace: 'studio_demo' }));
  assert.deepEqual(tables.map((t) => `${t.schema}.${t.name}`), ['studio_demo.customers']);
  assert.ok(!fake.calls.some((c) => gqlOf(c) === 'SELECT __key__ FROM __namespace__'));
  const defaults = await extractSchema(conn({ namespace: '[default]' }));
  assert.deepEqual(defaults.tables.map((t) => `${t.schema}.${t.name}`), ['[default].orders']);
});

test('the namespace picker lists the named namespaces with its own client', async () => {
  const fake = useFake({ onQuery: metadataServer() });
  assert.deepEqual(await listNamespaces(conn()), ['empty_ns', 'studio_demo']);
  assert.equal(fake.made[0].closed, true);
  const registered = [];
  const handlers = new Map();
  extension.activate({ connections: { register: (d) => registered.push(d) }, ipc: { handle: (c, fn) => handlers.set(c, fn) }, log: { info: () => {} } });
  assert.deepEqual(await handlers.get('datastore:list-namespaces')({}, conn()), { ok: true, items: ['empty_ns', 'studio_demo'] });
  assert.deepEqual(await handlers.get('datastore:list-namespaces')({}, {}), { ok: false, error: 'Project ID is required' });
});

test('sameTarget, nameHint and agentHint', () => {
  assert.equal(sameTarget(conn(), conn({ name: 'other', emulatorHost: 'LOCALHOST:8081' })), true);
  assert.equal(sameTarget(conn(), conn({ emulatorHost: 'localhost:8082' })), false);
  assert.equal(sameTarget(conn(), conn({ namespace: 'x' })), false);
  assert.equal(sameTarget(conn({ authType: 'adc' }), conn({ authType: 'keyFile', keyFile: '/k.json' })), true);
  assert.equal(sameTarget(conn({ authType: 'adc' }), conn()), false);
  assert.equal(sameTarget(conn({ databaseId: '(default)' }), conn({ databaseId: '' })), true);
  assert.equal(nameHint(conn({ namespace: 'studio_demo' })), 'studio_demo');
  assert.equal(nameHint(conn({ databaseId: 'db-1' })), 'db-1');
  assert.equal(nameHint(conn()), 'studio-demo');
  assert.match(agentHint(), /GQL/);
  assert.match(agentHint(), /FROM studio_demo\.customers/);
});
