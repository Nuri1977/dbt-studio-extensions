// Main-process half of the Cloud MySQL extension: how Studio reaches a
// managed MySQL server in a cloud (Amazon RDS for MySQL and Aurora MySQL,
// Google Cloud SQL for MySQL, Azure Database for MySQL Flexible Server) or
// any other MySQL server reached over TLS.
//
// The MySQL protocol itself is nothing new. What this extension adds are the
// cloud parts:
//   - a provider choice that sets the SSL mode (VERIFY_IDENTITY or VERIFY_CA)
//     and the CA to check the server against: Amazon's public RDS CA bundle
//     ships with the extension (certs/aws-rds-global-bundle.pem); Azure's
//     servers chain to public roots that Node already trusts; Cloud SQL's
//     per-instance CA is a file the user downloads;
//   - sign-in with a short-lived token instead of a password: an RDS IAM
//     token signed here (AWS Signature Version 4, no AWS SDK), a Cloud SQL
//     login token from `gcloud sql generate-login-token`, or a Microsoft
//     Entra token from `az`. The services ask for the token in clear text
//     (the mysql_clear_password plugin), which the driver sends only for a
//     token sign-in and only over TLS. A token is fetched for every new
//     connection, because it expires;
//   - a server check that shows the TLS version and cipher in use, which
//     cloud service the server looks like, whether it takes only TLS, whether
//     it is read-only (an Aurora reader, a read replica) and which plugin the
//     user signs in with;
//   - host-name notes and errors that say what to change.
//
// Queries go through mysql2, a pure-JavaScript driver bundled into
// vendor/mysql2.js, so the extension has no native parts.
//
// A saved connection looks like:
//   { type: 'cloudmysql', name, provider, host, port, database, username,
//     password, sslmode, caSource, sslca, auth, awsRegion, awsProfile,
//     awsAccessKeyId, awsCliPath, gcloudPath, azPath }
// The AWS secret access key and session token are kept in Studio's keystore
// only (descriptor `secrets`), never in the saved connection.
//
// MySQL has no schemas inside a database: dbt's `schema` is the database.

const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const childProcess = require('node:child_process');

const DEFAULT_PORT = 3306;
// MySQL's own names for the client's --ssl-mode (PREFERRED is left out: a
// cloud connection should not fall back to plain TCP without saying so).
const SSL_MODES = ['DISABLED', 'REQUIRED', 'VERIFY_CA', 'VERIFY_IDENTITY'];
const CA_SOURCES = ['aws-rds', 'system', 'file'];
const AUTH_METHODS = ['password', 'aws-iam', 'gcp-iam', 'azure-entra'];
const PROVIDER_IDS = ['aws', 'gcp', 'azure', 'other'];
const CLIENT_IDLE_MS = 5 * 60 * 1000;
const TOKEN_COMMAND_TIMEOUT_MS = 60 * 1000;
// An RDS IAM token is valid for 15 minutes (the most RDS accepts).
const RDS_TOKEN_SECONDS = 900;
const AWS_CA_FILE = path.join(__dirname, 'certs', 'aws-rds-global-bundle.pem');

// What each provider sets when it is picked in the form. The user can change
// every value afterwards.
const PROVIDERS = {
  aws: {
    label: 'Amazon RDS / Aurora MySQL',
    sslmode: 'VERIFY_IDENTITY',
    caSource: 'aws-rds',
    auth: ['password', 'aws-iam'],
    hostHint: '<instance>.<id>.<region>.rds.amazonaws.com; Aurora: <cluster>.cluster-<id>.<region>.rds.amazonaws.com (writer) or .cluster-ro-... (reader)',
  },
  gcp: {
    label: 'Google Cloud SQL for MySQL',
    // The server certificate of a Cloud SQL instance with its own CA names
    // the instance (project:instance), not the IP address, so the host name
    // cannot be checked: VERIFY_CA with the instance's server-ca.pem.
    sslmode: 'VERIFY_CA',
    caSource: 'file',
    auth: ['password', 'gcp-iam'],
    hostHint: "The instance's public or private IP, or 127.0.0.1 with the Cloud SQL Auth Proxy (then SSL mode DISABLED: the proxy encrypts)",
  },
  azure: {
    label: 'Azure Database for MySQL (Flexible Server)',
    sslmode: 'VERIFY_IDENTITY',
    caSource: 'system',
    auth: ['password', 'azure-entra'],
    hostHint: '<server>.mysql.database.azure.com',
  },
  other: {
    label: 'Other (any MySQL over TLS)',
    sslmode: 'VERIFY_IDENTITY',
    caSource: 'system',
    auth: ['password', 'aws-iam', 'gcp-iam', 'azure-entra'],
    hostHint: 'The server name on its certificate',
  },
};

// Databases MySQL keeps for itself; not shown in the Data tree or the
// database picker.
const SYSTEM_DATABASES = ['information_schema', 'mysql', 'performance_schema', 'sys'];
const isSystemDatabase = (name) => SYSTEM_DATABASES.includes(String(name).toLowerCase());

// Sign-in plugins of users that sign in with a token, as SHOW CREATE USER
// names them.
const TOKEN_PLUGINS = {
  AWSAuthenticationPlugin: 'AWS IAM tokens (RDS)',
  aad_auth: 'Microsoft Entra tokens (Azure)',
  cloudsql_iam_authentication: 'Google IAM tokens (Cloud SQL)',
  auth_pam_compat: 'a password or token sent in clear text (PAM)',
  mysql_clear_password: 'a password or token sent in clear text',
};

// The keystore holds username, password and token as for every database,
// and the AWS secret key and session token of this extension. The AWS ones
// are not copied into notebook exports.
const SECRETS = [
  { field: 'username', key: 'user' },
  { field: 'password', key: 'password' },
  { field: 'token', key: 'token' },
  { field: 'keyfile', key: 'bigquery' },
  { field: 'awsSecretAccessKey', key: 'aws-secret', exportable: false },
  { field: 'awsSessionToken', key: 'aws-session', exportable: false },
];

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'cloudmysql',
  displayName: 'Cloud MySQL',
  aliases: ['rds-mysql', 'aurora-mysql', 'cloudsql-mysql', 'azure-mysql'],
  capabilities: { dbt: true },
  secrets: SECRETS,
  storedKeys: ['aws-secret', 'aws-session'],
  sql: { rules: { quote: 'backtick', folding: 'none', limit: 'limit' } },
  lineageDialect: 'mysql',
};

