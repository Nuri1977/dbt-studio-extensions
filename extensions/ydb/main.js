// Main-process half of the YDB extension: how Studio reaches YDB (the open
// source distributed SQL database, ydb.tech): a self-hosted cluster, the
// local-ydb Docker image, or a managed database such as Yandex Managed
// Service for YDB.
//
// Queries go over gRPC to YDB's Query Service with ydb-sdk, the official
// pure-JavaScript Node.js SDK (gRPC through @grpc/grpc-js). It is bundled
// into vendor/ydb.js, so the extension has no native parts and installs as
// it is. `.build/` holds what rebuilds that file.
//
// A saved connection looks like:
//   { type: 'ydb', name, host, port, ssl, caFile, database, authType,
//     username, password, token, schema, skipDiscovery }
//
// database is a path such as /local. Inside it, tables live in folders
// (directories): a table is named by its path, `folder/table`. dbt's schema
// is such a folder ('' is the database root).
//
// authType is one of:
//   anonymous  no sign-in (local-ydb, servers without authentication)
//   static     a YDB user name and password (static credentials)
//   token      an access token (an IAM token, an OAuth token, a JWT)

const fs = require('node:fs');

const DEFAULT_PORT = 2136;
const DEFAULT_TLS_PORT = 2135;
const DEFAULT_DATABASE = '/local';
const AUTH_TYPES = ['anonymous', 'static', 'token'];
const CLIENT_IDLE_MS = 5 * 60 * 1000;
const CONNECT_TIMEOUT_MS = 15 * 1000;
// How deep the Data tree and the folder picker walk the folder tree.
const MAX_DEPTH = 16;
// Scheme entry types (Ydb.Scheme.Entry.Type).
const ENTRY = { DIRECTORY: 1, TABLE: 2, DATABASE: 4, COLUMN_STORE: 12, COLUMN_TABLE: 13, VIEW: 20 };
const ENTRY_NAMES = { DIRECTORY: 1, TABLE: 2, DATABASE: 4, COLUMN_STORE: 12, COLUMN_TABLE: 13, VIEW: 20 };
// Row mode of the Query Service: values as YDB sends them, converted here.
const ROW_MODE_YDB = 1;

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'ydb',
  displayName: 'YDB',
  aliases: ['yandex database', 'ydb.tech', 'ydb-platform'],
  capabilities: { dbt: true },
  sql: { rules: { quote: 'backtick', folding: 'none', limit: 'limit' } },
  lineageDialect: 'generic',
};

