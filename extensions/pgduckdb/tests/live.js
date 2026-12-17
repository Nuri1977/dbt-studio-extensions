// Live tests against a real PostgreSQL with pg_duckdb (the
// `pgduckdb/pgduckdb` Docker image, or any server that loads pg_duckdb;
// PGDUCKDB_SSLMODE=require for a server over the internet). Not part of
// `npm test`: run `npm run test:live` at the repository root. Skipped unless
// PGDUCKDB_HOST is set and the server answers.
//
// The user must be a superuser (as `postgres` in the Docker image): the
// setup writes its check files on the server with COPY ... TO, and DuckDB
// runs only for superusers unless duckdb.postgres_role is set.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const schema = process.env.PGDUCKDB_SCHEMA || 'studio_live';
// Files on the server (inside its container), written by the setup.
const dir = process.env.PGDUCKDB_FILES || '/tmp';
const parquet = `${dir}/studio_live_delays.parquet`;
const csv = `${dir}/studio_live_delays.csv`;

suite({
  name: 'pg_duckdb',
  prefix: 'PGDUCKDB',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'pgduckdb',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 5432),
    username: e.text('USER', 'postgres'),
    password: e.text('PASSWORD', ''),
    database: e.text('DATABASE', 'postgres'),
    schema,
    sslmode: e.text('SSLMODE', 'disable'),
  }),
  // The schema does not exist yet on a new server.
  setupConn: (conn) => ({ ...conn, schema: 'public' }),
  setup: [
    `CREATE SCHEMA IF NOT EXISTS ${schema}`,
    'CREATE EXTENSION IF NOT EXISTS pg_duckdb',
    `DROP VIEW IF EXISTS ${schema}.live_totals`,
    `DROP VIEW IF EXISTS ${schema}.live_delays`,
    `DROP VIEW IF EXISTS ${schema}.live_delays_raw`,
    `DROP TABLE IF EXISTS ${schema}.live_orders`,
    `DROP TABLE IF EXISTS ${schema}.live_shapes`,
    `CREATE TABLE ${schema}.live_orders (id BIGINT PRIMARY KEY, customer TEXT, amount NUMERIC(10,2), ordered DATE, at TIMESTAMPTZ)`,
    `INSERT INTO ${schema}.live_orders VALUES (1, 'ada', 12.50, '2026-01-02', '2026-01-02 10:00:00+00'), (9007199254740993, 'linus', 7.25, '2026-02-03', '2026-02-03 11:30:00+00')`,
    `CREATE VIEW ${schema}.live_totals AS SELECT customer, sum(amount) AS total FROM ${schema}.live_orders GROUP BY customer`,
    // A table with a type DuckDB cannot read.
    `CREATE TABLE ${schema}.live_shapes (id INT, p POINT)`,
    `INSERT INTO ${schema}.live_shapes VALUES (1, point(1, 2))`,
    // Parquet and CSV files written by DuckDB on the server.
    `COPY (SELECT * FROM duckdb.query($$ SELECT * FROM (VALUES (1, 'AA', 12), (2, 'DL', -3), (3, 'UA', 45), (4, 'AA', 0)) t(id, airline, dep_delay) $$)) TO '${parquet}'`,
    `COPY (SELECT * FROM duckdb.query($$ SELECT * FROM (VALUES (1, 'AA', 12), (2, 'DL', -3)) t(id, airline, dep_delay) $$)) TO '${csv}' (FORMAT csv, HEADER)`,
    // A view over a file with typed columns, and one with SELECT * (a duckdb.row column).
    `CREATE VIEW ${schema}.live_delays AS SELECT r['id']::int AS id, r['airline']::text AS airline, r['dep_delay']::int AS dep_delay FROM read_parquet('${parquet}') r`,
    `CREATE VIEW ${schema}.live_delays_raw AS SELECT * FROM read_parquet('${parquet}')`,
  ],
  // Unqualified: the schema is the connection's search path.
  checkSql: 'SELECT id, customer, amount, ordered, at FROM live_orders ORDER BY customer',
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['id', 'customer', 'amount', 'ordered', 'at']);
    assert.equal(rows[0].customer, 'ada');
    assert.equal(rows[0].amount, '12.50');
    assert.equal(String(rows[1].id), '9007199254740993');
  },
  notebookSql: 'SELECT customer, total FROM live_totals ORDER BY total DESC',
  expectNotebook: (rows) => {
    assert.deepEqual(rows.map((row) => row.customer), ['ada', 'linus']);
  },
  table: { schema, name: 'live_orders' },
  pickers: [
    {
      channel: 'pgduckdb:list-schemas',
      expect: (items) => {
        assert.ok(hasItem(items, schema), JSON.stringify(items));
        ['duckdb', 'pg_catalog', 'information_schema'].forEach((name) =>
          assert.ok(!hasItem(items, name), `${name} listed: ${JSON.stringify(items)}`),
        );
        assert.ok(!items.some((item) => /^pg_temp/.test(item)), JSON.stringify(items));
      },
    },
  ],
  extra: ({ it, def, conn, ext }) => {
    const forced = { ...conn, forceExecution: true };

    it('Check pg_duckdb reports the versions and that this user may run DuckDB', async () => {
      const answer = await ext.invoke('pgduckdb:check', conn);
      assert.equal(answer.ok, true, answer.error);
      assert.match(answer.info.pgDuckdb, /^\d+\.\d+/);
      assert.equal(answer.info.loaded, true);
      assert.equal(answer.info.canRunDuckdb, true);
      assert.match(answer.info.duckdbVersion, /^v\d+\.\d+/);
      assert.equal(answer.info.forceExecution, false);
      assert.match(answer.text, /^pg_duckdb \d+\.\d+\.\d+ \(DuckDB v[\d.]+\) on PostgreSQL /);
      const withDuckdb = await ext.invoke('pgduckdb:check', forced);
      assert.equal(withDuckdb.info.forceExecution, true);
    });

    it('reads Parquet and CSV files on the server', async () => {
      const typed = await def.query(conn, 'SELECT id, airline, dep_delay FROM live_delays ORDER BY id', {});
      assert.equal(typed.success, true, typed.error);
      assert.deepEqual(typed.data, [
        { id: 1, airline: 'AA', dep_delay: 12 },
        { id: 2, airline: 'DL', dep_delay: -3 },
        { id: 3, airline: 'UA', dep_delay: 45 },
        { id: 4, airline: 'AA', dep_delay: 0 },
      ]);
      // SELECT * from a file needs an alias to sort: ORDER BY r['id'].
      const unsorted = await def.query(conn, `SELECT * FROM read_csv('${csv}') ORDER BY 1`, {});
      assert.match(unsorted.error, /ordering operator for type duckdb\."row"[\s\S]*ORDER BY r\['id'\]/);
      const star = await def.query(conn, `SELECT * FROM read_csv('${csv}') r ORDER BY r['id']`, {});
      assert.equal(star.success, true, star.error);
      assert.deepEqual(star.fields.map((f) => f.name), ['id', 'airline', 'dep_delay']);
      assert.deepEqual(star.data.map((row) => [String(row.id), row.airline]), [['1', 'AA'], ['2', 'DL']]);
      const grouped = await def.query(
        conn,
        `SELECT r['airline']::text AS airline, avg(r['dep_delay']::int) AS avg_delay FROM read_parquet('${parquet}') r GROUP BY 1 ORDER BY 1`,
        {},
      );
      assert.equal(grouped.success, true, grouped.error);
      assert.deepEqual(grouped.data.map((row) => [row.airline, Number(row.avg_delay)]), [['AA', 6], ['DL', -3], ['UA', 45]]);
    });

    it('"Run queries with DuckDB" runs queries on Postgres tables in DuckDB', async () => {
      const setting = await def.query(forced, 'SHOW duckdb.force_execution', {});
      assert.deepEqual(setting.data, [{ 'duckdb.force_execution': 'on' }]);
      const plan = await def.query(forced, 'EXPLAIN SELECT customer, count(*) FROM live_orders GROUP BY 1', {});
      assert.match(JSON.stringify(plan.data), /DuckDBScan/);
      const plain = await def.query(conn, 'EXPLAIN SELECT customer, count(*) FROM live_orders GROUP BY 1', {});
      assert.doesNotMatch(JSON.stringify(plain.data), /DuckDBScan/);
      // Values that went through DuckDB keep their Postgres text.
      const rows = await def.query(forced, 'SELECT id, amount, ordered, at, amount * 2 AS twice FROM live_orders ORDER BY id', {});
      assert.equal(rows.success, true, rows.error);
      assert.equal(rows.data[1].id, '9007199254740993');
      assert.equal(rows.data[0].amount, '12.50');
      assert.equal(rows.data[0].ordered, '2026-01-02');
      assert.match(rows.data[0].at, /^2026-01-02 10:00:00\+00/);
      assert.equal(rows.data[0].twice, '25.00');
      // A type DuckDB cannot read: the query falls back to Postgres.
      const shapes = await def.query(forced, 'SELECT id, p FROM live_shapes', {});
      assert.equal(shapes.success, true, shapes.error);
      assert.deepEqual(shapes.data, [{ id: 1, p: JSON.stringify({ x: 1, y: 2 }) }]);
    });

    it('DuckDB values come back right: HUGEINT, lists, structs, maps, intervals, timestamps', async () => {
      const result = await def.query(
        conn,
        `SELECT * FROM duckdb.query($$ SELECT 170141183460469231731687303715884105727::HUGEINT AS h, 18446744073709551615::UBIGINT AS ub,
           9007199254740993::BIGINT AS b, 1.500::DECIMAL(20,3) AS d, [1, 2, 3] AS l, ['a', 'b'] AS ls, [[1, 2], [3, 4]] AS ll,
           {'a': 1, 'b': 'x'} AS s, MAP {'k': 1} AS m, INTERVAL 2 DAYS AS iv, TIMESTAMP '2026-01-01 10:00:00.123456' AS ts,
           DATE '2026-01-01' AS dt, '{"x": 1}'::JSON AS j, 'abc'::BLOB AS bl, 3::UTINYINT AS ut $$)`,
        {},
      );
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data[0], {
        h: '170141183460469231731687303715884105727',
        ub: '18446744073709551615',
        b: '9007199254740993',
        d: '1.500',
        l: '[1,2,3]',
        ls: '["a","b"]',
        ll: '[[1,2],[3,4]]',
        s: "{'a': 1, 'b': x}",
        m: '{k=1}',
        iv: '2 days',
        ts: '2026-01-01 10:00:00.123456',
        dt: '2026-01-01',
        j: '{"x":1}',
        bl: '\\x616263',
        ut: 3,
      });
    });

    it('a temporary DuckDB table shows in the Data tree under pg_temp, marked as DuckDB', async () => {
      const made = await def.query(
        conn,
        'CREATE TEMP TABLE live_stats USING duckdb AS SELECT customer, count(*)::bigint AS n FROM live_orders GROUP BY 1',
        {},
      );
      assert.equal(made.success, true, made.error);
      const read = await def.query(conn, 'SELECT customer, n FROM pg_temp.live_stats ORDER BY customer', {});
      assert.deepEqual(read.data, [{ customer: 'ada', n: '1' }, { customer: 'linus', n: '1' }]);
      const { tables } = await def.extractSchema(conn);
      const find = (s, name) => tables.find((t) => t.schema === s && t.name === name);
      const stats = find('pg_temp', 'live_stats');
      assert.ok(stats, `live_stats not shown: ${tables.map((t) => `${t.schema}.${t.name}`).join(', ')}`);
      assert.deepEqual(stats.columns.map((c) => c.columnProperties), [
        [{ key: 'storage', value: 'duckdb (temporary, this session)' }],
        [{ key: 'storage', value: 'duckdb (temporary, this session)' }],
      ]);
      assert.deepEqual(find(schema, 'live_orders').columns[0].columnProperties, []);
      // The file views: typed columns, and a duckdb.row column for SELECT *.
      assert.deepEqual(find(schema, 'live_delays').columns.map((c) => c.typeName), ['integer', 'text', 'integer']);
      const raw = find(schema, 'live_delays_raw');
      assert.equal(raw.type, 'VIEW');
      assert.equal(raw.columns[0].typeName, 'duckdb.row');
      assert.match(raw.columns[0].columnProperties[0].value, /r\['name'\]/);
      // pg_duckdb's own schema and tables are not shown.
      assert.ok(!tables.some((t) => t.schema === 'duckdb'), 'the duckdb schema is shown');
      await def.query(conn, 'DROP TABLE pg_temp.live_stats', {});
    });

    it('common pg_duckdb failures come back with a line on what to do', async () => {
      const notTemp = await def.query(conn, 'CREATE TABLE live_duck USING duckdb AS SELECT 1 AS a', {});
      assert.equal(notTemp.success, false);
      assert.match(notTemp.error, /Only TEMP tables are supported[\s\S]*CREATE TEMP TABLE <name> USING duckdb/);
      const noFile = await def.query(conn, `SELECT * FROM read_csv('${dir}/studio_live_missing.csv')`, {});
      assert.equal(noFile.success, false);
      assert.match(noFile.error, /No files found[\s\S]*read by the database server, not by this computer/);
      const unresolved = await def.query(
        conn,
        `CREATE TEMP TABLE live_t (id int); INSERT INTO live_t SELECT r['id'] FROM read_parquet('${parquet}') r`,
        {},
      );
      assert.equal(unresolved.success, false);
      assert.match(unresolved.error, /duckdb\.unresolved_type[\s\S]*r\['id'\]::int/);
      const alias = await def.query(conn, `SELECT r.airline FROM read_parquet('${parquet}') r`, {});
      assert.match(alias.error, /HINT: If you use DuckDB functions like read_parquet, you need to use the r\['colname'\] syntax/);
      const ragged = await def.query(conn, 'SELECT * FROM duckdb.query($$ SELECT [[1, 2], [3]] AS l $$)', {});
      assert.match(ragged.error, /Expected 2 values in list[\s\S]*rectangular/);
      const modify = await def.query(
        conn,
        `UPDATE live_orders SET amount = amount WHERE id IN (SELECT r['id']::bigint FROM read_parquet('${parquet}') r)`,
        {},
      );
      assert.match(modify.error, /does not support modif\w*ing Postgres tables[\s\S]*CREATE TABLE <name> AS SELECT/);
      // The connection keeps working.
      assert.equal((await def.query(conn, 'SELECT 1 AS one', {})).success, true);
    });

    it('Stop ends a long DuckDB query', async () => {
      let cancel = null;
      const started = Date.now();
      const running = def.query(
        forced,
        'SELECT count(*) FROM duckdb.query($$ SELECT * FROM range(100000000000) a, range(10) b WHERE a.range % 7 = b.range $$)',
        { onCancelable: (fn) => (cancel = fn) },
      );
      await new Promise((resolve) => setTimeout(resolve, 2000));
      assert.equal(typeof cancel, 'function');
      await cancel();
      assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
      assert.ok(Date.now() - started < 15000, 'took too long');
      assert.equal((await def.query(forced, 'SELECT 1 AS one')).success, true);
    });

    it('Stop ends a running Postgres statement', async () => {
      let cancel = null;
      const running = def.query(conn, 'SELECT pg_sleep(20)', { onCancelable: (fn) => (cancel = fn) });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await cancel();
      assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
    });
  },
  teardown: [
    `DROP VIEW IF EXISTS ${schema}.live_totals`,
    `DROP VIEW IF EXISTS ${schema}.live_delays`,
    `DROP VIEW IF EXISTS ${schema}.live_delays_raw`,
    `DROP TABLE IF EXISTS ${schema}.live_orders`,
    `DROP TABLE IF EXISTS ${schema}.live_shapes`,
  ],
});