const text = (value) => (value == null ? '' : String(value).trim());
const hostOf = (conn) => text(conn.host);
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const providerOf = (conn) => (PROVIDER_IDS.includes(conn.provider) ? conn.provider : detectProvider(hostOf(conn)) || 'other');
const sslModeOf = (conn) => (SSL_MODES.includes(conn.sslmode) ? conn.sslmode : PROVIDERS[providerOf(conn)].sslmode);
const caSourceOf = (conn) => (CA_SOURCES.includes(conn.caSource) ? conn.caSource : PROVIDERS[providerOf(conn)].caSource);
const authOf = (conn) => (AUTH_METHODS.includes(conn.auth) ? conn.auth : 'password');
const databaseOf = (conn) => text(conn.database);
const isTemplated = (value) => typeof value === 'string' && value.includes('{{');
const isLocal = (host) => /^(localhost|127\.\d+\.\d+\.\d+|::1)$/i.test(host);
const verifying = (conn) => sslModeOf(conn) === 'VERIFY_CA' || sslModeOf(conn) === 'VERIFY_IDENTITY';

// ------------------------------------------------------------ host names

// The cloud a host name belongs to, from its domain; null when it does not
// tell (an IP address, a private DNS name).
function detectProvider(host) {
  const h = String(host || '').toLowerCase();
  if (/\.rds\.amazonaws\.com(\.cn)?$/.test(h)) return 'aws';
  if (/\.mysql\.database\.(azure\.com|chinacloudapi\.cn|usgovcloudapi\.net)$/.test(h)) return 'azure';
  return null;
}

// The AWS region in an RDS endpoint: mydb.abc123.eu-central-1.rds.amazonaws.com.
function regionOfHost(host) {
  const match = /\.([a-z]{2}(?:-gov|-iso[a-z]?)?-[a-z]+-\d+)\.rds\.amazonaws\.com(\.cn)?$/i.exec(String(host || ''));
  return match ? match[1].toLowerCase() : null;
}

// Aurora endpoints: the cluster (writer) endpoint, the reader endpoint, a
// custom endpoint or one instance. Null for anything else.
function auroraEndpointKind(host) {
  const h = String(host || '').toLowerCase();
  if (!/\.rds\.amazonaws\.com(\.cn)?$/.test(h)) return null;
  const label = h.split('.')[1] || '';
  if (/^cluster-ro-/.test(label)) return 'reader';
  if (/^cluster-custom-/.test(label)) return 'custom';
  if (/^cluster-/.test(label)) return 'writer';
  return null;
}

// What the form shows under the host field.
function hostNotes(conn) {
  const host = hostOf(conn);
  const provider = providerOf(conn);
  const notes = [];
  const detected = detectProvider(host);
  if (detected && conn.provider && conn.provider !== 'other' && detected !== conn.provider) {
    notes.push(`This host name is ${PROVIDERS[detected].label}, not ${PROVIDERS[conn.provider].label}.`);
  }
  const aurora = auroraEndpointKind(host);
  if (aurora === 'reader') {
    notes.push('Aurora reader endpoint: it spreads connections over the Aurora Replicas and is read-only. dbt needs the cluster (writer) endpoint.');
  } else if (aurora === 'writer') {
    notes.push('Aurora cluster (writer) endpoint: reads and writes go to the current primary, also after a failover.');
  } else if (aurora === 'custom') {
    notes.push('Aurora custom endpoint: it may lead to readers only, which are read-only.');
  }
  if (provider === 'azure' && /@/.test(text(conn.username)) && authOf(conn) === 'password') {
    notes.push('Flexible Server takes the plain user name. The user@server form was only for Single Server, which Azure retired.');
  }
  if (host && net.isIP(host) && sslModeOf(conn) === 'VERIFY_IDENTITY') {
    notes.push('VERIFY_IDENTITY checks the name on the certificate, and the driver cannot check an IP address: connect by the name (the endpoint), or use VERIFY_CA.');
  } else if (provider === 'aws' && host && net.isIP(host)) {
    notes.push('Use the endpoint name, not its IP address: the certificate names the endpoint, and an IAM token is signed for the name.');
  }
  if (provider === 'gcp' && isLocal(host)) {
    notes.push('Cloud SQL Auth Proxy on this computer: the proxy encrypts and checks the server, so SSL mode DISABLED is right here.');
  }
  return notes;
}

// ------------------------------------------------- AWS Signature Version 4
// The same signer as in the Cloud PostgreSQL extension: an RDS IAM token is
// the same for RDS for MySQL, Aurora MySQL and the PostgreSQL engines.

const sha256Hex = (data) => crypto.createHash('sha256').update(data, 'utf8').digest('hex');
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data, 'utf8').digest();

// RFC 3986 encoding as SigV4 wants it: everything but A-Z a-z 0-9 - _ . ~.
const uriEncode = (value) =>
  encodeURIComponent(String(value)).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

// The SigV4 signing key: kSecret -> date -> region -> service -> aws4_request.
function signingKey(secretAccessKey, dateStamp, region, service) {
  const kDate = hmac(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  return hmac(kService, 'aws4_request');
}

const amzDateOf = (date) => date.toISOString().replace(/[:-]|\.\d{3}/g, '');

// A presigned GET in the query string (X-Amz-* parameters), as the AWS SDKs
// make it. Only the host header is signed.
function presign({ host, path: pathName = '/', query = {}, service, region, credentials, date = new Date(), expires, payloadHash }) {
  const amzDate = amzDateOf(date);
  const dateStamp = amzDate.slice(0, 8);
  const scope = `${dateStamp}/${region}/${service}/aws4_request`;
  const params = {
    ...query,
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${credentials.accessKeyId}/${scope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(expires),
    'X-Amz-SignedHeaders': 'host',
  };
  if (credentials.sessionToken) params['X-Amz-Security-Token'] = credentials.sessionToken;
  const pairs = Object.keys(params).map((key) => [uriEncode(key), uriEncode(params[key])]);
  const canonicalQuery = [...pairs]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : 1))
    .map(([key, value]) => `${key}=${value}`)
    .join('&');
  // The URL keeps the order the parameters were added in (as the AWS SDKs
  // write it); the signature is over the sorted, canonical form.
  const urlQuery = pairs.map(([key, value]) => `${key}=${value}`).join('&');
  const canonicalRequest = ['GET', pathName, canonicalQuery, `host:${host}`, '', 'host', payloadHash].join('\n');
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n');
  const signature = crypto
    .createHmac('sha256', signingKey(credentials.secretAccessKey, dateStamp, region, service))
    .update(stringToSign, 'utf8')
    .digest('hex');
  return { query: `${urlQuery}&X-Amz-Signature=${signature}`, signature, canonicalRequest, stringToSign };
}

// An RDS IAM authentication token: a presigned "connect" request for the DB
// user, without the https:// in front. RDS and Aurora MySQL take it as the
// password of a user IDENTIFIED WITH AWSAuthenticationPlugin AS 'RDS', sent
// in clear text over TLS, for 15 minutes from `date`.
function rdsAuthToken({ host, port, user, region, credentials, date = new Date() }) {
  if (!host) throw new Error('The host is needed for an IAM token');
  if (!user) throw new Error('The user is needed for an IAM token');
  if (!region) throw new Error('The AWS region is needed for an IAM token (it is not in this host name): set it in the form');
  const hostPort = `${host}:${port || DEFAULT_PORT}`;
  const signed = presign({
    host: hostPort,
    path: '/',
    query: { Action: 'connect', DBUser: user },
    service: 'rds-db',
    region,
    credentials,
    date,
    expires: RDS_TOKEN_SECONDS,
    payloadHash: sha256Hex(''),
  });
  return `${hostPort}/?${signed.query}`;
}

