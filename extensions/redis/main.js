// Main-process half of the Redis extension: how Studio reaches Redis and
// the servers that speak its protocol (Valkey, Redis Stack, Redis Cloud,
// Amazon ElastiCache and MemoryDB, KeyDB, Dragonfly).
//
// Queries are Redis commands as typed in redis-cli, one per line
// (GET user:1, HGETALL user:1, SCAN 0 MATCH user:* COUNT 100, ...), split
// into arguments by cli.js with redis-cli's quoting rules and sent as they
// are with the client of node-redis (@redis/client, the official `redis`
// package), bundled in vendor/redis.js so the extension installs without
// npm install. Nothing is evaluated.
//
// A saved connection looks like:
//   { type: 'redis', name, connectionString, host, port, username,
//     password, database, ssl, trustServerCertificate, keyPattern,
//     sampleLimit }
//
// With a connection string (redis:// or rediss://), it names the server and
// host and port are not used; the user name, password and database still
// come from the form (the form takes them out of a pasted string, so the
// password is never saved inside it).
//
// There is no dbt adapter for Redis, and the Rosetta CLI has no Redis
// support, so the extension offers neither: connections, the SQL editor,
// notebooks and the Data tree.

const { createClient, RESP_TYPES } = require('./vendor/redis.js');
const { parseScript, globToRegExp, globEscape, CliSyntaxError } = require('./cli.js');

const DEFAULT_PORT = 6379;
const MAX_ROWS = 10000;
const DEFAULT_SAMPLE_LIMIT = 10000;
const MAX_SAMPLE_LIMIT = 1000000;
const CONNECT_TIMEOUT_MS = 10000;
const SCHEMA_TIME_BUDGET_MS = 20000;
const TYPED_PER_GROUP = 25;
const HASHES_PER_GROUP = 5;
const FIELDS_PER_GROUP = 200;
const PIPELINE_BATCH = 500;
const CLIENT_NAME = 'rosetta-dbt-studio';
const NO_PREFIX = '(no prefix)';

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'redis',
  displayName: 'Redis',
  aliases: ['valkey', 'redis-stack', 'redis-cloud', 'elasticache', 'memorydb', 'keydb'],
  // No dbt adapter exists for Redis.
  capabilities: { dbt: false },
  // Key groups and fields are case sensitive; the Data tree's
  // "SELECT ... FROM group LIMIT n" is read by the extension.
  sql: { rules: { quote: 'double', folding: 'none', limit: 'limit' } },
};

// Commands that are refused before anything is sent: they empty the data,
// stop the server, or turn the connection into a stream that never ends.
const REFUSED = {
  FLUSHALL: 'FLUSHALL deletes every key of every database',
  FLUSHDB: 'FLUSHDB deletes every key of the database',
  SHUTDOWN: 'SHUTDOWN stops the server',
  DEBUG: 'DEBUG can crash or stall the server',
  MONITOR: 'MONITOR streams every command the server runs and never ends',
  SUBSCRIBE: 'SUBSCRIBE listens for messages and never ends',
  PSUBSCRIBE: 'PSUBSCRIBE listens for messages and never ends',
  SSUBSCRIBE: 'SSUBSCRIBE listens for messages and never ends',
  SYNC: 'SYNC streams the replication feed and never ends',
  PSYNC: 'PSYNC streams the replication feed and never ends',
  REPLICAOF: 'REPLICAOF turns this server into a replica of another one',
  SLAVEOF: 'SLAVEOF turns this server into a replica of another one',
  HELLO: 'HELLO changes the protocol of the connection Studio uses',
  QUIT: 'QUIT closes the connection Studio uses (nothing to do: each query has its own connection)',
  RESET: 'RESET resets the connection Studio uses',
};
// CLIENT subcommands that would break the connection's replies.
const REFUSED_CLIENT = { REPLY: 'CLIENT REPLY turns off the replies Studio reads' };
// After these the connection is not given back to the pool: it is left in
// another database, transaction, user or mode.
const DIRTY = new Set(['SELECT', 'MULTI', 'EXEC', 'DISCARD', 'WATCH', 'UNWATCH', 'AUTH', 'CLIENT', 'READONLY', 'READWRITE', 'ASKING', 'SWAPDB']);
// Commands that run a script: Stop also asks the server to kill it.
const SCRIPT_COMMANDS = new Set(['EVAL', 'EVALSHA', 'EVAL_RO', 'EVALSHA_RO']);
const FUNCTION_COMMANDS = new Set(['FCALL', 'FCALL_RO']);

const trimmed = (value) => (value == null ? '' : String(value).trim());
const uriOf = (conn) => trimmed(conn.connectionString);
const URI_SCHEME = /^(redis|rediss|valkey|valkeys):\/\//i;

