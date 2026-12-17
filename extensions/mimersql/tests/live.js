// Live tests against a real Mimer SQL server (see scripts/live/compose.yml,
// profile mimersql: the official mimersql/mimersql_v11.0 image). They run the
// real helper, so a Java 11+ must be on PATH or in JAVA_HOME (or
// MIMERSQL_JAVA), and the Mimer JDBC driver jar the user downloaded must be
// named by MIMERSQL_DRIVER_JAR (it is not in the extension). Not part of
// `npm test`: run `npm run test:live` at the repository root. Skipped unless
// MIMERSQL_HOST is set and the server answers.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem, notebook } = require('../../../scripts/live/harness.cjs');

const schema = process.env.MIMERSQL_SCHEMA || 'studio_live';
const bank = `${schema}_bank`;

// Mimer SQL has no sleep function: Stop and the query timeout are checked
// with a count over a cross join of the catalog (minutes of work).
const SLOW_SQL =
  'SELECT COUNT(*) AS n FROM information_schema.columns a, information_schema.columns b, information_schema.columns c';

suite({
  name: 'Mimer SQL',
  prefix: 'MIMERSQL',
  dir: path.join(__dirname, '..'),
  needs: ['DRIVER_JAR'],
  conn: (e) => ({
    type: 'mimersql',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 1360),
    username: e.text('USER', 'SYSADM'),
    password: e.text('PASSWORD', ''),
    database: e.text('DATABASE', 'mimerdb'),
    schema,
    driverJar: e.text('DRIVER_JAR', ''),
    javaPath: e.text('JAVA', ''),
  }),
  // The schema does not exist yet.
  setupConn: (conn) => ({ ...conn, schema: '' }),
  // Mimer has no DROP ... IF EXISTS: a drop of something missing fails.
  ignoreSetupErrors: true,
  setup: [
    `DROP SCHEMA ${schema} CASCADE`,
    `DROP DATABANK ${bank} CASCADE`,
    `CREATE DATABANK ${bank}`,
    `CREATE SCHEMA ${schema}`,
    `CREATE TABLE ${schema}.live_orders (id BIGINT NOT NULL PRIMARY KEY, customer VARCHAR(40), amount DECIMAL(10,2), ordered DATE, note CLOB(1000), paid BOOLEAN) IN ${bank}`,
    `INSERT INTO ${schema}.live_orders VALUES (1, 'ada', 12.50, DATE '2026-01-02', 'first; with a semicolon', TRUE);
     INSERT INTO ${schema}.live_orders VALUES (9007199254740993, 'linus', 7.25, DATE '2026-02-03', NULL, FALSE)`,
    `CREATE VIEW ${schema}.live_totals AS SELECT customer, SUM(amount) AS total FROM ${schema}.live_orders GROUP BY customer`,
    `CREATE TABLE ${schema}.live_lines (line INTEGER NOT NULL PRIMARY KEY, order_id BIGINT REFERENCES ${schema}.live_orders(id), item NVARCHAR(20), code VARBINARY(4), tag BUILTIN.UUID, made TIMESTAMP(3)) IN ${bank}`,
    `INSERT INTO ${schema}.live_lines VALUES (1, 1, N'pen', X'CAFE', BUILTIN.UUID_FROM_TEXT('8e6f1c1e-5a0e-4c1b-9a43-3a5cbb2c0d11'), TIMESTAMP '2026-03-04 05:06:07.891');
     INSERT INTO ${schema}.live_lines VALUES (2, 1, N'ink', NULL, NULL, NULL);
     INSERT INTO ${schema}.live_lines VALUES (3, 9007199254740993, N'p\u00e5d', NULL, NULL, NULL)`,
  ],
  // Unqualified: the connection's schema is set with SET SCHEMA.
  checkSql: 'SELECT id, customer, amount, ordered FROM live_orders ORDER BY customer',
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['id', 'customer', 'amount', 'ordered']);
    assert.equal(rows[0].customer, 'ada');
    assert.equal(rows[0].amount, '12.50');
    assert.equal(rows[0].ordered, '2026-01-02');
    assert.equal(rows[0].id, 1);
    assert.equal(String(rows[1].id), '9007199254740993');
  },
  notebookSql: 'SELECT customer, total FROM live_totals ORDER BY total DESC',
  expectNotebook: (rows) => {
    assert.deepEqual(rows.map((row) => row.customer), ['ada', 'linus']);
  },
  badSql: 'SELECT * FROM studio_live_no_such_table_x',
  table: { schema, name: 'live_orders' },
  pickers: [
    {
      channel: 'mimersql:list-schemas',
      expect: (items) => {
        assert.ok(hasItem(items, schema), JSON.stringify(items));
        assert.ok(hasItem(items, 'SYSADM'), JSON.stringify(items));
        ['SYSTEM', 'INFORMATION_SCHEMA', 'MIMER', 'ODBC', 'BUILTIN'].forEach((name) => assert.ok(!hasItem(items, name), `${name} listed: ${JSON.stringify(items)}`));
      },
    },
  ],
  dbt: false,
  extra: ({ it, def, conn }) => {
    it('the user and a WITH query answer (SYSTEM.ONEROW)', async () => {
      const result = await def.query(conn, 'WITH x AS (SELECT CURRENT_USER AS who FROM SYSTEM.ONEROW) SELECT who FROM x', {});
      assert.equal(result.success, true, result.error);
      assert.equal(String(result.data[0].who).trim().toUpperCase(), String(conn.username).toUpperCase());
    });

    it('the Data tree has keys, a foreign key, Mimer types and a view, and no system schema', async () => {
      const { tables } = await def.extractSchema(conn);
      const find = (s, name) => tables.find((t) => t.schema.toLowerCase() === s.toLowerCase() && t.name === name);
      const orders = find(schema, 'live_orders');
      assert.deepEqual(orders.columns.map((c) => c.typeName), ['BIGINT', 'CHARACTER VARYING(40)', 'DECIMAL(10,2)', 'DATE', 'CLOB(1000)', 'BOOLEAN']);
      assert.equal(orders.columns[0].primaryKey, true);
      assert.equal(orders.columns[0].nullable, false);
      const lines = find(schema, 'live_lines');
      const column = (name) => lines.columns.find((c) => c.name === name);
      assert.equal(column('line').primaryKey, true);
      assert.equal(column('code').typeName, 'BINARY VARYING(4)');
      assert.equal(column('item').typeName, 'NATIONAL CHARACTER VARYING(20)');
      assert.equal(column('tag').typeName, 'BUILTIN.UUID');
      assert.equal(column('made').typeName, 'TIMESTAMP(3)');
      assert.deepEqual(
        column('order_id').foreignKeys.map((k) => [k.schema.toLowerCase(), k.tableName, k.columnName]),
        [[schema.toLowerCase(), 'live_orders', 'id']],
      );
      assert.equal(find(schema, 'live_totals').type, 'VIEW');
      assert.ok(!tables.some((t) => /^(SYSTEM|INFORMATION_SCHEMA|MIMER|ODBC|BUILTIN)$/i.test(t.schema)), 'a system schema is shown');
    });

    it('CLOB, BOOLEAN, binary, UUID, national text and timestamps come back as text, true/false and hex', async () => {
      const result = await def.query(
        conn,
        "SELECT o.note, o.paid, l.code, l.tag, l.tag.AS_TEXT() AS tag_text, l.made FROM live_orders o JOIN live_lines l ON l.order_id = o.id WHERE l.item = N'pen'",
        {},
      );
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data, [
        {
          note: 'first; with a semicolon',
          paid: true,
          code: '\\xcafe',
          tag: '\\x8e6f1c1e5a0e4c1b9a433a5cbb2c0d11',
          tag_text: '8e6f1c1e-5a0e-4c1b-9a43-3a5cbb2c0d11',
          made: '2026-03-04 05:06:07.891',
        },
      ]);
      const national = await def.query(conn, 'SELECT item FROM live_lines WHERE line = 3', {});
      assert.equal(national.data[0].item, 'p\u00e5d');
    });

    it('several statements run in order (a ; inside a string is kept) and the last result is shown', async () => {
      const result = await def.query(
        conn,
        "UPDATE live_lines SET item = N'pen;cil' WHERE item = N'pen'; SELECT item FROM live_lines ORDER BY line;",
        {},
      );
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data.map((row) => row.item), ['pen;cil', 'ink', 'p\u00e5d']);
    });

    it('a procedure with BEGIN ... END and inner semicolons is created in one piece and called', async () => {
      const result = await def.query(
        conn,
        `CREATE PROCEDURE ${schema}.add_line(IN n INTEGER) MODIFIES SQL DATA
BEGIN
  DECLARE label NVARCHAR(20);
  IF n > 100 THEN SET label = N'big'; ELSE SET label = CASE WHEN n = 4 THEN N'four' ELSE N'other' END; END IF;
  INSERT INTO ${schema}.live_lines (line, order_id, item) VALUES (n, 1, label);
END;
CALL ${schema}.add_line(4);
SELECT item FROM live_lines WHERE line = 4`,
        {},
      );
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data, [{ item: 'four' }]);
    });

    it('OFFSET/FETCH in a notebook cell keeps its own paging under the row cap', async () => {
      const result = await def.query(conn, notebook('SELECT line FROM live_lines ORDER BY line OFFSET 1 ROWS FETCH FIRST 2 ROWS ONLY'), {});
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data.map((row) => row.line), [2, 3]);
    });

    it('LIMIT gets the FETCH FIRST hint', async () => {
      const result = await def.query(conn, 'SELECT * FROM live_orders LIMIT 1', {});
      assert.equal(result.success, false);
      assert.match(result.error, /42000/);
      assert.match(result.error, /Mimer SQL has no LIMIT/);
    });

    it('Stop cancels the statement on the server, answers at once, and the next queries work', async () => {
      let cancel = null;
      const started = Date.now();
      const running = def.query(conn, SLOW_SQL, { onCancelable: (fn) => (cancel = fn) });
      await new Promise((resolve) => setTimeout(resolve, 2500));
      assert.equal(typeof cancel, 'function');
      await cancel();
      assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
      assert.ok(Date.now() - started < 5000, 'took too long');
      // Twice: the free licence allows two signed-in users, so a stopped
      // statement that held its session would show here.
      await new Promise((resolve) => setTimeout(resolve, 1000));
      assert.equal((await def.query(conn, 'SELECT 1 AS one FROM SYSTEM.ONEROW')).success, true);
      assert.equal((await def.query(conn, 'SELECT 2 AS two FROM SYSTEM.ONEROW')).success, true);
    });

    it('the query timeout ends a long statement', async () => {
      const started = Date.now();
      const result = await def.query({ ...conn, queryTimeout: 2 }, SLOW_SQL, {});
      assert.equal(result.success, false);
      assert.match(result.error, /HYT00/);
      assert.match(result.error, /query timeout \(2 s\) ended it/);
      assert.ok(Date.now() - started < 10000, 'took too long');
      await new Promise((resolve) => setTimeout(resolve, 1000));
      assert.equal((await def.query(conn, 'SELECT 1 AS one FROM SYSTEM.ONEROW')).success, true);
    });

    it('a wrong password and a missing database say so', async () => {
      await assert.rejects(def.test({ ...conn, password: `${conn.password}-wrong` }), /Login failure[\s\S]*Check the user/);
      await assert.rejects(def.test({ ...conn, database: 'studio_live_missing' }), /unknown[\s\S]*Check the database name/);
    });

    it('a missing driver jar is explained', async () => {
      await assert.rejects(def.test({ ...conn, driverJar: '/nowhere/mimjdbc.jar' }), /does not exist[\s\S]*Maven Central/);
    });
  },
  teardown: [`DROP SCHEMA ${schema} CASCADE`, `DROP DATABANK ${bank} CASCADE`],
});
