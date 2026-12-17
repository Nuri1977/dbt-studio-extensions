// Live tests with real Apache DataFusion. Not part of `npm test`: run
// `npm run test:live -- datafusion` at the repository root. DataFusion has
// no server, so instead of a host these need DATAFUSION_PYTHON: a Python
// with the datafusion package (pip install datafusion). Without it, or when
// that Python cannot import datafusion, every test is skipped with the
// reason. The tests write their own data files to a temporary folder
// (through DataFusion's COPY ... TO); DATAFUSION_FOLDER (optional) is a
// folder of demo files that is checked too, such as the one made by the
// lead's demo script with customers.parquet and orders.csv.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { activate, notebook, hasItem } = require('../../../scripts/live/harness.cjs');

const pythonPath = process.env.DATAFUSION_PYTHON || '';
const demoFolder = process.env.DATAFUSION_FOLDER || '';

const skipReason = (() => {
  if (!pythonPath) return 'DATAFUSION_PYTHON is not set (a Python with the datafusion package)';
  const probe = spawnSync(pythonPath, ['-I', '-c', 'import datafusion; print(datafusion.__version__)'], { encoding: 'utf8' });
  if (probe.status !== 0) return `${pythonPath} cannot import datafusion (pip install datafusion)`;
  return null;
})();

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-live-datafusion-'));
const ext = activate(path.join(__dirname, '..'));
const def = ext.definition('datafusion');
const conn = { type: 'datafusion', name: 'live', folder, pythonPath };
const run = (sql, c = conn, ctx = {}) => def.query(c, sql, ctx);
const ok = (result) => {
  assert.equal(result.success, true, result.error);
  return result.data;
};
const it = (name, fn) =>
  test(`Apache DataFusion live: ${name}`, async (t) => {
    if (skipReason) return t.skip(skipReason);
    return fn(t);
  });
const quoted = (file) => `'${file.replace(/'/g, "''")}'`;

it('creates the check data (CSV, JSON lines, and Parquet, Arrow and a partitioned folder through COPY)', async () => {
  fs.writeFileSync(
    path.join(folder, 'live_orders.csv'),
    'id,customer,amount,ordered\n1,ada,12.50,2026-01-02\n9007199254740993,linus,7.25,2026-02-03\n3,grace,40.00,2026-02-10\n',
  );
  fs.writeFileSync(
    path.join(folder, 'live_products.json'),
    '{"sku":"PEN","price":2.5,"tags":["ink","office"]}\n{"sku":"PAD","price":4.0,"tags":["paper"]}\n',
  );
  fs.writeFileSync(path.join(folder, 'notes.txt'), 'not a table');
  ok(
    await run(
      `COPY (SELECT * FROM (VALUES ('ada', 'London', true), ('linus', 'Helsinki', false), ('grace', 'New York', true)) AS t(customer, city, vip)) TO ${quoted(path.join(folder, 'live_customers.parquet'))} STORED AS PARQUET`,
    ),
  );
  ok(await run(`COPY (SELECT 'EU' AS region, 12 AS countries) TO ${quoted(path.join(folder, 'live_regions.arrow'))} STORED AS ARROW`));
  ok(
    await run(
      `COPY (SELECT * FROM (VALUES (1, 'login', '2026-06-01'), (2, 'view', '2026-06-01'), (3, 'buy', '2026-06-02')) AS t(id, kind, day)) TO ${quoted(path.join(folder, 'live_events') + path.sep)} STORED AS PARQUET PARTITIONED BY (day)`,
    ),
  );
  fs.mkdirSync(path.join(folder, 'mart'));
  fs.writeFileSync(path.join(folder, 'mart', 'daily.csv'), 'day,total\n2026-06-01,2\n2026-06-02,1\n');
});

it('Test Connection answers connected', async () => {
  assert.equal(await def.test(conn), true);
});