// ------------------------------------------------------- AWS credentials

// The [profile] sections of an AWS credentials or config file.
function parseIni(content) {
  const sections = {};
  let current = null;
  String(content || '')
    .split(/\r?\n/)
    .forEach((raw) => {
      const line = raw.replace(/^\s+|\s+$/g, '');
      if (!line || line.startsWith('#') || line.startsWith(';')) return;
      const header = /^\[\s*([^\]]+?)\s*\]$/.exec(line);
      if (header) {
        current = header[1].replace(/^profile\s+/, '');
        sections[current] = sections[current] || {};
        return;
      }
      const pair = /^([^=]+?)\s*=\s*(.*)$/.exec(line);
      if (pair && current) sections[current][pair[1].toLowerCase()] = pair[2];
    });
  return sections;
}

const readIfThere = (file) => {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
};

// Where the AWS credentials of an IAM connection come from, in this order:
// the access key in the form (its secret from Studio's keystore); the
// AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY / AWS_SESSION_TOKEN environment
// variables (when no profile is named); the named profile (or AWS_PROFILE,
// or default) of ~/.aws/credentials; and, for a profile without keys (SSO,
// credential_process), `aws configure export-credentials`.
async function awsCredentials(conn, deps = {}) {
  const env = deps.env || process.env;
  const home = deps.home || os.homedir();
  const accessKeyId = text(conn.awsAccessKeyId);
  if (accessKeyId) {
    const secretAccessKey = text(conn.awsSecretAccessKey);
    if (!secretAccessKey) throw new Error('The AWS secret access key of this access key is missing: enter it in the form');
    return { accessKeyId, secretAccessKey, sessionToken: text(conn.awsSessionToken) || undefined, source: 'form' };
  }
  const named = text(conn.awsProfile);
  if (!named && env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY) {
    return {
      accessKeyId: env.AWS_ACCESS_KEY_ID,
      secretAccessKey: env.AWS_SECRET_ACCESS_KEY,
      sessionToken: env.AWS_SESSION_TOKEN || undefined,
      source: 'environment',
    };
  }
  const profile = named || env.AWS_PROFILE || 'default';
  const file = env.AWS_SHARED_CREDENTIALS_FILE || path.join(home, '.aws', 'credentials');
  const section = parseIni(readIfThere(file))[profile];
  if (section && section.aws_access_key_id && section.aws_secret_access_key) {
    return {
      accessKeyId: section.aws_access_key_id,
      secretAccessKey: section.aws_secret_access_key,
      sessionToken: section.aws_session_token || undefined,
      source: `profile ${profile}`,
    };
  }
  // A profile that signs in another way (IAM Identity Center, a role, a
  // credential process): the AWS CLI turns it into keys.
  const run = deps.run || runCommand;
  let output;
  try {
    output = await run(text(conn.awsCliPath) || 'aws', ['configure', 'export-credentials', '--profile', profile, '--format', 'process']);
  } catch (error) {
    throw new Error(
      `No AWS credentials found: enter an access key, set AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY, or add the profile "${profile}" to ${file}` +
        ` (the AWS CLI could not export it either: ${error.message})`,
    );
  }
  let parsed;
  try {
    parsed = JSON.parse(output);
  } catch {
    throw new Error('The AWS CLI did not answer with credentials');
  }
  if (!parsed.AccessKeyId || !parsed.SecretAccessKey) throw new Error('The AWS CLI did not answer with credentials');
  return {
    accessKeyId: parsed.AccessKeyId,
    secretAccessKey: parsed.SecretAccessKey,
    sessionToken: parsed.SessionToken || undefined,
    source: `profile ${profile} (AWS CLI)`,
  };
}

const awsRegionOf = (conn, env = process.env) =>
  text(conn.awsRegion) || regionOfHost(hostOf(conn)) || env.AWS_REGION || env.AWS_DEFAULT_REGION || null;

// --------------------------------------------- Google and Azure CLI tokens

// Runs a program with fixed arguments (no shell on macOS and Linux) and
// gives its standard output. On Windows the CLIs are .cmd files, which run
// only through the shell.
function runCommand(program, args, { timeout = TOKEN_COMMAND_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    const windows = process.platform === 'win32';
    const file = windows ? `"${program.replace(/"/g, '')}"` : program;
    childProcess.execFile(
      file,
      args,
      { timeout, windowsHide: true, shell: windows, maxBuffer: 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) {
          if (error.code === 'ENOENT') {
            reject(Object.assign(new Error(`${program} was not found`), { code: 'ENOENT' }));
            return;
          }
          const detail = String(stderr || '').trim().split(/\r?\n/).filter(Boolean).slice(-3).join(' ');
          reject(new Error(detail || error.message));
          return;
        }
        resolve(String(stdout || '').trim());
      },
    );
  });
}

const lastLine = (output) => String(output || '').trim().split(/\r?\n/).filter(Boolean).pop() || '';

// Cloud SQL for MySQL takes a login token from `gcloud sql
// generate-login-token` (an OAuth 2.0 access token limited to Cloud SQL
// sign-in) as the password of an IAM user.
async function gcloudToken(conn, run = runCommand) {
  const program = text(conn.gcloudPath) || 'gcloud';
  try {
    const token = lastLine(await run(program, ['sql', 'generate-login-token']));
    if (!token) throw new Error('gcloud answered with no token');
    return token;
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new Error('gcloud was not found: install the Google Cloud CLI and run "gcloud auth login", or set the path to gcloud in the form');
    }
    throw new Error(`gcloud could not give a login token: ${error.message}`);
  }
}

async function azureToken(conn, run = runCommand) {
  const program = text(conn.azPath) || 'az';
  try {
    const token = lastLine(
      await run(program, ['account', 'get-access-token', '--resource-type', 'oss-rdbms', '--query', 'accessToken', '--output', 'tsv']),
    );
    if (!token) throw new Error('az answered with no token');
    return token;
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new Error('az was not found: install the Azure CLI and run "az login", or set the path to az in the form');
    }
    throw new Error(`az could not give an access token: ${error.message}`);
  }
}

// The token that stands in for the password, fetched now. `deps` lets the
// tests stand in for the clock, the environment and the CLIs.
async function fetchToken(conn, deps = {}) {
  const auth = authOf(conn);
  if (auth === 'aws-iam') {
    const credentials = await awsCredentials(conn, deps);
    return rdsAuthToken({
      host: hostOf(conn),
      port: portOf(conn),
      user: text(conn.username),
      region: awsRegionOf(conn, deps.env || process.env),
      credentials,
      date: deps.now ? deps.now() : new Date(),
    });
  }
  if (auth === 'gcp-iam') return gcloudToken(conn, deps.run);
  if (auth === 'azure-entra') return azureToken(conn, deps.run);
  throw new Error('This connection signs in with a password');
}

