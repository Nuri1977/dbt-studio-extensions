// The main half against a stand-in for ydb-sdk: what Studio is given, the
// dbt profile, the JDBC URL, typed results, Stop, errors and the Data tree.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const extension = require('../main.js');
const {
  descriptor,
  dbtSupport,
  rosettaSupport,
  toConfig,
  validate,
  query,
  extractSchema,
  listDirectories,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  uniqueNames,
  typeName,
  toCell,
  formatDecimal,
  formatUuid,
  formatInterval,
  formatTimestamp,
  withEmptyDefault,
  studioPaging,
  closeAllClients,
  clients,
  setSdk,
} = extension.internals;

// ------------------------------------------------- a stand-in ydb-sdk

// `answer(text)` gives a list of result sets [{ columns, rows }] or throws.
// The statement 'WAIT' runs until its context is cancelled. `tree` maps a
// folder path to its children, `tables` a table path to its description.
const makeSdk = ({ answer = () => [], tree = {}, tables = {}, connect } = {}) => {
  const drivers = [];
  const sessions = [];
  const statements = [];
  class Context {
    static createNew() {
      const ctx = { listeners: [], reason: null };
      const cancel = (reason) => {
        ctx.reason = reason;
        ctx.listeners.forEach((fn) => fn(reason));
      };
      return { ctx, cancel };
    }
  }
  const rowsOf = async function* rowsOf(rows) {
    for (const row of rows) yield row;
  };
  const setsOf = async function* setsOf(sets) {
    for (const set of sets) yield { columns: set.columns, rows: rowsOf(set.rows || []) };
  };
  class Driver {
    constructor(settings) {
      this.settings = settings;
      this.destroyed = false;
      this.discoveryService = {
        endpointsPromise: Promise.resolve([]),
        updateEndpoints(endpoints) {
          this.seen = endpoints.map(String);
        },
      };
      this.queryClient = {
        do: async ({ ctx, fn }) => {
          const session = {
            id: sessions.length + 1,
            closing: false,
            execute: async ({ text, rowMode }) => {
              statements.push({ text, rowMode });
              if (text === 'WAIT') {
                await new Promise((_resolve, reject) => ctx.listeners.push(reject));
              }
              const sets = answer(text);
              return { resultSets: setsOf(sets), opFinished: Promise.resolve() };
            },
          };
          sessions.push(session);
          return fn(session);
        },
      };
      this.schemeClient = {
        listDirectory: async (where) => ({ children: tree[where] || [] }),
      };
      this.tableClient = {
        withSession: async (fn) =>
          fn({
            describeTable: async (where) => {
              if (!tables[where]) throw new Error(`Path not found: ${where}`);
              return tables[where];
            },
          }),
      };
      drivers.push(this);
    }

    async ready() {
      if (connect) return connect(this.settings);
      return true;
    }

    async destroy() {
      this.destroyed = true;
    }
  }
  class AnonymousAuthService {}
  class TokenAuthService {
    constructor(token) {
      this.token = token;
    }
  }
  class StaticCredentialsAuthService {
    constructor(user, password, endpoint, _logger, options) {
      Object.assign(this, { user, password, endpoint, options });
    }
  }
  return {
    Driver,
    Context,
    AnonymousAuthService,
    TokenAuthService,
    StaticCredentialsAuthService,
    makeDefaultSslCredentials: () => ({ rootCertificates: 'system' }),
    drivers,
    sessions,
    statements,
  };
};

// YDB types and values as the Query Service sends them.
const T = {
  int32: { typeId: 1 },
  int64: { typeId: 3 },
  uint64: { typeId: 4 },
  utf8: { typeId: 4608 },
  string: { typeId: 4097 },
  date: { typeId: 48 },
  datetime: { typeId: 49 },
  timestamp: { typeId: 50 },
  bool: { typeId: 6 },
  double: { typeId: 32 },
  uuid: { typeId: 4611 },
  decimal: (precision, scale) => ({ decimalType: { precision, scale } }),
  optional: (item) => ({ optionalType: { item } }),
};
const NULL = { nullFlagValue: 0 };
const column = (name, type) => ({ name, type });
const row = (...items) => ({ items });

