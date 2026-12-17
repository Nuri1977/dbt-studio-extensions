// Main-process half of the Vitess extension: how Studio reaches Vitess
// through vtgate, its MySQL-protocol front end, whether self-managed (the
// Vitess operator, vttestserver in Docker) or PlanetScale.
//
// vtgate speaks the MySQL protocol, so queries go through mysql2, a
// pure-JavaScript MySQL driver. It is bundled into vendor/mysql2.js, so the
// extension has no native parts and installs as it is. `.build/` holds
// what rebuilds that file.
//
// A saved connection looks like:
//   { type: 'vitess', name, flavor, host, port, username, password,
//     keyspace, tabletType, workload, queryTimeoutMs, ssl,
//     trustServerCertificate }
//
// flavor is 'vitess' or 'planetscale' (only the form's defaults and help
// differ). A keyspace is what MySQL calls a database; vtgate splits a
// sharded keyspace into shards by a vindex, each shard with primary,
// replica and rdonly tablets. tabletType picks where reads go
// (`keyspace@replica`), workload picks OLTP (row limit, short queries) or
// OLAP (streamed, no row limit), and queryTimeoutMs bounds a statement on
// the tablet (vtgate's query_timeout).

const DEFAULT_PORT = 3306;
const CLIENT_IDLE_MS = 5 * 60 * 1000;
const PLANETSCALE_HOST = 'aws.connect.psdb.cloud';
const TABLET_TYPES = ['primary', 'replica', 'rdonly'];
const WORKLOADS = ['oltp', 'olap'];
// Databases vtgate shows that are not keyspaces: MySQL's own and the
// tablets' sidecar database. A shard's own database is vt_<keyspace>.
const SYSTEM_DATABASES = ['information_schema', 'mysql', 'performance_schema', 'sys', '_vt'];
const isSystemDatabase = (name) => {
  const text = String(name).toLowerCase();
  return SYSTEM_DATABASES.includes(text) || text.startsWith('vt_');
};
// Vindex lookups per keyspace in the Data tree: one SHOW per table.
const MAX_VINDEX_LOOKUPS = 300;

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'vitess',
  displayName: 'Vitess / PlanetScale',
  aliases: ['planetscale', 'vtgate', 'psdb'],
  capabilities: { dbt: true },
  sql: { rules: { quote: 'backtick', folding: 'none', limit: 'limit' } },
  lineageDialect: 'mysql',
};

