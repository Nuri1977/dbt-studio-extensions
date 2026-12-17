// Main-process half of the Cloud PostgreSQL extension: how Studio reaches a
// managed PostgreSQL server in a cloud (Amazon RDS and Aurora PostgreSQL,
// Google Cloud SQL for PostgreSQL, Azure Database for PostgreSQL Flexible
// Server) or any other PostgreSQL server reached over TLS.
//
// Studio's own PostgreSQL connection already speaks the protocol. What this
// extension adds are the cloud parts:
//   - a provider choice that sets TLS defaults (verify-full) and the CA to
//     check the server against: Amazon's public RDS CA bundle ships with the
//     extension (certs/aws-rds-global-bundle.pem); Azure's servers chain to
//     public roots that Node and libpq already trust; Cloud SQL's per-instance
//     CA is a file the user downloads;
//   - sign-in with a short-lived token instead of a password: an RDS IAM
//     token signed here (AWS Signature Version 4, no AWS SDK), a Google
//     access token from `gcloud`, or a Microsoft Entra token from `az`.
//     A token is fetched for every new connection, because it expires;
//   - a server check that shows the TLS version and cipher in use, which
//     cloud service the server looks like, and whether it is a read-only
//     replica (an Aurora reader endpoint);
//   - host-name hints and errors that say what to change.
//
// Queries go through node-postgres (`pg`), a pure-JavaScript driver bundled
// into vendor/pg.js, so the extension has no native parts.
//
// A saved connection looks like:
//   { type: 'cloudpostgres', name, provider, host, port, database, schema,
//     username, password, sslmode, caSource, sslrootcert, auth,
//     awsRegion, awsProfile, awsAccessKeyId, gcloudPath, azPath }
// The AWS secret access key and session token are kept in Studio's keystore
// only (descriptor `secrets`), never in the saved connection.

const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const childProcess = require('node:child_process');

const DEFAULT_PORT = 5432;
const DEFAULT_DATABASE = 'postgres';
const DEFAULT_SCHEMA = 'public';
const SSL_MODES = ['disable', 'require', 'verify-ca', 'verify-full'];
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
    label: 'Amazon RDS / Aurora PostgreSQL',
    sslmode: 'verify-full',
    caSource: 'aws-rds',
    auth: ['password', 'aws-iam'],
    hostHint: '<instance>.<id>.<region>.rds.amazonaws.com; Aurora: <cluster>.cluster-<id>.<region>.rds.amazonaws.com (writer) or .cluster-ro-... (reader)',
  },
  gcp: {
    label: 'Google Cloud SQL for PostgreSQL',
    // The server certificate of a Cloud SQL instance with its own CA names
    // the instance (project:instance), not the IP address, so the host name
    // cannot be checked: verify-ca with the instance's server-ca.pem.
    sslmode: 'verify-ca',
    caSource: 'file',
    auth: ['password', 'gcp-iam'],
    hostHint: "The instance's public or private IP, or 127.0.0.1 with the Cloud SQL Auth Proxy (then SSL mode disable: the proxy encrypts)",
  },
  azure: {
    label: 'Azure Database for PostgreSQL (Flexible Server)',
    sslmode: 'verify-full',
    caSource: 'system',
    auth: ['password', 'azure-entra'],
    hostHint: '<server>.postgres.database.azure.com',
  },
  other: {
    label: 'Other (any PostgreSQL over TLS)',
    sslmode: 'verify-full',
    caSource: 'system',
    auth: ['password', 'aws-iam', 'gcp-iam', 'azure-entra'],
    hostHint: 'The server name on its certificate',
  },
};

// Databases the cloud services keep for themselves; not offered in the
// database picker.
const SERVICE_DATABASES = ['rdsadmin', 'cloudsqladmin', 'azure_maintenance', 'azure_sys', 'template0', 'template1'];
const SYSTEM_SCHEMAS = ['pg_catalog', 'information_schema', 'pg_toast'];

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
  type: 'cloudpostgres',
  displayName: 'Cloud PostgreSQL',
  aliases: ['rds-postgres', 'aurora-postgres', 'cloudsql-postgres', 'azure-postgres'],
  capabilities: { dbt: true },
  secrets: SECRETS,
  storedKeys: ['aws-secret', 'aws-session'],
  sql: { rules: { quote: 'double', folding: 'lower', limit: 'limit' } },
  lineageDialect: 'postgres',
};

