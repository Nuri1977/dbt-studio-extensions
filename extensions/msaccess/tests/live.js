// Live tests with the real helper, UCanAccess and real Access files. Not
// part of `npm test`: run `npm run test:live -- msaccess` at the repository
// root. An Access database is a file, so there is no server to start:
// instead of a host these need MSACCESS_JAVA, the Java 11+ to run the helper
// with (a java program, a JDK folder, or just `java` for the one on PATH).
// Without it, or when it is not Java 11 or later, every test is skipped with
// the reason. The tests make their own .accdb and .mdb files in a temporary
// folder (with "Create the file if it does not exist"). MSACCESS_FILE
// (optional) is an Access file with saved select queries, such as the demo
// file for the screenshots (customers, orders and the queries
// active_customers and city_totals): a copy of it is checked too, for the
// queries as views in the Data tree, so the file itself is never changed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { activate, notebook } = require('../../../scripts/live/harness.cjs');

const ext = activate(path.join(__dirname, '..'));
const def = ext.definition('msaccess');
const { javaVersionOf } = ext.main.internals;

const javaSetting = process.env.MSACCESS_JAVA || '';
const demoFile = process.env.MSACCESS_FILE || '';
// `java` means the one on PATH: the connection's Java setting stays empty.
const javaPath = javaSetting === 'java' ? '' : javaSetting;

const skipReason = (() => {
  if (!javaSetting) return 'MSACCESS_JAVA is not set (the Java 11+ to run the helper with, or "java")';
  let java = javaSetting;
  try {
    if (fs.statSync(java).isDirectory()) java = path.join(java, 'bin', 'java');
  } catch {
    // A command on PATH.
  }
  const probe = spawnSync(java, ['-version'], { encoding: 'utf8' });
  const version = javaVersionOf(`${probe.stdout || ''}${probe.stderr || ''}`);
  if (!version) return `${javaSetting} could not be run`;
  if (version < 11) return `${javaSetting} is Java ${version}; the helper needs Java 11 or later`;
  return null;
})();

const it = (name, fn) =>
  test(`Microsoft Access live: ${name}`, async (t) => {
    if (skipReason) return t.skip(skipReason);
    return fn(t);
  });

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-live-msaccess-'));
test.after(() => fs.rmSync(folder, { recursive: true, force: true }));

const conn = { type: 'msaccess', name: 'live', file: path.join(folder, 'studio_live.accdb'), javaPath };
const run = (sql, c = conn) => def.query(c, sql, {});
const rowsOf = (result) => {
  assert.equal(result.success, true, result.error);
  return result.data;
};

// HSQLDB counts a cross join of 8 x 8 x ... rows (about 134 million pairs
// for nine copies of an 8-row table): many seconds of work, little memory.
const SLOW_SQL =
  'SELECT COUNT(*) AS n FROM live_slow a, live_slow b, live_slow c, live_slow d, live_slow e, live_slow f, live_slow g, live_slow h, live_slow i';

it('creates the check data in a new .accdb file', async () => {
  const result = await run(
    `CREATE TABLE live_orders (id LONG PRIMARY KEY, customer TEXT(40) NOT NULL, amount CURRENCY, ordered DATETIME, note MEMO, paid YESNO);
     INSERT INTO live_orders VALUES (1, 'ada', 12.50, #2026-01-02#, 'first; with a semicolon', True);
     INSERT INTO live_orders VALUES (2, 'linus', 7.25, #2026-02-03 08:30:00#, NULL, False);
     CREATE TABLE live_lines (line COUNTER PRIMARY KEY, order_id LONG NOT NULL, item TEXT(20), [Unit Price] DOUBLE,
       CONSTRAINT fk_lines_orders FOREIGN KEY (order_id) REFERENCES live_orders (id));
     INSERT INTO live_lines (order_id, item, [Unit Price]) VALUES (1, 'pen', 1.5);
     INSERT INTO live_lines (order_id, item, [Unit Price]) VALUES (1, 'ink', 2.25);
     INSERT INTO live_lines (order_id, item, [Unit Price]) VALUES (2, 'pad', 3);
     CREATE TABLE live_slow (x LONG);
     INSERT INTO live_slow VALUES (1); INSERT INTO live_slow VALUES (2); INSERT INTO live_slow VALUES (3); INSERT INTO live_slow VALUES (4);
     INSERT INTO live_slow VALUES (5); INSERT INTO live_slow VALUES (6); INSERT INTO live_slow VALUES (7); INSERT INTO live_slow VALUES (8)`,
    { ...conn, create: true },
  );
  assert.equal(result.success, true, result.error);
  assert.ok(fs.statSync(conn.file).size > 0);
});