const conn = (extra) => ({
  type: 'ydb',
  name: 'warehouse',
  host: 'ydb.example.com',
  port: 2136,
  database: '/local',
  authType: 'anonymous',
  schema: 'dbt',
  ssl: false,
  ...extra,
});

const refs = {
  env: (name) => `{{ env_var("db-${name}-warehouse") }}`,
  ref: (name) => `\${db-${name}-warehouse}`,
};

const tick = () => new Promise((resolve) => setImmediate(resolve));

test.afterEach(async () => {
  await closeAllClients();
});

// --------------------------------------------------------- activation

test('registers one connection with dbt and Rosetta support, and the folder picker', async () => {
  const registered = [];
  const handlers = {};
  extension.activate({
    connections: { register: (connection) => registered.push(connection) },
    ipc: { handle: (channel, fn) => { handlers[channel] = fn; } },
    log: { info() {} },
  });
  assert.equal(registered.length, 1);
  const [connection] = registered;
  assert.equal(connection.descriptor.type, 'ydb');
  assert.equal(connection.descriptor.displayName, 'YDB');
  assert.equal(connection.descriptor.capabilities.dbt, true);
  assert.deepEqual(connection.descriptor.sql.rules, { quote: 'backtick', folding: 'none', limit: 'limit' });
  assert.equal(connection.integrations['rosetta.dbt'].adapterType, 'ydb');
  assert.equal(connection.integrations['rosetta.dbt'].adapterPackage, 'dbt-ydb');
  assert.equal(typeof connection.integrations['rosetta.rosetta-cli'].toJdbcUrl, 'function');
  for (const name of ['validate', 'test', 'query', 'extractSchema', 'sameTarget', 'nameHint', 'agentHint', 'dispose']) {
    assert.equal(typeof connection[name], 'function', name);
  }
  assert.equal(typeof handlers['ydb:list-directories'], 'function');
  assert.equal(descriptor, connection.descriptor);
});

test('the bundled ydb-sdk loads and has what the extension uses', () => {
  const lib = require('../vendor/ydb.js');
  for (const name of ['Driver', 'Context', 'AnonymousAuthService', 'TokenAuthService', 'StaticCredentialsAuthService', 'makeDefaultSslCredentials']) {
    assert.equal(typeof lib[name], 'function', name);
  }
  assert.equal(typeof lib.Context.createNew, 'function');
  assert.ok(fs.readFileSync(path.join(__dirname, '..', 'vendor', 'ydb.js'), 'utf8').startsWith('// ydb-sdk 5.11.1'));
});

