// The main half against a stand-in for node-postgres: what Studio is given,
// the dbt profile, the JDBC URL, results, cancel and errors.
const test = require('node:test');
const assert = require('node:assert/strict');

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
  listClusters,
  sameTarget,
  nameHint,
  agentHint,
  uniqueNames,
  toCell,
  withEmptyDefault,
  studioPaging,
  closeAllClients,
  clients,
  setDriver,
} = extension.internals;

// ------------------------------------------------- a stand-in driver

// `answer(sql, values, client)` gives a pg result or throws. The statement
// 'WAIT' runs until pg_cancel_backend names its backend.
const makeDriver = (answer) => {
  const created = [];
  const running = new Map();
  let nextPid = 100;
  class Client {
    constructor(config) {
      this.config = config;
      this.processID = (nextPid += 1);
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
        throw Object.assign(new Error('connect ECONNREFUSED unreachable:6875'), { code: 'ECONNREFUSED' });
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
        return Promise.resolve({ rows: [{ pg_cancel_backend: true }], fields: [] });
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
  type: 'materialize',
  name: 'stream',
  host: 'abc.us-east-1.aws.materialize.cloud',
  port: 6875,
  username: 'me@example.com',
  password: 'app-password',
  database: 'materialize',
  schema: 'public',
  cluster: 'quickstart',
  sslmode: 'require',
  ...extra,
});

const refs = {
  env: (name) => `{{ env_var("db-${name}-stream") }}`,
  envInt: (name) => `{{ env_var("db-${name}-stream") | int }}`,
};

test.afterEach(async () => {
  await closeAllClients();
});

// ------------------------------------------------------- descriptor

test('describes Materialize to Studio', () => {
  assert.equal(descriptor.type, 'materialize');
  assert.equal(descriptor.displayName, 'Materialize');
  assert.deepEqual(descriptor.sql.rules, { quote: 'double', folding: 'lower', limit: 'limit' });
  assert.equal(descriptor.lineageDialect, 'materialize');
  assert.equal(descriptor.capabilities.dbt, true);
});

test('activate registers the connection and the cluster picker', () => {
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
  assert.equal(item.integrations['rosetta.dbt'].adapterPackage, 'dbt-materialize');
  assert.equal(typeof item.integrations['rosetta.rosetta-cli'].toJdbcUrl, 'function');
  assert.equal(typeof handlers['materialize:list-clusters'], 'function');
});

// ------------------------------------------------------------- dbt

test('writes a dbt-materialize profile with the login as env vars', () => {
  assert.deepEqual(dbtSupport.toProfileOutput(conn(), refs), {
    type: 'materialize',
    host: 'abc.us-east-1.aws.materialize.cloud',
    port: 6875,
    user: '{{ env_var("db-user-stream") }}',
    pass: '{{ env_var("db-password-stream", "") }}',
    dbname: 'materialize',
    schema: 'public',
    cluster: 'quickstart',
    sslmode: 'require',
    threads: 4,
  });
  const local = dbtSupport.toProfileOutput({ host: 'localhost', sslmode: 'nonsense', database: ' ', cluster: '' }, refs);
  assert.equal(local.dbname, 'materialize');
  assert.equal(local.cluster, 'quickstart');
  assert.equal(local.sslmode, 'disable');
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
      port: '6875',
      user: '{{ env_var("MZ_USER") }}',
      pass: 'x',
      dbname: 'analytics',
      schema: 'marts',
      cluster: 'transform',
      sslmode: 'verify-full',
    }),
    { host: 'h', port: 6875, database: 'analytics', schema: 'marts', cluster: 'transform', sslmode: 'verify-full' },
  );
  const plain = dbtSupport.fromProfileOutput({ host: 'h', user: 'materialize' });
  assert.equal(plain.username, 'materialize');
  assert.equal(plain.sslmode, 'require');
});

// ---------------------------------------------------------- Rosetta

