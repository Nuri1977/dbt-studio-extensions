// Main-process half of the Apache Cassandra extension: how Studio reaches a
// Cassandra cluster (or ScyllaDB, DataStax Enterprise and Astra over the
// same native protocol).
//
// Queries are CQL, sent with the DataStax Node.js driver (cassandra-driver),
// bundled in vendor/cassandra-driver.js so the extension installs without
// npm install. Rows are read a page at a time.
//
// A saved connection looks like:
//   { type: 'cassandra', name, host, port, localDataCenter, keyspace,
//     authType, username, password, ssl, trustServerCertificate,
//     consistency, keyspaceFilter }
//
// host may name several contact points: "node1, node2". authType is one of:
//   none       no sign-in (AllowAllAuthenticator, the default)
//   password   user name and password (PasswordAuthenticator)
//
// There is no maintained dbt adapter for Cassandra, so the extension offers
// no dbt profile: connections, the SQL editor, notebooks and the Data tree.

const driver = require('./vendor/cassandra-driver.js');

const { types } = driver;
const AUTH_TYPES = ['none', 'password'];
const CONSISTENCIES = ['ONE', 'LOCAL_ONE', 'LOCAL_QUORUM', 'QUORUM', 'EACH_QUORUM', 'ALL'];
// The driver's names for them.
const CONSISTENCY_KEYS = {
  ONE: 'one',
  LOCAL_ONE: 'localOne',
  LOCAL_QUORUM: 'localQuorum',
  QUORUM: 'quorum',
  EACH_QUORUM: 'eachQuorum',
  ALL: 'all',
};
const DEFAULT_PORT = 9042;
const DEFAULT_DATA_CENTER = 'datacenter1';
const PAGE_ROWS = 1000;
const MAX_ROWS = 10000;
const SYSTEM_KEYSPACES = [
  'system',
  'system_auth',
  'system_schema',
  'system_distributed',
  'system_traces',
  'system_virtual_schema',
  'system_views',
  'dse_system',
  'dse_security',
  'dse_leases',
  'dse_insights',
  'dse_insights_local',
  'dse_perf',
  'dse_system_local',
  'solr_admin',
];

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'cassandra',
  displayName: 'Apache Cassandra',
  aliases: ['apache-cassandra', 'cql'],
  // No maintained dbt adapter exists for Cassandra.
  capabilities: { dbt: false },
  // CQL quotes names with "double" quotes and folds unquoted names to lower
  // case.
  sql: { rules: { quote: 'double', folding: 'lower', limit: 'limit' } },
  lineageDialect: 'cassandra',
};

const trimmed = (value) => (value == null ? '' : String(value).trim());
const authOf = (conn) => (AUTH_TYPES.includes(conn.authType) ? conn.authType : 'none');
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const hostsOf = (conn) =>
  trimmed(conn.host)
    .split(/[,\s]+/)
    .map((part) => part.trim())
    .filter(Boolean);
const dataCenterOf = (conn) => trimmed(conn.localDataCenter) || DEFAULT_DATA_CENTER;
const consistencyOf = (conn) => (CONSISTENCIES.includes(conn.consistency) ? conn.consistency : 'LOCAL_ONE');
const keyspaceFilterOf = (conn) =>
  trimmed(conn.keyspaceFilter)
    .split(/[,\n]/)
    .map((part) => part.trim())
    .filter(Boolean);

// ------------------------------------------------------------- Rosetta

// The Cassandra JDBC wrapper (Maven com.ing.data:cassandra-jdbc-wrapper)
// over the DataStax Java driver. The user name and password are not in the
// URL: Studio writes them to main.conf as `${db-user-<name>}` and
// `${db-password-<name>}`.
const rosettaSupport = {
  toJdbcUrl: (conn) => {
    const hosts = hostsOf(conn);
    const params = [`localdatacenter=${encodeURIComponent(dataCenterOf(conn))}`];
    if (conn.ssl) params.push('enablessl=true');
    return `jdbc:cassandra://${hosts.map((host) => `${host}:${portOf(conn)}`).join('--')}/${trimmed(conn.keyspace)}?${params.join('&')}`;
  },
};

// ------------------------------------------------------------ the client

// Kept by tests to stand in for the driver.
const hooks = {
  makeClient: (options) => new driver.Client(options),
};