const trimmed = (value) => (value == null ? '' : String(value).trim());
const portOf = (conn) => Number(conn.port) || (conn.ssl ? DEFAULT_TLS_PORT : DEFAULT_PORT);
// The database path: one leading slash, no trailing one.
const databaseOf = (conn) => {
  const text = trimmed(conn.database).replace(/\/+$/, '');
  if (!text) return '';
  return text.startsWith('/') ? text : `/${text}`;
};
// dbt's folder, relative to the database: no slashes at either end.
const folderOf = (conn) => trimmed(conn.schema).replace(/^\/+|\/+$/g, '');
const authOf = (conn) => (AUTH_TYPES.includes(conn.authType) ? conn.authType : 'anonymous');
const isTemplated = (value) => typeof value === 'string' && value.includes('{{');
// Studio sets db-password-<name> before a dbt command only when the keystore
// holds a password. dbt stops on an env_var that is not set, so the password
// reference gets an empty default: {{ env_var("db-password-x", "") }}.
const withEmptyDefault = (ref) =>
  typeof ref === 'string' ? ref.replace(/^\{\{\s*env_var\((["'])([^"']+)\1\)\s*\}\}$/, '{{ env_var("$2", "") }}') : ref;

// ------------------------------------------------------------------ dbt

// The adapter `dbt-ydb` (type `ydb`), maintained by the YDB team
// (ydb-platform). Its profile takes host, port, database, schema (a folder
// in the database, '' for the root), secure (grpcs) with
// root_certificates_path, and one of username + password, token or a
// service account key file. With none of them it connects anonymously.
const dbtSupport = {
  adapterType: 'ydb',
  adapterPackage: 'dbt-ydb',
  toProfileOutput: (conn, refs) => {
    const output = {
      type: 'ydb',
      host: trimmed(conn.host),
      port: portOf(conn),
      database: databaseOf(conn),
      schema: folderOf(conn),
      secure: Boolean(conn.ssl),
    };
    if (conn.ssl && trimmed(conn.caFile)) output.root_certificates_path = trimmed(conn.caFile);
    const auth = authOf(conn);
    if (auth === 'static') {
      output.username = refs.env('user');
      output.password = withEmptyDefault(refs.env('password'));
    } else if (auth === 'token') {
      output.token = refs.env('token');
    }
    output.threads = 4;
    return output;
  },
  // For a dbt project that is cloned or imported: the connection settings
  // of its profiles.yml. Secrets are asked for.
  fromProfileOutput: (output) => {
    const secure = output.secure === true || /^(true|1|yes)$/i.test(String(output.secure || ''));
    const user = output.username || output.user;
    let authType = 'anonymous';
    if (user) authType = 'static';
    else if (output.token) authType = 'token';
    const result = {
      host: output.host || 'localhost',
      port: Number(output.port) || (secure ? DEFAULT_TLS_PORT : DEFAULT_PORT),
      database: output.database || output.dbname || DEFAULT_DATABASE,
      schema: output.schema || '',
      ssl: secure,
      caFile: output.root_certificates_path && !isTemplated(output.root_certificates_path) ? output.root_certificates_path : '',
      authType,
      skipDiscovery: false,
    };
    if (user && !isTemplated(user)) result.username = user;
    return result;
  },
};

// ------------------------------------------------------------- Rosetta

// The YDB JDBC driver (tech.ydb.jdbc.YdbDriver, Maven
// tech.ydb.jdbc:ydb-jdbc-driver). The user name and password are not in the
// URL: Studio writes them to main.conf as `${db-user-<name>}` and
// `${db-password-<name>}`. An access token goes in as the driver's `token`
// property, from `${db-token-<name>}`.
const rosettaSupport = {
  toJdbcUrl: (conn, refs) => {
    const params = [];
    if (conn.ssl && trimmed(conn.caFile)) params.push(`secureConnectionCertificate=file:${trimmed(conn.caFile)}`);
    if (authOf(conn) === 'token') params.push(`token=${refs && refs.ref ? refs.ref('token') : ''}`);
    const scheme = conn.ssl ? 'grpcs' : 'grpc';
    const query = params.length ? `?${params.join('&')}` : '';
    return `jdbc:ydb:${scheme}://${trimmed(conn.host)}:${portOf(conn)}${databaseOf(conn)}${query}`;
  },
};

// ------------------------------------------------------------ the driver

let sdk = null;
const loadSdk = () => {
  if (!sdk) {
    sdk = require('./vendor/ydb.js');
    // The table client opens a few sessions as soon as a Driver is made,
    // and a failure there is not caught by the SDK. Sessions are opened
    // when the Data tree needs them instead.
    if (sdk.TableSessionPool && sdk.TableSessionPool.prototype) {
      sdk.TableSessionPool.prototype.prepopulateSessions = function prepopulateSessions() {};
    }
  }
  return sdk;
};

// ydb-sdk logs to the console by default; Studio's own log is enough.
const quietLogger = { fatal() {}, error() {}, warn() {}, info() {}, debug() {}, trace() {} };

// The settings that make one Driver: two connections with the same ones
// share it.
const toConfig = (conn) => ({
  host: trimmed(conn.host),
  port: portOf(conn),
  ssl: Boolean(conn.ssl),
  caFile: conn.ssl ? trimmed(conn.caFile) : '',
  database: databaseOf(conn),
  authType: authOf(conn),
  username: authOf(conn) === 'static' ? trimmed(conn.username) : '',
  password: authOf(conn) === 'static' ? (conn.password == null ? '' : String(conn.password)) : '',
  token: authOf(conn) === 'token' ? trimmed(conn.token) : '',
  skipDiscovery: Boolean(conn.skipDiscovery),
});

const sslCredentialsOf = (config, lib) => {
  if (!config.ssl) return undefined;
  if (config.caFile) {
    try {
      return { rootCertificates: fs.readFileSync(config.caFile) };
    } catch (error) {
      throw new Error(`The CA certificate file ${config.caFile} could not be read (${error.code || error.message})`);
    }
  }
  return lib.makeDefaultSslCredentials ? lib.makeDefaultSslCredentials() : undefined;
};

const authServiceOf = (config, lib, sslCredentials) => {
  if (config.authType === 'static') {
    const endpoint = `${config.ssl ? 'grpcs' : 'grpc'}://${config.host}:${config.port}`;
    return new lib.StaticCredentialsAuthService(config.username, config.password, endpoint, quietLogger, { sslCredentials });
  }
  if (config.authType === 'token') return new lib.TokenAuthService(config.token);
  return new lib.AnonymousAuthService();
};

// "Connect only to this endpoint": YDB tells the SDK the address of every
// node (endpoint discovery), and those addresses may not be reachable from
// this computer (a container's host name, a cluster's private network).
// With the option on, every node is reached through the host and port of
// the form.
const pinEndpoints = (driver, config) => {
  const discovery = driver.discoveryService;
  if (!discovery || typeof discovery.updateEndpoints !== 'function') return;
  const target = `${config.host}:${config.port}`;
  const update = discovery.updateEndpoints;
  discovery.updateEndpoints = function updateEndpoints(endpoints) {
    (endpoints || []).forEach((endpoint) => {
      // eslint-disable-next-line no-param-reassign
      endpoint.toString = () => target;
    });
    return update.call(this, endpoints);
  };
};

// Opens a Driver and waits until it has found the database's nodes.
const connectNew = async (config) => {
  const lib = loadSdk();
  const sslCredentials = sslCredentialsOf(config, lib);
  const scheme = config.ssl ? 'grpcs' : 'grpc';
  const driver = new lib.Driver({
    connectionString: `${scheme}://${config.host}:${config.port}${config.database}`,
    authService: authServiceOf(config, lib, sslCredentials),
    sslCredentials,
    logger: quietLogger,
  });
  // A failed discovery is reported by ready() below; the SDK's own promise
  // must not end up as an unhandled rejection.
  if (driver.discoveryService && driver.discoveryService.endpointsPromise) {
    driver.discoveryService.endpointsPromise.catch(() => {});
  }
  if (config.skipDiscovery) pinEndpoints(driver, config);
  let ready = false;
  try {
    ready = await driver.ready(CONNECT_TIMEOUT_MS);
  } catch (error) {
    await closeDriver(driver);
    throw error;
  }
  if (!ready) {
    await closeDriver(driver);
    throw new Error(`YDB at ${config.host}:${config.port} did not answer within ${CONNECT_TIMEOUT_MS / 1000} s`);
  }
  return driver;
};

const closeDriver = async (driver) => {
  try {
    await driver.destroy();
  } catch {
    // Already closed.
  }
};

// One Driver per distinct connection settings, reused for queries; a
// Driver unused for five minutes is closed. It keeps its own pool of
// sessions, so queries can run side by side.
const clients = new Map();
let sweeper = null;

const closeClient = async (key) => {
  const entry = clients.get(key);
  if (!entry) return;
  clients.delete(key);
  try {
    await closeDriver(await entry.client);
  } catch {
    // It never connected.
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
  const config = toConfig(conn);
  const key = JSON.stringify(config);
  let entry = clients.get(key);
  if (!entry) {
    entry = { client: connectNew(config), active: 0, lastUsed: Date.now(), config };
    clients.set(key, entry);
    entry.client.catch(() => {
      // A Driver that could not connect is not kept for the next query.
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

// ---------------------------------------------------- values for the grid

// Ydb.Type.PrimitiveTypeId, with the YQL names. The wide date types
// (Date32 ...) are newer than the bundled protocol files and arrive as
// their numbers.
const PRIMITIVES = {
  6: 'Bool',
  7: 'Int8',
  5: 'Uint8',
  8: 'Int16',
  9: 'Uint16',
  1: 'Int32',
  2: 'Uint32',
  3: 'Int64',
  4: 'Uint64',
  33: 'Float',
  32: 'Double',
  48: 'Date',
  49: 'Datetime',
  50: 'Timestamp',
  51: 'Interval',
  52: 'TzDate',
  53: 'TzDatetime',
  54: 'TzTimestamp',
  64: 'Date32',
  65: 'Datetime64',
  66: 'Timestamp64',
  67: 'Interval64',
  4097: 'String',
  4608: 'Utf8',
  4609: 'Yson',
  4610: 'Json',
  4611: 'Uuid',
  4612: 'JsonDocument',
  4866: 'DyNumber',
};
// The enum's own names, for values that come as text.
const PRIMITIVE_IDS = {
  BOOL: 6, INT8: 7, UINT8: 5, INT16: 8, UINT16: 9, INT32: 1, UINT32: 2, INT64: 3, UINT64: 4,
  FLOAT: 33, DOUBLE: 32, DATE: 48, DATETIME: 49, TIMESTAMP: 50, INTERVAL: 51, TZ_DATE: 52,
  TZ_DATETIME: 53, TZ_TIMESTAMP: 54, DATE32: 64, DATETIME64: 65, TIMESTAMP64: 66, INTERVAL64: 67,
  STRING: 4097, UTF8: 4608, YSON: 4609, JSON: 4610, UUID: 4611, JSON_DOCUMENT: 4612, DYNUMBER: 4866,
};
const primitiveId = (typeId) => (typeof typeId === 'string' ? PRIMITIVE_IDS[typeId] : Number(typeId));

const present = (value) => value !== undefined && value !== null;
const isNullValue = (value) => !value || present(value.nullFlagValue);

// 64-bit numbers come as Long objects (or text, or numbers): as a BigInt,
// exactly.
const toBigInt = (value) => {
  if (typeof value === 'bigint') return value;
  if (value == null) return 0n;
  if (typeof value === 'number') return BigInt(Math.trunc(value));
  if (typeof value === 'string') return BigInt(value);
  if (typeof value.toString === 'function' && (value.__isLong__ || 'low' in value)) return BigInt(value.toString());
  return BigInt(String(value));
};
const toUnsigned64 = (value) => BigInt.asUintN(64, toBigInt(value));

const pad = (number, width) => String(number).padStart(width, '0');

// Days since 1970-01-01.
const formatDate = (days) => new Date(Number(days) * 86400000).toISOString().slice(0, 10);
// Seconds since the epoch, in UTC.
const formatDatetime = (seconds) => new Date(Number(seconds) * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
// Microseconds since the epoch, in UTC, with all six digits.
const formatTimestamp = (micros) => {
  const big = toBigInt(micros);
  let ms = big / 1000n;
  let rest = big % 1000n;
  if (rest < 0n) {
    rest += 1000n;
    ms -= 1n;
  }
  const iso = new Date(Number(ms)).toISOString();
  return `${iso.slice(0, -1)}${pad(rest, 3)}Z`;
};
// Microseconds as an ISO 8601 duration: P1D, PT1H30M, -PT0.5S.
const formatInterval = (micros) => {
  let big = toBigInt(micros);
  const negative = big < 0n;
  if (negative) big = -big;
  const days = big / 86400000000n;
  let rest = big % 86400000000n;
  const hours = rest / 3600000000n;
  rest %= 3600000000n;
  const minutes = rest / 60000000n;
  rest %= 60000000n;
  const seconds = rest / 1000000n;
  const fraction = rest % 1000000n;
  let time = '';
  if (hours) time += `${hours}H`;
  if (minutes) time += `${minutes}M`;
  if (seconds || fraction) time += fraction ? `${seconds}.${pad(fraction, 6).replace(/0+$/, '')}S` : `${seconds}S`;
  let text = `P${days ? `${days}D` : ''}${time ? `T${time}` : ''}`;
  if (text === 'P') text = 'PT0S';
  return negative ? `-${text}` : text;
};

const TWO_64 = 1n << 64n;
const TWO_127 = 1n << 127n;
const TWO_128 = 1n << 128n;
const DECIMAL_INF = 10n ** 35n;

// A 128-bit Decimal (two's complement in two 64-bit halves) as text with
// all its decimal places: 12.50, -3.000000000.
const formatDecimal = (value, scale) => {
  let big = toUnsigned64(value.high_128 != null ? value.high_128 : value.high128) * TWO_64 +
    toUnsigned64(value.low_128 != null ? value.low_128 : value.low128);
  if (big >= TWO_127) big -= TWO_128;
  if (big === DECIMAL_INF) return 'inf';
  if (big === -DECIMAL_INF) return '-inf';
  if (big === DECIMAL_INF + 1n || big === -(DECIMAL_INF + 1n)) return 'nan';
  const negative = big < 0n;
  const digits = (negative ? -big : big).toString();
  const places = Number(scale) || 0;
  let text = digits;
  if (places > 0) {
    const padded = digits.padStart(places + 1, '0');
    text = `${padded.slice(0, -places)}.${padded.slice(-places)}`;
  }
  return negative ? `-${text}` : text;
};

// A Uuid: two 64-bit halves, little-endian, in the byte order YDB prints.
const formatUuid = (value) => {
  const bytes = Buffer.alloc(16);
  bytes.writeBigUInt64LE(toUnsigned64(value.low_128 != null ? value.low_128 : value.low128), 0);
  bytes.writeBigUInt64LE(toUnsigned64(value.high_128 != null ? value.high_128 : value.high128), 8);
  const swap = (a, b) => {
    const keep = bytes[a];
    bytes[a] = bytes[b];
    bytes[b] = keep;
  };
  swap(0, 3);
  swap(1, 2);
  swap(4, 5);
  swap(6, 7);
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

// A YQL String is bytes: text when it is UTF-8, otherwise hex.
const formatBytes = (value) => {
  if (value == null) return null;
  if (typeof value === 'string') return value;
  const buffer = Buffer.from(value);
  const text = buffer.toString('utf8');
  return Buffer.from(text, 'utf8').equals(buffer) ? text : `0x${buffer.toString('hex').toUpperCase()}`;
};

const primitiveValue = (id, value) => {
  switch (id) {
    case 6:
      return Boolean(value.boolValue);
    case 7:
    case 8:
    case 1:
      return Number(value.int32Value);
    case 5:
    case 9:
    case 2:
      return Number(value.uint32Value);
    // 64-bit integers as text, so 9007199254740993 stays exact.
    case 3:
      return BigInt.asIntN(64, toBigInt(value.int64Value)).toString();
    case 4:
      return toUnsigned64(value.uint64Value).toString();
    case 33:
      return Number(value.floatValue);
    case 32:
      return Number(value.doubleValue);
    case 48:
      return formatDate(value.uint32Value);
    case 64:
      return formatDate(value.int32Value);
    case 49:
      return formatDatetime(value.uint32Value);
    case 65:
      return formatDatetime(toBigInt(value.int64Value));
    case 50:
      return formatTimestamp(toUnsigned64(value.uint64Value));
    case 66:
      return formatTimestamp(BigInt.asIntN(64, toBigInt(value.int64Value)));
    case 51:
    case 67:
      return formatInterval(BigInt.asIntN(64, toBigInt(value.int64Value)));
    case 4097:
    case 4609:
      return formatBytes(value.bytesValue);
    case 4611:
      return formatUuid(value);
    default:
      // Utf8, Json, JsonDocument, DyNumber and the Tz types are text.
      return present(value.textValue) ? String(value.textValue) : formatBytes(value.bytesValue);
  }
};

// A value as a JavaScript value: containers as arrays and objects.
const toNative = (type, value) => {
  if (!type) return null;
  if (type.optionalType) {
    if (isNullValue(value)) return null;
    // Optional<Optional<T>> wraps the inner value once more.
    const inner = type.optionalType.item;
    if (present(value.nestedValue) && inner && inner.optionalType) return toNative(inner, value.nestedValue);
    return toNative(inner, value);
  }
  if (value == null || present(value.nullFlagValue)) return null;
  if (type.typeId != null) return primitiveValue(primitiveId(type.typeId), value);
  if (type.decimalType) return formatDecimal(value, type.decimalType.scale);
  if (type.listType) return (value.items || []).map((item) => toNative(type.listType.item, item));
  if (type.tupleType) return (value.items || []).map((item, index) => toNative((type.tupleType.elements || [])[index], item));
  if (type.structType) {
    const members = type.structType.members || [];
    return Object.fromEntries(members.map((member, index) => [member.name, toNative(member.type, (value.items || [])[index])]));
  }
  if (type.dictType) {
    const pairs = (value.pairs || []).map((pair) => [toNative(type.dictType.key, pair.key), toNative(type.dictType.payload, pair.payload)]);
    const simpleKeys = pairs.every(([key]) => key === null || typeof key !== 'object');
    return simpleKeys ? Object.fromEntries(pairs) : pairs;
  }
  if (type.taggedType) return toNative(type.taggedType.type, value);
  if (type.variantType) {
    const index = Number(value.variantIndex) || 0;
    const variant = type.variantType;
    if (variant.structItems) {
      const member = (variant.structItems.members || [])[index] || {};
      return { [member.name || index]: toNative(member.type, value.nestedValue) };
    }
    const element = ((variant.tupleItems && variant.tupleItems.elements) || [])[index];
    return [index, toNative(element, value.nestedValue)];
  }
  if (type.pgType) return present(value.textValue) ? String(value.textValue) : formatBytes(value.bytesValue);
  return null;
};

// A value as the result grid can show it: containers as JSON text.
const toCell = (type, value) => {
  const native = toNative(type, value);
  if (native !== null && typeof native === 'object') return JSON.stringify(native);
  return native;
};

// The YQL name of a type: Int64, Optional<Utf8>, Decimal(10,2), List<Int32>.
const typeName = (type) => {
  if (!type) return 'Unknown';
  if (type.typeId != null) return PRIMITIVES[primitiveId(type.typeId)] || `Type${type.typeId}`;
  if (type.decimalType) return `Decimal(${type.decimalType.precision},${type.decimalType.scale})`;
  if (type.optionalType) return `Optional<${typeName(type.optionalType.item)}>`;
  if (type.listType) return `List<${typeName(type.listType.item)}>`;
  if (type.tupleType) return `Tuple<${(type.tupleType.elements || []).map(typeName).join(',')}>`;
  if (type.structType) return `Struct<${(type.structType.members || []).map((m) => `${m.name}:${typeName(m.type)}`).join(',')}>`;
  if (type.dictType) return `Dict<${typeName(type.dictType.key)},${typeName(type.dictType.payload)}>`;
  if (type.taggedType) return `Tagged<${typeName(type.taggedType.type)},'${type.taggedType.tag}'>`;
  if (type.variantType) return 'Variant';
  if (type.pgType) return `pg${type.pgType.typeName || ''}`;
  if (present(type.nullType)) return 'Null';
  if (present(type.voidType)) return 'Void';
  if (present(type.emptyListType)) return 'EmptyList';
  if (present(type.emptyDictType)) return 'EmptyDict';
  return 'Unknown';
};

// Column names for a row object: repeated ones get a number.
const uniqueNames = (columns) => {
  const seen = new Map();
  return columns.map((column, index) => {
    const base = column && column.name ? column.name : `column${index + 1}`;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
};

// ----------------------------------------------------------- errors

// YDB's status codes (Ydb.StatusIds) in words.
const STATUS_WORDS = {
  400010: 'Bad request',
  400020: 'YDB did not accept the sign-in (user name and password, or token)',
  400030: 'Internal error in YDB',
  400040: 'The transaction was aborted',
  400050: 'YDB is unavailable',
  400060: 'YDB is overloaded',
  400070: 'Scheme error',
  400080: 'Query error',
  400090: 'Timed out',
  400100: 'The session is no longer valid',
  400120: 'Precondition failed',
  400130: 'Already exists',
  400140: 'Not found',
  400150: 'The session expired',
  400160: 'Cancelled',
  400170: 'The result is undetermined',
  400180: 'Not supported',
  400190: 'The session is busy',
  400200: 'External error',
};
// Wrappers YDB puts around the message that matters.
const NOISE = /^(Type annotation|At function: |Execution|Query compilation|Optimization|Pre type annotation|Error while|Generic error)$|^At function: /;

const flattenIssues = (issues, out = []) => {
  (issues || []).forEach((issue) => {
    if (!issue) return;
    out.push(issue);
    flattenIssues(issue.issues, out);
  });
  return out;
};

const statusOf = (error) => {
  const match = /\(code (\d+)\)/.exec(String((error && error.message) || ''));
  if (match) return Number(match[1]);
  return typeof error.code === 'number' && error.code >= 400000 ? error.code : undefined;
};

// Errors in words a user can act on.
const messageOf = (error) => {
  if (!error) return 'Unknown error';
  const text = String(error.message || error);
  const refused = /ECONNREFUSED\s+([^\s,;]+?:\d+)/.exec(text);
  if (refused || error.code === 'ECONNREFUSED') {
    const where = refused ? refused[1] : `${error.address || 'the host'}:${error.port || ''}`;
    return `Nothing answers at ${where}. Is YDB running on this port?`;
  }
  const notFound = /ENOTFOUND\s+([^\s,;]+?)\.?(?:\s|$)/.exec(text);
  if (notFound || error.code === 'ENOTFOUND') return `The host ${notFound ? notFound[1] : error.hostname || ''} was not found`;
  if (/self[- ]signed certificate|unable to verify the first certificate|unable to get local issuer certificate/i.test(text)) {
    return "The server's TLS certificate is not trusted. Give its CA certificate file in the form (local-ydb: /ydb_certs/ca.pem in the container).";
  }
  if (/ERR_TLS_CERT_ALTNAME_INVALID|does not match certificate's altnames/i.test(text)) {
    return "The server's TLS certificate is for another host name. Connect with the name in the certificate (local-ydb: localhost).";
  }
  if (/wrong version number|WRONG_VERSION_NUMBER|packet length too long/i.test(text)) {
    return 'This port does not speak TLS: turn Use TLS off (2136), or use the TLS port (2135).';
  }
  const issues = flattenIssues(error.issues).filter((issue) => issue.message);
  if (issues.length) {
    const useful = issues.filter((issue) => !NOISE.test(String(issue.message).trim()));
    const chosen = useful.length ? useful : issues;
    const seen = new Set();
    const parts = [];
    chosen.forEach((issue) => {
      let message = String(issue.message).trim();
      const at = issue.position;
      if (at && at.row && statusOf(error) === 400080) message += ` (line ${at.row}${at.column ? `, column ${at.column}` : ''})`;
      if (!seen.has(message)) {
        seen.add(message);
        parts.push(message);
      }
    });
    return parts.join('; ');
  }
  const status = statusOf(error);
  if (status && STATUS_WORDS[status]) return STATUS_WORDS[status];
  if (/UNAVAILABLE/.test(text)) return `YDB is unavailable: ${text.replace(/^.*?UNAVAILABLE:\s*/, '').replace(/\.?\s*Resolution note:.*$/s, '')}`;
  return text;
};

// --------------------------------------------------- running statements

// Runs YQL through the Query Service and reads every result set. `state`
// learns the session the statement runs in (for Stop).
const runQuery = (driver, text, ctx, state) =>
  driver.queryClient.do({
    ctx,
    fn: async (session) => {
      if (state) state.session = session;
      const answer = await session.execute({ text, rowMode: ROW_MODE_YDB });
      const sets = [];
      for await (const resultSet of answer.resultSets) {
        const rows = [];
        for await (const row of resultSet.rows) rows.push(row);
        sets.push({ columns: resultSet.columns || [], rows });
      }
      if (answer.opFinished) await answer.opFinished;
      return sets;
    },
  });

// A result set as grid rows and fields.
const toGrid = (set) => {
  const columns = set.columns || [];
  const names = uniqueNames(columns);
  const data = (set.rows || []).map((row) =>
    Object.fromEntries(names.map((name, index) => [name, toCell(columns[index].type, ((row && row.items) || [])[index])])),
  );
  return {
    success: true,
    data,
    fields: names.map((name, index) => ({ name, type: typeName(columns[index].type) })),
    rowCount: data.length,
  };
};

// ----------------------------------------------------- what Studio calls

// Enough to reach the server: host, port, database and the sign-in.
const validateServer = async (conn) => {
  if (!trimmed(conn.host)) throw new Error('Host is required');
  if (/^[a-z]+:\/\//i.test(trimmed(conn.host))) throw new Error('Give the host without grpc:// or grpcs:// (Use TLS chooses grpcs)');
  if (conn.port !== undefined && conn.port !== '' && conn.port !== null) {
    const port = Number(conn.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Port must be a number between 1 and 65535');
    }
  }
  if (!databaseOf(conn)) throw new Error('Database is required (a path such as /local)');
  const auth = authOf(conn);
  if (conn.authType && !AUTH_TYPES.includes(conn.authType)) throw new Error(`Unknown sign-in: ${conn.authType}`);
  if (auth === 'static' && !trimmed(conn.username)) throw new Error('User is required');
  if (auth === 'token' && !trimmed(conn.token)) throw new Error('The access token is required');
};

const validate = async (conn) => {
  await validateServer(conn);
};

// The test opens its own Driver, so new settings are really tried.
const test = async (conn) => {
  await validate(conn);
  let driver = null;
  try {
    driver = await connectNew(toConfig(conn));
    const sets = await runQuery(driver, 'SELECT 1 AS ok');
    const first = sets[0] && sets[0].rows[0];
    return Boolean(first && toCell(sets[0].columns[0].type, first.items[0]) === 1);
  } catch (error) {
    throw new Error(messageOf(error));
  } finally {
    if (driver) await closeDriver(driver);
  }
};

const query = async (conn, studioSql, ctx) => {
  const sql = studioPaging(studioSql);
  let cancelled = false;
  let handle = null;
  try {
    await validateServer(conn);
    handle = acquire(conn);
    const driver = await handle.client;
    const lib = loadSdk();
    // Stop cancels the request's context: ydb-sdk then cancels the gRPC
    // stream of ExecuteQuery, and YDB stops the query. The session it ran in
    // is closed rather than reused (YDB may still be winding the query
    // down in it); the Driver and its other sessions stay open.
    const { ctx: context, cancel } = lib.Context.createNew({ cancel: true });
    const state = {};
    if (ctx && ctx.onCancelable) {
      ctx.onCancelable(async () => {
        cancelled = true;
        if (state.session) state.session.closing = true;
        cancel(new Error('Query cancelled'));
      });
    }
    const sets = await runQuery(driver, sql, context, state);
    // Several statements in one run show the last result.
    const last = sets[sets.length - 1];
    if (!last) return { success: true, data: [], fields: [], rowCount: 0 };
    return toGrid(last);
  } catch (error) {
    return { success: false, error: cancelled ? 'Query cancelled' : messageOf(error) };
  } finally {
    if (handle) handle.release();
  }
};

// Every folder and object under the database, walking the folder tree
// (hidden folders such as .sys left out). Answers [{ path, type }] with
// paths relative to the database.
const walk = async (driver, onlyFolders) => {
  const found = [];
  const visit = async (path, depth) => {
    const listing = await driver.schemeClient.listDirectory(path);
    const children = (listing && listing.children) || [];
    for (const child of children) {
      const name = String(child.name || '');
      if (!name || name.startsWith('.')) continue;
      const type = typeof child.type === 'string' ? ENTRY_NAMES[child.type] : Number(child.type);
      const childPath = path ? `${path}/${name}` : name;
      if (type === ENTRY.DIRECTORY || type === ENTRY.COLUMN_STORE) {
        if (onlyFolders) found.push({ path: childPath, type });
        if (depth < MAX_DEPTH) await visit(childPath, depth + 1);
      } else if (!onlyFolders && (type === ENTRY.TABLE || type === ENTRY.COLUMN_TABLE || type === ENTRY.VIEW)) {
        found.push({ path: childPath, type });
      }
    }
  };
  await visit('', 0);
  return found;
};

const splitPath = (path) => {
  const at = path.lastIndexOf('/');
  return at < 0 ? { folder: '', name: path } : { folder: path.slice(0, at), name: path.slice(at + 1) };
};

const quotePath = (path) => `\`${String(path).replace(/`/g, '``')}\``;

// One column for the Data tree.
const toColumn = (column, index, keyOrder) => {
  const optional = Boolean(column.type && column.type.optionalType);
  const inner = optional ? column.type.optionalType.item : column.type;
  const decimal = inner && inner.decimalType;
  const sequence = keyOrder.indexOf(column.name) + 1;
  return {
    name: column.name,
    typeName: typeName(inner),
    ordinalPosition: index + 1,
    primaryKeySequenceId: sequence,
    columnDisplaySize: decimal ? Number(decimal.precision) || 0 : 0,
    scale: decimal ? Number(decimal.scale) || 0 : 0,
    precision: decimal ? Number(decimal.precision) || 0 : 0,
    columnProperties: [],
    autoincrement: false,
    primaryKey: sequence > 0,
    nullable: optional,
    foreignKeys: [],
  };
};

// The tables (row and column tables) and views of the database with their
// columns and primary keys. YDB has no foreign keys. schema is the folder:
// a table at the root shows under the database path itself.
const extractSchema = async (conn) => {
  await validateServer(conn);
  const handle = acquire(conn);
  try {
    const driver = await handle.client;
    const database = databaseOf(conn);
    const entries = await walk(driver, false);
    const tables = [];
    const tablesOnly = entries.filter((entry) => entry.type !== ENTRY.VIEW);
    if (tablesOnly.length) {
      await driver.tableClient.withSession(async (session) => {
        for (const entry of tablesOnly) {
          const { folder, name } = splitPath(entry.path);
          try {
            const described = await session.describeTable(entry.path);
            const keyOrder = (described.primaryKey || []).map(String);
            tables.push({
              name,
              type: 'TABLE',
              schema: folder || database,
              columns: (described.columns || []).map((column, index) => toColumn(column, index, keyOrder)),
            });
          } catch {
            // Dropped meanwhile, or not readable by this user.
          }
        }
      });
    }
    // A view has no description of its own: its columns are those of an
    // empty read.
    for (const entry of entries.filter((item) => item.type === ENTRY.VIEW)) {
      const { folder, name } = splitPath(entry.path);
      let columns = [];
      try {
        const sets = await runQuery(driver, `SELECT * FROM ${quotePath(entry.path)} LIMIT 0`);
        columns = ((sets[0] && sets[0].columns) || []).map((column, index) => toColumn(column, index, []));
      } catch {
        // A broken view still shows, without columns.
      }
      tables.push({ name, type: 'VIEW', schema: folder || database, columns });
    }
    return { tables };
  } catch (error) {
    throw new Error(messageOf(error));
  } finally {
    handle.release();
  }
};

// The folders of the database, for the form's folder picker (dbt's
// schema). The root comes first as ''.
const listDirectories = async (conn) => {
  await validateServer(conn);
  let driver = null;
  try {
    driver = await connectNew(toConfig(conn));
    const folders = await walk(driver, true);
    return folders.map((folder) => folder.path).sort();
  } catch (error) {
    throw new Error(messageOf(error));
  } finally {
    if (driver) await closeDriver(driver);
  }
};

const sameTarget = (a, b) =>
  trimmed(a.host).toLowerCase() === trimmed(b.host).toLowerCase() &&
  portOf(a) === portOf(b) &&
  databaseOf(a) === databaseOf(b);

const nameHint = (conn) => databaseOf(conn).split('/').filter(Boolean).pop() || trimmed(conn.host) || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to YDB (ydb.tech), a distributed SQL database. Its SQL dialect is YQL. ' +
  'A database is a path such as /local; tables live in folders inside it and are named by their path relative to the database, ' +
  'quoted with backticks: SELECT * FROM `demo/customers`. The Data tree shows the folder as the schema (tables at the root show the database path). ' +
  '`PRAGMA TablePathPrefix("/local/demo");` at the top of a query makes plain names resolve inside that folder. ' +
  'Every table needs a PRIMARY KEY: CREATE TABLE `demo/t` (id Int64 NOT NULL, name Utf8, PRIMARY KEY (id)). ' +
  'Write rows with UPSERT INTO (insert or update) or REPLACE INTO (overwrite whole rows); INSERT INTO fails on an existing key. ' +
  'Schema statements (CREATE, ALTER, DROP) cannot be mixed with data statements in one query. ' +
  'Types are strict: Int32, Int64, Uint64, Double, Decimal(p,s), Utf8 (text), String (bytes), Bool, Date, Datetime, Timestamp, Json, Uuid; ' +
  'columns are Optional<T> (nullable) unless NOT NULL. Convert with CAST(x AS Type); text literals are String unless written u"..." or Utf8("..."). ' +
  'Date literals: Date("2026-01-31"), Timestamp("2026-01-31T10:00:00Z"); CurrentUtcDate(), CurrentUtcTimestamp(). ' +
  'Named expressions start with $: $x = SELECT ...; SELECT * FROM $x. Limit rows with LIMIT n OFFSET m. ' +
  'Joins need equality conditions; GROUP BY ... ORDER BY works as usual; there are no foreign keys. ' +
  'Functions live in modules: String::Contains(s, "x"), DateTime::Format("%Y-%m")(ts), Unicode::ToLower(u).';

exports.activate = (api) => {
  // From here on Studio can save, test and query YDB connections, show their
  // tables, write dbt profiles and give the Rosetta CLI a JDBC URL. Removed
  // again when the extension is disabled.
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
  // The form's folder picker. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('ydb:list-directories', async (_event, conn) => {
    try {
      return { ok: true, items: await listDirectories(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('YDB connections are available');
};

exports.deactivate = () => closeAllClients();

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a SELECT with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// A subquery does not keep the order of an ORDER BY inside it, and YQL
// cannot wrap statements that come before the SELECT (PRAGMA, $x = ...,
// DECLARE), so the cap is put on the query's last statement instead. A
// query that already limits its rows is left wrapped; a last statement that
// is not a SELECT runs as it is.

// The statements of `sql` as lists of their words outside parentheses,
// strings and comments, upper case.
function topLevelStatements(sql) {
  const statements = [[]];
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
    } else if (c === '@' && sql[i + 1] === '@') {
      // A raw string: @@ ... @@ (@@@@ inside stands for @@).
      let j = i + 2;
      while (j < sql.length) {
        if (sql[j] === '@' && sql[j + 1] === '@') {
          if (sql[j + 2] === '@' && sql[j + 3] === '@') {
            j += 4;
            continue;
          }
          break;
        }
        j += 1;
      }
      i = j + 2;
    } else if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === '\\' && c !== '`') {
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
    } else if (c === ';' && depth === 0) {
      statements.push([]);
      i += 1;
    } else if (/[A-Za-z_$]/.test(c)) {
      let j = i;
      while (j < sql.length && /[A-Za-z0-9_$]/.test(sql[j])) j += 1;
      if (depth === 0) statements[statements.length - 1].push(sql.slice(i, j).toUpperCase());
      i = j;
    } else {
      i += 1;
    }
  }
  return statements.filter((words) => words.length > 0);
}

const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;

function studioPaging(sql) {
  if (typeof sql !== 'string') return sql;
  const cap = ROW_CAP_WRAPPER.exec(sql);
  if (!cap) return sql;
  const body = cap[1].replace(/[\s;]+$/, '');
  const n = cap[2];
  const statements = topLevelStatements(body);
  const last = statements[statements.length - 1] || [];
  if (last[0] !== 'SELECT') return body;
  if (last.includes('LIMIT')) return sql;
  // A trailing line comment would swallow the LIMIT, hence the new line.
  return `${body}\nLIMIT ${n}`;
}

// For the extension's own tests.
exports.internals = {
  descriptor,
  dbtSupport,
  rosettaSupport,
  toConfig,
  validate,
  validateServer,
  test,
  query,
  extractSchema,
  listDirectories,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  uniqueNames,
  typeName,
  toCell,
  toNative,
  formatDecimal,
  formatUuid,
  formatInterval,
  formatTimestamp,
  withEmptyDefault,
  studioPaging,
  closeAllClients,
  clients,
  loadSdk,
  setSdk: (fake) => {
    sdk = fake;
  },
};
