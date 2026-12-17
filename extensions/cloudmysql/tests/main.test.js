// The main half against a stand-in for mysql2 and for the cloud CLIs: what
// Studio is given, the dbt profile, the JDBC URL, TLS settings, the IAM
// token signer (checked against AWS's documented SigV4 examples and tokens
// made by botocore), token sign-in with the clear-text plugin, results,
// Stop, errors, the server check and the Data tree.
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
  validateServer,
  test: testConnection,
  query,
  extractSchema,
  listDatabases,
  checkServer,
  platformOf,
  pluginOf,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  studioPaging,
  closeAllClients,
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

// `answer(sql, values, connection, options)` gives [rows, fields] or throws.
// The statement 'WAIT' runs until a KILL QUERY names its thread.
const makeDriver = (answer) => {
  const created = [];
  const running = new Map();
  let next = 100;
  const createConnection = (config) => {
    const connection = {
      config,
      threadId: (next += 1),
      ended: false,
      listeners: {},
      on(event, fn) {
        this.listeners[event] = fn;
        return this;
      },
      connect(cb) {
        if (config.host === 'unreachable') {
          setImmediate(() => cb(Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:3306'), { code: 'ECONNREFUSED', address: '10.0.0.1', port: 3306 })));
          return;
        }
        setImmediate(() => cb(null));
      },
      query(options, cb) {
        const sql = typeof options === 'string' ? options : options.sql;
        if (sql === 'WAIT') {
          running.set(this.threadId, () => cb(Object.assign(new Error('Query execution was interrupted'), { errno: 1317 })));
          return;
        }
        const kill = /^KILL QUERY (\d+)$/.exec(sql);
        if (kill) {
          const stop = running.get(Number(kill[1]));
          running.delete(Number(kill[1]));
          setImmediate(() => {
            if (stop) stop();
            cb(null, { affectedRows: 0 }, undefined);
          });
          return;
        }
        setImmediate(() => {
          try {
            const [rows, fields] = answer(sql, options.values, this, options);
            cb(null, rows, fields);
          } catch (error) {
            cb(error);
          }
        });
      },
      end(cb) {
        this.ended = true;
        if (cb) cb();
      },
      destroy() {
        this.ended = true;
      },
    };
    created.push(connection);
    return connection;
  };
  return { createConnection, created };
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cloudmysql-test-'));
const caFile = path.join(tmp, 'server-ca.pem');
fs.writeFileSync(caFile, '-----BEGIN CERTIFICATE-----\nTEST\n-----END CERTIFICATE-----\n');

const conn = (extra) => ({
  type: 'cloudmysql',
  name: 'shop',
  provider: 'aws',
  host: 'shop.c9akciq32.eu-central-1.rds.amazonaws.com',
  port: 3306,
  username: 'analyst',
  password: 'secret',
  database: 'shop',
  auth: 'password',
  sslmode: 'VERIFY_IDENTITY',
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

test('describes Cloud MySQL to Studio, with the AWS secrets in the keystore only', () => {
  assert.equal(descriptor.type, 'cloudmysql');
  assert.equal(descriptor.displayName, 'Cloud MySQL');
  assert.deepEqual(descriptor.sql.rules, { quote: 'backtick', folding: 'none', limit: 'limit' });
  assert.equal(descriptor.lineageDialect, 'mysql');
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
  assert.equal(item.integrations['rosetta.dbt'].adapterPackage, 'dbt-mysql');
  assert.deepEqual(Object.keys(handlers).sort(), ['cloudmysql:check', 'cloudmysql:hints', 'cloudmysql:list-databases', 'cloudmysql:token']);
  setDriver(makeDriver(() => [[['demo'], ['mysql'], ['shop'], ['sys'], ['information_schema'], ['performance_schema']], [{ name: 'Database' }]]));
  assert.deepEqual(await handlers['cloudmysql:list-databases']({}, conn()), { ok: true, items: ['demo', 'shop'] });
  assert.deepEqual(await handlers['cloudmysql:list-databases']({}, undefined), { ok: false, error: 'Host is required' });
  const hints = await handlers['cloudmysql:hints']({}, { host: 'a.cluster-ro-x.us-east-1.rds.amazonaws.com', provider: 'aws' });
  assert.equal(hints.provider, 'aws');
  assert.equal(hints.region, 'us-east-1');
  assert.match(hints.notes[0], /reader endpoint/);
});

test('the bundled driver and the Amazon RDS CA bundle are in the package', () => {
  const mysql = require(path.join(__dirname, '..', 'vendor', 'mysql2.js'));
  assert.equal(typeof mysql.createConnection, 'function');
  const bundle = fs.readFileSync(AWS_CA_FILE, 'utf8');
  assert.ok((bundle.match(/BEGIN CERTIFICATE/g) || []).length > 10);
});

// ---------------------------------------------------------- providers

test('host names tell the cloud, the AWS region and the Aurora endpoint kind', () => {
  assert.equal(detectProvider('db.abc.eu-west-1.rds.amazonaws.com'), 'aws');
  assert.equal(detectProvider('db.abc.cn-north-1.rds.amazonaws.com.cn'), 'aws');
  assert.equal(detectProvider('srv.mysql.database.azure.com'), 'azure');
  assert.equal(detectProvider('srv.mysql.database.chinacloudapi.cn'), 'azure');
  assert.equal(detectProvider('srv.postgres.database.azure.com'), null);
  assert.equal(detectProvider('10.1.2.3'), null);
  assert.equal(regionOfHost('db.abc.eu-west-1.rds.amazonaws.com'), 'eu-west-1');
  assert.equal(regionOfHost('db.abc.us-gov-west-1.rds.amazonaws.com'), 'us-gov-west-1');
  assert.equal(regionOfHost('db.example.com'), null);
  assert.equal(auroraEndpointKind('app.cluster-abc.us-east-1.rds.amazonaws.com'), 'writer');
  assert.equal(auroraEndpointKind('app.cluster-ro-abc.us-east-1.rds.amazonaws.com'), 'reader');
  assert.equal(auroraEndpointKind('rep.cluster-custom-abc.us-east-1.rds.amazonaws.com'), 'custom');
  assert.equal(auroraEndpointKind('db.abc.us-east-1.rds.amazonaws.com'), null);
});

test('host notes: other cloud, Aurora, Azure user@server, an IP with VERIFY_IDENTITY, Cloud SQL Auth Proxy', () => {
  assert.match(hostNotes({ provider: 'azure', host: 'db.abc.us-east-1.rds.amazonaws.com' })[0], /Amazon RDS/);
  assert.match(hostNotes({ provider: 'aws', host: 'a.cluster-abc.us-east-1.rds.amazonaws.com' })[0], /writer/);
  assert.match(hostNotes({ provider: 'azure', host: 's.mysql.database.azure.com', username: 'ana@s' })[0], /Single Server/);
  // An Entra user is user@tenant: no note then.
  assert.deepEqual(hostNotes({ provider: 'azure', host: 's.mysql.database.azure.com', username: 'ana@corp.com', auth: 'azure-entra' }), []);
  assert.match(hostNotes({ provider: 'aws', host: '52.1.2.3' })[0], /cannot check an IP address/);
  assert.match(hostNotes({ provider: 'aws', host: '52.1.2.3', sslmode: 'VERIFY_CA' })[0], /not its IP/);
  assert.match(hostNotes({ provider: 'gcp', host: '127.0.0.1' })[0], /Auth Proxy/);
  assert.deepEqual(hostNotes({ provider: 'other', host: 'db.example.com', username: 'x' }), []);
});

test('each provider brings its TLS defaults', () => {
  assert.equal(PROVIDERS.aws.caSource, 'aws-rds');
  assert.equal(PROVIDERS.aws.sslmode, 'VERIFY_IDENTITY');
  assert.equal(PROVIDERS.azure.caSource, 'system');
  assert.equal(PROVIDERS.gcp.sslmode, 'VERIFY_CA');
  assert.equal(PROVIDERS.gcp.caSource, 'file');
  // Without a saved provider it is read from the host name.
  assert.equal(toConfig({ host: 's.mysql.database.azure.com', username: 'u' }).ssl.ca, undefined);
  assert.ok(toConfig({ host: 'db.a.us-east-1.rds.amazonaws.com', username: 'u' }).ssl.ca.includes('BEGIN CERTIFICATE'));
});

// --------------------------------------------------------------- TLS

test('TLS settings for each SSL mode and CA source', () => {
  assert.equal(sslOf(conn({ sslmode: 'DISABLED' })), undefined);
  assert.deepEqual(sslOf(conn({ sslmode: 'REQUIRED' })), { rejectUnauthorized: false, minVersion: 'TLSv1.2' });
  const full = sslOf(conn());
  assert.equal(full.rejectUnauthorized, true);
  // mysql2 checks the host name only with verifyIdentity.
  assert.equal(full.verifyIdentity, true);
  assert.equal(full.minVersion, 'TLSv1.2');
  assert.ok(full.ca.includes('BEGIN CERTIFICATE'));
  const ca = sslOf(conn({ sslmode: 'VERIFY_CA', caSource: 'file', sslca: caFile }));
  assert.match(ca.ca, /TEST/);
  assert.equal(ca.verifyIdentity, false);
  assert.equal('ca' in sslOf(conn({ caSource: 'system' })), false);
  assert.throws(() => sslOf(conn({ caSource: 'file', sslca: path.join(tmp, 'missing.pem') })), /cannot be read: ENOENT/);
});

test('the clear-text plugin is on only for a token sign-in', () => {
  assert.equal(toConfig(conn(), 'secret').enableCleartextPlugin, false);
  assert.equal(toConfig(conn({ auth: 'aws-iam' }), 'tok').enableCleartextPlugin, true);
  const config = toConfig(conn(), 'secret');
  assert.equal(config.dateStrings, true);
  assert.equal(config.bigNumberStrings, true);
  assert.equal(config.multipleStatements, true);
  assert.deepEqual(config.connectAttributes, { program_name: 'Rosetta DBT Studio' });
});

test('validate names the field that is wrong, and what TLS a sign-in needs', async () => {
  await validate(conn());
  await validate(conn({ provider: 'gcp', host: '127.0.0.1', auth: 'gcp-iam', sslmode: 'DISABLED' }));
  await validate(conn({ host: '10.0.0.5', sslmode: 'VERIFY_CA' }));
  await validateServer(conn({ database: '' }));
  await assert.rejects(validate(conn({ database: '' })), /Database is required/);
  await assert.rejects(validate(conn({ host: ' ' })), /Host is required/);
  await assert.rejects(validate(conn({ port: 70000 })), /Port must be/);
  await assert.rejects(validate(conn({ username: '' })), /User is required/);
  await assert.rejects(validate(conn({ sslmode: 'PREFERRED' })), /Unknown SSL mode/);
  await assert.rejects(validate(conn({ auth: 'kerberos' })), /Unknown sign-in/);
  await assert.rejects(validate(conn({ auth: 'aws-iam', sslmode: 'DISABLED' })), /clear text, so it needs TLS/);
  await assert.rejects(validate(conn({ provider: 'gcp', host: '34.1.2.3', auth: 'gcp-iam', sslmode: 'DISABLED' })), /Auth Proxy/);
  await assert.rejects(validate(conn({ sslmode: 'VERIFY_CA', caSource: 'system' })), /public roots/);
  await assert.rejects(validate(conn({ host: '10.0.0.5' })), /not an IP address/);
  await assert.rejects(validate(conn({ caSource: 'file', sslca: '' })), /CA certificate file/);
});

// ------------------------------------------------------------- dbt

test('writes a dbt-mysql profile with the login as env vars', () => {
  assert.deepEqual(dbtSupport.toProfileOutput(conn(), refs), {
    type: 'mysql',
    server: 'shop.c9akciq32.eu-central-1.rds.amazonaws.com',
    port: 3306,
    username: '{{ env_var("db-user-shop") }}',
    password: '{{ env_var("db-password-shop", "") }}',
    schema: 'shop',
    threads: 4,
  });
  assert.doesNotMatch(JSON.stringify(dbtSupport.toProfileOutput(conn(), refs)), /secret|analyst/);
});

test('with a token sign-in the profile reads the password from db-token-<name>', () => {
  ['aws-iam', 'gcp-iam', 'azure-entra'].forEach((auth) => {
    assert.equal(dbtSupport.toProfileOutput(conn({ auth }), refs).password, '{{ env_var("db-token-shop", "") }}');
  });
});

test('reads an imported profiles.yml output: provider and TLS defaults from the host', () => {
  assert.deepEqual(
    dbtSupport.fromProfileOutput({ server: 'x.mysql.database.azure.com', port: '3307', username: '{{ env_var("DB_USER") }}', schema: 'analytics' }),
    { host: 'x.mysql.database.azure.com', port: 3307, database: 'analytics', provider: 'azure', auth: 'password', sslmode: 'VERIFY_IDENTITY', caSource: 'system' },
  );
  const own = dbtSupport.fromProfileOutput({ host: '10.0.0.5', user: 'dbt', database: 'shop' });
  assert.equal(own.provider, 'other');
  assert.equal(own.username, 'dbt');
  assert.equal(own.database, 'shop');
  assert.equal(dbtSupport.fromProfileOutput({ server: 'db.a.us-east-1.rds.amazonaws.com' }).caSource, 'aws-rds');
});

// ---------------------------------------------------------- Rosetta

test('gives the Rosetta CLI a MySQL JDBC URL; a CA file cannot go into it', () => {
  assert.equal(rosettaSupport.toJdbcUrl(conn({ provider: 'azure', host: 's.mysql.database.azure.com', caSource: 'system' })), 'jdbc:mysql://s.mysql.database.azure.com:3306/shop?sslMode=VERIFY_IDENTITY');
  // Connector/J reads a Java trust store, not a PEM file: encrypted, not checked.
  assert.equal(rosettaSupport.toJdbcUrl(conn()), 'jdbc:mysql://shop.c9akciq32.eu-central-1.rds.amazonaws.com:3306/shop?sslMode=REQUIRED');
  assert.equal(rosettaSupport.toJdbcUrl({ host: 'localhost', provider: 'gcp', sslmode: 'DISABLED', database: 'd' }), 'jdbc:mysql://localhost:3306/d?sslMode=DISABLED');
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
  // same example keys and times (the Cloud PostgreSQL extension's vectors:
  // the token is the same for every RDS engine; the port is part of the
  // signed host).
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
  // The MySQL default port goes into the signed host.
  const mysqlToken = rdsAuthToken({ host, port: 3306, user: 'iam_user', region: 'eu-central-1', credentials: EXAMPLE_KEYS, date: at });
  assert.match(mysqlToken, new RegExp(`^${host.replace(/\./g, '\\.')}:3306/\\?Action=connect&DBUser=iam_user&`));
  assert.doesNotMatch(mysqlToken, /2e342aea585a32e7/);
  assert.equal(rdsAuthToken({ host, user: 'iam_user', region: 'eu-central-1', credentials: EXAMPLE_KEYS, date: at }), mysqlToken);
  assert.throws(() => rdsAuthToken({ host, port: 3306, user: 'u', region: null, credentials: EXAMPLE_KEYS }), /region/);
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
    ['gcloud', 'sql', 'generate-login-token'],
    ['/opt/google-cloud-sdk/bin/gcloud', 'sql', 'generate-login-token'],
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
  assert.equal(await runCommand(process.execPath, [script, 'sql', 'generate-login-token', '$HOME;x']), 'sql generate-login-token $HOME;x');
  await assert.rejects(runCommand(path.join(tmp, 'no-such-program'), []), (error) => error.code === 'ENOENT');
});

// --------------------------------------------------- token sign-in

test('a token sign-in fetches a fresh token for every new connection', async () => {
  let n = 0;
  setTokenDeps({ run: async () => `token-${(n += 1)}` });
  const driver = makeDriver(() => [[{ ok: 1 }], [{ name: 'ok' }]]);
  setDriver(driver);
  const c = conn({ provider: 'gcp', host: '34.1.2.3', auth: 'gcp-iam', sslmode: 'VERIFY_CA', caSource: 'file', sslca: caFile, password: 'not used' });
  assert.equal(await testConnection(c), true);
  assert.equal(await testConnection(c), true);
  assert.deepEqual(driver.created.map((client) => client.config.password), ['token-1', 'token-2']);
  assert.ok(driver.created.every((client) => client.config.enableCleartextPlugin === true));
  // Queries reuse their open connection: no new token until a new connection.
  await query(c, 'SELECT 1');
  await query(c, 'SELECT 2');
  assert.equal(driver.created.length, 3);
  assert.equal(driver.created[2].config.password, 'token-3');
  assert.equal(driver.created[2].config.database, 'shop');
});

test('an IAM token is signed for the host, port, user and region of the connection', async () => {
  const deps = { env: { AWS_ACCESS_KEY_ID: 'AKIDEXAMPLE', AWS_SECRET_ACCESS_KEY: EXAMPLE_KEYS.secretAccessKey }, now: () => new Date('2026-12-17T00:36:32Z') };
  setTokenDeps(deps);
  const iamConn = conn({ auth: 'aws-iam', host: 'mydb.c9akciq32.eu-central-1.rds.amazonaws.com', username: 'iam_user', port: 5432 });
  const token = await fetchToken(iamConn, deps);
  assert.match(token, /X-Amz-Signature=2e342aea585a32e714a1e838941b791788e345970714a7e100701536a87b3b7e$/);
  const handlers = {};
  extension.activate({ connections: { register() {} }, ipc: { handle: (name, fn) => (handlers[name] = fn) }, log: { info() {} } });
  const answer = await handlers['cloudmysql:token']({}, iamConn);
  assert.equal(answer.ok, true);
  assert.equal(answer.minutes, 15);
  assert.equal(answer.token, token);
  assert.match((await handlers['cloudmysql:token']({}, conn())).error, /password/);
});

// ------------------------------------------------------- errors

test('errors say what to change: TLS, firewall, clear-text plugin, IAM grants', () => {
  assert.match(messageOf(Object.assign(new Error('x'), { code: 'ECONNREFUSED', address: '1.2.3.4', port: 3306 })), /security group/);
  assert.match(messageOf(Object.assign(new Error('self-signed certificate in certificate chain'), { code: 'HANDSHAKE_SSL_ERROR' }), conn()), /not signed by the Amazon RDS CA bundle/);
  assert.match(messageOf(Object.assign(new Error('unable to get local issuer certificate'), { code: 'HANDSHAKE_SSL_ERROR' }), conn({ caSource: 'file' })), /the CA file/);
  assert.match(
    messageOf(Object.assign(new Error("Hostname/IP does not match certificate's altnames: Host: vm. is not in the cert's altnames: DNS:localhost"), { code: 'HANDSHAKE_SSL_ERROR' })),
    /VERIFY_CA/,
  );
  assert.match(messageOf(Object.assign(new Error('Server does not support secure connection'), { code: 'HANDSHAKE_NO_SSL_SUPPORT' })), /DISABLED/);
  assert.match(
    messageOf(Object.assign(new Error('Connections using insecure transport are prohibited while --require_secure_transport=ON.'), { errno: 3159 })),
    /only takes TLS/,
  );
  assert.match(messageOf(Object.assign(new Error('needs RSA key'), { code: 'PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED' })), /caching_sha2_password/);
  assert.match(messageOf(Object.assign(new Error('x'), { code: 'MYSQL_CLEAR_PASSWORD_NOT_ENABLED' })), /token sign-in/);
  const denied = (auth) => messageOf(Object.assign(new Error("Access denied for user 'u'@'1.2.3.4' (using password: YES)"), { errno: 1045 }), conn({ auth }));
  assert.match(denied('aws-iam'), /AWSAuthenticationPlugin/);
  assert.match(denied('gcp-iam'), /cloudsql_iam_authentication/);
  assert.match(denied('azure-entra'), /CREATE AADUSER/);
  assert.equal(denied('password'), "Access denied for user 'u'@'1.2.3.4' (using password: YES)");
});

// ------------------------------------------------------------ query

test('a query returns rows by column name, the last result of several statements', async () => {
  setDriver(
    makeDriver((_sql, _values, _connection, options) => {
      assert.equal(options.rowsAsArray, true);
      return [
        [{ affectedRows: 0 }, [['9007199254740993', 'a', { k: 1 }]]],
        [undefined, [{ name: 'id', columnType: 8 }, { name: 'x', columnType: 253 }, { name: 'x', columnType: 245 }]],
      ];
    }),
  );
  const result = await query(conn(), 'SET @a = 1; SELECT 1');
  assert.equal(result.success, true);
  assert.deepEqual(result.data, [{ id: '9007199254740993', x: 'a', x_2: '{"k":1}' }]);
  assert.deepEqual(result.fields, [{ name: 'id', type: 8 }, { name: 'x', type: 253 }, { name: 'x_2', type: 245 }]);
  await closeAllClients();
  setDriver(makeDriver(() => [{ affectedRows: 3 }, undefined]));
  assert.deepEqual(await query(conn(), 'DELETE FROM t'), { success: true, data: [], fields: [], rowCount: 3 });
});

test('Stop kills the running statement from a second connection', async () => {
  const driver = makeDriver(() => [[], []]);
  setDriver(driver);
  let cancel = null;
  const running = query(conn(), 'WAIT', { onCancelable: (fn) => (cancel = fn) });
  while (!cancel) await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  assert.equal(driver.created.length, 2);
  assert.equal(driver.created[1].config.database, undefined);
  assert.equal(driver.created[1].ended, true);
});

test('a failed query keeps the server message', async () => {
  setDriver(
    makeDriver(() => {
      throw Object.assign(new Error("Table 'shop.nope' doesn't exist"), { errno: 1146, sqlMessage: "Table 'shop.nope' doesn't exist" });
    }),
  );
  assert.deepEqual(await query(conn(), 'SELECT * FROM nope'), { success: false, error: "Table 'shop.nope' doesn't exist" });
  assert.equal((await query(conn({ host: '' }), 'SELECT 1')).error, 'Host is required');
  setDriver(makeDriver(() => [[], []]));
  assert.match((await query(conn({ host: 'unreachable', sslmode: 'REQUIRED' }), 'SELECT 1')).error, /Nothing answers at 10\.0\.0\.1:3306/);
});

test('the notebook row cap goes onto the query itself', () => {
  assert.equal(studioPaging('SELECT * FROM (\nSELECT a FROM t ORDER BY a\n) AS rs_result LIMIT 500'), 'SELECT a FROM t ORDER BY a\nLIMIT 500');
  assert.equal(studioPaging('SELECT * FROM (\nSELECT a FROM t # note\n) AS rs_result LIMIT 5'), 'SELECT a FROM t # note\nLIMIT 5');
  const limited = 'SELECT * FROM (\nSELECT a FROM t LIMIT 5\n) AS rs_result LIMIT 500';
  assert.equal(studioPaging(limited), limited);
  assert.equal(studioPaging("SELECT * FROM (\nSELECT 'LIMIT' AS w FROM t\n) AS rs_result LIMIT 9"), "SELECT 'LIMIT' AS w FROM t\nLIMIT 9");
  assert.equal(studioPaging('SELECT 1'), 'SELECT 1');
});

// ----------------------------------------------------- Data tree

test('the Data tree has tables, views, keys and auto-increment columns', async () => {
  setDriver(
    makeDriver((sql) => {
      if (/information_schema\.TABLES/.test(sql)) {
        return [[{ TABLE_SCHEMA: 'demo', TABLE_NAME: 'flights', TABLE_TYPE: 'BASE TABLE' }, { TABLE_SCHEMA: 'demo', TABLE_NAME: 'busy', TABLE_TYPE: 'VIEW' }], []];
      }
      if (/information_schema\.COLUMNS/.test(sql)) {
        return [
          [
            { TABLE_SCHEMA: 'demo', TABLE_NAME: 'flights', COLUMN_NAME: 'flight_id', ORDINAL_POSITION: 1, DATA_TYPE: 'int', COLUMN_TYPE: 'int(11)', IS_NULLABLE: 'NO', EXTRA: 'auto_increment', NUMERIC_PRECISION: 10, NUMERIC_SCALE: 0 },
            { TABLE_SCHEMA: 'demo', TABLE_NAME: 'flights', COLUMN_NAME: 'fare', ORDINAL_POSITION: 2, DATA_TYPE: 'decimal', COLUMN_TYPE: 'decimal(8, 2)', IS_NULLABLE: 'YES', NUMERIC_PRECISION: 8, NUMERIC_SCALE: 2 },
            { TABLE_SCHEMA: 'demo', TABLE_NAME: 'busy', COLUMN_NAME: 'n', ORDINAL_POSITION: 1, DATA_TYPE: 'bigint', COLUMN_TYPE: 'bigint', IS_NULLABLE: 'YES' },
          ],
          [],
        ];
      }
      return [
        [
          { TABLE_SCHEMA: 'demo', TABLE_NAME: 'flights', COLUMN_NAME: 'flight_id', CONSTRAINT_NAME: 'PRIMARY', ORDINAL_POSITION: 1 },
          { TABLE_SCHEMA: 'demo', TABLE_NAME: 'flights', COLUMN_NAME: 'fare', CONSTRAINT_NAME: 'fk_fare', ORDINAL_POSITION: 1, REFERENCED_TABLE_SCHEMA: 'demo', REFERENCED_TABLE_NAME: 'fares', REFERENCED_COLUMN_NAME: 'id' },
        ],
        [],
      ];
    }),
  );
  const { tables } = await extractSchema(conn());
  assert.equal(tables.length, 2);
  const flights = tables.find((t) => t.name === 'flights');
  assert.equal(flights.type, 'TABLE');
  assert.equal(flights.schema, 'demo');
  assert.equal(flights.columns[0].primaryKey, true);
  assert.equal(flights.columns[0].autoincrement, true);
  assert.equal(flights.columns[0].typeName, 'int');
  assert.equal(flights.columns[1].typeName, 'decimal(8,2)');
  assert.deepEqual(flights.columns[1].foreignKeys, [{ name: 'fk_fare', schema: 'demo', tableName: 'fares', columnName: 'id', keySeq: 1 }]);
  assert.equal(tables.find((t) => t.name === 'busy').type, 'VIEW');
});

// -------------------------------------------- pickers and server check

test('the database picker leaves out the system databases and needs no database', async () => {
  const driver = makeDriver(() => [[['Shop'], ['mysql'], ['analytics'], ['sys']], [{ name: 'Database' }]]);
  setDriver(driver);
  assert.deepEqual(await listDatabases(conn({ database: '' })), ['Shop', 'analytics']);
  assert.equal(driver.created[0].config.database, undefined);
});

test('the server check tells the service, TLS, a read-only replica and the sign-in plugin', async () => {
  assert.equal(platformOf({ aurora_version: '3.08.0', basedir: '/rdsdbbin/oscar-8.0.mysql_aurora.3.08.0/' }), 'Amazon Aurora MySQL');
  assert.equal(platformOf({ basedir: '/rdsdbbin/mysql-8.0.40.R1/' }), 'Amazon RDS for MySQL');
  assert.equal(platformOf({ basedir: '/usr/' }, '8.0.31-google'), 'Google Cloud SQL for MySQL');
  assert.equal(platformOf({ aad_auth_only: 'OFF' }), 'Azure Database for MySQL');
  assert.equal(platformOf({ basedir: '/usr/' }, '8.0.46-37'), null);
  assert.equal(pluginOf("CREATE USER `iam`@`%` IDENTIFIED WITH 'AWSAuthenticationPlugin' AS 'RDS' REQUIRE SSL"), 'AWSAuthenticationPlugin');
  assert.equal(pluginOf('CREATE USER `u`@`%` IDENTIFIED WITH caching_sha2_password AS ...'), 'caching_sha2_password');
  assert.equal(pluginOf(null), null);
  setDriver(
    makeDriver((sql) => {
      if (/^SHOW SESSION STATUS/.test(sql)) return [[{ Variable_name: 'Ssl_cipher', Value: 'TLS_AES_256_GCM_SHA384' }, { Variable_name: 'Ssl_version', Value: 'TLSv1.3' }], []];
      if (/^SHOW GLOBAL VARIABLES/.test(sql)) return [[{ Variable_name: 'aurora_version', Value: '3.08.0' }, { Variable_name: 'basedir', Value: '/rdsdbbin/oscar/' }], []];
      if (/^SHOW CREATE USER/.test(sql)) return [[["CREATE USER `iam_user`@`%` IDENTIFIED WITH 'AWSAuthenticationPlugin' AS 'RDS'"]], []];
      return [[{ version: '8.0.39', version_comment: 'Source distribution', current_user_name: 'iam_user@%', db: 'shop', read_only: 0, innodb_read_only: 1, require_secure_transport: 1 }], []];
    }),
  );
  setTokenDeps({ run: async () => 'tok' });
  const result = await checkServer(conn({ provider: 'other', host: 'db.example.com', auth: 'gcp-iam', caSource: 'system' }));
  assert.equal(result.platform, 'Amazon Aurora MySQL');
  assert.equal(result.auroraVersion, '3.08.0');
  assert.deepEqual(result.tls, { version: 'TLSv1.3', cipher: 'TLS_AES_256_GCM_SHA384' });
  assert.equal(result.readOnly, true);
  assert.equal(result.secureTransportOnly, true);
  assert.equal(result.plugin, 'AWSAuthenticationPlugin');
  assert.equal(result.tokenUser, true);
  assert.equal(result.lines[0], 'Amazon Aurora MySQL 8.0.39 (Aurora 3.08.0) · Source distribution');
  assert.match(result.lines.join('\n'), /with a token[\s\S]*require_secure_transport[\s\S]*Read-only[\s\S]*AWS IAM tokens/);
});

// ------------------------------------------------------------ misc

test('same target, name hint and the assistant hint', () => {
  assert.equal(sameTarget(conn(), conn({ host: 'SHOP.c9akciq32.eu-central-1.rds.amazonaws.com', name: 'x' })), true);
  assert.equal(sameTarget(conn(), conn({ database: 'other' })), false);
  assert.equal(nameHint(conn()), 'shop');
  assert.equal(nameHint(conn({ database: '' })), 'shop');
  assert.equal(nameHint({ host: '10.0.0.5', name: 'n' }), 'n');
  assert.match(agentHint(), /backtick[\s\S]*SUPER[\s\S]*mysql\.rds_[\s\S]*reader endpoint/);
});
