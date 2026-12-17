// Live tests against a real Kusto endpoint (the Kusto emulator Docker image,
// or a cluster you point them at). Not part of `npm test`: run
// `npm run test:live` at the repository root. Skipped unless KUSTO_HOST is
// set and the port answers.
//
// The check table and function are made and dropped with management
// commands through the extension's own query, in KUSTO_DATABASE
// (NetDefaultDB, the emulator's own database, by default). On a cluster in
// Azure set KUSTO_SSL=1, KUSTO_PORT=443 and KUSTO_TOKEN (an access token of
// a principal with the admin role on that database).
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const { realTransport, setTransport } = require('../main.js').internals;

const table = 'live_orders';
const view = 'live_totals';
// Seconds of work on any cluster: a range far too long to finish in time.
const SPIN = () => `range x from 1 to 50000000000 step 1 | summarize s = sum(x % ${7 + Math.floor(Math.random() * 1000)})`;

suite({
  name: 'Azure Data Explorer (Kusto)',
  prefix: 'KUSTO',
  dir: path.join(__dirname, '..'),
  conn: (e) => {
    const ssl = e.flag('SSL');
    const port = e.number('PORT', ssl ? 443 : 8080);
    return {
      type: 'kusto',
      name: 'live',
      clusterUrl: `${ssl ? 'https' : 'http'}://${e.text('HOST', 'localhost')}:${port}`,
      // Only for the harness's check that the port answers.
      port,
      database: e.text('DATABASE', 'NetDefaultDB'),
      authType: e.has('TOKEN') ? 'token' : 'none',
      token: e.text('TOKEN', ''),
      queryTimeout: '',
    };
  },
  setup: [
    `.drop table ${table} ifexists`,
    `.create table ${table} (order_id:long, customer:string, amount:decimal, ordered:datetime, tags:dynamic, paid:bool)`,
    `.ingest inline into table ${table} <|
1,ada,12.50,2026-01-02T10:11:12.345Z,"{""channel"":""web"",""items"":[1,2]}",true
9007199254740993,linus,7.25,2026-02-03T00:00:00Z,,false`,
    `.create-or-alter function with (folder="studio_live", docstring="Totals per customer") ${view}() { ${table} | summarize total = sum(amount) by customer }`,
  ],
  checkSql: `${table} | order by customer asc | project order_id, customer, amount, ordered, tags, paid`,
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['order_id', 'customer', 'amount', 'ordered', 'tags', 'paid']);
    assert.deepEqual(result.fields.map((f) => f.type), ['long', 'string', 'decimal', 'datetime', 'dynamic', 'bool']);
    assert.deepEqual(rows[0], {
      order_id: 1,
      customer: 'ada',
      amount: '12.5',
      ordered: '2026-01-02T10:11:12.345Z',
      tags: '{"channel":"web","items":[1,2]}',
      paid: true,
    });
    assert.equal(rows[1].order_id, '9007199254740993');
    assert.equal(rows[1].tags, null);
  },
  notebookSql: `${view}() | order by total desc`,
  expectNotebook: (rows) => {
    assert.deepEqual(rows, [
      { customer: 'ada', total: '12.5' },
      { customer: 'linus', total: '7.25' },
    ]);
  },
  badSql: `${table} | where no_such_column > 1`,
  table: { name: table },
  pickers: [
    {
      channel: 'kusto:list-databases',
      expect: (items) => assert.ok(hasItem(items, process.env.KUSTO_DATABASE || 'NetDefaultDB'), JSON.stringify(items)),
    },
  ],
  dbt: false,
  extra: ({ it, run, def, conn, notebook }) => {
    it('names the column in a bad query\'s error', async () => {
      const result = await run(`${table} | where no_such_column > 1`);
      assert.equal(result.success, false);
      assert.match(result.error, /no_such_column/);
    });

    it('runs the Data tree menu\'s T-SQL ([database].[table], TOP), also from another database', async () => {
      const sql = `SELECT TOP 100 *\nFROM [${conn.database}].[${table}];`;
      const result = await run(sql);
      assert.equal(result.success, true, result.error);
      assert.equal(result.data.length, 2);
      const count = await run(`SELECT COUNT(*) AS total_rows\nFROM [${conn.database}].[${table}];`);
      assert.equal(count.success, true, count.error);
      assert.equal(Number(count.data[0].total_rows), 2);
      // From a connection whose database is another one of the cluster.
      const others = (await run('.show databases')).data.map((row) => row.DatabaseName).filter((name) => name !== conn.database);
      if (others.length) {
        const elsewhere = await def.query({ ...conn, database: others[0] }, sql, {});
        assert.equal(elsewhere.success, true, elsewhere.error);
        assert.equal(elsewhere.data.length, 2);
      }
    });

    it('runs management commands and shows their first table', async () => {
      const result = await run('.show tables');
      assert.equal(result.success, true, result.error);
      assert.ok(result.data.some((row) => row.TableName === table), JSON.stringify(result.data));
      const schema = await run(`.show table ${table} cslschema`);
      assert.equal(schema.success, true, schema.error);
      assert.match(String(Object.values(schema.data[0]).join(' ')), /order_id:long/);
    });

    it('caps a notebook cell at its LIMIT without an error, and keeps 10,000 rows at most', async () => {
      const capped = await run(notebook('range n from 1 to 50 step 1', 7));
      assert.equal(capped.success, true, capped.error);
      assert.equal(capped.data.length, 7);
      const big = await run('range n from 1 to 12000 step 1');
      assert.equal(big.success, true, big.error);
      assert.equal(big.data.length, 10000);
    });

    it('shows the function as a view with its columns in the Data tree', async () => {
      const { tables } = await def.extractSchema(conn);
      const found = tables.find((t) => t.name === view);
      assert.ok(found, 'function not in the Data tree');
      assert.equal(found.type, 'VIEW');
      assert.deepEqual(found.columns.map((c) => `${c.name}:${c.typeName}`), ['customer:string', 'total:decimal']);
      const orders = tables.find((t) => t.name === table);
      assert.equal(orders.schema, conn.database);
      assert.equal(orders.columns.find((c) => c.name === 'order_id').typeName, 'long');
    });

    it('a query timeout makes the cluster end a long query', async () => {
      const result = await def.query({ ...conn, queryTimeout: 2 }, SPIN(), {});
      assert.equal(result.success, false);
      assert.match(result.error, /timed out/i);
    });

    it('Stop ends a running query on the cluster (.cancel query)', async () => {
      // The answers of the cluster to the extension's .cancel query, as sent.
      const cancels = [];
      setTransport(async (url, options, signal) => {
        const response = await realTransport(url, options, signal);
        if (JSON.parse(options.body).csl.startsWith('.cancel query')) cancels.push(JSON.parse(response.body));
        return response;
      });
      let cancel = null;
      const started = Date.now();
      let answer;
      try {
        const running = def.query(conn, SPIN(), { onCancelable: (fn) => (cancel = fn) });
        await new Promise((resolve) => setTimeout(resolve, 1500));
        assert.equal(typeof cancel, 'function');
        await cancel();
        answer = await running;
      } finally {
        setTransport(null);
      }
      assert.ok(Date.now() - started < 15000, 'took too long');
      assert.deepEqual(answer, { success: false, error: 'Query cancelled' });
      // The cluster says it cancelled the running query.
      assert.equal(cancels.length, 1);
      const [row] = cancels[0].Tables[0].Rows;
      assert.equal(row[0], true, JSON.stringify(row));
      assert.match(row[1], /^RosettaDbtStudio;/);
      // And it answers the next query at once.
      const next = await run('print ok=1');
      assert.equal(next.success, true, next.error);
    });
  },
  teardown: [`.drop function ${view} ifexists`, `.drop table ${table} ifexists`],
});
