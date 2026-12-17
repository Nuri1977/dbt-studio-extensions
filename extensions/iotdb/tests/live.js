// Live tests against a real Apache IoTDB with its REST service on (the
// apache/iotdb Docker image started with enable_rest_service=true, or a
// server you point them at). Not part of `npm test`: run `npm run test:live`
// at the repository root. Skipped unless IOTDB_HOST is set and the server
// answers.
//
// Settings: IOTDB_HOST, IOTDB_PORT (the REST port, 18080), IOTDB_SSL,
// IOTDB_TRUST_CERT, IOTDB_USER (root), IOTDB_PASSWORD (root). The table
// model checks need IoTDB 2.x; on 1.x set IOTDB_TABLE_MODEL=false.
//
// The check data goes to the tree model database root.studio_live and the
// table model database studio_live, both dropped at the end.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const https = require('node:https');
const path = require('node:path');
const { suite, hasItem, env } = require('../../../scripts/live/harness.cjs');

const e = env('IOTDB');
const DB = 'root.studio_live';
const TABLE_DB = 'studio_live';
const tableModel = e.flag('TABLE_MODEL', true);
const LONG_QUERY = `select count(v) from ${DB}.load group by ([0, 5000000000), 1ms) having count(v) > 5`;

// A request of our own to the REST API (for 100,000 points through
// insertTablet, which is not SQL).
const rest = (route, payload) =>
  new Promise((resolve, reject) => {
    const secure = e.flag('SSL');
    const body = JSON.stringify(payload);
    const request = (secure ? https : http).request(
      {
        host: e.text('HOST'),
        port: e.number('PORT', 18080),
        path: route,
        method: 'POST',
        rejectUnauthorized: !e.flag('TRUST_CERT'),
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
          Authorization: `Basic ${Buffer.from(`${e.text('USER', 'root')}:${e.text('PASSWORD', 'root')}`).toString('base64')}`,
        },
      },
      (response) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () => resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')));
      },
    );
    request.on('error', reject);
    request.end(body);
  });

