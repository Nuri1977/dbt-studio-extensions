// Live tests against a real DolphinDB server (see scripts/live/compose.yml,
// profile dolphindb: the vendor's community image with its free built-in
// licence). They run the real helper, so a Java 11+ must be on PATH or in
// JAVA_HOME (or DOLPHINDB_JAVA). Not part of `npm test`: run
// `npm run test:live` at the repository root. Skipped unless DOLPHINDB_HOST
// is set and the server answers.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite } = require('../../../scripts/live/harness.cjs');

const DB = process.env.DOLPHINDB_DATABASE || 'dfs://studio_live';
const SHARED = 'studio_live_ticks';

// A loop DolphinDB checks for cancellation at every step (about 30 s if left
// alone); Stop and the query timeout must end it early.
const SLOW = 's = 0; for (i in 0..300000000) { s += i }; s';

suite({
  name: 'DolphinDB',
  prefix: 'DOLPHINDB',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'dolphindb',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 8848),
    username: e.text('USER', 'admin'),
    password: e.text('PASSWORD', '123456'),
    javaPath: e.text('JAVA', ''),
  }),
  setup: [
    `if (existsDatabase("${DB}")) dropDatabase("${DB}");
     db = database("${DB}", VALUE, 2026.01.01..2026.01.03);
     t = table(
       [9007199254740993, 2, 3] as id,
       2026.01.01 2026.01.02 2026.01.03 as date,
       symbol(["AAPL", "MSFT", "AAPL"]) as sym,
       [2026.01.01T09:30:00.123, 2026.01.02T10:00:00.000, 2026.01.03T15:59:59.999] as ts,
       [189.5, 410.25, NULL] as price,
       decimal64(["1.50", "2.25", "3.00"], 2) as fee,
       [true, false, true] as filled);
     orders = db.createPartitionedTable(t, "orders", "date");
     orders.append!(t);
     1`,
    `try { undef("${SHARED}", SHARED) } catch (ex) {};
     share table(09:30:00.000 09:30:01.000 as time, ["AAPL", "MSFT"] as sym, 189.5 410.25 as price) as ${SHARED};
     1`,
  ],
  checkSql: `select id, date, sym, ts, price, fee, filled from loadTable("${DB}", "orders") order by date`,
  expect: (rows, result) => {
    assert.equal(rows.length, 3);
    assert.deepEqual(result.fields.map((f) => f.name), ['id', 'date', 'sym', 'ts', 'price', 'fee', 'filled']);
    assert.deepEqual(result.fields.map((f) => f.type), ['LONG', 'DATE', 'SYMBOL', 'TIMESTAMP', 'DOUBLE', 'DECIMAL64', 'BOOL']);
    assert.deepEqual(rows[0], {
      id: '9007199254740993',
      date: '2026-01-01',
      sym: 'AAPL',
      ts: '2026-01-01 09:30:00.123',
      price: 189.5,
      fee: '1.50',
      filled: true,
    });
    assert.equal(rows[1].id, 2);
    assert.equal(rows[2].price, null);
  },
  notebookSql: `select sym, count(*) as n, sum(price) as total from loadTable("${DB}", "orders") group by sym order by sym`,
  expectNotebook: (rows) => {
    assert.deepEqual(rows, [
      { sym: 'AAPL', n: 2, total: 189.5 },
      { sym: 'MSFT', n: 1, total: 410.25 },
    ]);
  },
  badSql: 'select * from loadTable("dfs://studio_live", "no_such_table")',
  table: { schema: DB, name: 'orders' },
  dbt: false,
  extra: ({ it, def, conn, run, notebook }) => {
    it('the Data tree has the DFS table with its columns in order, and the shared table', async () => {
      const { tables } = await def.extractSchema(conn);
      const orders = tables.find((t) => t.schema === DB && t.name === 'orders');
      assert.deepEqual(orders.columns.map((c) => [c.name, c.typeName]), [
        ['id', 'LONG'],
        ['date', 'DATE'],
        ['sym', 'SYMBOL'],
        ['ts', 'TIMESTAMP'],
        ['price', 'DOUBLE'],
        ['fee', 'DECIMAL64(2)'],
        ['filled', 'BOOL'],
      ]);
      const ticks = tables.find((t) => t.schema === '(shared)' && t.name === SHARED);
      assert.deepEqual(ticks.columns.map((c) => c.name), ['time', 'sym', 'price']);
    });

    it("the Data tree menu's SQL runs: select rows, count rows, distinct and count by a keyword column", async () => {
      const select = await run(`SELECT *\nFROM "${DB}".orders\nLIMIT 100;`);
      assert.equal(select.success, true, select.error);
      assert.equal(select.data.length, 3);
      const count = await run(`SELECT COUNT(*) AS total_rows\nFROM "${DB}".orders;`);
      assert.equal(count.success, true, count.error);
      assert.deepEqual(count.data, [{ total_rows: 3 }]);
      const distinct = await run(`SELECT DISTINCT "date"\nFROM "${DB}".orders\nLIMIT 100;`);
      assert.equal(distinct.success, true, distinct.error);
      assert.equal(distinct.data.length, 3);
      const byValue = await run(`SELECT\n  sym,\n  COUNT(*) AS total_rows\nFROM "${DB}".orders\nGROUP BY sym\nORDER BY total_rows DESC;`);
      assert.equal(byValue.success, true, byValue.error);
      assert.deepEqual(byValue.data[0], { sym: 'AAPL', total_rows: 2 });
      const shared = await run(`SELECT *\nFROM "(shared)".${SHARED}\nLIMIT 100;`);
      assert.equal(shared.success, true, shared.error);
      assert.deepEqual(shared.data.map((r) => r.time), ['09:30:00.000', '09:30:01.000']);
    });

    it('script values: a vector, a pair, a dictionary, a matrix, a tuple, nothing', async () => {
      const vector = await run('1..3');
      assert.deepEqual(vector.data, [{ value: 1 }, { value: 2 }, { value: 3 }]);
      assert.deepEqual((await run('2026.01M 2026.02M')).data, [{ value: '2026-01' }, { value: '2026-02' }]);
      assert.deepEqual((await run('1:3')).data, [{ value: 1 }, { value: 3 }]);
      const dictionary = await run('dict(`a`b, 1 2)');
      assert.deepEqual(dictionary.fields.map((f) => f.name), ['key', 'value']);
      assert.equal(dictionary.data.length, 2);
      assert.deepEqual((await run('matrix(1 2, 3 4)')).data, [{ '#0': 1, '#1': 3 }, { '#0': 2, '#1': 4 }]);
      assert.deepEqual((await run('(1, "a", 2.5, 1..2)')).data, [{ value: 1 }, { value: 'a' }, { value: 2.5 }, { value: '[1,2]' }]);
      assert.deepEqual(await run('x = 1'), { success: true, data: [], fields: [], rowCount: 0 });
      // Several statements: the last one's value.
      assert.deepEqual((await run('x = 20; y = 22\nx + y')).data, [{ value: 42 }]);
    });

    it('the notebook cap and the row limit apply to any value', async () => {
      const capped = await run(notebook('table(1..20000 as n)', 5));
      assert.deepEqual(capped.data.map((r) => r.n), [1, 2, 3, 4, 5]);
      const vector = await run(notebook('1..100', 3));
      assert.equal(vector.data.length, 3);
      const big = await run('table(1..25000 as n)');
      assert.equal(big.data.length, 10000);
    });

    it('an upper-case COUNT in typed SQL gets the hint, without the echo of the script', async () => {
      const upper = await run(`select COUNT(id) from loadTable("${DB}", "orders")`);
      assert.equal(upper.success, false);
      assert.match(upper.error, /^Syntax Error: \[line #1\] Can't recognize function COUNT\n/);
      assert.match(upper.error, /case-sensitive and lower case/);
      assert.doesNotMatch(upper.error, /script:/);
    });

    it('Stop cancels the job on the server and answers at once', async () => {
      let cancel = null;
      const started = Date.now();
      const running = def.query(conn, SLOW, { onCancelable: (fn) => (cancel = fn) });
      await new Promise((resolve) => setTimeout(resolve, 2000));
      assert.equal(typeof cancel, 'function');
      await cancel();
      assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
      assert.ok(Date.now() - started < 6000, 'took too long');
      // The server has no job of that loop left.
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const jobs = await run('select * from getConsoleJobs() where desc like "%s += i%"');
      assert.equal(jobs.success, true, jobs.error);
      assert.equal(jobs.data.length, 0, JSON.stringify(jobs.data));
    });

    it('the query timeout cancels a long job', async () => {
      const started = Date.now();
      const result = await def.query({ ...conn, queryTimeout: 2 }, SLOW, {});
      assert.deepEqual(result, { success: false, error: 'Query timeout: the job ran longer than 2 s and was cancelled on the server' });
      assert.ok(Date.now() - started < 10000, 'took too long');
    });

    it('a wrong password and a closed port say so', async () => {
      await assert.rejects(def.test({ ...conn, password: `${conn.password}-wrong` }), /user name or password is incorrect/);
      await assert.rejects(def.test({ ...conn, port: 1 }), /Could not connect to DolphinDB at .*:1 /);
    });
  },
  teardown: [`if (existsDatabase("${DB}")) dropDatabase("${DB}"); 1`, `try { undef("${SHARED}", SHARED) } catch (ex) {}; 1`],
});