test('validate asks for the host, a port in range, the database and the sign-in', async () => {
  await validate(conn());
  await assert.rejects(validate(conn({ host: ' ' })), /Host is required/);
  await assert.rejects(validate(conn({ host: 'grpc://ydb' })), /without grpc:\/\//);
  await assert.rejects(validate(conn({ port: 70000 })), /between 1 and 65535/);
  await assert.rejects(validate(conn({ database: '' })), /Database is required/);
  await assert.rejects(validate(conn({ authType: 'kerberos' })), /Unknown sign-in/);
  await assert.rejects(validate(conn({ authType: 'static', username: '' })), /User is required/);
  await assert.rejects(validate(conn({ authType: 'token', token: '' })), /token is required/);
  await validate(conn({ authType: 'static', username: 'root', password: '' }));
});

test('driver settings: grpc or grpcs, default ports, the database path and only the chosen secret', () => {
  assert.deepEqual(toConfig(conn({ port: '', database: 'local/', password: 'stale', token: 'stale' })), {
    host: 'ydb.example.com',
    port: 2136,
    ssl: false,
    caFile: '',
    database: '/local',
    authType: 'anonymous',
    username: '',
    password: '',
    token: '',
    skipDiscovery: false,
  });
  const tls = toConfig(conn({ ssl: true, port: undefined, caFile: ' /ca.pem ', authType: 'token', token: ' t1 ' }));
  assert.equal(tls.port, 2135);
  assert.equal(tls.caFile, '/ca.pem');
  assert.equal(tls.token, 't1');
  assert.equal(toConfig(conn({ ssl: false, caFile: '/ca.pem' })).caFile, '');
});

// ------------------------------------------------------------------ dbt

test('dbt profile: the folder is the schema and secrets are env_var references', () => {
  assert.deepEqual(dbtSupport.toProfileOutput(conn(), refs), {
    type: 'ydb',
    host: 'ydb.example.com',
    port: 2136,
    database: '/local',
    schema: 'dbt',
    secure: false,
    threads: 4,
  });
  const staticOut = dbtSupport.toProfileOutput(conn({ authType: 'static', username: 'root', password: 'pw', schema: '/marts/' }), refs);
  assert.equal(staticOut.username, '{{ env_var("db-user-warehouse") }}');
  assert.equal(staticOut.password, '{{ env_var("db-password-warehouse", "") }}');
  assert.equal(staticOut.schema, 'marts');
  assert.ok(!JSON.stringify(staticOut).includes('pw"'));
  const tokenOut = dbtSupport.toProfileOutput(conn({ authType: 'token', token: 'secret', ssl: true, port: '', caFile: '/certs/ca.pem' }), refs);
  assert.equal(tokenOut.token, '{{ env_var("db-token-warehouse") }}');
  assert.equal(tokenOut.secure, true);
  assert.equal(tokenOut.port, 2135);
  assert.equal(tokenOut.root_certificates_path, '/certs/ca.pem');
  assert.ok(!JSON.stringify(tokenOut).includes('secret'));
  assert.equal(tokenOut.username, undefined);
});

test('a dbt profile reads back into a connection', () => {
  assert.deepEqual(dbtSupport.fromProfileOutput({ type: 'ydb', host: 'h', port: 2136, database: '/local', schema: 'dbt' }), {
    host: 'h',
    port: 2136,
    database: '/local',
    schema: 'dbt',
    ssl: false,
    caFile: '',
    authType: 'anonymous',
    skipDiscovery: false,
  });
  const staticConn = dbtSupport.fromProfileOutput({ host: 'h', dbname: '/db', user: 'ada', pass: 'x', secure: 'true' });
  assert.equal(staticConn.authType, 'static');
  assert.equal(staticConn.username, 'ada');
  assert.equal(staticConn.database, '/db');
  assert.equal(staticConn.ssl, true);
  assert.equal(staticConn.port, 2135);
  assert.equal(staticConn.password, undefined);
  const templated = dbtSupport.fromProfileOutput({ host: 'h', username: '{{ env_var("U") }}', root_certificates_path: '{{ env_var("C") }}', secure: true });
  assert.equal(templated.authType, 'static');
  assert.equal(templated.username, undefined);
  assert.equal(templated.caFile, '');
  assert.equal(dbtSupport.fromProfileOutput({ token: '{{ env_var("T") }}' }).authType, 'token');
});

test('the password reference gets an empty default, other text is left alone', () => {
  assert.equal(withEmptyDefault('{{ env_var("db-password-x") }}'), '{{ env_var("db-password-x", "") }}');
  assert.equal(withEmptyDefault("{{ env_var('db-password-x') }}"), '{{ env_var("db-password-x", "") }}');
  assert.equal(withEmptyDefault('plain'), 'plain');
  assert.equal(withEmptyDefault(undefined), undefined);
});

test('JDBC URLs for the YDB JDBC driver: grpc or grpcs, no user or password in the URL', () => {
  assert.equal(rosettaSupport.toJdbcUrl(conn(), refs), 'jdbc:ydb:grpc://ydb.example.com:2136/local');
  assert.equal(
    rosettaSupport.toJdbcUrl(conn({ authType: 'static', username: 'root', password: 'pw' }), refs),
    'jdbc:ydb:grpc://ydb.example.com:2136/local',
  );
  assert.equal(rosettaSupport.toJdbcUrl(conn({ ssl: true, port: '' }), refs), 'jdbc:ydb:grpcs://ydb.example.com:2135/local');
  assert.equal(
    rosettaSupport.toJdbcUrl(conn({ ssl: true, port: 2135, caFile: '/ca.pem', authType: 'token', token: 't' }), refs),
    'jdbc:ydb:grpcs://ydb.example.com:2135/local?secureConnectionCertificate=file:/ca.pem&token=${db-token-warehouse}',
  );
});

// ------------------------------------------------------------- queries

test('a result set comes back typed: 64-bit integers and decimals as exact text, dates as ISO text', async () => {
  const sdk = makeSdk({
    answer: () => [
      {
        columns: [
          column('id', T.int64),
          column('big', T.uint64),
          column('name', T.optional(T.utf8)),
          column('amount', T.decimal(10, 2)),
          column('neg', T.decimal(22, 9)),
          column('ordered', T.date),
          column('at', T.timestamp),
          column('ok', T.bool),
          column('ratio', T.double),
          column('n', T.int32),
          column('id', T.int32),
        ],
        rows: [
          row(
            { int64Value: '9007199254740993' },
            { uint64Value: '-1' },
            { textValue: 'ada' },
            { low_128: '1250', high_128: '0' },
            { low_128: '18446744070709551616', high_128: '-1' },
            { uint32Value: 20455 },
            { uint64Value: '1770114600123456' },
            { boolValue: true },
            { doubleValue: 0.5 },
            { int32Value: 7 },
            { int32Value: 1 },
          ),
          row(
            { int64Value: '-5' },
            { uint64Value: '0' },
            NULL,
            { low_128: '0', high_128: '0' },
            { low_128: '0', high_128: '0' },
            { uint32Value: 0 },
            { uint64Value: '0' },
            { boolValue: false },
            { doubleValue: 1 },
            { int32Value: -1 },
            { int32Value: 2 },
          ),
        ],
      },
    ],
  });
  setSdk(sdk);
  const result = await query(conn(), 'SELECT * FROM `orders`');
  assert.equal(result.success, true, result.error);
  assert.equal(result.rowCount, 2);
  assert.deepEqual(result.fields.map((f) => f.name), ['id', 'big', 'name', 'amount', 'neg', 'ordered', 'at', 'ok', 'ratio', 'n', 'id_2']);
  assert.deepEqual(result.fields.map((f) => f.type).slice(0, 4), ['Int64', 'Uint64', 'Optional<Utf8>', 'Decimal(10,2)']);
  assert.deepEqual(result.data[0], {
    id: '9007199254740993',
    big: '18446744073709551615',
    name: 'ada',
    amount: '12.50',
    neg: '-3.000000000',
    ordered: '2026-01-02',
    at: '2026-02-03T10:30:00.123456Z',
    ok: true,
    ratio: 0.5,
    n: 7,
    id_2: 1,
  });
  assert.equal(result.data[1].name, null);
  assert.equal(result.data[1].amount, '0.00');
  assert.equal(result.data[1].ordered, '1970-01-01');
  assert.equal(sdk.statements[0].rowMode, 1);
});

test('several statements show the last result; a statement without one an empty grid', async () => {
  const sdk = makeSdk({
    answer: (text) => {
      if (/^CREATE|^UPSERT/.test(text)) return [];
      return [
        { columns: [column('a', T.int32)], rows: [row({ int32Value: 1 })] },
        { columns: [column('b', T.utf8)], rows: [row({ textValue: 'last' })] },
      ];
    },
  });
  setSdk(sdk);
  const last = await query(conn(), 'SELECT 1 AS a; SELECT "last" AS b');
  assert.deepEqual(last.data, [{ b: 'last' }]);
  assert.deepEqual(await query(conn(), 'UPSERT INTO `t` (id) VALUES (1)'), { success: true, data: [], fields: [], rowCount: 0 });
});

test('queries share one Driver per setting; the test opens and closes its own', async () => {
  const sdk = makeSdk({ answer: () => [{ columns: [column('ok', T.int32)], rows: [row({ int32Value: 1 })] }] });
  setSdk(sdk);
  await query(conn(), 'SELECT 1');
  await query(conn(), 'SELECT 2');
  assert.equal(sdk.drivers.length, 1);
  assert.equal(clients.size, 1);
  await query(conn({ database: '/other' }), 'SELECT 3');
  assert.equal(sdk.drivers.length, 2);
  assert.equal(sdk.drivers[1].settings.connectionString, 'grpc://ydb.example.com:2136/other');

  const [registered] = (() => {
    const list = [];
    extension.activate({ connections: { register: (c) => list.push(c) }, ipc: { handle() {} }, log: { info() {} } });
    return list;
  })();
  assert.equal(await registered.test(conn()), true);
  assert.equal(sdk.drivers.length, 3);
  assert.equal(sdk.drivers[2].destroyed, true);
  assert.equal(sdk.statements.at(-1).text, 'SELECT 1 AS ok');

  await closeAllClients();
  assert.equal(clients.size, 0);
  assert.ok(sdk.drivers.every((driver) => driver.destroyed));
});

test('sign-in: static credentials get the endpoint and TLS settings, a token its own service', async () => {
  const sdk = makeSdk({ answer: () => [] });
  setSdk(sdk);
  await query(conn({ authType: 'static', username: 'root', password: 'pw', ssl: true, port: 2135 }), 'SELECT 1');
  const first = sdk.drivers[0].settings;
  assert.equal(first.connectionString, 'grpcs://ydb.example.com:2135/local');
  assert.equal(first.authService.user, 'root');
  assert.equal(first.authService.password, 'pw');
  assert.equal(first.authService.endpoint, 'grpcs://ydb.example.com:2135');
  assert.deepEqual(first.sslCredentials, { rootCertificates: 'system' });
  assert.equal(first.authService.options.sslCredentials, first.sslCredentials);

  await query(conn({ authType: 'token', token: 'abc' }), 'SELECT 1');
  assert.equal(sdk.drivers[1].settings.authService.token, 'abc');
  assert.equal(sdk.drivers[1].settings.sslCredentials, undefined);

  await query(conn(), 'SELECT 1');
  assert.ok(sdk.drivers[2].settings.authService instanceof sdk.AnonymousAuthService);
});

test('a CA file is read for TLS, and a missing one is named', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ydb-ca-'));
  const ca = path.join(dir, 'ca.pem');
  fs.writeFileSync(ca, '-----BEGIN CERTIFICATE-----\n');
  const sdk = makeSdk({ answer: () => [] });
  setSdk(sdk);
  assert.equal((await query(conn({ ssl: true, caFile: ca }), 'SELECT 1')).success, true);
  assert.equal(String(sdk.drivers[0].settings.sslCredentials.rootCertificates), '-----BEGIN CERTIFICATE-----\n');
  const missing = await query(conn({ ssl: true, caFile: path.join(dir, 'nope.pem') }), 'SELECT 1');
  assert.equal(missing.success, false);
  assert.match(missing.error, /CA certificate file .*nope\.pem could not be read \(ENOENT\)/);
  fs.rmSync(dir, { recursive: true });
});

