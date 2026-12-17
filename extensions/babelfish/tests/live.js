// Live tests against a real Babelfish server (the community Docker image
// `jonathanpotts/babelfishpg`, started with `-m multi-db`, or Babelfish on
// Aurora). Not part of `npm test`: run `npm run test:live` at the repository
// root. Skipped unless BABELFISH_HOST is set and the TDS port answers.
//
// BABELFISH_PORT is the TDS port, BABELFISH_PG_PORT the PostgreSQL port.
// The check database (BABELFISH_DATABASE, studio_live) is made if missing:
// that needs multi-db mode, or a single-db server with no user database yet.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const database = process.env.BABELFISH_DATABASE || 'studio_live';
const mode = process.env.BABELFISH_MIGRATION_MODE || 'multi-db';
const pgSchema = mode === 'multi-db' ? `${database}_dbo` : 'dbo';
const inDb = (sql) => `USE ${database};\n${sql}`;

suite({
  name: 'Babelfish',
  prefix: 'BABELFISH',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'babelfish',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 1433),
    pgPort: e.number('PG_PORT', 5432),
    username: e.text('USER', 'babelfish_user'),
    password: e.text('PASSWORD', ''),
    database,
    schema: 'dbo',
    pgDatabase: e.text('PG_DATABASE', 'babelfish_db'),
    migrationMode: mode,
    language: 'tsql',
  }),
  // The check database may not exist yet: set up from master.
  setupConn: (conn) => ({ ...conn, database: 'master' }),
  setup: [
    `IF DB_ID('${database}') IS NULL CREATE DATABASE ${database}`,
    inDb("IF OBJECT_ID('dbo.live_totals') IS NOT NULL DROP VIEW dbo.live_totals"),
    inDb("IF OBJECT_ID('dbo.live_orders') IS NOT NULL DROP TABLE dbo.live_orders"),
    inDb(
      'CREATE TABLE dbo.live_orders (id BIGINT PRIMARY KEY, customer NVARCHAR(40) NOT NULL, amount DECIMAL(10,2), ordered DATE)',
    ),
    inDb(
      "INSERT INTO dbo.live_orders VALUES (1, N'ada', 12.50, '2026-01-02'), (9007199254740993, N'linus', 7.25, '2026-02-03')",
    ),
    // CREATE VIEW must start its batch, hence EXEC.
    inDb("EXEC('CREATE VIEW dbo.live_totals AS SELECT customer, SUM(amount) AS total FROM dbo.live_orders GROUP BY customer')"),
  ],
  // T-SQL on the TDS port; bigint comes back as text, so it stays exact.
  checkSql: 'SELECT TOP (10) id, customer, amount, ordered FROM dbo.live_orders ORDER BY customer',
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['id', 'customer', 'amount', 'ordered']);
    assert.equal(rows[0].customer, 'ada');
    assert.equal(Number(rows[0].amount), 12.5);
    assert.equal(String(rows[1].id), '9007199254740993');
  },
  notebookSql: 'SELECT customer, total FROM dbo.live_totals ORDER BY total DESC',
  expectNotebook: (rows) => {
    assert.deepEqual(rows.map((row) => row.customer), ['ada', 'linus']);
  },
  table: { schema: 'dbo', name: 'live_orders' },
  pickers: [
    {
      channel: 'babelfish:list-databases',
      expect: (items) => {
        assert.ok(hasItem(items, database), JSON.stringify(items));
        assert.ok(!hasItem(items, 'tempdb'), 'tempdb listed');
      },
    },
    {
      channel: 'babelfish:list-schemas',
      expect: (items) => {
        const dbo = items.find((item) => item.name === 'dbo');
        assert.ok(dbo, JSON.stringify(items));
        assert.equal(dbo.pgSchema, pgSchema);
        assert.ok(!hasItem(items, 'sys'), 'sys listed');
      },
    },
  ],
  extra: ({ it, def, conn, ext }) => {
    it('Check server reads the Babelfish version and migration mode, and the PostgreSQL port', async () => {
      const answer = await ext.invoke('babelfish:server-info', conn);
      assert.equal(answer.ok, true, answer.error);
      assert.equal(answer.tds.ok, true, answer.tds.error);
      assert.match(String(answer.tds.babelfishVersion), /^\d+\.\d+/);
      assert.equal(answer.tds.migrationMode, mode);
      assert.equal(answer.postgres.ok, true, answer.postgres.error);
      assert.equal(answer.postgres.schema, pgSchema);
      assert.equal(answer.postgres.schemaExists, true);
    });

    it('the same table answers in PostgreSQL on the PostgreSQL port, in its mapped schema', async () => {
      const result = await def.query(
        conn,
        `-- babelfish: postgres\nSELECT id, customer, amount, ordered, current_schema() AS here FROM live_orders ORDER BY customer`,
        {},
      );
      assert.equal(result.success, true, result.error);
      assert.equal(result.data[0].here, pgSchema);
      assert.equal(result.data[0].amount, '12.50');
      assert.equal(result.data[0].ordered, '2026-01-02');
      assert.equal(result.data[1].id, '9007199254740993');
      const cell = await def.query(
        conn,
        'SELECT * FROM (\n-- babelfish: postgres\nSELECT customer FROM live_orders ORDER BY customer DESC\n) AS rs_result LIMIT 1',
        {},
      );
      assert.equal(cell.success, true, cell.error);
      assert.deepEqual(cell.data, [{ customer: 'linus' }]);
    });

    it('T-SQL that Babelfish does not support fails with a hint', async () => {
      const merge = await def.query(
        conn,
        'MERGE dbo.live_orders AS t USING (SELECT 1 AS id) AS s ON t.id = s.id WHEN MATCHED THEN UPDATE SET amount = amount;',
        {},
      );
      assert.equal(merge.success, false);
      assert.match(merge.error, /'MERGE' is not currently supported in Babelfish\nHINT: Babelfish does not support MERGE\./);
      const parse = await def.query(conn, "SELECT PARSE('1' AS int) AS n", {});
      assert.match(parse.error, /HINT: .*CAST, CONVERT or TRY_CONVERT/);
      const index = await def.query(conn, 'CREATE CLUSTERED COLUMNSTORE INDEX cci ON dbo.live_orders', {});
      assert.match(index.error, /sp_babelfish_configure 'escape_hatch_index_columnstore', 'ignore'/);
    });

    it('a table made on the PostgreSQL port shows in the Data tree, marked, and answers in T-SQL', async () => {
      const made = await def.query(
        conn,
        `-- babelfish: postgres\nDROP TABLE IF EXISTS live_pg_made; CREATE TABLE live_pg_made (id int PRIMARY KEY, note text)`,
        {},
      );
      assert.equal(made.success, true, made.error);
      const { tables } = await def.extractSchema(conn);
      const orders = tables.find((t) => t.schema === 'dbo' && t.name === 'live_orders');
      assert.deepEqual(orders.columns[0].columnProperties, [{ key: 'postgres_schema', value: pgSchema }]);
      assert.equal(orders.columns[0].primaryKey, true);
      assert.equal(tables.find((t) => t.name === 'live_totals').type, 'VIEW');
      const pgMade = tables.find((t) => t.schema === 'dbo' && t.name === 'live_pg_made');
      assert.ok(pgMade, tables.map((t) => `${t.schema}.${t.name}`).join(', '));
      assert.ok(pgMade.columns[0].columnProperties.some((p) => p.key === 'tsql_catalog'), JSON.stringify(pgMade.columns[0]));
      assert.ok(!tables.some((t) => t.name === 'sysdatabases'), 'Babelfish views are shown');
      const read = await def.query(conn, 'SELECT COUNT(*) AS n FROM dbo.live_pg_made', {});
      assert.equal(read.success, true, read.error);
      assert.equal(read.data[0].n, 0);
    });

    const stops = (label, sql) =>
      it(`Stop ends a running ${label}, and the session goes on`, async () => {
        let cancel = null;
        const started = Date.now();
        const running = def.query(conn, sql, { onCancelable: (fn) => (cancel = fn) });
        await new Promise((resolve) => setTimeout(resolve, 2000));
        assert.equal(typeof cancel, 'function');
        await cancel();
        assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
        assert.ok(Date.now() - started < 10000, `took ${Date.now() - started} ms`);
        // Nothing of it goes on in the server.
        const left = await def.query(
          conn,
          "-- babelfish: postgres\nSELECT count(*) AS n FROM pg_stat_activity WHERE state = 'active' AND pid <> pg_backend_pid() AND (query LIKE '%pg_sleep(30)%' OR query LIKE '%all_columns c%')",
          {},
        );
        assert.equal(left.data[0].n, '0');
        assert.equal((await def.query(conn, 'SELECT 1 AS one', {})).data[0].one, 1);
      });
    stops('T-SQL statement (pg_cancel_backend of its @@SPID)', 'SELECT 1 AS ok FROM (SELECT pg_sleep(30) AS s) AS t');
    stops(
      'CPU-bound T-SQL statement',
      'SELECT COUNT_BIG(*) AS n FROM sys.all_columns a CROSS JOIN sys.all_columns b CROSS JOIN sys.all_columns c',
    );
    stops('PostgreSQL statement', '-- babelfish: postgres\nSELECT pg_sleep(30)');
  },
  teardown: [
    '-- babelfish: postgres\nDROP TABLE IF EXISTS live_pg_made',
    "IF OBJECT_ID('dbo.live_totals') IS NOT NULL DROP VIEW dbo.live_totals",
    "IF OBJECT_ID('dbo.live_orders') IS NOT NULL DROP TABLE dbo.live_orders",
  ],
});
