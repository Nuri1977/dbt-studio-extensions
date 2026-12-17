// The main half against a stand-in for node-postgres: what Studio is given,
// the dbt profile, the JDBC URL, results, Stop, errors and the Data tree.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const extension = require('../main.js');
const {
  descriptor,
  dbtSupport,
  rosettaSupport,
  toConfig,
  validate,
  test: testConnection,
  query,
  extractSchema,
  listSchemas,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  typeLabel,
  uniqueNames,
  toCell,
  withEmptyDefault,
  studioPaging,
  closeAllClients,
  storageProperties,
  optionsOf,
  SYSTEM_SCHEMA_PATTERNS,
  clients,
  SYSTEM_SCHEMAS,
  setDriver,
} = extension.internals;

// ------------------------------------------------- a stand-in driver

// `answer(sql, values, client, options)` gives a pg result or throws. The
// statement 'WAIT' runs until it is cancelled (pg_cancel_backend by the
// session's pg_backend_pid(), a 64-bit thread id in openGauss).
const makeDriver = (answer) => {
  const created = [];
  const running = new Map();
  let next = 100;
  class Client {
    constructor(config) {
      this.config = config;
      this.processID = (next += 1);
      this.backendPid = String(140000000000000 + this.processID);
      this.ended = false;
      this.statements = [];
      this.listeners = {};
      created.push(this);
    }
    on(event, fn) {
      this.listeners[event] = fn;
      return this;
    }
    async connect() {
      if (this.config.host === 'unreachable') {
        throw Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:5432'), { code: 'ECONNREFUSED', address: '10.0.0.1', port: 5432 });
      }
    }
    query(textOrOptions, values) {
      const sql = typeof textOrOptions === 'string' ? textOrOptions : textOrOptions.text;
      this.statements.push(textOrOptions);
      if (/pg_backend_pid/.test(sql)) {
        if (this.config.host === 'no-pid.example.com') return Promise.reject(new Error('function pg_backend_pid() does not exist'));
        return Promise.resolve({ rows: [{ pid: this.backendPid }], fields: [{ name: 'pid' }] });
      }
      if (sql === 'WAIT') {
        return new Promise((_resolve, reject) => {
          running.set(this.config.host === 'no-pid.example.com' ? String(this.processID) : this.backendPid, () =>
            reject(Object.assign(new Error('canceling statement due to user request'), { code: '57014' })),
          );
        });
      }
      if (/pg_cancel_backend/.test(sql)) {
        const stop = running.get(values[0]);
        running.delete(values[0]);
        if (stop) stop();
        return Promise.resolve({ rows: [], fields: [] });
      }
      return new Promise((resolve, reject) =>
        setImmediate(() => {
          try {
            resolve(answer(sql, values, this, textOrOptions));
          } catch (error) {
            reject(error);
          }
        }),
      );
    }
    async end() {
      this.ended = true;
    }
  }
  const types = { getTypeParser: () => (value) => `parsed:${value}` };
  return { Client, types, created };
};

const conn = (extra) => ({
  type: 'opengauss',
  name: 'shop',
  host: 'db.example.com',
  port: 5432,
  username: 'analyst',
  password: 'secret',
  database: 'shop',
  schema: 'marts',
  sslmode: 'require',
  ...extra,
});

const refs = {
  env: (name) => `{{ env_var("db-${name}-shop") }}`,
  envInt: (name) => `{{ env_var("db-${name}-shop") | int }}`,
};

test.afterEach(async () => {
  await closeAllClients();
});

// ------------------------------------------------------- descriptor

test('describes openGauss to Studio', () => {
  assert.equal(descriptor.type, 'opengauss');
  assert.equal(descriptor.displayName, 'openGauss');
  assert.deepEqual(descriptor.sql.rules, { quote: 'double', folding: 'lower', limit: 'limit' });
  assert.equal(descriptor.lineageDialect, 'postgres');
  assert.equal(descriptor.capabilities.dbt, true);
  ['pg_catalog', 'information_schema', 'dbe_perf', 'db4ai', 'blockchain', 'snapshot', 'sqladvisor', 'pkg_service'].forEach((name) =>
    assert.ok(SYSTEM_SCHEMAS.includes(name), name),
  );
  assert.ok(SYSTEM_SCHEMA_PATTERNS.includes('dbe\\_%'));
});

