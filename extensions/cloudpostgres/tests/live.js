// Live tests against a PostgreSQL server reached over TLS, standing in for a
// cloud service: the `postgres` Docker image with TLS on (a certificate from
// your own test CA, made for the name `localhost`) and plain TCP refused, as
// on RDS with rds.force_ssl. See scripts/live/README.md. Not part of
// `npm test`: run `npm run test:live` at the repository root. Skipped unless
// CLOUDPG_HOST is set and the server answers.
//
// What a stand-in cannot show: AWS IAM tokens accepted by RDS, Google and
// Entra tokens accepted by Cloud SQL and Azure, and the server check's
// detection of the services. Token sign-in is exercised here with stand-in
// `gcloud` and `az` programs that print the password: the path from the CLI
// to the connection is real, the token is not.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { suite, hasItem, findDbt, dbtDebug } = require('../../../scripts/live/harness.cjs');

const schema = process.env.CLOUDPG_SCHEMA || 'studio_live';
const IAM_USER = 'studio_live_iam';
const IAM_PASSWORD = 'studio-live-iam-pw';

// A stand-in CLI: prints the token (the password here) and counts its runs.
const stubs = fs.mkdtempSync(path.join(os.tmpdir(), 'cloudpg-live-'));
const makeStub = (name, token) => {
  const file = path.join(stubs, name);
  const counter = path.join(stubs, `${name}.count`);
  fs.writeFileSync(
    file,
    `#!${process.execPath}\nconst fs = require('fs');\nconst c = ${JSON.stringify(counter)};\n` +
      'fs.writeFileSync(c, String((fs.existsSync(c) ? Number(fs.readFileSync(c, "utf8")) : 0) + 1));\n' +
      `process.stdout.write(${JSON.stringify(`${token}\n`)});\n`,
  );
  fs.chmodSync(file, 0o755);
  return { file, runs: () => (fs.existsSync(counter) ? Number(fs.readFileSync(counter, 'utf8')) : 0) };
};

