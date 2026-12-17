// Live tests against a MySQL server reached over TLS, standing in for a
// cloud service: Percona Server 8.0 with TLS on (a certificate from your own
// test CA, made for the name `localhost`), require_secure_transport=ON as on
// the clouds, and a user that signs in with a token sent in clear text
// (auth_pam_compat, which asks for mysql_clear_password as RDS IAM users and
// Entra users do). See scripts/live/README.md and scripts/live/cloudmysql/.
// Not part of `npm test`: run `npm run test:live` at the repository root.
// Skipped unless CLOUDMYSQL_HOST is set and the server answers.
//
// What a stand-in cannot show: tokens accepted by RDS, Cloud SQL and Azure,
// and the server check's detection of the services. The stand-in's PAM
// check accepts the fixed token of the stand-in `gcloud` and `az` programs,
// and an RDS IAM token by its shape (signed for this user, with a
// signature); the signature itself is checked by the unit tests.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { suite, hasItem, findDbt, dbtDebug } = require('../../../scripts/live/harness.cjs');

const database = process.env.CLOUDMYSQL_DATABASE || 'studio_live';
const NATIVE_USER = 'studio_live_native';
const NATIVE_PASSWORD = 'studio-live-native-pw';

// A stand-in CLI: prints the token and counts its runs.
const stubs = fs.mkdtempSync(path.join(os.tmpdir(), 'cloudmysql-live-'));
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
  name: 'Cloud MySQL',
  prefix: 'CLOUDMYSQL',
  dir: path.join(__dirname, '..'),
  conn: (e) => ({
    type: 'cloudmysql',
    name: 'live',
    provider: 'other',
    host: e.text('HOST'),
    port: e.number('PORT', 3306),
    username: e.text('USER', 'root'),
    password: e.text('PASSWORD', ''),
    database,
    auth: 'password',
    sslmode: e.text('SSLMODE', 'VERIFY_IDENTITY'),
    caSource: e.has('CA_FILE') ? 'file' : 'system',
    // A relative path is from the repository root (scripts/live/local.env).
    sslca: e.has('CA_FILE') ? path.resolve(path.join(__dirname, '..', '..', '..'), e.text('CA_FILE')) : '',
  }),
  // The check database does not exist yet on a new server.
  setupConn: (conn) => ({ ...conn, database: 'information_schema' }),
  setup: [
    `CREATE DATABASE IF NOT EXISTS ${database}`,
    `DROP VIEW IF EXISTS ${database}.live_totals`,
    `DROP TABLE IF EXISTS ${database}.live_orders`,
    `CREATE TABLE ${database}.live_orders (id BIGINT PRIMARY KEY, customer VARCHAR(40), amount DECIMAL(10,2), ordered DATE)`,
    `INSERT INTO ${database}.live_orders VALUES (1, 'ada', 12.50, '2026-01-02'), (9007199254740993, 'linus', 7.25, '2026-02-03')`,
    `CREATE VIEW ${database}.live_totals AS SELECT customer, sum(amount) AS total FROM ${database}.live_orders GROUP BY customer`,
    // A user with mysql_native_password, which (unlike caching_sha2_password)
    // reaches require_secure_transport's own error over plain TCP.
    `DROP USER IF EXISTS '${NATIVE_USER}'@'%'`,
    `CREATE USER '${NATIVE_USER}'@'%' IDENTIFIED WITH mysql_native_password BY '${NATIVE_PASSWORD}'`,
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
  table: { schema: database, name: 'live_orders' },
  pickers: [
    {
      channel: 'cloudmysql:list-databases',
      args: (conn) => [{ ...conn, database: '' }],
      expect: (items) => {
        assert.ok(hasItem(items, database), JSON.stringify(items));
        ['mysql', 'sys', 'information_schema', 'performance_schema'].forEach((name) => assert.ok(!hasItem(items, name), name));
      },
    },
  ],
  extra: ({ it, def, conn, ext, e }) => {
    const byName = conn.host === 'localhost';
    const tokenUser = e.text('TOKEN_USER');
    const token = e.text('TOKEN');
    const viaToken = (extra) => ({ ...conn, username: tokenUser, password: 'wrong', ...extra });

    it('the server check shows the TLS session, TLS-only, not read-only, the sign-in plugin', async () => {
      const answer = await ext.invoke('cloudmysql:check', conn);
      assert.equal(answer.ok, true, answer.error);
      const { result } = answer;
      assert.ok(result.tls && /^TLSv1\.[23]$/.test(result.tls.version), JSON.stringify(result.tls));
      assert.ok(result.tls.cipher);
      assert.equal(result.platform, null);
      assert.equal(result.readOnly, false);
      assert.equal(result.secureTransportOnly, e.flag('FORCES_SSL'));
      assert.equal(result.plugin, 'caching_sha2_password');
      assert.equal(result.tokenUser, false);
      assert.match(result.lines[1], /^TLS TLSv1\.[23] .*SSL mode VERIFY_(IDENTITY|CA)$/);
    });

    it('a read-only server is seen as one (super_read_only on the stand-in)', async () => {
      const root = { ...conn, database: 'information_schema' };
      assert.equal((await def.query(root, 'SET GLOBAL super_read_only = ON')).success, true);
      try {
        const answer = await ext.invoke('cloudmysql:check', conn);
        assert.equal(answer.ok, true, answer.error);
        assert.equal(answer.result.readOnly, true);
        assert.match(answer.result.lines.join('\n'), /Read-only/);
      } finally {
        await def.query(root, 'SET GLOBAL super_read_only = OFF');
        await def.query(root, 'SET GLOBAL read_only = OFF');
      }
    });

    it('VERIFY_IDENTITY refuses an IP address and a name not on the certificate; VERIFY_CA takes them', async (t) => {
      if (!byName || !e.has('CA_FILE')) return t.skip('needs CLOUDMYSQL_HOST=localhost and CLOUDMYSQL_CA_FILE');
      await assert.rejects(def.test({ ...conn, host: '127.0.0.1' }), /not an IP address/);
      assert.equal(await def.test({ ...conn, host: '127.0.0.1', sslmode: 'VERIFY_CA' }), true);
      const alt = e.text('ALT_HOST');
      if (!alt) return;
      await assert.rejects(def.test({ ...conn, host: alt }), /altnames[\s\S]*VERIFY_CA/);
      assert.equal(await def.test({ ...conn, host: alt, sslmode: 'VERIFY_CA' }), true);
    });

    it('the wrong CA is refused with the name of the CA that was tried', async (t) => {
      if (!e.has('CA_FILE')) return t.skip('needs CLOUDMYSQL_CA_FILE (a server with its own CA)');
      await assert.rejects(def.test({ ...conn, caSource: 'aws-rds' }), /not signed by the Amazon RDS CA bundle/);
      await assert.rejects(def.test({ ...conn, caSource: 'system' }), /not signed by the public root certificates/);
      assert.equal(await def.test({ ...conn, sslmode: 'REQUIRED' }), true);
    });

    it('a plain TCP login is refused with a hint to turn TLS on', async (t) => {
      if (!e.flag('FORCES_SSL')) return t.skip('needs CLOUDMYSQL_FORCES_SSL=1 (require_secure_transport=ON)');
      // caching_sha2_password asks for TLS before the password goes (unless the
      // server has this user in its cache); either way the hint says TLS.
      await assert.rejects(def.test({ ...conn, sslmode: 'DISABLED' }), /(caching_sha2_password|only takes TLS)[\s\S]*VERIFY_IDENTITY/);
      await assert.rejects(
        def.test({ ...conn, sslmode: 'DISABLED', username: NATIVE_USER, password: NATIVE_PASSWORD }),
        /insecure transport[\s\S]*only takes TLS/,
      );
    });

    it('token sign-in runs gcloud / az for every new connection; the token goes in clear text over TLS', async (t) => {
      if (!tokenUser || !token) return t.skip('needs CLOUDMYSQL_TOKEN_USER and CLOUDMYSQL_TOKEN (a user checked by the stand-in PAM service)');
      const gcloud = makeStub('gcloud', token);
      const az = makeStub('az', token);
      const viaGoogle = viaToken({ auth: 'gcp-iam', gcloudPath: gcloud.file });
      assert.equal(await def.test(viaGoogle), true);
      assert.equal(await def.test(viaGoogle), true);
      assert.equal(gcloud.runs(), 2);
      const viaAzure = viaToken({ auth: 'azure-entra', azPath: az.file });
      const result = await def.query(viaAzure, 'SELECT CURRENT_USER() AS who, @@ssl_cipher IS NOT NULL AS tls', {});
      assert.equal(result.success, true, result.error);
      assert.match(result.data[0].who, new RegExp(`^${tokenUser}@`));
      assert.equal(az.runs(), 1);
      const answer = await ext.invoke('cloudmysql:token', viaAzure);
      assert.equal(answer.ok, true, answer.error);
      assert.equal(answer.token, token);
      const check = await ext.invoke('cloudmysql:check', viaAzure);
      assert.equal(check.ok, true, check.error);
      assert.equal(check.result.plugin, 'auth_pam_compat');
      assert.equal(check.result.tokenUser, true);
      assert.match(check.result.lines.join('\n'), /with a token[\s\S]*clear text \(PAM\)/);
      const bad = await def.query({ ...viaGoogle, gcloudPath: path.join(stubs, 'missing') }, 'SELECT 1', {});
      assert.equal(bad.success, false);
      assert.match(bad.error, /gcloud was not found/);
      const refused = makeStub('gcloud-old', 'an-expired-token');
      await assert.rejects(def.test(viaToken({ auth: 'gcp-iam', gcloudPath: refused.file })), /Access denied[\s\S]*cloudsql_iam_authentication/);
    });

    it('a password sign-in for a token user says to pick the token sign-in', async (t) => {
      if (!tokenUser) return t.skip('needs CLOUDMYSQL_TOKEN_USER');
      await assert.rejects(def.test({ ...conn, username: tokenUser, password: token || 'x' }), /mysql_clear_password[\s\S]*token sign-in/);
    });

    it('an AWS IAM token signed by the extension is sent and taken (stand-in checks its shape)', async (t) => {
      if (!tokenUser || !byName) return t.skip('needs CLOUDMYSQL_TOKEN_USER and CLOUDMYSQL_HOST=localhost');
      const iam = viaToken({
        auth: 'aws-iam',
        awsRegion: 'us-east-1',
        awsAccessKeyId: 'AKIDEXAMPLE',
        awsSecretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
      });
      assert.equal(await def.test(iam), true);
      const answer = await ext.invoke('cloudmysql:token', iam);
      assert.equal(answer.ok, true, answer.error);
      assert.equal(answer.minutes, 15);
      assert.match(answer.token, new RegExp(`^localhost:${conn.port}/\\?Action=connect&DBUser=${tokenUser}&X-Amz-Algorithm=AWS4-HMAC-SHA256&`));
    });

    it('dbt debug passes with the token profile (password from db-token-<name>)', async (t) => {
      if (!tokenUser || !token) return t.skip('needs CLOUDMYSQL_TOKEN_USER and CLOUDMYSQL_TOKEN');
      const support = def.integrations['rosetta.dbt'];
      const found = findDbt('mysql', 'CLOUDMYSQL');
      if (!found.dbt) return t.skip(found.reason);
      const answer = dbtDebug(support, viaToken({ auth: 'gcp-iam', password: '', token }), found.dbt);
      assert.match(JSON.stringify(answer.output_profile), /db-token-live/);
      assert.equal(answer.status, 0, answer.output.split('\n').slice(-30).join('\n'));
      assert.match(answer.output, /All checks passed/);
    });

    it('Stop ends a running statement (KILL QUERY from a second connection)', async () => {
      let cancel = null;
      const started = Date.now();
      const running = def.query(conn, 'SELECT SLEEP(20) AS slept', { onCancelable: (fn) => (cancel = fn) });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      assert.equal(typeof cancel, 'function');
      await cancel();
      assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
      assert.ok(Date.now() - started < 15000, 'took too long');
      assert.equal((await def.query(conn, 'SELECT 1 AS one')).success, true);
    });

    it('Stop works for a token user too (the second connection gets its own token)', async (t) => {
      if (!tokenUser || !token) return t.skip('needs CLOUDMYSQL_TOKEN_USER and CLOUDMYSQL_TOKEN');
      const az = makeStub('az-stop', token);
      const viaAzure = viaToken({ auth: 'azure-entra', azPath: az.file });
      let cancel = null;
      const running = def.query(viaAzure, 'SELECT SLEEP(20)', { onCancelable: (fn) => (cancel = fn) });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await cancel();
      assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
      assert.equal(az.runs(), 2);
    });
  },
  teardown: [
    `DROP VIEW IF EXISTS ${database}.live_totals`,
    `DROP TABLE IF EXISTS ${database}.live_orders`,
    `DROP USER IF EXISTS '${NATIVE_USER}'@'%'`,
  ],
});

process.on('exit', () => fs.rmSync(stubs, { recursive: true, force: true }));