test('gives the Rosetta CLI a PostgreSQL JDBC URL with the cluster', () => {
  assert.equal(
    rosettaSupport.toJdbcUrl(conn()),
    'jdbc:postgresql://abc.us-east-1.aws.materialize.cloud:6875/materialize?sslmode=require&options=--cluster%3Dquickstart&currentSchema=public',
  );
  assert.equal(
    rosettaSupport.toJdbcUrl({ host: 'localhost', cluster: 'etl' }),
    'jdbc:postgresql://localhost:6875/materialize?sslmode=disable&options=--cluster%3Detl',
  );
});

// --------------------------------------------------------- settings

test('client settings carry the cluster, search path and TLS mode', () => {
  const config = toConfig(conn({ cluster: 'etl', schema: 'raw' }));
  assert.equal(config.options, '--cluster=etl --search_path=raw');
  assert.deepEqual(config.ssl, { rejectUnauthorized: false });
  assert.equal(toConfig(conn({ sslmode: 'disable' })).ssl, false);
  assert.deepEqual(toConfig(conn({ sslmode: 'verify-full' })).ssl, { rejectUnauthorized: true });
  assert.equal(toConfig(conn({ sslmode: 'verify-ca' })).ssl.rejectUnauthorized, true);
  assert.equal(toConfig(conn({ password: undefined })).password, '');
});

