// Live tests against real Avatica servers: the Avatica standalone server
// in front of HSQLDB (see docker/), once with JSON and once with Protobuf
// serialization, and optionally servers with HTTP Basic and Digest sign-in.
// Not part of `npm test`: run `npm run test:live` at the repository root.
//
//   AVATICA_HOST, AVATICA_PORT                    the JSON server (8765)
//   AVATICA_PROTOBUF_HOST, AVATICA_PROTOBUF_PORT  the Protobuf server (8766)
//   AVATICA_USER, AVATICA_PASSWORD                the database login (both
//                                                 suites; SCOTT / TIGER)
//   AVATICA_BASIC_PORT, AVATICA_DIGEST_PORT       servers with HTTP Basic
//                                                 (JSON) and Digest (Protobuf)
//   AVATICA_HTTP_USER, AVATICA_HTTP_PASSWORD      their HTTP sign-in
//
// A suite is skipped unless its host is set and the port answers. The
// check tables are made and dropped with the extension's own query, in
// their own schema per suite.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem, reachable } = require('../../../scripts/live/harness.cjs');

const env = (name, fallback) => {
  const value = process.env[name];
  return value === undefined || value === '' ? fallback : value;
};

const liveSuite = ({ name, prefix, serialization, schema, defaultPort, signedIn }) => {
  const table = `${schema}.ORDERS`;
  const view = `${schema}.BIG_ORDERS`;
  const digits = `${schema}.DIGITS`;
  // Ten rows 0..9; joined with itself n times it gives 10^n rows.
  const numbers = (n) =>
    `SELECT CAST(${Array.from({ length: n }, (_, i) => `D${i}.N * ${10 ** (n - 1 - i)}`).join(' + ')} AS INTEGER) AS N FROM ${Array.from({ length: n }, (_, i) => `${digits} D${i}`).join(', ')}`;

  suite({
    name,
    prefix,
    dir: path.join(__dirname, '..'),
    conn: (e) => ({
      type: 'avatica',
      name: 'live',
      host: e.text('HOST'),
      port: e.number('PORT', defaultPort),
      basePath: e.text('BASE_PATH', ''),
      ssl: e.flag('SSL'),
      trustServerCertificate: e.flag('TRUST_CERT'),
      serialization,
      username: e.text('USER', env('AVATICA_USER', 'SCOTT')),
      password: e.text('PASSWORD', env('AVATICA_PASSWORD', 'TIGER')),
      authType: 'none',
    }),
    setup: [
      `DROP SCHEMA ${schema} IF EXISTS CASCADE`,
      `CREATE SCHEMA ${schema}`,
      `CREATE TABLE ${table} (
  ORDER_ID BIGINT NOT NULL PRIMARY KEY,
  CUSTOMER VARCHAR(20),
  AMOUNT DECIMAL(10, 2),
  ORDERED DATE,
  PAID_AT TIMESTAMP(3),
  RUSH BOOLEAN,
  PAYLOAD VARBINARY(8)
)`,
      `INSERT INTO ${table} VALUES (1, 'ada', 12.50, DATE '2026-01-02', TIMESTAMP '2026-01-02 10:11:12.345', TRUE, X'CAFE')`,
      `INSERT INTO ${table} VALUES (9007199254740993, 'linus', 7.25, DATE '2026-02-03', NULL, FALSE, NULL)`,
      `CREATE VIEW ${view} AS SELECT * FROM ${table} WHERE AMOUNT > 10`,
      `CREATE TABLE ${digits} (N INTEGER NOT NULL PRIMARY KEY)`,
      `INSERT INTO ${digits} VALUES (0), (1), (2), (3), (4), (5), (6), (7), (8), (9)`,
    ],
    checkSql: `SELECT ORDER_ID, CUSTOMER, AMOUNT, ORDERED, PAID_AT, RUSH, PAYLOAD FROM ${table} ORDER BY CUSTOMER`,
    expect: (rows, result) => {
      assert.equal(rows.length, 2);
      assert.deepEqual(result.fields.map((f) => f.name), ['ORDER_ID', 'CUSTOMER', 'AMOUNT', 'ORDERED', 'PAID_AT', 'RUSH', 'PAYLOAD']);
      assert.deepEqual(result.fields.map((f) => f.type), ['BIGINT', 'VARCHAR', 'DECIMAL', 'DATE', 'TIMESTAMP', 'BOOLEAN', 'VARBINARY']);
      assert.deepEqual(rows[0], {
        ORDER_ID: 1,
        CUSTOMER: 'ada',
        AMOUNT: '12.50',
        ORDERED: '2026-01-02',
        PAID_AT: '2026-01-02 10:11:12.345',
        RUSH: true,
        PAYLOAD: '0xcafe',
      });
      // Past 2^53: kept as text, every digit.
      assert.equal(rows[1].ORDER_ID, '9007199254740993');
      assert.equal(rows[1].PAID_AT, null);
      assert.equal(rows[1].PAYLOAD, null);
    },
    // The inner ORDER BY must hold once the wrapper is taken off.
    notebookSql: `SELECT CUSTOMER, SUM(AMOUNT) AS TOTAL FROM ${table} GROUP BY CUSTOMER ORDER BY TOTAL DESC`,
    expectNotebook: (rows) => {
      assert.deepEqual(rows, [
        { CUSTOMER: 'ada', TOTAL: '12.50' },
        { CUSTOMER: 'linus', TOTAL: '7.25' },
      ]);
    },
    badSql: `SELECT NO_SUCH_COLUMN FROM ${table}`,
    table: { name: 'ORDERS', schema },
    pickers: [
      {
        channel: 'avatica:list-schemas',
        expect: (items) => {
          assert.ok(hasItem(items, schema), JSON.stringify(items));
          assert.ok(!hasItem(items, 'INFORMATION_SCHEMA'), JSON.stringify(items));
        },
      },
    ],
    dbt: false,
    extra: ({ it, run, def, conn, ext, notebook }) => {
      it('errors are the database\'s own message, without the Java exception chain', async () => {
        const bad = await run(`SELECT NO_SUCH_COLUMN FROM ${table}`);
        assert.equal(bad.error, 'user lacks privilege or object not found: NO_SUCH_COLUMN');
        const parse = await run('SELEC 1');
        assert.equal(parse.error, 'unexpected token: SELEC');
        await assert.rejects(def.test({ ...conn, password: 'wrong' }), /^Error: invalid authorization specification/);
      });

      it('the schema list names the database and the Avatica version', async () => {
        const answer = await ext.invoke('avatica:list-schemas', conn);
        assert.match(answer.version, /^HSQL Database Engine \d+\.\d+\.\d+ \(Avatica \d+\.\d+\.\d+\)$/);
      });

      it('a notebook cell is cut to its cap, and INSERT and DELETE answer the count', async () => {
        const capped = await run(notebook(`SELECT ORDER_ID FROM ${table} ORDER BY ORDER_ID`, 1));
        assert.equal(capped.success, true, capped.error);
        assert.deepEqual(capped.data, [{ ORDER_ID: 1 }]);
        const written = await run(`INSERT INTO ${table} (ORDER_ID, CUSTOMER) VALUES (3, 'grace')`);
        assert.deepEqual(written.data, [{ UPDATED: 1 }]);
        const deleted = await run(`DELETE FROM ${table} WHERE ORDER_ID = 3`);
        assert.deepEqual(deleted.data, [{ UPDATED: 1 }]);
      });

      it('reads a result in frames and stops at the row cap', async () => {
        const many = await run(`SELECT N FROM (${numbers(4)}) WHERE N < 2500 ORDER BY N`);
        assert.equal(many.success, true, many.error);
        assert.equal(many.rowCount, 2500);
        assert.equal(many.data[2499].N, 2499);
        const capped = await run(numbers(5));
        assert.equal(capped.rowCount, 10000);
      });

      it('several statements run in turn and the grid shows the last', async () => {
        const result = await run(`UPDATE ${table} SET RUSH = TRUE WHERE ORDER_ID = 1; SELECT COUNT(*) AS N FROM ${table}`);
        assert.deepEqual(result.data, [{ N: 2 }]);
      });

      it('shows tables and views with their columns in order; system schemas on request; one schema when set', async () => {
        const { tables } = await def.extractSchema(conn);
        const found = tables.find((t) => t.schema === schema && t.name === 'ORDERS');
        assert.equal(found.type, 'TABLE');
        assert.deepEqual(found.columns.map((c) => c.name), ['ORDER_ID', 'CUSTOMER', 'AMOUNT', 'ORDERED', 'PAID_AT', 'RUSH', 'PAYLOAD']);
        assert.deepEqual(found.columns.map((c) => c.typeName), ['BIGINT', 'VARCHAR', 'DECIMAL', 'DATE', 'TIMESTAMP', 'BOOLEAN', 'VARBINARY']);
        assert.equal(found.columns[0].nullable, false);
        assert.equal(found.columns[1].nullable, true);
        assert.equal(found.columns[1].precision, 20);
        assert.equal(found.columns[2].scale, 2);
        const bigOrders = tables.find((t) => t.schema === schema && t.name === 'BIG_ORDERS');
        assert.equal(bigOrders.type, 'VIEW');
        assert.ok(bigOrders.columns.length === 7);
        assert.ok(!tables.some((t) => t.schema === 'INFORMATION_SCHEMA' || t.schema === 'SYSTEM_LOBS'));
        const withSystem = await def.extractSchema({ ...conn, showSystemSchemas: true });
        const columns = withSystem.tables.find((t) => t.schema === 'INFORMATION_SCHEMA' && t.name === 'COLUMNS');
        assert.ok(columns && columns.columns.length > 10);
        const one = await def.extractSchema({ ...conn, schema });
        assert.deepEqual([...new Set(one.tables.map((t) => t.schema))], [schema]);
        assert.deepEqual(one.tables.map((t) => t.name).sort(), ['BIG_ORDERS', 'DIGITS', 'ORDERS']);
      });

      // A count over a 10^8-row cross join (no derived table, so HSQLDB keeps
      // nothing in memory) runs a few seconds, so it can be stopped. HSQLDB finishes it on the server (Avatica has no cancel
      // request); the grid is free at once and other queries keep answering.
      // The test then waits for the server to finish it, since HSQLDB holds
      // DDL (the next suite's setup) until then.
      it('Stop frees the grid at once and the server goes on answering', async () => {
        let cancel = null;
        const running = def.query(conn, `SELECT COUNT(*) AS STOP_MARK FROM ${Array.from({ length: 8 }, (_, i) => `${digits} D${i}`).join(', ')}`, {
          onCancelable: (fn) => (cancel = fn),
        });
        await new Promise((resolve) => setTimeout(resolve, 1000));
        const early = await Promise.race([running, new Promise((resolve) => setTimeout(() => resolve('running'), 10))]);
        assert.equal(early, 'running', JSON.stringify(early));
        const stopped = Date.now();
        await cancel();
        const answer = await running;
        assert.ok(Date.now() - stopped < 2000, 'Stop took too long');
        assert.deepEqual(answer, { success: false, error: 'Query cancelled' });
        const after = await run(`SELECT COUNT(*) AS N FROM ${table}`);
        assert.deepEqual(after.data, [{ N: 2 }]);
        const busy = `SELECT COUNT(*) AS N FROM INFORMATION_SCHEMA.SYSTEM_SESSIONS WHERE CURRENT_STATEMENT LIKE '%AS STOP' || '_MARK%'`;
        const until = Date.now() + 120000;
        while (Date.now() < until && (await run(busy)).data[0].N > 0) await new Promise((resolve) => setTimeout(resolve, 500));
      });

      it(`a client set to the other serialization is told which one this server speaks`, async () => {
        const other = serialization === 'json' ? 'protobuf' : 'json';
        await assert.rejects(def.test({ ...conn, serialization: other }), new RegExp(`speaks ${serialization === 'json' ? 'JSON' : 'Protobuf'}: choose`));
      });

      // HTTP sign-in, against a second server of the same serialization.
      const signedPort = Number(env(signedIn.portVar, 0));
      it(`HTTP ${signedIn.label} sign-in (${signedIn.portVar})`, async (t) => {
        if (!signedPort || !(await reachable(conn.host, signedPort))) return t.skip(`${signedIn.portVar} not set or not answering`);
        const signed = {
          ...conn,
          port: signedPort,
          authType: signedIn.authType,
          httpUser: env('AVATICA_HTTP_USER', 'studio'),
          httpPassword: env('AVATICA_HTTP_PASSWORD', 'studiopass'),
        };
        assert.equal(await def.test(signed), true);
        const result = await def.query(signed, `SELECT CUSTOMER FROM ${table} ORDER BY ORDER_ID`, {});
        assert.deepEqual(result.data, [{ CUSTOMER: 'ada' }, { CUSTOMER: 'linus' }]);
        const { tables } = await def.extractSchema({ ...signed, schema });
        assert.ok(tables.some((x) => x.name === 'ORDERS'));
        await assert.rejects(def.test({ ...signed, authType: 'none' }), new RegExp(`choose "HTTP ${signedIn.label}"`));
        await assert.rejects(def.test({ ...signed, httpPassword: 'wrong' }), /The sign-in was not accepted/);
      });
    },
    teardown: [`DROP SCHEMA ${schema} IF EXISTS CASCADE`],
  });
};

liveSuite({
  name: 'Apache Calcite Avatica (JSON)',
  prefix: 'AVATICA',
  serialization: 'json',
  schema: 'STUDIO_LIVE_JSON',
  defaultPort: 8765,
  signedIn: { portVar: 'AVATICA_BASIC_PORT', authType: 'basic', label: 'Basic' },
});

liveSuite({
  name: 'Apache Calcite Avatica (Protobuf)',
  prefix: 'AVATICA_PROTOBUF',
  serialization: 'protobuf',
  schema: 'STUDIO_LIVE_PB',
  defaultPort: 8766,
  signedIn: { portVar: 'AVATICA_DIGEST_PORT', authType: 'digest', label: 'Digest' },
});
