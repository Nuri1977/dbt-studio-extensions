// Tests of the Teradata extension. The bridge runs for real, with Python
// and a stand-in teradatasql built on SQLite (tests/fakes), so these cover
// the Node side, the Python side and the JSON between them.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const vm = require('node:vm');

const main = require('../main');

const {
  descriptor,
  dbtSupport,
  rosettaSupport,
  makeConnector,
  makeResolvePython,
  validate,
  sameTarget,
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
        id === 'rosetta.dbt' && dbtRuntime ? { getRuntime: async () => dbtRuntime } : undefined,
    },
    log: { info: () => {}, warn: (text) => warnings.push(text), error: () => {} },
  };
};

const connector = (api = fakeApi()) =>
  makeConnector(api, { resolvePython: async () => FAKE_PYTHON });

const td = {
  type: 'teradata',
  name: 'dev',
  host: 'vantage.example.com',
  port: 1025,
  database: 'sales',
  username: 'dbc',
  password: 'pa;ss=wo"rd',
  logmech: 'TD2',
  tmode: 'ANSI',
  sslmode: 'PREFER',
};

const loadRenderer = () => {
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
  const registered = [];
  sandbox.defined.module.activate({ connections: { register: (entry) => registered.push(entry) } });
  return { id: sandbox.defined.id, registered };
};

// ------------------------------------------------------------ register

test('activate registers Teradata with dbt and Rosetta support', () => {
  const api = fakeApi();
  main.activate(api);
  assert.equal(api.registered.length, 1);
  const [entry] = api.registered;
  assert.equal(entry.descriptor.type, 'teradata');
  assert.equal(entry.descriptor.capabilities.dbt, true);
  assert.deepEqual(entry.descriptor.sql.rules, { quote: 'double', folding: 'none', limit: 'top' });
  ['validate', 'test', 'query', 'extractSchema', 'sameTarget', 'agentHint'].forEach((name) =>
    assert.equal(typeof entry[name], 'function', name),
  );
  assert.equal(entry.integrations['rosetta.dbt'].adapterPackage, 'dbt-teradata');
  assert.equal(typeof entry.integrations['rosetta.rosetta-cli'].toJdbcUrl, 'function');
  assert.match(entry.agentHint(), /TOP n/);
});

test('the UI half registers the same descriptor', () => {
  const { id, registered } = loadRenderer();
  assert.equal(id, 'rosetta-studio.teradata');
  assert.equal(registered.length, 1);
  const [entry] = registered;
  assert.deepEqual(JSON.parse(JSON.stringify(entry.descriptor)), JSON.parse(JSON.stringify(descriptor)));
  assert.equal(typeof entry.ui.Form, 'function');
  assert.match(entry.ui.icon, /^data:image\/svg\+xml/);
  assert.deepEqual([...entry.ui.envFields], ['dbname', 'schema']);
  assert.equal(entry.ui.listDetails(td), 'vantage.example.com:1025 (sales)');
  assert.equal(entry.ui.envFieldValue(td, 'dbname'), 'sales');
  assert.equal(entry.ui.envFieldValue(td, 'schema'), 'sales');
  assert.equal(entry.ui.envFieldValue(td, 'warehouse'), undefined);
});

test('the manifest id matches the UI module id', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  assert.equal(`${manifest.publisher}.${manifest.name}`, 'rosetta-studio.teradata');
});

// ----------------------------------------------------------------- dbt

test('the dbt profile uses dbt-teradata and keeps secrets out', () => {
  assert.equal(dbtSupport.adapterType, 'teradata');
  const output = dbtSupport.toProfileOutput(td, refs);
  assert.deepEqual(output, {
    type: 'teradata',
    host: 'vantage.example.com',
    port: '1025',
    user: '{{ env_var("db-user-dev") }}',
    password: '{{ env_var("db-password-dev") }}',
    schema: 'sales',
    tmode: 'ANSI',
    logmech: 'TD2',
    threads: 4,
  });
  assert.ok(!JSON.stringify(output).includes(td.password));
});

test('LDAP, TLS and encryption reach the profile and come back', () => {
  const conn = { ...td, logmech: 'ldap', sslmode: 'verify-full', sslca: '/ca.pem', encryptdata: true, tmode: 'TERA', port: '2025' };
  const output = dbtSupport.toProfileOutput(conn, refs);
  assert.equal(output.logmech, 'LDAP');
  assert.equal(output.sslmode, 'VERIFY-FULL');
  assert.equal(output.sslca, '/ca.pem');
  assert.equal(output.encryptdata, 'true');
  assert.equal(output.tmode, 'TERA');
  assert.equal(output.port, '2025');
  assert.deepEqual(dbtSupport.fromProfileOutput(output), {
    host: 'vantage.example.com',
    port: 2025,
    database: 'sales',
    logmech: 'LDAP',
    tmode: 'TERA',
    sslmode: 'VERIFY-FULL',
    sslca: '/ca.pem',
    encryptdata: true,
  });
});

