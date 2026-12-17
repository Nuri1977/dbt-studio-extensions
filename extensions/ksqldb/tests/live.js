// Live tests against a real ksqlDB server (the ksqldb-server
// Docker image with a Kafka broker, or a server you point them at). Not part
// of `npm test`: run `npm run test:live` at the repository root. Skipped
// unless KSQLDB_HOST is set and the server answers.
//
// Settings: KSQLDB_HOST, KSQLDB_PORT (8088), KSQLDB_SSL, KSQLDB_TRUST_CERT,
// KSQLDB_USER and KSQLDB_PASSWORD (only for a server with authentication).
//
// The check data is the stream studio_live_orders and the table
// studio_live_totals (a persistent query counting orders by note), both
// dropped with their topics at the end. Nothing else on the server is
// touched.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite } = require('../../../scripts/live/harness.cjs');

const STREAM = 'STUDIO_LIVE_ORDERS';
const TABLE = 'STUDIO_LIVE_TOTALS';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

suite({
  name: 'ksqlDB',
  prefix: 'KSQLDB',
  dir: path.join(__dirname, '..'),
  conn: (env) => ({
    type: 'ksqldb',
    name: 'live',
    host: env.text('HOST'),
    port: env.number('PORT', 8088),
    ssl: env.flag('SSL'),
    trustServerCertificate: env.flag('TRUST_CERT'),
    username: env.text('USER', ''),
    password: env.text('PASSWORD', ''),
    offsetReset: 'earliest',
    pushRowLimit: 100,
    pushSeconds: 4,
  }),
  // A run that was cut short left its data: it is dropped first.
  ignoreSetupErrors: true,
  setup: [
    `DROP TABLE IF EXISTS ${TABLE} DELETE TOPIC`,
    `DROP STREAM IF EXISTS ${STREAM} DELETE TOPIC`,
    `CREATE STREAM ${STREAM} (order_id VARCHAR KEY, id BIGINT, amount DOUBLE, note VARCHAR, placed TIMESTAMP)
       WITH (KAFKA_TOPIC='studio_live_orders', VALUE_FORMAT='JSON', PARTITIONS=1)`,
    `INSERT INTO ${STREAM} (order_id, id, amount, note, placed) VALUES ('o1', 9007199254740993, 1.5, 'first', '2026-12-01T08:00:00')`,
    `INSERT INTO ${STREAM} (order_id, id, amount, note, placed) VALUES ('o2', 2, 2.25, 'second', '2026-12-01T08:01:00')`,
    `INSERT INTO ${STREAM} (order_id, id, amount, note, placed) VALUES ('o3', 3, 4.0, 'first', '2026-12-01T08:02:00')`,
    `CREATE TABLE ${TABLE} AS SELECT note, COUNT(*) AS orders, SUM(amount) AS total FROM ${STREAM} GROUP BY note EMIT CHANGES`,
  ],
  // A pull query on a stream reads what its topic holds.
  checkSql: `SELECT order_id, id, amount, note, placed FROM ${STREAM}`,
  checkRetrySeconds: 10,
  expect: (rows, result) => {
    assert.deepEqual(result.fields.map((f) => `${f.name}:${f.type}`), [
      'ORDER_ID:STRING',
      'ID:BIGINT',
      'AMOUNT:DOUBLE',
      'NOTE:STRING',
      'PLACED:TIMESTAMP',
    ]);
    assert.deepEqual(rows, [
      { ORDER_ID: 'o1', ID: '9007199254740993', AMOUNT: 1.5, NOTE: 'first', PLACED: '2026-12-01T08:00:00.000' },
      { ORDER_ID: 'o2', ID: 2, AMOUNT: 2.25, NOTE: 'second', PLACED: '2026-12-01T08:01:00.000' },
      { ORDER_ID: 'o3', ID: 3, AMOUNT: 4, NOTE: 'first', PLACED: '2026-12-01T08:02:00.000' },
    ]);
  },
  notebookSql: `SELECT amount FROM ${STREAM}`,
  expectNotebook: (rows) => assert.deepEqual(rows.map((row) => row.AMOUNT), [1.5, 2.25, 4]),
  badSql: 'SELECT * FROM studio_live_no_such_stream',
  table: { schema: 'STREAMS', name: STREAM },
  pickers: [
    {
      channel: 'ksqldb:server-info',
      expect: (items) => assert.match(items[0], /^ksqlDB \d+\.\d+/),
    },
  ],
  dbt: false,
  extra: ({ it, run, def, conn, notebook }) => {
    // Our push queries still listed (transient ones on the check stream).
    const ourPushQueries = async () => {
      const result = await run('SHOW QUERIES');
      assert.equal(result.success, true, result.error);
      return result.data.filter((q) => q.queryType !== 'PERSISTENT' && /STUDIO_LIVE_ORDERS/i.test(q.queryString || ''));
    };
    const gone = async () => {
      for (let i = 0; i < 10; i += 1) {
        if (!(await ourPushQueries()).length) return true;
        await sleep(500);
      }
      return false;
    };

    it('a pull query on the table reads the aggregate by its key', async () => {
      let result;
      for (let i = 0; i < 20; i += 1) {
        result = await run(`SELECT * FROM ${TABLE} WHERE note = 'first'`);
        if (result.success && result.data.length && result.data[0].ORDERS === 2) break;
        await sleep(1000);
      }
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data, [{ NOTE: 'first', ORDERS: 2, TOTAL: 5.5 }]);
    });

    it('a push query stops at the row limit, and ksqlDB ends it', async () => {
      const started = Date.now();
      const result = await def.query({ ...conn, pushRowLimit: 2, pushSeconds: 30 }, `SELECT order_id FROM ${STREAM} EMIT CHANGES`, {});
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data.map((row) => row.ORDER_ID), ['o1', 'o2']);
      assert.ok(Date.now() - started < 15000);
      assert.ok(await gone(), 'the push query is still listed');
    });

    it('a push query stops at the time limit with the rows that came', async () => {
      const started = Date.now();
      const result = await def.query({ ...conn, pushSeconds: 3 }, `SELECT order_id FROM ${STREAM} EMIT CHANGES`, {});
      assert.equal(result.success, true, result.error);
      assert.equal(result.rowCount, 3);
      assert.ok(Date.now() - started >= 2500);
      assert.ok(await gone(), 'the push query is still listed');
    });

    it("a notebook cell's push query gets LIMIT n", async () => {
      const result = await run(notebook(`SELECT order_id FROM ${STREAM} EMIT CHANGES`, 1));
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data, [{ ORDER_ID: 'o1' }]);
    });

    it('DESCRIBE marks the key column', async () => {
      const result = await run(`DESCRIBE ${STREAM}`);
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data[0], { column: 'ORDER_ID', type: 'STRING', key: 'KEY' });
      assert.deepEqual(result.data.map((row) => row.column), ['ORDER_ID', 'ID', 'AMOUNT', 'NOTE', 'PLACED']);
    });

    it('the Data tree shows streams, tables with their key, and topics', async () => {
      const { tables } = await def.extractSchema(conn);
      const stream = tables.find((t) => t.schema === 'STREAMS' && t.name === STREAM);
      assert.deepEqual(stream.columns.map((c) => `${c.name}:${c.typeName}`), ['ORDER_ID:STRING', 'ID:BIGINT', 'AMOUNT:DOUBLE', 'NOTE:STRING', 'PLACED:TIMESTAMP']);
      assert.deepEqual(stream.columns[0].columnProperties, [{ key: 'key', value: 'true' }]);
      const table = tables.find((t) => t.schema === 'TABLES' && t.name === TABLE);
      assert.equal(table.type, 'VIEW');
      assert.deepEqual(table.columns.filter((c) => c.primaryKey).map((c) => c.name), ['NOTE']);
      assert.ok(tables.some((t) => t.schema === 'TOPICS' && t.name === 'studio_live_orders'));
      assert.ok(!tables.some((t) => t.schema === 'TOPICS' && t.name.startsWith('_')));
    });

    it("runs the Data tree menu's SQL for a stream and a topic", async () => {
      const fromStream = await run(`SELECT * FROM STREAMS.${STREAM}\nLIMIT 100`);
      assert.equal(fromStream.success, true, fromStream.error);
      assert.equal(fromStream.rowCount, 3);
      const fromTopic = await def.query({ ...conn, pushSeconds: 3 }, 'SELECT * FROM TOPICS.`studio_live_orders`\nLIMIT 100', {});
      assert.equal(fromTopic.success, true, fromTopic.error);
      assert.deepEqual(fromTopic.data.map((row) => row.key), ['o1', 'o2', 'o3']);
      assert.match(fromTopic.data[0].value, /"ID":9007199254740993/);
    });

    // A push query with no rows coming: Stop sends /close-query.
    it('Stop ends a running push query; the persistent query keeps running', async () => {
      let stop;
      const running = def.query({ ...conn, offsetReset: 'latest', pushSeconds: 120 }, `SELECT * FROM ${STREAM} EMIT CHANGES`, {
        onCancelable: (fn) => (stop = fn),
      });
      // Wait until ksqlDB lists it.
      for (let i = 0; i < 20 && !(await ourPushQueries()).length; i += 1) await sleep(250);
      assert.equal((await ourPushQueries()).length, 1, 'the push query is not listed');
      const stoppedAt = Date.now();
      await stop();
      assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
      assert.ok(Date.now() - stoppedAt < 6000);
      assert.ok(await gone(), 'the push query is still listed after Stop');
      const queries = (await run('SHOW QUERIES')).data;
      const totals = queries.find((q) => q.queryType === 'PERSISTENT' && /STUDIO_LIVE_TOTALS/i.test(q.sinks));
      assert.ok(totals, JSON.stringify(queries));
      assert.equal(totals.state, 'RUNNING');
    });
  },
  // One run, so the stream is dropped after the table's query has ended.
  teardown: [`DROP TABLE IF EXISTS ${TABLE} DELETE TOPIC;\nDROP STREAM IF EXISTS ${STREAM} DELETE TOPIC`],
});
