// The main half against a stand-in for vertica-nodejs: what Studio is given,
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
  binaryToHex,
  toInteger,
  typesFor,
  uniqueNames,
  toCell,
  withEmptyDefault,
  studioPaging,
  closeAllClients,
  clients,
  SYSTEM_SCHEMAS,
  DEFAULT_USER,
  setDriver,
} = extension.internals;

// ------------------------------------------------- a stand-in driver

// `answer(sql, values, client, options)` gives a result or throws. The
// statement 'WAIT' runs until INTERRUPT_STATEMENT names its session.
const makeDriver = (answer) => {
  const created = [];
  const running = new Map();
  let next = 100;
  class Client {
    constructor(config) {
      this.config = config;
      this.id = (next += 1);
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
        throw Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:5433'), { code: 'ECONNREFUSED', address: '10.0.0.1', port: 5433 });
      }
    }
    query(textOrOptions, values) {
      const sql = typeof textOrOptions === 'string' ? textOrOptions : textOrOptions.text;
      this.statements.push(sql);
      if (/v_monitor\.current_session/.test(sql)) return Promise.resolve({ rows: [{ session_id: `node-${this.id}` }], fields: [] });
      if (/^SET SEARCH_PATH/.test(sql)) {
        if (/"missing"/.test(sql)) return Promise.reject(Object.assign(new Error('Schema "missing" does not exist'), { code: '3F000' }));
        return Promise.resolve({ rows: [], fields: [] });
      }
      if (sql === 'WAIT') {
        return new Promise((_resolve, reject) => {
          running.set(`node-${this.id}`, () =>
            reject(Object.assign(new Error('Execution canceled by operator'), { code: '57014' })),
          );
        });
      }
      if (/FROM v_monitor\.sessions/.test(sql)) {
        return Promise.resolve({ rows: running.has(values[0]) ? [{ statement_id: 7 }] : [], fields: [] });
      }
      if (/INTERRUPT_STATEMENT/.test(sql)) {
        assert.equal(values[1], 7);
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
  type: 'vertica',
  name: 'shop',
  host: 'db.example.com',
  port: 5433,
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

test('describes Vertica to Studio', () => {
  assert.equal(descriptor.type, 'vertica');
  assert.equal(descriptor.displayName, 'Vertica');
  assert.deepEqual(descriptor.sql.rules, { quote: 'double', folding: 'lower', limit: 'limit' });
  assert.equal(descriptor.capabilities.dbt, true);
  assert.equal(DEFAULT_USER, 'dbadmin');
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
  assert.equal(item.integrations['rosetta.dbt'].adapterType, 'vertica');
  assert.equal(item.integrations['rosetta.dbt'].adapterPackage, 'dbt-vertica');
  assert.equal(typeof item.integrations['rosetta.rosetta-cli'].toJdbcUrl, 'function');

  setDriver(makeDriver(() => ({ rows: [{ schema_name: 'marts' }, { schema_name: 'public' }] })));
  assert.deepEqual(await handlers['vertica:list-schemas']({}, conn()), { ok: true, items: ['marts', 'public'] });
  assert.deepEqual(await handlers['vertica:list-schemas']({}, undefined), { ok: false, error: 'Host is required' });
});

test('the bundled driver loads and has what the extension uses', () => {
  const vertica = require(path.join(__dirname, '..', 'vendor', 'vertica.js'));
  assert.equal(typeof vertica.Client, 'function');
  assert.equal(typeof vertica.types.getTypeParser, 'function');
  const { searchPath, ...settings } = toConfig(conn({ host: '127.0.0.1', port: 1 }));
  const client = new vertica.Client(settings);
  ['connect', 'query', 'end', 'on'].forEach((name) => assert.equal(typeof client[name], 'function', name));
  assert.equal(searchPath, 'marts');
});

// ------------------------------------------------------------- dbt

test('writes a dbt-vertica profile with the login as env vars', () => {
  assert.deepEqual(dbtSupport.toProfileOutput(conn(), refs), {
    type: 'vertica',
    host: 'db.example.com',
    port: 5433,
    username: '{{ env_var("db-user-shop") }}',
    password: '{{ env_var("db-password-shop", "") }}',
    database: 'shop',
    schema: 'marts',
    ssl: true,
    threads: 4,
  });
  const local = dbtSupport.toProfileOutput({ host: ' localhost ', sslmode: 'nonsense', database: ' ', schema: '' }, refs);
  assert.equal(local.host, 'localhost');
  assert.equal(local.port, 5433);
  assert.equal(local.database, 'VMart');
  assert.equal(local.schema, 'public');
  assert.equal(local.ssl, false);
  assert.doesNotMatch(JSON.stringify(dbtSupport.toProfileOutput(conn(), refs)), /secret|analyst/);
});

test('withEmptyDefault only touches a plain env_var reference', () => {
  assert.equal(withEmptyDefault('{{ env_var("db-password-a") }}'), '{{ env_var("db-password-a", "") }}');
  assert.equal(withEmptyDefault('plain'), 'plain');
  assert.equal(withEmptyDefault(undefined), undefined);
});

test('reads an imported profiles.yml output, without templated secrets', () => {
  assert.deepEqual(
    dbtSupport.fromProfileOutput({
      host: 'h',
      port: '1234',
      username: '{{ env_var("DB_USER") }}',
      password: 'x',
      database: 'analytics',
      schema: 'marts',
      ssl: true,
    }),
    { host: 'h', port: 1234, database: 'analytics', schema: 'marts', sslmode: 'verify-full' },
  );
  const plain = dbtSupport.fromProfileOutput({ host: 'h', username: 'dbt', ssl: 'false' });
  assert.equal(plain.username, 'dbt');
  assert.equal(plain.port, 5433);
  assert.equal(plain.database, 'VMart');
  assert.equal(plain.schema, 'public');
  assert.equal(plain.sslmode, 'disable');
});

// ---------------------------------------------------------- Rosetta

test('gives the Rosetta CLI a Vertica JDBC URL', () => {
  assert.equal(
    rosettaSupport.toJdbcUrl(conn()),
    'jdbc:vertica://db.example.com:5433/shop?TLSmode=require&SearchPath=marts%2Cpublic',
  );
  assert.equal(rosettaSupport.toJdbcUrl({ host: 'localhost' }), 'jdbc:vertica://localhost:5433/VMart?TLSmode=disable');
  assert.doesNotMatch(rosettaSupport.toJdbcUrl(conn()), /secret|analyst/);
});

// --------------------------------------------------------- settings

test('client settings carry the TLS mode, a label and the search path', () => {
  const config = toConfig(conn());
  assert.equal(config.host, 'db.example.com');
  assert.equal(config.port, 5433);
  assert.equal(config.user, 'analyst');
  assert.equal(config.database, 'shop');
  assert.equal(config.tls_mode, 'require');
  assert.equal(config.client_label, 'Rosetta DBT Studio');
  assert.equal(config.searchPath, 'marts');
  assert.equal(config.tls_host, undefined);
  assert.equal(toConfig(conn({ sslmode: 'verify-full' })).tls_host, 'db.example.com');
  assert.equal(toConfig(conn({ sslmode: undefined })).tls_mode, 'disable');
  assert.equal(toConfig(conn({ password: undefined, port: '' })).password, '');
  assert.equal(toConfig(conn({ port: '' })).port, 5433);
});

test('validate names the field that is wrong', async () => {
  await validate(conn());
  await validate(conn({ port: '', schema: '' }));
  await assert.rejects(validate(conn({ host: ' ' })), /Host is required/);
  await assert.rejects(validate(conn({ port: 'abc' })), /Port must be/);
  await assert.rejects(validate(conn({ username: '' })), /User is required/);
  await assert.rejects(validate(conn({ sslmode: 'prefer' })), /Unknown SSL mode/);
  await assert.rejects(validate(conn({ schema: 'a,b' })), /schema name/);
});

// ------------------------------------------------------------- test

test('the connection test sets the search path, reads the session and closes', async () => {
  const driver = makeDriver((sql) => {
    assert.equal(sql, 'SELECT 1 AS ok');
    return { rows: [{ ok: 1 }], fields: [{ name: 'ok' }] };
  });
  setDriver(driver);
  assert.equal(await testConnection(conn()), true);
  const [client] = driver.created;
  assert.equal(client.config.searchPath, undefined);
  assert.equal(client.config.tls_mode, 'require');
  assert.deepEqual(client.statements.slice(0, 2), [
    'SET SEARCH_PATH TO "marts", public',
    'SELECT session_id FROM v_monitor.current_session',
  ]);
  assert.equal(client.ended, true);
  assert.equal(clients.size, 0);
});

test('a schema that does not exist yet keeps the default search path', async () => {
  setDriver(makeDriver(() => ({ rows: [{ ok: 1 }], fields: [] })));
  assert.equal(await testConnection(conn({ schema: 'missing' })), true);
  const driver = makeDriver(() => ({ rows: [{ ok: 1 }], fields: [] }));
  setDriver(driver);
  await testConnection(conn({ schema: '' }));
  assert.ok(!driver.created[0].statements.some((s) => /SEARCH_PATH/.test(s)));
});

test('a failed connection test says why, in words a user can act on', async () => {
  setDriver(makeDriver(() => ({ rows: [] })));
  await assert.rejects(testConnection(conn({ host: 'unreachable' })), /Nothing answers at 10\.0\.0\.1:5433\. Is Vertica running on this port\?/);
  setDriver(
    makeDriver(() => {
      throw Object.assign(new Error('Authentication failed for username "analyst"'), { hint: 'Check the password' });
    }),
  );
  await assert.rejects(testConnection(conn()), /Authentication failed for username "analyst"\nHINT: Check the password/);
  assert.equal(messageOf(Object.assign(new Error('x'), { code: 'ENOTFOUND', hostname: 'nohost' })), 'The host nohost was not found');
  assert.equal(messageOf(null), 'Unknown error');
});

// ------------------------------------------------------------ query

test('values keep their exact form: big integers, numerics, dates, binary', () => {
  const types = typesFor();
  assert.equal(types.getTypeParser(6)('12'), 12);
  assert.equal(types.getTypeParser(6)('9007199254740993'), '9007199254740993');
  [10, 11, 12, 13, 14, 15, 16].forEach((oid) => assert.equal(types.getTypeParser(oid)('v'), 'v'));
  [17, 116, 117].forEach((oid) => assert.equal(types.getTypeParser(oid)('\\001\\377'), '\\x01ff'));
  assert.equal(types.getTypeParser(5)('t'), 'parsed:t');
  assert.equal(binaryToHex('a\\\\b'), '\\x615c62');
  assert.equal(binaryToHex(null), null);
  assert.equal(toInteger('-3'), -3);
});

test('a query returns rows by column name', async () => {
  const driver = makeDriver((sql, _values, _client, options) => {
    assert.equal(options.rowMode, 'array');
    assert.equal(typeof options.types.getTypeParser, 'function');
    return {
      command: 'SELECT',
      fields: [
        { name: 'id', dataTypeID: 6 },
        { name: 'x', dataTypeID: 9 },
        { name: 'x', dataTypeID: 9 },
        { name: 'meta', dataTypeID: 9 },
      ],
      rows: [
        ['9007199254740993', 'a', 'b', { k: 1 }],
        [2, null, 'c', null],
      ],
    };
  });
  setDriver(driver);
  const result = await query(conn(), 'SELECT 1');
  assert.equal(result.success, true);
  assert.equal(result.rowCount, 2);
  assert.deepEqual(result.fields, [
    { name: 'id', type: 6 },
    { name: 'x', type: 9 },
    { name: 'x_2', type: 9 },
    { name: 'meta', type: 9 },
  ]);
  assert.deepEqual(result.data[0], { id: '9007199254740993', x: 'a', x_2: 'b', meta: '{"k":1}' });
  assert.deepEqual(result.data[1], { id: 2, x: null, x_2: 'c', meta: null });
});

test('queries reuse one client per connection settings', async () => {
  const driver = makeDriver(() => ({ rows: [], fields: [] }));
  setDriver(driver);
  await query(conn(), 'SELECT 1');
  await query(conn({ name: 'renamed' }), 'SELECT 2');
  assert.equal(driver.created.length, 1);
  await query(conn({ schema: 'raw' }), 'SELECT 3');
  assert.equal(driver.created.length, 2);
  await closeAllClients();
  assert.equal(clients.size, 0);
  assert.equal(driver.created[0].ended, true);
});

test('a client the server drops is not reused', async () => {
  const driver = makeDriver(() => ({ rows: [], fields: [] }));
  setDriver(driver);
  await query(conn(), 'SELECT 1');
  driver.created[0].listeners.end();
  assert.equal(clients.size, 0);
  await query(conn(), 'SELECT 1');
  assert.equal(driver.created.length, 2);
});

test('several statements show the last result; one without rows gives a count', async () => {
  setDriver(
    makeDriver(() => [
      { command: 'INSERT', rows: [{ OUTPUT: 1 }], fields: [{ name: 'OUTPUT', dataTypeID: 6 }], rowCount: 1 },
      { command: 'SELECT', rows: [[5]], fields: [{ name: 'n', dataTypeID: 6 }] },
    ]),
  );
  assert.deepEqual((await query(conn(), 'INSERT ...; SELECT n')).data, [{ n: 5 }]);
  setDriver(makeDriver(() => ({ command: 'COMMIT', rows: [], fields: [{ name: 'x' }], rowCount: 0 })));
  assert.deepEqual(await query(conn({ schema: 'x' }), 'COMMIT'), { success: true, data: [], fields: [], rowCount: 0 });
});

test('Stop interrupts the statement from a second connection', async () => {
  const driver = makeDriver(() => ({ command: 'SELECT', rows: [[1]], fields: [{ name: 'one', dataTypeID: 6 }] }));
  setDriver(driver);
  let cancel = null;
  const running = query(conn(), 'WAIT', { onCancelable: (fn) => (cancel = fn) });
  await new Promise((resolve) => setTimeout(resolve, 10));
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  const [first, other] = driver.created;
  assert.ok(other.statements.some((s) => /INTERRUPT_STATEMENT/.test(s)));
  assert.equal(other.ended, true);
  assert.deepEqual((await query(conn(), 'SELECT 1')).data, [{ one: 1 }]);
  assert.equal(first.ended, false);
});

test('Stop after the statement finished does nothing', async () => {
  const driver = makeDriver(() => ({ command: 'SELECT', rows: [[1]], fields: [{ name: 'one', dataTypeID: 6 }] }));
  setDriver(driver);
  let cancel = null;
  await query(conn(), 'SELECT 1', { onCancelable: (fn) => (cancel = fn) });
  await cancel();
  assert.ok(!driver.created[1].statements.some((s) => /INTERRUPT_STATEMENT/.test(s)));
});

test('a failed query gives the server message', async () => {
  setDriver(
    makeDriver(() => {
      throw Object.assign(new Error('Relation "nope" does not exist'), { code: '42V01' });
    }),
  );
  assert.deepEqual(await query(conn(), 'SELECT * FROM nope'), { success: false, error: 'Relation "nope" does not exist' });
  setDriver(
    makeDriver(() => {
      throw Object.assign(new Error('Execution canceled by operator'), { code: '57014' });
    }),
  );
  assert.deepEqual(await query(conn({ schema: 'y' }), 'SELECT 1'), { success: false, error: 'Query cancelled' });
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
  const wrapped = 'SELECT * FROM (\nSELECT * FROM t LIMIT 5\n) AS rs_result LIMIT 100';
  assert.equal(studioPaging(wrapped), wrapped);
  assert.equal(studioPaging(undefined), undefined);
});

// ----------------------------------------------------------- schema

const col = (schema, table, name, position, extra) => ({
  table_schema: schema,
  table_name: table,
  table_type: 'TABLE',
  column_name: name,
  ordinal_position: position,
  data_type: 'int',
  is_nullable: true,
  is_identity: false,
  column_default: '',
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
      if (/primary_keys/.test(sql)) {
        return {
          rows: [
            { table_schema: 'demo', table_name: 'orders', column_name: 'id', ordinal_position: 1, constraint_type: 'PRIMARY KEY', constraint_name: 'C_PRIMARY' },
            { table_schema: 'demo', table_name: 'items', column_name: 'order_id', ordinal_position: 1, constraint_type: 'PRIMARY KEY', constraint_name: 'C_PRIMARY' },
            { table_schema: 'demo', table_name: 'items', column_name: 'line', ordinal_position: 2, constraint_type: 'PRIMARY KEY', constraint_name: 'C_PRIMARY' },
            {
              table_schema: 'demo', table_name: 'items', column_name: 'order_id', ordinal_position: 1, constraint_type: 'FOREIGN KEY',
              constraint_name: 'C_FOREIGN', ref_schema: 'demo', ref_table: 'orders', ref_column: 'id',
            },
          ],
        };
      }
      return {
        rows: [
          col('demo', 'orders', 'id', 1, { is_nullable: false, is_identity: true }),
          col('demo', 'orders', 'amount', 2, { data_type: 'numeric(10,2)', numeric_precision: 10, numeric_scale: 2 }),
          col('demo', 'orders', 'note', 3, { data_type: 'varchar(20)', character_maximum_length: 20 }),
          col('demo', 'items', 'order_id', 1, { is_nullable: false }),
          col('demo', 'items', 'line', 2, { is_nullable: false, column_default: 'nextval(\'demo.seq\')' }),
          col('demo', 'big', 'id', 1, { table_type: 'VIEW' }),
        ],
      };
    }),
  );
  const { tables } = await extractSchema(conn());
  assert.deepEqual(
    tables.map((t) => [t.schema, t.name, t.type, t.columns.map((c) => c.typeName)]),
    [
      ['demo', 'orders', 'TABLE', ['int', 'numeric(10,2)', 'varchar(20)']],
      ['demo', 'items', 'TABLE', ['int', 'int']],
      ['demo', 'big', 'VIEW', ['int']],
    ],
  );
  const [id, amount, note] = tables[0].columns;
  assert.equal(id.primaryKey, true);
  assert.equal(id.autoincrement, true);
  assert.equal(id.nullable, false);
  assert.equal(amount.precision, 10);
  assert.equal(amount.scale, 2);
  assert.equal(note.columnDisplaySize, 20);
  assert.equal(note.nullable, true);
  const [orderId, line] = tables[1].columns;
  assert.equal(orderId.primaryKeySequenceId, 1);
  assert.equal(line.primaryKeySequenceId, 2);
  assert.equal(line.autoincrement, true);
  assert.deepEqual(orderId.foreignKeys, [{ name: 'C_FOREIGN', schema: 'demo', tableName: 'orders', columnName: 'id', keySeq: 1 }]);
  assert.match(seen[0], /v_catalog\.columns/);
  assert.match(seen[0], /v_catalog\.view_columns/);
  assert.match(seen[0], /is_system_schema/);
  SYSTEM_SCHEMAS.forEach((name) => assert.ok(seen[0].includes(`'${name}'`), name));
  assert.match(seen[1], /v_catalog\.foreign_keys/);
});