test('a Driver that cannot connect is closed and not kept', async () => {
  let up = false;
  const sdk = makeSdk({ answer: () => [], connect: () => up });
  setSdk(sdk);
  const down = await query(conn(), 'SELECT 1');
  assert.equal(down.success, false);
  assert.equal(down.error, 'YDB at ydb.example.com:2136 did not answer within 15 s');
  assert.equal(sdk.drivers[0].destroyed, true);
  await tick();
  assert.equal(clients.size, 0);
  up = true;
  assert.equal((await query(conn(), 'SELECT 1')).success, true);
  assert.equal(sdk.drivers.length, 2);
});

test('"connect only to this endpoint" sends every node to the host and port of the form', async () => {
  const sdk = makeSdk({ answer: () => [] });
  setSdk(sdk);
  await query(conn({ host: '127.0.0.1', skipDiscovery: true }), 'SELECT 1');
  const discovery = sdk.drivers[0].discoveryService;
  discovery.updateEndpoints([{ toString: () => 'localhost:2136' }, { toString: () => 'node-2:2136' }]);
  assert.deepEqual(discovery.seen, ['127.0.0.1:2136', '127.0.0.1:2136']);
});

test('Stop cancels the running query and its session is not reused', async () => {
  const sdk = makeSdk({ answer: () => [{ columns: [column('ok', T.int32)], rows: [row({ int32Value: 1 })] }] });
  setSdk(sdk);
  let cancel = null;
  const running = query(conn(), 'WAIT', { onCancelable: (fn) => { cancel = fn; } });
  await tick();
  await tick();
  assert.equal(typeof cancel, 'function');
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  assert.equal(sdk.sessions[0].closing, true);
  // The Driver stays open for the next query.
  assert.equal((await query(conn(), 'SELECT 1')).success, true);
  assert.equal(sdk.drivers.length, 1);
});

