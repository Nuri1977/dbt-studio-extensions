// Live tests against a real NebulaGraph 3.x cluster (metad, storaged and
// graphd, as in scripts/live/compose.yml, or a cluster you point them at).
// Not part of `npm test`: run `npm run test:live` at the repository root.
// Skipped unless NEBULAGRAPH_HOST is set and graphd answers.
//
// The check data is a space of its own, studio_live, dropped at the end.
// NebulaGraph applies a schema change on every service only after a
// heartbeat (10 seconds by default), so the first test waits for it. On a
// new cluster, set NEBULAGRAPH_STORAGED and it registers the storage host
// (ADD HOSTS) first.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem, env, reachable } = require('../../../scripts/live/harness.cjs');

const SPACE = 'studio_live';
const e = env('NEBULAGRAPH');
const connOf = (space) => ({
  type: 'nebulagraph',
  name: 'live',
  host: e.text('HOST'),
  port: e.number('PORT', 9669),
  ssl: e.flag('SSL'),
  trustServerCertificate: e.flag('TRUST_CERT'),
  username: e.text('USER', 'root'),
  password: e.text('PASSWORD', 'nebula'),
  space,
});
const main = require('../main.js');
const { query, openSession, killQueries } = main.internals;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A query of twenty steps over a million rows: some seconds of work, in
// steps, so a kill lands.
const SLOW = `UNWIND range(1, 1000000) AS x ${Array.from({ length: 20 }, (_, i) => `WITH x, reduce(s = 0, y IN range(1, 100) | s + y + x) AS s${i}`).join(' ')} RETURN count(*) AS n`;

const CHECK = `MATCH (v:live_orders) RETURN v.live_orders.order_id AS order_id, v.live_orders.customer AS customer, v.live_orders.amount AS amount, v.live_orders.ordered AS ordered ORDER BY customer`;

