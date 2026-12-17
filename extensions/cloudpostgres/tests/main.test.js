// The main half against a stand-in for node-postgres and for the cloud
// CLIs: what Studio is given, the dbt profile, the JDBC URL, TLS settings,
// the IAM token signer (checked against AWS's documented SigV4 examples and
// tokens made by botocore), token sign-in, results, Stop, errors, the
// server check and the Data tree.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const extension = require('../main.js');
const {
  descriptor,
  dbtSupport,
  rosettaSupport,
  PROVIDERS,
  AWS_CA_FILE,
  toConfig,
  validate,
  test: testConnection,
  query,
  extractSchema,
  listDatabases,
  checkServer,
  platformOf,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  studioPaging,
  closeAllClients,
  clients,
  sslOf,
  detectProvider,
  regionOfHost,
  auroraEndpointKind,
  hostNotes,
  uriEncode,
  signingKey,
  presign,
  rdsAuthToken,
  parseIni,
  awsCredentials,
  fetchToken,
  gcloudToken,
  azureToken,
  runCommand,
  setDriver,
  setTokenDeps,
} = extension.internals;

// ------------------------------------------------- a stand-in driver

// `answer(sql, values, client, options)` gives a pg result or throws. The
// statement 'WAIT' runs until it is cancelled (pg_cancel_backend by process
// id). A password that is a function is called on connect, as pg does.
const makeDriver = (answer) => {
  const created = [];
  const running = new Map();
  let next = 100;
  class Client {
    constructor(config) {
      this.config = config;
      this.processID = (next += 1);
      this.ended = false;
      this.listeners = {};
      created.push(this);
    }
    on(event, fn) {
      this.listeners[event] = fn;
      return this;
    }
    async connect() {
      if (this.config.host === 'unreachable') {
        throw Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:5432'), { code: 'ECONNREFUSED', address: '10.0.0.1', port: 5432 });
      }
      this.usedPassword = typeof this.config.password === 'function' ? await this.config.password() : this.config.password;
    }
    query(textOrOptions, values) {
      const sql = typeof textOrOptions === 'string' ? textOrOptions : textOrOptions.text;
      if (sql === 'WAIT') {
        return new Promise((_resolve, reject) => {
          running.set(this.processID, () =>
            reject(Object.assign(new Error('canceling statement due to user request'), { code: '57014' })),
          );
        });
      }
      if (/pg_cancel_backend/.test(sql)) {
        const stop = running.get(values[0]);
        running.delete(values[0]);
        if (stop) stop();
        return Promise.resolve({ rows: [], fields: [] });
      }
      return new Promise((resolve, reject) =>
        setImmediate(() => {
          try {
            resolve(answer(sql, values, this, textOrOptions));
          } catch (error) {
            reject(error);
          }
        }),
      );
    }
    async end() {
      this.ended = true;
    }
  }
  const types = { getTypeParser: () => (value) => `parsed:${value}` };
  return { Client, types, created };
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cloudpg-test-'));
const caFile = path.join(tmp, 'server-ca.pem');
fs.writeFileSync(caFile, '-----BEGIN CERTIFICATE-----\nTEST\n-----END CERTIFICATE-----\n');

const conn = (extra) => ({
  type: 'cloudpostgres',
  name: 'shop',
  provider: 'aws',
  host: 'shop.c9akciq32.eu-central-1.rds.amazonaws.com',
  port: 5432,
  username: 'analyst',
  password: 'secret',
  database: 'shop',
  schema: 'marts',
  auth: 'password',
  sslmode: 'verify-full',
  caSource: 'aws-rds',
  ...extra,
});

const refs = {
  env: (name) => `{{ env_var("db-${name}-shop") }}`,
  envInt: (name) => `{{ env_var("db-${name}-shop") | int }}`,
};

// Fixed AWS example keys (from AWS's documentation; they sign nothing real).
const EXAMPLE_KEYS = { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY' };

test.afterEach(async () => {
  await closeAllClients();
  setTokenDeps({});
});
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

// ------------------------------------------------------- descriptor

test('describes Cloud PostgreSQL to Studio, with the AWS secrets in the keystore only', () => {
  assert.equal(descriptor.type, 'cloudpostgres');
  assert.equal(descriptor.displayName, 'Cloud PostgreSQL');
  assert.deepEqual(descriptor.sql.rules, { quote: 'double', folding: 'lower', limit: 'limit' });
  assert.equal(descriptor.lineageDialect, 'postgres');
  assert.equal(descriptor.capabilities.dbt, true);
  const keys = descriptor.secrets.map((s) => s.key);
  ['user', 'password', 'token', 'aws-secret', 'aws-session'].forEach((key) => assert.ok(keys.includes(key), key));
  descriptor.secrets.filter((s) => s.key.startsWith('aws-')).forEach((s) => assert.equal(s.exportable, false));
  assert.deepEqual(descriptor.storedKeys, ['aws-secret', 'aws-session']);
});

test('activate registers the connection and the form helpers', async () => {
  const registered = [];
  const handlers = {};
  extension.activate({
    connections: { register: (item) => registered.push(item) },
    ipc: { handle: (name, fn) => (handlers[name] = fn) },
    log: { info() {} },
  });
  assert.equal(registered.length, 1);
  const item = registered[0];
  ['validate', 'test', 'query', 'extractSchema', 'sameTarget', 'nameHint', 'agentHint', 'dispose'].forEach((key) =>
    assert.equal(typeof item[key], 'function', key),
  );
  assert.equal(item.integrations['rosetta.dbt'].adapterPackage, 'dbt-postgres');
  assert.deepEqual(Object.keys(handlers).sort(), [
    'cloudpostgres:check',
    'cloudpostgres:hints',
    'cloudpostgres:list-databases',
    'cloudpostgres:list-schemas',
    'cloudpostgres:token',
  ]);
  setDriver(makeDriver(() => ({ rows: [{ schema_name: 'marts' }, { schema_name: 'public' }] })));
  assert.deepEqual(await handlers['cloudpostgres:list-schemas']({}, conn()), { ok: true, items: ['marts', 'public'] });
  assert.deepEqual(await handlers['cloudpostgres:list-schemas']({}, undefined), { ok: false, error: 'Host is required' });
  const hints = await handlers['cloudpostgres:hints']({}, { host: 'a.cluster-ro-x.us-east-1.rds.amazonaws.com', provider: 'aws' });
  assert.equal(hints.provider, 'aws');
  assert.equal(hints.region, 'us-east-1');
  assert.match(hints.notes[0], /reader endpoint/);
});

test('the bundled driver and the Amazon RDS CA bundle are in the package', () => {
  const pg = require(path.join(__dirname, '..', 'vendor', 'pg.js'));
  assert.equal(typeof pg.Client, 'function');
  const bundle = fs.readFileSync(AWS_CA_FILE, 'utf8');
  assert.ok((bundle.match(/BEGIN CERTIFICATE/g) || []).length > 10);
});

// ---------------------------------------------------------- providers

test('host names tell the cloud, the AWS region and the Aurora endpoint kind', () => {
  assert.equal(detectProvider('db.abc.eu-west-1.rds.amazonaws.com'), 'aws');
  assert.equal(detectProvider('db.abc.cn-north-1.rds.amazonaws.com.cn'), 'aws');
  assert.equal(detectProvider('srv.postgres.database.azure.com'), 'azure');
  assert.equal(detectProvider('10.1.2.3'), null);
  assert.equal(regionOfHost('db.abc.eu-west-1.rds.amazonaws.com'), 'eu-west-1');
  assert.equal(regionOfHost('db.abc.us-gov-west-1.rds.amazonaws.com'), 'us-gov-west-1');
  assert.equal(regionOfHost('db.example.com'), null);
  assert.equal(auroraEndpointKind('app.cluster-abc.us-east-1.rds.amazonaws.com'), 'writer');
  assert.equal(auroraEndpointKind('app.cluster-ro-abc.us-east-1.rds.amazonaws.com'), 'reader');
  assert.equal(auroraEndpointKind('rep.cluster-custom-abc.us-east-1.rds.amazonaws.com'), 'custom');
  assert.equal(auroraEndpointKind('db.abc.us-east-1.rds.amazonaws.com'), null);
});

test('host notes: other cloud, Aurora, Azure user@server, AWS by IP, Cloud SQL Auth Proxy', () => {
  assert.match(hostNotes({ provider: 'azure', host: 'db.abc.us-east-1.rds.amazonaws.com' })[0], /Amazon RDS/);
  assert.match(hostNotes({ provider: 'aws', host: 'a.cluster-abc.us-east-1.rds.amazonaws.com' })[0], /writer/);
  assert.match(hostNotes({ provider: 'azure', host: 's.postgres.database.azure.com', username: 'ana@s' })[0], /Single Server/);
  assert.match(hostNotes({ provider: 'aws', host: '52.1.2.3' })[0], /not its IP/);
  assert.match(hostNotes({ provider: 'gcp', host: '127.0.0.1' })[0], /Auth Proxy/);
  assert.deepEqual(hostNotes({ provider: 'other', host: 'db.example.com', username: 'x' }), []);
});

test('each provider brings its TLS defaults', () => {
  assert.equal(PROVIDERS.aws.caSource, 'aws-rds');
  assert.equal(PROVIDERS.azure.caSource, 'system');
  assert.equal(PROVIDERS.gcp.sslmode, 'verify-ca');
  assert.equal(PROVIDERS.gcp.caSource, 'file');
  // Without a saved provider it is read from the host name.
  assert.equal(toConfig({ host: 's.postgres.database.azure.com', username: 'u' }).ssl.ca, undefined);
  assert.ok(toConfig({ host: 'db.a.us-east-1.rds.amazonaws.com', username: 'u' }).ssl.ca.includes('BEGIN CERTIFICATE'));
});

// --------------------------------------------------------------- TLS

test('TLS settings for each SSL mode and CA source', () => {
  assert.equal(sslOf(conn({ sslmode: 'disable' })), false);
  assert.deepEqual(sslOf(conn({ sslmode: 'require' })), { rejectUnauthorized: false });
  const full = sslOf(conn());
  assert.equal(full.rejectUnauthorized, true);
  assert.equal(full.checkServerIdentity, undefined);
  assert.ok(full.ca.includes('BEGIN CERTIFICATE'));
  const ca = sslOf(conn({ sslmode: 'verify-ca', caSource: 'file', sslrootcert: caFile }));
  assert.match(ca.ca, /TEST/);
  assert.equal(ca.checkServerIdentity(), undefined);
  assert.equal('ca' in sslOf(conn({ caSource: 'system' })), false);
  assert.throws(() => sslOf(conn({ caSource: 'file', sslrootcert: path.join(tmp, 'missing.pem') })), /cannot be read: ENOENT/);
});

test('validate names the field that is wrong, and what TLS a sign-in needs', async () => {
  await validate(conn());
  await validate(conn({ provider: 'gcp', host: '127.0.0.1', auth: 'gcp-iam', sslmode: 'disable' }));
  await assert.rejects(validate(conn({ host: ' ' })), /Host is required/);
  await assert.rejects(validate(conn({ port: 70000 })), /Port must be/);
  await assert.rejects(validate(conn({ username: '' })), /User is required/);
  await assert.rejects(validate(conn({ sslmode: 'prefer' })), /Unknown SSL mode/);
  await assert.rejects(validate(conn({ auth: 'kerberos' })), /Unknown sign-in/);
  await assert.rejects(validate(conn({ auth: 'aws-iam', sslmode: 'disable' })), /needs TLS/);
  await assert.rejects(validate(conn({ provider: 'gcp', host: '34.1.2.3', auth: 'gcp-iam', sslmode: 'disable' })), /Auth Proxy/);
  await assert.rejects(validate(conn({ sslmode: 'verify-ca', caSource: 'system' })), /public roots/);
  await assert.rejects(validate(conn({ caSource: 'file', sslrootcert: '' })), /CA certificate file/);
  await assert.rejects(validate(conn({ schema: 'a,b' })), /schema name/);
});

// ------------------------------------------------------------- dbt

test('writes a dbt-postgres profile with sslrootcert and the login as env vars', () => {
  assert.deepEqual(dbtSupport.toProfileOutput(conn(), refs), {
    type: 'postgres',
    host: 'shop.c9akciq32.eu-central-1.rds.amazonaws.com',
    port: 5432,
    user: '{{ env_var("db-user-shop") }}',
    pass: '{{ env_var("db-password-shop", "") }}',
    dbname: 'shop',
    schema: 'marts',
    sslmode: 'verify-full',
    connect_timeout: 30,
    threads: 4,
    sslrootcert: AWS_CA_FILE,
  });
  assert.equal(dbtSupport.toProfileOutput(conn({ caSource: 'system', provider: 'azure' }), refs).sslrootcert, 'system');
  assert.equal(dbtSupport.toProfileOutput(conn({ caSource: 'file', sslrootcert: caFile }), refs).sslrootcert, caFile);
  assert.equal('sslrootcert' in dbtSupport.toProfileOutput(conn({ sslmode: 'require' }), refs), false);
  assert.doesNotMatch(JSON.stringify(dbtSupport.toProfileOutput(conn(), refs)), /secret|analyst/);
});

test('with a token sign-in the profile reads the password from db-token-<name>', () => {
  ['aws-iam', 'gcp-iam', 'azure-entra'].forEach((auth) => {
    assert.equal(dbtSupport.toProfileOutput(conn({ auth }), refs).pass, '{{ env_var("db-token-shop", "") }}');
  });
});

test('reads an imported profiles.yml output: provider from the host, CA source from sslrootcert', () => {
  assert.deepEqual(
    dbtSupport.fromProfileOutput({
      host: 'x.postgres.database.azure.com',
      port: '6432',
      user: '{{ env_var("DB_USER") }}',
      dbname: 'analytics',
      schema: 'marts',
      sslmode: 'verify-full',
      sslrootcert: 'system',
    }),
    { host: 'x.postgres.database.azure.com', port: 6432, database: 'analytics', schema: 'marts', provider: 'azure', auth: 'password', sslmode: 'verify-full', caSource: 'system' },
  );
  const own = dbtSupport.fromProfileOutput({ host: '10.0.0.5', user: 'dbt', sslmode: 'verify-ca', sslrootcert: '/certs/server-ca.pem' });
  assert.equal(own.provider, 'other');
  assert.equal(own.caSource, 'file');
  assert.equal(own.sslrootcert, '/certs/server-ca.pem');
  assert.equal(own.username, 'dbt');
  assert.equal(dbtSupport.fromProfileOutput({ host: 'h', sslrootcert: '/x/aws-rds-global-bundle.pem' }).caSource, 'aws-rds');
});

// ---------------------------------------------------------- Rosetta

test('gives the Rosetta CLI a PostgreSQL JDBC URL with the CA', () => {
  assert.equal(
    rosettaSupport.toJdbcUrl(conn()),
    `jdbc:postgresql://shop.c9akciq32.eu-central-1.rds.amazonaws.com:5432/shop?sslmode=verify-full&sslrootcert=${encodeURIComponent(AWS_CA_FILE)}&currentSchema=marts`,
  );
  assert.match(rosettaSupport.toJdbcUrl(conn({ caSource: 'system' })), /sslfactory=org\.postgresql\.ssl\.DefaultJavaSSLFactory/);
  assert.equal(rosettaSupport.toJdbcUrl({ host: 'localhost', provider: 'gcp', sslmode: 'disable' }), 'jdbc:postgresql://localhost:5432/postgres?sslmode=disable');
  assert.doesNotMatch(rosettaSupport.toJdbcUrl(conn()), /secret|analyst/);
});

// ------------------------------------------------------- SigV4 signer

test('SigV4 signing key matches the example in the AWS documentation', () => {
  // "Examples of how to derive a signing key for Signature Version 4".
  assert.equal(
    signingKey('wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY', '20120215', 'us-east-1', 'iam').toString('hex'),
    'f4780e2d9f65fa895f9c67b32ce1baf0b0d8a43505a000a1a9e090d414db404d',
  );
});

test('a presigned GET matches the query-string example in the AWS documentation', () => {
  // Amazon S3 "Authenticating Requests: Using Query Parameters", GET test.txt.
  const signed = presign({
    host: 'examplebucket.s3.amazonaws.com',
    path: '/test.txt',
    service: 's3',
    region: 'us-east-1',
    credentials: { accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY' },
    date: new Date('2013-05-24T00:00:00Z'),
    expires: 86400,
    payloadHash: 'UNSIGNED-PAYLOAD',
  });
  assert.equal(signed.signature, 'aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404');
  assert.equal(uriEncode("a b+c/d@e!'()*~"), 'a%20b%2Bc%2Fd%40e%21%27%28%29%2A~');
});

test('RDS IAM tokens are the same as the ones botocore makes', () => {
  // Made with botocore 1.45.1 (rds client generate_db_auth_token) from the
  // same example keys and times.
  const host = 'mydb.c9akciq32.eu-central-1.rds.amazonaws.com';
  const at = new Date('2026-12-17T00:36:32Z');
  assert.equal(
    rdsAuthToken({ host, port: 5432, user: 'iam_user', region: 'eu-central-1', credentials: EXAMPLE_KEYS, date: at }),
    `${host}:5432/?Action=connect&DBUser=iam_user&X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIDEXAMPLE%2F20261217%2Feu-central-1%2Frds-db%2Faws4_request&X-Amz-Date=20261217T003632Z&X-Amz-Expires=900&X-Amz-SignedHeaders=host&X-Amz-Signature=2e342aea585a32e714a1e838941b791788e345970714a7e100701536a87b3b7e`,
  );
  assert.equal(
    rdsAuthToken({
      host,
      port: 5432,
      user: 'iam_user',
      region: 'eu-central-1',
      credentials: { ...EXAMPLE_KEYS, sessionToken: 'FQoGZXIvYXdzEXAMPLE/sess+token==' },
      date: at,
    }),
    `${host}:5432/?Action=connect&DBUser=iam_user&X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIDEXAMPLE%2F20261217%2Feu-central-1%2Frds-db%2Faws4_request&X-Amz-Date=20261217T003632Z&X-Amz-Expires=900&X-Amz-SignedHeaders=host&X-Amz-Security-Token=FQoGZXIvYXdzEXAMPLE%2Fsess%2Btoken%3D%3D&X-Amz-Signature=8907665f72bdd13d2116855a78e3ad2586f4c1eb07bfd52b1330c2b46fb6e4ed`,
  );
  assert.equal(
    rdsAuthToken({ host, port: 5432, user: 'analyst.ro+team@corp (x)*', region: 'eu-central-1', credentials: EXAMPLE_KEYS, date: new Date('2026-12-17T00:37:02Z') }),
    `${host}:5432/?Action=connect&DBUser=analyst.ro%2Bteam%40corp%20%28x%29%2A&X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIDEXAMPLE%2F20261217%2Feu-central-1%2Frds-db%2Faws4_request&X-Amz-Date=20261217T003702Z&X-Amz-Expires=900&X-Amz-SignedHeaders=host&X-Amz-Signature=f486a3bb26d86add7e44e0cb6bf517f124daee84922ae0706237574b506db668`,
  );
  assert.throws(() => rdsAuthToken({ host, port: 5432, user: 'u', region: null, credentials: EXAMPLE_KEYS }), /region/);
});

// ---------------------------------------------------- AWS credentials

test('AWS credentials: the form first, then the environment, then the profile file', async () => {
  const home = path.join(tmp, 'home');
  fs.mkdirSync(path.join(home, '.aws'), { recursive: true });
  fs.writeFileSync(
    path.join(home, '.aws', 'credentials'),
    '[default]\naws_access_key_id = AKIDDEFAULT\naws_secret_access_key = s1\n\n[profile analytics]\naws_access_key_id=AKIDANALYTICS\naws_secret_access_key=s2\naws_session_token=t2\n',
  );
  const deps = (env) => ({ env, home, run: async () => assert.fail('no CLI expected') });
  const form = await awsCredentials({ awsAccessKeyId: 'AKIDFORM', awsSecretAccessKey: 'sf' }, deps({ AWS_ACCESS_KEY_ID: 'x', AWS_SECRET_ACCESS_KEY: 'y' }));
  assert.deepEqual(form, { accessKeyId: 'AKIDFORM', secretAccessKey: 'sf', sessionToken: undefined, source: 'form' });
  await assert.rejects(awsCredentials({ awsAccessKeyId: 'AKIDFORM' }, deps({})), /secret access key/);
  const fromEnv = await awsCredentials({}, deps({ AWS_ACCESS_KEY_ID: 'AKIDENV', AWS_SECRET_ACCESS_KEY: 'se', AWS_SESSION_TOKEN: 'te' }));
  assert.equal(fromEnv.source, 'environment');
  assert.equal(fromEnv.sessionToken, 'te');
  assert.equal((await awsCredentials({}, deps({}))).accessKeyId, 'AKIDDEFAULT');
  const named = await awsCredentials({ awsProfile: 'analytics' }, deps({ AWS_ACCESS_KEY_ID: 'ignored', AWS_SECRET_ACCESS_KEY: 'x' }));
  assert.deepEqual(named, { accessKeyId: 'AKIDANALYTICS', secretAccessKey: 's2', sessionToken: 't2', source: 'profile analytics' });
  assert.equal((await awsCredentials({}, deps({ AWS_PROFILE: 'analytics' }))).accessKeyId, 'AKIDANALYTICS');
  assert.deepEqual(parseIni('# c\n[a]\nk = v = w\n'), { a: { k: 'v = w' } });
});

test('a profile without keys (SSO) is exported by the AWS CLI', async () => {
  const calls = [];
  const run = async (program, args) => {
    calls.push([program, ...args]);
    return JSON.stringify({ Version: 1, AccessKeyId: 'ASIASSO', SecretAccessKey: 'sso-secret', SessionToken: 'sso-token' });
  };
  const creds = await awsCredentials({ awsProfile: 'sso-dev' }, { env: {}, home: path.join(tmp, 'nohome'), run });
  assert.deepEqual(creds, { accessKeyId: 'ASIASSO', secretAccessKey: 'sso-secret', sessionToken: 'sso-token', source: 'profile sso-dev (AWS CLI)' });
  assert.deepEqual(calls, [['aws', 'configure', 'export-credentials', '--profile', 'sso-dev', '--format', 'process']]);
  const failing = async () => {
    throw new Error('The config profile (sso-dev) could not be found');
  };
  await assert.rejects(awsCredentials({ awsProfile: 'sso-dev' }, { env: {}, home: path.join(tmp, 'nohome'), run: failing }), /No AWS credentials found.*could not be found/);
});

// ------------------------------------------------- Google and Azure

test('gcloud and az are run with fixed arguments and give the last line', async () => {
  const calls = [];
  const run = (answer) => async (program, args) => {
    calls.push([program, ...args]);
    return answer;
  };
  assert.equal(await gcloudToken({}, run('ya29.token\n')), 'ya29.token');
  assert.equal(await gcloudToken({ gcloudPath: '/opt/google-cloud-sdk/bin/gcloud' }, run('WARNING: x\nya29.b')), 'ya29.b');
  assert.equal(await azureToken({}, run('eyJ0eXAi.entra\n')), 'eyJ0eXAi.entra');
  assert.deepEqual(calls, [
    ['gcloud', 'auth', 'print-access-token'],
    ['/opt/google-cloud-sdk/bin/gcloud', 'auth', 'print-access-token'],
    ['az', 'account', 'get-access-token', '--resource-type', 'oss-rdbms', '--query', 'accessToken', '--output', 'tsv'],
  ]);
  const missing = async () => {
    throw Object.assign(new Error('gcloud was not found'), { code: 'ENOENT' });
  };
  await assert.rejects(gcloudToken({}, missing), /install the Google Cloud CLI/);
  await assert.rejects(azureToken({}, missing), /install the Azure CLI/);
  await assert.rejects(azureToken({}, async () => { throw new Error('Please run az login'); }), /az could not give an access token: Please run az login/);
  await assert.rejects(gcloudToken({}, run('')), /no token/);
});

test('runCommand runs a real program without a shell and reports a missing one', async () => {
  const script = path.join(tmp, 'fake-gcloud.js');
  fs.writeFileSync(script, 'process.stdout.write(process.argv.slice(2).join(" ") + "\\n")');
  assert.equal(await runCommand(process.execPath, [script, 'auth', 'print-access-token', '$HOME;x']), 'auth print-access-token $HOME;x');
  await assert.rejects(runCommand(path.join(tmp, 'no-such-program'), []), (error) => error.code === 'ENOENT');
});

// --------------------------------------------------- token sign-in

test('a token sign-in fetches a fresh token for every new connection', async () => {
  let n = 0;
  setTokenDeps({ run: async () => `token-${(n += 1)}` });
  const driver = makeDriver(() => ({ rows: [{ ok: 1 }], fields: [{ name: 'ok' }] }));
  setDriver(driver);
  const c = conn({ provider: 'gcp', host: '34.1.2.3', auth: 'gcp-iam', sslmode: 'verify-ca', caSource: 'file', sslrootcert: caFile, password: 'not used' });
  assert.equal(await testConnection(c), true);
  assert.equal(await testConnection(c), true);
  assert.deepEqual(driver.created.map((client) => client.usedPassword), ['token-1', 'token-2']);
  // Queries reuse their open client: no new token until a new connection.
  await query(c, 'SELECT 1');
  await query(c, 'SELECT 2');
  assert.equal(driver.created.length, 3);
  assert.equal(driver.created[2].usedPassword, 'token-3');
});

test('an IAM token is signed for the host, port, user and region of the connection', async () => {
  setTokenDeps({ env: { AWS_ACCESS_KEY_ID: 'AKIDEXAMPLE', AWS_SECRET_ACCESS_KEY: EXAMPLE_KEYS.secretAccessKey }, now: () => new Date('2026-12-17T00:36:32Z') });
  const token = await fetchToken(conn({ auth: 'aws-iam', host: 'mydb.c9akciq32.eu-central-1.rds.amazonaws.com', username: 'iam_user' }), {
    env: { AWS_ACCESS_KEY_ID: 'AKIDEXAMPLE', AWS_SECRET_ACCESS_KEY: EXAMPLE_KEYS.secretAccessKey },
    now: () => new Date('2026-12-17T00:36:32Z'),
  });
  assert.match(token, /X-Amz-Signature=2e342aea585a32e714a1e838941b791788e345970714a7e100701536a87b3b7e$/);
  const handlers = {};
  extension.activate({ connections: { register() {} }, ipc: { handle: (name, fn) => (handlers[name] = fn) }, log: { info() {} } });
  const answer = await handlers['cloudpostgres:token']({}, conn({ auth: 'aws-iam', host: 'mydb.c9akciq32.eu-central-1.rds.amazonaws.com', username: 'iam_user' }));
  assert.equal(answer.ok, true);
  assert.equal(answer.minutes, 15);
  assert.equal(answer.token, token);
  assert.match((await handlers['cloudpostgres:token']({}, conn())).error, /password/);
});

// ------------------------------------------------------- errors

test('errors say what to change: TLS, firewall, IAM grants', () => {
  assert.match(messageOf(Object.assign(new Error('x'), { code: 'ECONNREFUSED', address: '1.2.3.4', port: 5432 })), /security group/);
  assert.match(messageOf(Object.assign(new Error('self-signed'), { code: 'SELF_SIGNED_CERT_IN_CHAIN' }), conn()), /not signed by the Amazon RDS CA bundle/);
  assert.match(messageOf(Object.assign(new Error('bad'), { code: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' }), conn({ caSource: 'file' })), /the CA file/);
  assert.match(messageOf(Object.assign(new Error('Hostname/IP does not match'), { code: 'ERR_TLS_CERT_ALTNAME_INVALID' })), /verify-ca/);
  assert.match(messageOf(new Error('The server does not support SSL connections')), /disable/);
  assert.match(
    messageOf(Object.assign(new Error('pg_hba.conf rejects connection for host "1.2.3.4", user "u", database "d", no encryption'), { code: '28000' })),
    /only takes TLS/,
  );
  const iam = messageOf(Object.assign(new Error('PAM authentication failed for user "iam_user"'), { code: '28P01' }), conn({ auth: 'aws-iam' }));
  assert.match(iam, /rds_iam/);
  assert.match(messageOf(Object.assign(new Error('x'), { code: '28P01' }), conn({ auth: 'gcp-iam' })), /cloudsql\.iam_authentication/);
  assert.match(messageOf(Object.assign(new Error('x'), { code: '28P01' }), conn({ auth: 'azure-entra' })), /pgaadauth_create_principal/);
  assert.equal(messageOf(Object.assign(new Error('password authentication failed'), { code: '28P01' }), conn()), 'password authentication failed');
});

// ------------------------------------------------------------ query

test('a query returns rows by column name, with text for dates and numbers', async () => {
  setDriver(
    makeDriver((_sql, _values, _client, options) => {
      assert.equal(options.rowMode, 'array');
      [1082, 1114, 1184, 20, 1700].forEach((oid) => assert.equal(options.types.getTypeParser(oid)('v'), 'v'));
      return {
        fields: [
          { name: 'id', dataTypeID: 20 },
          { name: '?column?', dataTypeID: 25 },
          { name: '?column?', dataTypeID: 25 },
        ],
        rows: [['9007199254740993', 'a', { k: 1 }]],
      };
    }),
  );
  const result = await query(conn(), 'SELECT 1');
  assert.equal(result.success, true);
  assert.deepEqual(result.data, [{ id: '9007199254740993', '?column?': 'a', '?column?_2': '{"k":1}' }]);
  assert.deepEqual(result.fields.map((f) => f.name), ['id', '?column?', '?column?_2']);
});

test('Stop cancels the running statement from a second connection', async () => {
  const driver = makeDriver(() => ({ rows: [], fields: [] }));
  setDriver(driver);
  let cancel = null;
  const running = query(conn(), 'WAIT', { onCancelable: (fn) => (cancel = fn) });
  while (!cancel) await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  assert.equal(driver.created.length, 2);
  assert.equal(driver.created[1].ended, true);
});

test('a failed query keeps the server message and adds a hint', async () => {
  setDriver(
    makeDriver(() => {
      throw Object.assign(new Error('relation "nope" does not exist'), { code: '42P01', hint: 'Check the schema' });
    }),
  );
  assert.deepEqual(await query(conn(), 'SELECT * FROM nope'), {
    success: false,
    error: 'relation "nope" does not exist\nHINT: Check the schema',
  });
  assert.equal((await query(conn({ host: '' }), 'SELECT 1')).error, 'Host is required');
});

test('the notebook row cap goes onto the query itself', () => {
  assert.equal(studioPaging('SELECT * FROM (\nSELECT a FROM t ORDER BY a\n) AS rs_result LIMIT 500'), 'SELECT a FROM t ORDER BY a\nLIMIT 500');
  const limited = 'SELECT * FROM (\nSELECT a FROM t LIMIT 5\n) AS rs_result LIMIT 500';
  assert.equal(studioPaging(limited), limited);
  assert.equal(studioPaging('SELECT 1'), 'SELECT 1');
});

// ----------------------------------------------------- Data tree

test('the Data tree has tables, views, keys and identity columns', async () => {
  setDriver(
    makeDriver((sql) => {
      if (/information_schema\.columns/.test(sql)) {
        return {
          rows: [
            { table_schema: 'demo', table_name: 'flights', table_type: 'BASE TABLE', column_name: 'flight_id', ordinal_position: 1, data_type: 'integer', is_nullable: 'NO', is_identity: 'YES', numeric_precision: 32, numeric_scale: 0 },
            { table_schema: 'demo', table_name: 'flights', table_type: 'BASE TABLE', column_name: 'origin', ordinal_position: 2, data_type: 'character', character_maximum_length: 3, is_nullable: 'NO' },
            { table_schema: 'demo', table_name: 'busy', table_type: 'VIEW', column_name: 'n', ordinal_position: 1, data_type: 'bigint', is_nullable: 'YES' },
          ],
        };
      }
      return { rows: [{ table_schema: 'demo', table_name: 'flights', column_name: 'flight_id', ordinal_position: 1, constraint_type: 'PRIMARY KEY' }] };
    }),
  );
  const { tables } = await extractSchema(conn());
  assert.equal(tables.length, 2);
  const flights = tables.find((t) => t.name === 'flights');
  assert.equal(flights.type, 'TABLE');
  assert.equal(flights.columns[0].primaryKey, true);
  assert.equal(flights.columns[0].autoincrement, true);
  assert.equal(flights.columns[1].typeName, 'character(3)');
  assert.equal(tables.find((t) => t.name === 'busy').type, 'VIEW');
});

// -------------------------------------------- pickers and server check

test('the database picker leaves out the databases the cloud services keep', async () => {
  setDriver(makeDriver(() => ({ rows: ['analytics', 'cloudsqladmin', 'postgres', 'rdsadmin', 'azure_maintenance'].map((datname) => ({ datname })) })));
  assert.deepEqual(await listDatabases(conn()), ['analytics', 'postgres']);
});

test('the server check tells the service, TLS and a read-only replica', async () => {
  assert.equal(platformOf('apg_ccm_enabled,rds.extensions'), 'Amazon Aurora PostgreSQL');
  assert.equal(platformOf('rds.extensions,rds.force_ssl'), 'Amazon RDS for PostgreSQL');
  assert.equal(platformOf('cloudsql.iam_authentication'), 'Google Cloud SQL for PostgreSQL');
  assert.equal(platformOf('azure.extensions'), 'Azure Database for PostgreSQL');
  assert.equal(platformOf(null), null);
  setDriver(
    makeDriver((sql) => {
      if (/aurora_version/.test(sql)) return { rows: [{ v: '16.4.1' }] };
      return {
        rows: [
          {
            server_version: '16.4',
            username: 'iam_user',
            database: 'shop',
            in_recovery: true,
            read_only: 'on',
            ssl: true,
            tls_version: 'TLSv1.3',
            cipher: 'TLS_AES_256_GCM_SHA384',
            bits: 256,
            platform_settings: 'apg_buffer_invalid_lookup_strategy,rds.extensions',
            rds_iam: true,
          },
        ],
      };
    }),
  );
  setTokenDeps({ run: async () => 'tok' });
  const result = await checkServer(conn({ provider: 'other', host: 'db.example.com', auth: 'gcp-iam', caSource: 'system' }));
  assert.equal(result.platform, 'Amazon Aurora PostgreSQL');
  assert.equal(result.auroraVersion, '16.4.1');
  assert.deepEqual(result.tls, { version: 'TLSv1.3', cipher: 'TLS_AES_256_GCM_SHA384', bits: 256 });
  assert.equal(result.readOnly, true);
  assert.equal(result.rdsIam, true);
  assert.equal(result.lines[0], 'Amazon Aurora PostgreSQL 16.4 (Aurora 16.4.1)');
  assert.match(result.lines.join('\n'), /with a token[\s\S]*Read-only[\s\S]*rds_iam/);
});

// ------------------------------------------------------------ misc

test('same target, name hint and the assistant hint', () => {
  assert.equal(sameTarget(conn(), conn({ host: 'SHOP.c9akciq32.eu-central-1.rds.amazonaws.com', name: 'x' })), true);
  assert.equal(sameTarget(conn(), conn({ database: 'other' })), false);
  assert.equal(nameHint(conn()), 'shop');
  assert.equal(nameHint(conn({ database: 'postgres' })), 'shop');
  assert.equal(nameHint({ host: '10.0.0.5', name: 'n' }), 'n');
  assert.match(agentHint(), /rds_superuser[\s\S]*reader endpoint/);
});