const text = (value) => (value == null ? '' : String(value).trim());
const hostOf = (conn) => text(conn.host);
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const providerOf = (conn) => (PROVIDER_IDS.includes(conn.provider) ? conn.provider : detectProvider(hostOf(conn)) || 'other');
const sslModeOf = (conn) => (SSL_MODES.includes(conn.sslmode) ? conn.sslmode : PROVIDERS[providerOf(conn)].sslmode);
const caSourceOf = (conn) => (CA_SOURCES.includes(conn.caSource) ? conn.caSource : PROVIDERS[providerOf(conn)].caSource);
const authOf = (conn) => (AUTH_METHODS.includes(conn.auth) ? conn.auth : 'password');
const databaseOf = (conn) => text(conn.database) || DEFAULT_DATABASE;
const schemaOf = (conn) => text(conn.schema) || DEFAULT_SCHEMA;
const isTemplated = (value) => typeof value === 'string' && value.includes('{{');
const isLocal = (host) => /^(localhost|127\.\d+\.\d+\.\d+|::1)$/i.test(host);

// ------------------------------------------------------------ host names

// The cloud a host name belongs to, from its domain; null when it does not
// tell (an IP address, a private DNS name).
function detectProvider(host) {
  const h = String(host || '').toLowerCase();
  if (/\.rds\.amazonaws\.com(\.cn)?$/.test(h)) return 'aws';
  if (/\.postgres\.database\.azure\.com$/.test(h)) return 'azure';
  if (/\.(postgres\.database\.chinacloudapi\.cn|postgres\.database\.usgovcloudapi\.net)$/.test(h)) return 'azure';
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
    notes.push('Aurora reader endpoint: it spreads connections over the read replicas and is read-only. dbt needs the cluster (writer) endpoint.');
  } else if (aurora === 'writer') {
    notes.push('Aurora cluster (writer) endpoint: reads and writes go to the current primary, also after a failover.');
  } else if (aurora === 'custom') {
    notes.push('Aurora custom endpoint: it may lead to readers only, which are read-only.');
  }
  if (provider === 'azure' && /@/.test(text(conn.username))) {
    notes.push('Flexible Server takes the plain user name. The user@server form was only for Single Server, which Azure retired.');
  }
  if (provider === 'aws' && host && net.isIP(host)) {
    notes.push('Use the endpoint name, not its IP address: the certificate names the endpoint (verify-full), and an IAM token is signed for the name.');
  }
  if (provider === 'gcp' && isLocal(host)) {
    notes.push('Cloud SQL Auth Proxy on this computer: the proxy encrypts and checks the server, so SSL mode disable is right here.');
  }
  return notes;
}

// ------------------------------------------------- AWS Signature Version 4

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
// make it. Only the host header is signed. Returns the query string with
// the signature appended, and the pieces for the tests.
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
// user, without the https:// in front. RDS and Aurora PostgreSQL take it
// as the password (over TLS), for 15 minutes from `date`.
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

const firstLine = (output) => String(output || '').trim().split(/\r?\n/).filter(Boolean).pop() || '';

async function gcloudToken(conn, run = runCommand) {
  const program = text(conn.gcloudPath) || 'gcloud';
  try {
    const token = firstLine(await run(program, ['auth', 'print-access-token']));
    if (!token) throw new Error('gcloud answered with no token');
    return token;
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new Error('gcloud was not found: install the Google Cloud CLI and run "gcloud auth login", or set the path to gcloud in the form');
    }
    throw new Error(`gcloud could not give an access token: ${error.message}`);
  }
}