it('runs a query over CSV and Parquet and returns typed rows, with BIGINT past 2^53 exact', async () => {
  const result = await run(
    'SELECT o.id, o.customer, o.amount, o.ordered, c.city, c.vip FROM live_orders o JOIN live_customers c USING (customer) ORDER BY o.customer',
  );
  const rows = ok(result);
  assert.deepEqual(result.fields.map((f) => f.name), ['id', 'customer', 'amount', 'ordered', 'city', 'vip']);
  assert.deepEqual(
    rows.map((row) => [row.customer, row.city, row.vip]),
    [
      ['ada', 'London', true],
      ['grace', 'New York', true],
      ['linus', 'Helsinki', false],
    ],
  );
  assert.equal(rows[0].id, 1);
  assert.equal(rows[0].amount, 12.5);
  assert.equal(rows[2].id, '9007199254740993');
  assert.match(String(rows[0].ordered), /^2026-01-02/);
});

it("answers a notebook cell (Studio's row-cap wrapper), also with a trailing ;", async () => {
  const rows = ok(await run(notebook('SELECT customer FROM live_orders ORDER BY customer DESC;', 2)));
  assert.deepEqual(rows.map((row) => row.customer), ['linus', 'grace']);
});

it('JSON lines, Arrow IPC and a partitioned Parquet folder are tables too', async () => {
  const products = ok(await run('SELECT sku, price, tags FROM live_products ORDER BY sku'));
  assert.deepEqual(products, [
    { sku: 'PAD', price: 4, tags: '["paper"]' },
    { sku: 'PEN', price: 2.5, tags: '["ink", "office"]' },
  ]);
  assert.deepEqual(ok(await run('SELECT region, countries FROM live_regions')), [{ region: 'EU', countries: 12 }]);
  assert.deepEqual(ok(await run('SELECT day, COUNT(*) AS n FROM live_events GROUP BY day ORDER BY day')), [
    { day: '2026-06-01', n: 2 },
    { day: '2026-06-02', n: 1 },
  ]);
});

it('several statements run in order (a ; inside a string is kept) and the last result is shown', async () => {
  const rows = ok(
    await run("CREATE VIEW big AS SELECT customer FROM live_orders WHERE amount > 10; SELECT customer, 'a;b' AS x FROM big ORDER BY customer;"),
  );
  assert.deepEqual(rows, [
    { customer: 'ada', x: 'a;b' },
    { customer: 'grace', x: 'a;b' },
  ]);
});

it('shows a clear error for a bad query', async () => {
  const missing = await run('SELECT * FROM studio_live_no_such_table_x');
  assert.equal(missing.success, false);
  assert.match(missing.error, /studio_live_no_such_table_x/);
  const syntax = await run('SELEC 1');
  assert.equal(syntax.success, false);
  assert.match(syntax.error, /SQL error:[\s\S]*SELEC/);
});

it('lists the check tables in the Data tree, with Arrow column types and a view from the startup SQL', async () => {
  const withView = { ...conn, initSql: 'CREATE VIEW live_vip AS SELECT customer FROM live_customers WHERE vip' };
  const { tables } = await def.extractSchema(withView);
  const byName = Object.fromEntries(tables.map((table) => [`${table.schema}.${table.name}`, table]));
  ['public.live_orders', 'public.live_customers', 'public.live_products', 'public.live_regions', 'public.live_events', 'public.mart'].forEach(
    (name) => assert.ok(byName[name], `${name} not in ${Object.keys(byName).join(', ')}`),
  );
  assert.ok(!byName['public.notes'], 'a .txt file is listed');
  const columns = (name) => byName[name].columns.map((column) => [column.name, column.typeName]);
  assert.deepEqual(columns('public.live_orders'), [
    ['id', 'int64'],
    ['customer', 'string'],
    ['amount', 'double'],
    ['ordered', 'date32[day]'],
  ]);
  assert.deepEqual(columns('public.live_events').map(([name]) => name), ['id', 'kind', 'day']);
  assert.equal(byName['public.live_vip'].type, 'VIEW');
  assert.equal(byName['public.live_orders'].type, 'TABLE');
  // The view is there in a query too.
  assert.deepEqual(ok(await run('SELECT customer FROM live_vip ORDER BY customer', withView)), [{ customer: 'ada' }, { customer: 'grace' }]);
});

