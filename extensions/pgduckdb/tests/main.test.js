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
  DUCKDB_TYPES,
  DUCKDB_HINTS,
  optionsOf,
  isCancelled,
  checkServer,
  describeServer,
  motherDuckSchemaOf,
  duckdbProperties,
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
  type: 'pgduckdb',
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

test('describes pg_duckdb to Studio', () => {
  assert.equal(descriptor.type, 'pgduckdb');
  assert.equal(descriptor.displayName, 'pg_duckdb');
  assert.ok(!descriptor.aliases.includes('duckdb'), 'must not take the DuckDB connection type');
  assert.deepEqual(descriptor.sql.rules, { quote: 'double', folding: 'lower', limit: 'limit' });
  assert.equal(descriptor.lineageDialect, 'postgres');
  assert.equal(descriptor.capabilities.dbt, true);
  ['duckdb', 'pg_catalog', 'information_schema'].forEach((name) => assert.ok(SYSTEM_SCHEMAS.includes(name), name));
});

test('activate registers the connection, the schema picker and the server check', async () => {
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
  assert.deepEqual(await handlers['pgduckdb:list-schemas']({}, conn()), { ok: true, items: ['marts', 'public'] });
  assert.deepEqual(await handlers['pgduckdb:list-schemas']({}, undefined), { ok: false, error: 'Host is required' });
  assert.deepEqual(await handlers['pgduckdb:check']({}, undefined), { ok: false, error: 'Host is required' });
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
  // The DuckDB option has no place in a dbt-postgres profile.
  assert.doesNotMatch(JSON.stringify(dbtSupport.toProfileOutput(conn({ forceExecution: true }), refs)), /duckdb|force/i);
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
    { host: 'h', port: 1234, database: 'analytics', schema: 'marts', sslmode: 'verify-full', forceExecution: false },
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

test('"Run queries with DuckDB" sets duckdb.force_execution as a startup option', () => {
  assert.equal(toConfig(conn({ forceExecution: true })).options, '-c search_path=marts,public -c duckdb.force_execution=true');
  assert.equal(optionsOf(conn({ schema: '', forceExecution: 'true' })), '-c search_path=public -c duckdb.force_execution=true');
  assert.equal(optionsOf(conn({ forceExecution: false })), '-c search_path=marts,public');
  assert.equal(optionsOf(conn({ forceExecution: 'yes' })), '-c search_path=marts,public');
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
    assert.match(sql, /^SELECT 1 AS ok, EXISTS \(SELECT 1 FROM pg_catalog\.pg_extension WHERE extname = 'pg_duckdb'\)/);
    return { rows: [{ ok: 1, has_duckdb: true }], fields: [{ name: 'ok' }] };
  });
  setDriver(driver);
  assert.equal(await testConnection(conn()), true);
  assert.equal(driver.created.length, 1);
  assert.equal(driver.created[0].ended, true);
  assert.equal(clients.size, 0);
});

test('the connection test says when the database has no pg_duckdb', async () => {
  const driver = makeDriver(() => ({ rows: [{ ok: 1, has_duckdb: false }] }));
  setDriver(driver);
  await assert.rejects(testConnection(conn()), /Connected, but the database shop has no pg_duckdb extension\. Run CREATE EXTENSION pg_duckdb/);
  assert.equal(driver.created[0].ended, true);
});

