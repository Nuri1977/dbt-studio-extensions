// Main-process half of the Percona Server for MySQL extension: how Studio
// reaches Percona Server 8.0 or 8.4 (self-managed, the percona/percona-server
// Docker image, or a server run by Percona Operator for MySQL).
//
// Percona Server speaks the MySQL protocol, so queries go through mysql2, a
// pure-JavaScript MySQL driver. It is bundled into vendor/mysql2.js, so the
// extension has no native parts and installs as it is.
//
// A saved connection looks like:
//   { type: 'percona', name, host, port, username, password, database,
//     ssl, trustServerCertificate, allowPublicKeyRetrieval }
//
// Users of Percona Server 8 sign in with caching_sha2_password by default.
// Its first sign-in needs TLS (the server makes a self-signed certificate
// on its own) or the server's RSA public key; `allowPublicKeyRetrieval`
// asks the server for that key over a connection without TLS.
//
// Percona Server has no schemas inside a database: dbt's `schema` is the
// database. What it adds to MySQL shows up in three places here: the form's
// Check server button (thread pool, user statistics, audit log, data
// masking, keyring, MyRocks), the Data tree (MyRocks tables and compressed
// columns are marked) and the SQL assistant's dialect notes.

const DEFAULT_PORT = 3306;
const CLIENT_IDLE_MS = 5 * 60 * 1000;
// Databases Percona Server keeps for itself; not shown in the Data tree or the
// database picker.
const SYSTEM_DATABASES = ['information_schema', 'mysql', 'performance_schema', 'sys'];

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'percona',
  displayName: 'Percona Server for MySQL',
  aliases: ['percona-server', 'percona-mysql', 'percona-server-mysql'],
  capabilities: { dbt: true },
  sql: { rules: { quote: 'backtick', folding: 'none', limit: 'limit' } },
  lineageDialect: 'mysql',
};