test('a cloned profile with defaults reads back', () => {
  assert.deepEqual(dbtSupport.fromProfileOutput({ type: 'teradata', server: 'h', schema: 'dw', user: 'x' }), {
    host: 'h',
    port: 1025,
    database: 'dw',
    logmech: 'TD2',
    tmode: 'ANSI',
    sslmode: 'PREFER',
    sslca: '',
    encryptdata: false,
  });
});

// ------------------------------------------------------------- Rosetta

test('JDBC URLs', () => {
  assert.equal(
    rosettaSupport.toJdbcUrl(td, refs),
    'jdbc:teradata://vantage.example.com/DBS_PORT=1025,DATABASE=sales,TMODE=ANSI,CHARSET=UTF8',
  );
  assert.equal(
    rosettaSupport.toJdbcUrl(
      { ...td, logmech: 'LDAP', sslmode: 'REQUIRE', sslca: "C:\\certs\\ca,o'k.pem", encryptdata: true, database: '' },
      refs,
    ),
    "jdbc:teradata://vantage.example.com/DBS_PORT=1025,TMODE=ANSI,LOGMECH=LDAP,SSLMODE=REQUIRE,SSLCA='C:\\certs\\ca,o''k.pem',ENCRYPTDATA=ON,CHARSET=UTF8",
  );
});

// ------------------------------------------------------------ validate

test('validate asks for a host, a numeric port and a known sign-in', async () => {
  await assert.rejects(validate({ type: 'teradata' }), /Host is required/);
  await assert.rejects(validate({ ...td, port: 'abc' }), /Port/);
  await assert.rejects(validate({ ...td, logmech: 'KRB5' }), /Sign-in method/);
  await validate(td);
  await validate({ ...td, logmech: 'ldap' });
});

test('sameTarget compares host, port and database without case', () => {
  assert.equal(sameTarget(td, { ...td, host: 'VANTAGE.example.com', database: 'SALES', port: undefined }), true);
  assert.equal(sameTarget(td, { ...td, database: 'hr' }), false);
});

// ------------------------------------------------------- through Python

test('test connects and runs a statement', async () => {
  assert.equal(await connector().test(td), true);
});

test('test reports driver errors without the Go stack', async () => {
  await assert.rejects(
    connector().test({ ...td, host: 'unreachable.example.com' }),
    (error) => /Error 444.*Failed to connect/.test(error.message) && !/gosqldriver/.test(error.message),
  );
  await assert.rejects(connector().test({ ...td, password: 'wrong' }), /Error 8017/);
});

test('the driver gets string parameters, with LDAP, TLS and timeouts', async () => {
  const result = await connector().query(
    { ...td, logmech: 'ldap', sslmode: 'VERIFY-CA', sslca: '/ca.pem', encryptdata: true },
    'SELECT CURRENT_PARAMS',
    {},
  );
  assert.equal(result.success, true);
  assert.deepEqual(JSON.parse(result.data[0].PARAMS), {
    connect_timeout: '30000',
    database: 'sales',
    dbs_port: '1025',
    encryptdata: 'true',
    host: 'vantage.example.com',
    logmech: 'LDAP',
    logon_timeout: '60',
    password: 'pa;ss=wo"rd',
    sslca: '/ca.pem',
    sslmode: 'VERIFY-CA',
    tmode: 'ANSI',
    user: 'dbc',
  });
});

test('extra driver settings are passed on, and a wrong one is named', async () => {
  const ok = await connector().query({ ...td, extraOptions: 'charset=UTF8; logon_timeout = 120' }, 'SELECT CURRENT_PARAMS', {});
  const params = JSON.parse(ok.data[0].PARAMS);
  assert.equal(params.charset, 'UTF8');
  assert.equal(params.logon_timeout, '120');

  const bad = await connector().query({ ...td, extraOptions: 'bogus=1' }, 'SELECT 1', {});
  assert.equal(bad.success, false);
  assert.match(bad.error, /Unable to parse JSON connection parameters \(json: unknown field "bogus"\)/);
});

test('query returns rows keyed by column', async () => {
  const result = await connector().query(td, 'SELECT id, note FROM sales.orders ORDER BY id', {});
  assert.equal(result.success, true);
  assert.deepEqual(result.fields, [{ name: 'id', type: -1 }, { name: 'note', type: -1 }]);
  assert.deepEqual(result.data, [{ id: 1, note: 'first' }, { id: 2, note: 'second' }]);
  assert.equal(result.rowCount, 2);
});

