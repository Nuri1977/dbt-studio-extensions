// Tests of the Db2 extension's main half. The bridge runs for real, with
// Python and a stand-in ibm_db_dbi built on SQLite (tests/fakes), so these
// cover the Node side, the Python side and the JSON between them.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');

const main = require('../main');

const {
  descriptors,
  db2DbtSupport,
  db2iDbtSupport,
  db2RosettaSupport,
  db2iRosettaSupport,
  makeConnector,
  makeResolvePython,
  validate,
} = main.internals;

const FAKE_PYTHON = path.join(__dirname, 'fakes', 'python-with-fakes.sh');

const refs = {
  env: (field) => `{{ env_var("db-${field}-dev") }}`,
  envInt: (field) => `{{ env_var("db-${field}-dev") | int }}`,
  ref: (field) => `\${db-${field}-dev}`,
};

const fakeApi = (dbtRuntime) => {
  const registered = [];
  const warnings = [];
  return {
    registered,
    warnings,
    connections: { register: (definition) => registered.push(definition) },
    extensions: {
      getExports: (id) =>
        id === 'rosetta.dbt' && dbtRuntime
          ? { getRuntime: async () => dbtRuntime }
          : undefined,
    },
    log: { info: () => {}, warn: (text) => warnings.push(text), error: () => {} },
  };
};

const connector = (api = fakeApi()) =>
  makeConnector(api, { resolvePython: async () => FAKE_PYTHON });

const db2 = {
  type: 'db2',
  name: 'dev',
  host: 'db2.example.com',
  port: 50000,
  database: 'SAMPLE',
  schema: 'APP',
  username: 'db2inst1',
  password: 'pa;ss=word',
};

// ------------------------------------------------------------ register

test('activate registers both databases with dbt and Rosetta support', () => {
  const api = fakeApi();
  main.activate(api);
  assert.deepEqual(
    api.registered.map((entry) => entry.descriptor.type),
    ['db2', 'db2i'],
  );
  for (const entry of api.registered) {
    assert.equal(entry.descriptor.capabilities.dbt, true);
    ['validate', 'test', 'query', 'extractSchema'].forEach((name) =>
      assert.equal(typeof entry[name], 'function', name),
    );
    assert.equal(typeof entry.integrations['rosetta.dbt'].toProfileOutput, 'function');
    assert.equal(typeof entry.integrations['rosetta.rosetta-cli'].toJdbcUrl, 'function');
  }
});

test('the UI half registers the same descriptors', () => {
  const registered = [];
  const sandbox = {
    window: {
      rosettaStudio: {
        define: (id, deps, factory) => {
          sandbox.defined = { id, deps, module: factory({ createElement: () => null }, {}, {}, {}) };
        },
      },
    },
    encodeURIComponent,
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'renderer.js'), 'utf8'), sandbox);
  assert.equal(sandbox.defined.id, 'rosetta-studio.db2');
  sandbox.defined.module.activate({
    connections: { register: (entry) => registered.push(entry) },
  });
  assert.deepEqual(
    registered.map((entry) => JSON.parse(JSON.stringify(entry.descriptor))),
    [descriptors.db2, descriptors.db2i].map((d) => JSON.parse(JSON.stringify(d))),
  );
  registered.forEach((entry) => {
    assert.equal(typeof entry.ui.Form, 'function');
    assert.match(entry.ui.icon, /^data:image\/svg\+xml/);
    assert.deepEqual([...entry.ui.envFields], ['dbname', 'schema']);
  });
  assert.equal(registered[0].ui.listDetails(db2), 'db2.example.com:50000/SAMPLE (APP)');
});

test('the manifest id matches the UI module id', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  assert.equal(`${manifest.publisher}.${manifest.name}`, 'rosetta-studio.db2');
});

// ----------------------------------------------------------------- dbt

