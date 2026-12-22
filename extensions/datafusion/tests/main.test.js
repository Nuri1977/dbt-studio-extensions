// Tests of the DataFusion extension's main half. The Node side runs with a
// stand-in bridge; the real bridge runs with python3 for everything that
// needs no DataFusion package (finding the tables of a folder, splitting
// statements, turning values into JSON, the message when the package is
// missing). Queries through DataFusion itself are in tests/live.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const main = require('../main');

const {
  descriptor,
  BRIDGE,
  LIST_CHANNEL,
  PICK_CHANNEL,
  MAX_ROWS,
  makeConnector,
  makeResolvePython,
  pythonIn,
  pythonFromSetting,
  pythonsOnPath,
  registerChannels,
  runBridge,
  toBridgeConn,
  validate,
  sameTarget,
  nameHint,
  agentHint,
} = main.internals;

const FAKES = path.join(__dirname, 'fakes');
const NO_DATAFUSION = path.join(FAKES, 'python-without-datafusion.sh');
const STUB_BRIDGE = path.join(FAKES, 'slow_bridge.py');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'studio-datafusion-'));
const touch = (file, text = '') => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

const fakeApi = (dbtRuntime) => {
  const registered = [];
  const handlers = new Map();
  const warnings = [];
  return {
    registered,
    handlers,
    warnings,
    connections: { register: (definition) => registered.push(definition) },
    ipc: { handle: (channel, handler) => handlers.set(channel, handler) },
    extensions: {
      getExports: (id) => (id === 'rosetta.dbt' && dbtRuntime ? { getRuntime: async () => dbtRuntime } : undefined),
    },
    log: { info: () => {}, warn: (text) => warnings.push(text), error: () => {} },
  };
};

// A connector whose bridge records the request and answers `answer`.
const stubbed = (answer, api = fakeApi()) => {
  const calls = [];
  const connector = makeConnector(api, {
    resolvePython: async () => '/usr/bin/python3',
    runBridge: async (python, request, options) => {
      calls.push({ python, request, options });
      if (answer instanceof Error) throw answer;
      return typeof answer === 'function' ? answer(request, options) : answer;
    },
  });
  return { connector, calls, api };
};

// Runs the real bridge with python3 (no DataFusion needed for "files").
const bridge = (request, python = 'python3') => {
  const run = spawnSync(python, ['-I', BRIDGE], { input: JSON.stringify(request), encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout);
};

// Calls a function of the bridge module directly.
const python = (code) => {
  const script = `import importlib.util, json, sys
spec = importlib.util.spec_from_file_location("bridge", ${JSON.stringify(BRIDGE)})
bridge = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bridge)
${code}`;
  const run = spawnSync('python3', ['-I', '-c', script], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout);
};

// ------------------------------------------------------------ register

test('activate registers the connection without dbt, and the two form channels', () => {
  const api = fakeApi();
  main.activate(api);
  assert.equal(api.registered.length, 1);
  const entry = api.registered[0];
  assert.equal(entry.descriptor.type, 'datafusion');
  assert.equal(entry.descriptor.displayName, 'Apache DataFusion');
  assert.equal(entry.descriptor.capabilities.dbt, false);
  assert.deepEqual(entry.descriptor.sql.rules, { quote: 'double', folding: 'lower', limit: 'limit' });
  ['validate', 'test', 'query', 'extractSchema', 'sameTarget', 'nameHint', 'agentHint'].forEach((name) =>
    assert.equal(typeof entry[name], 'function', name),
  );
  assert.deepEqual(entry.integrations, {});
  assert.deepEqual([...api.handlers.keys()].sort(), [LIST_CHANNEL, PICK_CHANNEL].sort());
  main.deactivate();
});

test('the manifest id matches the UI module id, and the manifest is version 0.1.0 for Studio 1.8.1+', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  assert.equal(`${manifest.publisher}.${manifest.name}`, 'rosetta-studio.datafusion');
  assert.equal(manifest.version, '0.1.0');
  assert.equal(manifest.engines.rosettaStudio, '>=1.8.1');
  const renderer = fs.readFileSync(path.join(__dirname, '..', 'renderer.js'), 'utf8');
  assert.match(renderer, /'rosetta-studio\.datafusion'/);
});