suite({
  name: 'Cloud PostgreSQL',
  prefix: 'CLOUDPG',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'cloudpostgres',
    name: 'live',
    provider: 'other',
    host: e.text('HOST'),
    port: e.number('PORT', 5432),
    username: e.text('USER', 'postgres'),
    password: e.text('PASSWORD', ''),
    database: e.text('DATABASE', 'postgres'),
    schema,
    auth: 'password',
    sslmode: e.text('SSLMODE', 'verify-full'),
    caSource: e.has('CA_FILE') ? 'file' : 'system',
    // A relative path is from the repository root (scripts/live/local.env).
    sslrootcert: e.has('CA_FILE') ? path.resolve(path.join(__dirname, '..', '..', '..'), e.text('CA_FILE')) : '',
  }),
  setupConn: (conn) => ({ ...conn, schema: 'public' }),
  setup: [
    `CREATE SCHEMA IF NOT EXISTS ${schema}`,
    `DROP VIEW IF EXISTS ${schema}.live_totals`,
    `DROP TABLE IF EXISTS ${schema}.live_orders`,
    `CREATE TABLE ${schema}.live_orders (id BIGINT PRIMARY KEY, customer TEXT, amount NUMERIC(10,2), ordered DATE)`,
    `INSERT INTO ${schema}.live_orders VALUES (1, 'ada', 12.50, '2026-01-02'), (9007199254740993, 'linus', 7.25, '2026-02-03')`,
    `CREATE VIEW ${schema}.live_totals AS SELECT customer, sum(amount) AS total FROM ${schema}.live_orders GROUP BY customer`,
    // A user granted rds_iam, as on RDS (here it still signs in with a password).
    `DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rds_iam') THEN CREATE ROLE rds_iam; END IF; END $$`,
    `DROP ROLE IF EXISTS ${IAM_USER}`,
    `CREATE ROLE ${IAM_USER} LOGIN PASSWORD '${IAM_PASSWORD}' IN ROLE rds_iam`,
  ],
  checkSql: 'SELECT id, customer, amount, ordered FROM live_orders ORDER BY customer',
  expect: (rows, result) => {
    assert.equal(rows.length, 2);
    assert.deepEqual(result.fields.map((f) => f.name), ['id', 'customer', 'amount', 'ordered']);
    assert.equal(rows[0].amount, '12.50');
    assert.equal(rows[0].ordered, '2026-01-02');
    assert.equal(String(rows[1].id), '9007199254740993');
  },
  notebookSql: 'SELECT customer, total FROM live_totals ORDER BY total DESC',
  expectNotebook: (rows) => assert.deepEqual(rows.map((row) => row.customer), ['ada', 'linus']),
  table: { schema, name: 'live_orders' },
  pickers: [
    {
      channel: 'cloudpostgres:list-schemas',
      expect: (items) => {
        assert.ok(hasItem(items, schema), JSON.stringify(items));
        ['pg_catalog', 'information_schema', 'pg_toast'].forEach((name) => assert.ok(!hasItem(items, name), name));
      },
    },
    {
      channel: 'cloudpostgres:list-databases',
      expect: (items) => {
        assert.ok(hasItem(items, 'postgres'), JSON.stringify(items));
        ['template0', 'template1'].forEach((name) => assert.ok(!hasItem(items, name), name));
      },
    },
  ],
  extra: ({ it, def, conn, ext, e }) => {
    const host = conn.host;
    const byName = host === 'localhost';

    it('the server check shows the TLS session and a plain PostgreSQL server', async () => {
      const answer = await ext.invoke('cloudpostgres:check', conn);
      assert.equal(answer.ok, true, answer.error);
      const { result } = answer;
      assert.ok(result.tls && /^TLSv1\.[23]$/.test(result.tls.version), JSON.stringify(result.tls));
      assert.ok(result.tls.cipher);
      assert.equal(result.platform, null);
      assert.equal(result.readOnly, false);
      assert.equal(result.rdsIam, false, 'a superuser is not counted as a member of rds_iam');
      assert.match(result.lines[1], /^TLS TLSv1\.[23] .*SSL mode verify-(full|ca)$/);
    });

    it('the server check sees a user granted rds_iam', async () => {
      const answer = await ext.invoke('cloudpostgres:check', { ...conn, username: IAM_USER, password: IAM_PASSWORD });
      assert.equal(answer.ok, true, answer.error);
      assert.equal(answer.result.rdsIam, true);
      assert.match(answer.result.lines.join('\n'), /member of rds_iam/);
    });

    it('verify-full refuses an address the certificate does not name; verify-ca takes it', async (t) => {
      if (!byName || !e.has('CA_FILE')) return t.skip('needs CLOUDPG_HOST=localhost and CLOUDPG_CA_FILE');
      const byIp = { ...conn, host: '127.0.0.1' };
      await assert.rejects(def.test({ ...byIp, sslmode: 'verify-full' }), /does not match certificate[\s\S]*verify-ca/);
      assert.equal(await def.test({ ...byIp, sslmode: 'verify-ca' }), true);
    });

    it('the wrong CA is refused with the name of the CA that was tried', async (t) => {
      if (!e.has('CA_FILE')) return t.skip('needs CLOUDPG_CA_FILE (a server with its own CA)');
      await assert.rejects(def.test({ ...conn, caSource: 'aws-rds' }), /not signed by the Amazon RDS CA bundle/);
      await assert.rejects(def.test({ ...conn, caSource: 'system' }), /not signed by the public root certificates/);
      assert.equal(await def.test({ ...conn, sslmode: 'require' }), true);
    });

    it('a plain TCP login is refused with a hint to turn TLS on', async (t) => {
      if (!e.flag('FORCES_SSL')) return t.skip('needs CLOUDPG_FORCES_SSL=1 (pg_hba refuses hostnossl)');
      await assert.rejects(def.test({ ...conn, sslmode: 'disable' }), /no encryption[\s\S]*only takes TLS/);
    });

    it('token sign-in runs gcloud / az for every new connection (stand-in CLIs)', async () => {
      const gcloud = makeStub('gcloud', conn.password);
      const az = makeStub('az', conn.password);
      const viaGoogle = { ...conn, auth: 'gcp-iam', password: 'wrong', gcloudPath: gcloud.file };
      assert.equal(await def.test(viaGoogle), true);
      assert.equal(await def.test(viaGoogle), true);
      assert.equal(gcloud.runs(), 2);
      const viaAzure = { ...conn, schema: 'public', auth: 'azure-entra', password: 'wrong', azPath: az.file };
      const result = await def.query(viaAzure, 'SELECT current_user AS who', {});
      assert.equal(result.success, true, result.error);
      assert.equal(az.runs(), 1);
      const token = await ext.invoke('cloudpostgres:token', viaAzure);
      assert.equal(token.ok, true, token.error);
      assert.equal(token.token, conn.password);
      const bad = await def.query({ ...viaGoogle, schema: 'public', gcloudPath: path.join(stubs, 'missing') }, 'SELECT 1', {});
      assert.equal(bad.success, false);
      assert.match(bad.error, /gcloud was not found/);
    });

    it('dbt debug passes with the token profile (pass from db-token-<name>)', async (t) => {
      const support = def.integrations['rosetta.dbt'];
      const found = findDbt('postgres', 'CLOUDPG');
      if (!found.dbt) return t.skip(found.reason);
      const answer = dbtDebug(support, { ...conn, auth: 'gcp-iam', password: '', token: conn.password }, found.dbt);
      assert.match(JSON.stringify(answer.output_profile), /db-token-live/);
      assert.equal(answer.status, 0, answer.output.split('\n').slice(-30).join('\n'));
      assert.match(answer.output, /All checks passed/);
    });

    it('Stop ends a running statement', async () => {
      let cancel = null;
      const started = Date.now();
      const running = def.query(conn, 'SELECT pg_sleep(20)', { onCancelable: (fn) => (cancel = fn) });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      assert.equal(typeof cancel, 'function');
      await cancel();
      assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
      assert.ok(Date.now() - started < 15000, 'took too long');
      assert.equal((await def.query(conn, 'SELECT 1 AS one')).success, true);
    });
  },
  teardown: [
    `DROP VIEW IF EXISTS ${schema}.live_totals`,
    `DROP TABLE IF EXISTS ${schema}.live_orders`,
    `DROP SCHEMA IF EXISTS ${schema}`,
    `DROP ROLE IF EXISTS ${IAM_USER}`,
    `DROP ROLE IF EXISTS rds_iam`,
  ],
});

process.on('exit', () => fs.rmSync(stubs, { recursive: true, force: true }));