it('subfolders can be schemas, and only some tables can be loaded', async () => {
  const schemas = { ...conn, subfolders: 'schemas' };
  assert.deepEqual(ok(await run('SELECT total FROM mart.daily ORDER BY day', schemas)), [{ total: 2 }, { total: 1 }]);
  const { tables } = await def.extractSchema(schemas);
  assert.ok(tables.some((t) => t.schema === 'mart' && t.name === 'daily'));
  const only = { ...conn, tables: 'live_orders' };
  assert.equal(ok(await run('SELECT COUNT(*) AS n FROM live_orders', only))[0].n, 3);
  const notLoaded = await run('SELECT * FROM live_customers', only);
  assert.equal(notLoaded.success, false);
});

it('the form picker datafusion:list-tables answers', async () => {
  const answer = await ext.invoke('datafusion:list-tables', conn);
  assert.equal(answer.ok, true, answer.error);
  ['live_orders', 'live_customers', 'live_products', 'live_regions', 'live_events'].forEach((name) =>
    assert.ok(hasItem(answer.items, name), `${name}: ${JSON.stringify(answer.items)}`),
  );
  const events = answer.items.find((item) => item.name === 'live_events');
  assert.deepEqual([events.kind, events.format, events.partitions], ['folder', 'parquet', ['day']]);
});

it('Stop ends a long query at once, leaves no process behind, and the next query works', async () => {
  let cancel = null;
  const started = Date.now();
  // About 90 billion products: minutes of work for DataFusion.
  const slow =
    'SELECT SUM(a.x * b.x) AS s FROM (SELECT unnest(range(1, 300000)) AS x) a CROSS JOIN (SELECT unnest(range(1, 300000)) AS x) b';
  const running = run(slow, conn, { onCancelable: (fn) => (cancel = fn) });
  await new Promise((resolve) => setTimeout(resolve, 1500));
  assert.equal(typeof cancel, 'function');
  cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  assert.ok(Date.now() - started < 5000, 'took too long');
  await new Promise((resolve) => setTimeout(resolve, 2500));
  if (process.platform !== 'win32') {
    const ps = spawnSync('ps', ['-eo', 'args'], { encoding: 'utf8' });
    assert.ok(!/datafusion_bridge\.py/.test(ps.stdout || ''), 'a bridge process is still running');
  }
  assert.deepEqual(ok(await run('SELECT 1 AS one')), [{ one: 1 }]);
});

it('a missing folder and a broken file say so', async () => {
  await assert.rejects(def.test({ ...conn, folder: path.join(folder, 'missing') }), /does not exist/);
  const broken = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-live-datafusion-broken-'));
  try {
    fs.writeFileSync(path.join(broken, 'bad.parquet'), 'this is not parquet');
    await assert.rejects(def.test({ ...conn, folder: broken }), /Could not read bad\.parquet as parquet/);
  } finally {
    fs.rmSync(broken, { recursive: true, force: true });
  }
});

it('no dbt profile: there is no maintained dbt adapter for DataFusion', async () => {
  assert.equal(def.descriptor.capabilities.dbt, false);
  assert.equal(def.integrations['rosetta.dbt'], undefined);
});

if (demoFolder) {
  it('the demo folder answers (customers.parquet joined with orders.csv)', async () => {
    const demo = { ...conn, folder: demoFolder };
    assert.equal(await def.test(demo), true);
    const rows = ok(
      await run(
        'SELECT c.name, COUNT(*) AS orders, SUM(o.amount) AS total FROM customers c JOIN orders o USING (customer_id) GROUP BY c.name ORDER BY total DESC',
        demo,
      ),
    );
    assert.ok(rows.length > 0, 'no rows');
    const { tables } = await def.extractSchema(demo);
    assert.ok(tables.some((t) => t.name === 'customers'), 'customers not listed');
  });
}

test.after(() => {
  fs.rmSync(folder, { recursive: true, force: true });
});