const clientOptions = (conn) => {
  const options = {
    contactPoints: hostsOf(conn),
    protocolOptions: { port: portOf(conn) },
    localDataCenter: dataCenterOf(conn),
    socketOptions: { connectTimeout: 10000, readTimeout: 60000 },
    queryOptions: { consistency: types.consistencies[CONSISTENCY_KEYS[consistencyOf(conn)]] },
  };
  if (trimmed(conn.keyspace)) options.keyspace = trimmed(conn.keyspace);
  if (authOf(conn) === 'password') {
    options.credentials = { username: trimmed(conn.username), password: conn.password == null ? '' : String(conn.password) };
  }
  if (conn.ssl) options.sslOptions = { rejectUnauthorized: !conn.trustServerCertificate };
  return options;
};

// One driver client (with its pool of connections) per target and login,
// for this Studio session.
const clients = new Map();
const clientKey = (conn) =>
  JSON.stringify([
    hostsOf(conn).map((host) => host.toLowerCase()),
    portOf(conn),
    dataCenterOf(conn),
    trimmed(conn.keyspace),
    authOf(conn),
    trimmed(conn.username),
    conn.password || '',
    Boolean(conn.ssl),
    Boolean(conn.trustServerCertificate),
    consistencyOf(conn),
  ]);

const clientFor = async (conn, fresh) => {
  const key = clientKey(conn);
  if (!fresh && clients.has(key)) return clients.get(key);
  const client = hooks.makeClient(clientOptions(conn));
  try {
    await client.connect();
  } catch (error) {
    client.shutdown().catch(() => {});
    throw error;
  }
  if (!fresh) clients.set(key, client);
  return client;
};

const closeAll = async () => {
  const all = Array.from(clients.values());
  clients.clear();
  await Promise.all(all.map((client) => client.shutdown().catch(() => {})));
};

const cancelledError = () => Object.assign(new Error('Query cancelled'), { cancelled: true });

// --------------------------------------------------------------- values

const TYPE_NAMES = Object.fromEntries(
  Object.entries(types.dataTypes)
    .filter(([, code]) => typeof code === 'number')
    .map(([name, code]) => [code, name]),
);

// text, list<text>, map<text, int>, frozen UDT names.
const typeName = (type) => {
  if (!type) return '';
  const name = TYPE_NAMES[type.code] || 'custom';
  const { info } = type;
  if ((name === 'list' || name === 'set') && info) return `${name}<${typeName(info)}>`;
  if (name === 'map' && Array.isArray(info)) return `map<${typeName(info[0])}, ${typeName(info[1])}>`;
  if (name === 'tuple' && Array.isArray(info)) return `tuple<${info.map(typeName).join(', ')}>`;
  if (name === 'udt' && info && info.name) return info.name;
  if (name === 'custom' && typeof info === 'string') return info.replace(/^org\.apache\.cassandra\.db\.marshal\./, '');
  if (name === 'varchar') return 'text';
  return name;
};

// A driver value as plain JSON-able data: bigint as a number when it is
// exact in JavaScript and as text when not, varint and decimal as text,
// dates, times, UUIDs and addresses as text, blobs as 0x hex.
const plain = (value) => {
  if (value === null || value === undefined) return null;
  if (value instanceof types.Long) {
    const number = value.toNumber();
    return Number.isSafeInteger(number) ? number : value.toString();
  }
  if (value instanceof types.Integer || value instanceof types.BigDecimal) return value.toString();
  if (
    value instanceof types.LocalDate ||
    value instanceof types.LocalTime ||
    value instanceof types.Uuid ||
    value instanceof types.InetAddress ||
    value instanceof types.Duration
  ) {
    return value.toString();
  }
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? String(value) : value.toISOString();
  if (Buffer.isBuffer(value)) return `0x${value.toString('hex').toUpperCase()}`;
  if (value instanceof types.Tuple) return value.values().map(plain);
  if (value instanceof Map) return Object.fromEntries(Array.from(value.entries()).map(([k, v]) => [String(plain(k)), plain(v)]));
  if (value instanceof Set) return Array.from(value).map(plain);
  if (Array.isArray(value)) return value.map(plain);
  if (typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)]));
  return value;
};

// A value as the result grid can show it: collections, tuples and UDTs as
// JSON text.
const toCell = (value) => {
  const result = plain(value);
  return result !== null && typeof result === 'object' ? JSON.stringify(result) : result;
};

// ------------------------------------------------------------ statements