test('activate registers the connection and the schema picker', async () => {
  const registered = [];
  const handlers = {};
  extension.activate({
    connections: { register: (item) => registered.push(item) },
    ipc: { handle: (name, fn) => (handlers[name] = fn) },
    log: { info() {} },
  });
  assert.equal(registered.length, 1);
  const item = registered[0];
  ['validate', 'test', 'query', 'extractSchema', 'sameTarget', 'nameHint', 'agentHint', 'dispose'].forEach((key) =>
    assert.equal(typeof item[key], 'function', key),
  );
  assert.equal(item.integrations['rosetta.dbt'].adapterType, 'postgres');
  assert.equal(item.integrations['rosetta.dbt'].adapterPackage, 'dbt-postgres');
  assert.equal(typeof item.integrations['rosetta.rosetta-cli'].toJdbcUrl, 'function');

  setDriver(makeDriver(() => ({ rows: [{ schema_name: 'marts' }, { schema_name: 'public' }] })));
  assert.deepEqual(await handlers['opengauss:list-schemas']({}, conn()), { ok: true, items: ['marts', 'public'] });
  assert.deepEqual(await handlers['opengauss:list-schemas']({}, undefined), { ok: false, error: 'Host is required' });
});

test('the bundled driver loads and has what the extension uses', () => {
  const pg = require(path.join(__dirname, '..', 'vendor', 'pg.js'));
  assert.equal(typeof pg.Client, 'function');
  assert.equal(typeof pg.types.getTypeParser, 'function');
  const client = new pg.Client(toConfig(conn({ host: '127.0.0.1', port: 1 })));
  ['connect', 'query', 'end', 'on', '_handleAuthOpenGauss'].forEach((name) => assert.equal(typeof client[name], 'function', name));
});

// ------------------------------------------------------------- dbt

test('writes a dbt-postgres profile with the login as env vars', () => {
  assert.deepEqual(dbtSupport.toProfileOutput(conn(), refs), {
    type: 'postgres',
    host: 'db.example.com',
    port: 5432,
    user: '{{ env_var("db-user-shop") }}',
    pass: '{{ env_var("db-password-shop", "") }}',
    dbname: 'shop',
    schema: 'marts',
    sslmode: 'require',
    threads: 4,
  });
  const local = dbtSupport.toProfileOutput({ host: ' localhost ', sslmode: 'nonsense', database: ' ', schema: '' }, refs);
  assert.equal(local.host, 'localhost');
  assert.equal(local.port, 5432);
  assert.equal(local.dbname, 'postgres');
  assert.equal(local.schema, 'public');
  assert.equal(local.sslmode, 'disable');
  assert.doesNotMatch(JSON.stringify(dbtSupport.toProfileOutput(conn(), refs)), /secret|analyst/);
});

test('withEmptyDefault only touches a plain env_var reference', () => {
  assert.equal(withEmptyDefault('{{ env_var("db-password-a") }}'), '{{ env_var("db-password-a", "") }}');
  assert.equal(withEmptyDefault("{{env_var('x')}}"), '{{ env_var("x", "") }}');
  assert.equal(withEmptyDefault('plain'), 'plain');
  assert.equal(withEmptyDefault(undefined), undefined);
});

test('reads an imported profiles.yml output, without templated secrets', () => {
  assert.deepEqual(
    dbtSupport.fromProfileOutput({
      host: 'h',
      port: '1234',
      user: '{{ env_var("DB_USER") }}',
      pass: 'x',
      dbname: 'analytics',
      schema: 'marts',
      sslmode: 'verify-full',
    }),
    { host: 'h', port: 1234, database: 'analytics', schema: 'marts', sslmode: 'verify-full' },
  );
  const plain = dbtSupport.fromProfileOutput({ host: 'h', username: 'dbt' });
  assert.equal(plain.username, 'dbt');
  assert.equal(plain.port, 5432);
  assert.equal(plain.database, 'postgres');
  assert.equal(plain.schema, 'public');
  assert.equal(plain.sslmode, 'disable');
});