it('Test Connection answers connected', async () => {
  assert.equal(await def.test(conn), true);
});

it('runs a query and returns typed rows', async () => {
  const result = await run('SELECT id, customer, amount, ordered, paid FROM live_orders ORDER BY customer');
  const rows = rowsOf(result);
  assert.deepEqual(result.fields.map((f) => f.name), ['id', 'customer', 'amount', 'ordered', 'paid']);
  assert.deepEqual(rows, [
    { id: 1, customer: 'ada', amount: '12.5000', ordered: '2026-01-02 00:00:00', paid: true },
    { id: 2, customer: 'linus', amount: '7.2500', ordered: '2026-02-03 08:30:00', paid: false },
  ]);
});

it("answers a notebook cell (Studio's row-cap wrapper), keeping the names' case", async () => {
  const rows = rowsOf(await run(notebook('SELECT TOP 5 customer, amount FROM live_orders ORDER BY amount DESC', 1)));
  assert.deepEqual(rows, [{ customer: 'ada', amount: '12.5000' }]);
});

it('shows a clear error for a bad query', async () => {
  const result = await run('SELECT * FROM studio_live_no_such_table_x');
  assert.equal(result.success, false);
  assert.match(result.error, /object not found: STUDIO_LIVE_NO_SUCH_TABLE_X\nNames with spaces or other signs go in brackets/);
  assert.ok(!/UCAExc|Failed to execute/.test(result.error), result.error);
});

it('lists the check tables in the Data tree with Access types, keys and the relationship', async () => {
  const { tables } = await def.extractSchema(conn);
  assert.deepEqual(tables.map((t) => `${t.schema}.${t.name}:${t.type}`).sort(), [
    'PUBLIC.live_lines:TABLE',
    'PUBLIC.live_orders:TABLE',
    'PUBLIC.live_slow:TABLE',
  ]);
  const find = (name) => tables.find((t) => t.name === name);
  const orders = find('live_orders');
  assert.deepEqual(orders.columns.map((c) => [c.name, c.typeName]), [
    ['id', 'LONG'],
    ['customer', 'TEXT(40)'],
    ['amount', 'CURRENCY'],
    ['ordered', 'DATE/TIME'],
    ['note', 'MEMO'],
    ['paid', 'YES/NO'],
  ]);
  assert.equal(orders.columns[0].primaryKey, true);
  assert.equal(orders.columns[1].nullable, false);
  const lines = find('live_lines');
  const column = (name) => lines.columns.find((c) => c.name === name);
  assert.equal(column('line').typeName, 'AUTONUMBER');
  assert.equal(column('line').autoincrement, true);
  assert.equal(column('Unit Price').typeName, 'DOUBLE');
  assert.deepEqual(column('order_id').foreignKeys.map((k) => [k.schema, k.tableName, k.columnName]), [['PUBLIC', 'live_orders', 'id']]);
});

it("the Data tree menu's SQL ([brackets] and TOP) runs", async () => {
  const rows = rowsOf(await run('SELECT TOP 100 * FROM [PUBLIC].[live_lines]'));
  assert.deepEqual(rows.map((row) => row.item), ['pen', 'ink', 'pad']);
});

it('Access SQL: IIf, Format, &, Nz, #dates#, LIKE with * and a [name with a space]', async () => {
  const rows = rowsOf(
    await run(
      "SELECT IIf(amount > 10, 'big', 'small') AS size, Format(ordered, 'yyyy-mm-dd') AS day, customer & '!' AS shout, Nz(note, '-') AS note " +
        "FROM live_orders WHERE ordered >= #2026-01-01# AND customer LIKE 'a*'",
    ),
  );
  assert.deepEqual(rows, [{ size: 'big', day: '2026-01-02', shout: 'ada!', note: 'first; with a semicolon' }]);
  const sums = rowsOf(await run('SELECT order_id, SUM([Unit Price]) AS total FROM live_lines GROUP BY order_id ORDER BY order_id'));
  assert.deepEqual(sums, [{ order_id: 1, total: 3.75 }, { order_id: 2, total: 3 }]);
});