// Stand-ins for the tests.
let tokenDeps = {};

// --------------------------------------------------------------------- TLS

let awsBundle = null;
const readAwsBundle = () => {
  if (awsBundle === null) awsBundle = fs.readFileSync(AWS_CA_FILE, 'utf8');
  return awsBundle;
};

// The CA certificates a connection checks the server against, or undefined
// for Node's built-in public roots.
function caOf(conn) {
  const source = caSourceOf(conn);
  if (source === 'aws-rds') return readAwsBundle();
  if (source === 'file') {
    const file = text(conn.sslca);
    if (!file) throw new Error('Pick the CA certificate file (ssl-ca) or another CA source');
    try {
      return fs.readFileSync(file, 'utf8');
    } catch (error) {
      throw new Error(`The CA file ${file} cannot be read: ${error.code || error.message}`);
    }
  }
  return undefined;
}

// The path of the CA file, or 'system' for the public roots.
function caPathOf(conn) {
  const source = caSourceOf(conn);
  if (source === 'aws-rds') return AWS_CA_FILE;
  if (source === 'file') return text(conn.sslca);
  return 'system';
}

// mysql2's TLS settings for the SSL mode. mysql2 checks the host name only
// with verifyIdentity, and not at all for an IP address (validate refuses
// that combination).
function sslOf(conn) {
  const mode = sslModeOf(conn);
  if (mode === 'DISABLED') return undefined;
  // REQUIRED: encrypted, certificate not checked (as the mysql client).
  if (mode === 'REQUIRED') return { rejectUnauthorized: false, minVersion: 'TLSv1.2' };
  const options = { rejectUnauthorized: true, verifyIdentity: mode === 'VERIFY_IDENTITY', minVersion: 'TLSv1.2' };
  const ca = caOf(conn);
  if (ca !== undefined) options.ca = ca;
  return options;
}

// ------------------------------------------------------------------ dbt