// ---------------------------------------------------------- Rosetta

test("gives the Rosetta CLI an openGauss JDBC URL", () => {
  assert.equal(
    rosettaSupport.toJdbcUrl(conn()),
    'jdbc:opengauss://db.example.com:5432/shop?sslmode=require&currentSchema=marts',
  );
  assert.equal(rosettaSupport.toJdbcUrl({ host: 'localhost' }), 'jdbc:opengauss://localhost:5432/postgres?sslmode=disable');
  assert.doesNotMatch(rosettaSupport.toJdbcUrl(conn()), /secret|analyst/);
});

// --------------------------------------------------------- settings

test('client settings carry the search path and TLS mode', () => {
  const config = toConfig(conn());
  assert.equal(config.host, 'db.example.com');
  assert.equal(config.port, 5432);
  assert.equal(config.user, 'analyst');
  assert.equal(config.database, 'shop');
  assert.equal(config.options, '-c search_path=marts,public');
  assert.equal(config.application_name, 'Rosetta DBT Studio');
  assert.equal(toConfig(conn({ schema: '' })).options, '-c search_path=public');
  assert.deepEqual(config.ssl, { rejectUnauthorized: false });
  assert.equal(toConfig(conn({ sslmode: 'disable' })).ssl, false);
  assert.deepEqual(toConfig(conn({ sslmode: 'verify-full' })).ssl, { rejectUnauthorized: true });
  assert.equal(toConfig(conn({ sslmode: 'verify-ca' })).ssl.rejectUnauthorized, true);
  assert.equal(toConfig(conn({ sslmode: 'verify-ca' })).ssl.checkServerIdentity(), undefined);
  assert.equal(toConfig(conn({ password: undefined, port: '' })).password, '');
  assert.equal(toConfig(conn({ port: '' })).port, 5432);
});

test('validate names the field that is wrong', async () => {
  await validate(conn());
  await validate(conn({ port: '', schema: '' }));
  await assert.rejects(validate(conn({ host: ' ' })), /Host is required/);
  await assert.rejects(validate(conn({ port: 'abc' })), /Port must be/);
  await assert.rejects(validate(conn({ port: 70000 })), /Port must be/);
  await assert.rejects(validate(conn({ username: '' })), /User is required/);
  await assert.rejects(validate(conn({ sslmode: 'prefer' })), /Unknown SSL mode/);
  await assert.rejects(validate(conn({ schema: 'a,b' })), /schema name/);
  await assert.rejects(validate(conn({ schema: 'my schema' })), /schema name/);
});

// ------------------------------------------------------------- test

test('the connection test opens its own client and closes it', async () => {
  const driver = makeDriver((sql) => {
    assert.equal(sql, 'SELECT 1 AS ok');
    return { rows: [{ ok: 1 }], fields: [{ name: 'ok' }] };
  });
  setDriver(driver);
  assert.equal(await testConnection(conn()), true);
  assert.equal(driver.created.length, 1);
  assert.equal(driver.created[0].ended, true);
  assert.equal(clients.size, 0);
});

test('a failed connection test says why, in words a user can act on', async () => {
  const refused = makeDriver(() => ({ rows: [] }));
  setDriver(refused);
  await assert.rejects(testConnection(conn({ host: 'unreachable' })), /Nothing answers at 10\.0\.0\.1:5432\. Is openGauss running on this port\?/);
  // A client that could not log in is closed at once.
  assert.equal(refused.created[0].ended, true);
  setDriver(
    makeDriver(() => {
      throw Object.assign(new Error('password authentication failed for user "analyst"'), { hint: 'Check the password' });
    }),
  );
  await assert.rejects(testConnection(conn()), /password authentication failed for user "analyst"\nHINT: Check the password/);
  assert.equal(messageOf(Object.assign(new Error('x'), { code: 'ENOTFOUND', hostname: 'nohost' })), 'The host nohost was not found');
  assert.equal(messageOf(null), 'Unknown error');
  assert.equal(messageOf(Object.assign(new Error('permission denied for schema x'), { detail: 'N/A', hint: 'N/A' })), 'permission denied for schema x');
  assert.match(
    messageOf(new Error('Forbid remote connection with initial user.')),
    /initial user \(omm\) can only log in on the server itself/,
  );
});