// Makes the space, its tag and edge type and their indexes, then the two
// rows and one edge, retrying while the schema reaches every service.
test('NebulaGraph live: creates the check space', async (t) => {
  if (!e.text('HOST')) return t.skip('NEBULAGRAPH_HOST is not set (no NebulaGraph server configured)');
  if (!(await reachable(e.text('HOST'), e.number('PORT', 9669)))) return t.skip('NebulaGraph is not reachable');
  const plain = connOf('');
  const run = async (statement, tries = 40) => {
    let last;
    for (let i = 0; i < tries; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      last = await query(plain, statement, {});
      if (last.success) return last;
      // eslint-disable-next-line no-await-in-loop
      await sleep(1500);
    }
    assert.fail(`${statement}\n${last.error}`);
    return last;
  };
  // A new cluster has no storage host yet: NEBULAGRAPH_STORAGED (such as
  // nebula-storaged:9779, as graphd and metad reach it) is added once.
  const storaged = e.text('STORAGED');
  if (storaged) {
    const hosts = await run('SHOW HOSTS');
    const [name, port] = storaged.replace(/"/g, '').split(':');
    if (!hosts.data.some((row) => row.Host === name)) await run(`ADD HOSTS "${name}":${Number(port) || 9779}`);
    for (let i = 0; i < 40 && !(await run('SHOW HOSTS')).data.some((row) => row.Host === name && row.Status === 'ONLINE'); i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await sleep(1500);
    }
  }
  await query(plain, `DROP SPACE IF EXISTS ${SPACE}`, {});
  await run(`CREATE SPACE IF NOT EXISTS ${SPACE} (partition_num = 1, replica_factor = 1, vid_type = FIXED_STRING(32))`);
  await run(`USE ${SPACE}; CREATE TAG IF NOT EXISTS live_orders(order_id int64, customer string NOT NULL, amount double, ordered datetime)`);
  await run(`USE ${SPACE}; CREATE EDGE IF NOT EXISTS live_ships(via string)`);
  await run(`USE ${SPACE}; CREATE TAG INDEX IF NOT EXISTS live_orders_index ON live_orders()`);
  await run(`USE ${SPACE}; CREATE EDGE INDEX IF NOT EXISTS live_ships_index ON live_ships()`);
  for (let i = 0; i < 40; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    await run(`USE ${SPACE}; INSERT VERTEX live_orders(order_id, customer, amount, ordered) VALUES
      "1":(1, "ada", 12.5, datetime("2026-01-02T00:00:00")),
      "2":(9007199254740993, "linus", 7.25, datetime("2026-02-03T00:00:00"));
      INSERT EDGE live_ships(via) VALUES "1"->"2"@0:("post")`);
    // eslint-disable-next-line no-await-in-loop
    const check = await query(connOf(SPACE), CHECK, {});
    if (check.success && check.data.length === 2) return undefined;
    // eslint-disable-next-line no-await-in-loop
    await query(connOf(SPACE), 'REBUILD TAG INDEX live_orders_index; REBUILD EDGE INDEX live_ships_index', {});
    // eslint-disable-next-line no-await-in-loop
    await sleep(1500);
  }
  return assert.fail('the check rows did not become readable');
});

suite({
  name: 'NebulaGraph',
  prefix: 'NEBULAGRAPH',
  dir: path.join(__dirname, '..'),
  conn: () => connOf(SPACE),
  checkSql: CHECK,
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['order_id', 'customer', 'amount', 'ordered']);
    assert.deepEqual(result.fields.map((f) => f.dataTypeName), ['INT64', 'STRING', 'DOUBLE', 'DATETIME']);
    assert.deepEqual(rows[0], { order_id: 1, customer: 'ada', amount: 12.5, ordered: '2026-01-02T00:00:00.000000' });
    // Past 2^53: kept as text, every digit.
    assert.equal(rows[1].order_id, '9007199254740993');
  },
  // The inner ORDER BY must hold once the wrapper is taken off.
  notebookSql: 'MATCH (v:live_orders) RETURN v.live_orders.customer AS customer, v.live_orders.amount AS amount ORDER BY amount DESC',
  expectNotebook: (rows) => {
    assert.deepEqual(rows, [
      { customer: 'ada', amount: 12.5 },
      { customer: 'linus', amount: 7.25 },
    ]);
  },
  badSql: 'MATCH (v:no_such_tag) RETURN v LIMIT 1',
  table: { name: 'live_orders', schema: SPACE },
  pickers: [
    {
      channel: 'nebulagraph:list-spaces',
      expect: (items) => {
        assert.ok(hasItem(items, SPACE), JSON.stringify(items));
      },
    },
  ],
  dbt: false,
  extra: ({ it, run, def, conn, notebook }) => {
    it('runs native nGQL: FETCH PROP with a pipe, and GO capped in a notebook cell', async () => {
      const fetched = await run('FETCH PROP ON live_orders "1", "2" YIELD properties(vertex).customer AS customer | ORDER BY $-.customer DESC');
      assert.equal(fetched.success, true, fetched.error);
      assert.deepEqual(fetched.data, [{ customer: 'linus' }, { customer: 'ada' }]);
      const go = await run(notebook('GO FROM "1", "2" OVER live_ships BIDIRECT YIELD dst(edge) AS d', 1));
      assert.equal(go.success, true, go.error);
      assert.equal(go.data.length, 1);
    });

    it('shows a vertex, an edge and a path as readable text', async () => {
      const result = await run(
        'MATCH p = (a:live_orders)-[e:live_ships]->(b) WHERE id(a) == "1" RETURN a, e, p',
      );
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.fields.map((f) => f.dataTypeName), ['VERTEX', 'EDGE', 'PATH']);
      assert.equal(result.data[0].a, '("1" :live_orders{amount: 12.5, customer: "ada", order_id: 1, ordered: 2026-01-02T00:00:00.000000})');
      assert.equal(result.data[0].e, '[:live_ships "1"->"2" @0 {via: "post"}]');
      assert.match(result.data[0].p, /^<\("1" :live_orders\{.*\}\)-\[:live_ships@0 \{via: "post"\}\]->\("2" :live_orders\{.*\}\)>$/);
    });

    it('a write answers a status row, and a bad statement has NebulaGraph\'s words', async () => {
      const write = await run('UPSERT VERTEX ON live_orders "1" SET amount = 12.5');
      assert.equal(write.success, true, write.error);
      assert.equal(write.data[0].status, 'OK');
      const sql = await run('SELECT * FROM live_orders');
      assert.equal(sql.success, false);
      assert.match(sql.error, /not SQL/);
      const missing = await def.query({ ...conn, space: 'studio_live_no_such_space' }, 'YIELD 1', {});
      assert.match(missing.error, /SpaceNotFound/);
    });

    it('a wrong password is refused', async (t) => {
      try {
        await def.test({ ...conn, password: `${conn.password}-wrong` });
      } catch (error) {
        assert.match(error.message, /refused the sign-in/);
        return;
      }
      t.skip('this server does not check passwords (--enable_authorize is off)');
    });

    it('shows the tag and the edge type with their keys and typed properties', async () => {
      const { tables } = await def.extractSchema(conn);
      const orders = tables.find((t) => t.schema === SPACE && t.name === 'live_orders');
      assert.deepEqual(orders.columns.map((c) => `${c.name}:${c.typeName}`), [
        '_vid:fixed_string(32)',
        'order_id:int64',
        'customer:string',
        'amount:double',
        'ordered:datetime',
      ]);
      assert.equal(orders.columns[0].primaryKey, true);
      assert.equal(orders.columns.find((c) => c.name === 'customer').nullable, false);
      assert.ok(orders.columns[0].columnProperties.some((p) => p.key === 'index' && p.value === 'live_orders_index'));
      const ships = tables.find((t) => t.schema === SPACE && t.name === 'live_ships');
      assert.deepEqual(ships.columns.map((c) => c.name), ['_src', '_dst', '_rank', 'via']);
    });

    it('runs the Data tree menu\'s SQL on a tag and an edge type', async () => {
      const rows = await run(`SELECT * FROM \`${SPACE}\`.\`live_orders\` LIMIT 100`);
      assert.equal(rows.success, true, rows.error);
      assert.deepEqual(Object.keys(rows.data[0]), ['_vid', 'order_id', 'customer', 'amount', 'ordered']);
      const count = await run(`SELECT COUNT(*) AS total_rows FROM \`${SPACE}\`.\`live_ships\``);
      assert.deepEqual(count.data, [{ total_rows: 1 }]);
      const byValue = await run(`SELECT \`customer\`, COUNT(*) AS total_rows FROM \`${SPACE}\`.\`live_orders\` GROUP BY \`customer\` ORDER BY total_rows DESC LIMIT 10`);
      assert.equal(byValue.data.length, 2);
    });

    it('Stop answers at once while a query runs', async () => {
      let cancel = null;
      const running = def.query(conn, SLOW, { onCancelable: (fn) => (cancel = fn) });
      await sleep(1500);
      assert.equal(typeof cancel, 'function');
      const early = await Promise.race([running, sleep(10).then(() => 'running')]);
      assert.equal(early, 'running', JSON.stringify(early));
      const stopped = Date.now();
      await cancel();
      const answer = await running;
      assert.ok(Date.now() - stopped < 1000, 'Stop took too long');
      assert.deepEqual(answer, { success: false, error: 'Query cancelled' });
    });

    it('KILL QUERY from the same session ends the server query', async () => {
      const session = await openSession(conn);
      try {
        await session.connection.execute(session.sessionId, `USE ${SPACE}`);
        const running = session.connection.execute(session.sessionId, SLOW);
        await sleep(1000);
        assert.equal(await killQueries(conn, session.sessionId), 1);
        const answer = await running;
        assert.match(String(answer.errorMsg), /killed/i);
      } finally {
        session.close();
      }
    });
  },
  teardown: [`DROP SPACE IF EXISTS ${SPACE}`],
});