it('several statements run in order (a ; inside a string is kept) and the last result is shown', async () => {
  const result = await run("UPDATE live_lines SET item = 'pen;cil' WHERE item = 'pen'; SELECT item FROM live_lines ORDER BY line;");
  assert.deepEqual(rowsOf(result).map((row) => row.item), ['pen;cil', 'ink', 'pad']);
  const update = await run("UPDATE live_lines SET item = 'pen' WHERE item = 'pen;cil'");
  assert.deepEqual(update, { success: true, data: [], fields: [], rowCount: 1 });
});

it('read-only: queries work, a change is refused and the file is not written', async () => {
  const before = fs.readFileSync(conn.file);
  const readOnly = { ...conn, readOnly: true };
  assert.equal(await def.test(readOnly), true);
  assert.equal(rowsOf(await run('SELECT COUNT(*) AS n FROM live_orders', readOnly))[0].n, 2);
  const refused = await run("INSERT INTO live_orders (id, customer) VALUES (3, 'x')", readOnly);
  assert.equal(refused.success, false);
  assert.match(refused.error, /read-only SQL-transaction\nThis connection opens the file read-only/);
  assert.ok(fs.readFileSync(conn.file).equals(before), 'the file changed');
});

it('Stop answers at once and the next query works', async () => {
  let cancel = null;
  const started = Date.now();
  const running = def.query(conn, SLOW_SQL, { onCancelable: (fn) => (cancel = fn) });
  await new Promise((resolve) => setTimeout(resolve, 2500));
  assert.equal(typeof cancel, 'function');
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  assert.ok(Date.now() - started < 5000, 'took too long');
  assert.equal(rowsOf(await run('SELECT COUNT(*) AS n FROM live_orders'))[0].n, 2);
});

it('the query timeout ends a long statement', async () => {
  const started = Date.now();
  const result = await run(SLOW_SQL, { ...conn, queryTimeout: 2 });
  assert.equal(result.success, false);
  assert.match(result.error, /timeout reached\nThis connection's query timeout \(2 s\) ended it\./);
  assert.ok(Date.now() - started < 15000, 'took too long');
});

it('an Access 2000 .mdb file is made, written and read too', async () => {
  const mdb = { ...conn, file: path.join(folder, 'studio_live.mdb') };
  const made = await run("CREATE TABLE t (id COUNTER PRIMARY KEY, name TEXT(20)); INSERT INTO t (name) VALUES ('old format'); SELECT name FROM t", { ...mdb, create: true });
  assert.deepEqual(rowsOf(made), [{ name: 'old format' }]);
  assert.equal(await def.test(mdb), true);
});

it('a missing file, a file that is not Access and a relative path say so', async () => {
  await assert.rejects(def.test({ ...conn, file: path.join(folder, 'missing.accdb') }), /No Access file at [\s\S]*Create the file if it does not exist/);
  const junk = path.join(folder, 'junk.accdb');
  fs.writeFileSync(junk, Buffer.alloc(8192, 7));
  await assert.rejects(def.test({ ...conn, file: junk }), /may not be an Access database, or it is damaged/);
  await assert.rejects(def.test({ ...conn, file: 'studio_live.accdb' }), /full path/);
});

it('a file with saved select queries shows them as views (MSACCESS_FILE)', async (t) => {
  if (!demoFile) return t.skip('MSACCESS_FILE is not set (an Access file with saved select queries)');
  const copy = path.join(folder, `demo${path.extname(demoFile)}`);
  fs.copyFileSync(demoFile, copy);
  const demo = { ...conn, file: copy, readOnly: true };
  assert.equal(await def.test(demo), true);
  const { tables } = await def.extractSchema(demo);
  const views = tables.filter((table) => table.type === 'VIEW');
  assert.ok(views.length > 0, `no views in ${tables.map((table) => table.name).join(', ')}`);
  views.forEach((view) => assert.ok(view.columns.length > 0, `${view.name} has no columns`));
  assert.ok(tables.some((table) => table.type === 'TABLE' && table.name === 'customers'), 'no customers table');
  const view = views[0];
  const rows = rowsOf(await run(`SELECT TOP 100 * FROM [PUBLIC].[${view.name}]`, demo));
  assert.ok(rows.length > 0, `${view.name} has no rows`);
  assert.ok(rowsOf(await run(notebook('SELECT * FROM customers ORDER BY id'), demo)).length > 0);
});

test.after(() => {
  if (typeof ext.main.deactivate === 'function') ext.main.deactivate();
});