// The parts of a connection string: redis[s]://[[user][:password]@]host[:port][/db]
const parseUri = (uri) => {
  const match = /^(redis|rediss|valkey|valkeys):\/\/(?:([^@/?#]*)@)?(\[[^\]]+\]|[^:/?#]*)(?::(\d+))?(?:\/(\d*))?/i.exec(uri);
  if (!match) return null;
  const [, scheme, userinfo, host, port, db] = match;
  const decode = (value) => {
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  };
  let username;
  let password;
  if (userinfo !== undefined) {
    const colon = userinfo.indexOf(':');
    username = decode(colon < 0 ? userinfo : userinfo.slice(0, colon));
    password = colon < 0 ? undefined : decode(userinfo.slice(colon + 1));
  }
  return {
    tls: /^(rediss|valkeys)$/i.test(scheme),
    host: host.replace(/^\[|\]$/g, ''),
    port: port ? Number(port) : DEFAULT_PORT,
    username,
    password,
    database: db === undefined || db === '' ? undefined : Number(db),
  };
};

const endpointOf = (conn) => {
  const parsed = uriOf(conn) ? parseUri(uriOf(conn)) : null;
  if (parsed) return { host: parsed.host || 'localhost', port: parsed.port, tls: parsed.tls || Boolean(conn.ssl) };
  return { host: trimmed(conn.host) || 'localhost', port: Number(conn.port) || DEFAULT_PORT, tls: Boolean(conn.ssl) };
};
const databaseOf = (conn) => {
  const value = conn.database;
  if (value !== undefined && value !== null && String(value).trim() !== '') return Number(value);
  const parsed = uriOf(conn) ? parseUri(uriOf(conn)) : null;
  return parsed && parsed.database !== undefined ? parsed.database : 0;
};
const loginOf = (conn) => {
  const parsed = uriOf(conn) ? parseUri(uriOf(conn)) : null;
  const username = trimmed(conn.username) || (parsed && parsed.username) || '';
  const password = conn.password ? String(conn.password) : (parsed && parsed.password) || '';
  return { username, password };
};
const keyPatternOf = (conn) => trimmed(conn.keyPattern) || '*';
const sampleLimitOf = (conn) => {
  const value = Number(conn.sampleLimit);
  return Number.isInteger(value) && value > 0 ? Math.min(value, MAX_SAMPLE_LIMIT) : DEFAULT_SAMPLE_LIMIT;
};
const targetText = (conn) => {
  const { host, port } = endpointOf(conn);
  return `${host.includes(':') ? `[${host}]` : host}:${port}`;
};

// ------------------------------------------------------------ the client

// Replies as the extension reads them: strings as Buffers (binary safe),
// integers, big numbers and doubles as their exact text (so int64 stays
// exact), maps as Maps.
const TYPE_MAPPING = {
  [RESP_TYPES.NUMBER]: String,
  [RESP_TYPES.BIG_NUMBER]: String,
  [RESP_TYPES.DOUBLE]: String,
  [RESP_TYPES.BLOB_STRING]: Buffer,
  [RESP_TYPES.SIMPLE_STRING]: Buffer,
  [RESP_TYPES.VERBATIM_STRING]: Buffer,
  [RESP_TYPES.MAP]: Map,
};

// The client options: RESP3 (RESP2 for servers without HELLO), no
// reconnecting, no command timeout (Stop ends a long command), the
// connection's database.
const clientOptions = (conn, { resp = 3, database = databaseOf(conn), name = CLIENT_NAME } = {}) => {
  const { host, port, tls } = endpointOf(conn);
  const { username, password } = loginOf(conn);
  const socket = { host, port, connectTimeout: CONNECT_TIMEOUT_MS, reconnectStrategy: false };
  if (tls) {
    socket.tls = true;
    if (!/^[\d.]+$/.test(host) && !host.includes(':')) socket.servername = host;
    if (conn.trustServerCertificate) socket.rejectUnauthorized = false;
  }
  const options = {
    socket,
    RESP: resp,
    disableOfflineQueue: true,
    maintNotifications: 'disabled',
    commandOptions: { timeout: 0, typeMapping: TYPE_MAPPING },
  };
  if (name) options.name = name;
  if (username) options.username = username;
  if (password) options.password = password;
  if (database) options.database = database;
  return options;
};

// Kept by tests to stand in for the driver.
const hooks = {
  makeClient: (options) => createClient(options),
};

const clientKey = (conn) => {
  const { host, port, tls } = endpointOf(conn);
  const { username, password } = loginOf(conn);
  return JSON.stringify([host.toLowerCase(), port, tls, Boolean(conn.trustServerCertificate), username, password, databaseOf(conn)]);
};

// Servers that answered HELLO with an error (Redis 5 and older) get RESP2.
const resp2Targets = new Set();
// Idle connections, per target and login, for the next query.
const idle = new Map();
const MAX_IDLE = 2;

const isHelloRefused = (error) => /unknown command .?HELLO|NOPROTO|unknown subcommand/i.test((error && error.message) || '');

const connectClient = async (conn, overrides = {}) => {
  const key = clientKey(conn);
  const tryConnect = async (resp) => {
    const client = hooks.makeClient(clientOptions(conn, { ...overrides, resp }));
    // Errors of an idle or closed socket are reported by the command that
    // meets them; without a listener they would be thrown.
    if (typeof client.on === 'function') client.on('error', () => {});
    client.resp = resp;
    try {
      await client.connect();
    } catch (error) {
      try {
        client.destroy();
      } catch {
        // already closed
      }
      throw error;
    }
    return client;
  };
  if (resp2Targets.has(key)) return tryConnect(2);
  try {
    return await tryConnect(3);
  } catch (error) {
    if (!isHelloRefused(error)) throw error;
    resp2Targets.add(key);
    return tryConnect(2);
  }
};

// A connection for one query: an idle one, or a new one.
const takeClient = async (conn) => {
  const list = idle.get(clientKey(conn)) || [];
  while (list.length) {
    const client = list.pop();
    if (client.isReady) return client;
  }
  const client = await connectClient(conn);
  try {
    // The server's id for this connection, for CLIENT KILL on Stop.
    client.serverId = String(await client.sendCommand(['CLIENT', 'ID']));
  } catch {
    client.serverId = null;
  }
  return client;
};

const giveBack = (conn, client) => {
  const key = clientKey(conn);
  const list = idle.get(key) || [];
  if (!client.isReady || list.length >= MAX_IDLE) {
    destroyClient(client);
    return;
  }
  list.push(client);
  idle.set(key, list);
};

function destroyClient(client) {
  try {
    client.destroy();
  } catch {
    // already closed
  }
}

const closeAll = async () => {
  const all = Array.from(idle.values()).flat();
  idle.clear();
  all.forEach(destroyClient);
};

const cancelledError = () => Object.assign(new Error('Query cancelled'), { cancelled: true });

// --------------------------------------------------------------- values

// Bytes as text: UTF-8 when they are, otherwise as redis-cli shows them
// ("\xff\x00 ...", in double quotes, the way it can be typed back).
const bytesToText = (buffer) => {
  const text = buffer.toString('utf8');
  if (Buffer.from(text, 'utf8').equals(buffer)) return text;
  let out = '"';
  for (const byte of buffer) {
    if (byte === 0x5c) out += '\\\\';
    else if (byte === 0x22) out += '\\"';
    else if (byte === 0x0a) out += '\\n';
    else if (byte === 0x0d) out += '\\r';
    else if (byte === 0x09) out += '\\t';
    else if (byte === 0x07) out += '\\a';
    else if (byte === 0x08) out += '\\b';
    else if (byte >= 0x20 && byte < 0x7f) out += String.fromCharCode(byte);
    else out += `\\x${byte.toString(16).padStart(2, '0')}`;
  }
  return `${out}"`;
};

// A number reply (its exact text) as a JS number when that is exact,
// otherwise as the text: 9007199254740993 stays text.
const numberValue = (text) => {
  if (/^-?\d+$/.test(text)) {
    const number = Number(text);
    return Number.isSafeInteger(number) ? number : text;
  }
  const number = Number(text);
  return Number.isFinite(number) && /^-?[\d.]+(e[-+]?\d+)?$/i.test(text) ? number : text;
};

// The kind of a reply, as column types are named.
const kindOf = (value) => {
  if (value === null || value === undefined) return 'null';
  if (Buffer.isBuffer(value)) return 'string';
  if (typeof value === 'string') return /^-?\d+$/.test(value) ? 'integer' : 'double';
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'double';
  if (typeof value === 'bigint') return 'integer';
  if (value instanceof Error) return 'error';
  if (value instanceof Map) return 'map';
  if (Array.isArray(value) || value instanceof Set) return 'array';
  return 'string';
};

// A reply as plain JSON-able data.
const plain = (value) => {
  if (value === null || value === undefined) return null;
  if (Buffer.isBuffer(value)) return bytesToText(value);
  if (typeof value === 'string') return numberValue(value);
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'number') return Number.isFinite(value) ? value : String(value);
  if (value instanceof Error) return `(error) ${value.message}`;
  if (value instanceof Map) return Object.fromEntries(Array.from(value.entries()).map(([k, v]) => [String(Buffer.isBuffer(k) ? bytesToText(k) : k), plain(v)]));
  if (value instanceof Set) return Array.from(value).map(plain);
  if (Array.isArray(value)) return value.map(plain);
  return value;
};

// A value as the result grid shows it: nested replies as JSON text.
const toCell = (value) => {
  const result = plain(value);
  return result !== null && typeof result === 'object' ? JSON.stringify(result) : result;
};

const commonType = (counts) => {
  const entries = Object.entries(counts).filter(([type]) => type !== 'null');
  if (!entries.length) return counts.null ? 'null' : 'unknown';
  entries.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return entries[0][0];
};

// Rows of raw values as a Studio result, with each column's most common
// kind as its type.
const toTable = (names, rows) => {
  const counts = names.map(() => ({}));
  const data = rows.map((row) => {
    const out = {};
    names.forEach((name, index) => {
      const raw = row[name];
      const kind = kindOf(raw);
      counts[index][kind] = (counts[index][kind] || 0) + 1;
      out[name] = toCell(raw);
    });
    return out;
  });
  return {
    success: true,
    data,
    fields: names.map((name, index) => ({ name, type: -1, dataTypeName: commonType(counts[index]) })),
    rowCount: data.length,
  };
};

const textOf = (value) => (Buffer.isBuffer(value) ? bytesToText(value) : String(value));
const isScalar = (value) => value === null || Buffer.isBuffer(value) || ['string', 'number', 'boolean', 'bigint'].includes(typeof value);
const isPair = (value) => Array.isArray(value) && value.length === 2 && isScalar(value[0]);
// A flat [a, b, c, d] as [[a, b], [c, d]].
const pairsOf = (list) => {
  const out = [];
  for (let i = 0; i + 1 < list.length; i += 2) out.push([list[i], list[i + 1]]);
  return out;
};

const upper = (arg) => (arg === undefined ? '' : (Buffer.isBuffer(arg) ? arg.toString('latin1') : String(arg)).toUpperCase());

// The grid for one reply, by its shape and the command that asked for it:
//   a scalar            one row { value }
//   a map               rows { field, value }
//   sorted-set scores   rows { member, score }
//   hash pairs          rows { field, value }
//   a stream's entries  rows { id, <fields> }
//   SCAN and friends    rows of the page, with the next cursor
//   an array of maps    one row per map, its keys as columns
//   an array            rows { index, value }
// Nested values are JSON text.
const shapeReply = (reply, args, resp = 3) => {
  const command = upper(args[0]);
  const words = args.slice(1).map(upper);
  const withScores = words.includes('WITHSCORES');

  if (reply instanceof Error) throw reply;
  // INFO: one row per line, under its section.
  if (command === 'INFO' && Buffer.isBuffer(reply)) {
    const rows = [];
    let section = null;
    reply
      .toString('utf8')
      .split(/\r?\n/)
      .forEach((line) => {
        if (/^#\s*/.test(line)) section = line.replace(/^#\s*/, '');
        else if (line.includes(':')) {
          const at = line.indexOf(':');
          rows.push({ section: section === null ? null : Buffer.from(section), field: Buffer.from(line.slice(0, at)), value: Buffer.from(line.slice(at + 1)) });
        }
      });
    return { names: ['section', 'field', 'value'], rows };
  }
  if (isScalar(reply)) return { names: ['value'], rows: [{ value: reply }] };

  if (reply instanceof Map) {
    // FT.SEARCH / FT.AGGREGATE over RESP3: the documents.
    if (Array.isArray(reply.get('results')) && reply.has('total_results')) {
      return mapRows(
        reply.get('results').map((item) => {
          if (!(item instanceof Map)) return new Map([['value', item]]);
          const row = new Map();
          if (item.has('id')) row.set('id', item.get('id'));
          const attributes = item.get('extra_attributes');
          if (attributes instanceof Map) attributes.forEach((v, k) => row.set(k, v));
          item.forEach((v, k) => {
            if (k !== 'id' && k !== 'extra_attributes' && !(k === 'values' && Array.isArray(v) && !v.length)) row.set(k, v);
          });
          return row;
        }),
      );
    }
    return {
      names: ['field', 'value'],
      rows: Array.from(reply.entries()).map(([field, value]) => ({ field: Buffer.isBuffer(field) ? field : Buffer.from(String(field)), value })),
    };
  }

  const list = reply instanceof Set ? Array.from(reply) : reply;
  if (!Array.isArray(list)) return { names: ['value'], rows: [{ value: reply }] };

  // SCAN cursor [keys], SSCAN / HSCAN / ZSCAN cursor [items].
  if (['SCAN', 'SSCAN', 'HSCAN', 'ZSCAN'].includes(command) && list.length === 2 && isScalar(list[0]) && Array.isArray(list[1])) {
    const cursor = list[0];
    let names;
    let rows;
    if (command === 'SCAN') {
      names = ['key'];
      rows = list[1].map((key) => ({ key }));
    } else if (command === 'SSCAN') {
      names = ['member'];
      rows = list[1].map((member) => ({ member }));
    } else if (command === 'HSCAN') {
      const novalues = words.includes('NOVALUES');
      names = novalues ? ['field'] : ['field', 'value'];
      rows = novalues ? list[1].map((field) => ({ field })) : pairsOf(list[1]).map(([field, value]) => ({ field, value }));
    } else {
      names = ['member', 'score'];
      rows = pairsOf(list[1]).map(([member, score]) => ({ member, score }));
    }
    names.push('next_cursor');
    if (!rows.length) rows.push({});
    rows.forEach((row) => {
      row.next_cursor = cursor;
    });
    return { names, rows };
  }

  // XRANGE / XREVRANGE: [[id, [field, value, ...]], ...].
  if ((command === 'XRANGE' || command === 'XREVRANGE') && list.every((item) => Array.isArray(item) && item.length === 2 && Array.isArray(item[1]))) {
    return mapRows(list.map(([id, fields]) => new Map([['id', id], ...pairsOf(fields).map(([k, v]) => [textOf(k), v])])));
  }

  // FT.SEARCH over RESP2: [total, id, [field, value, ...], id, ...].
  if (command === 'FT.SEARCH' && list.length && isScalar(list[0])) {
    const nocontent = words.includes('NOCONTENT');
    const items = list.slice(1);
    const docs = nocontent ? items.map((id) => new Map([['id', id]])) : pairsOf(items).map(([id, fields]) => new Map([['id', id], ...(Array.isArray(fields) ? pairsOf(fields).map(([k, v]) => [textOf(k), v]) : [])]));
    return mapRows(docs);
  }

  // RedisTimeSeries samples: TS.RANGE / TS.REVRANGE pairs, TS.GET one pair.
  if ((command === 'TS.RANGE' || command === 'TS.REVRANGE') && list.every((item) => isPair(item))) {
    return { names: ['timestamp', 'value'], rows: list.map(([timestamp, value]) => ({ timestamp, value })) };
  }
  if (command === 'TS.GET' && list.length === 2 && list.every(isScalar)) {
    return { names: ['timestamp', 'value'], rows: [{ timestamp: list[0], value: list[1] }] };
  }

  const isZsetCommand = /^B?Z/.test(command);
  // Sorted-set scores: RESP3 pairs, or a flat RESP2 list.
  if (isZsetCommand && list.length && list.every((item) => isPair(item) && typeof item[1] === 'string')) {
    return { names: ['member', 'score'], rows: list.map(([member, score]) => ({ member, score })) };
  }
  if ((command === 'ZPOPMIN' || command === 'ZPOPMAX') && list.length === 2 && Buffer.isBuffer(list[0]) && typeof list[1] === 'string') {
    return { names: ['member', 'score'], rows: [{ member: list[0], score: list[1] }] };
  }
  if (isZsetCommand && (withScores || command === 'ZPOPMIN' || command === 'ZPOPMAX') && list.every(isScalar) && list.length % 2 === 0) {
    return { names: ['member', 'score'], rows: pairsOf(list).map(([member, score]) => ({ member, score: Buffer.isBuffer(score) ? score.toString('latin1') : score })) };
  }
  // Hash pairs: HRANDFIELD ... WITHVALUES (RESP3 pairs), and the flat RESP2
  // answers of HGETALL and CONFIG GET.
  if (/^H/.test(command) && list.length && list.every(isPair)) {
    return { names: ['field', 'value'], rows: list.map(([field, value]) => ({ field, value })) };
  }
  if (resp === 2 && list.every(isScalar) && list.length % 2 === 0 && (command === 'HGETALL' || (command === 'HRANDFIELD' && words.includes('WITHVALUES')) || (command === 'CONFIG' && words[0] === 'GET'))) {
    return { names: ['field', 'value'], rows: pairsOf(list).map(([field, value]) => ({ field, value })) };
  }

  // An array of maps (XINFO GROUPS, COMMAND DOCS ...): one row each.
  if (list.length && list.every((item) => item instanceof Map)) return mapRows(list);

  return { names: ['index', 'value'], rows: list.map((value, index) => ({ index, value })) };
};

// Maps as rows, with the union of their keys as columns.
function mapRows(maps) {
  const names = [];
  const seen = new Set();
  const rows = maps.map((map) => {
    const row = {};
    map.forEach((value, key) => {
      const name = Buffer.isBuffer(key) ? bytesToText(key) : String(key);
      if (!seen.has(name)) {
        seen.add(name);
        names.push(name);
      }
      row[name] = value;
    });
    return row;
  });
  return { names, rows };
}

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a SELECT with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// A Redis command is not SQL: the wrapper is taken off and the cap is
// applied to the reply's rows.

const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;

function studioPaging(sql) {
  if (typeof sql !== 'string') return { text: sql, cap: null };
  const match = ROW_CAP_WRAPPER.exec(sql);
  if (!match) return { text: sql, cap: null };
  return { text: match[1].replace(/[\s;]+$/, ''), cap: Number(match[2]) };
}

// ------------------------------------------------ the Data tree's SQL
// Studio writes SQL for the Data tree menu: SELECT * FROM db0.user LIMIT 100
// and SELECT COUNT(*) AS total_rows FROM db0.user. They are read here: the
// group's keys with their type, TTL and value (a hash's fields as columns).

const IDENT = '"(?:[^"]|"")*"|[^\\s.;"]+';
const SELECT_SQL = new RegExp(
  `^\\s*SELECT\\s+([\\s\\S]+?)\\s+FROM\\s+(?:(${IDENT})\\s*\\.\\s*)?(${IDENT})\\s*(?:LIMIT\\s+(\\d+))?\\s*;?\\s*$`,
  'i',
);
const unquote = (ident) => (ident && ident.startsWith('"') ? ident.slice(1, -1).replace(/""/g, '"') : ident);

const parseSelect = (text) => {
  const match = SELECT_SQL.exec(text);
  if (!match) return null;
  const [, list, schema, table, limit] = match;
  const count = /^COUNT\s*\(\s*\*\s*\)(\s+(AS\s+)?("[^"]*"|\w+))?$/i.exec(list.trim());
  let columns = null;
  if (!count && list.trim() !== '*') {
    columns = list.split(',').map((part) => unquote(part.trim()));
    if (columns.some((name) => !name || /[\s()]/.test(name))) return { error: true };
  }
  let database = null;
  if (schema) {
    const db = /^db(\d+)$/i.exec(unquote(schema));
    if (!db) return { error: true };
    database = Number(db[1]);
  }
  return {
    database,
    group: unquote(table),
    columns,
    count: Boolean(count),
    countName: count && count[3] ? unquote(count[3]) : 'total_rows',
    limit: limit === undefined ? null : Number(limit),
  };
};

// The keys of a group: SCAN MATCH <group>:* (or every key without a prefix),
// filtered by the connection's key pattern.
const groupOf = (key) => {
  const index = key.indexOf(':');
  return index > 0 ? key.slice(0, index) : NO_PREFIX;
};
const groupPattern = (group) => (group === NO_PREFIX ? '*' : `${globEscape(group)}:*`);

const scanKeys = async (client, { pattern, keep, limit, control, count = 1000 }) => {
  const keys = [];
  let cursor = '0';
  do {
    if (control && control.cancelled) throw cancelledError();
    // eslint-disable-next-line no-await-in-loop
    const [next, page] = await client.sendCommand(['SCAN', cursor, 'MATCH', pattern, 'COUNT', String(count)]);
    cursor = String(Buffer.isBuffer(next) ? next.toString() : next);
    for (const raw of page) {
      const key = raw.toString('utf8');
      if (!keep || keep(key)) {
        keys.push(raw);
        if (limit && keys.length >= limit) return keys;
      }
    }
  } while (cursor !== '0');
  return keys;
};

// Commands sent together (node-redis writes them in one go), in batches.
const pipelined = async (client, commands) => {
  const out = [];
  for (let i = 0; i < commands.length; i += PIPELINE_BATCH) {
    // eslint-disable-next-line no-await-in-loop
    const answers = await Promise.all(commands.slice(i, i + PIPELINE_BATCH).map((args) => client.sendCommand(args).catch((error) => error)));
    out.push(...answers);
  }
  return out;
};

// The value of a key for the Data tree's rows, read with a bounded command
// for its type.
const valueCommand = (type, key) => {
  switch (type) {
    case 'string':
      return ['GET', key];
    case 'hash':
      return ['HSCAN', key, '0', 'COUNT', '1000'];
    case 'list':
      return ['LRANGE', key, '0', '99'];
    case 'set':
      return ['SSCAN', key, '0', 'COUNT', '100'];
    case 'zset':
      return ['ZRANGE', key, '0', '99', 'WITHSCORES'];
    case 'stream':
      return ['XRANGE', key, '-', '+', 'COUNT', '100'];
    case 'ReJSON-RL':
      return ['JSON.GET', key];
    case 'TSDB-TYPE':
      return ['TS.GET', key];
    default:
      return null;
  }
};

const ttlValue = (answer) => {
  const value = typeof answer === 'string' ? Number(answer) : answer;
  return typeof value === 'number' && value >= 0 ? value : null;
};

const runSelect = async (client, select, conn, state) => {
  const keepPattern = globToRegExp(keyPatternOf(conn));
  const keep = (key) => keepPattern.test(key) && groupOf(key) === select.group;
  if (select.database !== null && select.database !== state.database) {
    await client.sendCommand(['SELECT', String(select.database)]);
    state.dirty = true;
    state.database = select.database;
  }
  if (select.count) {
    const keys = await scanKeys(client, { pattern: groupPattern(select.group), keep, control: state.control });
    return toTable([select.countName], [{ [select.countName]: keys.length }]);
  }
  const most = Math.min(select.limit === null ? MAX_ROWS : select.limit, state.cap || MAX_ROWS, MAX_ROWS);
  if (!most) return toTable(select.columns || ['key', 'type', 'ttl', 'value'], []);
  const keys = await scanKeys(client, { pattern: groupPattern(select.group), keep, limit: most, control: state.control });
  const facts = await pipelined(client, keys.flatMap((key) => [['TYPE', key], ['TTL', key]]));
  const types = keys.map((_key, index) => (facts[index * 2] instanceof Error ? 'none' : textOf(facts[index * 2])));
  const values = await pipelined(
    client,
    keys.map((key, index) => valueCommand(types[index], key)).filter(Boolean),
  );
  const names = ['key', 'type', 'ttl'];
  const fieldNames = [];
  let hasValue = false;
  let next = 0;
  const rows = keys.map((key, index) => {
    const type = types[index];
    const row = { key, type: Buffer.from(type), ttl: ttlValue(facts[index * 2 + 1]) };
    if (!valueCommand(type, key)) return row;
    const answer = values[next];
    next += 1;
    if (answer instanceof Error) {
      row.value = answer;
      hasValue = true;
    } else if (type === 'hash') {
      pairsOf(Array.isArray(answer) ? answer[1] || [] : []).forEach(([field, value]) => {
        const name = textOf(field);
        if (!fieldNames.includes(name)) fieldNames.push(name);
        row[`\u0000${name}`] = value;
      });
    } else {
      hasValue = true;
      if (type === 'set') row.value = Array.isArray(answer) ? answer[1] : answer;
      else if (type === 'zset') {
        const list = Array.isArray(answer) ? answer : [];
        const pairs = list.every((item) => Array.isArray(item)) ? list : pairsOf(list);
        row.value = new Map(pairs.map(([member, score]) => [textOf(member), score]));
      }
      else if (type === 'stream') row.value = shapeReply(answer, ['XRANGE']).rows.map((item) => new Map(Object.entries(item)));
      else row.value = answer;
    }
    return row;
  });
  if (hasValue) names.push('value');
  // Hash fields are columns; a field named like a fixed column keeps a
  // "field." prefix.
  const fieldColumn = (name) => (names.includes(name) ? `field.${name}` : name);
  const allNames = [...names, ...fieldNames.map(fieldColumn)];
  const fullRows = rows.map((row) => {
    const out = {};
    names.forEach((name) => {
      out[name] = row[name] === undefined ? null : row[name];
    });
    fieldNames.forEach((name) => {
      const value = row[`\u0000${name}`];
      out[fieldColumn(name)] = value === undefined ? null : value;
    });
    return out;
  });
  if (!select.columns) return toTable(allNames, fullRows);
  return toTable(select.columns, fullRows.map((row) => Object.fromEntries(select.columns.map((name) => [name, row[name] === undefined ? null : row[name]]))));
};

// ------------------------------------------------------------ statements

// Why a command is refused, or null.
const refusal = (args) => {
  const command = upper(args[0]);
  if (REFUSED[command]) return REFUSED[command];
  if (command === 'CLIENT' && REFUSED_CLIENT[upper(args[1])]) return REFUSED_CLIENT[upper(args[1])];
  return null;
};

const runCommand = async (client, command, state) => {
  const name = upper(command.args[0]);
  state.current = name;
  if (DIRTY.has(name)) state.dirty = true;
  if (name === 'SELECT' && command.args[1] !== undefined) state.database = Number(command.args[1].toString());
  const reply = await client.sendCommand(command.args);
  state.current = null;
  const { names, rows } = shapeReply(reply, command.args, client.resp);
  const most = Math.min(state.cap || MAX_ROWS, MAX_ROWS);
  return toTable(names, rows.slice(0, most));
};

const messageOf = (error, conn) => {
  if (!error) return 'Unknown error';
  if (error instanceof CliSyntaxError) return error.message;
  const text = error.message || String(error);
  const code = error.code || (error.cause && error.cause.code) || '';
  const all = `${text} ${code} ${(error.cause && error.cause.message) || ''}`;
  if (/WRONGPASS|invalid username-password|invalid password/i.test(all)) return `Redis refused the sign-in: ${text}`;
  if (/NOAUTH/i.test(all)) return `Redis needs a password (and a user name, for an ACL user): ${text}`;
  if (/NOPERM/i.test(all)) return `The user has no permission for this: ${text}`;
  if (/ENOTFOUND|EAI_AGAIN/.test(all)) return `The host was not found: ${endpointOf(conn || {}).host} (${text})`;
  if (/ECONNREFUSED/.test(all)) return `Nothing answers at ${targetText(conn || {})}. Is Redis running, and is this its port (6379 by default)?`;
  if (/self[- ]signed|unable to verify|certificate|DEPTH_ZERO|UNABLE_TO_GET_ISSUER/i.test(all)) {
    return `The server's TLS certificate was not accepted (${text}). For a self-signed certificate, turn on "Skip certificate check".`;
  }
  if (/ConnectionTimeout|timed? ?out|ETIMEDOUT/i.test(`${error.name} ${all}`)) return `Redis at ${targetText(conn || {})} did not answer in time (${text})`;
  if (/Socket closed unexpectedly|ECONNRESET/i.test(all)) {
    return `The connection to ${targetText(conn || {})} was closed (${text}). If the server expects TLS (rediss://, Redis Cloud, ElastiCache with encryption in transit), turn on TLS.`;
  }
  return text;
};

// ----------------------------------------------------- what Studio calls

const validate = async (conn) => {
  const uri = uriOf(conn);
  if (uri) {
    if (!URI_SCHEME.test(uri) || !parseUri(uri) || !parseUri(uri).host) {
      throw new Error('The connection string must start with redis:// or rediss:// and name a host');
    }
  } else {
    const host = trimmed(conn.host);
    if (!host) throw new Error('Host is required (or a connection string)');
    if (/^[a-z]+:\/\//i.test(host) || host.includes('/')) {
      throw new Error('Enter a host name only, without a scheme or a path, or put a full redis:// string under Connection string');
    }
    if (conn.port !== undefined && conn.port !== '' && conn.port !== null) {
      const port = Number(conn.port);
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Port must be a number between 1 and 65535');
    }
  }
  const db = databaseOf(conn);
  if (!Number.isInteger(db) || db < 0) throw new Error('Database must be a number: 0 to 15 on a default server');
  if (trimmed(conn.username) && !loginOf(conn).password) throw new Error('A user name needs a password (for an ACL user with nopass, type any password)');
  if (conn.sampleLimit !== undefined && conn.sampleLimit !== '' && conn.sampleLimit !== null) {
    const limit = Number(conn.sampleLimit);
    if (!Number.isInteger(limit) || limit < 1) throw new Error('Keys sampled must be a whole number above 0');
  }
};

// Connects afresh, so new settings are really tried.
const test = async (conn) => {
  await validate(conn);
  let client = null;
  try {
    client = await connectClient(conn);
    const answer = await client.sendCommand(['PING']);
    return textOf(answer) === 'PONG';
  } catch (error) {
    throw new Error(messageOf(error, conn));
  } finally {
    if (client) destroyClient(client);
  }
};

// Stop from a second connection: CLIENT KILL ID ends a blocked command
// (BLPOP ...) on the server even behind a proxy, and SCRIPT KILL /
// FUNCTION KILL end a running script (Redis takes those while a script
// runs). Best effort: a user without the rights, or a script that already
// wrote, finishes on its own.
const killOnServer = async (conn, { serverId, current }) => {
  if (!serverId && !SCRIPT_COMMANDS.has(current) && !FUNCTION_COMMANDS.has(current)) return;
  let killer = null;
  try {
    killer = await connectClient(conn, { database: 0, name: '' });
    const tasks = [];
    if (SCRIPT_COMMANDS.has(current)) tasks.push(killer.sendCommand(['SCRIPT', 'KILL']).catch(() => {}));
    if (FUNCTION_COMMANDS.has(current)) tasks.push(killer.sendCommand(['FUNCTION', 'KILL']).catch(() => {}));
    if (serverId) tasks.push(killer.sendCommand(['CLIENT', 'KILL', 'ID', serverId]).catch(() => {}));
    await Promise.all(tasks);
  } catch {
    // best effort
  } finally {
    if (killer) destroyClient(killer);
  }
};

const query = async (conn, studioSql, ctx) => {
  const { text, cap } = studioPaging(studioSql);
  let commands = [];
  let select = null;
  // SQL from the Data tree menu; Redis's own SELECT <db> has no FROM.
  if (/^\s*SELECT\s/i.test(String(text || '')) && /\sFROM\s/i.test(String(text))) {
    select = parseSelect(String(text));
    if (!select || select.error) {
      return {
        success: false,
        error:
          'Redis does not run SQL. Type Redis commands, one per line (GET user:1, HGETALL user:1, SCAN 0 MATCH user:* COUNT 100). ' +
          'Of SQL, only the Data tree\'s SELECT * FROM db<N>.<group> LIMIT n and SELECT COUNT(*) FROM db<N>.<group> are read.',
      };
    }
  } else {
    try {
      commands = parseScript(text);
    } catch (error) {
      return { success: false, error: messageOf(error, conn) };
    }
    for (const command of commands) {
      const why = refusal(command.args);
      if (why) {
        return {
          success: false,
          error: `Line ${command.line}: ${upper(command.args[0])} is not run from Studio: ${why}. Run it in redis-cli if you mean it.`,
        };
      }
    }
    if (!commands.length) return { success: true, data: [], fields: [], rowCount: 0 };
  }
  const control = { cancelled: false };
  const state = { cap, dirty: false, current: null, database: databaseOf(conn), control };
  // Stop answers at once; the connection is closed and the command ended
  // on the server.
  let stop;
  const stopped = new Promise((_resolve, reject) => {
    stop = () => reject(cancelledError());
  });
  stopped.catch(() => {});
  let client = null;
  if (ctx && ctx.onCancelable) {
    ctx.onCancelable(async () => {
      if (control.cancelled) return;
      control.cancelled = true;
      stop();
      if (client) {
        const facts = { serverId: client.serverId, current: state.current };
        destroyClient(client);
        await killOnServer(conn, facts);
      }
    });
  }
  let line = null;
  try {
    const taking = takeClient(conn);
    // A connection that opens after Stop is closed at once.
    taking.then((opened) => control.cancelled && destroyClient(opened), () => {});
    client = await Promise.race([taking, stopped]);
    if (control.cancelled) throw cancelledError();
    if (select) return await Promise.race([runSelect(client, select, conn, state), stopped]);
    let result = null;
    for (const command of commands) {
      if (control.cancelled) throw cancelledError();
      line = commands.length > 1 ? command.line : null;
      // eslint-disable-next-line no-await-in-loop
      result = await Promise.race([runCommand(client, command, state), stopped]);
    }
    return result;
  } catch (error) {
    if (control.cancelled || (error && error.cancelled)) return { success: false, error: 'Query cancelled' };
    const message = messageOf(error, conn);
    return { success: false, error: line ? `Line ${line}: ${message}` : message };
  } finally {
    if (client && !control.cancelled) {
      if (state.dirty) destroyClient(client);
      else giveBack(conn, client);
    }
  }
};

// The databases with keys (INFO keyspace), and how many the server has
// (CONFIG GET databases; 16 when it may not be read).
const keyspaceOf = async (client) => {
  const info = textOf(await client.sendCommand(['INFO', 'keyspace']));
  const counts = new Map();
  info.split(/\r?\n/).forEach((line) => {
    const match = /^db(\d+):keys=(\d+)/.exec(line);
    if (match) counts.set(Number(match[1]), Number(match[2]));
  });
  let total = 16;
  try {
    const answer = await client.sendCommand(['CONFIG', 'GET', 'databases']);
    const value = answer instanceof Map ? answer.get('databases') : Array.isArray(answer) ? answer[1] : null;
    if (value !== null && value !== undefined && Number(textOf(value)) > 0) total = Number(textOf(value));
  } catch {
    // CONFIG is often off on managed services.
  }
  return { counts, total };
};

const column = (name, typeName, position, { key = false, nullable = true } = {}) => ({
  name,
  typeName,
  ordinalPosition: position,
  primaryKeySequenceId: key ? 1 : 0,
  columnDisplaySize: 0,
  scale: 0,
  precision: 0,
  columnProperties: [],
  autoincrement: false,
  primaryKey: key,
  nullable: !key && nullable,
  foreignKeys: [],
});

// One database's key groups as tables, from a bounded SCAN.
const describeDatabase = async (client, conn, db, budget, deadline) => {
  const keepPattern = globToRegExp(keyPatternOf(conn));
  const groups = new Map();
  let seen = 0;
  let cursor = '0';
  do {
    // eslint-disable-next-line no-await-in-loop
    const [next, page] = await client.sendCommand(['SCAN', cursor, 'MATCH', keyPatternOf(conn), 'COUNT', '1000']);
    cursor = textOf(next);
    for (const raw of page) {
      const key = raw.toString('utf8');
      if (keepPattern.test(key)) {
        const group = groupOf(key);
        if (!groups.has(group)) groups.set(group, { keys: [], count: 0 });
        const entry = groups.get(group);
        entry.count += 1;
        if (entry.keys.length < TYPED_PER_GROUP) entry.keys.push(raw);
        seen += 1;
      }
    }
  } while (cursor !== '0' && seen < budget && Date.now() < deadline);

  const all = Array.from(groups.entries());
  const sampled = all.flatMap(([, entry]) => entry.keys);
  const facts = await pipelined(client, sampled.flatMap((key) => [['TYPE', key], ['TTL', key]]));
  let index = 0;
  all.forEach(([, entry]) => {
    entry.types = {};
    entry.ttl = false;
    entry.hashes = [];
    entry.keys.forEach((key) => {
      const type = textOf(facts[index * 2]);
      const ttl = ttlValue(facts[index * 2 + 1]);
      index += 1;
      entry.types[type] = (entry.types[type] || 0) + 1;
      if (ttl !== null) entry.ttl = true;
      if (type === 'hash' && entry.hashes.length < HASHES_PER_GROUP) entry.hashes.push(key);
    });
  });
  const hashKeys = all.flatMap(([, entry]) => entry.hashes);
  const pages = Date.now() < deadline ? await pipelined(client, hashKeys.map((key) => ['HSCAN', key, '0', 'COUNT', '100'])) : [];
  let page = 0;
  return all.map(([group, entry]) => {
    const fields = [];
    entry.hashes.forEach(() => {
      const answer = pages[page];
      page += 1;
      if (!Array.isArray(answer)) return;
      pairsOf(answer[1] || []).forEach(([field]) => {
        const name = textOf(field);
        if (fields.length < FIELDS_PER_GROUP && !fields.includes(name)) fields.push(name);
      });
    });
    const types = { ...entry.types };
    const valueTypes = { ...types };
    delete valueTypes.hash;
    const columns = [
      column('key', 'string', 1, { key: true }),
      column('type', commonType(types), 2, { nullable: false }),
      column('ttl', 'integer', 3, { nullable: true }),
    ];
    const fixed = ['key', 'type', 'ttl'];
    if (Object.keys(valueTypes).length) {
      columns.push(column('value', commonType(valueTypes), columns.length + 1));
      fixed.push('value');
    }
    fields.forEach((name) => columns.push(column(fixed.includes(name) ? `field.${name}` : name, 'string', columns.length + 1)));
    return { name: group, type: 'TABLE', schema: `db${db}`, columns, keyCount: entry.count };
  });
};

// The Data tree: in each database with keys (the connection's own first),
// keys grouped by their prefix up to the first ':' as tables, from a SCAN of
// at most `sampleLimit` keys in all (10,000 by default) and 20 seconds;
// columns key, type, ttl, value, and the fields of sampled hashes.
const extractSchema = async (conn) => {
  let client = null;
  try {
    client = await connectClient(conn);
    const own = databaseOf(conn);
    let databases = [own];
    try {
      const { counts } = await keyspaceOf(client);
      databases = [own, ...Array.from(counts.keys()).filter((db) => db !== own).sort((a, b) => a - b)];
    } catch {
      // INFO may be off: the connection's own database.
    }
    const deadline = Date.now() + SCHEMA_TIME_BUDGET_MS;
    let budget = sampleLimitOf(conn);
    const tables = [];
    let current = own;
    for (const db of databases) {
      if (budget <= 0 || Date.now() >= deadline) break;
      if (db !== current) {
        // eslint-disable-next-line no-await-in-loop
        await client.sendCommand(['SELECT', String(db)]);
        current = db;
      }
      // eslint-disable-next-line no-await-in-loop
      const found = await describeDatabase(client, conn, db, budget, deadline);
      budget -= found.reduce((sum, table) => sum + table.keyCount, 0);
      tables.push(...found);
    }
    return {
      tables: tables
        .map(({ keyCount, ...table }) => table)
        .sort((a, b) => Number(a.schema.slice(2)) - Number(b.schema.slice(2)) || a.name.localeCompare(b.name)),
    };
  } catch (error) {
    throw new Error(messageOf(error, conn));
  } finally {
    if (client) destroyClient(client);
  }
};

// The databases, for the form's picker: every index the server has, with
// its key count.
const listDatabases = async (conn) => {
  await validate(conn);
  let client = null;
  try {
    client = await connectClient(conn, { database: 0 });
    const { counts, total } = await keyspaceOf(client);
    return Array.from({ length: Math.min(total, 256) }, (_v, db) => ({
      value: String(db),
      name: String(db),
      label: `db${db}${counts.has(db) ? ` (${counts.get(db)} keys)` : ' (empty)'}`,
      keys: counts.get(db) || 0,
    }));
  } catch (error) {
    throw new Error(messageOf(error, conn));
  } finally {
    if (client) destroyClient(client);
  }
};

const sameTarget = (a, b) => {
  const x = endpointOf(a);
  const y = endpointOf(b);
  return x.host.toLowerCase() === y.host.toLowerCase() && x.port === y.port && databaseOf(a) === databaseOf(b);
};

const nameHint = (conn) => {
  const { host } = endpointOf(conn);
  const db = databaseOf(conn);
  return db ? `${host}-db${db}` : host || conn.name;
};

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to Redis (or a Redis-compatible server such as Valkey); queries are NOT SQL. ' +
  'Write Redis commands exactly as in redis-cli, one command per line; the last one\'s result is shown. ' +
  'Arguments are separated by spaces; quote an argument with spaces in double quotes ("a b", with \\n, \\" and \\xHH escapes) or single quotes. ' +
  'Find keys with SCAN 0 MATCH <prefix>:* COUNT 100 (never KEYS * on a big database), see a key\'s kind with TYPE key and its expiry with TTL key. ' +
  'Read strings with GET / MGET, hashes with HGETALL / HGET / HMGET, lists with LRANGE key 0 99, sets with SMEMBERS or SSCAN, ' +
  'sorted sets with ZRANGE key 0 9 WITHSCORES or ZRANGE key +inf -inf BYSCORE REV LIMIT 0 10 WITHSCORES, streams with XRANGE key - + COUNT 100, ' +
  'JSON documents with JSON.GET key $ (RedisJSON), and indexes with FT.SEARCH idx "@field:value" LIMIT 0 10 (Redis Query Engine). ' +
  'Count with DBSIZE, HLEN, LLEN, SCARD, ZCARD, XLEN. INFO <section> describes the server. ' +
  'Results: a single value is one row (value); a list is rows (index, value); a hash or map is rows (field, value); scores are rows (member, score); ' +
  'SCAN pages are rows (key, next_cursor); stream entries are rows (id, fields...); nested replies are JSON text. ' +
  'The Data tree shows keys grouped by their prefix before the first ":" as tables of schema db<N> (columns key, type, ttl, value and sampled hash fields). ' +
  'FLUSHALL, FLUSHDB, SHUTDOWN, DEBUG, MONITOR, SUBSCRIBE and other never-ending commands are refused.';

exports.activate = (api) => {
  // From here on Studio can save, test and query Redis connections and show
  // their keys. Redis has no dbt adapter and no Rosetta support, so there
  // is no dbt profile and no JDBC URL. Removed again when the extension is
  // disabled.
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
      closeAll();
    },
    integrations: {},
  });
  // The form's database picker. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('redis:list-databases', async (_event, conn) => {
    try {
      return { ok: true, items: await listDatabases(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('Redis connections are available');
};

exports.deactivate = () => closeAll();

// For the extension's own tests.
exports.internals = {
  descriptor,
  validate,
  test,
  query,
  extractSchema,
  listDatabases,
  shapeReply,
  studioPaging,
  parseSelect,
  parseUri,
  clientOptions,
  bytesToText,
  numberValue,
  plain,
  toCell,
  toTable,
  refusal,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  hooks,
  idle,
  resp2Targets,
  closeAll,
  TYPE_MAPPING,
  NO_PREFIX,
};
