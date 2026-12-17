// Main-process half of the MatrixOne extension: how Studio reaches
// MatrixOne (MatrixOne Intelligence / MatrixOne Cloud, a self-managed
// cluster, or the matrixorigin/matrixone Docker image).
//
// MatrixOne speaks the MySQL protocol, so queries go through mysql2, a
// pure-JavaScript MySQL driver. It is bundled into vendor/mysql2.js, so the
// extension has no native parts and installs as it is. `.build/` holds
// what rebuilds that file.
//
// A saved connection looks like:
//   { type: 'matrixone', name, host, port, account, username, role,
//     password, database, ssl, trustServerCertificate }
//
// MatrixOne has no schemas inside a database: dbt's `schema` is the
// database. It is multi-tenant: every user belongs to an account (tenant),
// and the login names it as `account:user` or `account:user:role` (`#`
// works in place of `:`). The form keeps account, user and role apart and
// joins them into that login; a user typed with `:` or `#` in it is used as
// it is. With no account the user signs in to the `sys` account.

const DEFAULT_PORT = 6001;
const CLIENT_IDLE_MS = 5 * 60 * 1000;
// Databases MatrixOne keeps for itself; not shown in the Data tree or the
// database picker.
const SYSTEM_DATABASE_NAMES = ['information_schema', 'mo_catalog', 'mo_debug', 'mo_task', 'mysql', 'system', 'system_metrics'];
// The server may report them in upper or lower case.
const SYSTEM_DATABASES = Array.from(new Set(SYSTEM_DATABASE_NAMES.flatMap((n) => [n, n.toLowerCase(), n.toUpperCase()])));
const isSystemDatabase = (name) => SYSTEM_DATABASE_NAMES.some((n) => n.toLowerCase() === String(name).toLowerCase());
// MatrixOne keeps hidden tables (the parts of vector and full-text indexes)
// and hidden columns (a stand-in primary key) under names that start with
// __mo_; they are left out of the Data tree.
const isHidden = (name) => /^__mo_/i.test(String(name || ''));

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'matrixone',
  displayName: 'MatrixOne',
  aliases: ['mo', 'matrixorigin', 'matrixone-cloud'],
  capabilities: { dbt: true },
  sql: { rules: { quote: 'backtick', folding: 'none', limit: 'limit' } },
  lineageDialect: 'mysql',
};

const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const text = (value) => (value == null ? '' : String(value).trim());