test('Db2 profile uses ibm-dbt-db2 and keeps secrets out', () => {
  assert.equal(db2DbtSupport.adapterType, 'db2');
  assert.equal(db2DbtSupport.adapterPackage, 'ibm-dbt-db2');
  const output = db2DbtSupport.toProfileOutput({ ...db2, ssl: true, sslServerCertificate: '/ca.crt' }, refs);
  assert.deepEqual(output, {
    type: 'db2',
    host: 'db2.example.com',
    port: 50000,
    database: 'SAMPLE',
    schema: 'APP',
    username: '{{ env_var("db-user-dev") }}',
    password: '{{ env_var("db-password-dev") }}',
    threads: 4,
    security: 'SSL',
    ssl_server_certificate: '/ca.crt',
  });
  assert.ok(!JSON.stringify(output).includes(db2.password));
  assert.deepEqual(db2DbtSupport.fromProfileOutput(output), {
    host: 'db2.example.com',
    port: 50000,
    database: 'SAMPLE',
    schema: 'APP',
    ssl: true,
    sslServerCertificate: '/ca.crt',
  });
});

test('Db2 for i profile uses dbt-db2fori', () => {
  assert.equal(db2iDbtSupport.adapterType, 'db2_for_i');
  assert.equal(db2iDbtSupport.adapterPackage, 'dbt-db2fori');
  const conn = { type: 'db2i', name: 'dev', host: 'pub400.com', schema: 'MYLIB', username: 'u', password: 'p' };
  const output = db2iDbtSupport.toProfileOutput(conn, refs);
  assert.deepEqual(output, {
    type: 'db2_for_i',
    driver: 'IBM i Access ODBC Driver',
    system: 'pub400.com',
    username: '{{ env_var("db-user-dev") }}',
    password: '{{ env_var("db-password-dev") }}',
    schema: 'MYLIB',
    threads: 4,
  });
  assert.equal(db2iDbtSupport.fromProfileOutput(output).host, 'pub400.com');
});

// ------------------------------------------------------------- Rosetta

test('JDBC URLs', () => {
  assert.equal(
    db2RosettaSupport.toJdbcUrl(db2, refs),
    'jdbc:db2://db2.example.com:50000/SAMPLE:currentSchema=${db-schema-dev};',
  );
  assert.equal(
    db2RosettaSupport.toJdbcUrl({ ...db2, schema: '', ssl: true, port: 50001 }, refs),
    'jdbc:db2://db2.example.com:50001/SAMPLE:sslConnection=true;',
  );
  assert.equal(
    db2iRosettaSupport.toJdbcUrl({ host: 'pub400.com', schema: 'MYLIB' }, refs),
    'jdbc:as400://pub400.com;naming=sql;libraries=${db-schema-dev}',
  );
});

// ------------------------------------------------------------ validate

test('validate asks for host and, for Db2, database', async () => {
  await assert.rejects(validate({ type: 'db2', database: 'X' }), /Host is required/);
  await assert.rejects(validate({ type: 'db2', host: 'h' }), /Database is required/);
  await assert.rejects(validate({ type: 'db2', host: 'h', database: 'X', port: 'abc' }), /Port/);
  await validate({ type: 'db2i', host: 'h' });
});

// ------------------------------------------------------- through Python

test('test connects and runs a statement', async () => {
  assert.equal(await connector().test(db2), true);
});

test('test reports Db2 errors', async () => {
  await assert.rejects(
    connector().test({ ...db2, host: 'unreachable' }),
    /SQL30081N/,
  );
});

test('query returns rows keyed by column', async () => {
  const result = await connector().query(db2, 'SELECT ID, AMOUNT FROM APP.ORDERS ORDER BY ID', {});
  assert.equal(result.success, true);
  assert.deepEqual(result.fields, [{ name: 'ID', type: -1 }, { name: 'AMOUNT', type: -1 }]);
  assert.deepEqual(result.data, [{ ID: 1, AMOUNT: 10.5 }, { ID: 2, AMOUNT: 20.25 }]);
  assert.equal(result.rowCount, 2);
});

test('query keeps exact decimals, dates and binary', async () => {
  const result = await connector().query(db2, 'SELECT TYPES', {});
  assert.deepEqual(result.data, [{
    AMOUNT: '12345678901234567890.12',
    DAY: '2026-12-15',
    AT: '2026-12-15T01:02:03',
    RAW: 'base64:AP8=',
    TEXT: 'Skopje',
  }]);
});