// Studio sets db-password-<name> before a dbt command only when the keystore
// holds a password. dbt stops on an env_var that is not set, so the
// password reference gets an empty default.
const withEmptyDefault = (ref) =>
  typeof ref === 'string' ? ref.replace(/^\{\{\s*env_var\((["'])([^"']+)\1\)\s*\}\}$/, '{{ env_var("$2", "") }}') : ref;

// dbt runs through the community adapter dbt-mysql (type `mysql`). Its
// profile takes server, port, username, password and schema (the database)
// and has no TLS settings: mysql-connector-python, which it uses, turns TLS
// on whenever the server offers it (every cloud server does, and those with
// require_secure_transport insist), but does not check the certificate.
// With a token the profile reads the password from db-token-<connection>,
// which Studio sets from its keystore before every dbt command; the form's
// "Get a token for dbt" puts a fresh token there. mysql-connector-python
// answers the server's mysql_clear_password request with it over TLS.
const dbtSupport = {
  adapterType: 'mysql',
  adapterPackage: 'dbt-mysql',
  toProfileOutput: (conn, refs) => ({
    type: 'mysql',
    server: hostOf(conn),
    port: portOf(conn),
    username: refs.env('user'),
    password: withEmptyDefault(refs.env(authOf(conn) === 'password' ? 'password' : 'token')),
    schema: databaseOf(conn),
    threads: 4,
  }),
  // For a dbt project that is cloned or imported: the connection settings of
  // its profiles.yml. The provider comes from the host name; secrets are
  // asked for.
  fromProfileOutput: (output) => {
    const user = output.username || output.user || output.UID;
    const host = output.server || output.host;
    const provider = detectProvider(host) || 'other';
    const result = {
      host,
      port: Number(output.port) || DEFAULT_PORT,
      database: output.schema || output.database || '',
      provider,
      auth: 'password',
      sslmode: PROVIDERS[provider].sslmode,
      caSource: PROVIDERS[provider].caSource,
    };
    if (user && !isTemplated(user)) result.username = user;
    return result;
  },
};

// ------------------------------------------------------------- Rosetta

// MySQL Connector/J (jdbc:mysql). It takes its CA from a Java trust store,
// not from a PEM file, so the public roots (Java's own trust store) verify
// as the connection does; a CA file or the Amazon bundle cannot be given in
// the URL and is written as sslMode=REQUIRED (encrypted, not checked). The
// user and password come from Studio's keystore (main.conf).
const JDBC_MODES = { DISABLED: 'DISABLED', REQUIRED: 'REQUIRED', VERIFY_CA: 'VERIFY_CA', VERIFY_IDENTITY: 'VERIFY_IDENTITY' };
const rosettaSupport = {
  toJdbcUrl: (conn) => {
    let mode = JDBC_MODES[sslModeOf(conn)];
    if (verifying(conn) && caSourceOf(conn) !== 'system') mode = 'REQUIRED';
    return `jdbc:mysql://${hostOf(conn)}:${portOf(conn)}/${encodeURIComponent(databaseOf(conn))}?sslMode=${mode}`;
  },
};

// ------------------------------------------------------------ the driver

let driver = null;
const loadDriver = () => {
  if (!driver) driver = require('./vendor/mysql2.js');
  return driver;
};

// The mysql2 settings of a saved connection and the password (or token) to
// send. Dates, times, decimals and 64-bit integers come back as the text
// the server sent. The clear-text plugin is on only for a token sign-in.
const toConfig = (conn, password) => ({
  host: hostOf(conn),
  port: portOf(conn),
  user: text(conn.username),
  password: password || '',
  database: databaseOf(conn) || undefined,
  ssl: sslOf(conn),
  enableCleartextPlugin: authOf(conn) !== 'password',
  multipleStatements: true,
  dateStrings: true,
  supportBigNumbers: true,
  bigNumberStrings: true,
  decimalNumbers: false,
  connectTimeout: 30000,
  connectAttributes: { program_name: 'Rosetta DBT Studio' },
});

const passwordOf = (conn) => (authOf(conn) === 'password' ? Promise.resolve(conn.password || '') : fetchToken(conn, tokenDeps));

// A new connection, with a fresh token when the connection signs in with one.
const connectNew = async (conn, overrides = {}) => {
  const config = { ...toConfig(conn, await passwordOf(conn)), ...overrides };
  return new Promise((resolve, reject) => {
    const connection = loadDriver().createConnection(config);
    connection.connect((error) => {
      if (error) {
        connection.destroy();
        reject(error);
      } else resolve(connection);
    });
    // A connection the server drops later must not stop Studio; it is
    // simply not reused (see acquire).
    connection.on('error', () => {});
  });
};

const run = (connection, options) =>
  new Promise((resolve, reject) => {
    connection.query(options, (error, rows, fields) => (error ? reject(error) : resolve({ rows, fields })));
  });

const closeConnection = (connection) =>
  new Promise((resolve) => {
    try {
      connection.end(() => resolve());
    } catch {
      resolve();
    }
  });

// What makes two connections the same client: the settings without the
// password, plus whose credentials sign in.
const clientKey = (conn) =>
  JSON.stringify({
    host: hostOf(conn).toLowerCase(),
    port: portOf(conn),
    user: text(conn.username),
    database: databaseOf(conn),
    sslmode: sslModeOf(conn),
    ca: verifying(conn) ? caPathOf(conn) : null,
    auth: authOf(conn),
    password: authOf(conn) === 'password' ? crypto.createHash('sha256').update(String(conn.password || '')).digest('hex') : null,
    awsAccessKeyId: text(conn.awsAccessKeyId),
    awsProfile: text(conn.awsProfile),
    awsRegion: text(conn.awsRegion),
    gcloudPath: text(conn.gcloudPath),
    azPath: text(conn.azPath),
  });

// One connection per distinct connection settings, reused for queries; a
// connection unused for five minutes is closed. Queries on one connection
// run one after the other, as in the mysql client.
const clients = new Map();
let sweeper = null;

const closeClient = async (key) => {
  const entry = clients.get(key);
  if (!entry) return;
  clients.delete(key);
  try {
    await closeConnection(await entry.client);
  } catch {
    // It never connected, or is already closed.
  }
};

const sweep = () => {
  const now = Date.now();
  for (const [key, entry] of clients) {
    if (entry.active === 0 && now - entry.lastUsed > CLIENT_IDLE_MS) closeClient(key);
  }
  if (clients.size === 0 && sweeper) {
    clearInterval(sweeper);
    sweeper = null;
  }
};

const acquire = (conn) => {
  const key = clientKey(conn);
  let entry = clients.get(key);
  if (!entry) {
    entry = { client: connectNew(conn), active: 0, lastUsed: Date.now() };
    clients.set(key, entry);
    entry.client
      .then((client) => {
        // A connection the server closed (wait_timeout, a failover) is not
        // reused; the next query opens a new one.
        const forget = () => {
          if (clients.get(key) === entry) clients.delete(key);
        };
        client.on('error', forget);
        client.on('end', forget);
      })
      .catch(() => {
        if (clients.get(key) === entry) clients.delete(key);
      });
    if (!sweeper) {
      sweeper = setInterval(sweep, 60000);
      if (sweeper.unref) sweeper.unref();
    }
  }
  entry.active += 1;
  const release = () => {
    entry.active -= 1;
    entry.lastUsed = Date.now();
  };
  return { client: entry.client, release };
};

const closeAllClients = async () => {
  if (sweeper) {
    clearInterval(sweeper);
    sweeper = null;
  }
  await Promise.all(Array.from(clients.keys()).map(closeClient));
};

const CA_NAMES = {
  'aws-rds': 'the Amazon RDS CA bundle',
  system: 'the public root certificates',
  file: 'the CA file',
};

const NOT_TRUSTED = /self[- ]signed certificate|unable to get (local )?issuer certificate|unable to verify the first certificate|certificate not trusted|SELF_SIGNED_CERT|UNABLE_TO_(GET_ISSUER|VERIFY_LEAF)/i;

// Errors in words a user can act on. `conn` adds what to change for TLS and
// token sign-in.
const messageOf = (error, conn = {}) => {
  if (!error) return 'Unknown error';
  const message = error.sqlMessage || error.message || String(error);
  if (error.code === 'ECONNREFUSED') {
    return `Nothing answers at ${error.address || 'the host'}:${error.port || ''}. Is the server running, and does its firewall or security group let this computer in?`;
  }
  if (error.code === 'ENOTFOUND') return `The host ${error.hostname || ''} was not found`;
  if (error.code === 'ETIMEDOUT') {
    return `${message}\nHINT: cloud servers answer only addresses they allow (an RDS security group, Cloud SQL authorized networks, Azure firewall rules).`;
  }
  if (error.code === 'HANDSHAKE_NO_SSL_SUPPORT') {
    return 'The server does not take TLS connections: set SSL mode to DISABLED (a Cloud SQL Auth Proxy on this computer, or a local server).';
  }
  if (NOT_TRUSTED.test(message) || NOT_TRUSTED.test(error.code || '')) {
    const source = CA_NAMES[caSourceOf(conn)] || 'the chosen CA';
    return `The server's certificate is not signed by ${source} (${message}). Pick the CA of this server, or SSL mode REQUIRED to encrypt without checking.`;
  }
  if (/does not match certificate's altnames|not in the cert's altnames/i.test(message)) {
    return `${message}\nHINT: VERIFY_IDENTITY checks that the certificate names the host. Connect with the name on the certificate (the endpoint), or use VERIFY_CA.`;
  }
  if (/certificate has expired/i.test(message)) return `The server's certificate has expired (${message})`;
  // ER_SECURE_TRANSPORT_REQUIRED, and caching_sha2_password without TLS.
  if (error.errno === 3159 || error.code === 'PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED') {
    const why =
      error.errno === 3159
        ? 'this server only takes TLS connections (require_secure_transport)'
        : 'this user signs in with caching_sha2_password, which needs TLS to send the password';
    return `${message}\nHINT: ${why}: set SSL mode to VERIFY_IDENTITY (or VERIFY_CA).`;
  }
  if (error.code === 'MYSQL_CLEAR_PASSWORD_NOT_ENABLED') {
    return 'The server asked for the password in clear text (mysql_clear_password), as it does for a user that signs in with a token (an RDS IAM user, an Entra or Cloud SQL IAM user). Pick the token sign-in of this cloud.';
  }
  const parts = [message];
  if (error.errno === 1045) {
    const auth = authOf(conn);
    if (auth === 'aws-iam') {
      parts.push(
        "HINT: an IAM token was sent. The user must be created IDENTIFIED WITH AWSAuthenticationPlugin AS 'RDS', the instance needs IAM database authentication on, the IAM policy must allow rds-db:connect for this user, and the region must be the instance's.",
      );
    } else if (auth === 'gcp-iam') {
      parts.push(
        'HINT: a Google login token was sent. The user must be the IAM user or service account added to the instance (its name cut at the @), and the instance needs the flag cloudsql_iam_authentication on.',
      );
    } else if (auth === 'azure-entra') {
      parts.push(
        'HINT: an Entra token was sent. The server needs a Microsoft Entra admin, the user must be the Entra user or group added to the server (CREATE AADUSER), and the token must be for the tenant of the server.',
      );
    }
  }
  return parts.join('\n');
};

// A value as the result grid can show it.
const toCell = (value) => {
  if (Buffer.isBuffer(value)) return `0x${value.toString('hex').toUpperCase()}`;
  if (value instanceof Date) return value.toISOString();
  if (value !== null && typeof value === 'object') return JSON.stringify(value);
  return value;
};

// Column names for a row object: SQL allows repeated ones (SELECT 1, 1).
const uniqueNames = (fields) => {
  const seen = new Map();
  return fields.map((field, index) => {
    const base = field && field.name ? field.name : `column${index + 1}`;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
};

// Several statements in one run give mysql2 a list of results (and a list
// of field lists); the grid shows the last one.
const lastResult = (rows, fields) => {
  const several = Array.isArray(fields) && fields.length > 0 && (fields[0] === undefined || Array.isArray(fields[0]));
  if (!several) return { rows, fields };
  const last = rows.length - 1;
  return { rows: rows[last], fields: fields[last] };
};

// ----------------------------------------------------- what Studio calls

// Host, port, user and TLS: enough to reach the server (the database
// picker and the server check).
const validateServer = async (conn) => {
  if (!hostOf(conn)) throw new Error('Host is required');
  if (conn.port !== undefined && conn.port !== '' && conn.port !== null) {
    const port = Number(conn.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Port must be a number between 1 and 65535');
    }
  }
  if (!text(conn.username)) throw new Error('User is required');
  if (conn.sslmode && !SSL_MODES.includes(conn.sslmode)) throw new Error(`Unknown SSL mode "${conn.sslmode}"`);
  if (conn.auth && !AUTH_METHODS.includes(conn.auth)) throw new Error(`Unknown sign-in "${conn.auth}"`);
  if (conn.caSource && !CA_SOURCES.includes(conn.caSource)) throw new Error(`Unknown CA source "${conn.caSource}"`);
  const mode = sslModeOf(conn);
  const auth = authOf(conn);
  // A token goes over the wire in clear text: only inside TLS.
  if (mode === 'DISABLED' && (auth === 'aws-iam' || auth === 'azure-entra')) {
    throw new Error('A token sign-in sends the token in clear text, so it needs TLS: set SSL mode to VERIFY_IDENTITY (or REQUIRED)');
  }
  if (mode === 'DISABLED' && auth === 'gcp-iam' && !isLocal(hostOf(conn))) {
    throw new Error('A token sign-in needs TLS, unless it goes through the Cloud SQL Auth Proxy on this computer');
  }
  if (mode === 'VERIFY_CA' && caSourceOf(conn) === 'system') {
    throw new Error('VERIFY_CA against the public roots would accept any server with a public certificate: use VERIFY_IDENTITY, or pick the server\'s CA file');
  }
  if (mode === 'VERIFY_IDENTITY' && net.isIP(hostOf(conn))) {
    throw new Error('VERIFY_IDENTITY needs the server\'s name, not an IP address (the driver checks names only): connect by the name on the certificate, or use VERIFY_CA');
  }
  if (verifying(conn) && caSourceOf(conn) === 'file' && !text(conn.sslca)) {
    throw new Error('Pick the CA certificate file (ssl-ca)');
  }
};

// A saved connection also names its database: dbt builds models there.
const validate = async (conn) => {
  await validateServer(conn);
  if (!databaseOf(conn)) throw new Error('Database is required');
};

// Opens its own connection (with a fresh token), runs fn, closes it.
const withClient = async (conn, overrides, fn) => {
  let client = null;
  try {
    client = await connectNew(conn, overrides);
    return await fn(client);
  } catch (error) {
    throw new Error(messageOf(error, conn));
  } finally {
    if (client) await closeConnection(client);
  }
};

// The test opens its own connection, so new settings (and a new token) are
// really tried.
const test = async (conn) => {
  await validate(conn);
  return withClient(conn, {}, async (client) => {
    const { rows } = await run(client, { sql: 'SELECT 1 AS ok' });
    return Boolean(rows && rows[0] && Number(rows[0].ok) === 1);
  });
};

const query = async (conn, studioSql, ctx) => {
  const sql = studioPaging(studioSql);
  let cancelled = false;
  let handle = null;
  try {
    await validate(conn);
    handle = acquire(conn);
    const client = await handle.client;
    if (ctx && ctx.onCancelable) {
      // A running statement is stopped from a second connection (with its
      // own token) with KILL QUERY, as the mysql client does on Ctrl+C. Any
      // user may stop its own statements, on the cloud services too. The
      // first connection stays open for the next statement.
      ctx.onCancelable(async () => {
        cancelled = true;
        let other = null;
        try {
          other = await connectNew(conn, { database: undefined });
          await run(other, { sql: `KILL QUERY ${Number(client.threadId)}` });
        } catch {
          // The statement may already have finished.
        } finally {
          if (other) closeConnection(other);
        }
      });
    }
    const answer = await run(client, { sql, rowsAsArray: true });
    // KILL QUERY during SLEEP() ends it with a result and no error; a
    // stopped statement still reads as cancelled.
    if (cancelled) return { success: false, error: 'Query cancelled' };
    const last = lastResult(answer.rows, answer.fields);
    if (!Array.isArray(last.fields) || !last.fields.length) {
      const header = last.rows || {};
      return { success: true, data: [], fields: [], rowCount: Number(header.affectedRows) || 0 };
    }
    const names = uniqueNames(last.fields);
    const data = (last.rows || []).map((row) =>
      Object.fromEntries(names.map((name, index) => [name, toCell(row[index])])),
    );
    return {
      success: true,
      data,
      fields: names.map((name, index) => ({ name, type: last.fields[index].columnType })),
      rowCount: data.length,
    };
  } catch (error) {
    // 1317 ER_QUERY_INTERRUPTED: the KILL QUERY above.
    return { success: false, error: cancelled || (error && error.errno === 1317) ? 'Query cancelled' : messageOf(error, conn) };
  } finally {
    if (handle) handle.release();
  }
};

// Readable type names: COLUMN_TYPE without the display widths MySQL 5.7
// adds to integers (int(11) is just int).
const typeLabel = (row) => {
  const columnType = String(row.COLUMN_TYPE || row.DATA_TYPE || '');
  return columnType.replace(/^(tinyint|smallint|mediumint|int|bigint)\(\d+\)/i, '$1').replace(/,\s+/g, ',');
};

// The tables and views of every user database, with primary keys and
// foreign keys, from information_schema.
const extractSchema = async (conn) => {
  await validate(conn);
  const handle = acquire(conn);
  try {
    const client = await handle.client;
    const where = `TABLE_SCHEMA NOT IN (${SYSTEM_DATABASES.map(() => '?').join(', ')})`;
    const tableRows = (
      await run(client, {
        sql: `SELECT TABLE_SCHEMA, TABLE_NAME, TABLE_TYPE FROM information_schema.TABLES WHERE ${where}`,
        values: SYSTEM_DATABASES,
      })
    ).rows;
    const columnRows = (
      await run(client, {
        sql: `SELECT TABLE_SCHEMA, TABLE_NAME, COLUMN_NAME, ORDINAL_POSITION, DATA_TYPE, COLUMN_TYPE, IS_NULLABLE,
                     COLUMN_KEY, EXTRA, NUMERIC_PRECISION, NUMERIC_SCALE, CHARACTER_MAXIMUM_LENGTH
                FROM information_schema.COLUMNS
               WHERE ${where}
               ORDER BY TABLE_SCHEMA, TABLE_NAME, ORDINAL_POSITION`,
        values: SYSTEM_DATABASES,
      })
    ).rows;
    const keyRows = (
      await run(client, {
        sql: `SELECT TABLE_SCHEMA, TABLE_NAME, COLUMN_NAME, CONSTRAINT_NAME, ORDINAL_POSITION,
                     REFERENCED_TABLE_SCHEMA, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME
                FROM information_schema.KEY_COLUMN_USAGE
               WHERE ${where} AND (CONSTRAINT_NAME = 'PRIMARY' OR REFERENCED_TABLE_NAME IS NOT NULL)
               ORDER BY TABLE_SCHEMA, TABLE_NAME, CONSTRAINT_NAME, ORDINAL_POSITION`,
        values: SYSTEM_DATABASES,
      })
    ).rows;
    const columnKey = (row) => `${row.TABLE_SCHEMA}.${row.TABLE_NAME}.${row.COLUMN_NAME}`;
    const primary = new Map();
    const foreign = new Map();
    keyRows.forEach((row) => {
      if (row.CONSTRAINT_NAME === 'PRIMARY') {
        primary.set(columnKey(row), Number(row.ORDINAL_POSITION));
      } else if (row.REFERENCED_TABLE_NAME) {
        const list = foreign.get(columnKey(row)) || [];
        list.push({
          name: row.CONSTRAINT_NAME,
          schema: row.REFERENCED_TABLE_SCHEMA,
          tableName: row.REFERENCED_TABLE_NAME,
          columnName: row.REFERENCED_COLUMN_NAME,
          keySeq: Number(row.ORDINAL_POSITION),
        });
        foreign.set(columnKey(row), list);
      }
    });
    const kinds = new Map(tableRows.map((row) => [`${row.TABLE_SCHEMA}.${row.TABLE_NAME}`, row.TABLE_TYPE]));
    const tables = new Map();
    columnRows.forEach((row) => {
      const key = `${row.TABLE_SCHEMA}.${row.TABLE_NAME}`;
      if (!tables.has(key)) {
        tables.set(key, {
          name: row.TABLE_NAME,
          type: /VIEW/i.test(kinds.get(key) || '') ? 'VIEW' : 'TABLE',
          schema: row.TABLE_SCHEMA,
          columns: [],
        });
      }
      const sequence = primary.get(columnKey(row)) || 0;
      tables.get(key).columns.push({
        name: row.COLUMN_NAME,
        typeName: typeLabel(row),
        ordinalPosition: Number(row.ORDINAL_POSITION),
        primaryKeySequenceId: sequence,
        columnDisplaySize: Number(row.CHARACTER_MAXIMUM_LENGTH || row.NUMERIC_PRECISION) || 0,
        scale: Number(row.NUMERIC_SCALE) || 0,
        precision: Number(row.NUMERIC_PRECISION) || 0,
        columnProperties: [],
        autoincrement: /auto_increment/i.test(row.EXTRA || ''),
        primaryKey: sequence > 0,
        nullable: row.IS_NULLABLE === 'YES',
        foreignKeys: foreign.get(columnKey(row)) || [],
      });
    });
    return { tables: Array.from(tables.values()) };
  } catch (error) {
    throw new Error(messageOf(error, conn));
  } finally {
    handle.release();
  }
};

// The databases of the server, for the form's database picker. It needs no
// database yet.
const listDatabases = async (conn) => {
  await validateServer(conn);
  return withClient(conn, { database: undefined }, async (client) => {
    const { rows } = await run(client, { sql: 'SHOW DATABASES', rowsAsArray: true });
    return rows.map((row) => String(row[0])).filter((name) => !isSystemDatabase(name)).sort();
  });
};

// What the server check reads: the server, this session's TLS, whether the
// server is read-only, and the variables by which the cloud services can be
// told apart (none of which needs a privilege).
const CHECK_SQL = `SELECT VERSION() AS version, @@version_comment AS version_comment, CURRENT_USER() AS current_user_name,
       DATABASE() AS db, @@read_only AS read_only, @@innodb_read_only AS innodb_read_only,
       @@require_secure_transport AS require_secure_transport`;
const TLS_SQL = "SHOW SESSION STATUS WHERE Variable_name IN ('Ssl_version', 'Ssl_cipher')";
const PLATFORM_SQL =
  "SHOW GLOBAL VARIABLES WHERE Variable_name IN ('aurora_version', 'basedir', 'aad_auth_only', 'cloudsql_iam_authentication')";

// The cloud service a server looks like, from its variables and version.
function platformOf(variables = {}, version = '') {
  if (variables.aurora_version) return 'Amazon Aurora MySQL';
  if (/^\/rdsdbbin\//.test(String(variables.basedir || ''))) return 'Amazon RDS for MySQL';
  if (/-google/i.test(String(version || '')) || 'cloudsql_iam_authentication' in variables) return 'Google Cloud SQL for MySQL';
  if ('aad_auth_only' in variables) return 'Azure Database for MySQL';
  return null;
}

const asFlag = (value) => value === 1 || value === '1' || value === true || /^on$/i.test(String(value));
const variablesOf = (rows) =>
  Object.fromEntries((rows || []).map((row) => [String(row.Variable_name).toLowerCase(), row.Value]));

// The sign-in plugin in SHOW CREATE USER's answer.
const pluginOf = (createUser) => {
  const match = /IDENTIFIED WITH '?([A-Za-z0-9_]+)'?/i.exec(String(createUser || ''));
  return match ? match[1] : null;
};

const checkServer = async (conn) => {
  await validateServer(conn);
  return withClient(conn, {}, async (client) => {
    const row = ((await run(client, { sql: CHECK_SQL })).rows || [])[0] || {};
    const tls = variablesOf((await run(client, { sql: TLS_SQL })).rows);
    const variables = variablesOf((await run(client, { sql: PLATFORM_SQL })).rows);
    let plugin = null;
    try {
      const answer = (await run(client, { sql: 'SHOW CREATE USER CURRENT_USER()', rowsAsArray: true })).rows;
      plugin = pluginOf(answer && answer[0] && answer[0][0]);
    } catch {
      // Not every server lets a user read its own definition.
    }
    const platform = platformOf(variables, row.version);
    const auroraVersion = variables.aurora_version || null;
    const readOnly = asFlag(row.read_only) || asFlag(row.innodb_read_only);
    const secureOnly = asFlag(row.require_secure_transport);
    const encrypted = Boolean(tls.ssl_version);
    const tokenUser = plugin && TOKEN_PLUGINS[plugin] ? TOKEN_PLUGINS[plugin] : null;
    const lines = [];
    lines.push(
      `${platform || 'MySQL'} ${row.version || ''}${auroraVersion ? ` (Aurora ${auroraVersion})` : ''}${row.version_comment ? ` · ${row.version_comment}` : ''}`.trim(),
    );
    lines.push(encrypted ? `TLS ${tls.ssl_version} ${tls.ssl_cipher || ''}, SSL mode ${sslModeOf(conn)}`.replace(/\s+/g, ' ') : 'Not encrypted (no TLS)');
    lines.push(`Signed in as ${row.current_user_name} to ${row.db || '(no database)'}${authOf(conn) === 'password' ? '' : ' with a token'}`);
    if (secureOnly) lines.push('The server takes only TLS connections (require_secure_transport).');
    if (readOnly) lines.push('Read-only: this is a replica (an Aurora reader or a read replica). dbt cannot build here.');
    if (tokenUser) lines.push(`The user signs in with ${tokenUser} (plugin ${plugin}).`);
    return {
      platform,
      auroraVersion,
      version: row.version || null,
      versionComment: row.version_comment || null,
      tls: encrypted ? { version: tls.ssl_version, cipher: tls.ssl_cipher || null } : null,
      secureTransportOnly: secureOnly,
      readOnly,
      plugin,
      tokenUser: Boolean(tokenUser),
      user: row.current_user_name,
      database: row.db || null,
      lines,
    };
  });
};

const sameTarget = (a, b) =>
  hostOf(a).toLowerCase() === hostOf(b).toLowerCase() && portOf(a) === portOf(b) && databaseOf(a) === databaseOf(b);

const nameHint = (conn) => {
  const host = hostOf(conn);
  if (databaseOf(conn)) return databaseOf(conn);
  return (net.isIP(host) ? null : host.split('.')[0]) || conn.name || host;
};

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to a managed MySQL server in a cloud (Amazon RDS for MySQL or Aurora MySQL, Google Cloud SQL for MySQL, Azure Database for MySQL Flexible Server) or another MySQL server, most likely MySQL 8.0 or 8.4. ' +
  'Write MySQL SQL: backtick-quoted identifiers, LIMIT n OFFSET m, CTEs (WITH, also RECURSIVE), window functions, JSON functions (JSON_EXTRACT, ->>, JSON_TABLE). ' +
  'There are no schemas inside a database: address objects as database.table. ' +
  'The user has no SUPER privilege on a managed service: avoid SET GLOBAL, SHUTDOWN, LOAD DATA INFILE from a server file and statements that need SUPER. ' +
  'On RDS and Aurora the mysql.rds_* procedures stand in for them (CALL mysql.rds_kill(id), mysql.rds_show_configuration). ' +
  'An Aurora reader endpoint and read replicas are read-only (@@read_only or @@innodb_read_only is 1): only SELECT works there. ' +
  'Date functions: DATE_FORMAT, DATE_ADD, DATEDIFF, TIMESTAMPDIFF. Use CONCAT() for strings.';

exports.activate = (api) => {
  api.connections.register({
    descriptor,
    validate,
    test,
    query,
    extractSchema,
    sameTarget,
    nameHint,
    agentHint,
    dispose: () => {
      closeAllClients();
    },
    integrations: {
      'rosetta.dbt': dbtSupport,
      'rosetta.rosetta-cli': rosettaSupport,
    },
  });
  // The form's helpers. Each answers { ok: true, ... } or { ok: false, error }.
  const handle = (channel, fn) =>
    api.ipc.handle(channel, async (_event, ...args) => {
      try {
        return { ok: true, ...(await fn(...args)) };
      } catch (error) {
        return { ok: false, error: (error && error.message) || String(error) };
      }
    });
  handle('cloudmysql:list-databases', async (conn) => ({ items: await listDatabases(conn || {}) }));
  handle('cloudmysql:check', async (conn) => ({ result: await checkServer(conn || {}) }));
  // A fresh token for dbt (the form stores it as db-token-<name>).
  handle('cloudmysql:token', async (conn) => {
    const token = await fetchToken(conn || {}, tokenDeps);
    const auth = authOf(conn || {});
    return { token, minutes: auth === 'aws-iam' ? 15 : 60 };
  });
  handle('cloudmysql:hints', async (conn) => ({
    notes: hostNotes(conn || {}),
    provider: detectProvider(hostOf(conn || {})),
    region: regionOfHost(hostOf(conn || {})),
  }));
  api.log.info('Cloud MySQL connections are available');
};

exports.deactivate = () => closeAllClients();

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a SELECT with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// A derived table does not keep the order of an ORDER BY inside it, so the
// cap is put on the query itself instead. A query that already limits its
// rows is left wrapped.

// The words of `sql` outside parentheses, strings and comments, upper case.
function topLevelWords(sql) {
  const words = [];
  let depth = 0;
  let i = 0;
  while (i < sql.length) {
    const c = sql[i];
    if ((c === '-' && sql[i + 1] === '-') || c === '#') {
      const end = sql.indexOf('\n', i);
      i = end < 0 ? sql.length : end;
    } else if (c === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end < 0 ? sql.length : end + 2;
    } else if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === '\\' && c !== '`') {
          // MySQL strings escape with a backslash too.
          j += 2;
          continue;
        }
        if (sql[j] === c) {
          if (sql[j + 1] === c) {
            j += 2;
            continue;
          }
          break;
        }
        j += 1;
      }
      i = j + 1;
    } else if (c === '(') {
      depth += 1;
      i += 1;
    } else if (c === ')') {
      depth -= 1;
      i += 1;
    } else if (/[A-Za-z_]/.test(c)) {
      let j = i;
      while (j < sql.length && /[A-Za-z0-9_$]/.test(sql[j])) j += 1;
      if (depth === 0) words.push(sql.slice(i, j).toUpperCase());
      i = j;
    } else {
      i += 1;
    }
  }
  return words;
}

const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;

function studioPaging(sql) {
  if (typeof sql !== 'string') return sql;
  const cap = ROW_CAP_WRAPPER.exec(sql);
  if (!cap) return sql;
  const body = cap[1].replace(/[\s;]+$/, '');
  const n = cap[2];
  const words = topLevelWords(body);
  if (words.includes('LIMIT') || words.includes('FETCH') || words.includes('OFFSET')) return sql;
  // A trailing line comment would swallow the LIMIT, hence the new line.
  return `${body}\nLIMIT ${n}`;
}

// For the extension's own tests.
exports.internals = {
  descriptor,
  dbtSupport,
  rosettaSupport,
  PROVIDERS,
  SYSTEM_DATABASES,
  TOKEN_PLUGINS,
  AWS_CA_FILE,
  toConfig,
  clientKey,
  validate,
  validateServer,
  test,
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
  typeLabel,
  uniqueNames,
  lastResult,
  toCell,
  withEmptyDefault,
  studioPaging,
  closeAllClients,
  clients,
  sslOf,
  caPathOf,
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
  setDriver: (fake) => {
    driver = fake;
  },
  setTokenDeps: (deps) => {
    tokenDeps = deps || {};
  },
};