const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const databaseOf = (conn) => String(conn.database || '').trim();
const isTemplated = (value) => typeof value === 'string' && value.includes('{{');
// Studio sets db-password-<name> before a dbt command only when the keystore
// holds a password, and a local server's user may have none. dbt stops on
// an env_var that is not set, so the password reference gets an empty
// default: {{ env_var("db-password-x", "") }}.
const withEmptyDefault = (ref) =>
  typeof ref === 'string' ? ref.replace(/^\{\{\s*env_var\((["'])([^"']+)\1\)\s*\}\}$/, '{{ env_var("$2", "") }}') : ref;

// ------------------------------------------------------------------ dbt

// The adapter `dbt-mysql` (type `mysql`), a community adapter for MySQL
// 5.7 and 8.0; Percona Server is a drop-in MySQL, so the `mysql` adapter
// is the one. Its profile calls the host `server` and has `ssl_disabled`.
// dbt-mysql 1.7.0 is the newest release and asks for dbt-core 1.7 (Python
// 3.8 to 3.11). It runs on the v1 (Python) engine.
const dbtSupport = {
  adapterType: 'mysql',
  adapterPackage: 'dbt-mysql',
  toProfileOutput: (conn, refs) => ({
    type: 'mysql',
    server: String(conn.host || '').trim(),
    port: portOf(conn),
    username: refs.env('user'),
    password: withEmptyDefault(refs.env('password')),
    schema: databaseOf(conn),
    ssl_disabled: !conn.ssl,
    threads: 4,
  }),
  // For a dbt project that is cloned or imported: the connection settings
  // of its profiles.yml. Secrets are asked for.
  fromProfileOutput: (output) => {
    const user = output.username || output.user || output.UID;
    const result = {
      host: output.server || output.host,
      port: Number(output.port) || DEFAULT_PORT,
      database: output.schema || output.database || '',
      ssl: output.ssl_disabled === false || output.ssl_disabled === 'false',
      trustServerCertificate: false,
    };
    if (user && !isTemplated(user)) result.username = user;
    return result;
  },
};

// ------------------------------------------------------------- Rosetta

// MySQL Connector/J (com.mysql.cj.jdbc.Driver), which Percona Server
// supports as it supports any MySQL client. The user name and password are
// not in the URL: Studio writes them to main.conf as `${db-user-<name>}`
// and `${db-password-<name>}`.
const rosettaSupport = {
  toJdbcUrl: (conn) => {
    let sslMode = 'DISABLED';
    if (conn.ssl) sslMode = conn.trustServerCertificate ? 'REQUIRED' : 'VERIFY_IDENTITY';
    const keyRetrieval = !conn.ssl && conn.allowPublicKeyRetrieval ? '&allowPublicKeyRetrieval=true' : '';
    return `jdbc:mysql://${String(conn.host || '').trim()}:${portOf(conn)}/${encodeURIComponent(databaseOf(conn))}?sslMode=${sslMode}${keyRetrieval}`;
  },
};

// ------------------------------------------------------------ the driver

let driver = null;
const loadDriver = () => {
  if (!driver) driver = require('./vendor/mysql2.js');
  return driver;
};

// The mysql2 settings of a saved connection. Dates, times, decimals and
// 64-bit integers come back as the text Percona Server sent, so nothing is
// shifted into the computer's time zone or rounded.
const toConfig = (conn) => ({
  host: String(conn.host || '').trim(),
  port: portOf(conn),
  user: conn.username || '',
  password: conn.password || '',
  database: databaseOf(conn) || undefined,
  ssl: conn.ssl ? { rejectUnauthorized: !conn.trustServerCertificate } : undefined,
  // Only without TLS: caching_sha2_password then fetches the server's key.
  allowPublicKeyRetrieval: !conn.ssl && Boolean(conn.allowPublicKeyRetrieval) ? true : undefined,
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

const closeConnection = (connection) =>
  new Promise((resolve) => {
    try {
      connection.end(() => resolve());
    } catch {
      resolve();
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
};

// A saved connection also names its database: dbt builds models there.
const validate = async (conn) => {
  await validateServer(conn);
  if (!databaseOf(conn)) throw new Error('Database is required');
};

// Errors in words a user can act on.
const messageOf = (error) => {
  if (!error) return 'Unknown error';
  if (error.code === 'ECONNREFUSED') return `Nothing answers at ${error.address || 'the host'}:${error.port || ''}. Is Percona Server running on this port?`;
  if (error.code === 'ENOTFOUND') return `The host ${error.hostname || ''} was not found`;
  if (/caching_sha2_password.*RSA public key|allowPublicKeyRetrieval/i.test(error.message || '')) {
    return 'This user signs in with caching_sha2_password, which needs TLS or the server\'s RSA public key on a first sign-in. ' +
      'Turn on Use TLS (Percona Server makes its own certificate: also tick Trust the server certificate), ' +
      'or tick Allow public key retrieval.';
  }
  if (/auth_pam|dialog|authentication_ldap|authentication_kerberos|authentication_fido|authentication_oci/i.test(error.message || '')) {
    return `${error.message}. This user signs in with an authentication plugin the driver does not support (PAM, LDAP, Kerberos, FIDO); use a user with caching_sha2_password or mysql_native_password.`;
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
    return { success: false, error: cancelled || (error && error.errno === 1317) ? 'Query cancelled' : messageOf(error) };
  } finally {
    if (handle) handle.release();
  }
};

// Readable type names: COLUMN_TYPE as Percona Server reports it, without the
// display widths it adds to integers (int(11) is just int).
const typeLabel = (row) => {
  const columnType = String(row.COLUMN_TYPE || row.DATA_TYPE || '');
  return columnType.replace(/^(tinyint|smallint|mediumint|int|bigint)\(\d+\)/i, '$1').replace(/,\s+/g, ',');
};

// InnoDB names a table `database/table` in its own views, with characters
// outside [A-Za-z0-9_] written as @XXXX (hex) and partitions as #p#<name>.
const innodbTableName = (name) => {
  const text = String(name || '').replace(/#p#.*$/i, '');
  const slash = text.indexOf('/');
  if (slash < 0) return null;
  const decode = (part) => part.replace(/@([0-9a-f]{4})/gi, (_m, hex) => String.fromCharCode(parseInt(hex, 16)));
  return { schema: decode(text.slice(0, slash)), table: decode(text.slice(slash + 1)) };
};

// Percona Server marks a compressed column (COLUMN_FORMAT COMPRESSED) with
// this bit of PRTYPE in information_schema.INNODB_COLUMNS; COLUMNS itself
// does not show it.
const PRTYPE_COMPRESSED = 0x8000;

// What Percona Server adds to a table's columns in the Data tree: the
// MyRocks engine, encryption at rest, and compressed columns with their compression
// dictionary. Each part is read on its own and left out on a server (or a
// user) that cannot read it.
const readPerconaMarks = async (client) => {
  const compressed = new Map();
  try {
    const { rows } = await run(client, {
      sql: `SELECT t.NAME AS table_name, c.NAME AS column_name
              FROM information_schema.INNODB_COLUMNS c
              JOIN information_schema.INNODB_TABLES t ON t.TABLE_ID = c.TABLE_ID
             WHERE (c.PRTYPE & ${PRTYPE_COMPRESSED}) <> 0`,
    });
    rows.forEach((row) => {
      const where = innodbTableName(row.table_name);
      if (where) compressed.set(`${where.schema}.${where.table}.${row.column_name}`, '');
    });
  } catch {
    // Not Percona Server, or no PROCESS privilege for the InnoDB views.
  }
  try {
    const { rows } = await run(client, {
      sql: 'SELECT TABLE_SCHEMA, TABLE_NAME, COLUMN_NAME, DICT_NAME FROM information_schema.COMPRESSION_DICTIONARY_TABLES',
    });
    rows.forEach((row) => compressed.set(`${row.TABLE_SCHEMA}.${row.TABLE_NAME}.${row.COLUMN_NAME}`, String(row.DICT_NAME || '')));
  } catch {
    // An older server without compression dictionaries.
  }
  return { compressed };
};

const perconaProperties = (engine, dictionary, createOptions) => {
  const properties = [];
  if (/^rocksdb$/i.test(engine || '')) properties.push({ key: 'engine', value: 'MyRocks' });
  // Encrypted at rest with the keyring (ENCRYPTION='Y').
  if (/ENCRYPTION=["']?Y/i.test(createOptions || '')) properties.push({ key: 'encrypted', value: 'true' });
  if (dictionary !== undefined) {
    properties.push({ key: 'compressed', value: 'true' });
    if (dictionary) properties.push({ key: 'compression_dictionary', value: dictionary });
  }
  return properties;
};

// The tables, views and sequences of every user database, with primary
// keys and foreign keys, from information_schema, and Percona Server's
// MyRocks tables, encrypted tables and compressed columns marked.
const extractSchema = async (conn) => {
  const handle = acquire(conn);
  try {
    const client = await handle.client;
    const where = `TABLE_SCHEMA NOT IN (${SYSTEM_DATABASES.map(() => '?').join(', ')})`;
    const tableRows = (
      await run(client, {
        sql: `SELECT TABLE_SCHEMA, TABLE_NAME, TABLE_TYPE, ENGINE, CREATE_OPTIONS FROM information_schema.TABLES WHERE ${where}`,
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
      } else {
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
    const engines = new Map(tableRows.map((row) => [`${row.TABLE_SCHEMA}.${row.TABLE_NAME}`, row.ENGINE]));
    const createOptions = new Map(tableRows.map((row) => [`${row.TABLE_SCHEMA}.${row.TABLE_NAME}`, row.CREATE_OPTIONS]));
    const { compressed } = await readPerconaMarks(client);
    const tables = new Map();
    columnRows.forEach((row) => {
      const key = `${row.TABLE_SCHEMA}.${row.TABLE_NAME}`;
      if (!tables.has(key)) {
        tables.set(key, {
          name: row.TABLE_NAME,
          // VIEW and SYSTEM VIEW show as views, BASE TABLE as tables.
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
        columnProperties: perconaProperties(engines.get(key), compressed.get(columnKey(row)), createOptions.get(key)),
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
    return rows.map((row) => String(row[0])).filter((name) => !SYSTEM_DATABASES.includes(name)).sort();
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
  '\n\n## Dialect Specifics\nYou are connected to Percona Server for MySQL, a drop-in MySQL 8 server with extra enterprise features. ' +
  'Write MySQL 8 SQL: quote identifiers with backticks, limit rows with LIMIT n OFFSET m, use window functions, common table expressions ' +
  '(WITH, WITH RECURSIVE), JSON functions (JSON_EXTRACT, ->>, JSON_TABLE) and EXPLAIN ANALYZE to check plans. ' +
  'There are no schemas inside a database: address objects as database.table. Use CONCAT() for strings. ' +
  'Percona-only SQL: when the userstat variable is ON, SHOW USER_STATISTICS, SHOW CLIENT_STATISTICS, SHOW TABLE_STATISTICS, ' +
  'SHOW INDEX_STATISTICS and SHOW THREAD_STATISTICS (also information_schema.USER_STATISTICS, TABLE_STATISTICS, INDEX_STATISTICS) ' +
  'tell which users, tables and indexes do the most work, and which indexes are never read. ' +
  'With the data masking component, mask_inner(s, left, right), mask_outer(s, left, right), mask_pan, mask_pan_relaxed, mask_ssn, ' +
  'mask_iban, mask_uk_nin, mask_canada_sin and mask_uuid hide parts of a value; gen_rnd_email(), gen_rnd_pan(), gen_rnd_ssn(), ' +
  'gen_rnd_us_phone(), gen_rnd_iban() and gen_range(low, high) make test data. ' +
  'Columns can be stored compressed: TEXT, BLOB, JSON or VARCHAR ... COLUMN_FORMAT COMPRESSED, optionally ' +
  'WITH COMPRESSION_DICTIONARY name after CREATE COMPRESSION_DICTIONARY name (\'common words\'). ' +
  'ENGINE=ROCKSDB makes a MyRocks table (write-optimised, compressed LSM storage, no foreign keys) where the MyRocks plugin is installed. ' +
  'With a keyring loaded, CREATE TABLE ... ENCRYPTION=\'Y\' encrypts a table at rest. ' +
  'LOCK TABLES FOR BACKUP takes a lightweight backup lock. KILL QUERY <id> stops a statement. ' +
  'Tables usually use InnoDB (Percona XtraDB) with primary and foreign keys and transactions.';

// Plugin and component names that tell which Percona features are on.
const AUDIT_PLUGINS = ['audit_log', 'audit_log_filter'];
const KEYRING_PLUGINS = ['keyring_file', 'keyring_vault', 'keyring_kmip', 'keyring_udf'];

// What the form's Check server button shows: the server version and which
// Percona Server features are switched on (thread pool, user statistics,
// audit log, data masking, keyring, MyRocks, compression dictionaries).
// Each part is read on its own, so a user without the privilege for one
// still gets the rest; a part that could not be read is null.
const serverInfo = async (conn) => {
  await validateServer(conn);
  let client = null;
  try {
    client = await connectNew({ ...toConfig(conn), database: undefined });
    const head = (await run(client, { sql: 'SELECT @@version AS version, @@version_comment AS comment' })).rows[0];
    const optional = async (sql) => {
      try {
        return (await run(client, { sql })).rows;
      } catch {
        return null;
      }
    };
    const variableRows = await optional(
      "SHOW GLOBAL VARIABLES WHERE Variable_name IN ('thread_handling', 'thread_pool_size', 'userstat', " +
        "'audit_log_policy', 'audit_log_handler', 'audit_log_filter_handler', 'performance_schema')",
    );
    const variables = new Map((variableRows || []).map((row) => [String(row.Variable_name).toLowerCase(), String(row.Value)]));
    const pluginRows = await optional("SELECT PLUGIN_NAME FROM information_schema.PLUGINS WHERE PLUGIN_STATUS = 'ACTIVE'");
    const plugins = pluginRows ? pluginRows.map((row) => String(row.PLUGIN_NAME).toLowerCase()) : null;
    const functionRows = await optional('SELECT UDF_NAME FROM performance_schema.user_defined_functions');
    const functions = functionRows ? functionRows.map((row) => String(row.UDF_NAME).toLowerCase()) : null;
    const keyringRows = await optional('SELECT STATUS_KEY, STATUS_VALUE FROM performance_schema.keyring_component_status');
    const engineRows = await optional("SELECT ENGINE, SUPPORT FROM information_schema.ENGINES WHERE ENGINE = 'ROCKSDB'");
    const dictionaryRows = await optional('SELECT COUNT(*) AS n FROM information_schema.COMPRESSION_DICTIONARY');

    const version = String(head.version || '');
    const comment = String(head.comment || '');
    const handling = variables.get('thread_handling') || null;
    const keyringStatus = new Map((keyringRows || []).map((row) => [String(row.STATUS_KEY), String(row.STATUS_VALUE)]));
    const keyring = [];
    if (/active/i.test(keyringStatus.get('Component_status') || '')) {
      keyring.push(keyringStatus.get('Implementation_name') || 'keyring component');
    }
    (plugins || []).filter((name) => KEYRING_PLUGINS.includes(name)).forEach((name) => keyring.push(name));
    const maskingFunctions = (functions || []).filter((name) => /^(mask_|gen_rnd_|gen_range|gen_blocklist|gen_dictionary)/.test(name));
    let masking = false;
    if (maskingFunctions.length) masking = 'component_masking_functions';
    else if (plugins && plugins.includes('data_masking')) masking = 'data_masking';
    else if (!functions) {
      // performance_schema needs a grant most users lack: try a masking
      // function instead (it only masks a constant).
      masking = (await optional("SELECT mask_inner('ab', 1, 0) AS m")) ? 'masking functions' : functions || plugins ? false : null;
    }
    const auditPlugin = (plugins || []).find((name) => AUDIT_PLUGINS.includes(name)) || null;
    return {
      version,
      comment,
      percona: /percona/i.test(comment),
      threadPool: handling ? { on: /pool-of-threads/i.test(handling), handling, size: Number(variables.get('thread_pool_size')) || null } : null,
      userstat: variables.has('userstat') ? /^(on|1)$/i.test(variables.get('userstat')) : null,
      audit: plugins
        ? {
            plugin: auditPlugin,
            policy: variables.get('audit_log_policy') || null,
            handler: variables.get('audit_log_handler') || variables.get('audit_log_filter_handler') || null,
          }
        : null,
      masking,
      maskingFunctions: maskingFunctions.length,
      // Without a grant on performance_schema the keyring component cannot
      // be seen: no keyring found then reads as unknown, not as none.
      keyring: keyringRows || keyring.length ? keyring : null,
      myrocks: engineRows ? engineRows.some((row) => /^(yes|default)$/i.test(String(row.SUPPORT))) : null,
      performanceSchema: variables.has('performance_schema') ? /^(on|1)$/i.test(variables.get('performance_schema')) : null,
      compressionDictionaries: dictionaryRows && dictionaryRows[0] ? Number(dictionaryRows[0].n) : null,
    };
  } catch (error) {
    throw new Error(messageOf(error));
  } finally {
    if (client) await closeConnection(client);
  }
};

exports.activate = (api) => {
  // From here on Studio can save, test and query Percona Server connections, show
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
  api.ipc.handle('percona:list-databases', async (_event, conn) => {
    try {
      return { ok: true, items: await listDatabases(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  // The form's Check server button: { ok: true, info } or { ok: false, error }.
  api.ipc.handle('percona:server-info', async (_event, conn) => {
    try {
      return { ok: true, info: await serverInfo(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('Percona Server connections are available');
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
  validate,
  validateServer,
  test,
  query,
  extractSchema,
  listDatabases,
  sameTarget,
  nameHint,
  agentHint,
  serverInfo,
  innodbTableName,
  perconaProperties,
  PRTYPE_COMPRESSED,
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