test('the schema picker lists user schemas, without setting a search path', async () => {
  const driver = makeDriver((sql) => {
    assert.match(sql, /v_catalog\.schemata/);
    return { rows: [{ schema_name: 'marts' }, { schema_name: 'public' }] };
  });
  setDriver(driver);
  assert.deepEqual(await listSchemas(conn()), ['marts', 'public']);
  assert.ok(!driver.created[0].statements.some((s) => /SEARCH_PATH/.test(s)));
  await assert.rejects(listSchemas(conn({ host: '' })), /Host is required/);
});

// ------------------------------------------------------------ hints

test('sameTarget, nameHint, agentHint, type labels and cells', () => {
  assert.equal(sameTarget(conn(), conn({ host: 'DB.example.com', schema: 'other' })), true);
  assert.equal(sameTarget(conn(), conn({ database: 'other' })), false);
  assert.equal(nameHint(conn()), 'shop');
  assert.equal(nameHint(conn({ database: 'VMart' })), 'db.example.com');
  assert.match(agentHint(), /Vertica/);
  assert.equal(typeLabel({ data_type: 'long varchar(1000)' }), 'long varchar(1000)');
  assert.equal(toCell(new Date('2026-01-02T03:04:05Z')), '2026-01-02T03:04:05.000Z');
  assert.deepEqual(uniqueNames([{ name: 'a' }, { name: 'a' }, {}]), ['a', 'a_2', 'column3']);
});