const isPlanetScale = (conn) => conn.flavor === 'planetscale';
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const keyspaceOf = (conn) => String(conn.keyspace || conn.database || '').trim();
const tabletTypeOf = (conn) => (TABLET_TYPES.includes(conn.tabletType) ? conn.tabletType : 'primary');
const workloadOf = (conn) => (WORKLOADS.includes(conn.workload) ? conn.workload : 'oltp');
const timeoutOf = (conn) => {
  const value = Number(conn.queryTimeoutMs);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
};
// PlanetScale accepts only TLS connections.
const usesTls = (conn) => isPlanetScale(conn) || Boolean(conn.ssl);
// The database vtgate is asked for: `demo`, `demo@replica`, `@rdonly`.
const targetOf = (conn) => {
  const keyspace = keyspaceOf(conn);
  const type = tabletTypeOf(conn);
  if (type === 'primary') return keyspace || undefined;
  return `${keyspace}@${type}`;
};
const quoteName = (name) => `\`${String(name).replace(/`/g, '``')}\``;
const isTemplated = (value) => typeof value === 'string' && value.includes('{{');
// Studio sets db-password-<name> before a dbt command only when the keystore
// holds a password, and a local vtgate's user may have none. dbt stops on
// an env_var that is not set, so the password reference gets an empty
// default: {{ env_var("db-password-x", "") }}.
const withEmptyDefault = (ref) =>
  typeof ref === 'string' ? ref.replace(/^\{\{\s*env_var\((["'])([^"']+)\1\)\s*\}\}$/, '{{ env_var("$2", "") }}') : ref;

// ------------------------------------------------------------------ dbt

// The community adapter `dbt-mysql` (type `mysql`); there is no Vitess
// adapter. Its profile calls the host `server`, takes the keyspace as
// `schema` and has `ssl_disabled`. dbt always writes to the primary
// tablets, so the profile names the keyspace without a tablet type.
// In a sharded keyspace dbt-mysql needs the macros in dbt-macros/vitess.sql
// (see the README). It runs on the v1 (Python) engine.
const dbtSupport = {
  adapterType: 'mysql',
  adapterPackage: 'dbt-mysql',
  toProfileOutput: (conn, refs) => ({
    type: 'mysql',
    server: String(conn.host || '').trim(),
    port: portOf(conn),
    username: refs.env('user'),
    password: withEmptyDefault(refs.env('password')),
    schema: keyspaceOf(conn),
    ssl_disabled: !usesTls(conn),
    threads: 4,
  }),
  // For a dbt project that is cloned or imported: the connection settings
  // of its profiles.yml. Secrets are asked for.
  fromProfileOutput: (output) => {
    const user = output.username || output.user;
    const host = String(output.server || output.host || '');
    const schema = String(output.schema || output.database || '').split('@')[0];
    const result = {
      flavor: /\.psdb\.cloud$/i.test(host) ? 'planetscale' : 'vitess',
      host,
      port: Number(output.port) || DEFAULT_PORT,
      keyspace: schema,
      tabletType: 'primary',
      workload: 'oltp',
      ssl: output.ssl_disabled === false || output.ssl_disabled === 'false',
      trustServerCertificate: false,
    };
    if (result.flavor === 'planetscale') result.ssl = true;
    if (user && !isTemplated(user)) result.username = user;
    return result;
  },
};

// ------------------------------------------------------------- Rosetta

// MySQL Connector/J (com.mysql.cj.jdbc.Driver) through vtgate.
const rosettaSupport = {
  toJdbcUrl: (conn) => {
    let sslMode = 'DISABLED';
    if (usesTls(conn)) sslMode = conn.trustServerCertificate && !isPlanetScale(conn) ? 'REQUIRED' : 'VERIFY_IDENTITY';
    return `jdbc:mysql://${String(conn.host || '').trim()}:${portOf(conn)}/${encodeURIComponent(keyspaceOf(conn))}?sslMode=${sslMode}`;
  },
};

// ------------------------------------------------------------ the driver

let driver = null;
const loadDriver = () => {
  if (!driver) driver = require('./vendor/mysql2.js');
  return driver;
};

// The mysql2 settings of a saved connection. Dates, times, decimals and
// 64-bit integers come back as the text vtgate sent, so nothing is
// shifted into the computer's time zone or rounded.
const toConfig = (conn) => ({
  host: String(conn.host || '').trim(),
  port: portOf(conn),
  user: conn.username || '',
  password: conn.password || '',
  database: targetOf(conn),
  ssl: usesTls(conn) ? { rejectUnauthorized: isPlanetScale(conn) || !conn.trustServerCertificate } : undefined,
  multipleStatements: true,
  dateStrings: true,
  supportBigNumbers: true,
  bigNumberStrings: true,
  decimalNumbers: false,
  connectTimeout: 30000,
});

// What a new connection runs before its first statement: vtgate's session
// settings for the workload and the statement time limit.
const sessionStatements = (conn) => {
  const list = [];
  if (workloadOf(conn) === 'olap') list.push("SET workload = 'olap'");
  const timeout = timeoutOf(conn);
  if (timeout) list.push(`SET query_timeout = ${timeout}`);
  return list;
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

// Closes the socket at once, without waiting for the running statement
// (mysql2's destroy() alone waits for it).
const dropConnection = (connection) => {
  try {
    if (connection.stream && typeof connection.stream.destroy === 'function') connection.stream.destroy();
  } catch {
    // already closed
  }
  try {
    connection.destroy();
  } catch {
    // already closed
  }
};

const connectNew = (config, session = []) =>
  new Promise((resolve, reject) => {
    const connection = loadDriver().createConnection(config);
    // A connection the server drops later must not stop Studio; the
    // connection is simply not reused (see acquire).
    connection.on('error', () => {});
    connection.connect(async (error) => {
      if (error) {
        connection.destroy();
        reject(error);
        return;
      }
      try {
        for (const sql of session) await run(connection, { sql });
        resolve(connection);
      } catch (setupError) {
        connection.destroy();
        reject(setupError);
      }
    });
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
  const config = toConfig(conn);
  const session = sessionStatements(conn);
  const key = JSON.stringify({ config, session });
  let entry = clients.get(key);
  if (!entry) {
    entry = { client: connectNew(config, session), active: 0, lastUsed: Date.now(), config };
    clients.set(key, entry);
    entry.client
      .then((client) => {
        // A connection the server closed (idle timeout, a restart) is not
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
  const forget = () => {
    if (clients.get(key) === entry) clients.delete(key);
  };
  return { client: entry.client, config: entry.config, release, forget };
};

const closeAllClients = async () => {
  if (sweeper) {
    clearInterval(sweeper);
    sweeper = null;
  }
  await Promise.all(Array.from(clients.keys()).map(closeClient));
};

// A value as the result grid can show it.
const toCell = (value) => {
  if (Buffer.isBuffer(value)) return `0x${value.toString('hex').toUpperCase()}`;
  if (value instanceof Date) return value.toISOString();
  if (value !== null && typeof value === 'object') return JSON.stringify(value);
  return value;
};

// Column names for a row object: SQL allows repeated ones (SELECT 1, 1).
// vtgate turns literals into bind variables, so an unnamed literal column
// comes back as ":vtg1 /* INT64 */"; the type note is dropped.
const uniqueNames = (fields) => {
  const seen = new Map();
  return fields.map((field, index) => {
    let base = field && field.name ? String(field.name) : `column${index + 1}`;
    base = base.replace(/^(:vtg\d+)\s*\/\*.*\*\/\s*$/, '$1');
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

// Host, port and user: enough to reach vtgate (the keyspace picker).
const validateServer = async (conn) => {
  if (!conn.host || !String(conn.host).trim()) throw new Error('Host is required');
  if (conn.port !== undefined && conn.port !== '' && conn.port !== null) {
    const port = Number(conn.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Port must be a number between 1 and 65535');
    }
  }
  if (!conn.username || !String(conn.username).trim()) throw new Error('User is required');
  if (conn.tabletType && !TABLET_TYPES.includes(conn.tabletType)) {
    throw new Error('Tablet type must be primary, replica or rdonly');
  }
  if (conn.workload && !WORKLOADS.includes(conn.workload)) throw new Error('Workload must be OLTP or OLAP');
  if (conn.queryTimeoutMs !== undefined && conn.queryTimeoutMs !== '' && conn.queryTimeoutMs !== null) {
    const value = Number(conn.queryTimeoutMs);
    if (!Number.isFinite(value) || value < 0) throw new Error('Query timeout must be a number of milliseconds (0 for none)');
  }
};

// A saved connection also names its keyspace: dbt builds models there.
const validate = async (conn) => {
  await validateServer(conn);
  if (!keyspaceOf(conn)) throw new Error('Keyspace is required');
  if (keyspaceOf(conn).includes('@') || keyspaceOf(conn).includes(':')) {
    throw new Error('Give the keyspace alone; pick the tablet type in its own field');
  }
};

// Errors in words a user can act on.
const messageOf = (error) => {
  if (!error) return 'Unknown error';
  const text = error.sqlMessage || error.message || String(error);
  if (error.code === 'ECONNREFUSED') return `Nothing answers at ${error.address || 'the host'}:${error.port || ''}. Is vtgate listening on this port?`;
  if (error.code === 'ENOTFOUND') return `The host ${error.hostname || ''} was not found`;
  if (/Row count exceeded/i.test(text)) {
    return `${text}. In the OLTP workload a tablet returns at most its row limit (10,000 by default); set Workload to OLAP to stream bigger results, or add a LIMIT.`;
  }
  if (error.errno === 3024 || /maximum statement execution time exceeded/i.test(text)) {
    return `${text}. The statement ran longer than the query timeout (the connection's Query timeout, a /*vt+ QUERY_TIMEOUT_MS */ comment or the tablet's own limit).`;
  }
  if (/supported only for primary tablet type/i.test(text)) {
    return `${text}. This connection reads from replica or rdonly tablets; writes need Tablet type primary.`;
  }
  return text;
};

// The test opens its own connection, so new settings are really tried.
const test = async (conn) => {
  await validate(conn);
  let client = null;
  try {
    client = await connectNew(toConfig(conn), sessionStatements(conn));
    const { rows } = await run(client, { sql: 'SELECT 1 AS ok' });
    return Boolean(rows && rows[0] && Number(rows[0].ok) === 1);
  } catch (error) {
    throw new Error(messageOf(error));
  } finally {
    if (client) await closeConnection(client);
  }
};

const CANCELLED = 'Query cancelled';
const CANCELLED_NO_KILL =
  'Query cancelled. This vtgate refuses KILL (it runs without --allow-kill-statement), so Studio closed the connection; ' +
  'the statement may still run on its tablets until the query timeout.';

// Stops the statement running on `client`: KILL QUERY with vtgate's own
// connection id, from a second connection. Answers true when vtgate took
// it, false when it refused (VT07001, the default) or could not be reached.
const killQuery = async (config, threadId) => {
  let other = null;
  try {
    other = await connectNew({ ...config, database: undefined });
    await run(other, { sql: `KILL QUERY ${Number(threadId)}` });
    return true;
  } catch {
    return false;
  } finally {
    if (other) closeConnection(other);
  }
};

const query = async (conn, studioSql, ctx) => {
  const sql = studioPaging(studioSql);
  let cancelled = null;
  let handle = null;
  // Settled when Stop gives up on the connection: the answer is not waited
  // for any longer.
  let giveUp = null;
  const givenUp = new Promise((_resolve, reject) => {
    giveUp = reject;
  });
  givenUp.catch(() => {});
  try {
    handle = acquire(conn);
    const client = await handle.client;
    if (ctx && ctx.onCancelable) {
      ctx.onCancelable(async () => {
        cancelled = CANCELLED;
        if (await killQuery(handle.config, client.threadId)) return;
        // vtgate refused KILL: stop waiting. The connection is closed and
        // not reused; the next statement opens a new one.
        cancelled = CANCELLED_NO_KILL;
        handle.forget();
        giveUp(new Error(CANCELLED_NO_KILL));
        dropConnection(client);
      });
    }
    const answer = await Promise.race([run(client, { sql, rowsAsArray: true }), givenUp]);
    // A killed SLEEP() ends with a result and no error, as in MySQL; a
    // stopped statement still reads as cancelled.
    if (cancelled) return { success: false, error: cancelled };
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
    // vtgate also uses 1317 for "Row count exceeded", so only a Stop
    // pressed here reads as cancelled.
    return { success: false, error: cancelled || messageOf(error) };
  } finally {
    if (handle) handle.release();
  }
};

// Readable type names: COLUMN_TYPE as MySQL reports it, without the
// display widths it may add to integers (int(11) is just int).
const typeLabel = (row) => {
  const columnType = String(row.COLUMN_TYPE || row.DATA_TYPE || '');
  return columnType.replace(/^(tinyint|smallint|mediumint|int|bigint)\(\d+\)/i, '$1').replace(/,\s+/g, ',');
};

// A short-lived connection for reading the topology and the vschema: SHOW
// VSCHEMA TABLES answers for the keyspace in use, so this connection
// switches keyspaces with USE, which must not touch the query connection.
const withSideConnection = async (conn, fn) => {
  let client = null;
  try {
    client = await connectNew({ ...toConfig(conn), database: undefined });
    return await fn(client);
  } catch (error) {
    throw new Error(messageOf(error));
  } finally {
    if (client) await closeConnection(client);
  }
};

// Runs a statement and answers its rows, or null when vtgate refuses it
// (PlanetScale and older Vitess do not answer every SHOW VITESS_ command).
const tryRows = async (client, sql) => {
  try {
    return (await run(client, { sql })).rows;
  } catch {
    return null;
  }
};

// The keyspaces, sharded or not. SHOW VSCHEMA KEYSPACES (Vitess 17 and
// later) says which are sharded; otherwise SHOW DATABASES and the shard
// names do.
const readKeyspaces = async (client) => {
  const shardRows = (await tryRows(client, 'SHOW VITESS_SHARDS')) || [];
  const shards = new Map();
  shardRows.forEach((row) => {
    const text = String(row.Shards || Object.values(row)[0] || '');
    const slash = text.indexOf('/');
    if (slash < 0) return;
    const keyspace = text.slice(0, slash);
    if (!shards.has(keyspace)) shards.set(keyspace, []);
    shards.get(keyspace).push(text.slice(slash + 1));
  });
  const vschemaRows = await tryRows(client, 'SHOW VSCHEMA KEYSPACES');
  let list;
  if (vschemaRows) {
    list = vschemaRows.map((row) => ({
      name: String(row.Keyspace),
      sharded: String(row.Sharded).toLowerCase() === 'true',
    }));
  } else {
    const databases = (await run(client, { sql: 'SHOW DATABASES', rowsAsArray: true })).rows;
    list = databases.map((row) => {
      const name = String(row[0]);
      const own = shards.get(name) || [];
      return { name, sharded: own.length > 1 || own.some((shard) => shard !== '0' && shard !== '-') };
    });
  }
  return list
    .filter((keyspace) => !isSystemDatabase(keyspace.name))
    .map((keyspace) => ({ ...keyspace, shards: (shards.get(keyspace.name) || []).sort(shardOrder) }))
    .sort((a, b) => a.name.localeCompare(b.name));
};

// Shards sort by key range: -80 before 80-, -40 before 40-80.
const shardOrder = (a, b) => {
  const start = (shard) => (shard.startsWith('-') ? '' : shard.split('-')[0]);
  return start(a).localeCompare(start(b)) || a.localeCompare(b);
};

// The vindexes of each table of a sharded keyspace: table -> [{ columns,
// name, type }], the primary vindex first. Tables that only vtgate's
// schema tracking knows (no vindex of their own) are left out.
const readVindexes = async (client, keyspace) => {
  const result = new Map();
  await run(client, { sql: `USE ${quoteName(keyspace)}` });
  const tables = (await tryRows(client, 'SHOW VSCHEMA TABLES')) || [];
  for (const row of tables.slice(0, MAX_VINDEX_LOOKUPS)) {
    const table = String(row.Tables || Object.values(row)[0]);
    if (table === 'dual') continue;
    const rows = await tryRows(client, `SHOW VSCHEMA VINDEXES ON ${quoteName(keyspace)}.${quoteName(table)}`);
    if (rows && rows.length) {
      result.set(
        table,
        rows.map((vindex) => ({
          columns: String(vindex.Columns || '').split(',').map((c) => c.trim()).filter(Boolean),
          name: String(vindex.Name || ''),
          type: String(vindex.Type || ''),
        })),
      );
    }
  }
  return result;
};

// What the Data tree shows of a column's vindex.
const vindexProperties = (keyspace, vindexes, columnName) => {
  const properties = [];
  if (!keyspace.sharded) return properties;
  (vindexes || []).forEach((vindex, index) => {
    if (vindex.columns.some((c) => c.toLowerCase() === String(columnName).toLowerCase())) {
      properties.push({ key: index === 0 ? 'primary_vindex' : 'vindex', value: `${vindex.name} (${vindex.type})` });
    }
  });
  return properties;
};

// Keyspaces are the Data tree's top level, each with its tables and
// views, primary keys and the vindexes of sharded tables. information_schema
// is asked once per keyspace: vtgate sends the question to one shard and
// answers with that shard's own database name (vt_<keyspace>...), which is
// put back to the keyspace name.
const extractSchema = async (conn) =>
  withSideConnection(conn, async (client) => {
    const keyspaces = await readKeyspaces(client);
    const tables = [];
    for (const keyspace of keyspaces) {
      const tableRows = (
        await run(client, {
          sql: 'SELECT TABLE_NAME, TABLE_TYPE FROM information_schema.TABLES WHERE TABLE_SCHEMA = ?',
          values: [keyspace.name],
        })
      ).rows;
      const columnRows = (
        await run(client, {
          sql: `SELECT TABLE_NAME, COLUMN_NAME, ORDINAL_POSITION, DATA_TYPE, COLUMN_TYPE, IS_NULLABLE,
                       COLUMN_KEY, EXTRA, NUMERIC_PRECISION, NUMERIC_SCALE, CHARACTER_MAXIMUM_LENGTH
                  FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = ?
                 ORDER BY TABLE_NAME, ORDINAL_POSITION`,
          values: [keyspace.name],
        })
      ).rows;
      const vindexes = keyspace.sharded ? await readVindexes(client, keyspace.name) : new Map();
      const kinds = new Map(tableRows.map((row) => [row.TABLE_NAME, row.TABLE_TYPE]));
      const byTable = new Map();
      const keyCount = new Map();
      columnRows.forEach((row) => {
        const name = row.TABLE_NAME;
        if (!byTable.has(name)) {
          byTable.set(name, {
            name,
            type: /VIEW/i.test(kinds.get(name) || '') ? 'VIEW' : 'TABLE',
            schema: keyspace.name,
            columns: [],
          });
        }
        // The primary key in column order, from COLUMN_KEY.
        let sequence = 0;
        if (row.COLUMN_KEY === 'PRI') {
          sequence = (keyCount.get(name) || 0) + 1;
          keyCount.set(name, sequence);
        }
        byTable.get(name).columns.push({
          name: row.COLUMN_NAME,
          typeName: typeLabel(row),
          ordinalPosition: Number(row.ORDINAL_POSITION),
          primaryKeySequenceId: sequence,
          columnDisplaySize: Number(row.CHARACTER_MAXIMUM_LENGTH || row.NUMERIC_PRECISION) || 0,
          scale: Number(row.NUMERIC_SCALE) || 0,
          precision: Number(row.NUMERIC_PRECISION) || 0,
          columnProperties: vindexProperties(keyspace, vindexes.get(name), row.COLUMN_NAME),
          autoincrement: /auto_increment/i.test(row.EXTRA || ''),
          primaryKey: sequence > 0,
          nullable: row.IS_NULLABLE === 'YES',
          foreignKeys: [],
        });
      });
      tables.push(...byTable.values());
    }
    return { tables };
  });

// The keyspaces, for the form's keyspace picker. It needs no keyspace yet.
const listKeyspaces = async (conn) => {
  await validateServer(conn);
  return withSideConnection(conn, async (client) =>
    (await readKeyspaces(client)).map((keyspace) => ({
      name: keyspace.name,
      sharded: keyspace.sharded,
      shards: keyspace.shards,
    })),
  );
};

// The form's Topology panel: version, keyspaces with their shards, and the
// tablets serving each shard. Parts vtgate refuses come back as null.
const topology = async (conn) => {
  await validateServer(conn);
  return withSideConnection(conn, async (client) => {
    const version = await tryRows(client, 'SELECT @@version AS version');
    const keyspaces = await readKeyspaces(client);
    const tabletRows = await tryRows(client, 'SHOW VITESS_TABLETS');
    const tablets = tabletRows
      ? tabletRows.map((row) => ({
          keyspace: String(row.Keyspace || ''),
          shard: String(row.Shard || ''),
          type: String(row.TabletType || '').toLowerCase(),
          state: String(row.State || ''),
          alias: String(row.Alias || ''),
          cell: String(row.Cell || ''),
        }))
      : null;
    return {
      version: version && version[0] ? String(version[0].version) : null,
      keyspaces: keyspaces.map((keyspace) => ({
        ...keyspace,
        tablets: tablets ? tablets.filter((t) => t.keyspace === keyspace.name) : null,
      })),
      tabletsListed: Boolean(tablets),
    };
  });
};

const sameTarget = (a, b) =>
  String(a.host || '').trim().toLowerCase() === String(b.host || '').trim().toLowerCase() &&
  portOf(a) === portOf(b) &&
  keyspaceOf(a) === keyspaceOf(b) &&
  tabletTypeOf(a) === tabletTypeOf(b);

const nameHint = (conn) => keyspaceOf(conn) || conn.host || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to Vitess (or PlanetScale, which runs Vitess) through vtgate, which speaks the MySQL 8.0 protocol and dialect. ' +
  'Quote identifiers with backticks. Limit rows with LIMIT n OFFSET m. ' +
  'A keyspace is a database: address objects as keyspace.table. A sharded keyspace splits each table across shards by its primary vindex column; ' +
  'filter on that column (WHERE customer_id = 42) to reach one shard, otherwise the query is scattered to every shard and merged by vtgate. ' +
  'Joins, GROUP BY and ORDER BY across shards work but are merged in vtgate; joins on the vindex column stay on one shard. ' +
  'SHOW VITESS_SHARDS, SHOW VITESS_TABLETS, SHOW VSCHEMA TABLES and SHOW VSCHEMA VINDEXES ON keyspace.table describe the layout; ' +
  'VEXPLAIN PLAN <query> shows how vtgate routes a query. ' +
  'In the OLTP workload a result is capped (10,000 rows by default); SET workload = \'olap\' streams larger results. ' +
  'A comment /*vt+ QUERY_TIMEOUT_MS=5000 */ after SELECT bounds one statement. ' +
  'USE keyspace@replica (or @rdonly) sends reads to replicas; writes need the primary. ' +
  'Prefer explicit column lists in INSERT. Foreign keys and unique keys are only enforced within one shard. ' +
  'Date functions: DATE_FORMAT, DATE_ADD, DATEDIFF, TIMESTAMPDIFF. Use CONCAT() for strings.';

// Answers a form picker or panel: { ok: true, ... } or { ok: false, error }.
const answer = (fn) => async (_event, conn) => {
  try {
    return { ok: true, ...(await fn(conn || {})) };
  } catch (error) {
    return { ok: false, error: (error && error.message) || String(error) };
  }
};

exports.activate = (api) => {
  // From here on Studio can save, test and query Vitess and PlanetScale
  // connections, show their keyspaces, write dbt profiles and give the
  // Rosetta CLI a JDBC URL. Removed again when the extension is disabled.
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
  api.ipc.handle('vitess:list-keyspaces', answer(async (conn) => ({ items: await listKeyspaces(conn) })));
  api.ipc.handle('vitess:topology', answer(async (conn) => ({ topology: await topology(conn) })));
  api.log.info('Vitess and PlanetScale connections are available');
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
    if (c === '-' && sql[i + 1] === '-') {
      const end = sql.indexOf('\n', i);
      i = end < 0 ? sql.length : end;
    } else if (c === '#') {
      // MySQL's other line comment.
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
  toConfig,
  sessionStatements,
  targetOf,
  validate,
  validateServer,
  test,
  query,
  extractSchema,
  listKeyspaces,
  topology,
  readKeyspaces,
  shardOrder,
  vindexProperties,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  uniqueNames,
  lastResult,
  typeLabel,
  toCell,
  withEmptyDefault,
  studioPaging,
  closeAllClients,
  clients,
  isSystemDatabase,
  PLANETSCALE_HOST,
  CANCELLED,
  CANCELLED_NO_KILL,
  setDriver: (fake) => {
    driver = fake;
  },
};
