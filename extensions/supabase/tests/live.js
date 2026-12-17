// Live tests against the PostgreSQL of a Supabase project: the
// `supabase/postgres` Docker image (Supabase's roles, schemas and
// extensions, no pooler), a local Supabase stack, or a hosted project with
// SUPABASE_SSLMODE=require. Not part of `npm test`: run `npm run test:live`
// at the repository root. Skipped unless SUPABASE_HOST is set and the server
// answers.
//
// SUPABASE_MODE picks the connection mode of the main run (direct by
// default). Against a server without a pooler the session and transaction
// modes are also run directly against it: that checks what the extension
// sends in those modes (SET once, SET LOCAL per statement, the protocol
// CancelRequest), not Supavisor itself.
const assert = require('node:assert/strict');
const path = require('node:path');
const { suite, hasItem } = require('../../../scripts/live/harness.cjs');

const schema = process.env.SUPABASE_SCHEMA || 'studio_live';
const HIDDEN = ['auth', 'storage', 'realtime', 'graphql', 'graphql_public', 'extensions', 'vault', 'pgbouncer'];

suite({
  name: 'Supabase',
  prefix: 'SUPABASE',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'supabase',
    name: 'live',
    host: e.text('HOST'),
    port: e.number('PORT', 5432),
    username: e.text('USER', 'postgres'),
    password: e.text('PASSWORD', ''),
    database: e.text('DATABASE', 'postgres'),
    schema,
    sslmode: e.text('SSLMODE', 'disable'),
    mode: e.text('MODE', 'direct'),
  }),
  // The schema does not exist yet on a new server.
  setupConn: (conn) => ({ ...conn, schema: 'public' }),
  setup: [
    `CREATE SCHEMA IF NOT EXISTS ${schema}`,
    `DROP VIEW IF EXISTS ${schema}.live_totals`,
    `DROP TABLE IF EXISTS ${schema}.live_notes`,
    `DROP TABLE IF EXISTS ${schema}.live_orders`,
    `CREATE TABLE ${schema}.live_orders (id BIGINT PRIMARY KEY, customer TEXT, amount NUMERIC(10,2), ordered DATE, ref UUID DEFAULT uuid_generate_v4())`,
    `INSERT INTO ${schema}.live_orders (id, customer, amount, ordered) VALUES (1, 'ada', 12.50, '2026-01-02'), (9007199254740993, 'linus', 7.25, '2026-02-03')`,
    // Row Level Security with two policies, as a Supabase app keeps user data.
    `CREATE TABLE ${schema}.live_notes (id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, order_id BIGINT REFERENCES ${schema}.live_orders(id), author UUID NOT NULL DEFAULT auth.uid(), note TEXT)`,
    `ALTER TABLE ${schema}.live_notes ENABLE ROW LEVEL SECURITY`,
    `CREATE POLICY live_read ON ${schema}.live_notes FOR SELECT TO authenticated USING (author = (select auth.uid()))`,
    `CREATE POLICY live_write ON ${schema}.live_notes FOR INSERT TO authenticated WITH CHECK (author = (select auth.uid()))`,
    `CREATE VIEW ${schema}.live_totals WITH (security_invoker = true) AS SELECT customer, sum(amount) AS total FROM ${schema}.live_orders GROUP BY customer`,
  ],
  // Unqualified: the connection's schema is first on the search path, and
  // extensions (uuid_generate_v4 above) is on it too.
  checkSql: 'SELECT id, customer, amount, ordered FROM live_orders ORDER BY customer',
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['id', 'customer', 'amount', 'ordered']);
    assert.equal(rows[0].customer, 'ada');
    assert.equal(rows[0].amount, '12.50');
    assert.equal(rows[0].ordered, '2026-01-02');
    assert.equal(String(rows[1].id), '9007199254740993');
  },
  notebookSql: 'SELECT customer, total FROM live_totals ORDER BY total DESC',
  expectNotebook: (rows) => {
    assert.deepEqual(rows.map((row) => row.customer), ['ada', 'linus']);
  },
  table: { schema, name: 'live_orders' },
  pickers: [
    {
      channel: 'supabase:list-schemas',
      expect: (items) => {
        assert.ok(hasItem(items, schema), JSON.stringify(items));
        HIDDEN.forEach((name) => assert.ok(!hasItem(items, name), `${name} listed: ${JSON.stringify(items)}`));
      },
    },
    {
      channel: 'supabase:list-schemas',
      args: (conn) => [{ ...conn, showSystemSchemas: true }],
      expect: (items) => {
        ['auth', 'storage', 'extensions', 'vault', 'graphql'].forEach((name) => assert.ok(hasItem(items, name), `${name} missing: ${JSON.stringify(items)}`));
      },
    },
  ],
  extra: ({ it, def, conn, ext }) => {
    it('the server is a Supabase database (roles and schemas)', async () => {
      const result = await def.query(
        conn,
        "SELECT (SELECT count(*) FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role', 'authenticator', 'supabase_admin')) AS roles, " +
          "(SELECT count(*) FROM pg_namespace WHERE nspname IN ('auth', 'storage', 'extensions', 'vault')) AS schemas, current_setting('server_version') AS version",
      );
      assert.equal(result.success, true, result.error);
      assert.equal(result.data[0].roles, '5');
      assert.equal(result.data[0].schemas, '4');
    });

    it('the Data tree marks RLS, policies and security_invoker, and hides Supabase schemas', async () => {
      const { tables } = await def.extractSchema(conn);
      const find = (s, name) => tables.find((t) => t.schema === s && t.name === name);
      const notes = find(schema, 'live_notes');
      assert.deepEqual(notes.columns[0].columnProperties, [
        { key: 'row_level_security', value: 'enabled' },
        { key: 'rls_policies', value: '2' },
      ]);
      assert.equal(notes.columns[0].autoincrement, true);
      assert.deepEqual(notes.columns[1].foreignKeys.map((k) => k.tableName), ['live_orders']);
      assert.deepEqual(find(schema, 'live_orders').columns[0].columnProperties, [
        { key: 'row_level_security', value: 'disabled' },
        { key: 'rls_policies', value: '0' },
      ]);
      const view = find(schema, 'live_totals');
      assert.equal(view.type, 'VIEW');
      assert.deepEqual(view.columns[0].columnProperties, [{ key: 'security_invoker', value: 'true' }]);
      assert.ok(!tables.some((t) => HIDDEN.includes(t.schema)), tables.map((t) => t.schema).join(','));
    });

    it('"Show Supabase system schemas" shows auth.users and the extensions views', async () => {
      const { tables } = await def.extractSchema({ ...conn, showSystemSchemas: true });
      assert.ok(tables.some((t) => t.schema === 'auth' && t.name === 'users'), 'auth.users missing');
      assert.ok(tables.some((t) => t.schema === 'extensions'), 'extensions missing');
      assert.ok(!tables.some((t) => ['pg_catalog', 'information_schema'].includes(t.schema)));
    });

    it('Stop ends a running statement (pg_cancel_backend)', async () => {
      let cancel = null;
      const started = Date.now();
      const running = def.query(conn, 'SELECT pg_sleep(20)', { onCancelable: (fn) => (cancel = fn) });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await cancel();
      assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
      assert.ok(Date.now() - started < 10000, 'took too long');
      assert.equal((await def.query(conn, 'SELECT 1 AS one')).success, true);
    });

    // The session and transaction modes, sent straight to the server.
    const session = { ...conn, mode: 'session' };
    const transaction = { ...conn, mode: 'transaction' };

    it('session mode: SET search_path once, unqualified names, Stop through pg_backend_pid', async () => {
      const result = await def.query(session, "SELECT count(*) AS n, current_setting('search_path') AS path FROM live_orders");
      assert.equal(result.success, true, result.error);
      assert.equal(result.data[0].n, '2');
      assert.equal(result.data[0].path, `${schema}, public, extensions`);
      let cancel = null;
      const running = def.query(session, 'SELECT pg_sleep(20)', { onCancelable: (fn) => (cancel = fn) });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const started = Date.now();
      await cancel();
      assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
      assert.ok(Date.now() - started < 5000, 'took too long');
      assert.equal((await def.query(session, 'SELECT 1 AS one')).success, true);
    });

    it('transaction mode: SET LOCAL per statement leaves nothing on the server connection', async () => {
      const result = await def.query(transaction, "SELECT count(*) AS n, current_setting('search_path') AS path FROM live_orders");
      assert.equal(result.success, true, result.error);
      assert.equal(result.data[0].n, '2');
      assert.equal(result.data[0].path, `${schema}, public, extensions`);
      // The same server connection, asked without the SET LOCAL: Supabase's
      // default search path again.
      const { clients } = ext.main.internals;
      const entry = [...clients.values()].find((item) => item.mode === 'transaction');
      const client = await entry.client;
      const raw = await client.query("SELECT current_setting('search_path') AS path");
      // (The image's default is written "\$user", public, extensions.)
      assert.match(raw.rows[0].path, /^"\\?\$user", public, extensions$/);
      // A statement PostgreSQL refuses in a transaction block goes as it is.
      const vacuum = await def.query(transaction, `VACUUM ${schema}.live_orders`);
      assert.equal(vacuum.success, true, vacuum.error);
      // Notebook cells and several statements still work.
      const many = await def.query(transaction, "SELECT 1; SELECT customer FROM live_orders WHERE customer = 'ada'");
      assert.deepEqual(many.data, [{ customer: 'ada' }]);
    });

    it('transaction mode: Stop sends the protocol CancelRequest and the server cancels', async () => {
      let cancel = null;
      const running = def.query(transaction, 'SELECT pg_sleep(20)', { onCancelable: (fn) => (cancel = fn) });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const started = Date.now();
      await cancel();
      const result = await running;
      assert.deepEqual(result, { success: false, error: 'Query cancelled' });
      // Well within the 5 s grace: the server took the CancelRequest.
      assert.ok(Date.now() - started < 3000, `took ${Date.now() - started} ms`);
      assert.equal((await def.query(transaction, 'SELECT 1 AS one')).success, true);
    });
  },
  teardown: [
    `DROP VIEW IF EXISTS ${schema}.live_totals`,
    `DROP TABLE IF EXISTS ${schema}.live_notes`,
    `DROP TABLE IF EXISTS ${schema}.live_orders`,
  ],
});