// ------------------------------------------------------------ query

test('a query returns rows by column name, with text for dates and numbers', async () => {
  const driver = makeDriver((sql, _values, _client, options) => {
    assert.equal(options.rowMode, 'array');
    [1082, 1083, 1114, 1184, 1266, 20, 1700].forEach((oid) => assert.equal(options.types.getTypeParser(oid)('v'), 'v'));
    assert.equal(options.types.getTypeParser(23)('7'), 'parsed:7');
    return {
      rowCount: 2,
      fields: [
        { name: 'id', dataTypeID: 20 },
        { name: '?column?', dataTypeID: 25 },
        { name: '?column?', dataTypeID: 25 },
        { name: 'raw', dataTypeID: 17 },
      ],
      rows: [
        ['9007199254740993', 'a', 'b', Buffer.from([1, 255])],
        ['2', null, { k: 1 }, null],
      ],
    };
  });
  setDriver(driver);
  const result = await query(conn(), 'SELECT 1');
  assert.equal(result.success, true);
  assert.equal(result.rowCount, 2);
  assert.deepEqual(result.fields, [
    { name: 'id', type: 20 },
    { name: '?column?', type: 25 },
    { name: '?column?_2', type: 25 },
    { name: 'raw', type: 17 },
  ]);
  assert.deepEqual(result.data[0], { id: '9007199254740993', '?column?': 'a', '?column?_2': 'b', raw: '\\x01ff' });
  assert.deepEqual(result.data[1], { id: '2', '?column?': null, '?column?_2': '{"k":1}', raw: null });
});

test('queries reuse one client per connection settings', async () => {
  const driver = makeDriver(() => ({ rows: [], fields: [], rowCount: 0 }));
  setDriver(driver);
  await query(conn(), 'SELECT 1');
  await query(conn({ name: 'renamed' }), 'SELECT 2');
  assert.equal(driver.created.length, 1);
  await query(conn({ schema: 'raw' }), 'SELECT 3');
  assert.equal(driver.created.length, 2);
  assert.equal(clients.size, 2);
  await closeAllClients();
  assert.equal(clients.size, 0);
  assert.equal(driver.created[0].ended, true);
});

test('a client the server drops is not reused', async () => {
  const driver = makeDriver(() => ({ rows: [], fields: [], rowCount: 0 }));
  setDriver(driver);
  await query(conn(), 'SELECT 1');
  driver.created[0].listeners.end();
  assert.equal(clients.size, 0);
  await query(conn(), 'SELECT 1');
  assert.equal(driver.created.length, 2);
});

test('several statements show the last result; a statement without rows gives a count', async () => {
  setDriver(
    makeDriver(() => [
      { rows: [], fields: [], rowCount: 1 },
      { rows: [[5]], fields: [{ name: 'n', dataTypeID: 23 }], rowCount: 1 },
    ]),
  );
  const result = await query(conn(), 'INSERT ...; SELECT n');
  assert.deepEqual(result.data, [{ n: 5 }]);

  setDriver(makeDriver(() => ({ rows: [], fields: [], rowCount: 3 })));
  const insert = await query(conn({ name: 'other', schema: 'x' }), 'INSERT INTO t VALUES (1),(2),(3)');
  assert.deepEqual(insert, { success: true, data: [], fields: [], rowCount: 3 });
});