test("errors come back with YDB's message, network and TLS errors in plain words", async () => {
  const issue = (message, extra) => ({ message, ...extra });
  const missing = Object.assign(new Error('Scheme error (code 400070): [...]'), {
    issues: [issue('Type annotation', { issues: [issue('At function: KiReadTable!', { issues: [issue('Cannot find table \'db.[/local/nope]\' because it does not exist or you do not have access permissions.')] })] })],
  });
  const syntax = Object.assign(new Error('Generic error (code 400080): [...]'), {
    issues: [issue("Unexpected token 'FORM' : syntax error...", { position: { row: 1, column: 10 } })],
  });
  const sdk = makeSdk({
    answer: (text) => {
      if (text.includes('nope')) throw missing;
      if (text.includes('FORM')) throw syntax;
      throw Object.assign(new Error('Unauthenticated (code 400020)'), {});
    },
  });
  setSdk(sdk);
  assert.deepEqual(await query(conn(), 'SELECT * FROM nope'), {
    success: false,
    error: "Cannot find table 'db.[/local/nope]' because it does not exist or you do not have access permissions.",
  });
  assert.equal((await query(conn(), 'SELECT * FORM t')).error, "Unexpected token 'FORM' : syntax error... (line 1, column 10)");
  assert.equal((await query(conn(), 'SELECT 1')).error, 'YDB did not accept the sign-in (user name and password, or token)');

  assert.equal(
    messageOf(new Error('14 UNAVAILABLE: No connection established. Last error: connect ECONNREFUSED 127.0.0.1:2136')),
    'Nothing answers at 127.0.0.1:2136. Is YDB running on this port?',
  );
  assert.equal(messageOf(new Error('getaddrinfo ENOTFOUND nohost.example')), 'The host nohost.example was not found');
  assert.match(messageOf(new Error('self-signed certificate in certificate chain')), /not trusted.*CA certificate file/);
  assert.match(messageOf(new Error("Hostname/IP does not match certificate's altnames")), /for another host name/);
  assert.match(messageOf(new Error('SSL routines:ssl3_get_record:wrong version number')), /does not speak TLS/);
  assert.equal(messageOf(new Error('Not found (code 400140)')), 'Not found');
  assert.equal(messageOf(new Error('something else')), 'something else');
});

