// Live tests against the real Opteryx engine (the opteryx package from PyPI).
// Opteryx has no server, so there is nothing to start: these run the real
// bridge with a Python that has opteryx (OPTERYX_PYTHON) over a data folder
// that the tests make themselves (CSV, Parquet and JSONL files), the way a
// person uses the connection in Studio: Test Connection, the SQL editor, a
// notebook cell (Studio's row-cap wrapper), a bad query, the Data tree, the
// sample datasets and Stop. OPTERYX_DATA, when set, is a folder whose files
// must show in the Data tree too (the demo data for the screenshots, with
// customers.parquet).
//
// Not part of `npm test`: run `npm run test:live` at the repository root.
// Skipped unless OPTERYX_PYTHON is set and that Python has opteryx.
// There is no dbt test: the dbt adapter for Opteryx works with the hosted
// service only, so the extension writes no dbt profile.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { activate, notebook } = require('../../../scripts/live/harness.cjs');

const python = process.env.OPTERYX_PYTHON || '';
const demoFolder = process.env.OPTERYX_DATA || '';

let gate = null;
const skipReason = () => {
  if (gate === null) {
    if (!python) gate = 'OPTERYX_PYTHON is not set (no Python with opteryx configured)';
    else {
      const check = spawnSync(python, ['-I', '-c', 'import opteryx; print(opteryx.__version__)'], { encoding: 'utf8' });
      gate = check.status === 0 ? '' : `${python} cannot import opteryx (python -m pip install opteryx)`;
    }
  }
  return gate;
};

const it = (name, fn) =>
  test(`Opteryx live: ${name}`, async (t) => {
    const reason = skipReason();
    if (reason) return t.skip(reason);
    return fn(t);
  });

const ext = activate(path.join(__dirname, '..'));
const def = ext.definition('opteryx');

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'opteryx-live-'));
const conn = { type: 'opteryx', name: 'live', dataPath: folder, pythonPath: python, showSamples: true };
const run = (sql, c = conn) => def.query(c, sql, {});
const rowsOf = (result) => {
  assert.equal(result.success, true, result.error);
  return result.data;
};

test.after(() => fs.rmSync(folder, { recursive: true, force: true }));

it('creates the check data (CSV, Parquet and JSONL files)', () => {
  fs.writeFileSync(
    path.join(folder, 'live_orders.csv'),
    'id,customer,amount,ordered\n1,ada,12.5,2026-01-02\n9007199254740993,linus,7.25,2026-02-03\n',
  );
  fs.mkdirSync(path.join(folder, 'events'));
  fs.writeFileSync(path.join(folder, 'events', '2026-01.jsonl'), '{"order_id": 1, "event": "paid"}\n');
  fs.writeFileSync(path.join(folder, 'events', '2026-02.jsonl'), '{"order_id": 9007199254740993, "event": "sent"}\n');
  // Parquet through the pyarrow that opteryx brings.
  const made = spawnSync(
    python,
    [
      '-I',
      '-c',
      'import sys, pyarrow as pa, pyarrow.parquet as pq\n' +
        "pq.write_table(pa.table({'name': ['ada', 'linus'], 'country': ['UK', 'FI']}), sys.argv[1])",
      path.join(folder, 'live_customers.parquet'),
    ],
    { encoding: 'utf8' },
  );
  assert.equal(made.status, 0, made.stderr);
});

it('Test Connection answers connected', async () => {
  assert.equal(await def.test(conn), true);
});

it('runs a query and returns typed rows', async () => {
  const result = await run('SELECT id, customer, amount, ordered FROM live_orders ORDER BY customer');
  const rows = rowsOf(result);
  assert.deepEqual(result.fields.map((f) => f.name), ['id', 'customer', 'amount', 'ordered']);
  assert.deepEqual(rows, [
    { id: 1, customer: 'ada', amount: 12.5, ordered: '2026-01-02' },
    // Past 2^53 an integer comes back as exact text.
    { id: '9007199254740993', customer: 'linus', amount: 7.25, ordered: '2026-02-03' },
  ]);
});

it('a file is a table as name, schema.name, `schema`.`name` and by its path', async () => {
  for (const sql of [
    'SELECT name FROM live_customers ORDER BY name',
    'SELECT name FROM data.live_customers ORDER BY name',
    'SELECT name FROM `data`.`live_customers` ORDER BY name',
    "SELECT name FROM 'live_customers.parquet' ORDER BY name",
  ]) {
    assert.deepEqual(rowsOf(await run(sql)).map((row) => row.name), ['ada', 'linus'], sql);
  }
});

it('a wildcard path reads a folder of JSONL files as one table', async () => {
  const rows = rowsOf(await run("SELECT order_id, event FROM 'events/*.jsonl' ORDER BY event"));
  assert.deepEqual(rows, [
    { order_id: 1, event: 'paid' },
    { order_id: '9007199254740993', event: 'sent' },
  ]);
});

it('joins a CSV file with a Parquet file', async () => {
  const rows = rowsOf(
    await run('SELECT o.customer, c.country FROM live_orders AS o INNER JOIN live_customers AS c ON o.customer = c.name ORDER BY o.customer'),
  );
  assert.deepEqual(rows, [
    { 'o.customer': 'ada', 'c.country': 'UK' },
    { 'o.customer': 'linus', 'c.country': 'FI' },
  ]);
});