test("Stop cancels the statement by the session's pg_backend_pid() from a second connection", async () => {
  const driver = makeDriver(() => ({ rows: [[1]], fields: [{ name: 'one', dataTypeID: 23 }] }));
  setDriver(driver);
  let cancel = null;
  const running = query(conn(), 'WAIT', { onCancelable: (fn) => (cancel = fn) });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(typeof cancel, 'function');
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  const [first, other] = driver.created;
  // The first client asked for its session id once, right after connecting.
  assert.match(first.statements[0], /SELECT pg_backend_pid\(\)::text AS pid/);
  const stop = other.statements.find((s) => typeof s === 'string' && /pg_cancel_backend/.test(s));
  assert.ok(stop);
  // openGauss's pg_cancel_backend takes the 64-bit thread id.
  assert.match(stop, /pg_cancel_backend\(\$1::bigint\)/);
  assert.equal(other.ended, true);
  // The second connection does not ask for its own id.
  assert.ok(!other.statements.some((s) => typeof s === 'string' && /pg_backend_pid/.test(s)));
  // The first connection stays for the next statement.
  assert.deepEqual((await query(conn(), 'SELECT 1')).data, [{ one: 1 }]);
  assert.equal(first.ended, false);
});

test('Stop falls back to the protocol process id when pg_backend_pid() cannot be read', async () => {
  const driver = makeDriver(() => ({ rows: [], fields: [] }));
  setDriver(driver);
  let cancel = null;
  const running = query(conn({ host: 'no-pid.example.com' }), 'WAIT', { onCancelable: (fn) => (cancel = fn) });
  await new Promise((resolve) => setTimeout(resolve, 10));
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
});

test('a statement the server cancels on its own also reads as cancelled', async () => {
  setDriver(
    makeDriver(() => {
      throw Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' });
    }),
  );
  assert.deepEqual(await query(conn(), 'SELECT 1'), { success: false, error: 'Query cancelled' });
});

test('a failed query gives the server message with its detail', async () => {
  setDriver(
    makeDriver(() => {
      throw Object.assign(new Error('relation "nope" does not exist'), { detail: 'searched marts' });
    }),
  );
  assert.deepEqual(await query(conn(), 'SELECT * FROM nope'), {
    success: false,
    error: 'relation "nope" does not exist\nDETAIL: searched marts',
  });
});

test("Studio's notebook row cap goes on the query itself", async () => {
  const seen = [];
  setDriver(
    makeDriver((sql) => {
      seen.push(sql);
      return { rows: [], fields: [] };
    }),
  );
  await query(conn(), 'SELECT * FROM (\nSELECT * FROM t ORDER BY id\n) AS rs_result LIMIT 100');
  assert.equal(seen[0], 'SELECT * FROM t ORDER BY id\nLIMIT 100');
});

test('studioPaging leaves a query that limits itself, and other text, alone', () => {
  const wrapped = 'SELECT * FROM (\nSELECT * FROM t LIMIT 5\n) AS rs_result LIMIT 100';
  assert.equal(studioPaging(wrapped), wrapped);
  const fetch = 'SELECT * FROM (\nSELECT * FROM t FETCH FIRST 5 ROWS ONLY\n) AS rs_result LIMIT 100';
  assert.equal(studioPaging(fetch), fetch);
  assert.equal(
    studioPaging("SELECT * FROM (\nSELECT 'limit' AS w, (SELECT 1 LIMIT 1) AS x -- note\n) AS rs_result LIMIT 10"),
    "SELECT 'limit' AS w, (SELECT 1 LIMIT 1) AS x -- note\nLIMIT 10",
  );
  assert.equal(studioPaging('SELECT 1'), 'SELECT 1');
  assert.equal(studioPaging(undefined), undefined);
});

// ----------------------------------------------------------- schema

const col = (schema, table, name, position, extra) => ({
  table_schema: schema,
  table_name: table,
  table_type: 'BASE TABLE',
  column_name: name,
  ordinal_position: position,
  data_type: 'integer',
  udt_name: 'int4',
  is_nullable: 'YES',
  column_default: null,
  is_identity: 'NO',
  character_maximum_length: null,
  numeric_precision: null,
  numeric_scale: null,
  ...extra,
});