test('connection errors are reported by query, test and the folder picker', async () => {
  const refused = () => {
    throw new Error('14 UNAVAILABLE: No connection established. Last error: connect ECONNREFUSED 10.0.0.9:2136 (2026-12-16)');
  };
  setSdk(makeSdk({ connect: refused }));
  const answer = await query(conn(), 'SELECT 1');
  assert.equal(answer.error, 'Nothing answers at 10.0.0.9:2136. Is YDB running on this port?');
  await assert.rejects(extension.internals.test(conn()), /Nothing answers at 10\.0\.0\.9:2136/);
  await assert.rejects(listDirectories(conn()), /Nothing answers/);
  await assert.rejects(extractSchema(conn()), /Nothing answers/);
});

// ------------------------------------------------------- the Data tree

const schemeTree = {
  '': [
    { name: '.sys', type: 1 },
    { name: '.hidden_folder', type: 'DIRECTORY' },
    { name: 'root_table', type: 2 },
    { name: 'demo', type: 1 },
    { name: 'store', type: 12 },
    { name: 'topic', type: 17 },
  ],
  demo: [
    { name: 'customers', type: 'TABLE' },
    { name: 'totals', type: 20 },
    { name: 'deep', type: 1 },
  ],
  'demo/deep': [{ name: 'events', type: 13 }],
  store: [],
  '.sys': [{ name: 'partition_stats', type: 2 }],
};
const schemeTables = {
  root_table: { columns: [column('k', T.utf8)], primaryKey: ['k'] },
  'demo/customers': {
    columns: [column('id', T.int64), column('name', T.optional(T.utf8)), column('balance', T.optional(T.decimal(22, 9)))],
    primaryKey: ['id'],
  },
  'demo/deep/events': { columns: [column('ts', T.timestamp), column('host', T.utf8)], primaryKey: ['host', 'ts'] },
};