test('validate names the field that is wrong', async () => {
  await validate(conn());
  await assert.rejects(validate(conn({ host: ' ' })), /Host is required/);
  await assert.rejects(validate(conn({ port: 'abc' })), /Port must be/);
  await assert.rejects(validate(conn({ username: '' })), /User is required/);
  await assert.rejects(validate(conn({ sslmode: 'prefer' })), /Unknown SSL mode/);
  await assert.rejects(validate(conn({ cluster: 'my cluster' })), /cannot contain spaces/);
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

test('a failed connection test says why', async () => {
  setDriver(makeDriver(() => ({ rows: [] })));
  await assert.rejects(testConnection(conn({ host: 'unreachable' })), /ECONNREFUSED/);
  setDriver(
    makeDriver(() => {
      throw Object.assign(new Error('password authentication failed'), { hint: 'Check the app password' });
    }),
  );
  await assert.rejects(testConnection(conn()), /password authentication failed\nHINT: Check the app password/);
});

// ------------------------------------------------------------ query

test('a query returns rows by column name, with text for dates and numbers', async () => {
  const driver = makeDriver((sql, _values, _client, options) => {
    assert.equal(options.rowMode, 'array');
    assert.equal(options.types.getTypeParser(1700)('12.50'), '12.50');
    assert.equal(options.types.getTypeParser(23)('7'), 'parsed:7');
    return {
      rowCount: 2,
      fields: [
        { name: 'id', dataTypeID: 23 },
        { name: '?column?', dataTypeID: 25 },
        { name: '?column?', dataTypeID: 25 },
      ],
      rows: [
        [1, 'a', 'b'],
        [2, null, { k: 1 }],
      ],
    };
  });
  setDriver(driver);
  const result = await query(conn(), 'SELECT 1');
  assert.equal(result.success, true);
  assert.equal(result.rowCount, 2);
  assert.deepEqual(result.fields.map((f) => f.name), ['id', '?column?', '?column?_2']);
  assert.deepEqual(result.data[1], { id: 2, '?column?': null, '?column?_2': '{"k":1}' });
});

test('queries reuse one client per connection settings', async () => {
  const driver = makeDriver(() => ({ rows: [], fields: [], rowCount: 0 }));
  setDriver(driver);
  await query(conn(), 'SELECT 1');
  await query(conn(), 'SELECT 2');
  assert.equal(driver.created.length, 1);
  await query(conn({ cluster: 'etl' }), 'SELECT 3');
  assert.equal(driver.created.length, 2);
  assert.equal(clients.size, 2);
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
  const insert = await query(conn({ name: 'other' , schema: 'x'}), 'INSERT INTO t VALUES (1),(2),(3)');
  assert.deepEqual(insert, { success: true, data: [], fields: [], rowCount: 3 });
});

test('Stop cancels the statement from a second connection', async () => {
  const driver = makeDriver(() => ({ rows: [], fields: [] }));
  setDriver(driver);
  let cancel = null;
  const running = query(conn(), 'WAIT', { onCancelable: (fn) => (cancel = fn) });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(typeof cancel, 'function');
  await cancel();
  const result = await running;
  assert.deepEqual(result, { success: false, error: 'Query cancelled' });
  assert.equal(driver.created.length, 2);
  assert.equal(driver.created[1].ended, true);
});

test('a failed query gives the server message with its detail', async () => {
  setDriver(
    makeDriver(() => {
      throw Object.assign(new Error('unknown catalog item \'nope\''), { detail: 'searched public' });
    }),
  );
  assert.deepEqual(await query(conn(), 'SELECT * FROM nope'), {
    success: false,
    error: "unknown catalog item 'nope'\nDETAIL: searched public",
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
  assert.equal(
    studioPaging("SELECT * FROM (\nSELECT 'limit' AS w, (SELECT 1 LIMIT 1) AS x -- note\n) AS rs_result LIMIT 10"),
    "SELECT 'limit' AS w, (SELECT 1 LIMIT 1) AS x -- note\nLIMIT 10",
  );
  assert.equal(studioPaging('SELECT 1'), 'SELECT 1');
  assert.equal(studioPaging(undefined), undefined);
});

// ----------------------------------------------------------- schema

test('the Data tree gets tables, views and materialized views from mz_catalog', async () => {
  setDriver(
    makeDriver((sql) => {
      assert.match(sql, /mz_catalog\.mz_objects/);
      return {
        rows: [
          { schema_name: 'public', table_name: 'orders', object_type: 'table', column_name: 'id', position: '1', type_name: 'integer', nullable: false },
          { schema_name: 'public', table_name: 'orders', object_type: 'table', column_name: 'amount', position: '2', type_name: 'numeric', nullable: true },
          { schema_name: 'public', table_name: 'order_totals', object_type: 'materialized-view', column_name: 'total', position: '1', type_name: 'numeric', nullable: true },
          { schema_name: 'raw', table_name: 'events', object_type: 'source', column_name: 'body', position: '1', type_name: 'jsonb', nullable: true },
        ],
      };
    }),
  );
  const { tables } = await extractSchema(conn());
  assert.deepEqual(
    tables.map((t) => [t.schema, t.name, t.type, t.columns.length]),
    [
      ['public', 'orders', 'TABLE', 2],
      ['public', 'order_totals', 'VIEW', 1],
      ['raw', 'events', 'TABLE', 1],
    ],
  );
  assert.equal(tables[0].columns[1].nullable, true);
  assert.equal(tables[0].columns[1].ordinalPosition, 2);
  assert.equal(tables[0].columns[0].primaryKey, false);
});

test('the cluster picker lists user clusters without the startup options', async () => {
  const driver = makeDriver((sql) => {
    assert.match(sql, /mz_clusters/);
    return { rows: [{ name: 'etl' }, { name: 'quickstart' }] };
  });
  setDriver(driver);
  assert.deepEqual(await listClusters(conn()), ['etl', 'quickstart']);
  assert.equal(driver.created[0].config.options, undefined);
});

// ------------------------------------------------------------ hints

test('sameTarget, nameHint, agentHint and cells', () => {
  assert.equal(sameTarget(conn(), conn({ host: 'ABC.us-east-1.aws.materialize.cloud', cluster: 'etl' })), true);
  assert.equal(sameTarget(conn(), conn({ database: 'other' })), false);
  assert.equal(nameHint(conn()), 'abc.us-east-1.aws.materialize.cloud');
  assert.equal(nameHint(conn({ database: 'analytics' })), 'analytics');
  assert.match(agentHint(), /Materialize/);
  assert.equal(toCell(Buffer.from([1, 255])), '\\x01ff');
  assert.equal(toCell(new Date('2026-01-02T03:04:05Z')), '2026-01-02T03:04:05.000Z');
  assert.deepEqual(uniqueNames([{ name: 'a' }, { name: 'a' }, {}]), ['a', 'a_2', 'column3']);
});