test('statements without rows report the row count', async () => {
  const result = await connector().query(db2, 'CREATE TABLE APP.T (X INTEGER)', {});
  assert.equal(result.success, true);
  assert.deepEqual(result.data, []);
});

test('SQL errors come back as the query result', async () => {
  const result = await connector().query(db2, 'SELECT * FROM APP.MISSING', {});
  assert.equal(result.success, false);
  assert.match(result.error, /SQL0204N/);
});

test('the connection string keeps ; and = inside a password', async () => {
  const result = await connector().query(db2, 'SELECT CURRENT_DSN', {});
  const dsn = result.data[0].DSN;
  assert.match(dsn, /PWD=\{pa;ss=word\};/);
  assert.match(dsn, /CURRENTSCHEMA=APP;ConnectTimeout=30;$/);
  assert.match(dsn, /^DATABASE=SAMPLE;HOSTNAME=db2\.example\.com;PORT=50000;PROTOCOL=TCPIP;/);
});

test('Stop ends a running statement', async () => {
  let stop;
  const started = Date.now();
  const pending = connector().query(db2, 'SLEEP', {
    onCancelable: (fn) => {
      stop = fn;
    },
  });
  setTimeout(() => stop(), 500);
  const result = await pending;
  assert.deepEqual(result, { success: false, error: 'Query cancelled' });
  assert.ok(Date.now() - started < 10000);
});

test('extractSchema lists user tables and views, not system ones', async () => {
  const { tables } = await connector().extractSchema(db2);
  assert.deepEqual(
    tables.map((table) => `${table.schema}.${table.name}:${table.type}`),
    ['APP.BIG_ORDERS:VIEW', 'APP.ORDERS:TABLE'],
  );
  const orders = tables.find((table) => table.name === 'ORDERS');
  assert.deepEqual(
    orders.columns.map((c) => [c.name, c.typeName, c.primaryKey, c.nullable]),
    [['ID', 'INTEGER', true, false], ['AMOUNT', 'DECIMAL', false, true]],
  );
});

test('extractSchema honours the schema filter', async () => {
  const { tables } = await connector().extractSchema({ ...db2, schemaFilter: 'sysibm' });
  assert.deepEqual(tables.map((table) => `${table.schema}.${table.name}`), ['SYSIBM.SYSTABLES']);
});

test('a Python without ibm_db says what to install', async () => {
  const plain = makeConnector(fakeApi(), { resolvePython: async () => 'python3' });
  await assert.rejects(plain.test(db2), /ibm_db Python package is not installed.*ibm-dbt-db2/s);
});

test('a Python without pyodbc says what to install for Db2 for i', async () => {
  const plain = makeConnector(fakeApi(), { resolvePython: async () => 'python3' });
  const result = await plain.query({ type: 'db2i', host: 'h' }, 'SELECT 1 FROM SYSIBM.SYSDUMMY1', {});
  assert.equal(result.success, false);
  assert.match(result.error, /pyodbc.*dbt-db2fori/s);
});

// ------------------------------------------------------ finding Python

test('Python is found next to the dbt executable', async () => {
  const folder = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'db2-ext-'));
  const python = path.join(folder, process.platform === 'win32' ? 'python.exe' : 'python3');
  fs.writeFileSync(python, '');
  const resolve = makeResolvePython(fakeApi({ installed: true, engine: 'v1', executablePath: path.join(folder, 'dbt') }));
  assert.equal(await resolve(db2), python);
  fs.rmSync(folder, { recursive: true, force: true });
});

test('without dbt the error says how to fix it', async () => {
  const resolve = makeResolvePython(fakeApi(undefined));
  await assert.rejects(resolve(db2), /ibm-dbt-db2 adapter in Settings > dbt Core/);
  await assert.rejects(resolve({ ...db2, type: 'db2i' }), /dbt-db2fori/);
  await assert.rejects(resolve({ ...db2, pythonPath: '/no/such/python' }), /Python not found/);
});