test('a failed connection test says why, in words a user can act on', async () => {
  setDriver(makeDriver(() => ({ rows: [] })));
  await assert.rejects(testConnection(conn({ host: 'unreachable' })), /Nothing answers at 10\.0\.0\.1:5432\. Is the pg_duckdb server running on this port\?/);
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
    [1082, 1083, 1114, 1184, 1266, 1186, 20, 1700].forEach((oid) => assert.equal(options.types.getTypeParser(oid)('v'), 'v'));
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
      if (/pg_my_temp_schema\(\) = 0/.test(sql)) return { rows: [{ temp_schema: 'pg_temp_7' }] };
      if (/pg_am/.test(sql)) {
        return {
          rows: [
            { table_schema: 'pg_temp_7', table_name: 'stats', temporary: true },
            { table_schema: 'ddb$cloud$main', table_name: 'events', temporary: false },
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
          col('marts', 'orders', 'embedding', 6, { data_type: 'USER-DEFINED', udt_name: 'vector', full_type: 'vector(768)' }),
          col('marts', 'items', 'order_id', 1, { data_type: 'bigint', is_nullable: 'NO' }),
          col('marts', 'items', 'line', 2, { is_nullable: 'NO', is_identity: 'YES' }),
          col('marts', 'big', 'id', 1, { table_type: 'VIEW', data_type: 'bigint' }),
          col('marts', 'files', 'read_csv', 1, { table_type: 'VIEW', data_type: 'USER-DEFINED', udt_name: 'row', full_type: 'duckdb."row"' }),
          col('pg_temp_7', 'stats', 'n', 1, { table_type: 'LOCAL TEMPORARY', data_type: 'bigint' }),
          col('ddb$cloud$main', 'events', 'payload', 1, { data_type: 'USER-DEFINED', udt_name: 'struct', full_type: 'duckdb.struct' }),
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
      ['marts', 'files', 'VIEW', ['duckdb.row']],
      ['pg_temp', 'stats', 'TABLE', ['bigint']],
      ['ddb$cloud$main', 'events', 'TABLE', ['duckdb.struct']],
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
  // DuckDB: this session's temporary DuckDB table (shown under pg_temp),
  // a MotherDuck table, and what the DuckDB types mean.
  assert.deepEqual(id.columnProperties, []);
  assert.deepEqual(tables[4].columns[0].columnProperties, [{ key: 'storage', value: 'duckdb (temporary, this session)' }]);
  assert.deepEqual(tables[5].columns[0].columnProperties, [
    { key: 'storage', value: 'duckdb (MotherDuck)' },
    { key: 'motherduck_schema', value: 'cloud.main' },
    { key: 'duckdb_type', value: DUCKDB_TYPES.struct },
  ]);
  assert.deepEqual(tables[3].columns[0].columnProperties, [{ key: 'duckdb_type', value: DUCKDB_TYPES.row }]);
  assert.match(seen[2], /amname = 'duckdb'/);
  assert.match(seen[2], /pg_my_temp_schema\(\)/);
  // Other sessions' temporary schemas stay out; this session's is in.
  assert.match(seen[0], /NOT LIKE 'pg\\_temp\\_%' OR c\.table_schema = pg_catalog\.pg_my_temp_schema\(\)::regnamespace::text/);
  assert.match(seen[0], /information_schema\.columns/);
  assert.match(seen[0], /current_database\(\)/);
  SYSTEM_SCHEMAS.forEach((name) => assert.ok(seen[0].includes(`'${name}'`), name));
  assert.match(seen[1], /PRIMARY KEY', 'FOREIGN KEY'/);
  // pg_duckdb's schema and its bookkeeping tables are left out.
  assert.ok(seen[0].includes("'duckdb'"));
  assert.match(seen[0], /deptype = 'e'/);
  assert.match(seen[1], /deptype = 'e'/);
  assert.match(seen[0], /format_type\(a\.atttypid, a\.atttypmod\)/);
});

test('the schema picker lists user schemas without the search path', async () => {
  const driver = makeDriver((sql) => {
    assert.match(sql, /information_schema\.schemata/);
    assert.match(sql, /pg_namespace'::regclass AND d\.deptype = 'e'/);
    assert.ok(sql.includes("'duckdb'"));
    assert.ok(!/pg_my_temp_schema/.test(sql), 'temporary schemas are not offered');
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
  assert.match(agentHint(), /pg_duckdb/);
  assert.match(agentHint(), /read_parquet/);
  assert.match(agentHint(), /r\['name'\]/);
  assert.match(agentHint(), /duckdb\.query/);
  assert.match(agentHint(), /duckdb\.force_execution/);
  assert.match(agentHint(), /TEMP TABLE t USING duckdb/);
  assert.equal(typeLabel({ data_type: 'USER-DEFINED', udt_name: 'row', full_type: 'duckdb."row"' }), 'duckdb.row');
  assert.equal(typeLabel({ data_type: 'USER-DEFINED', udt_name: 'vector' }), 'vector');
  assert.equal(typeLabel({ data_type: 'numeric' }), 'numeric');
  assert.equal(typeLabel({ data_type: 'bit', character_maximum_length: 4 }), 'bit(4)');
  assert.equal(toCell(new Date('2026-01-02T03:04:05Z')), '2026-01-02T03:04:05.000Z');
  assert.deepEqual(uniqueNames([{ name: 'a' }, { name: 'a' }, {}]), ['a', 'a_2', 'column3']);
});


// ----------------------------------------------------------- DuckDB

test("pg_duckdb's common failures get a line on what to do", () => {
  const cases = [
    ['Only TEMP tables are supported in DuckDB if MotherDuck support is not enabled', /CREATE TEMP TABLE <name> USING duckdb/],
    ["Function 'read_parquet' only works with DuckDB execution", /Run queries with DuckDB.*SET duckdb\.force_execution = true/],
    ['DuckDB execution is not allowed because you have not been granted the duckdb.postgres_role', /duckdb\.postgres_role = '<role>'/],
    ['(PGDuckDB/DuckdbUtilityHook_Cpp) Not implemented Error: Writing to DuckDB and Postgres tables in the same transaction block is not supported', /each in its own transaction/],
    ['DuckDB does not support modififying Postgres tables', /CREATE TABLE <name> AS SELECT/],
    ['DuckDB execution is not supported inside functions', /outside the function/],
    ['column "id" is of type integer but expression is of type duckdb.unresolved_type', /r\['id'\]::int/],
    ['could not identify an ordering operator for type duckdb."row"', /ORDER BY r\['id'\]/],
    ['Not implemented Error: Unsupported PostgreSQL type found in query: Oid=600', /column::text/],
    ['(PGDuckDB/CreatePlan) Prepared query returned an error: IO Error: No files found that match the pattern "/tmp/x.csv"', /read by the database server, not by this computer/],
    ['Invalid Input Error: Expected 2 values in list at dimension 1, found 1 instead', /rectangular/],
    ['MotherDuck support is not enabled', /duckdb\.enable_motherduck/],
  ];
  cases.forEach(([message, hint]) => assert.match(messageOf(new Error(message)), hint, message));
  assert.equal(DUCKDB_HINTS.length, cases.length);
  // The server's own HINT is kept, before the extension's line.
  assert.equal(
    messageOf(Object.assign(new Error('column r.airline does not exist'), { hint: "use the r['colname'] syntax" })),
    "column r.airline does not exist\nHINT: use the r['colname'] syntax",
  );
});

test('a DuckDB query stopped by Stop reads as cancelled', async () => {
  assert.equal(isCancelled({ code: 'XX000', message: '(PGDuckDB/Duckdb_ExecCustomScan_Cpp) Executor Error: Query cancelled' }), true);
  assert.equal(isCancelled({ code: 'XX000', message: 'INTERRUPT Error: Interrupted!' }), true);
  assert.equal(isCancelled({ code: '57014', message: 'canceling statement due to user request' }), true);
  assert.equal(isCancelled({ code: 'XX000', message: 'IO Error' }), false);
  assert.equal(isCancelled(null), false);
  setDriver(
    makeDriver(() => {
      throw Object.assign(new Error('(PGDuckDB/Duckdb_ExecCustomScan_Cpp) Executor Error: Query cancelled'), { code: 'XX000' });
    }),
  );
  assert.deepEqual(await query(conn(), 'SELECT 1'), { success: false, error: 'Query cancelled' });
});

test('Stop connects without the DuckDB startup options', async () => {
  const driver = makeDriver(() => ({ rows: [], fields: [] }));
  setDriver(driver);
  let cancel = null;
  const running = query(conn({ forceExecution: true }), 'WAIT', { onCancelable: (fn) => (cancel = fn) });
  await new Promise((resolve) => setTimeout(resolve, 10));
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  assert.equal(driver.created[0].config.options, '-c search_path=marts,public -c duckdb.force_execution=true');
  assert.equal(driver.created[1].config.options, undefined);
});

test('DuckDB values: intervals and huge numbers as text, lists as JSON, structs as their text', async () => {
  setDriver(
    makeDriver((_sql, _values, _client, options) => {
      assert.equal(options.types.getTypeParser(1186)('2 days'), '2 days');
      return {
        fields: [
          { name: 'h', dataTypeID: 1700 },
          { name: 'l', dataTypeID: 1007 },
          { name: 's', dataTypeID: 16604 },
          { name: 'iv', dataTypeID: 1186 },
        ],
        rows: [['170141183460469231731687303715884105727', [1, 2, 3], "{'a': 1, 'b': x}", '2 days']],
      };
    }),
  );
  const result = await query(conn(), 'SELECT * FROM duckdb.query($$ ... $$)');
  assert.deepEqual(result.data, [{ h: '170141183460469231731687303715884105727', l: '[1,2,3]', s: "{'a': 1, 'b': x}", iv: '2 days' }]);
});

test('motherDuckSchemaOf and duckdbProperties', () => {
  assert.equal(motherDuckSchemaOf('ddb$my_db$main'), 'my_db.main');
  assert.equal(motherDuckSchemaOf('ddb$sample_data$nyc'), 'sample_data.nyc');
  assert.equal(motherDuckSchemaOf('public'), null);
  assert.equal(motherDuckSchemaOf(undefined), null);
  assert.deepEqual(duckdbProperties({ schema: 'public', typeName: 'integer' }), []);
  assert.deepEqual(duckdbProperties({ schema: 'public', typeName: 'duckdb.unresolved_type' }), [
    { key: 'duckdb_type', value: DUCKDB_TYPES.unresolved_type },
  ]);
  assert.deepEqual(duckdbProperties({ table: { temporary: false }, schema: 'public', typeName: 'duckdb.map' }), [
    { key: 'storage', value: 'duckdb (MotherDuck)' },
    { key: 'duckdb_type', value: DUCKDB_TYPES.map },
  ]);
  assert.deepEqual(duckdbProperties({ schema: 'public', typeName: 'duckdb.other' }), []);
});

test('without pg_duckdb the Data tree shows plain tables', async () => {
  setDriver(
    makeDriver((sql) => {
      if (/pg_am/.test(sql)) throw new Error('relation "pg_am" does not exist');
      if (/pg_my_temp_schema\(\) = 0/.test(sql)) return { rows: [{ temp_schema: null }] };
      if (/table_constraints/.test(sql)) return { rows: [] };
      return { rows: [col('public', 't', 'id', 1)] };
    }),
  );
  const { tables } = await extractSchema(conn({ schema: '' }));
  assert.deepEqual(tables.map((t) => [t.schema, t.name]), [['public', 't']]);
  assert.deepEqual(tables[0].columns[0].columnProperties, []);
});

test('Check pg_duckdb reports versions, who may run DuckDB and MotherDuck', async () => {
  const answers = (overrides) => (sql) => {
    if (/server_version/.test(sql)) {
      return {
        rows: [{ pg_duckdb: '1.1.0', preload: 'pg_duckdb', postgres_role: '', force_execution: 'off', superuser: true, server_version: '17.7', ...overrides }],
      };
    }
    if (/is_motherduck_enabled/.test(sql)) return { rows: [{ enabled: false }] };
    if (/pg_has_role/.test(sql)) return { rows: [{ member: true }] };
    if (/duckdb\.query/.test(sql)) return { rows: [{ v: 'v1.4.2' }] };
    throw new Error(`unexpected ${sql}`);
  };
  setDriver(makeDriver(answers({})));
  const info = await checkServer(conn());
  assert.deepEqual(info, {
    serverVersion: '17.7',
    pgDuckdb: '1.1.0',
    loaded: true,
    postgresRole: '',
    superuser: true,
    forceExecution: false,
    duckdbVersion: 'v1.4.2',
    motherDuck: false,
    canRunDuckdb: true,
  });
  assert.equal(
    describeServer(info),
    'pg_duckdb 1.1.0 (DuckDB v1.4.2) on PostgreSQL 17.7; this user may run DuckDB; DuckDB runs when a query needs it; MotherDuck is not enabled.',
  );
  // A user that is not a superuser, with and without duckdb.postgres_role.
  setDriver(makeDriver(answers({ superuser: false, postgres_role: 'duckdb_users', preload: 'pg_stat_statements, pg_duckdb', force_execution: 'on' })));
  const member = await checkServer(conn({ forceExecution: true }));
  assert.equal(member.canRunDuckdb, true);
  assert.equal(member.loaded, true);
  assert.match(describeServer(member), /this user may run DuckDB; queries run with DuckDB/);
  setDriver(makeDriver(answers({ superuser: false })));
  const plain = await checkServer(conn());
  assert.equal(plain.canRunDuckdb, false);
  assert.equal(plain.duckdbVersion, null);
  assert.match(describeServer(plain), /may not run DuckDB \(only superusers may, as duckdb\.postgres_role is not set\)/);
  // No pg_duckdb at all.
  setDriver(makeDriver(answers({ pg_duckdb: null, preload: '' })));
  assert.equal(
    describeServer(await checkServer(conn())),
    "PostgreSQL 17.7 without pg_duckdb in this database: run CREATE EXTENSION pg_duckdb (and load it with shared_preload_libraries = 'pg_duckdb').",
  );
  await assert.rejects(checkServer(conn({ username: '' })), /User is required/);
});