test('the Data tree gets tables, column tables and views by folder, without hidden folders', async () => {
  const sdk = makeSdk({
    tree: schemeTree,
    tables: schemeTables,
    answer: (text) => {
      assert.equal(text, 'SELECT * FROM `demo/totals` LIMIT 0');
      return [{ columns: [column('country', T.optional(T.utf8)), column('total', T.optional(T.decimal(22, 9)))], rows: [] }];
    },
  });
  setSdk(sdk);
  const { tables } = await extractSchema(conn());
  assert.deepEqual(
    tables.map((t) => [t.schema, t.name, t.type, t.columns.map((c) => `${c.name}:${c.typeName}:${c.primaryKeySequenceId}:${c.nullable}`)]),
    [
      ['/local', 'root_table', 'TABLE', ['k:Utf8:1:false']],
      ['demo', 'customers', 'TABLE', ['id:Int64:1:false', 'name:Utf8:0:true', 'balance:Decimal(22,9):0:true']],
      ['demo/deep', 'events', 'TABLE', ['ts:Timestamp:2:false', 'host:Utf8:1:false']],
      ['demo', 'totals', 'VIEW', ['country:Utf8:0:true', 'total:Decimal(22,9):0:true']],
    ],
  );
  const balance = tables[1].columns[2];
  assert.equal(balance.precision, 22);
  assert.equal(balance.scale, 9);
  assert.deepEqual(balance.foreignKeys, []);
  assert.equal(tables[1].columns[0].primaryKey, true);
  assert.equal(tables[1].columns[0].ordinalPosition, 1);
});

test('the folder picker lists folders below the database, hidden ones left out', async () => {
  const sdk = makeSdk({ tree: schemeTree });
  setSdk(sdk);
  const handlers = {};
  extension.activate({ connections: { register() {} }, ipc: { handle: (channel, fn) => { handlers[channel] = fn; } }, log: { info() {} } });
  assert.deepEqual(await handlers['ydb:list-directories']({}, conn()), { ok: true, items: ['demo', 'demo/deep', 'store'] });
  assert.equal(sdk.drivers[0].destroyed, true);
  assert.deepEqual(await handlers['ydb:list-directories']({}, conn({ host: '' })), { ok: false, error: 'Host is required' });
});

// ------------------------------------------------------------- helpers

test('sameTarget, nameHint and the agent hint', () => {
  assert.equal(sameTarget(conn(), conn({ host: 'YDB.example.com', port: '2136', schema: 'other', name: 'b' })), true);
  assert.equal(sameTarget(conn(), conn({ database: '/other' })), false);
  assert.equal(sameTarget(conn(), conn({ port: 2135 })), false);
  assert.equal(nameHint(conn({ database: '/ru-central1/b1g/etn01' })), 'etn01');
  assert.equal(nameHint(conn()), 'local');
  const hint = agentHint();
  assert.match(hint, /YQL/);
  assert.match(hint, /PRIMARY KEY/);
  assert.match(hint, /UPSERT/);
  assert.match(hint, /backticks/);
});

