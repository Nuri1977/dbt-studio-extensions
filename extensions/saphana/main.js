// Main-process half of the SAP HANA extension: how Studio reaches SAP HANA
// (SAP HANA Cloud, an on-premise SAP HANA 2.0 system, or SAP HANA Express).
//
// Queries go through hdb, SAP's pure-JavaScript driver for SAP HANA's SQL
// protocol. It is bundled into vendor/hdb.js, so the extension has no native
// parts and installs as it is. `.build/` holds what rebuilds that file.
//
// A saved connection looks like:
//   { type: 'saphana', name, host, port, username, password, database,
//     schema, ssl, trustServerCertificate }
//
// SAP HANA Cloud listens on port 443 and needs TLS. SAP HANA Express answers
// on 39017 (system database) or 39041 (the HXE tenant's own SQL port), with
// no TLS by default. `database` is the tenant database name, needed only
// when connecting through the system database's port. The schema defaults
// to the user's own schema, which SAP HANA names after the user (upper case).

const DEFAULT_PORT = 443;
const CLIENT_IDLE_MS = 5 * 60 * 1000;
const CONNECT_TIMEOUT_MS = 30000;
// SAP HANA Cloud's database is always H00; dbt needs some database name.
const CLOUD_DATABASE = 'H00';
// Schemas SAP HANA keeps for itself; not shown in the Data tree or the schema
// picker. Also left out: schemas whose name or owner starts with _SYS, schemas
// owned by SYS, SAP's own SAP_* schemas and HDI containers' #DI schemas. The
// connection's own schema is always shown.
const SYSTEM_SCHEMAS = ['SYS', 'SYSTEM', 'PUBLIC', 'UIS', 'HANA_XS_BASE', 'SAPDBCTRL'];

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'saphana',
  displayName: 'SAP HANA',
  aliases: ['hana', 'hanacloud', 'sap-hana'],
  capabilities: { dbt: true },
  // Unquoted names are stored in upper case.
  sql: { rules: { quote: 'double', folding: 'upper', limit: 'limit' } },
};