test('the Data tree gets tables, views, primary keys and foreign keys', async () => {
  const seen = [];
  setDriver(
    makeDriver((sql) => {
      seen.push(sql);
      if (/parttype/.test(sql)) {
        return {
          rows: [
            { table_schema: 'marts', table_name: 'orders', parttype: 'p', reloptions: ['orientation=row', 'compression=no'] },
            { table_schema: 'marts', table_name: 'items', parttype: 'n', reloptions: ['orientation=column', 'compression=low'] },
          ],
        };
      }
      if (/table_constraints/.test(sql)) {
        return {
          rows: [
            { table_schema: 'marts', table_name: 'orders', column_name: 'id', ordinal_position: 1, constraint_type: 'PRIMARY KEY', constraint_name: 'orders_pkey' },
            { table_schema: 'marts', table_name: 'items', column_name: 'order_id', ordinal_position: 1, constraint_type: 'PRIMARY KEY', constraint_name: 'items_pkey' },
            { table_schema: 'marts', table_name: 'items', column_name: 'line', ordinal_position: 2, constraint_type: 'PRIMARY KEY', constraint_name: 'items_pkey' },
            {
              table_schema: 'marts', table_name: 'items', column_name: 'order_id', ordinal_position: 1, constraint_type: 'FOREIGN KEY',
              constraint_name: 'items_order_fk', ref_schema: 'marts', ref_table: 'orders', ref_column: 'id',
            },
          ],
        };
      }
      return {
        rows: [
          col('marts', 'orders', 'id', 1, { data_type: 'bigint', is_nullable: 'NO', column_default: "nextval('orders_id_seq'::regclass)" }),
          col('marts', 'orders', 'amount', 2, { data_type: 'numeric', numeric_precision: 10, numeric_scale: 2 }),
          col('marts', 'orders', 'note', 3, { data_type: 'character varying', character_maximum_length: 20 }),
          col('marts', 'orders', 'tags', 4, { data_type: 'ARRAY', udt_name: '_text' }),
          col('marts', 'orders', 'shape', 5, { data_type: 'USER-DEFINED', udt_name: 'geometry' }),
          col('marts', 'items', 'order_id', 1, { data_type: 'bigint', is_nullable: 'NO' }),
          col('marts', 'items', 'line', 2, { is_nullable: 'NO', is_identity: 'YES' }),
          col('marts', 'big', 'id', 1, { table_type: 'VIEW', data_type: 'bigint' }),
        ],
      };
    }),
  );
  const { tables } = await extractSchema(conn());
  assert.deepEqual(
    tables.map((t) => [t.schema, t.name, t.type, t.columns.map((c) => c.typeName)]),
    [
      ['marts', 'orders', 'TABLE', ['bigint', 'numeric(10,2)', 'character varying(20)', 'text[]', 'geometry']],
      ['marts', 'items', 'TABLE', ['bigint', 'integer']],
      ['marts', 'big', 'VIEW', ['bigint']],
    ],
  );
  const [id, amount, note] = tables[0].columns;
  assert.equal(id.primaryKey, true);
  assert.equal(id.primaryKeySequenceId, 1);
  assert.equal(id.autoincrement, true);
  assert.equal(id.nullable, false);
  assert.equal(amount.precision, 10);
  assert.equal(amount.scale, 2);
  assert.equal(amount.primaryKey, false);
  assert.equal(note.columnDisplaySize, 20);
  assert.equal(note.nullable, true);
  const [orderId, line] = tables[1].columns;
  assert.equal(orderId.primaryKeySequenceId, 1);
  assert.equal(line.primaryKeySequenceId, 2);
  assert.equal(line.autoincrement, true);
  assert.deepEqual(orderId.foreignKeys, [{ name: 'items_order_fk', schema: 'marts', tableName: 'orders', columnName: 'id', keySeq: 1 }]);
  assert.deepEqual(line.foreignKeys, []);
  assert.match(seen[0], /information_schema\.columns/);
  assert.match(seen[0], /current_database\(\)/);
  SYSTEM_SCHEMAS.forEach((name) => assert.ok(seen[0].includes(`'${name}'`), name));
  assert.match(seen[1], /PRIMARY KEY', 'FOREIGN KEY'/);
  SYSTEM_SCHEMA_PATTERNS.forEach((pattern) => assert.ok(seen[0].includes(`NOT LIKE '${pattern}'`), pattern));
  // Tables and views that belong to an extension are left out.
  assert.match(seen[0], /deptype = 'e'/);
  assert.match(seen[1], /deptype = 'e'/);
  // openGauss storage details go on the columns: partitioned, column store.
  assert.match(seen[2], /pg_class/);
  assert.deepEqual(id.columnProperties, [{ key: 'partitioned', value: 'true' }]);
  assert.deepEqual(orderId.columnProperties, [
    { key: 'orientation', value: 'column' },
    { key: 'compression', value: 'low' },
  ]);
  assert.deepEqual(tables[2].columns[0].columnProperties, []);
});

test('the Data tree still loads when the storage details cannot be read', async () => {
  setDriver(
    makeDriver((sql) => {
      if (/parttype/.test(sql)) throw new Error('column c.parttype does not exist');
      if (/table_constraints/.test(sql)) return { rows: [] };
      return { rows: [col('public', 'plain', 'id', 1)] };
    }),
  );
  const { tables } = await extractSchema(conn());
  assert.equal(tables.length, 1);
  assert.deepEqual(tables[0].columns[0].columnProperties, []);
});

test('storage properties from reloptions', () => {
  assert.deepEqual(storageProperties(undefined), []);
  assert.deepEqual(storageProperties({ parttype: 'n', reloptions: ['orientation=row', 'compression=no'] }), []);
  assert.deepEqual(storageProperties({ parttype: 's', reloptions: '{orientation=row,storage_type=USTORE}' }), [
    { key: 'storage_type', value: 'ustore' },
    { key: 'partitioned', value: 'subpartitioned' },
  ]);
  assert.deepEqual(optionsOf(null), {});
  assert.deepEqual(optionsOf(['Orientation=Column', 'bad']), { orientation: 'column' });
});

test('the schema picker lists user schemas without the search path', async () => {
  const driver = makeDriver((sql) => {
    assert.match(sql, /information_schema\.schemata/);
    assert.match(sql, /pg_namespace'::regclass AND d\.deptype = 'e'/);
    return { rows: [{ schema_name: 'marts' }, { schema_name: 'public' }] };
  });
  setDriver(driver);
  assert.deepEqual(await listSchemas(conn()), ['marts', 'public']);
  assert.equal(driver.created[0].config.options, undefined);
  await assert.rejects(listSchemas(conn({ host: '' })), /Host is required/);
});

// ------------------------------------------------------------ hints

test('sameTarget, nameHint, agentHint, type labels and cells', () => {
  assert.equal(sameTarget(conn(), conn({ host: 'DB.example.com', schema: 'other' })), true);
  assert.equal(sameTarget(conn(), conn({ database: 'other' })), false);
  assert.equal(sameTarget(conn(), conn({ port: 1 })), false);
  assert.equal(nameHint(conn()), 'shop');
  assert.equal(nameHint(conn({ database: 'postgres' })), 'db.example.com');
  assert.match(agentHint(), /openGauss/);
  assert.match(agentHint(), /datcompatibility/);
  assert.match(agentHint(), /orientation = column/);
  assert.match(agentHint(), /ON DUPLICATE KEY UPDATE/);
  assert.match(agentHint(), /"\$user", public/);
  assert.equal(typeLabel({ data_type: 'numeric' }), 'numeric');
  assert.equal(typeLabel({ data_type: 'bit', character_maximum_length: 4 }), 'bit(4)');
  assert.equal(toCell(new Date('2026-01-02T03:04:05Z')), '2026-01-02T03:04:05.000Z');
  assert.deepEqual(uniqueNames([{ name: 'a' }, { name: 'a' }, {}]), ['a', 'a_2', 'column3']);
});