// Splits a script into statements at semicolons outside strings, quoted
// names, $$ blocks and comments. CQL runs one statement per request.
const splitStatements = (sql) => {
  const text = String(sql || '');
  const statements = [];
  let start = 0;
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if ((c === '-' && text[i + 1] === '-') || (c === '/' && text[i + 1] === '/')) {
      const end = text.indexOf('\n', i);
      i = end < 0 ? text.length : end;
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 2;
    } else if (c === '$' && text[i + 1] === '$') {
      const end = text.indexOf('$$', i + 2);
      i = end < 0 ? text.length : end + 2;
    } else if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < text.length) {
        if (text[j] === c) {
          if (text[j + 1] === c) {
            j += 2;
            continue;
          }
          break;
        }
        j += 1;
      }
      i = j + 1;
    } else if (c === ';') {
      statements.push(text.slice(start, i));
      i += 1;
      start = i;
    } else {
      i += 1;
    }
  }
  statements.push(text.slice(start));
  const hasCode = (piece) =>
    piece
      .replace(/(--|\/\/)[^\n]*/g, '')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .trim().length > 0;
  return statements.map((piece) => piece.trim()).filter(hasCode);
};

// The words of `sql` outside parentheses, strings and comments, upper case.
function topLevelWords(sql) {
  const words = [];
  let depth = 0;
  let i = 0;
  while (i < sql.length) {
    const c = sql[i];
    if ((c === '-' && sql[i + 1] === '-') || (c === '/' && sql[i + 1] === '/')) {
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
    } else if (c === '(' || c === '[' || c === '{') {
      depth += 1;
      i += 1;
    } else if (c === ')' || c === ']' || c === '}') {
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

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a SELECT with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// CQL has no subqueries, so the cap is put on the query itself: LIMIT n
// before a closing ALLOW FILTERING. A query that limits its rows already
// (PER PARTITION LIMIT does not count), or is not a SELECT, is sent as it is.

const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;

function studioPaging(sql) {
  if (typeof sql !== 'string') return sql;
  const cap = ROW_CAP_WRAPPER.exec(sql);
  if (!cap) return sql;
  const body = cap[1].replace(/[\s;]+$/, '');
  const n = cap[2];
  const words = topLevelWords(body);
  if (words[0] !== 'SELECT') return body;
  const ownLimit = words.some((word, index) => word === 'LIMIT' && words[index - 1] !== 'PARTITION');
  if (ownLimit) return body;
  const allow = /\s+ALLOW\s+FILTERING\s*$/i.exec(body);
  if (allow) return `${body.slice(0, allow.index)}\nLIMIT ${n}${allow[0]}`;
  // A trailing line comment would swallow the LIMIT, hence the new line.
  return `${body}\nLIMIT ${n}`;
}

// Runs one statement and reads its rows a page at a time, up to MAX_ROWS:
// { columns: [{ name, type }], rows }.
const runStatement = async (client, cql, control = {}) => {
  const rows = [];
  let columns = null;
  let pageState;
  for (;;) {
    if (control.cancelled) throw cancelledError();
    // eslint-disable-next-line no-await-in-loop
    const result = await client.execute(cql, [], {
      prepare: false,
      fetchSize: Math.min(PAGE_ROWS, MAX_ROWS - rows.length),
      pageState,
    });
    if (control.cancelled) throw cancelledError();
    if (!columns) columns = (result.columns || []).map((column) => ({ name: column.name, type: column.type }));
    rows.push(...(result.rows || []));
    pageState = result.pageState;
    if (!pageState || rows.length >= MAX_ROWS) break;
  }
  return { columns: columns || [], rows };
};

const uniqueNames = (names) => {
  const seen = new Map();
  return names.map((raw, index) => {
    const base = raw || `column${index + 1}`;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
};

const messageOf = (error, conn) => {
  if (!error) return 'Unknown error';
  const inner = error.innerErrors ? Object.values(error.innerErrors) : [];
  if (inner.length && inner.every((item) => item && /ECONNREFUSED/.test(item.message || item.code || ''))) {
    return `Nothing answers at ${hostsOf(conn || {}).join(', ')}:${portOf(conn || {})}. Is Cassandra running, and is this its native transport port (9042)?`;
  }
  if (inner.length && inner.some((item) => item && item.name === 'AuthenticationError')) {
    const auth = inner.find((item) => item && item.name === 'AuthenticationError');
    return `Cassandra refused the sign-in: ${auth.message}`;
  }
  if (inner.length && inner.some((item) => item && /ENOTFOUND/.test(item.message || ''))) {
    return `The host was not found: ${hostsOf(conn || {}).join(', ')}`;
  }
  if (inner.length && inner[0] && inner[0].message) return inner[0].message;
  return error.message || String(error);
};

// ----------------------------------------------------- what Studio calls

const validate = async (conn) => {
  const hosts = hostsOf(conn);
  if (!hosts.length) throw new Error('Host is required');
  if (hosts.some((host) => /^[a-z]+:\/\//i.test(host) || host.includes('/'))) {
    throw new Error('Enter host names only, without a scheme or a path');
  }
  if (conn.port !== undefined && conn.port !== '' && conn.port !== null) {
    const port = Number(conn.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Port must be a number between 1 and 65535');
  }
  if (authOf(conn) === 'password') {
    if (!trimmed(conn.username)) throw new Error('User is required');
    if (!conn.password) throw new Error('Password is required');
  }
};

// Connects afresh, so new settings are really tried.
const test = async (conn) => {
  await validate(conn);
  let client = null;
  try {
    client = await clientFor(conn, true);
    const result = await client.execute('SELECT release_version FROM system.local', [], { prepare: false });
    return Boolean(result.rows && result.rows.length);
  } catch (error) {
    throw new Error(messageOf(error, conn));
  } finally {
    if (client) client.shutdown().catch(() => {});
  }
};

const query = async (conn, studioSql, ctx) => {
  const statements = splitStatements(studioPaging(studioSql));
  if (!statements.length) return { success: true, data: [], fields: [], rowCount: 0 };
  const control = { cancelled: false };
  // Cassandra cannot stop a request on the server: Stop stops reading pages
  // and answers at once.
  let stop;
  const stopped = new Promise((_resolve, reject) => {
    stop = () => reject(cancelledError());
  });
  stopped.catch(() => {});
  if (ctx && ctx.onCancelable) {
    ctx.onCancelable(async () => {
      control.cancelled = true;
      stop();
    });
  }
  try {
    const client = await Promise.race([clientFor(conn, false), stopped]);
    let result = null;
    for (const statement of statements) {
      if (control.cancelled) throw cancelledError();
      // eslint-disable-next-line no-await-in-loop
      result = await Promise.race([runStatement(client, statement, control), stopped]);
    }
    const names = uniqueNames(result.columns.map((column) => column.name));
    const data = result.rows.map((row) =>
      Object.fromEntries(names.map((name, index) => [name, toCell(row[result.columns[index].name])])),
    );
    return {
      success: true,
      data,
      fields: names.map((name, index) => ({ name, type: -1, dataTypeName: typeName(result.columns[index].type) })),
      rowCount: data.length,
    };
  } catch (error) {
    return {
      success: false,
      error: control.cancelled || (error && error.cancelled) ? 'Query cancelled' : messageOf(error, conn),
    };
  }
};

const keyspacesShown = (conn, names) => {
  const only = keyspaceFilterOf(conn);
  return names.filter((name) => (only.length ? only.includes(name) : !SYSTEM_KEYSPACES.includes(name)));
};

const readAll = async (client, cql) => (await runStatement(client, cql)).rows;

// The tables and materialized views of each keyspace, with their columns
// in Cassandra's own order: partition key, clustering columns, then the
// rest. Key columns are marked as the primary key.
const extractSchema = async (conn) => {
  try {
    const client = await clientFor(conn, false);
    const tableRows = await readAll(client, 'SELECT keyspace_name, table_name FROM system_schema.tables');
    const viewRows = await readAll(client, 'SELECT keyspace_name, view_name FROM system_schema.views');
    const columnRows = await readAll(
      client,
      'SELECT keyspace_name, table_name, column_name, kind, position, type, clustering_order FROM system_schema.columns',
    );
    const shown = new Set(keyspacesShown(conn, Array.from(new Set(tableRows.concat(viewRows).map((row) => row.keyspace_name)))));
    const tables = new Map();
    const add = (keyspace, name, type) => {
      if (shown.has(keyspace)) tables.set(`${keyspace}\u0000${name}`, { name, type, schema: keyspace, columns: [] });
    };
    tableRows.forEach((row) => add(row.keyspace_name, row.table_name, 'TABLE'));
    viewRows.forEach((row) => add(row.keyspace_name, row.view_name, 'VIEW'));
    const rank = { partition_key: 0, clustering: 1, static: 2, regular: 3 };
    const byTable = new Map();
    columnRows.forEach((row) => {
      const key = `${row.keyspace_name}\u0000${row.table_name}`;
      if (!tables.has(key)) return;
      if (!byTable.has(key)) byTable.set(key, []);
      byTable.get(key).push(row);
    });
    byTable.forEach((rows, key) => {
      const table = tables.get(key);
      rows.sort(
        (a, b) =>
          (rank[a.kind] ?? 3) - (rank[b.kind] ?? 3) ||
          (Number(a.position) || 0) - (Number(b.position) || 0) ||
          String(a.column_name).localeCompare(String(b.column_name)),
      );
      rows.forEach((row, index) => {
        const isKey = row.kind === 'partition_key' || row.kind === 'clustering';
        table.columns.push({
          name: row.column_name,
          typeName: row.type,
          ordinalPosition: index + 1,
          primaryKeySequenceId: isKey ? index + 1 : 0,
          columnDisplaySize: 0,
          scale: 0,
          precision: 0,
          columnProperties: [],
          autoincrement: false,
          primaryKey: isKey,
          nullable: !isKey,
          foreignKeys: [],
        });
      });
    });
    return {
      tables: Array.from(tables.values()).sort((a, b) => a.schema.localeCompare(b.schema) || a.name.localeCompare(b.name)),
    };
  } catch (error) {
    throw new Error(messageOf(error, conn));
  }
};

// The keyspaces, for the form's keyspace picker.
const listKeyspaces = async (conn) => {
  await validate(conn);
  let client = null;
  try {
    client = await clientFor({ ...conn, keyspace: '' }, true);
    const rows = await readAll(client, 'SELECT keyspace_name FROM system_schema.keyspaces');
    return keyspacesShown({ ...conn, keyspaceFilter: '' }, rows.map((row) => row.keyspace_name)).sort();
  } catch (error) {
    throw new Error(messageOf(error, conn));
  } finally {
    if (client) client.shutdown().catch(() => {});
  }
};

const sameTarget = (a, b) =>
  JSON.stringify(hostsOf(a).map((host) => host.toLowerCase())) === JSON.stringify(hostsOf(b).map((host) => host.toLowerCase())) &&
  portOf(a) === portOf(b) &&
  trimmed(a.keyspace) === trimmed(b.keyspace);

const nameHint = (conn) => trimmed(conn.keyspace) || hostsOf(conn)[0] || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to Apache Cassandra; queries are CQL, not SQL. ' +
  'Tables live in keyspaces (keyspace.table). A SELECT must filter on the full partition key, and may then filter or order on clustering columns in their order; ' +
  'any other WHERE needs a secondary index or ALLOW FILTERING (slow, scans the cluster). There are no joins, subqueries, OR, LIKE (without a SAI index) or GROUP BY on non-key columns. ' +
  'ORDER BY works only on clustering columns within one partition. Limit rows with LIMIT n (PER PARTITION LIMIT n per partition). ' +
  'Unquoted names are folded to lower case; quote others with "double" quotes. Strings use single quotes. ' +
  'Aggregates: COUNT, MIN, MAX, SUM, AVG. Functions: now(), toDate(), toTimestamp(), toUnixTimestamp(), uuid(), writetime(col), ttl(col), CAST. ' +
  'INSERT and UPDATE are upserts; DELETE removes by primary key. Collections: list<>, set<>, map<>. Find tables in system_schema.tables and columns in system_schema.columns.';

exports.activate = (api) => {
  // From here on Studio can save, test and query Cassandra connections, show
  // their tables and give the Rosetta CLI a JDBC URL. Cassandra has no
  // maintained dbt adapter, so there is no dbt profile. Removed again when
  // the extension is disabled.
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
    integrations: {
      'rosetta.rosetta-cli': rosettaSupport,
    },
  });
  // The form's keyspace picker. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('cassandra:list-keyspaces', async (_event, conn) => {
    try {
      return { ok: true, items: await listKeyspaces(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('Apache Cassandra connections are available');
};

exports.deactivate = () => closeAll();

// For the extension's own tests.
exports.internals = {
  descriptor,
  rosettaSupport,
  validate,
  test,
  query,
  extractSchema,
  listKeyspaces,
  runStatement,
  splitStatements,
  studioPaging,
  clientOptions,
  plain,
  toCell,
  typeName,
  uniqueNames,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  hooks,
  clients,
  closeAll,
  types,
};