const hostOf = (conn) => String(conn.host || '').trim();
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const userOf = (conn) => String(conn.username || '').trim();
const databaseOf = (conn) => String(conn.database || '').trim();
// The user's own schema: SAP HANA folds an unquoted user name to upper case.
const schemaOf = (conn) => String(conn.schema || '').trim() || userOf(conn).toUpperCase();
const isTemplated = (value) => typeof value === 'string' && value.includes('{{');
const quoteIdent = (name) => `"${String(name).replace(/"/g, '""')}"`;
const quoteText = (text) => `'${String(text).replace(/'/g, "''")}'`;
// Studio sets db-password-<name> before a dbt command only when the keystore
// holds a password. dbt stops on an env_var that is not set, so the password
// reference gets an empty default: {{ env_var("db-password-x", "") }}.
const withEmptyDefault = (ref) =>
  typeof ref === 'string' ? ref.replace(/^\{\{\s*env_var\((["'])([^"']+)\1\)\s*\}\}$/, '{{ env_var("$2", "") }}') : ref;

// ------------------------------------------------------------------ dbt

// The adapter `dbt-saphanacloud` (type `saphanacloud`), made by SAP. Its
// profile takes host, port, user, password, database and schema. dbt itself
// requires a database name; SAP HANA addresses objects as schema.object, so
// it is the tenant name when one is set and H00 (SAP HANA Cloud's) otherwise.
// The profile has no TLS setting. It runs on the v1 (Python) engine.
const dbtSupport = {
  adapterType: 'saphanacloud',
  adapterPackage: 'dbt-saphanacloud',
  toProfileOutput: (conn, refs) => ({
    type: 'saphanacloud',
    host: hostOf(conn),
    port: portOf(conn),
    user: refs.env('user'),
    password: withEmptyDefault(refs.env('password')),
    database: databaseOf(conn) || CLOUD_DATABASE,
    schema: schemaOf(conn),
    threads: 4,
  }),
  // For a dbt project that is cloned or imported: the connection settings
  // of its profiles.yml. Secrets are asked for.
  fromProfileOutput: (output) => {
    const user = output.user || output.username;
    const port = Number(output.port) || DEFAULT_PORT;
    const database = String(output.database || '').trim();
    const result = {
      host: output.host,
      port,
      // H00 is what this extension writes for "no tenant name".
      database: database.toUpperCase() === CLOUD_DATABASE || isTemplated(database) ? '' : database,
      schema: isTemplated(output.schema) ? '' : output.schema || '',
      // SAP HANA Cloud (port 443) needs TLS.
      ssl: port === 443 || output.encrypt === true || /^(true|yes|1)$/i.test(String(output.encrypt || '')),
      trustServerCertificate: false,
    };
    if (user && !isTemplated(user)) result.username = user;
    return result;
  },
};

// ------------------------------------------------------------- Rosetta

// SAP's JDBC driver (com.sap.db.jdbc.Driver, Maven com.sap.cloud.db.jdbc:ngdbc)
// takes the tenant, TLS and the current schema as URL properties. The user
// name and password are not in the URL: Studio writes them to main.conf as
// `${db-user-<name>}` and `${db-password-<name>}`.
const rosettaSupport = {
  toJdbcUrl: (conn) => {
    const properties = [];
    if (databaseOf(conn)) properties.push(`databaseName=${encodeURIComponent(databaseOf(conn))}`);
    if (conn.ssl) properties.push('encrypt=true', `validateCertificate=${conn.trustServerCertificate ? 'false' : 'true'}`);
    if (schemaOf(conn)) properties.push(`currentschema=${encodeURIComponent(schemaOf(conn))}`);
    return `jdbc:sap://${hostOf(conn)}:${portOf(conn)}/${properties.length ? `?${properties.join('&')}` : ''}`;
  },
};

// ------------------------------------------------------------ the driver

let driver = null;
const loadDriver = () => {
  if (!driver) driver = require('./vendor/hdb.js');
  return driver;
};

// The hdb settings of a saved connection. TLS uses the computer's trusted
// certificates (SAP HANA Cloud's are among them). hdb turns TLS on by itself
// for port 443.
const toConfig = (conn) => {
  const config = {
    host: hostOf(conn),
    port: portOf(conn),
    user: userOf(conn),
    password: conn.password || '',
    // Not a driver setting: the schema set once the session is open.
    schema: schemaOf(conn),
  };
  if (databaseOf(conn)) config.databaseName = databaseOf(conn);
  if (conn.ssl) {
    config.useTLS = true;
    config.rejectUnauthorized = !conn.trustServerCertificate;
  }
  return config;
};

const run = (client, sql, options = {}) =>
  new Promise((resolve, reject) => {
    client.exec(sql, { rowsAsArray: true, rowsWithMetadata: true, ...options }, (error, ...results) =>
      error ? reject(error) : resolve(results),
    );
  });

const closeClient = (client) => {
  try {
    client.close();
  } catch {
    // Already closed.
  }
};

const connectNew = (config) =>
  new Promise((resolve, reject) => {
    const { schema, ...settings } = config;
    const client = loadDriver().createClient(settings);
    // A connection the server drops later must not stop Studio; the client
    // is simply not reused (see acquire).
    client.on('error', () => {});
    let settled = false;
    // hdb has no connect timeout of its own: a firewall that drops packets
    // (SAP HANA Cloud's allowed IP addresses) would otherwise hang.
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      closeClient(client);
      reject(Object.assign(new Error(`No answer from ${config.host}:${config.port} within ${CONNECT_TIMEOUT_MS / 1000} seconds`), { code: 'ETIMEDOUT' }));
    }, CONNECT_TIMEOUT_MS);
    if (timer.unref) timer.unref();
    client.connect(async (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) {
        closeClient(client);
        reject(error);
        return;
      }
      // Unqualified names find the connection's schema. A schema that does
      // not exist yet (dbt creates it on the first run) keeps the user's own.
      if (schema) {
        try {
          await run(client, `SET SCHEMA ${quoteIdent(schema)}`);
        } catch {
          // Keep the default schema.
        }
      }
      // Stop names the session by this id (see query).
      try {
        const [rows] = await run(client, 'SELECT CURRENT_CONNECTION FROM DUMMY');
        client.connectionId = rows && rows[0] ? rows[0][0] : null;
      } catch {
        client.connectionId = null;
      }
      resolve(client);
    });
  });

// One client per distinct connection settings, reused for queries; a
// client unused for five minutes is closed. Statements on one client run
// one after the other, as in hdbsql.
const clients = new Map();
let sweeper = null;

const forgetClient = async (key) => {
  const entry = clients.get(key);
  if (!entry) return;
  clients.delete(key);
  try {
    closeClient(await entry.client);
  } catch {
    // It never connected.
  }
};

const sweep = () => {
  const now = Date.now();
  for (const [key, entry] of clients) {
    if (entry.active === 0 && now - entry.lastUsed > CLIENT_IDLE_MS) forgetClient(key);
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
        // A connection the server closed (idle timeout, a restart) is not
        // reused; the next statement opens a new one.
        const forget = () => {
          if (clients.get(key) === entry) clients.delete(key);
        };
        client.on('error', forget);
        client.on('close', forget);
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
  const drop = () => {
    if (clients.get(key) === entry) forgetClient(key);
  };
  return { client: entry.client, config: entry.config, release, drop };
};

const closeAllClients = async () => {
  if (sweeper) {
    clearInterval(sweeper);
    sweeper = null;
  }
  await Promise.all(Array.from(clients.keys()).map(forgetClient));
};

// Errors in words a user can act on.
const NETWORK = /\[ ([^\s\]]+):(\d+) - (.*) \]/;
const messageOf = (error) => {
  if (!error) return 'Unknown error';
  const text = error.message || String(error);
  // hdb wraps network errors: "Could not connect to any host: [ h:p - why ]".
  const network = NETWORK.exec(text);
  const where = network ? `${network[1]}:${network[2]}` : `${error.address || error.hostname || 'the host'}:${error.port || ''}`;
  if (error.code === 'ECONNREFUSED' || /ECONNREFUSED/.test(text)) {
    return `Nothing answers at ${where}. Is SAP HANA running on this port? (SAP HANA Cloud: 443; SAP HANA Express: 39041 for the tenant, 39017 for the system database)`;
  }
  if (error.code === 'ENOTFOUND' || /ENOTFOUND/.test(text)) {
    const host = network ? network[1] : error.hostname || '';
    return `The host ${host} was not found`;
  }
  if (error.code === 'ETIMEDOUT' || /ETIMEDOUT/.test(text)) {
    return `${network ? `No answer from ${where}` : text}. On SAP HANA Cloud, check that this computer's IP address is allowed (the instance's Connections setting).`;
  }
  if (error.code === 'EHDBTIMEOUT' || error.code === 'EHDBINIT' || /initialization reply|ECONNRESET/.test(text)) {
    const why = network ? `${network[3]} (${where})` : text;
    return `${why}. Does the server expect TLS? SAP HANA Cloud needs Use TLS.`;
  }
  if (/self[- ]signed|unable to verify|UNABLE_TO_|CERT_/i.test(`${error.code || ''} ${text}`)) {
    return `${text}. For a self-signed certificate, turn on Trust the server certificate.`;
  }
  // 10: authentication failed. 414: the password must be changed first.
  if (error.code === 10) return `${text}. Check the user name and password.`;
  if (error.code === 414) return `${text}. Sign in once with hdbsql or SAP HANA Database Explorer to set a new password.`;
  return text;
};

// SAP HANA's type codes (hdb's TypeCode) whose values come back as Buffers
// but hold text: CLOB, NCLOB, TEXT, and their disk-based forms.
const TEXT_LOBS = [25, 26, 51, 52, 72, 73];

// A value as the result grid can show it. Integers beyond 2^53, DECIMAL,
// dates, times and timestamps already come from hdb as the text SAP HANA
// sent, so nothing is rounded or shifted into the computer's time zone.
const toCell = (value, dataType) => {
  if (Buffer.isBuffer(value)) {
    return TEXT_LOBS.includes(dataType) ? value.toString('utf8') : `0x${value.toString('hex').toUpperCase()}`;
  }
  if (value instanceof Date) return value.toISOString();
  if (value !== null && typeof value === 'object') return JSON.stringify(value);
  return value;
};

// Column names for a row object: SQL allows repeated ones (SELECT 1, 1).
const uniqueNames = (fields) => {
  const seen = new Map();
  return fields.map((field, index) => {
    const base = field && (field.columnDisplayName || field.name) ? field.columnDisplayName || field.name : `column${index + 1}`;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
};

// What one statement gave: hdb answers a query with its rows (and their
// metadata), DML with the number of rows it changed, DDL with nothing, and
// a procedure call with its output parameters and then its result sets.
const toResult = (results) => {
  const sets = results.filter((item) => Array.isArray(item) && Array.isArray(item.metadata));
  const rows = sets[sets.length - 1];
  if (!rows) {
    const affected = typeof results[0] === 'number' ? results[0] : 0;
    return { success: true, data: [], fields: [], rowCount: affected };
  }
  const { metadata } = rows;
  const names = uniqueNames(metadata);
  const data = rows.map((row) =>
    Object.fromEntries(names.map((name, index) => [name, toCell(row[index], metadata[index].dataType)])),
  );
  return {
    success: true,
    data,
    fields: names.map((name, index) => ({ name, type: metadata[index].dataType })),
    rowCount: data.length,
  };
};

// ----------------------------------------------------- what Studio calls

// Host, port and user: enough to reach the server (the schema picker).
const validateServer = async (conn) => {
  if (!hostOf(conn)) throw new Error('Host is required');
  if (conn.port !== undefined && conn.port !== '' && conn.port !== null) {
    const port = Number(conn.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Port must be a number between 1 and 65535');
    }
  }
  if (!userOf(conn)) throw new Error('User is required');
};

// A saved connection: also a schema name SET SCHEMA can take.
const validate = async (conn) => {
  await validateServer(conn);
  if (/"/.test(schemaOf(conn))) throw new Error('The schema name cannot contain double quotes');
};

// The test opens its own connection, so new settings are really tried.
const test = async (conn) => {
  await validate(conn);
  let client = null;
  try {
    client = await connectNew(toConfig(conn));
    const [rows] = await run(client, 'SELECT 1 AS OK FROM DUMMY');
    return Boolean(rows && rows[0] && Number(rows[0][0]) === 1);
  } catch (error) {
    throw new Error(messageOf(error));
  } finally {
    if (client) closeClient(client);
  }
};

// 139: "current operation cancelled by request".
const CANCELLED = 139;

const query = async (conn, studioSql, ctx) => {
  const statements = splitStatements(studioPaging(studioSql));
  let cancelled = false;
  let handle = null;
  try {
    handle = acquire(conn);
    const client = await handle.client;
    if (ctx && ctx.onCancelable) {
      // A running statement is stopped from a second connection with ALTER
      // SYSTEM CANCEL SESSION, by the connection id the first connection
      // read when it opened. The first connection stays open for the next
      // statement. If SAP HANA refuses the cancel (the user may cancel only
      // its own sessions, or needs SESSION ADMIN), the first connection is
      // closed instead, which ends the statement on the server.
      const { config, drop } = handle;
      ctx.onCancelable(async () => {
        cancelled = true;
        let other = null;
        try {
          other = await connectNew({ ...config, schema: undefined });
          await run(other, `ALTER SYSTEM CANCEL SESSION ${quoteText(client.connectionId)}`);
        } catch {
          drop();
        } finally {
          if (other) closeClient(other);
        }
      });
    }
    let result = { success: true, data: [], fields: [], rowCount: 0 };
    // SAP HANA runs one statement per call: several in one run go one after
    // the other, and the grid shows the last one.
    for (const sql of statements) {
      if (cancelled) break;
      result = toResult(await run(client, sql));
    }
    return cancelled ? { success: false, error: 'Query cancelled' } : result;
  } catch (error) {
    return { success: false, error: cancelled || (error && error.code === CANCELLED) ? 'Query cancelled' : messageOf(error) };
  } finally {
    if (handle) handle.release();
  }
};

// Readable type names: DECIMAL(10,2), NVARCHAR(40), BIGINT.
const SIZED = ['VARCHAR', 'NVARCHAR', 'CHAR', 'NCHAR', 'ALPHANUM', 'SHORTTEXT', 'VARBINARY', 'BINARY', 'REAL_VECTOR'];
const typeLabel = (row) => {
  const name = String(row.DATA_TYPE_NAME || '');
  const length = row.LENGTH === null || row.LENGTH === undefined ? null : Number(row.LENGTH);
  const scale = row.SCALE === null || row.SCALE === undefined ? null : Number(row.SCALE);
  if (name === 'DECIMAL' && length && scale !== null) return `DECIMAL(${length},${scale})`;
  if (SIZED.includes(name) && length) return `${name}(${length})`;
  return name;
};

// The schemas this extension shows: SAP HANA's own are left out, the
// connection's own schema is always kept.
const userSchemas = (conn) => `
SELECT SCHEMA_NAME FROM SYS.SCHEMAS
 WHERE (SCHEMA_NAME NOT IN (${SYSTEM_SCHEMAS.map(quoteText).join(', ')})
        AND SCHEMA_NAME NOT LIKE '\\_SYS%' ESCAPE '\\'
        AND SCHEMA_NAME NOT LIKE 'SAP\\_%' ESCAPE '\\'
        AND SCHEMA_NAME NOT LIKE '%#DI'
        AND SCHEMA_OWNER <> 'SYS'
        AND SCHEMA_OWNER NOT LIKE '\\_SYS%' ESCAPE '\\')
    OR SCHEMA_NAME = ${quoteText(schemaOf(conn))}`;

// Table columns and view columns, from SYS.TABLE_COLUMNS and
// SYS.VIEW_COLUMNS, with the kind of object they belong to.
const columnsSql = (conn) => `
SELECT C.SCHEMA_NAME, C.TABLE_NAME, 'TABLE' AS OBJECT_TYPE, C.COLUMN_NAME, C.POSITION,
       C.DATA_TYPE_NAME, C.LENGTH, C.SCALE, C.IS_NULLABLE, C.GENERATION_TYPE
  FROM SYS.TABLE_COLUMNS C
  JOIN SYS.TABLES T ON T.SCHEMA_NAME = C.SCHEMA_NAME AND T.TABLE_NAME = C.TABLE_NAME
 WHERE T.IS_SYSTEM_TABLE = 'FALSE' AND C.SCHEMA_NAME IN (${userSchemas(conn)})
UNION ALL
SELECT SCHEMA_NAME, VIEW_NAME AS TABLE_NAME, 'VIEW' AS OBJECT_TYPE, COLUMN_NAME, POSITION,
       DATA_TYPE_NAME, LENGTH, SCALE, IS_NULLABLE, NULL AS GENERATION_TYPE
  FROM SYS.VIEW_COLUMNS
 WHERE SCHEMA_NAME IN (${userSchemas(conn)})
 ORDER BY 1, 2, 5`;

// Primary keys from SYS.CONSTRAINTS, foreign keys from
// SYS.REFERENTIAL_CONSTRAINTS.
const keysSql = (conn) => `
SELECT SCHEMA_NAME, TABLE_NAME, COLUMN_NAME, POSITION, CONSTRAINT_NAME, 'PRIMARY KEY' AS CONSTRAINT_TYPE,
       NULL AS REFERENCED_SCHEMA_NAME, NULL AS REFERENCED_TABLE_NAME, NULL AS REFERENCED_COLUMN_NAME
  FROM SYS.CONSTRAINTS
 WHERE IS_PRIMARY_KEY = 'TRUE' AND SCHEMA_NAME IN (${userSchemas(conn)})
UNION ALL
SELECT SCHEMA_NAME, TABLE_NAME, COLUMN_NAME, POSITION, CONSTRAINT_NAME, 'FOREIGN KEY' AS CONSTRAINT_TYPE,
       REFERENCED_SCHEMA_NAME, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME
  FROM SYS.REFERENTIAL_CONSTRAINTS
 WHERE SCHEMA_NAME IN (${userSchemas(conn)})`;

// Rows of hdb arrays as objects, by the column names of the query.
const asObjects = (rows) => {
  const names = (rows.metadata || []).map((column) => column.columnDisplayName);
  return rows.map((row) => Object.fromEntries(names.map((name, index) => [name, row[index]])));
};

// The tables and views of every user schema, with primary keys, foreign keys
// and identity columns.
const extractSchema = async (conn) => {
  const handle = acquire(conn);
  try {
    const client = await handle.client;
    const columns = asObjects((await run(client, columnsSql(conn)))[0] || []);
    const keys = asObjects((await run(client, keysSql(conn)))[0] || []);
    const columnKey = (row) => `${row.SCHEMA_NAME}.${row.TABLE_NAME}.${row.COLUMN_NAME}`;
    const primary = new Map();
    const foreign = new Map();
    keys.forEach((row) => {
      if (row.CONSTRAINT_TYPE === 'PRIMARY KEY') {
        primary.set(columnKey(row), Number(row.POSITION));
      } else if (row.REFERENCED_TABLE_NAME) {
        const list = foreign.get(columnKey(row)) || [];
        list.push({
          name: row.CONSTRAINT_NAME,
          schema: row.REFERENCED_SCHEMA_NAME,
          tableName: row.REFERENCED_TABLE_NAME,
          columnName: row.REFERENCED_COLUMN_NAME,
          keySeq: Number(row.POSITION),
        });
        foreign.set(columnKey(row), list);
      }
    });
    const tables = new Map();
    columns.forEach((row) => {
      const key = `${row.SCHEMA_NAME}.${row.TABLE_NAME}`;
      if (!tables.has(key)) {
        tables.set(key, {
          name: row.TABLE_NAME,
          type: row.OBJECT_TYPE === 'VIEW' ? 'VIEW' : 'TABLE',
          schema: row.SCHEMA_NAME,
          columns: [],
        });
      }
      const sequence = primary.get(columnKey(row)) || 0;
      const length = Number(row.LENGTH) || 0;
      tables.get(key).columns.push({
        name: row.COLUMN_NAME,
        typeName: typeLabel(row),
        ordinalPosition: Number(row.POSITION),
        primaryKeySequenceId: sequence,
        columnDisplaySize: length,
        scale: Number(row.SCALE) || 0,
        precision: row.DATA_TYPE_NAME === 'DECIMAL' ? length : 0,
        columnProperties: [],
        autoincrement: /IDENTITY/i.test(String(row.GENERATION_TYPE || '')),
        primaryKey: sequence > 0,
        nullable: row.IS_NULLABLE === 'TRUE' || row.IS_NULLABLE === true,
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

// The schemas the user can see, for the form's schema picker.
const listSchemas = async (conn) => {
  await validateServer(conn);
  let client = null;
  try {
    client = await connectNew({ ...toConfig(conn), schema: undefined });
    const [rows] = await run(client, `${userSchemas(conn)}\n ORDER BY SCHEMA_NAME`);
    return rows.map((row) => String(row[0]));
  } catch (error) {
    throw new Error(messageOf(error));
  } finally {
    if (client) closeClient(client);
  }
};

const sameTarget = (a, b) =>
  hostOf(a).toLowerCase() === hostOf(b).toLowerCase() &&
  portOf(a) === portOf(b) &&
  databaseOf(a).toUpperCase() === databaseOf(b).toUpperCase();

const nameHint = (conn) => (conn.schema && String(conn.schema).trim()) || databaseOf(conn) || hostOf(conn) || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to SAP HANA (SAP HANA Cloud or SAP HANA 2.0), an in-memory column-store database. ' +
  'Quote identifiers with double quotes; unquoted names are stored in UPPER CASE, so "MyTable" and MYTABLE differ. ' +
  'Limit rows with LIMIT n OFFSET m (or SELECT TOP n). Objects are SCHEMA.OBJECT; a user has its own schema of the same name. ' +
  'A FROM clause is required: use the one-row table DUMMY (SELECT CURRENT_DATE FROM DUMMY). ' +
  'Tables are COLUMN tables by default (CREATE COLUMN TABLE); identity columns are BIGINT GENERATED BY DEFAULT AS IDENTITY. ' +
  'Types: NVARCHAR(n) for text, DECIMAL(p,s), BIGINT, DOUBLE, DATE, TIMESTAMP, SECONDDATE, BOOLEAN, NCLOB, VARBINARY. ' +
  'Strings concatenate with || or CONCAT(); dates with ADD_DAYS, ADD_MONTHS, DAYS_BETWEEN, SECONDS_BETWEEN, TO_DATE, TO_VARCHAR(d, \'YYYY-MM-DD\'), EXTRACT. ' +
  'Upserts use UPSERT ... WITH PRIMARY KEY or MERGE INTO; procedural code goes in DO BEGIN ... END blocks (SQLScript). ' +
  'The catalog is in SYS: TABLES, VIEWS, TABLE_COLUMNS, VIEW_COLUMNS, CONSTRAINTS, REFERENTIAL_CONSTRAINTS; monitoring views start with M_.';

exports.activate = (api) => {
  // From here on Studio can save, test and query SAP HANA connections, show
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
  // The form's schema picker. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('saphana:list-schemas', async (_event, conn) => {
    try {
      return { ok: true, items: await listSchemas(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('SAP HANA connections are available');
};

exports.deactivate = () => closeAllClients();

// ------------------------------------------------ reading SQL text
// Walks `sql` outside strings, quoted names and comments, and calls
// visit(kind, start, end) for each word ('word') and each other character
// ('char'), with the depth of parentheses.
function scan(sql, visit) {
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
      // SAP HANA doubles a quote inside a string or a quoted name.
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
    } else if (/[A-Za-z_]/.test(c)) {
      let j = i;
      while (j < sql.length && /[A-Za-z0-9_$#]/.test(sql[j])) j += 1;
      visit('word', i, j, depth);
      i = j;
    } else {
      if (c === '(') depth += 1;
      visit('char', i, i + 1, depth);
      if (c === ')') depth -= 1;
      i += 1;
    }
  }
}

// The words of `sql` outside parentheses, strings and comments, upper case.
function topLevelWords(sql) {
  const words = [];
  scan(sql, (kind, start, end, depth) => {
    if (kind === 'word' && depth === 0) words.push(sql.slice(start, end).toUpperCase());
  });
  return words;
}

// The statements of a run, split at semicolons. A semicolon inside a
// string, a comment, or a SQLScript block (DO BEGIN ... END, CREATE
// PROCEDURE ... BEGIN ... END) does not end a statement. CASE ... END counts
// as a block; END IF, END FOR, END WHILE and END LOOP close no BEGIN.
function splitStatements(sql) {
  if (typeof sql !== 'string') return [sql];
  const statements = [];
  let blocks = 0;
  let from = 0;
  // Set right after an END that closed a block, until the next word.
  let closed = false;
  scan(sql, (kind, start, end) => {
    if (kind === 'word') {
      const word = sql.slice(start, end).toUpperCase();
      const afterEnd = closed;
      closed = false;
      // END IF / END FOR / END WHILE / END LOOP closed no BEGIN or CASE;
      // END CASE closes the CASE counted when it opened.
      if (afterEnd && ['IF', 'FOR', 'WHILE', 'LOOP'].includes(word)) blocks += 1;
      else if (afterEnd && word === 'CASE') return;
      else if (word === 'BEGIN' || word === 'CASE') blocks += 1;
      else if (word === 'END' && blocks > 0) {
        blocks -= 1;
        closed = true;
      }
    } else if (!/\s/.test(sql[start])) {
      closed = false;
      if (sql[start] === ';' && blocks === 0) {
        statements.push(sql.slice(from, start));
        from = end;
      }
    }
  });
  statements.push(sql.slice(from));
  // Pieces with nothing but blanks and comments are left out.
  const kept = statements.map((piece) => piece.trim()).filter((piece) => stripComments(piece).trim() !== '');
  return kept.length ? kept : [sql];
}

function stripComments(sql) {
  return sql.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?(\*\/|$)/g, '');
}

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a SELECT with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// A derived table does not keep the order of an ORDER BY inside it, so the
// cap is put on the query itself instead (SAP HANA takes LIMIT n). A query
// that already limits its rows (LIMIT, TOP, OFFSET, FETCH) or is not a
// SELECT is left wrapped.

const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;

function studioPaging(sql) {
  if (typeof sql !== 'string') return sql;
  const cap = ROW_CAP_WRAPPER.exec(sql);
  if (!cap) return sql;
  const body = cap[1].replace(/[\s;]+$/, '');
  const n = cap[2];
  const words = topLevelWords(body);
  if (!['SELECT', 'WITH'].includes(words[0])) return sql;
  if (['LIMIT', 'TOP', 'FETCH', 'OFFSET'].some((word) => words.includes(word))) return sql;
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
  listSchemas,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  uniqueNames,
  typeLabel,
  toCell,
  toResult,
  withEmptyDefault,
  studioPaging,
  splitStatements,
  topLevelWords,
  closeAllClients,
  clients,
  SYSTEM_SCHEMAS,
  setDriver: (fake) => {
    driver = fake;
  },
};