// The login MatrixOne expects: `account:user:role`, `account:user` or just
// `user` (the sys account). A user name that already names its account
// (`acc1:admin`, `acc1#admin#role`) is used as it is. A role with no
// account signs in to sys.
const loginOf = (conn) => {
  const user = text(conn.username);
  if (!user || /[:#]/.test(user)) return user;
  const account = text(conn.account);
  const role = text(conn.role);
  if (role) return `${account || 'sys'}:${user}:${role}`;
  return account ? `${account}:${user}` : user;
};

// The other way round, for a dbt profile or a pasted login: account, user
// and role of `acc1:admin:role` or `acc1#admin`.
const splitLogin = (login) => {
  const value = text(login);
  const parts = value.split(/[:#]/);
  if (parts.length === 1) return { account: '', username: value, role: '' };
  return { account: parts[0], username: parts[1] || '', role: parts.slice(2).join(':') };
};
const databaseOf = (conn) => String(conn.database || '').trim();
const isTemplated = (value) => typeof value === 'string' && value.includes('{{');
// Studio sets db-password-<name> before a dbt command only when the keystore
// holds a password, and a local server's user may have none. dbt stops on
// an env_var that is not set, so the password reference gets an empty
// default: {{ env_var("db-password-x", "") }}.
const withEmptyDefault = (ref) =>
  typeof ref === 'string' ? ref.replace(/^\{\{\s*env_var\((["'])([^"']+)\1\)\s*\}\}$/, '{{ env_var("$2", "") }}') : ref;

// ------------------------------------------------------------------ dbt

// MatrixOne has no dbt adapter of its own. The community adapter
// `dbt-mysql` (type `mysql`) works with it, with two macros from this
// extension's dbt-macros/ folder in the project (MatrixOne cannot rename a
// view, and refuses `drop ... cascade` and `rename table` inside a
// transaction; see the README). Its profile calls the host `server`, takes
// `ssl_disabled`, and dbt's schema is the database. dbt-mysql 1.7.0 asks for
// dbt-core 1.7 (Python 3.8 to 3.11). It runs on the v1 (Python) engine.
// The user name Studio passes to dbt is the full login
// (`account:user:role`), written by the form to the keystore.
const dbtSupport = {
  adapterType: 'mysql',
  adapterPackage: 'dbt-mysql',
  toProfileOutput: (conn, refs) => ({
    type: 'mysql',
    server: text(conn.host),
    port: portOf(conn),
    username: refs.env('user'),
    password: withEmptyDefault(refs.env('password')),
    schema: databaseOf(conn),
    ssl_disabled: !conn.ssl,
    threads: 4,
  }),
  // For a dbt project that is cloned or imported: the connection settings
  // of its profiles.yml. Secrets are asked for; a login written out is
  // split into account, user and role.
  fromProfileOutput: (output) => {
    const user = output.username || output.user;
    const result = {
      host: output.server || output.host,
      port: Number(output.port) || DEFAULT_PORT,
      database: output.schema || output.database || '',
      ssl: output.ssl_disabled === false || output.ssl_disabled === 'false',
      trustServerCertificate: false,
    };
    if (user && !isTemplated(user)) Object.assign(result, splitLogin(user));
    return result;
  },
};

// ------------------------------------------------------------- Rosetta

// MySQL Connector/J (com.mysql.cj.jdbc.Driver), which MatrixOne supports.
// The login (`account:user:role`) goes to main.conf as the user.
const rosettaSupport = {
  toJdbcUrl: (conn) => {
    let sslMode = 'DISABLED';
    if (conn.ssl) sslMode = conn.trustServerCertificate ? 'REQUIRED' : 'VERIFY_IDENTITY';
    return `jdbc:mysql://${String(conn.host || '').trim()}:${portOf(conn)}/${encodeURIComponent(databaseOf(conn))}?sslMode=${sslMode}`;
  },
};

// ------------------------------------------------------------ the driver

let driver = null;
const loadDriver = () => {
  if (!driver) driver = require('./vendor/mysql2.js');
  return driver;
};

// The mysql2 settings of a saved connection. Dates, times, decimals and
// 64-bit integers come back as the text MatrixOne sent, so nothing is
// shifted into the computer's time zone or rounded.
const toConfig = (conn) => ({
  host: String(conn.host || '').trim(),
  port: portOf(conn),
  user: loginOf(conn),
  password: conn.password || '',
  database: databaseOf(conn) || undefined,
  ssl: conn.ssl ? { rejectUnauthorized: !conn.trustServerCertificate } : undefined,
  multipleStatements: true,
  dateStrings: true,
  supportBigNumbers: true,
  bigNumberStrings: true,
  decimalNumbers: false,
  connectTimeout: 30000,
});

const connectNew = (config) =>
  new Promise((resolve, reject) => {
    const connection = loadDriver().createConnection(config);
    connection.connect((error) => {
      if (error) {
        connection.destroy();
        reject(error);
      } else resolve(connection);
    });
    // A connection the server drops later must not stop Studio; the
    // connection is simply not reused (see acquire).
    connection.on('error', () => {});
  });

const run = (connection, options) =>
  new Promise((resolve, reject) => {
    connection.query(options, (error, rows, fields) => (error ? reject(error) : resolve({ rows, fields })));
  });

// MatrixOne answers the client's quit message but may leave the socket
// open, which would keep it (and Node) waiting. Once the quit is sent the
// socket is closed from this side; if the server does not answer within
// two seconds it is closed anyway.
const QUIT_WAIT_MS = 2000;
const closeConnection = (connection) =>
  new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        connection.destroy();
      } catch {
        // Already closed.
      }
      resolve();
    };
    const timer = setTimeout(finish, QUIT_WAIT_MS);
    try {
      connection.end(() => finish());
    } catch {
      finish();
    }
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
  const key = JSON.stringify(config);
  let entry = clients.get(key);
  if (!entry) {
    entry = { client: connectNew(config), active: 0, lastUsed: Date.now(), config };
    clients.set(key, entry);
    entry.client
      .then((client) => {
        // A connection the server closed (wait_timeout, a restart) is not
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
  return { client: entry.client, config: entry.config, release };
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

// Host, port and user: enough to reach the server (the database picker).
const validateServer = async (conn) => {
  if (!conn.host || !String(conn.host).trim()) throw new Error('Host is required');
  if (conn.port !== undefined && conn.port !== '' && conn.port !== null) {
    const port = Number(conn.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Port must be a number between 1 and 65535');
    }
  }
  if (!conn.username || !String(conn.username).trim()) throw new Error('User is required');
  const login = text(conn.username);
  if (/[:#]/.test(login) && !/^[^:#]+[:#][^:#]+([:#][^:#]+)?$/.test(login)) {
    throw new Error('Write the login as account:user or account:user:role');
  }
};

// A saved connection also names its database: dbt builds models there.
const validate = async (conn) => {
  await validateServer(conn);
  if (!databaseOf(conn)) throw new Error('Database is required');
};

// Errors in words a user can act on.
const messageOf = (error) => {
  if (!error) return 'Unknown error';
  if (error.code === 'ECONNREFUSED') return `Nothing answers at ${error.address || 'the host'}:${error.port || ''}. Is MatrixOne running on this port?`;
  if (error.code === 'ENOTFOUND') return `The host ${error.hostname || ''} was not found`;
  // MatrixOne answers a wrong account, user or password with the same
  // message; the hint names what the login must look like.
  if (/access denied|there is no tenant|check account name/i.test(error.sqlMessage || error.message || '')) {
    return `${error.sqlMessage || error.message}. A user outside the sys account signs in as account:user (or account:user:role).`;
  }
  return error.sqlMessage || error.message || String(error);
};

// The test opens its own connection, so new settings are really tried.
const test = async (conn) => {
  await validate(conn);
  let client = null;
  try {
    client = await connectNew(toConfig(conn));
    const { rows } = await run(client, { sql: 'SELECT 1 AS ok' });
    return Boolean(rows && rows[0] && Number(rows[0].ok) === 1);
  } catch (error) {
    throw new Error(messageOf(error));
  } finally {
    if (client) await closeConnection(client);
  }
};

const query = async (conn, studioSql, ctx) => {
  const sql = studioPaging(studioSql);
  let cancelled = false;
  let handle = null;
  try {
    handle = acquire(conn);
    const client = await handle.client;
    if (ctx && ctx.onCancelable) {
      // A running statement is stopped from a second connection with KILL
      // QUERY, as the mysql client does on Ctrl+C. The first connection
      // stays open for the next statement.
      ctx.onCancelable(async () => {
        cancelled = true;
        let other = null;
        try {
          other = await connectNew({ ...handle.config, database: undefined });
          await run(other, { sql: `KILL QUERY ${Number(client.threadId)}` });
        } catch {
          // The statement may already have finished.
        } finally {
          if (other) closeConnection(other);
        }
      });
    }
    const answer = await run(client, { sql, rowsAsArray: true });
    // A stopped statement can end with a result and no error (SLEEP() in
    // MySQL does); it still reads as cancelled.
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
    return { success: false, error: cancelled || (error && error.errno === 1317) ? 'Query cancelled' : messageOf(error) };
  } finally {
    if (handle) handle.release();
  }
};

// Readable type names: COLUMN_TYPE as MatrixOne reports it (upper case,
// with a display width on integers: INT(32), BIGINT UNSIGNED(0)), in lower
// case and without those widths, nor the (0) it adds to date, double and
// other types. Vector columns keep their dimension: vecf32(3).
const typeLabel = (row) => {
  const columnType = String(row.COLUMN_TYPE || row.DATA_TYPE || '').toLowerCase();
  return columnType
    .replace(/^((?:tiny|small|medium|big)?int(?:eger)?(?: unsigned)?)\(\d+\)/, '$1')
    .replace(/^((?:tiny|small|medium|big)?int(?:eger)?)\(\d+\)( unsigned)/, '$1$2')
    .replace(/\(0\)$/, '')
    .replace(/,\s+/g, ',');
};

// The kind of a table for the Data tree. External tables (rows read from
// files or a stage) keep their own kind, so they can be told apart from
// stored tables; they open like tables.
const tableKind = (tableType) => {
  if (/VIEW/i.test(tableType || '')) return 'VIEW';
  if (/EXTERNAL/i.test(tableType || '')) return 'EXTERNAL TABLE';
  return 'TABLE';
};

// The tables, external tables and views of every user database, with
// primary keys and foreign keys, from information_schema. MatrixOne's
// KEY_COLUMN_USAGE lists foreign keys but not always primary keys;
// COLUMN_KEY = 'PRI' marks those. Hidden __mo_ tables and columns are left
// out.
const extractSchema = async (conn) => {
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
    const primaryTables = new Set(keyRows.filter((row) => row.CONSTRAINT_NAME === 'PRIMARY').map((row) => `${row.TABLE_SCHEMA}.${row.TABLE_NAME}`));
    const fallback = new Map();
    const kinds = new Map(tableRows.map((row) => [`${row.TABLE_SCHEMA}.${row.TABLE_NAME}`, row.TABLE_TYPE]));
    const tables = new Map();
    columnRows.forEach((row) => {
      if (isHidden(row.TABLE_NAME) || isHidden(row.COLUMN_NAME)) return;
      const key = `${row.TABLE_SCHEMA}.${row.TABLE_NAME}`;
      if (!tables.has(key)) {
        tables.set(key, {
          name: row.TABLE_NAME,
          type: tableKind(kinds.get(key)),
          schema: row.TABLE_SCHEMA,
          columns: [],
        });
      }
      // KEY_COLUMN_USAGE may not list a primary key on every version;
      // COLUMN_KEY = 'PRI' then marks it, in column order.
      let sequence = primary.get(columnKey(row)) || 0;
      if (!sequence && !primaryTables.has(key) && row.COLUMN_KEY === 'PRI') {
        fallback.set(key, (fallback.get(key) || 0) + 1);
        sequence = fallback.get(key);
      }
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
    throw new Error(messageOf(error));
  } finally {
    handle.release();
  }
};

// The databases of the server, for the form's database picker. It needs
// no database yet.
const listDatabases = async (conn) => {
  await validateServer(conn);
  let client = null;
  try {
    client = await connectNew({ ...toConfig(conn), database: undefined });
    const { rows } = await run(client, { sql: 'SHOW DATABASES', rowsAsArray: true });
    return rows.map((row) => String(row[0])).filter((name) => !isSystemDatabase(name)).sort();
  } catch (error) {
    throw new Error(messageOf(error));
  } finally {
    if (client) await closeConnection(client);
  }
};

const sameTarget = (a, b) =>
  String(a.host || '').trim().toLowerCase() === String(b.host || '').trim().toLowerCase() &&
  portOf(a) === portOf(b) &&
  databaseOf(a) === databaseOf(b);

const nameHint = (conn) => databaseOf(conn) || conn.host || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to MatrixOne, a cloud-native HTAP database by MatrixOrigin that speaks the MySQL 8.0 protocol and a MySQL-compatible dialect. ' +
  'Quote identifiers with backticks. Limit rows with LIMIT n OFFSET m. ' +
  'There are no schemas inside a database: address objects as database.table. ' +
  'The same tables serve transactions and analytics; there is no separate column store to set up. ' +
  'Vector columns are vecf32(n) or vecf64(n), written as text such as \'[0.1,0.2,0.3]\'. ' +
  'Vector functions: l2_distance, cosine_distance, cosine_similarity, inner_product, normalize_l2, vector_dims; ' +
  'nearest neighbours: ORDER BY l2_distance(col, \'[...]\') LIMIT k. ' +
  'Full-text search: a FULLTEXT index and MATCH(col) AGAINST(\'words\'). ' +
  'Snapshots and time travel: SHOW SNAPSHOTS lists them; read past data with SELECT ... FROM t {snapshot = \'name\'} ' +
  'or FROM t {as of timestamp \'2026-01-01 00:00:00\'}. ' +
  'External tables (TABLE_TYPE EXTERNAL TABLE) read files in place; SHOW STAGES lists stages. ' +
  'Accounts are tenants: current_account_name(), current_user_name() and current_role() tell who is signed in. ' +
  'Use window functions, common table expressions, JSON functions (JSON_EXTRACT), EXPLAIN to check plans. ' +
  'Date functions: DATE_FORMAT, DATE_ADD, DATEDIFF, TIMESTAMPDIFF. Use CONCAT() for strings.';

// What the form's Check account button shows: the server version and build,
// who is signed in (account, user, role), and the account's snapshots and
// stages. Each part is read on its own, so a user without the privilege for
// one still gets the rest.
const serverInfo = async (conn) => {
  await validateServer(conn);
  let client = null;
  try {
    client = await connectNew({ ...toConfig(conn), database: undefined });
    const who = (
      await run(client, {
        sql: 'SELECT version() AS version, current_account_name() AS account, current_user_name() AS user, current_role() AS role',
      })
    ).rows[0];
    const optional = async (sql, pick) => {
      try {
        const { rows } = await run(client, { sql, rowsAsArray: true });
        return rows.map(pick);
      } catch {
        return null;
      }
    };
    const build = await optional('SELECT git_version()', (row) => String(row[0]));
    const snapshots = await optional('SHOW SNAPSHOTS', (row) => String(row[0]));
    const stages = await optional('SHOW STAGES', (row) => String(row[0]));
    const version = String(who.version || '');
    const release = /MatrixOne-(v[\w.-]+)/i.exec(version);
    return {
      version,
      release: release ? release[1] : version,
      build: build && build[0] ? build[0] : '',
      account: String(who.account || ''),
      user: String(who.user || ''),
      role: String(who.role || ''),
      snapshots,
      stages,
    };
  } catch (error) {
    throw new Error(messageOf(error));
  } finally {
    if (client) await closeConnection(client);
  }
};

exports.activate = (api) => {
  // From here on Studio can save, test and query MatrixOne connections, show
  // their tables, write dbt profiles and give the Rosetta CLI a JDBC URL.
  // Removed again when the extension is disabled.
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
  // The form's database picker. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('matrixone:list-databases', async (_event, conn) => {
    try {
      return { ok: true, items: await listDatabases(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  // The form's Check account button: { ok: true, info } or { ok: false, error }.
  api.ipc.handle('matrixone:server-info', async (_event, conn) => {
    try {
      return { ok: true, info: await serverInfo(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('MatrixOne connections are available');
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
  loginOf,
  splitLogin,
  serverInfo,
  tableKind,
  isHidden,
  validate,
  validateServer,
  test,
  query,
  extractSchema,
  listDatabases,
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
  SYSTEM_DATABASES,
  setDriver: (fake) => {
    driver = fake;
  },
};
