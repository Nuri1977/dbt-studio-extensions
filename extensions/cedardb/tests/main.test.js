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
  clients,
  SYSTEM_SCHEMAS,
  setDriver,
} = extension.internals;

// ------------------------------------------------- a stand-in driver

// `answer(sql, values, client, options)` gives a pg result or throws. The
// statement 'WAIT' runs until it is cancelled (pg_cancel_backend by process id).
const makeDriver = (answer) => {
  const created = [];
  const running = new Map();
  let next = 100;
  class Client {
    constructor(config) {
      this.config = config;
      this.processID = (next += 1);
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
      if (sql === 'WAIT') {
        return new Promise((_resolve, reject) => {
          running.set(this.processID, () =>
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
  type: 'cedardb',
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

test('describes CedarDB to Studio', () => {
  assert.equal(descriptor.type, 'cedardb');
  assert.equal(descriptor.displayName, 'CedarDB');
  assert.deepEqual(descriptor.sql.rules, { quote: 'double', folding: 'lower', limit: 'limit' });
  assert.equal(descriptor.lineageDialect, 'postgres');
  assert.equal(descriptor.capabilities.dbt, true);
  assert.deepEqual(SYSTEM_SCHEMAS, ['pg_catalog', 'information_schema', 'pg_toast']);
  assert.deepEqual(descriptor.aliases, ['cedar']);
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
  assert.deepEqual(await handlers['cedardb:list-schemas']({}, conn()), { ok: true, items: ['marts', 'public'] });
  assert.deepEqual(await handlers['cedardb:list-schemas']({}, undefined), { ok: false, error: 'Host is required' });
});

test('the bundled driver loads and has what the extension uses', () => {
  const pg = require(path.join(__dirname, '..', 'vendor', 'pg.js'));
  assert.equal(typeof pg.Client, 'function');
  assert.equal(typeof pg.types.getTypeParser, 'function');
  const client = new pg.Client(toConfig(conn({ host: '127.0.0.1', port: 1 })));
  ['connect', 'query', 'end', 'on'].forEach((name) => assert.equal(typeof client[name], 'function', name));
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

test('gives the Rosetta CLI a PostgreSQL JDBC URL', () => {
  assert.equal(
    rosettaSupport.toJdbcUrl(conn()),
    'jdbc:postgresql://db.example.com:5432/shop?sslmode=require&currentSchema=marts',
  );
  assert.equal(rosettaSupport.toJdbcUrl({ host: 'localhost' }), 'jdbc:postgresql://localhost:5432/postgres?sslmode=disable');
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
  setDriver(makeDriver(() => ({ rows: [] })));
  await assert.rejects(testConnection(conn({ host: 'unreachable' })), /Nothing answers at 10\.0\.0\.1:5432\. Is CedarDB running on this port\?/);
  setDriver(
    makeDriver(() => {
      throw Object.assign(new Error('password authentication failed for user "analyst"'), { hint: 'Check the password' });
    }),
  );
  await assert.rejects(testConnection(conn()), /password authentication failed for user "analyst"\nHINT: Check the password/);
  assert.equal(messageOf(Object.assign(new Error('x'), { code: 'ENOTFOUND', hostname: 'nohost' })), 'The host nohost was not found');
  assert.equal(messageOf(null), 'Unknown error');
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

test('Stop cancels the statement from a second connection', async () => {
  const driver = makeDriver(() => ({ rows: [[1]], fields: [{ name: 'one', dataTypeID: 23 }] }));
  setDriver(driver);
  let cancel = null;
  const running = query(conn(), 'WAIT', { onCancelable: (fn) => (cancel = fn) });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(typeof cancel, 'function');
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  const [first, other] = driver.created;
  const stop = other.statements.find((s) => typeof s === 'string' && /pg_cancel_backend/.test(s));
  assert.ok(stop);
  assert.match(stop, /pg_cancel_backend\(\$1::integer\)/);
  assert.equal(other.ended, true);
  // The first connection stays for the next statement.
  assert.deepEqual((await query(conn(), 'SELECT 1')).data, [{ one: 1 }]);
  assert.equal(first.ended, false);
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
          col('marts', 'orders', 'embedding', 6, { data_type: 'ARRAY', udt_name: 'vector', full_type: 'vector', type_modifier: 772 }),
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
      ['marts', 'orders', 'TABLE', ['bigint', 'numeric(10,2)', 'character varying(20)', 'text[]', 'geometry', 'vector(768)']],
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
  // Only PostgreSQL's own system schemas are left out.
  assert.deepEqual(seen[0].match(/NOT LIKE '[^']*'/g), ["NOT LIKE 'pg\\_temp\\_%'", "NOT LIKE 'pg\\_toast\\_temp\\_%'"]);
  assert.match(seen[0], /deptype = 'e'/);
  assert.match(seen[1], /deptype = 'e'/);
  assert.match(seen[0], /format_type\(a\.atttypid, a\.atttypmod\) AS full_type, a\.atttypmod AS type_modifier/);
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
  assert.match(agentHint(), /CedarDB/);
  assert.match(agentHint(), /PostgreSQL 16/);
  assert.match(agentHint(), /CREATE EXTENSION is not implemented/);
  assert.match(agentHint(), /no pg_sleep/);
  assert.match(agentHint(), /vector\(n\)/);
  // CedarDB's vector type: data_type ARRAY, udt_name vector, size from atttypmod.
  assert.equal(typeLabel({ data_type: 'ARRAY', udt_name: 'vector', type_modifier: 772 }), 'vector(768)');
  assert.equal(typeLabel({ data_type: 'ARRAY', udt_name: 'vector', type_modifier: 4 }), 'vector');
  assert.equal(typeLabel({ data_type: 'ARRAY', udt_name: '_text', type_modifier: -1 }), 'text[]');
  assert.equal(typeLabel({ data_type: 'numeric' }), 'numeric');
  assert.equal(typeLabel({ data_type: 'bit', character_maximum_length: 4 }), 'bit(4)');
  assert.equal(toCell(new Date('2026-01-02T03:04:05Z')), '2026-01-02T03:04:05.000Z');
  assert.deepEqual(uniqueNames([{ name: 'a' }, { name: 'a' }, {}]), ['a', 'a_2', 'column3']);
});

// ---------------------------------------------------------- CedarDB

test('CedarDB errors without pg_sleep or the Enterprise views say why', async () => {
  setDriver(
    makeDriver((sql) => {
      if (/pg_sleep/.test(sql)) {
        throw Object.assign(new Error('unknown function or overload pg_sleep(integer)'), {
          detail: 'at: SELECT pg_sleep(10) *error* ',
          hint: 'Verify object names, schemas and the search_path.',
        });
      }
      throw new Error('pg_stat_activity requires a CedarDB enterprise license');
    }),
  );
  const sleep = await query(conn(), 'SELECT pg_sleep(10)');
  assert.equal(sleep.success, false);
  assert.match(sleep.error, /^unknown function or overload pg_sleep\(integer\)\nDETAIL: at: SELECT pg_sleep\(10\) \*error\* \nHINT: Verify object names/);
  assert.match(sleep.error, /\nCedarDB has no pg_sleep or pg_sleep_for\.$/);
  const activity = await query(conn(), 'SELECT * FROM pg_stat_activity');
  assert.equal(activity.error, 'pg_stat_activity requires a CedarDB enterprise license\nThe Community edition does not have this view.');
  // Other errors get no extra line.
  assert.equal(messageOf(new Error('relation "x" does not exist')), 'relation "x" does not exist');
});

test('a CHAR literal (bpchar) and a vector come back as text', async () => {
  setDriver(
    makeDriver(() => ({
      rows: [['x', '[1,2,3]']],
      fields: [
        { name: 't', dataTypeID: 1042 },
        { name: 'v', dataTypeID: 99999 },
      ],
    })),
  );
  const result = await query(conn(), "SELECT 'x' AS t, '[1,2,3]'::vector AS v");
  assert.deepEqual(result.data, [{ t: 'x', v: '[1,2,3]' }]);
  assert.deepEqual(result.fields, [
    { name: 't', type: 1042 },
    { name: 'v', type: 99999 },
  ]);
});

// --------------------------------------------- dbt: the rename macro

const os = require('node:os');
const fs = require('node:fs');
const { RENAME_MACRO, RENAME_MACRO_PATH, keepRenameMacro, makeDbtParticipant } = extension.internals;

const tempProject = () => ({ name: 'demo', path: fs.mkdtempSync(path.join(os.tmpdir(), 'cedardb-dbt-')) });

test('a dbt project on a CedarDB connection gets the rename macro, and loses it on another connection', async () => {
  const project = tempProject();
  const file = path.join(project.path, RENAME_MACRO_PATH);
  assert.equal(RENAME_MACRO_PATH, path.join('macros', 'cedardb_rename_relation.sql'));
  assert.match(RENAME_MACRO, /\{% macro postgres__rename_relation\(from_relation, to_relation\) -%\}/);
  assert.match(RENAME_MACRO, /commit;\n\s+begin;\n\s+alter table \{\{ from_relation \}\} rename to \{\{ target_name \}\}/);
  await keepRenameMacro(project, { type: 'cedardb', name: 'c' });
  assert.equal(fs.readFileSync(file, 'utf8'), RENAME_MACRO);
  // Another kind of connection: the unchanged copy goes.
  await keepRenameMacro(project, { type: 'postgres' });
  assert.equal(fs.existsSync(file), false);
  await keepRenameMacro(project, { type: 'postgres' });
  assert.equal(fs.existsSync(file), false);
  fs.rmSync(project.path, { recursive: true, force: true });
});

test('a macro file the user wrote or changed is never overwritten or removed', async () => {
  const project = tempProject();
  const file = path.join(project.path, RENAME_MACRO_PATH);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '-- mine');
  await keepRenameMacro(project, { type: 'cedardb' });
  assert.equal(fs.readFileSync(file, 'utf8'), '-- mine');
  await keepRenameMacro(project, { type: 'snowflake' });
  assert.equal(fs.readFileSync(file, 'utf8'), '-- mine');
  await keepRenameMacro(undefined, { type: 'cedardb' });
  await keepRenameMacro({ name: 'no path' }, { type: 'cedardb' });
  fs.rmSync(project.path, { recursive: true, force: true });
});

test('activate joins the dbt project steps when Studio offers them, and leaves on deactivate', async () => {
  const added = [];
  let disposed = 0;
  const subscriptions = [];
  const warnings = [];
  extension.activate({
    connections: { register() {} },
    ipc: { handle() {} },
    log: { info() {}, warn: (text) => warnings.push(text) },
    subscriptions,
    extensions: {
      getExports: (id) =>
        id === 'rosetta.dbt'
          ? { addProjectParticipant: (item) => (added.push(item), { dispose: () => (disposed += 1) }) }
          : undefined,
    },
  });
  assert.equal(added.length, 1);
  assert.equal(subscriptions.length, 1);
  assert.deepEqual(Object.keys(added[0]), ['connectionChanged']);
  const project = tempProject();
  await added[0].connectionChanged(project, { type: 'cedardb' });
  assert.equal(fs.existsSync(path.join(project.path, RENAME_MACRO_PATH)), true);
  // A folder that cannot be written is logged, not thrown.
  fs.writeFileSync(path.join(project.path, 'file'), '');
  await added[0].connectionChanged({ path: path.join(project.path, 'file') }, { type: 'cedardb' });
  assert.match(warnings[0], /Could not write macros/);
  await extension.deactivate();
  assert.equal(disposed, 1);
  // Without the dbt extension's exports (an older Studio) nothing is added.
  extension.activate({ connections: { register() {} }, ipc: { handle() {} }, log: { info() {} }, extensions: { getExports: () => undefined } });
  extension.activate({ connections: { register() {} }, ipc: { handle() {} }, log: { info() {} } });
  assert.equal(added.length, 1);
  assert.equal(typeof makeDbtParticipant(null).connectionChanged, 'function');
  fs.rmSync(project.path, { recursive: true, force: true });
});