it("answers a notebook cell (Studio's row-cap wrapper), keeping its ORDER BY and dropping its ;", async () => {
  const rows = rowsOf(await run(notebook('SELECT customer FROM live_orders ORDER BY customer DESC;')));
  assert.deepEqual(rows.map((row) => row.customer), ['linus', 'ada']);
  const capped = rowsOf(await run(notebook('SELECT customer FROM live_orders ORDER BY customer', 1)));
  assert.deepEqual(capped, [{ customer: 'ada' }]);
});

it('a notebook cell with WITH or SHOW COLUMNS runs too, under the row cap', async () => {
  const withRows = rowsOf(
    await run(notebook('WITH t AS (SELECT customer FROM live_orders) SELECT customer FROM t ORDER BY customer', 1)),
  );
  assert.deepEqual(withRows, [{ customer: 'ada' }]);
  const columns = rowsOf(await run(notebook('SHOW COLUMNS FROM live_orders;')));
  assert.deepEqual(columns.map((row) => row.name), ['id', 'customer', 'amount', 'ordered']);
});

it('shows a clear error for a bad query and for a write', async () => {
  const missing = await run('SELECT * FROM studio_live_no_such_table_x');
  assert.equal(missing.success, false);
  assert.match(missing.error, /studio_live_no_such_table_x/);
  const column = await run('SELECT nope FROM live_orders');
  assert.equal(column.success, false);
  assert.match(column.error, /nope/);
  const write = await run('CREATE TABLE t (a INTEGER)');
  assert.equal(write.success, false);
  assert.match(write.error, /does not support/);
});

it('the sample datasets answer as $name and samples.$name', async () => {
  for (const sql of ['SELECT name FROM $planets ORDER BY id LIMIT 3', 'SELECT name FROM samples.$planets ORDER BY id LIMIT 3']) {
    assert.deepEqual(rowsOf(await run(sql)).map((row) => row.name), ['Mercury', 'Venus', 'Earth'], sql);
  }
  const counted = rowsOf(await run('SELECT COUNT(*) AS n FROM $satellites'));
  assert.ok(counted[0].n > 100, JSON.stringify(counted));
});

it('lists the files and the sample datasets in the Data tree, with column types', async () => {
  const { tables } = await def.extractSchema(conn);
  const names = tables.map((table) => `${table.schema}.${table.name}`);
  for (const name of [
    'data.live_orders',
    'data.live_customers',
    'data.events_2026_01',
    'samples.$planets',
    'samples.$satellites',
    'samples.$astronauts',
    'samples.$missions',
  ]) {
    assert.ok(names.includes(name), `${name} not in ${names.join(', ')}`);
  }
  const orders = tables.find((table) => table.name === 'live_orders');
  assert.deepEqual(orders.columns.map((c) => [c.name, c.typeName]), [
    ['id', 'INTEGER'],
    ['customer', 'VARCHAR'],
    ['amount', 'DOUBLE'],
    ['ordered', 'DATE'],
  ]);
  const planets = tables.find((table) => table.name === '$planets');
  assert.ok(planets.columns.some((c) => c.name === 'name' && c.typeName === 'VARCHAR'));
});

it('the schema name of the folder can be set, and the samples switched off', async () => {
  const shop = { ...conn, schemaName: 'shop', showSamples: false };
  assert.equal(rowsOf(await run('SELECT COUNT(*) AS n FROM shop.live_orders', shop))[0].n, 2);
  const { tables } = await def.extractSchema(shop);
  assert.ok(tables.length >= 3);
  assert.ok(tables.every((table) => table.schema === 'shop'), tables.map((t) => t.schema).join(','));
});

it('Stop ends a running query at once, and the next query works', async () => {
  let cancel = null;
  const started = Date.now();
  const running = def.query(conn, 'SELECT COUNT(*) AS n FROM $missions AS a CROSS JOIN $missions AS b CROSS JOIN $planets AS c', {
    onCancelable: (fn) => (cancel = fn),
  });
  await new Promise((resolve) => setTimeout(resolve, 1500));
  assert.equal(typeof cancel, 'function');
  cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  assert.ok(Date.now() - started < 5000, 'took too long');
  assert.equal(rowsOf(await run('SELECT 1 AS x'))[0].x, 1);
});

it('a missing folder says so', async () => {
  await assert.rejects(def.test({ ...conn, dataPath: path.join(folder, 'missing') }), /does not exist or is not a folder/);
});

it('the demo folder (OPTERYX_DATA) shows its files', async (t) => {
  if (!demoFolder) return t.skip('OPTERYX_DATA is not set');
  const demo = { ...conn, dataPath: demoFolder };
  assert.equal(await def.test(demo), true);
  const { tables } = await def.extractSchema(demo);
  assert.ok(tables.some((table) => table.schema === 'data' && table.name === 'customers'), tables.map((x) => x.name).join(', '));
  const rows = rowsOf(await run('SELECT COUNT(*) AS n FROM data.customers', demo));
  assert.ok(rows[0].n > 0);
});