suite({
  name: 'Apache IoTDB',
  prefix: 'IOTDB',
  dir: path.join(__dirname, '..'),
  conn: (env) => ({
    type: 'iotdb',
    name: 'live',
    host: env.text('HOST'),
    port: env.number('PORT', 18080),
    ssl: env.flag('SSL'),
    trustServerCertificate: env.flag('TRUST_CERT'),
    username: env.text('USER', 'root'),
    password: env.text('PASSWORD', 'root'),
    model: 'tree',
    database: '',
  }),
  // Run again, the CREATE statements fail with "already exist".
  ignoreSetupErrors: true,
  setup: [
    `CREATE DATABASE ${DB}`,
    `CREATE TIMESERIES ${DB}.live_orders.id WITH DATATYPE=INT64, ENCODING=PLAIN`,
    `CREATE TIMESERIES ${DB}.live_orders.amount WITH DATATYPE=DOUBLE, ENCODING=GORILLA`,
    `CREATE TIMESERIES ${DB}.live_orders.note WITH DATATYPE=TEXT, ENCODING=PLAIN`,
    `INSERT INTO ${DB}.live_orders(time, id, amount, note) VALUES (1767225600000, 9007199254740993, 1.5, 'first')`,
    `INSERT INTO ${DB}.live_orders(time, id, amount) VALUES (1767225660000, 2, 2.25)`,
  ],
  checkSql: `SELECT id, amount, note FROM ${DB}.live_orders ORDER BY time`,
  expect: (rows, result) => {
    assert.deepEqual(
      result.fields.map((f) => `${f.name}:${f.type}`),
      ['Time:TIMESTAMP', `${DB}.live_orders.id:INT64`, `${DB}.live_orders.amount:DOUBLE`, `${DB}.live_orders.note:TEXT`],
    );
    assert.deepEqual(rows, [
      { Time: '2026-01-01T00:00:00.000Z', [`${DB}.live_orders.id`]: '9007199254740993', [`${DB}.live_orders.amount`]: 1.5, [`${DB}.live_orders.note`]: 'first' },
      { Time: '2026-01-01T00:01:00.000Z', [`${DB}.live_orders.id`]: 2, [`${DB}.live_orders.amount`]: 2.25, [`${DB}.live_orders.note`]: null },
    ]);
  },
  // The newest row first: the cap goes on the query, so ORDER BY holds.
  notebookSql: `SELECT amount FROM ${DB}.live_orders ORDER BY time DESC`,
  expectNotebook: (rows) => {
    assert.deepEqual(rows.map((row) => row[`${DB}.live_orders.amount`]), [2.25, 1.5]);
  },
  badSql: 'SELEC * FROM root.studio_live.live_orders',
  table: { schema: DB, name: 'live_orders' },
  pickers: [
    {
      channel: 'iotdb:list-databases',
      expect: (items) => {
        assert.ok(hasItem(items, DB), JSON.stringify(items));
        assert.ok(!items.includes('root.__system'), JSON.stringify(items));
      },
    },
  ],
  dbt: false,
  extra: ({ it, run, def, conn, ext, notebook }) => {
    it('shows the timeseries of a device in the Data tree, with their types', async () => {
      const { tables } = await def.extractSchema({ ...conn, database: DB });
      const orders = tables.find((t) => t.name === 'live_orders');
      assert.deepEqual(
        orders.columns.map((c) => `${c.name}:${c.typeName}:${c.columnProperties[0].value}`),
        ['Time:TIMESTAMP:time', 'amount:DOUBLE:field', 'id:INT64:field', 'note:TEXT:field'],
      );
      assert.ok(tables.every((t) => t.schema === DB));
    });

    it("runs the Data tree menu's SQL (`root.studio_live`.live_orders)", async () => {
      const result = await run(`SELECT *\nFROM \`${DB}\`.live_orders\nLIMIT 100`);
      assert.equal(result.success, true, result.error);
      assert.equal(result.data.length, 2);
    });

    it('ALIGN BY DEVICE with a notebook cap, SHOW statements, aggregations and a statement without rows', async () => {
      const aligned = await run(notebook(`SELECT amount FROM ${DB}.** ALIGN BY DEVICE`, 1));
      assert.equal(aligned.success, true, aligned.error);
      assert.deepEqual(aligned.data, [{ Time: '2026-01-01T00:00:00.000Z', Device: `${DB}.live_orders`, amount: 1.5 }]);
      const series = await run(`SHOW TIMESERIES ${DB}.live_orders.*`);
      assert.equal(series.success, true, series.error);
      assert.equal(series.data.length, 3);
      const count = await run(`SELECT count(amount), max_value(amount) FROM ${DB}.live_orders`);
      assert.deepEqual(count.fields.map((f) => f.name), [`count(${DB}.live_orders.amount)`, `max_value(${DB}.live_orders.amount)`]);
      assert.deepEqual(Object.values(count.data[0]), [2, 2.25]);
      const empty = await run(`SELECT amount FROM ${DB}.live_orders WHERE time < 0`);
      assert.deepEqual(empty.fields.map((f) => f.name), ['Time', `${DB}.live_orders.amount`]);
      assert.deepEqual(empty.data, []);
      const write = await run(`-- a comment IoTDB would refuse\nINSERT INTO ${DB}.live_orders(time, amount) VALUES (1767225720000, 3.0); DELETE FROM ${DB}.live_orders.amount WHERE time = 1767225720000`);
      assert.deepEqual(write.data, [{ result: 'OK' }]);
    });

    it('a wrong password is refused with a clear message', async () => {
      await assert.rejects(def.test({ ...conn, password: 'not-the-password' }), /user name or password was not accepted/);
    });

    it('Stop ends a long query on the server (KILL QUERY)', async (t) => {
      const loaded = await rest('/rest/v2/insertTablet', {
        device: `${DB}.load`,
        is_aligned: false,
        measurements: ['v'],
        data_types: ['INT64'],
        timestamps: Array.from({ length: 100000 }, (_, i) => i),
        values: [Array.from({ length: 100000 }, (_, i) => i)],
      });
      assert.equal(loaded.code, 200, JSON.stringify(loaded));
      let cancel = null;
      const started = Date.now();
      const running = def.query(conn, LONG_QUERY, { onCancelable: (fn) => (cancel = fn) });
      await new Promise((resolve) => setTimeout(resolve, 2000));
      const during = await run('SHOW QUERIES');
      assert.ok(during.data.some((row) => String(row.Statement).startsWith(LONG_QUERY)), 'the query is not running');
      await cancel();
      assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
      assert.ok(Date.now() - started < 10000, 'took too long');
      await new Promise((resolve) => setTimeout(resolve, 500));
      const after = await run('SHOW QUERIES');
      assert.ok(!after.data.some((row) => String(row.Statement).startsWith(LONG_QUERY)), 'the query still runs on the server');
      t.diagnostic('the query was gone from SHOW QUERIES after Stop');
    });

    if (!tableModel) return;

    const tableConn = { ...conn, model: 'table', database: TABLE_DB };

    it('the table model (IoTDB 2.x): queries, USE, the Data tree with categories and the picker', async () => {
      const setup = [
        `CREATE DATABASE IF NOT EXISTS ${TABLE_DB}`,
        'CREATE TABLE IF NOT EXISTS live_orders (region STRING TAG, label STRING ATTRIBUTE, id INT64 FIELD, amount DOUBLE FIELD)',
        "INSERT INTO live_orders(time, region, label, id, amount) VALUES (1767225600000, 'eu', 'a', 9007199254740993, 1.5), (1767225660000, 'us', 'b', 2, 2.25)",
      ];
      for (const sql of setup) {
        const answer = await def.query({ ...tableConn, database: sql.startsWith('CREATE DATABASE') ? '' : TABLE_DB }, sql, {});
        assert.equal(answer.success, true, `${sql}: ${answer.error}`);
      }
      assert.equal(await def.test(tableConn), true);
      const rows = await def.query(tableConn, 'SELECT time, region, id, amount FROM live_orders ORDER BY time', {});
      assert.equal(rows.success, true, rows.error);
      assert.deepEqual(rows.fields.map((f) => `${f.name}:${f.type}`), ['time:TIMESTAMP', 'region:STRING', 'id:INT64', 'amount:DOUBLE']);
      assert.deepEqual(rows.data, [
        { time: '2026-01-01T00:00:00.000Z', region: 'eu', id: '9007199254740993', amount: 1.5 },
        { time: '2026-01-01T00:01:00.000Z', region: 'us', id: 2, amount: 2.25 },
      ]);
      const capped = await def.query(tableConn, notebook('SELECT region FROM live_orders ORDER BY time DESC', 1), {});
      assert.deepEqual(capped.data, [{ region: 'us' }]);
      const used = await def.query({ ...tableConn, database: '' }, `USE ${TABLE_DB}; SELECT count(*) AS n FROM live_orders`, {});
      assert.deepEqual(used.data, [{ n: 2 }]);
      const menu = await def.query(tableConn, `SELECT *\nFROM ${TABLE_DB}.live_orders\nLIMIT 100`, {});
      assert.equal(menu.data.length, 2);
      const { tables } = await def.extractSchema(tableConn);
      const orders = tables.find((t) => t.schema === TABLE_DB && t.name === 'live_orders');
      assert.deepEqual(
        orders.columns.map((c) => `${c.name}:${c.typeName}:${c.columnProperties[0].value}`),
        ['time:TIMESTAMP:time', 'region:STRING:tag', 'label:STRING:attribute', 'id:INT64:field', 'amount:DOUBLE:field'],
      );
      assert.ok(!tables.some((t) => t.schema === 'information_schema'));
      const answer = await ext.invoke('iotdb:list-databases', tableConn);
      assert.equal(answer.ok, true, answer.error);
      assert.ok(hasItem(answer.items, TABLE_DB));
      const bad = await def.query(tableConn, 'SELECT * FROM no_such_table', {});
      assert.equal(bad.success, false);
      assert.match(bad.error, /does not exist/);
    });

    it('drops the table model check database', async () => {
      const dropped = await def.query({ ...tableConn, database: '' }, `DROP DATABASE IF EXISTS ${TABLE_DB}`, {});
      assert.equal(dropped.success, true, dropped.error);
    });
  },
  teardown: [`DELETE DATABASE ${DB}`],
});