test('value helpers: decimals, uuids, intervals, timestamps, containers and type names', () => {
  assert.equal(formatDecimal({ low_128: '5', high_128: '0' }, 3), '0.005');
  // 10^35 and 10^35 + 1 (in two 64-bit halves) are YDB's inf and nan.
  assert.equal(formatDecimal({ low_128: '3136633892082024448', high_128: '5421010862427522' }, 2), 'inf');
  assert.equal(formatDecimal({ low_128: '3136633892082024449', high_128: '5421010862427522' }, 2), 'nan');
  assert.equal(formatDecimal({ low_128: '3136633892082024447', high_128: '5421010862427522' }, 2), '999999999999999999999999999999999.99');
  assert.equal(formatUuid({ low_128: '4743665464302797824', high_128: '75133578647207' }), '550e8400-e29b-41d4-a716-446655440000');
  assert.equal(formatInterval('93784500000'), 'P1DT2H3M4.5S');
  assert.equal(formatInterval('-1500000'), '-PT1.5S');
  assert.equal(formatInterval('0'), 'PT0S');
  assert.equal(formatTimestamp('1000001'), '1970-01-01T00:00:01.000001Z');
  assert.equal(toCell({ listType: { item: T.int64 } }, { items: [{ int64Value: '1' }, { int64Value: '9007199254740993' }] }), '["1","9007199254740993"]');
  assert.equal(
    toCell({ structType: { members: [column('a', T.int32), column('b', T.optional(T.utf8))] } }, { items: [{ int32Value: 1 }, NULL] }),
    '{"a":1,"b":null}',
  );
  assert.equal(toCell(T.string, { bytesValue: Buffer.from([0xff, 0x00]) }), '0xFF00');
  assert.equal(toCell(T.string, { bytesValue: Buffer.from('text') }), 'text');
  assert.equal(toCell(T.datetime, { uint32Value: 1770114600 }), '2026-02-03T10:30:00Z');
  assert.equal(toCell(T.optional(T.optional(T.int32)), { nestedValue: { int32Value: 1 } }), 1);
  assert.equal(typeName({ dictType: { key: T.utf8, payload: T.optional(T.int64) } }), 'Dict<Utf8,Optional<Int64>>');
  assert.equal(typeName({ typeId: 'TIMESTAMP64' }), 'Timestamp64');
  assert.deepEqual(uniqueNames([{ name: 'a' }, { name: 'a' }, {}, { name: 'a' }]), ['a', 'a_2', 'column3', 'a_3']);
});

test("notebooks: Studio's row cap goes on the query itself, so ORDER BY holds", () => {
  const wrap = (body, limit = 200) => `SELECT * FROM (\n${body}\n) AS rs_result LIMIT ${limit}`;
  assert.equal(studioPaging(wrap('SELECT * FROM `t` ORDER BY id')), 'SELECT * FROM `t` ORDER BY id\nLIMIT 200');
  assert.equal(studioPaging(wrap('SELECT * FROM `t` LIMIT 5')), wrap('SELECT * FROM `t` LIMIT 5'));
  assert.equal(studioPaging(wrap('$x = 3;\nSELECT $x AS v')), '$x = 3;\nSELECT $x AS v\nLIMIT 200');
  assert.equal(studioPaging(wrap('SELECT 1;\n-- a comment; with a semicolon\nSELECT "a;b" AS s;')), 'SELECT 1;\n-- a comment; with a semicolon\nSELECT "a;b" AS s\nLIMIT 200');
  assert.equal(studioPaging(wrap('UPSERT INTO `t` (id) VALUES (1)')), 'UPSERT INTO `t` (id) VALUES (1)');
  assert.equal(studioPaging(wrap('PRAGMA TablePathPrefix("/local/demo");\nSELECT * FROM customers')), 'PRAGMA TablePathPrefix("/local/demo");\nSELECT * FROM customers\nLIMIT 200');
  assert.equal(studioPaging('SELECT 1'), 'SELECT 1');
});