test('query keeps exact decimals, dates and binary', async () => {
  const result = await connector().query(td, 'SELECT TYPES', {});
  assert.deepEqual(result.data, [{
    AMOUNT: '12345678901234567890123456789.12',
    DAY: '2026-12-15',
    AT: '2026-12-15T01:02:03',
    RAW: 'base64:AP8=',
    TEXT: 'Skopje',
  }]);
});

test('statements without rows succeed with no rows', async () => {
  const result = await connector().query(td, 'CREATE TABLE sales.t (x INTEGER)', {});
  assert.equal(result.success, true);
  assert.deepEqual(result.data, []);
});

test('SQL errors come back as the query result', async () => {
  const result = await connector().query(td, 'SELECT * FROM sales.missing', {});
  assert.equal(result.success, false);
  assert.match(result.error, /Error 3807/);
  assert.doesNotMatch(result.error, /gosqldriver/);
});

test('Stop ends a running statement', async () => {
  let stop;
  const started = Date.now();
  const pending = connector().query(td, 'SLEEP', {
    onCancelable: (fn) => {
      stop = fn;
    },
  });
  setTimeout(() => stop(), 500);
  const result = await pending;
  assert.deepEqual(result, { success: false, error: 'Query cancelled' });
  assert.ok(Date.now() - started < 10000);
});

test('extractSchema lists user tables and views, not system ones or macros', async () => {
  const { tables } = await connector().extractSchema(td);
  assert.deepEqual(
    tables.map((table) => `${table.schema}.${table.name}:${table.type}`),
    ['sales.big_orders:VIEW', 'sales.orders:TABLE', 'sales.staging:TABLE'],
  );
  const orders = tables.find((table) => table.name === 'orders');
  assert.deepEqual(
    orders.columns.map((c) => [c.name, c.typeName, c.ordinalPosition, c.primaryKey, c.nullable]),
    [
      ['id', 'INTEGER', 1, true, false],
      ['amount', 'DECIMAL(18,2)', 2, false, true],
      ['note', 'VARCHAR(200)', 3, false, true],
      ['ordered_at', 'TIMESTAMP', 4, false, true],
    ],
  );
  const view = tables.find((table) => table.name === 'big_orders');
  assert.equal(view.columns[0].typeName, 'UNKNOWN');
  assert.equal(tables.find((table) => table.name === 'staging').columns[0].typeName, 'JSON');
});

test('extractSchema honours the database filter', async () => {
  const { tables } = await connector().extractSchema({ ...td, schemaFilter: ' DBC ' });
  assert.deepEqual(tables.map((table) => `${table.schema}.${table.name}`), ['DBC.TablesV']);
});

test('a Python without teradatasql says what to install', async () => {
  const plain = makeConnector(fakeApi(), { resolvePython: async () => 'python3' });
  await assert.rejects(plain.test(td), /teradatasql Python package is not installed.*dbt-teradata/s);
});

// ------------------------------------------------------ finding Python

test('Python is found next to the dbt executable', async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'teradata-ext-'));
  const python = path.join(folder, process.platform === 'win32' ? 'python.exe' : 'python3');
  fs.writeFileSync(python, '');
  const resolve = makeResolvePython(fakeApi({ installed: true, engine: 'v1', executablePath: path.join(folder, 'dbt') }));
  assert.equal(await resolve(td), python);
  fs.rmSync(folder, { recursive: true, force: true });
});

test('without dbt the error says how to fix it', async () => {
  const resolve = makeResolvePython(fakeApi(undefined));
  await assert.rejects(resolve(td), /dbt-teradata adapter in Settings > dbt Core/);
  await assert.rejects(resolve({ ...td, pythonPath: '/no/such/python' }), /Python not found/);
});

test("notebooks: Studio's LIMIT wrapper becomes TOP", () => {
  const { studioPaging } = main.internals;
  const wrap = (q) => `SELECT * FROM (\n${q}\n) AS rs_result LIMIT 100001`;
  assert.equal(studioPaging(wrap('SELECT a FROM t')), 'SELECT TOP 100001 * FROM (\nSELECT a FROM t\n) AS rs_result');
  assert.equal(studioPaging(wrap('SELECT a FROM t ORDER BY a')), 'SELECT TOP 100001 a FROM t ORDER BY a');
  assert.equal(studioPaging(wrap('-- hi\nSELECT DISTINCT a FROM t ORDER BY a')), '-- hi\nSELECT DISTINCT TOP 100001 a FROM t ORDER BY a');
  assert.equal(studioPaging(wrap('SELECT a FROM t UNION SELECT b FROM u ORDER BY 1')), 'SELECT a FROM t UNION SELECT b FROM u ORDER BY 1');
  assert.equal(studioPaging('SELECT 1'), 'SELECT 1');
});
