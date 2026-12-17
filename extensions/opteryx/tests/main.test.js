// Tests of the Opteryx extension's main half. The bridge runs for real, with
// Python and a stand-in opteryx package (tests/fakes), so these cover the
// Node side, the Python side (finding the files, registering their names,
// turning values into JSON) and the JSON between them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const main = require('../main');

const {
  descriptor,
  makeConnector,
  makeResolvePython,
  runBridge,
  validate,
  sameTarget,
  nameHint,
  agentHint,
  prepareSql,
  firstWord,
  BRIDGE,
} = main.internals;

const FAKE_PYTHON = path.join(__dirname, 'fakes', 'python-with-fakes.sh');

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

const connector = (api = fakeApi()) => makeConnector(api, { resolvePython: async () => FAKE_PYTHON });

// A data folder like a user's: CSV files (the stand-in reads only CSV), a
// Parquet file it cannot read, a subfolder, a hidden file and a name clash.
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'opteryx-ext-'));
const write = (relative, text) => {
  const file = path.join(folder, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
write('orders.csv', 'order_id,customer,amount\n1,ada,12.5\n9007199254740993,linus,7.25\n');
write('sales/2026 q1.csv', 'region,total\nnorth,10\n');
write('broken.parquet', 'not parquet');
write('dup.csv', 'a\n1\n');
write('dup.jsonl', '{"a": 1}\n');
write('.hidden.csv', 'secret\n1\n');
write('notes.txt', 'not data');
test.after(() => fs.rmSync(folder, { recursive: true, force: true }));

const conn = { type: 'opteryx', name: 'files', dataPath: folder };

const notebook = (sql, limit = 500) => `SELECT * FROM (\n${sql}\n) AS rs_result LIMIT ${limit}`;

// ------------------------------------------------------------ register

test('activate registers Opteryx without a dbt profile', () => {
  const api = fakeApi();
  main.activate(api);
  assert.equal(api.registered.length, 1);
  const [entry] = api.registered;
  assert.deepEqual(entry.descriptor, descriptor);
  assert.equal(entry.descriptor.type, 'opteryx');
  assert.equal(entry.descriptor.capabilities.dbt, false);
  assert.deepEqual(entry.descriptor.sql.rules, { quote: 'backtick', folding: 'none', limit: 'limit' });
  assert.equal(entry.integrations, undefined);
  ['validate', 'test', 'query', 'extractSchema', 'sameTarget', 'nameHint', 'agentHint'].forEach((name) =>
    assert.equal(typeof entry[name], 'function', name),
  );
});

test('the renderer has the same descriptor as the main half', () => {
  const text = fs.readFileSync(path.join(__dirname, '..', 'renderer.js'), 'utf8');
  assert.match(text, /type: 'opteryx'/);
  assert.match(text, /displayName: 'Opteryx'/);
  assert.match(text, /capabilities: \{ dbt: false \}/);
  assert.match(text, /quote: 'backtick', folding: 'none', limit: 'limit'/);
});

// ------------------------------------------------------------ the form

test('validate needs a data folder and a plain schema name', async () => {
  await assert.rejects(validate({ type: 'opteryx' }), /Data folder is required/);
  await assert.rejects(validate({ type: 'opteryx', dataPath: '   ' }), /Data folder is required/);
  await assert.rejects(validate({ ...conn, schemaName: 'my files' }), /letters, digits and underscores/);
  await assert.rejects(validate({ ...conn, schemaName: '1st' }), /starting with a letter/);
  await assert.rejects(validate({ ...conn, schemaName: 'Samples' }), /kept for the sample datasets/);
  await validate(conn);
  await validate({ ...conn, schemaName: 'shop_2026' });
});

test('sameTarget compares data folders, nameHint names the folder', () => {
  assert.equal(sameTarget({ dataPath: '/data/shop' }, { dataPath: '/data/shop/' }), true);
  assert.equal(sameTarget({ dataPath: '/data/shop' }, { dataPath: '/data/other' }), false);
  assert.equal(nameHint({ dataPath: '/data/shop/', name: 'x' }), 'shop');
});

test('the agent hint describes Opteryx SQL', () => {
  const hint = agentHint({ agent: 'sql' });
  assert.match(hint, /Dialect Specifics/);
  assert.match(hint, /read-only/);
  assert.match(hint, /backticks/);
  assert.match(hint, /\$planets/);
  assert.match(hint, /data\.customers/);
});

// ------------------------------------------------------- statements

test('a trailing semicolon is dropped', () => {
  assert.deepEqual(prepareSql('SELECT 1;\n'), { sql: 'SELECT 1', maxRows: 100000 });
});

test("Studio's notebook cap: a SELECT stays wrapped, without its semicolon", () => {
  assert.deepEqual(prepareSql(notebook('SELECT a FROM t ORDER BY a;')), {
    sql: notebook('SELECT a FROM t ORDER BY a'),
    maxRows: 100000,
  });
});

test("Studio's notebook cap: WITH, SHOW and EXPLAIN run unwrapped, capped by row count", () => {
  assert.deepEqual(prepareSql(notebook('WITH x AS (SELECT 1) SELECT * FROM x', 7)), {
    sql: 'WITH x AS (SELECT 1) SELECT * FROM x',
    maxRows: 7,
  });
  assert.deepEqual(prepareSql(notebook('-- columns\nSHOW COLUMNS FROM t;', 3)), {
    sql: '-- columns\nSHOW COLUMNS FROM t',
    maxRows: 3,
  });
  assert.equal(firstWord('/* a */ -- b\n  explain SELECT 1'), 'EXPLAIN');
});

// ----------------------------------------------------- the real bridge

test('Test Connection runs SELECT 1 over the folder', async () => {
  assert.equal(await connector().test(conn), true);
});

test('Test Connection says when the folder is missing', async () => {
  await assert.rejects(
    connector().test({ ...conn, dataPath: path.join(folder, 'nope') }),
    /does not exist or is not a folder/,
  );
});

test('a file is a table by its name and by schema.name', async () => {
  for (const sql of ['SELECT * FROM orders', 'SELECT * FROM data.orders', 'SELECT * FROM `data`.`orders`']) {
    const result = await connector().query(conn, sql, {});
    assert.equal(result.success, true, `${sql}: ${result.error}`);
    assert.deepEqual(result.fields, [
      { name: 'order_id', type: -1 },
      { name: 'customer', type: -1 },
      { name: 'amount', type: -1 },
    ]);
    assert.equal(result.rowCount, 2);
    assert.deepEqual(result.data[0], { order_id: 1, customer: 'ada', amount: '12.5' });
    // Past 2^53 an integer comes back as exact text.
    assert.equal(result.data[1].order_id, '9007199254740993');
  }
});

test('a file in a subfolder gets a name from its path', async () => {
  const result = await connector().query(conn, 'SELECT * FROM data.sales_2026_q1', {});
  assert.equal(result.success, true, result.error);
  assert.deepEqual(result.data, [{ region: 'north', total: 10 }]);
});

test('the schema name of the folder can be set', async () => {
  const shop = { ...conn, schemaName: 'shop' };
  const result = await connector().query(shop, 'SELECT * FROM shop.orders', {});
  assert.equal(result.success, true, result.error);
  assert.equal(result.data.length, 2);
});

test('the sample datasets answer as $name and samples.$name, unless switched off', async () => {
  for (const sql of ['SELECT * FROM $planets', 'SELECT * FROM samples.$planets']) {
    const result = await connector().query(conn, sql, {});
    assert.equal(result.success, true, `${sql}: ${result.error}`);
    assert.deepEqual(result.data.map((row) => row.name), ['Mercury', 'Earth']);
  }
  const off = await connector().query({ ...conn, showSamples: false }, 'SELECT * FROM samples.$planets', {});
  assert.equal(off.success, false);
  assert.match(off.error, /could not be found/);
});

test('values keep their precision and become JSON', async () => {
  const result = await connector().query(conn, 'SELECT TYPES', {});
  assert.equal(result.success, true, result.error);
  assert.deepEqual(result.data, [{
    big: '9007199254740993',
    amount: '12.50',
    day: '2026-12-15',
    at: '2026-12-15T01:02:03',
    raw: 'base64:AP8=',
    text: 'Skopje',
    nan: 'nan',
    tags: ['a', 'b'],
    nested: { k: 1 },
  }]);
});

test('what a library prints goes to the log, not into the answer', async () => {
  const api = fakeApi();
  const result = await connector(api).query(conn, 'SELECT PRINTS', {});
  assert.equal(result.success, true, result.error);
  assert.deepEqual(result.data, [{ x: 1 }]);
  assert.ok(api.warnings.some((text) => /noise from a library/.test(text)), api.warnings.join('\n'));
});

test('a statement without columns returns no rows', async () => {
  const result = await connector().query(conn, 'EXPLAIN NOTHING', {});
  assert.equal(result.success, true, result.error);
  assert.deepEqual(result.data, []);
  assert.deepEqual(result.fields, []);
  assert.equal(result.rowCount, 0);
});

test('SQL errors come back as the query result', async () => {
  const result = await connector().query(conn, 'SELECT * FROM missing', {});
  assert.equal(result.success, false);
  assert.match(result.error, /'missing', could not be found/);
  const empty = await connector().query(conn, '  ;', {});
  assert.equal(empty.success, false);
  assert.match(empty.error, /statement is empty/);
});

test('the bridge stops at maxRows and says so', async () => {
  const answer = await runBridge(FAKE_PYTHON, { action: 'query', sql: 'SELECT MANY', maxRows: 1500, conn });
  assert.equal(answer.ok, true, answer.error);
  assert.equal(answer.rows.length, 1500);
  assert.equal(answer.truncated, true);
  const api = fakeApi();
  const capped = await connector(api).query(conn, notebook('SHOW MANY', 10), {});
  assert.equal(capped.success, true, capped.error);
  assert.equal(capped.data.length, 10);
  assert.deepEqual(api.warnings, []);
});

test('Stop ends a running statement', async () => {
  let stop;
  const started = Date.now();
  const pending = connector().query(conn, 'SLEEP', {
    onCancelable: (fn) => {
      stop = fn;
    },
  });
  setTimeout(() => stop(), 500);
  const result = await pending;
  assert.deepEqual(result, { success: false, error: 'Query cancelled' });
  assert.ok(Date.now() - started < 10000);
});

test('the Data tree lists the files of the folder and the sample datasets', async () => {
  const api = fakeApi();
  const { tables } = await connector(api).extractSchema(conn);
  assert.deepEqual(
    tables.map((table) => `${table.schema}.${table.name}`),
    [
      'data.broken',
      'data.dup',
      'data.dup_jsonl',
      'data.orders',
      'data.sales_2026_q1',
      'samples.$planets',
      'samples.$satellites',
      'samples.$astronauts',
      'samples.$missions',
    ],
  );
  const orders = tables.find((table) => table.name === 'orders');
  assert.equal(orders.type, 'TABLE');
  assert.equal(orders.path, 'orders.csv');
  assert.deepEqual(
    orders.columns.map((c) => [c.name, c.typeName, c.ordinalPosition, c.nullable, c.primaryKey]),
    [['order_id', 'VARCHAR', 1, true, false], ['customer', 'VARCHAR', 2, true, false], ['amount', 'VARCHAR', 3, true, false]],
  );
  // A file Opteryx cannot read is listed without columns, the error logged.
  assert.deepEqual(tables.find((table) => table.name === 'broken').columns, []);
  assert.ok(api.warnings.some((text) => /broken\.parquet/.test(text)), api.warnings.join('\n'));
  const planets = tables.find((table) => table.name === '$planets');
  assert.deepEqual(planets.columns.map((c) => [c.name, c.typeName]), [['id', 'INTEGER'], ['name', 'VARCHAR']]);
});

test('the Data tree leaves the samples out when they are switched off', async () => {
  const { tables } = await connector().extractSchema({ ...conn, showSamples: false, schemaName: 'shop' });
  assert.ok(tables.length > 0);
  assert.ok(tables.every((table) => table.schema === 'shop'), JSON.stringify(tables.map((t) => t.schema)));
});

test('a Python without opteryx says what to install', async () => {
  const plain = makeConnector(fakeApi(), { resolvePython: async () => 'python3' });
  await assert.rejects(plain.test(conn), /opteryx Python package is not installed.*pip install opteryx/s);
});

test('a Python that cannot start is reported', async () => {
  await assert.rejects(
    runBridge(path.join(folder, 'no-such-python'), { action: 'test', conn }),
    /Could not start Python/,
  );
});

test('the bridge refuses an unknown action', async () => {
  const answer = await runBridge(FAKE_PYTHON, { action: 'drop', conn });
  assert.deepEqual(answer, { ok: false, error: 'Unknown action: drop' });
});

test('the bridge file is there', () => {
  assert.ok(fs.existsSync(BRIDGE));
});

// ------------------------------------------------------ finding Python

test('the Python of the connection is used, and must exist', async () => {
  const resolve = makeResolvePython(fakeApi());
  assert.equal(await resolve({ ...conn, pythonPath: FAKE_PYTHON }), FAKE_PYTHON);
  await assert.rejects(resolve({ ...conn, pythonPath: '/no/such/python' }), /Python not found/);
});

test('else the Python next to the dbt executable', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opteryx-dbt-'));
  const python = path.join(dir, process.platform === 'win32' ? 'python.exe' : 'python3');
  fs.writeFileSync(python, '');
  const resolve = makeResolvePython(fakeApi({ installed: true, engine: 'v1', executablePath: path.join(dir, 'dbt') }));
  assert.equal(await resolve(conn), python);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('else python3 on the PATH, and without any Python the error says what to do', async () => {
  const onPath = makeResolvePython(fakeApi(), { pythonOnPath: () => '/usr/bin/python3' });
  assert.equal(await onPath(conn), '/usr/bin/python3');
  const none = makeResolvePython(fakeApi(), { pythonOnPath: () => undefined });
  await assert.rejects(none(conn), /No Python was found.*pip install opteryx/s);
});

test('pythonOnPath looks through PATH without a shell', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opteryx-path-'));
  const python = path.join(dir, process.platform === 'win32' ? 'python.exe' : 'python3');
  fs.writeFileSync(python, '');
  assert.equal(main.internals.pythonOnPath({ PATH: `/no/such/folder${path.delimiter}${dir}` }), python);
  assert.equal(main.internals.pythonOnPath({ PATH: '' }), undefined);
  fs.rmSync(dir, { recursive: true, force: true });
});