// -------------------------------------------------------- the settings

test('validate needs a data folder and a one-character CSV delimiter', async () => {
  await assert.rejects(validate({}), /Data folder is required/);
  await assert.rejects(validate({ folder: '   ' }), /Data folder is required/);
  await validate({ folder: '/data' });
  await validate({ folder: '/data', csvDelimiter: ';' });
  await validate({ folder: '/data', csvDelimiter: '\\t' });
  await validate({ folder: '/data', csvDelimiter: 'tab' });
  await assert.rejects(validate({ folder: '/data', csvDelimiter: ';;' }), /one character/);
});

test('the bridge gets only the fields it reads, with defaults filled in', () => {
  assert.deepEqual(toBridgeConn({ type: 'datafusion', name: 'x', folder: ' /data ', pythonPath: '/py' }), {
    folder: '/data',
    subfolders: 'tables',
    csvDelimiter: ',',
    csvHeader: true,
    tables: '',
    initSql: '',
  });
  assert.deepEqual(
    toBridgeConn({ folder: '/d', subfolders: 'schemas', csvDelimiter: ';', csvHeader: false, tables: ' a, b ', initSql: 'SET x = 1' }),
    { folder: '/d', subfolders: 'schemas', csvDelimiter: ';', csvHeader: false, tables: 'a, b', initSql: 'SET x = 1' },
  );
  assert.equal(toBridgeConn({ folder: '/d', subfolders: 'other' }).subfolders, 'tables');
});

test('sameTarget compares the folder and its layout; nameHint is the folder name', () => {
  assert.equal(sameTarget({ folder: '/data/shop/' }, { folder: '/data/shop' }), true);
  assert.equal(sameTarget({ folder: '/data/shop' }, { folder: '/data/other' }), false);
  assert.equal(sameTarget({ folder: '/data/shop', subfolders: 'schemas' }, { folder: '/data/shop' }), false);
  assert.equal(nameHint({ folder: '/data/shop', name: 'x' }), 'shop');
  assert.equal(nameHint({ folder: '', name: 'x' }), 'x');
  assert.match(agentHint(), /DataFusion/);
  assert.match(agentHint(), /LIMIT n/);
  assert.doesNotMatch(agentHint(), /FETCH FIRST/);
});

// ------------------------------------------------------------- Python