async function azureToken(conn, run = runCommand) {
  const program = text(conn.azPath) || 'az';
  try {
    const token = firstLine(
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
    const file = text(conn.sslrootcert);
    if (!file) throw new Error('Pick the CA certificate file (sslrootcert) or another CA source');
    try {
      return fs.readFileSync(file, 'utf8');
    } catch (error) {
      throw new Error(`The CA file ${file} cannot be read: ${error.code || error.message}`);
    }
  }
  return undefined;
}

// The path of the CA file for libpq (dbt) and the JDBC driver; 'system'
// means the public roots (libpq 16 or newer understands that).
function caPathOf(conn) {
  const source = caSourceOf(conn);
  if (source === 'aws-rds') return AWS_CA_FILE;
  if (source === 'file') return text(conn.sslrootcert);
  return 'system';
}

function sslOf(conn) {
  const mode = sslModeOf(conn);
  if (mode === 'disable') return false;
  // require: encrypted, certificate not checked (as libpq without a root file).
  if (mode === 'require') return { rejectUnauthorized: false };
  const ca = caOf(conn);
  const options = { rejectUnauthorized: true };
  if (ca !== undefined) options.ca = ca;
  // verify-ca: the chain is checked, the host name is not.
  if (mode === 'verify-ca') options.checkServerIdentity = () => undefined;
  return options;
}

// ------------------------------------------------------------------ dbt

const withEmptyDefault = (ref) =>
  typeof ref === 'string' ? ref.replace(/^\{\{\s*env_var\((["'])([^"']+)\1\)\s*\}\}$/, '{{ env_var("$2", "") }}') : ref;

// dbt runs through dbt-postgres (type `postgres`), which has no IAM or Entra
// sign-in of its own. With a token the profile reads the password from
// db-token-<connection>, which Studio sets from its keystore before every
// dbt command; the form's "Get a token for dbt" puts a fresh token there
// (RDS tokens last 15 minutes, Google and Entra tokens about an hour).
// The CA file is written as sslrootcert: the bundled AWS file by its path
// in the installed extension, `system` for the public roots.
const dbtSupport = {
  adapterType: 'postgres',
  adapterPackage: 'dbt-postgres',
  toProfileOutput: (conn, refs) => {
    const mode = sslModeOf(conn);
    const output = {
      type: 'postgres',
      host: hostOf(conn),
      port: portOf(conn),
      user: refs.env('user'),
      pass: withEmptyDefault(refs.env(authOf(conn) === 'password' ? 'password' : 'token')),
      dbname: databaseOf(conn),
      schema: schemaOf(conn),
      sslmode: mode,
      connect_timeout: 30,
      threads: 4,
    };
    if (mode === 'verify-ca' || mode === 'verify-full') output.sslrootcert = caPathOf(conn);
    return output;
  },
  fromProfileOutput: (output) => {
    const user = output.user || output.username;
    const host = output.host;
    const result = {
      host,
      port: Number(output.port) || DEFAULT_PORT,
      database: output.dbname || output.database || DEFAULT_DATABASE,
      schema: output.schema || DEFAULT_SCHEMA,
      provider: detectProvider(host) || 'other',
      auth: 'password',
    };
    if (SSL_MODES.includes(output.sslmode)) result.sslmode = output.sslmode;
    const root = output.sslrootcert;
    if (root && !isTemplated(root)) {
      if (root === 'system') result.caSource = 'system';
      else if (/aws-rds-global-bundle\.pem$/.test(root)) result.caSource = 'aws-rds';
      else {
        result.caSource = 'file';
        result.sslrootcert = root;
      }
    }
    if (user && !isTemplated(user)) result.username = user;
    return result;
  },
};

// ------------------------------------------------------------- Rosetta

// The PostgreSQL JDBC driver. sslrootcert names the CA file; for the public
// roots the driver uses Java's own trust store (DefaultJavaSSLFactory).
// The user and password come from Studio's keystore (main.conf).
const rosettaSupport = {
  toJdbcUrl: (conn) => {
    const mode = sslModeOf(conn);
    const properties = [`sslmode=${mode}`];
    if (mode === 'verify-ca' || mode === 'verify-full') {
      const ca = caPathOf(conn);
      if (ca === 'system') properties.push('sslfactory=org.postgresql.ssl.DefaultJavaSSLFactory');
      else properties.push(`sslrootcert=${encodeURIComponent(ca)}`);
    }
    if (conn.schema) properties.push(`currentSchema=${encodeURIComponent(schemaOf(conn))}`);
    return `jdbc:postgresql://${hostOf(conn)}:${portOf(conn)}/${encodeURIComponent(databaseOf(conn))}?${properties.join('&')}`;
  },
};

// ------------------------------------------------------------ the driver

let driver = null;
const loadDriver = () => {
  if (!driver) driver = require('./vendor/pg.js');
  return driver;
};

// The pg client settings of a saved connection. With a token, the password
// is a function: pg calls it for every new connection, so each one signs
// in with a fresh token.
const toConfig = (conn) => {
  const auth = authOf(conn);
  return {
    host: hostOf(conn),
    port: portOf(conn),
    user: text(conn.username),
    password: auth === 'password' ? conn.password || '' : () => fetchToken(conn, tokenDeps),
    database: databaseOf(conn),
    ssl: sslOf(conn),
    options: `-c search_path=${schemaOf(conn) === DEFAULT_SCHEMA ? DEFAULT_SCHEMA : `${schemaOf(conn)},${DEFAULT_SCHEMA}`}`,
    application_name: 'Rosetta DBT Studio',
    connectionTimeoutMillis: 30000,
  };
};

// What makes two connections the same client: the settings without the
// password, plus whose credentials sign in.
const clientKey = (conn, config) =>
  JSON.stringify({
    host: config.host,
    port: config.port,
    user: config.user,
    database: config.database,
    options: config.options,
    sslmode: sslModeOf(conn),
    ca: sslModeOf(conn).startsWith('verify') ? caPathOf(conn) : null,
    auth: authOf(conn),
    password: authOf(conn) === 'password' ? crypto.createHash('sha256').update(String(config.password)).digest('hex') : null,
    awsAccessKeyId: text(conn.awsAccessKeyId),
    awsProfile: text(conn.awsProfile),
    awsRegion: text(conn.awsRegion),
  });

const clients = new Map();
let sweeper = null;

const closeClient = async (key) => {
  const entry = clients.get(key);
  if (!entry) return;
  clients.delete(key);
  try {
    const client = await entry.client;
    await client.end();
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

const connectNew = async (config) => {
  const pg = loadDriver();
  const client = new pg.Client(config);
  await client.connect();
  return client;
};

const acquire = (conn) => {
  const config = toConfig(conn);
  const key = clientKey(conn, config);
  let entry = clients.get(key);
  if (!entry) {
    entry = { client: connectNew(config), active: 0, lastUsed: Date.now(), config };
    clients.set(key, entry);
    entry.client
      .then((client) => {
        client.on('error', () => {
          if (clients.get(key) === entry) clients.delete(key);
        });
        client.on('end', () => {
          if (clients.get(key) === entry) clients.delete(key);
        });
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
  return { client: entry.client, config: entry.config, release };
};

const closeAllClients = async () => {
  if (sweeper) {
    clearInterval(sweeper);
    sweeper = null;
  }
  await Promise.all(Array.from(clients.keys()).map(closeClient));
};

const CERT_NOT_TRUSTED = [
  'SELF_SIGNED_CERT_IN_CHAIN',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'CERT_UNTRUSTED',
];
const CA_NAMES = {
  'aws-rds': 'the Amazon RDS CA bundle',
  system: 'the public root certificates',
  file: 'the CA file',
};

// Errors in words a user can act on, with the server's DETAIL and HINT.
// `conn` adds what to change for TLS and token sign-in.
const messageOf = (error, conn = {}) => {
  if (!error) return 'Unknown error';
  if (error.code === 'ECONNREFUSED') {
    return `Nothing answers at ${error.address || 'the host'}:${error.port || ''}. Is the server running, and does its firewall or security group let this computer in?`;
  }
  if (error.code === 'ENOTFOUND') return `The host ${error.hostname || ''} was not found`;
  if (error.code === 'ETIMEDOUT' || /timeout expired|Connection terminated due to connection timeout/i.test(error.message || '')) {
    return `${error.message}\nHINT: cloud servers answer only addresses they allow (an RDS security group, Cloud SQL authorized networks, Azure firewall rules).`;
  }
  if (CERT_NOT_TRUSTED.includes(error.code)) {
    const source = CA_NAMES[caSourceOf(conn)] || 'the chosen CA';
    return `The server's certificate is not signed by ${source} (${error.code}). Pick the CA of this server, or SSL mode require to encrypt without checking.`;
  }
  if (error.code === 'ERR_TLS_CERT_ALTNAME_INVALID') {
    return `${error.message}\nHINT: verify-full checks that the certificate names the host. Connect with the name on the certificate (the endpoint, not an IP address), or use verify-ca.`;
  }
  if (error.code === 'CERT_HAS_EXPIRED') return `The server's certificate has expired (${error.message})`;
  if (/does not support SSL/i.test(error.message || '')) {
    return 'The server does not take TLS connections: set SSL mode to disable (a Cloud SQL Auth Proxy on this computer, or a local server).';
  }
  const parts = [error.message || String(error)];
  if (error.detail) parts.push(`DETAIL: ${error.detail}`);
  if (error.hint) parts.push(`HINT: ${error.hint}`);
  if (error.code === '28000' && /no encryption/i.test(error.message || '')) {
    parts.push('HINT: this server only takes TLS connections (rds.force_ssl, require_secure_transport): set SSL mode to verify-full.');
  } else if (error.code === '28P01' || error.code === '28000') {
    const auth = authOf(conn);
    if (auth === 'aws-iam') {
      parts.push(
        'HINT: an IAM token was sent. The database user needs GRANT rds_iam TO <user>, the instance needs IAM database authentication on, the IAM policy must allow rds-db:connect for this user, and the region must be the instance\'s.',
      );
    } else if (auth === 'gcp-iam') {
      parts.push('HINT: a Google access token was sent. The user must be the IAM principal added to the instance (a service account without .gserviceaccount.com), and the instance needs the flag cloudsql.iam_authentication on.');
    } else if (auth === 'azure-entra') {
      parts.push('HINT: an Entra token was sent. The user must be the Entra user or group name added as a role on the server (pgaadauth_create_principal), and Entra authentication must be on.');
    }
  }
  return parts.join('\n');
};

const toCell = (value) => {
  if (Buffer.isBuffer(value)) return `\\x${value.toString('hex')}`;
  if (value instanceof Date) return value.toISOString();
  if (value !== null && typeof value === 'object') return JSON.stringify(value);
  return value;
};

const uniqueNames = (fields) => {
  const seen = new Map();
  return fields.map((field, index) => {
    const base = field && field.name ? field.name : `column${index + 1}`;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
};

// Dates, timestamps and big numbers come back as the text the server sent.
const TEXT_TYPES = [1082, 1083, 1114, 1184, 1266, 20, 1700];
const typesFor = () => {
  const pg = loadDriver();
  return {
    getTypeParser: (oid, format) =>
      TEXT_TYPES.includes(oid) ? (value) => value : pg.types.getTypeParser(oid, format),
  };
};

// ----------------------------------------------------- what Studio calls

const validate = async (conn) => {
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
  if (mode === 'disable' && (auth === 'aws-iam' || auth === 'azure-entra')) {
    throw new Error('A token sign-in needs TLS: set SSL mode to verify-full (or require)');
  }
  if (mode === 'disable' && auth === 'gcp-iam' && !isLocal(hostOf(conn))) {
    throw new Error('A token sign-in needs TLS, unless it goes through the Cloud SQL Auth Proxy on this computer');
  }
  if (mode === 'verify-ca' && caSourceOf(conn) === 'system') {
    throw new Error('verify-ca against the public roots would accept any server with a public certificate: use verify-full, or pick the server\'s CA file');
  }
  if (mode.startsWith('verify') && caSourceOf(conn) === 'file' && !text(conn.sslrootcert)) {
    throw new Error('Pick the CA certificate file (sslrootcert)');
  }
  if (/[\s,"\\]/.test(schemaOf(conn))) throw new Error('The schema name cannot contain spaces, commas, quotes or backslashes');
};

const withClient = async (conn, overrides, fn) => {
  await validate(conn);
  let client = null;
  try {
    client = await connectNew({ ...toConfig(conn), ...overrides });
    return await fn(client);
  } catch (error) {
    throw new Error(messageOf(error, conn));
  } finally {
    if (client) client.end().catch(() => {});
  }
};

// The test opens its own connection, so new settings (and a new token) are
// really tried.
const test = (conn) =>
  withClient(conn, {}, async (client) => {
    const result = await client.query('SELECT 1 AS ok');
    return Boolean(result.rows && result.rows[0] && Number(result.rows[0].ok) === 1);
  });

const query = async (conn, studioSql, ctx) => {
  const sql = studioPaging(studioSql);
  let cancelled = false;
  let handle = null;
  try {
    await validate(conn);
    handle = acquire(conn);
    const client = await handle.client;
    if (ctx && ctx.onCancelable) {
      // Stop: pg_cancel_backend from a second connection (with its own
      // token), as psql does on Ctrl+C.
      ctx.onCancelable(async () => {
        cancelled = true;
        let other = null;
        try {
          other = await connectNew(handle.config);
          await other.query('SELECT pg_cancel_backend($1)', [client.processID]);
        } catch {
          // The statement may already have finished.
        } finally {
          if (other) other.end().catch(() => {});
        }
      });
    }
    const result = await client.query({ text: sql, rowMode: 'array', types: typesFor() });
    const last = Array.isArray(result) ? result[result.length - 1] : result;
    const fields = last.fields || [];
    if (!fields.length) {
      return { success: true, data: [], fields: [], rowCount: Number(last.rowCount) || 0 };
    }
    const names = uniqueNames(fields);
    const data = (last.rows || []).map((row) =>
      Object.fromEntries(names.map((name, index) => [name, toCell(row[index])])),
    );
    return {
      success: true,
      data,
      fields: names.map((name, index) => ({ name, type: fields[index].dataTypeID })),
      rowCount: data.length,
    };
  } catch (error) {
    const code = error && error.code;
    return {
      success: false,
      error: cancelled || code === '57014' ? 'Query cancelled' : messageOf(error, conn),
    };
  } finally {
    if (handle) handle.release();
  }
};

const typeLabel = (row) => {
  const type = String(row.data_type || '');
  if (type === 'ARRAY') return `${String(row.udt_name || '').replace(/^_/, '')}[]`;
  if (type === 'USER-DEFINED') return String(row.udt_name || type);
  if (row.character_maximum_length && /^(character|bit)/.test(type)) return `${type}(${row.character_maximum_length})`;
  if (type === 'numeric' && row.numeric_precision) return `numeric(${row.numeric_precision},${row.numeric_scale || 0})`;
  return type;
};

const schemaFilter = (col) =>
  `${col} NOT IN (${SYSTEM_SCHEMAS.map((name) => `'${name}'`).join(', ')})` +
  ` AND ${col} NOT LIKE 'pg\\_temp\\_%'` +
  ` AND ${col} NOT LIKE 'pg\\_toast\\_temp\\_%'`;

// Tables, views and schemas that belong to an extension (aws_commons,
// aws_s3, pg_cron's cron schema, Azure's and Google's helper extensions).
const notExtensionRelation = (schemaCol, tableCol) => `NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_depend AS d
      JOIN pg_catalog.pg_class AS k ON k.oid = d.objid
      JOIN pg_catalog.pg_namespace AS n ON n.oid = k.relnamespace
     WHERE d.classid = 'pg_catalog.pg_class'::regclass AND d.deptype = 'e'
       AND n.nspname = ${schemaCol} AND k.relname = ${tableCol})`;

const notExtensionSchema = (schemaCol) => `NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_depend AS d
      JOIN pg_catalog.pg_namespace AS n ON n.oid = d.objid
     WHERE d.classid = 'pg_catalog.pg_namespace'::regclass AND d.deptype = 'e'
       AND n.nspname = ${schemaCol})`;

const columnsSql = () => `
SELECT c.table_schema, c.table_name, t.table_type, c.column_name, c.ordinal_position,
       c.data_type, c.udt_name, c.is_nullable, c.column_default, c.is_identity,
       c.character_maximum_length, c.numeric_precision, c.numeric_scale
  FROM information_schema.columns AS c
  JOIN information_schema.tables AS t
    ON t.table_catalog = c.table_catalog AND t.table_schema = c.table_schema AND t.table_name = c.table_name
 WHERE c.table_catalog = current_database()
   AND ${schemaFilter('c.table_schema')}
   AND ${notExtensionRelation('c.table_schema', 'c.table_name')}
 ORDER BY c.table_schema, c.table_name, c.ordinal_position`;

const keysSql = () => `
SELECT kcu.table_schema, kcu.table_name, kcu.column_name, kcu.ordinal_position,
       tc.constraint_type, tc.constraint_name,
       ref.table_schema AS ref_schema, ref.table_name AS ref_table, ref.column_name AS ref_column
  FROM information_schema.table_constraints AS tc
  JOIN information_schema.key_column_usage AS kcu
    ON kcu.constraint_schema = tc.constraint_schema AND kcu.constraint_name = tc.constraint_name
   AND kcu.table_schema = tc.table_schema AND kcu.table_name = tc.table_name
  LEFT JOIN information_schema.referential_constraints AS rc
    ON tc.constraint_type = 'FOREIGN KEY'
   AND rc.constraint_schema = tc.constraint_schema AND rc.constraint_name = tc.constraint_name
  LEFT JOIN information_schema.key_column_usage AS ref
    ON ref.constraint_schema = rc.unique_constraint_schema AND ref.constraint_name = rc.unique_constraint_name
   AND ref.ordinal_position = kcu.position_in_unique_constraint
 WHERE tc.constraint_type IN ('PRIMARY KEY', 'FOREIGN KEY')
   AND tc.table_catalog = current_database()
   AND ${schemaFilter('tc.table_schema')}
   AND ${notExtensionRelation('tc.table_schema', 'tc.table_name')}`;

const isAutoIncrement = (row) => row.is_identity === 'YES' || /^nextval\(/.test(String(row.column_default || ''));

const extractSchema = async (conn) => {
  await validate(conn);
  const handle = acquire(conn);
  try {
    const client = await handle.client;
    const columns = (await client.query(columnsSql())).rows || [];
    const keys = (await client.query(keysSql())).rows || [];
    const columnKey = (row) => `${row.table_schema}.${row.table_name}.${row.column_name}`;
    const primary = new Map();
    const foreign = new Map();
    keys.forEach((row) => {
      if (row.constraint_type === 'PRIMARY KEY') {
        primary.set(columnKey(row), Number(row.ordinal_position));
      } else if (row.ref_table) {
        const list = foreign.get(columnKey(row)) || [];
        list.push({
          name: row.constraint_name,
          schema: row.ref_schema,
          tableName: row.ref_table,
          columnName: row.ref_column,
          keySeq: Number(row.ordinal_position),
        });
        foreign.set(columnKey(row), list);
      }
    });
    const tables = new Map();
    columns.forEach((row) => {
      const key = `${row.table_schema}.${row.table_name}`;
      if (!tables.has(key)) {
        tables.set(key, {
          name: row.table_name,
          type: /VIEW/i.test(row.table_type || '') ? 'VIEW' : 'TABLE',
          schema: row.table_schema,
          columns: [],
        });
      }
      const sequence = primary.get(columnKey(row)) || 0;
      tables.get(key).columns.push({
        name: row.column_name,
        typeName: typeLabel(row),
        ordinalPosition: Number(row.ordinal_position),
        primaryKeySequenceId: sequence,
        columnDisplaySize: Number(row.character_maximum_length || row.numeric_precision) || 0,
        scale: Number(row.numeric_scale) || 0,
        precision: Number(row.numeric_precision) || 0,
        columnProperties: [],
        autoincrement: isAutoIncrement(row),
        primaryKey: sequence > 0,
        nullable: row.is_nullable === 'YES',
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

// The form's pickers: schemas of the connection's database, and databases
// on the server (without the ones the cloud services keep for themselves).
const listSchemas = (conn) =>
  withClient(conn, { options: undefined }, async (client) => {
    const result = await client.query(
      `SELECT schema_name FROM information_schema.schemata WHERE ${schemaFilter('schema_name')} AND ${notExtensionSchema('schema_name')} ORDER BY schema_name`,
    );
    return result.rows.map((row) => row.schema_name);
  });

const listDatabases = (conn) =>
  withClient(conn, { options: undefined }, async (client) => {
    const result = await client.query(
      'SELECT datname FROM pg_catalog.pg_database WHERE datallowconn AND NOT datistemplate AND has_database_privilege(datname, \'CONNECT\') ORDER BY datname',
    );
    return result.rows.map((row) => row.datname).filter((name) => !SERVICE_DATABASES.includes(name));
  });

// What the server check reads in one round trip: the TLS session of this
// connection, the server's version, whether it is a read-only replica, and
// the settings by which the cloud services can be told apart, and whether
// the user was granted rds_iam (directly, as RDS wants it; a superuser is
// not counted as a member).
const CHECK_SQL = `
SELECT version() AS version,
       current_setting('server_version') AS server_version,
       current_user AS username,
       current_database() AS database,
       pg_is_in_recovery() AS in_recovery,
       current_setting('transaction_read_only') AS read_only,
       s.ssl, s.version AS tls_version, s.cipher, s.bits,
       (SELECT array_to_string(array_agg(name ORDER BY name), ',') FROM pg_catalog.pg_settings
         WHERE name LIKE 'rds.%' OR name LIKE 'apg\\_%' OR name LIKE 'aurora%'
            OR name LIKE 'cloudsql.%' OR name LIKE 'azure.%' OR name LIKE 'pgms\\_%') AS platform_settings,
       EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members AS m
                 JOIN pg_catalog.pg_roles AS r ON r.oid = m.roleid
                WHERE r.rolname = 'rds_iam' AND m.member = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = current_user)) AS rds_iam
  FROM pg_catalog.pg_stat_ssl AS s
 WHERE s.pid = pg_backend_pid()`;

// The cloud service a server looks like, from its settings.
function platformOf(settings) {
  const names = String(settings || '').split(',').filter(Boolean);
  if (names.some((n) => /^(apg_|aurora)/.test(n))) return 'Amazon Aurora PostgreSQL';
  if (names.some((n) => n.startsWith('rds.'))) return 'Amazon RDS for PostgreSQL';
  if (names.some((n) => n.startsWith('cloudsql.'))) return 'Google Cloud SQL for PostgreSQL';
  if (names.some((n) => n.startsWith('azure.') || n.startsWith('pgms_'))) return 'Azure Database for PostgreSQL';
  return null;
}

const checkServer = (conn) =>
  withClient(conn, {}, async (client) => {
    const row = ((await client.query(CHECK_SQL)).rows || [])[0] || {};
    const platform = platformOf(row.platform_settings);
    let auroraVersion = null;
    if (platform === 'Amazon Aurora PostgreSQL') {
      try {
        auroraVersion = (await client.query('SELECT aurora_version() AS v')).rows[0].v;
      } catch {
        // Older Aurora versions.
      }
    }
    const readOnly = row.in_recovery === true || row.read_only === 'on';
    const lines = [];
    lines.push(`${platform || 'PostgreSQL'} ${row.server_version || ''}${auroraVersion ? ` (Aurora ${auroraVersion})` : ''}`.trim());
    lines.push(
      row.ssl
        ? `TLS ${row.tls_version || ''} ${row.cipher || ''}${row.bits ? ` (${row.bits} bits)` : ''}, SSL mode ${sslModeOf(conn)}`.replace(/\s+/g, ' ')
        : 'Not encrypted (no TLS)',
    );
    lines.push(`Signed in as ${row.username} to ${row.database}${authOf(conn) === 'password' ? '' : ' with a token'}`);
    if (readOnly) lines.push('Read-only: this is a replica (an Aurora reader or a read replica). dbt cannot build here.');
    if (row.rds_iam === true) lines.push('The user is a member of rds_iam: it signs in with IAM tokens only.');
    return {
      platform,
      auroraVersion,
      serverVersion: row.server_version || null,
      version: row.version || null,
      tls: row.ssl ? { version: row.tls_version, cipher: row.cipher, bits: row.bits === null ? null : Number(row.bits) } : null,
      readOnly,
      rdsIam: row.rds_iam === true,
      user: row.username,
      database: row.database,
      lines,
    };
  });

const sameTarget = (a, b) =>
  hostOf(a).toLowerCase() === hostOf(b).toLowerCase() && portOf(a) === portOf(b) && databaseOf(a) === databaseOf(b);

const nameHint = (conn) => {
  const host = hostOf(conn);
  const first = host.split('.')[0];
  if (conn.database && conn.database !== DEFAULT_DATABASE) return conn.database;
  return (net.isIP(host) ? null : first) || conn.name || host;
};

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to a managed PostgreSQL server in a cloud (Amazon RDS or Aurora PostgreSQL, Google Cloud SQL, Azure Database for PostgreSQL Flexible Server) or another PostgreSQL server. ' +
  'Write PostgreSQL SQL: double-quoted identifiers, lower-case folding, LIMIT n OFFSET m, CTEs, window functions, JSONB and the extensions the service allows. ' +
  'The user is not a real superuser on a managed service: it is a member of rds_superuser (RDS), cloudsqlsuperuser (Cloud SQL) or azure_pg_admin (Azure). ' +
  'Avoid statements that need superuser (ALTER SYSTEM, COPY ... FROM a server file, CREATE EXTENSION of extensions the service does not list). ' +
  'An Aurora reader endpoint and read replicas are read-only (pg_is_in_recovery() is true): only SELECT works there. ' +
  'SHOW rds.extensions, cloudsql.* settings or azure.extensions lists the extensions that can be created.';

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
  handle('cloudpostgres:list-schemas', async (conn) => ({ items: await listSchemas(conn || {}) }));
  handle('cloudpostgres:list-databases', async (conn) => ({ items: await listDatabases(conn || {}) }));
  handle('cloudpostgres:check', async (conn) => ({ result: await checkServer(conn || {}) }));
  // A fresh token for dbt (the form stores it as db-token-<name>).
  handle('cloudpostgres:token', async (conn) => {
    const token = await fetchToken(conn || {}, tokenDeps);
    const auth = authOf(conn || {});
    return { token, minutes: auth === 'aws-iam' ? 15 : 60 };
  });
  handle('cloudpostgres:hints', async (conn) => ({
    notes: hostNotes(conn || {}),
    provider: detectProvider(hostOf(conn || {})),
    region: regionOfHost(hostOf(conn || {})),
  }));
  api.log.info('Cloud PostgreSQL connections are available');
};

exports.deactivate = () => closeAllClients();

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a SELECT with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// A derived table does not keep the order of an ORDER BY inside it, so the
// cap is put on the query itself instead. A query that already limits its
// rows is left wrapped.

function topLevelWords(sql) {
  const words = [];
  let depth = 0;
  let i = 0;
  while (i < sql.length) {
    const c = sql[i];
    if (c === '-' && sql[i + 1] === '-') {
      const end = sql.indexOf('\n', i);
      i = end < 0 ? sql.length : end;
    } else if (c === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end < 0 ? sql.length : end + 2;
    } else if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < sql.length) {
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
  return `${body}\nLIMIT ${n}`;
}

exports.internals = {
  descriptor,
  dbtSupport,
  rosettaSupport,
  PROVIDERS,
  SERVICE_DATABASES,
  AWS_CA_FILE,
  toConfig,
  clientKey,
  validate,
  test,
  query,
  extractSchema,
  listSchemas,
  listDatabases,
  checkServer,
  platformOf,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  typeLabel,
  uniqueNames,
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
