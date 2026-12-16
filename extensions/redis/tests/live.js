// Live tests against a real Redis (or Valkey, Redis Stack, Redis Cloud ...).
// Not part of `npm test`: run `npm run test:live` at the repository root.
// Skipped unless REDIS_HOST is set and the server answers. REDIS_PASSWORD
// (and REDIS_USER, for an ACL user) sign in; REDIS_DATABASE picks the
// database (0 by default); REDIS_URI, when set, is used as the connection
// string instead of host and port (HOST is still needed for the
// reachability check); REDIS_TLS and REDIS_TRUST_CERT turn on TLS.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const database = Number(process.env.REDIS_DATABASE || 0);
const KEYS = 'live_user:1 live_user:2 live_big live_scores live_stream live_list live_bin live_session:a live_doc:1';

// The server's connections, from CLIENT LIST: { id, cmd } each.
const clientList = async (run) => {
  const result = await run('CLIENT LIST');
  assert.equal(result.success, true, result.error);
  return String(result.data[0].value)
    .split('\n')
    .filter(Boolean)
    .map((line) => Object.fromEntries(line.split(' ').map((part) => [part.slice(0, part.indexOf('=')), part.slice(part.indexOf('=') + 1)])));
};

suite({
  name: 'Redis',
  prefix: 'REDIS',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'redis',
    name: 'live',
    connectionString: e.text('URI', ''),
    host: e.text('HOST'),
    port: e.number('PORT', 6379),
    username: e.text('USER', ''),
    password: e.text('PASSWORD', ''),
    database,
    ssl: e.flag('TLS'),
    trustServerCertificate: e.flag('TRUST_CERT'),
  }),
  // Redis commands, not SQL.
  setup: [
    `DEL ${KEYS}`,
    'HSET live_user:1 name ada city London visits 3',
    'HSET live_user:2 name "linus t" lang C',
    'SET live_big 9007199254740993',
    'ZADD live_scores 12.5 ada 7.25 linus',
    'XADD live_stream 1-1 event signup user ada',
    'RPUSH live_list a b c',
    'SET live_bin "\\xff\\x00ok"',
    'SET live_session:a token EX 3600',
  ],
  checkSql: 'HGETALL live_user:1',
  expect: (rows, result) => {
    assert.deepEqual(result.fields.map((f) => f.name), ['field', 'value']);
    assert.deepEqual(rows, [
      { field: 'name', value: 'ada' },
      { field: 'city', value: 'London' },
      { field: 'visits', value: '3' },
    ]);
  },
  notebookSql: 'LRANGE live_list 0 -1',
  expectNotebook: (rows) => assert.deepEqual(rows.map((row) => row.value), ['a', 'b', 'c']),
  badSql: 'LPUSH live_user:1 x',
  table: { schema: `db${database}`, name: 'live_user' },
  pickers: [{ channel: 'redis:list-databases', expect: (items) => assert.ok(hasItem(items, String(database)), JSON.stringify(items)) }],
  teardown: [`DEL ${KEYS}`, 'ACL DELUSER studio_live_reader', 'SELECT 3\nDEL live_other:1'],
  dbt: false,
  extra: ({ it, run, def, conn, notebook }) => {
    it('notebook cap: one row of three', async () => {
      const result = await run(notebook('LRANGE live_list 0 -1', 1));
      assert.equal(result.success, true, result.error);
      assert.deepEqual(result.data, [{ index: 0, value: 'a' }]);
    });

    it('values: int64 exact, scores, binary, a stream, SCAN pages and a transaction', async () => {
      assert.deepEqual((await run('INCRBY live_big 0')).data, [{ value: '9007199254740993' }]);
      assert.deepEqual((await run('GET live_big')).data, [{ value: '9007199254740993' }]);
      assert.deepEqual((await run('ZRANGE live_scores 0 -1 WITHSCORES')).data, [{ member: 'linus', score: 7.25 }, { member: 'ada', score: 12.5 }]);
      assert.deepEqual((await run('GET live_bin')).data, [{ value: '"\\xff\\x00ok"' }]);
      assert.deepEqual((await run('XRANGE live_stream - +')).data, [{ id: '1-1', event: 'signup', user: 'ada' }]);
      const scan = await run('SCAN 0 MATCH live_user:* COUNT 1000');
      assert.deepEqual(scan.data.map((row) => row.key).sort(), ['live_user:1', 'live_user:2']);
      assert.equal(scan.fields[1].name, 'next_cursor');
      const tx = await run('MULTI\nINCR live_counter_tx\nINCR live_counter_tx\nEXEC\nDEL live_counter_tx');
      assert.deepEqual(tx.data, [{ value: 1 }]);
      const exec = await run('MULTI\nINCR live_counter_tx\nEXEC');
      assert.deepEqual(exec.data, [{ index: 0, value: 1 }]);
      await run('DEL live_counter_tx');
      const info = await run('INFO server');
      assert.ok(info.data.some((row) => row.field === 'redis_version'), JSON.stringify(info.data.slice(0, 3)));
    });

    it('redis-cli quoting: spaces, escapes and single quotes reach Redis as typed', async () => {
      const result = await run('SET live_doc:1 \'{"a": "b c"}\'\nGET live_doc:1');
      assert.deepEqual(result.data, [{ value: '{"a": "b c"}' }]);
      const escaped = await run('SET live_doc:1 "tab\\there \\"q\\""\nGET live_doc:1');
      assert.deepEqual(escaped.data, [{ value: 'tab\there "q"' }]);
      const bad = await run('GET "live_doc:1');
      assert.equal(bad.success, false);
      assert.match(bad.error, /not closed/);
    });

    it('FLUSHALL, FLUSHDB, MONITOR and SUBSCRIBE are refused; the keys stay', async () => {
      for (const command of ['FLUSHALL', 'FLUSHDB', 'MONITOR', 'SUBSCRIBE news', 'SHUTDOWN', 'DEBUG SLEEP 1']) {
        const result = await run(command);
        assert.equal(result.success, false, command);
        assert.match(result.error, /is not run from Studio/);
      }
      assert.deepEqual((await run('EXISTS live_user:1')).data, [{ value: 1 }]);
    });

    it('the Data tree: key groups with type, ttl and sampled hash fields', async () => {
      const { tables } = await def.extractSchema(conn);
      const schema = `db${database}`;
      const users = tables.find((t) => t.schema === schema && t.name === 'live_user');
      assert.deepEqual(users.columns.slice(0, 3).map((c) => [c.name, c.typeName]), [['key', 'string'], ['type', 'hash'], ['ttl', 'integer']]);
      assert.deepEqual(users.columns.slice(3).map((c) => c.name).sort(), ['city', 'lang', 'name', 'visits']);
      assert.equal(users.columns[0].primaryKey, true);
      const loose = tables.find((t) => t.schema === schema && t.name === '(no prefix)');
      assert.ok(loose, 'keys without a prefix');
      assert.ok(loose.columns.some((c) => c.name === 'value'));
      const session = tables.find((t) => t.schema === schema && t.name === 'live_session');
      assert.equal(session.columns.find((c) => c.name === 'type').typeName, 'string');
      // The key pattern narrows the tree.
      const narrowed = await def.extractSchema({ ...conn, keyPattern: 'live_user:*' });
      assert.deepEqual(narrowed.tables.filter((t) => t.schema === schema).map((t) => t.name), ['live_user']);
    });

    it('the Data tree menu\'s SQL: rows of a group and its count', async () => {
      const schema = `db${database}`;
      const rows = await run(`SELECT *\nFROM ${schema}.live_user\nLIMIT 100;`);
      assert.equal(rows.success, true, rows.error);
      const byKey = Object.fromEntries(rows.data.map((row) => [row.key, row]));
      assert.deepEqual(byKey['live_user:1'], { key: 'live_user:1', type: 'hash', ttl: null, name: 'ada', city: 'London', visits: '3', lang: null });
      const session = await run(`SELECT * FROM ${schema}.live_session LIMIT 10`);
      assert.equal(session.data[0].value, 'token');
      assert.ok(session.data[0].ttl > 3000 && session.data[0].ttl <= 3600, String(session.data[0].ttl));
      const count = await run(`SELECT COUNT(*) AS total_rows\nFROM ${schema}.live_user;`);
      assert.deepEqual(count.data, [{ total_rows: 2 }]);
      const notebookRows = await run(notebook(`SELECT * FROM ${schema}.live_user LIMIT 100`, 1));
      assert.equal(notebookRows.data.length, 1);
    });

    it('another database: SELECT in a script and db<N> in the Data tree', async () => {
      if (conn.database !== 0) return;
      const set = await run('SELECT 3\nHSET live_other:1 k v');
      assert.equal(set.success, true, set.error);
      // The next query is back in the connection's own database.
      assert.deepEqual((await run('EXISTS live_other:1')).data, [{ value: 0 }]);
      const { tables } = await def.extractSchema(conn);
      assert.ok(tables.some((t) => t.schema === 'db3' && t.name === 'live_other'), 'db3.live_other not in the tree');
      assert.deepEqual((await run('SELECT key, k FROM db3.live_other LIMIT 5')).data, [{ key: 'live_other:1', k: 'v' }]);
      assert.equal((await def.query({ ...conn, database: 3 }, 'HGET live_other:1 k', {})).data[0].value, 'v');
    });

    it('Stop ends a blocked BLPOP at once and its connection is gone on the server', async () => {
      let cancel;
      const started = Date.now();
      const running = def.query(conn, 'BLPOP live_never_filled 30', { onCancelable: (fn) => { cancel = fn; } });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const before = await clientList(run);
      assert.ok(before.some((c) => c.cmd === 'blpop'), JSON.stringify(before.map((c) => c.cmd)));
      await cancel();
      assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
      assert.ok(Date.now() - started < 5000, 'Stop took too long');
      await new Promise((resolve) => setTimeout(resolve, 300));
      const after = await clientList(run);
      assert.ok(!after.some((c) => c.cmd === 'blpop'), JSON.stringify(after.map((c) => c.cmd)));
    });

    it('Stop ends a running Lua script with SCRIPT KILL', async () => {
      let cancel;
      const running = def.query(conn, 'EVAL "local i = 0 while true do i = i + 1 end" 0', { onCancelable: (fn) => { cancel = fn; } });
      await new Promise((resolve) => setTimeout(resolve, 1000));
      const started = Date.now();
      const killing = cancel();
      assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
      assert.ok(Date.now() - started < 500, 'Stop did not answer at once');
      // Redis takes SCRIPT KILL once the script has run for busy-reply-threshold (5 s).
      await killing;
      assert.deepEqual((await run('PING')).data, [{ value: 'PONG' }]);
    });

    it('an ACL user signs in with user name and password; a wrong password reads plainly', async () => {
      if (!conn.password) return;
      const made = await run('ACL SETUSER studio_live_reader on >readerpw ~live_* +@read +@connection');
      assert.equal(made.success, true, made.error);
      const reader = { ...conn, username: 'studio_live_reader', password: 'readerpw' };
      assert.equal(await def.test(reader), true);
      assert.deepEqual((await def.query(reader, 'HGET live_user:1 name', {})).data, [{ value: 'ada' }]);
      const denied = await def.query(reader, 'SET live_user:9 x', {});
      assert.equal(denied.success, false);
      assert.match(denied.error, /permission|NOPERM/i);
      await assert.rejects(def.test({ ...conn, password: `${conn.password}-wrong` }), /refused the sign-in/);
    });

    it('a connection string with the login in the form fields', async () => {
      if (conn.connectionString) return;
      const fromString = { ...conn, connectionString: `redis://${conn.host}:${conn.port || 6379}`, host: '' };
      assert.equal(await def.test(fromString), true);
      const result = await def.query(fromString, 'HLEN live_user:1', {});
      assert.deepEqual(result.data, [{ value: 3 }]);
    });
  },
});