test('the Python setting may be a program or a folder (a virtual environment)', () => {
  const dir = tmp();
  try {
    const program = path.join(dir, 'venv', 'bin', 'python3');
    touch(program);
    assert.equal(pythonFromSetting(program, 'linux'), program);
    assert.equal(pythonFromSetting(path.join(dir, 'venv'), 'linux'), program);
    assert.equal(pythonIn(path.join(dir, 'venv', 'bin'), 'linux'), program);
    const windows = path.join(dir, 'winvenv', 'Scripts', 'python.exe');
    touch(windows);
    assert.equal(pythonFromSetting(path.join(dir, 'winvenv'), 'win32'), windows);
    assert.throws(() => pythonFromSetting(path.join(dir, 'missing'), 'linux'), /Python not found at/);
    assert.throws(() => pythonFromSetting(path.join(dir, 'winvenv'), 'linux'), /Python not found at/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('python3 and python are found on PATH, once each', () => {
  const dir = tmp();
  try {
    touch(path.join(dir, 'a', 'python3'));
    touch(path.join(dir, 'b', 'python'));
    const envPath = [path.join(dir, 'a'), path.join(dir, 'b'), path.join(dir, 'a'), path.join(dir, 'none')].join(path.delimiter);
    assert.deepEqual(pythonsOnPath(envPath, 'linux'), [path.join(dir, 'a', 'python3'), path.join(dir, 'b', 'python')]);
    assert.deepEqual(pythonsOnPath('', 'linux'), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the Python is the connection\'s, else the first of dbt\'s and PATH\'s that has datafusion', async () => {
  const dir = tmp();
  try {
    const dbtPython = path.join(dir, 'dbt', 'bin', 'python3');
    touch(dbtPython);
    touch(path.join(dir, 'dbt', 'bin', 'dbt'));
    const own = path.join(dir, 'own', 'python3');
    touch(own);
    const runtime = { executablePath: path.join(dir, 'dbt', 'bin', 'dbt') };
    const probed = [];
    const resolver = (withPackage, onPath = ['/usr/bin/python3'], api = fakeApi(runtime)) =>
      makeResolvePython(api, {
        hasDataFusion: (candidate) => {
          probed.push(candidate);
          return withPackage.includes(candidate);
        },
        pythonsOnPath: () => onPath,
      });

    // The connection's own Python wins, without a probe.
    assert.equal(await resolver([])({ pythonPath: own }), own);
    assert.deepEqual(probed, []);
    await assert.rejects(resolver([])({ pythonPath: path.join(dir, 'nope') }), /Python not found/);

    // dbt's Python when it has the package.
    assert.equal(await resolver([dbtPython])({}), dbtPython);
    // Else the first on PATH that has it.
    assert.equal(await resolver(['/usr/bin/python3'])({}), '/usr/bin/python3');
    // None has it: the first, whose answer says how to install it.
    assert.equal(await resolver([])({}), dbtPython);
    // Without dbt: PATH only.
    assert.equal(await resolver([], ['/opt/python3'], fakeApi())({}), '/opt/python3');
    // No Python anywhere.
    await assert.rejects(resolver([], [], fakeApi())({}), /No Python was found[\s\S]*pip install datafusion/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ------------------------------------------------------------- queries

test('a query becomes rows by column name, with Studio\'s field list', async () => {
  const { connector, calls } = stubbed({
    ok: true,
    fields: ['id', 'name', 'big'],
    types: ['int64', 'string', 'int64'],
    rows: [[1, 'ada', '9007199254740993'], [2, null, 3]],
    rowCount: 2,
    truncated: false,
  });
  const result = await connector.query({ folder: '/data', pythonPath: '/py' }, 'SELECT 1', {});
  assert.deepEqual(result, {
    success: true,
    data: [
      { id: 1, name: 'ada', big: '9007199254740993' },
      { id: 2, name: null, big: 3 },
    ],
    fields: [
      { name: 'id', type: -1 },
      { name: 'name', type: -1 },
      { name: 'big', type: -1 },
    ],
    rowCount: 2,
  });
  assert.equal(calls[0].request.action, 'query');
  assert.equal(calls[0].request.sql, 'SELECT 1');
  assert.equal(calls[0].request.maxRows, MAX_ROWS);
  // The Python path is not sent to the bridge.
  assert.equal(calls[0].request.conn.pythonPath, undefined);
  assert.equal(calls[0].request.conn.folder, '/data');
});

test('a statement without rows answers success with no data', async () => {
  const { connector } = stubbed({ ok: true, fields: [], types: [], rows: [], rowCount: 0, truncated: false });
  assert.deepEqual(await connector.query({ folder: '/d' }, 'CREATE VIEW v AS SELECT 1', {}), {
    success: true,
    data: [],
    fields: [],
    rowCount: 0,
  });
});

test('a cut result is logged; errors come back as { success: false, error }', async () => {
  const api = fakeApi();
  const cut = stubbed({ ok: true, fields: ['x'], types: ['int64'], rows: [[1]], rowCount: 1, truncated: true }, api);
  assert.equal((await cut.connector.query({ folder: '/d' }, 'SELECT 1', {})).success, true);
  assert.match(api.warnings[0], /100000 rows/);

  const failed = stubbed({ ok: false, error: "Error during planning: table 'datafusion.public.nope' not found" });
  assert.deepEqual(await failed.connector.query({ folder: '/d' }, 'SELECT * FROM nope', {}), {
    success: false,
    error: "Error during planning: table 'datafusion.public.nope' not found",
  });

  const crashed = stubbed(new Error('The DataFusion bridge failed: boom'));
  assert.deepEqual(await crashed.connector.query({ folder: '/d' }, 'SELECT 1', {}), {
    success: false,
    error: 'The DataFusion bridge failed: boom',
  });

  const noFolder = stubbed({ ok: true });
  assert.deepEqual(await noFolder.connector.query({}, 'SELECT 1', {}), { success: false, error: 'Data folder is required' });
  assert.equal(noFolder.calls.length, 0);
});

test('Stop: the query hands Studio its cancel function', async () => {
  let given = null;
  const { connector } = stubbed((_request, options) => {
    options.onCancelable(() => 'stopped');
    return { ok: false, error: 'Query cancelled' };
  });
  const result = await connector.query({ folder: '/d' }, 'SELECT 1', { onCancelable: (fn) => (given = fn) });
  assert.equal(typeof given, 'function');
  assert.deepEqual(result, { success: false, error: 'Query cancelled' });
});

test('test, extractSchema and listTables pass the bridge\'s answer on or throw its error', async () => {
  const tables = [{ name: 'orders', schema: 'public', type: 'TABLE', columns: [] }];
  const ok = stubbed((request) =>
    request.action === 'files' ? { ok: true, items: [{ name: 'orders' }] } : { ok: true, tables, version: '55.0.0' },
  );
  assert.equal(await ok.connector.test({ folder: '/d' }), true);
  assert.deepEqual(await ok.connector.extractSchema({ folder: '/d' }), { tables });
  assert.deepEqual(await ok.connector.listTables({ folder: '/d' }), [{ name: 'orders' }]);
  assert.deepEqual(ok.calls.map((c) => c.request.action), ['test', 'schema', 'files']);

  const bad = stubbed({ ok: false, error: 'The data folder /d does not exist' });
  await assert.rejects(bad.connector.test({ folder: '/d' }), /does not exist/);
  await assert.rejects(bad.connector.extractSchema({ folder: '/d' }), /does not exist/);
  await assert.rejects(bad.connector.listTables({ folder: '/d' }), /does not exist/);
});

// ------------------------------------------------------ form channels

test('the form channels answer ok or the error, and the folder dialog may be cancelled', async () => {
  const api = fakeApi();
  const connector = {
    listTables: async (conn) => {
      if (!conn.folder) throw new Error('Data folder is required');
      return [{ name: 'orders', format: 'csv' }];
    },
  };
  let answer = '/picked';
  registerChannels(api, connector, async (current) => {
    if (answer instanceof Error) throw answer;
    return answer === 'echo' ? current : answer;
  });
  const call = (channel, ...args) => api.handlers.get(channel)({}, ...args);
  assert.deepEqual(await call(LIST_CHANNEL, { folder: '/d' }), { ok: true, items: [{ name: 'orders', format: 'csv' }] });
  assert.deepEqual(await call(LIST_CHANNEL), { ok: false, error: 'Data folder is required' });
  assert.deepEqual(await call(PICK_CHANNEL, ''), { ok: true, path: '/picked' });
  answer = null;
  assert.deepEqual(await call(PICK_CHANNEL, ''), { ok: false, cancelled: true });
  answer = new Error('no window');
  assert.deepEqual(await call(PICK_CHANNEL, ''), { ok: false, error: 'no window' });
  // A host without ipc: nothing registered, no error.
  registerChannels({}, connector);
});

// ------------------------------------------------------ runBridge

test('runBridge sends the request as JSON and reads the answer', async () => {
  const answer = await runBridge('python3', { mode: 'echo', value: 'a;b' }, { bridge: STUB_BRIDGE });
  assert.deepEqual(answer, { ok: true, request: { mode: 'echo', value: 'a;b' } });
});

test('runBridge: Stop answers at once and ends the process', async () => {
  let cancel = null;
  const started = Date.now();
  const running = runBridge('python3', { mode: 'sleep' }, { bridge: STUB_BRIDGE, onCancelable: (fn) => (cancel = fn) });
  await new Promise((resolve) => setTimeout(resolve, 300));
  cancel();
  assert.deepEqual(await running, { ok: false, error: 'Query cancelled' });
  assert.ok(Date.now() - started < 5000, 'took too long');
});

test('runBridge: a timeout, a broken answer and a missing Python are errors', async () => {
  await assert.rejects(runBridge('python3', { mode: 'sleep' }, { bridge: STUB_BRIDGE, timeoutMs: 300 }), /did not answer in time/);
  await assert.rejects(runBridge('python3', { mode: 'garbage' }, { bridge: STUB_BRIDGE }), /bridge failed: something broke/);
  await assert.rejects(runBridge('/no/such/python3', { mode: 'echo' }, { bridge: STUB_BRIDGE }), /Could not start Python/);
});

// ------------------------------------------- the bridge's folder reading

test('the bridge lists data files as tables named after them', () => {
  const dir = tmp();
  try {
    ['customers.parquet', 'orders.csv', 'orders.parquet', 'Daily Sales.CSV', '2026-report.json', 'notes.txt', '.hidden.csv', '_SUCCESS', 'lines.tsv', 'regions.arrow', 'logs.ndjson', 'old.csv~', 'clicks.avro']
      .forEach((name) => touch(path.join(dir, name)));
    touch(path.join(dir, 'events', 'part-1.parquet'));
    touch(path.join(dir, 'events', 'part-2.parquet'));
    touch(path.join(dir, 'events', '_delta_log', 'x.json'));
    touch(path.join(dir, 'sales', 'year=2026', 'month=01', 'a.parquet'));
    touch(path.join(dir, 'empty', 'readme.md'));
    const answer = bridge({ action: 'files', conn: { folder: dir } });
    assert.equal(answer.ok, true, answer.error);
    assert.equal(answer.folder, dir);
    const items = Object.fromEntries(answer.items.map((item) => [item.name, item]));
    assert.deepEqual(Object.keys(items).sort(), [
      'clicks',
      'customers',
      'daily_sales',
      'events',
      'lines',
      'logs',
      'orders',
      'orders_parquet',
      'regions',
      'sales',
      't_2026_report',
    ]);
    assert.equal(items.orders.format, 'csv');
    assert.equal(items.orders_parquet.format, 'parquet');
    assert.equal(items.lines.format, 'tsv');
    assert.equal(items.logs.format, 'json');
    assert.equal(items.regions.format, 'arrow');
    assert.equal(items.clicks.format, 'avro');
    assert.equal(items.daily_sales.path, 'Daily Sales.CSV');
    assert.deepEqual([items.events.kind, items.events.format], ['folder', 'parquet']);
    assert.deepEqual(items.sales.partitions, ['year', 'month']);
    assert.ok(answer.items.every((item) => item.schema === 'public'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the bridge can read subfolders as schemas, and load only some tables', () => {
  const dir = tmp();
  try {
    touch(path.join(dir, 'top.csv'));
    touch(path.join(dir, 'Raw Data', 'orders.csv'));
    touch(path.join(dir, 'Raw Data', 'clicks', 'p1.json'));
    touch(path.join(dir, 'mart', 'orders.parquet'));
    const answer = bridge({ action: 'files', conn: { folder: dir, subfolders: 'schemas' } });
    assert.equal(answer.ok, true, answer.error);
    assert.deepEqual(
      answer.items.map((item) => [item.schema, item.table, item.name]),
      [
        ['public', 'top', 'top'],
        ['mart', 'orders', 'mart.orders'],
        ['raw_data', 'clicks', 'raw_data.clicks'],
        ['raw_data', 'orders', 'raw_data.orders'],
      ],
    );

    // The tables filter is for queries; "files" always lists every table.
    const code = `
folder, entries = bridge.discover({"folder": ${JSON.stringify(dir)}, "subfolders": "schemas", "tables": "TOP, mart.orders"})
print(json.dumps([e["schema"] + "." + e["name"] for e in entries]))`;
    assert.deepEqual(python(code), ['public.top', 'mart.orders']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the bridge says when the folder is missing or not set', () => {
  assert.deepEqual(bridge({ action: 'files', conn: { folder: '/no/such/folder/x' } }), {
    ok: false,
    error: 'The data folder /no/such/folder/x does not exist',
  });
  assert.deepEqual(bridge({ action: 'files', conn: {} }), { ok: false, error: 'Data folder is required' });
  assert.deepEqual(bridge({ action: 'nope', conn: {} }), { ok: false, error: 'Unknown action: nope' });
});

test('without the datafusion package, the answer says how to install it', () => {
  const dir = tmp();
  try {
    touch(path.join(dir, 'a.csv'), 'x\n1\n');
    const answer = bridge({ action: 'test', conn: { folder: dir } }, NO_DATAFUSION);
    assert.equal(answer.ok, false);
    assert.match(answer.error, /datafusion Python package is not installed/);
    assert.match(answer.error, /-m pip install datafusion/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ------------------------------------------------ the bridge's helpers

test('statements split on ; outside strings, quoted names and comments', () => {
  const sql = [
    "SELECT 'a;b' AS x;",
    'SELECT "odd;name" FROM t; -- a comment; here',
    '/* block; comment */ SELECT 2;',
    "SELECT 'it''s; fine';",
    '-- only a comment',
    ';;',
  ].join('\n');
  const parts = python(`print(json.dumps(bridge.split_statements(${JSON.stringify(sql)})))`);
  assert.deepEqual(parts, [
    "SELECT 'a;b' AS x",
    'SELECT "odd;name" FROM t',
    '-- a comment; here\n/* block; comment */ SELECT 2',
    "SELECT 'it''s; fine'",
  ]);
  assert.deepEqual(python('print(json.dumps(bridge.split_statements("  -- nothing\\n")))'), []);
});

test('values become JSON without losing precision', () => {
  const values = python(`
import datetime, decimal, collections
Interval = collections.namedtuple("Interval", "months days nanoseconds")
values = [
    9007199254740993, -9007199254740993, 9007199254740991, 1.5, float("nan"), float("inf"),
    decimal.Decimal("12.50"), datetime.date(2026, 1, 2), datetime.datetime(2026, 1, 2, 3, 4, 5, 6),
    datetime.time(10, 0), datetime.timedelta(seconds=90), b"text", b"\\xca\\xfe",
    [1, None, "a"], {"k": [decimal.Decimal("1.0")]}, Interval(3, 1, 1500000000), Interval(0, 0, 0), True, None,
]
print(json.dumps([bridge._json_value(v) for v in values]))`);
  assert.deepEqual(values, [
    '9007199254740993',
    '-9007199254740993',
    9007199254740991,
    1.5,
    'nan',
    'inf',
    '12.50',
    '2026-01-02',
    '2026-01-02 03:04:05.000006',
    '10:00:00',
    '0:01:30',
    'text',
    '\\xcafe',
    '[1, null, "a"]',
    '{"k": ["1.0"]}',
    'P3M1DT1.5S',
    'P0M0DT0S',
    true,
    null,
  ]);
});

test('table names need no quotes; DataFusion messages lose their wrapper', () => {
  assert.deepEqual(
    python('print(json.dumps([bridge.table_name(n) for n in ["Orders", "daily sales-2026", "2026_q1", "__x__", "Ünïcode"]]))'),
    ['orders', 'daily_sales_2026', 't_2026_q1', 'x', 'n_code'],
  );
  assert.deepEqual(
    python(`print(json.dumps([bridge._clean_error(Exception(m)) for m in [
  "DataFusion error: Error during planning: table 'x' not found",
  'SQL error: ParserError("Expected: an SQL statement, found: SELEC at Line: 1, Column: 1")',
  'Execution("bad \\\\"thing\\\\"")',
  'SQL(ParserError("Expected: an SQL statement, found: SELEC"), None)',
]]))`),
    [
      "Error during planning: table 'x' not found",
      'SQL error: Expected: an SQL statement, found: SELEC at Line: 1, Column: 1',
      'bad "thing"',
      'SQL error: Expected: an SQL statement, found: SELEC',
    ],
  );
});

test("Studio's notebook row cap is recognised, with the cell's own statements inside", () => {
  const cell = 'SELECT * FROM (\nSELECT name FROM customers ORDER BY name;\n) AS rs_result LIMIT 500';
  assert.deepEqual(
    python(`m = bridge.ROW_CAP_WRAPPER.match(${JSON.stringify(cell)}); print(json.dumps([m.group(1), m.group(2)]))`),
    ['SELECT name FROM customers ORDER BY name;', '500'],
  );
});
