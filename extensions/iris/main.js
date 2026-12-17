// Main-process half of the InterSystems IRIS extension: how Studio reaches
// IRIS (InterSystems IRIS, IRIS for Health, IRIS Community Edition in
// Docker, or a cloud deployment).
//
// Queries go to the superserver (port 1972) through xdbc.js, a small
// client for the xDBC protocol that IRIS's own JDBC, ODBC and Python
// drivers use, written in plain JavaScript on Node's net and tls modules.
// So the extension has no driver to bundle and installs as it is. Results
// come in ODBC mode (dates as 'YYYY-MM-DD', NULL as null), as in any SQL
// client.
//
// A saved connection looks like:
//   { type: 'iris', name, host, port, namespace, username, password,
//     schema, ssl, trustServerCertificate, showSystemSchemas }
//
// IRIS has namespaces (dbt's `database`) and schemas inside each one.

const xdbc = require('./xdbc.js');

const DEFAULT_PORT = 1972;
const DEFAULT_NAMESPACE = 'USER';
const DEFAULT_SCHEMA = 'SQLUser';
const CONNECT_TIMEOUT_MS = 30000;
// How long a stopped statement may take to end before its connection is
// dropped.
let stopGraceMs = 3000;
// A stream column (LONGVARCHAR) shows at most this many bytes in a grid.
const STREAM_PREVIEW_BYTES = 65536;
const APP_NAME = 'rosetta-dbt-studio';

// Schemas IRIS keeps for itself (its class library, interoperability,
// the SQL catalog); left out of the Data tree and the schema picker unless
// the connection asks for them.
const isSystemSchema = (name) => {
  const text = String(name || '');
  return (
    text.startsWith('%') ||
    /^Ens($|_|Lib|Portal)/i.test(text) ||
    /^INFORMATION_SCHEMA$/i.test(text)
  );
};

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'iris',
  displayName: 'InterSystems IRIS',
  aliases: ['intersystems-iris', 'intersystems', 'iris-community', 'iris-for-health', 'irisdb'],
  capabilities: { dbt: true },
  sql: { rules: { quote: 'double', folding: 'none', limit: 'top' } },
  lineageDialect: 'generic',
};

const isSecure = (conn) => conn.ssl === true;
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const hostOf = (conn) => String(conn.host || '').trim();
const namespaceOf = (conn) => String(conn.namespace || '').trim() || DEFAULT_NAMESPACE;
const schemaOf = (conn) => String(conn.schema || '').trim() || DEFAULT_SCHEMA;
const isTemplated = (value) => typeof value === 'string' && value.includes('{{');
// Studio sets db-password-<name> before a dbt command only when the keystore
// holds a password. dbt stops on an env_var that is not set, so the password
// reference gets an empty default: {{ env_var("db-password-x", "") }}.
const withEmptyDefault = (ref) =>
  typeof ref === 'string' ? ref.replace(/^\{\{\s*env_var\((["'])([^"']+)\1\)\s*\}\}$/, '{{ env_var("$2", "") }}') : ref;

// ------------------------------------------------------------------ dbt

// The adapter `dbt-iris` (type `iris`), from the InterSystems developer
// community. Its profile takes hostname, port, namespace, username,
// password and schema; dbt's `database` is the namespace. It connects to
// the superserver through intersystems-irispython and runs on the v1
// (Python) engine.
const dbtSupport = {
  adapterType: 'iris',
  adapterPackage: 'dbt-iris',
  toProfileOutput: (conn, refs) => ({
    type: 'iris',
    hostname: hostOf(conn),
    port: portOf(conn),
    namespace: namespaceOf(conn),
    username: refs.env('user'),
    password: withEmptyDefault(refs.env('password')),
    schema: schemaOf(conn),
    threads: 4,
  }),
  // For a dbt project that is cloned or imported: the connection settings
  // of its profiles.yml. Secrets are asked for.
  fromProfileOutput: (output) => {
    const user = output.username || output.user;
    const result = {
      host: output.hostname || output.host || output.server,
      port: Number(output.port) || DEFAULT_PORT,
      namespace: output.namespace || output.database || DEFAULT_NAMESPACE,
      schema: output.schema || DEFAULT_SCHEMA,
      ssl: false,
      trustServerCertificate: false,
    };
    if (user && !isTemplated(user)) result.username = user;
    return result;
  },
};

// ------------------------------------------------------------- Rosetta

// The InterSystems JDBC driver (com.intersystems.jdbc.IRISDriver, Maven
// com.intersystems:intersystems-jdbc). The user name and password are not
// in the URL: Studio writes them to main.conf as `${db-user-<name>}` and
// `${db-password-<name>}`.
const rosettaSupport = {
  toJdbcUrl: (conn) => `jdbc:IRIS://${hostOf(conn)}:${portOf(conn)}/${namespaceOf(conn)}`,
};

// --------------------------------------------------------- connections

// Opens a connection and signs in. Replaced in the tests.
const realConnect = (conn) =>
  xdbc.connect({
    host: hostOf(conn),
    port: portOf(conn),
    namespace: namespaceOf(conn),
    user: conn.username || '',
    password: conn.password || '',
    tls: isSecure(conn) ? { rejectUnauthorized: conn.trustServerCertificate !== true } : false,
    timeoutMs: CONNECT_TIMEOUT_MS,
    appName: APP_NAME,
  });

let connector = null;
const open = (conn) => (connector || realConnect)(conn);

// Runs fn with a connection of its own and closes it afterwards.
const withConnection = async (conn, fn) => {
  const handle = await open(conn);
  try {
    return await fn(handle);
  } finally {
    await handle.close();
  }
};

// ------------------------------------------------------------- results

// $HOROLOG day 0 is 1840-12-31.
const HOROLOG_EPOCH_MS = Date.UTC(1840, 11, 31);
const pad = (n, width = 2) => String(n).padStart(width, '0');

const horologDate = (days) => {
  const date = new Date(HOROLOG_EPOCH_MS + Number(days) * 86400000);
  const year = date.getUTCFullYear();
  return `${year < 0 ? '-' : ''}${pad(Math.abs(year), 4)}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
};

// Seconds of the day (perhaps with a fraction) as HH:MM:SS[.fff].
const horologTime = (seconds) => {
  const text = String(seconds);
  const [whole, fraction] = text.split('.');
  const total = Number(whole) || 0;
  const clock = `${pad(Math.floor(total / 3600))}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
  return fraction ? `${clock}.${fraction}` : clock;
};

// %Library.PosixTime: microseconds since 1970 (no time zone), stored with
// a flag bit; shown as 'YYYY-MM-DD HH:MM:SS[.ffffff]'.
const posixTimestamp = (value) => {
  let n = BigInt(value);
  n = n > 0n ? n ^ 0x1000000000000000n : n | 0xf000000000000000n;
  const micros = ((n % 1000000n) + 1000000n) % 1000000n;
  const seconds = (n - micros) / 1000000n;
  const date = new Date(Number(seconds) * 1000);
  const year = date.getUTCFullYear();
  const clock = `${pad(year, 4)}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(
    date.getUTCMinutes(),
  )}:${pad(date.getUTCSeconds())}`;
  return micros ? `${clock}.${pad(micros, 6).replace(/0+$/, '')}` : clock;
};

// A decimal text with the column's scale, as '12.50' for NUMERIC(10,2):
// IRIS sends numbers canonical (12.5).
const withScale = (text, scale) => {
  if (!scale || scale < 1 || !/^-?\d+(\.\d+)?$/.test(text)) return text;
  const [whole, fraction = ''] = text.split('.');
  if (fraction.length >= scale) return text;
  return `${whole}.${fraction.padEnd(scale, '0')}`;
};

const T = xdbc.SQL_TYPE;
const INTEGER_TYPES = new Set([T.BIGINT, T.INTEGER, T.SMALLINT, T.TINYINT]);
const FLOAT_TYPES = new Set([T.DOUBLE, T.FLOAT, T.REAL]);
const DECIMAL_TYPES = new Set([T.NUMERIC, T.DECIMAL]);
const STREAM_TYPES = new Set([T.LONGVARCHAR, T.WLONGVARCHAR, T.LONGVARBINARY]);

// The text of a value as IRIS sent it ({ decimal } for a scaled number).
const plain = (value) => (value && typeof value === 'object' && 'decimal' in value ? value.decimal : value);

// One value of a column as the grid shows it. Whole numbers that fit in a
// JavaScript number become numbers; bigger ones and decimals stay text, so
// nothing is rounded.
const toCell = (value, column) => {
  if (value === null || value === undefined) return null;
  const type = column.type;
  if (type === T.DATE_HOROLOG) return horologDate(plain(value));
  if (type === T.TIME_HOROLOG) return horologTime(plain(value));
  if (type === T.TIMESTAMP_POSIX) return posixTimestamp(plain(value));
  if (type === T.BIT) return Number(plain(value)) === 1;
  if (FLOAT_TYPES.has(type)) return typeof value === 'number' ? value : Number(plain(value));
  if (INTEGER_TYPES.has(type) || DECIMAL_TYPES.has(type)) {
    const text = String(plain(value));
    if (typeof value === 'number' && Number.isInteger(value) && !(DECIMAL_TYPES.has(type) && column.scale > 0)) return value;
    if (/^-?\d+$/.test(text) && !(DECIMAL_TYPES.has(type) && column.scale > 0)) {
      const n = Number(text);
      return Number.isSafeInteger(n) ? n : text;
    }
    return DECIMAL_TYPES.has(type) ? withScale(text, column.scale) : text;
  }
  return typeof value === 'object' ? String(plain(value)) : value;
};

// A column's type for the grid: VARCHAR(40), NUMERIC(10,2), DATE...
const TYPE_LABELS = {
  [T.DATE_HOROLOG]: 'DATE',
  [T.TYPE_DATE]: 'DATE',
  [T.TIME_HOROLOG]: 'TIME',
  [T.TYPE_TIME]: 'TIME',
  [T.TIMESTAMP_POSIX]: 'TIMESTAMP',
  [T.TYPE_TIMESTAMP]: 'TIMESTAMP',
  [T.WVARCHAR]: 'VARCHAR',
  [T.WCHAR]: 'CHAR',
  [T.WLONGVARCHAR]: 'LONGVARCHAR',
  [T.GUID]: 'UNIQUEIDENTIFIER',
};
const typeLabel = (column) => {
  const base = TYPE_LABELS[column.type] || column.typeName || String(column.type);
  if ((base === 'VARCHAR' || base === 'CHAR') && column.precision > 0 && column.precision < 2147483647) {
    return `${base}(${column.precision})`;
  }
  if (DECIMAL_TYPES.has(column.type) && column.precision > 0) return `${base}(${column.precision},${column.scale || 0})`;
  return base;
};

// Column names for a row object: SQL allows repeated ones (SELECT 1, 1).
const uniqueNames = (columns) => {
  const seen = new Map();
  return columns.map((column, index) => {
    const base = column && column.name ? column.name : `column${index + 1}`;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
};

// The statements of a run: IRIS takes one at a time. Strings, quoted
// names and comments are not split.
function splitStatements(sql) {
  const statements = [];
  let start = 0;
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
    } else if (c === ';') {
      statements.push(sql.slice(start, i));
      start = i + 1;
      i += 1;
    } else {
      i += 1;
    }
  }
  statements.push(sql.slice(start));
  return statements.map((s) => s.trim()).filter((s) => s && !/^(--[^\n]*\n?|\/\*[\s\S]*?\*\/|\s)*$/.test(s));
}

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a SELECT with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// IRIS refuses an ORDER BY inside a derived table (without TOP), and
// LIMIT only exists from IRIS 2025.1 on. So the query runs as it is and
// the server is asked to stop after n rows (xDBC's maxRows), which keeps
// its order on every IRIS version.
const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;

const studioPaging = (sql) => {
  if (typeof sql !== 'string') return { sql, maxRows: 0 };
  const cap = ROW_CAP_WRAPPER.exec(sql);
  if (!cap) return { sql, maxRows: 0 };
  const body = cap[1].replace(/[\s;]+$/, '');
  if (!xdbc.isQuery(body) || splitStatements(body).length !== 1) return { sql, maxRows: 0 };
  return { sql: body, maxRows: Number(cap[2]) };
};

// ----------------------------------------------------- what Studio calls

// Host and user: enough to reach the server (the pickers).
const validateServer = async (conn) => {
  if (!hostOf(conn)) throw new Error('Host is required');
  if (conn.port !== undefined && conn.port !== '' && conn.port !== null) {
    const port = Number(conn.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Port must be a number between 1 and 65535');
    }
  }
  if (!conn.username || !String(conn.username).trim()) throw new Error('User is required');
};

const validate = async (conn) => {
  await validateServer(conn);
  if (!String(conn.namespace || '').trim()) throw new Error('Namespace is required');
};

// IRIS's error text, shortened to its SQLCODE and message:
//   [SQLCODE: <-30>:<Table or view not found>] [Location: <Prepare>]
//   [%msg: < Table 'SQLUSER.NOPE' not found>]
const irisMessage = (text) => {
  const source = String(text || '');
  const code = /\[SQLCODE:\s*<(-?\d+)>:<([^>]*)>\]/.exec(source);
  const detail = /\[%msg:\s*<\s*([\s\S]*?)>\]\s*$/.exec(source);
  if (!code) return source.trim();
  // The server appends its own hint comment to the statement it quotes.
  const msg = detail ? detail[1].replace(/\s*\/\*#OPTIONS[\s\S]*?\*\/\s*/g, ' ').trim() : '';
  return msg && msg !== code[2] ? `SQLCODE ${code[1]}: ${code[2]}. ${msg}` : `SQLCODE ${code[1]}: ${code[2]}`;
};

// Errors in words a user can act on.
const messageOf = (error) => {
  if (!error) return 'Unknown error';
  if (error.code === 'ECONNREFUSED') {
    return `Nothing answers at ${error.address || 'the host'}:${error.port || ''}. Is IRIS running, and is this its superserver port (1972 by default, not the web port 52773)?`;
  }
  if (error.code === 'ENOXDBC') {
    return `${error.address || 'The host'}:${error.port || ''} answers, but not as an IRIS superserver. Use the superserver port (1972 by default), not the web port (52773).`;
  }
  if (error.code === 'ENOTFOUND') return `The host ${error.hostname || error.address || ''} was not found`;
  if (error.code === 'ETIMEDOUT') return `Could not reach ${error.address || 'the host'}:${error.port || ''} within 30 seconds`;
  if (/self[- ]signed|unable to verify|certificate/i.test(error.message || '')) {
    return `${error.message}. For a server with its own certificate, tick "Trust the server certificate".`;
  }
  if (/Password change required/i.test(error.message || '')) {
    return 'IRIS wants a new password for this user before it lets it sign in (a new instance asks this of _SYSTEM / SYS). Change it in the Management Portal (System Administration > Security > Users) or with iris session, then try again.';
  }
  if (/Access Denied/i.test(error.message || '')) {
    return 'Access Denied: IRIS did not accept the user name or password, or the user may not use the namespace or the %Service_Bindings service.';
  }
  if (error.code === 'ECONNRESET' && !error.sqlcode) {
    return `${error.message}. Is "Use TLS" set to match the server's superserver?`;
  }
  return irisMessage(error.message || String(error));
};

// The test runs SELECT 1 with the connection's settings.
const test = async (conn) => {
  await validate(conn);
  try {
    return await withConnection(conn, async (handle) => {
      const { rows } = await handle.execute('SELECT 1 AS ok');
      return Boolean(rows[0] && Number(rows[0][0]) === 1);
    });
  } catch (error) {
    throw new Error(messageOf(error));
  }
};

// Stop: a second connection asks IRIS to cancel the SQL running in the
// first one's server process ($SYSTEM.SQL.CancelQuery); that statement then
// ends with SQLCODE -456. If it has not ended after a grace time, the
// connection is dropped.
const cancelOn = async (conn, jobNumber) => {
  if (!jobNumber) return false;
  try {
    return await withConnection(conn, async (side) => {
      const { rows } = await side.execute(`SELECT %SYSTEM.CancelQuery(${Number(jobNumber)}) AS cancelled`);
      return Boolean(rows[0] && Number(plain(rows[0][0])) === 1);
    });
  } catch {
    return false;
  }
};

const query = async (conn, studioSql, ctx) => {
  const paged = studioPaging(studioSql);
  const statements = splitStatements(String(paged.sql || ''));
  if (!statements.length) return { success: true, data: [], fields: [], rowCount: 0 };
  let cancelled = false;
  let finished = false;
  let handle = null;
  let timer = null;
  if (ctx && ctx.onCancelable) {
    ctx.onCancelable(async () => {
      cancelled = true;
      if (!handle || finished) return;
      const running = handle;
      await cancelOn(conn, running.jobNumber);
      if (!finished) timer = setTimeout(() => running.destroy(), stopGraceMs);
    });
  }
  try {
    handle = await open(conn);
    if (cancelled) return { success: false, error: 'Query cancelled' };
    let result = null;
    for (const statement of statements) {
      if (cancelled) break;
      result = await handle.execute(statement, { maxRows: paged.maxRows });
    }
    if (cancelled) return { success: false, error: 'Query cancelled' };
    if (!result.columns) return { success: true, data: [], fields: [], rowCount: result.rowCount || 0 };
    const names = uniqueNames(result.columns);
    const data = [];
    for (const row of result.rows) {
      const record = {};
      for (let index = 0; index < names.length; index += 1) {
        const column = result.columns[index];
        let value = row[index];
        if (STREAM_TYPES.has(column.type) && value) {
          // The row holds a handle; the text is read from the server.
          const bytes = await handle.readStream(value, STREAM_PREVIEW_BYTES);
          value = bytes === null ? null : column.type === T.LONGVARBINARY ? bytes.toString('hex') : bytes.toString('utf8');
        } else {
          value = toCell(value, column);
        }
        record[names[index]] = value;
      }
      data.push(record);
    }
    return {
      success: true,
      data,
      fields: names.map((name, index) => ({ name, type: typeLabel(result.columns[index]) })),
      rowCount: data.length,
    };
  } catch (error) {
    // SQLCODE -456: the cancel above.
    if (cancelled || (error && (error.sqlcode === -456 || /SQLCODE: <-456>/.test(error.message || '')))) {
      return { success: false, error: 'Query cancelled' };
    }
    return { success: false, error: messageOf(error) };
  } finally {
    finished = true;
    if (timer) clearTimeout(timer);
    if (handle) await handle.close();
  }
};

// Rows of a catalog query as objects, by lower-case column name.
const objects = async (handle, sql) => {
  const { columns, rows } = await handle.execute(sql);
  const names = columns.map((column) => column.name.toLowerCase());
  return rows.map((row) => Object.fromEntries(names.map((name, index) => [name, plain(row[index])])));
};

const notPercent = (column) => `NOT (${column} %STARTSWITH '%')`;

// Tables and views of the namespace's user schemas, with their columns,
// primary keys and foreign keys, from INFORMATION_SCHEMA.
const extractSchema = async (conn) => {
  const keep = (schema) => conn.showSystemSchemas === true || !isSystemSchema(schema);
  const where = conn.showSystemSchemas === true ? '1 = 1' : `${notPercent('TABLE_SCHEMA')} AND TABLE_SCHEMA <> 'INFORMATION_SCHEMA'`;
  try {
    return await withConnection(conn, async (handle) => {
      const tableRows = (
        await objects(handle, `SELECT TABLE_SCHEMA, TABLE_NAME, TABLE_TYPE FROM INFORMATION_SCHEMA.TABLES WHERE ${where}`)
      ).filter((row) => keep(row.table_schema));
      const columnRows = (
        await objects(
          handle,
          `SELECT TABLE_SCHEMA, TABLE_NAME, COLUMN_NAME, ORDINAL_POSITION, DATA_TYPE, IS_NULLABLE,
                  NUMERIC_PRECISION, NUMERIC_SCALE, CHARACTER_MAXIMUM_LENGTH, AUTO_INCREMENT, IS_IDENTITY
             FROM INFORMATION_SCHEMA.COLUMNS
            WHERE ${where}
            ORDER BY TABLE_SCHEMA, TABLE_NAME, ORDINAL_POSITION`,
        )
      ).filter((row) => keep(row.table_schema));
      const keyRows = (
        await objects(
          handle,
          `SELECT TABLE_SCHEMA, TABLE_NAME, COLUMN_NAME, ORDINAL_POSITION, CONSTRAINT_NAME, CONSTRAINT_TYPE,
                  REFERENCED_TABLE_SCHEMA, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME
             FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE
            WHERE ${where}`,
        )
      ).filter((row) => keep(row.table_schema));
      const columnKey = (schema, table, column) => `${schema}.${table}.${column}`.toLowerCase();
      const primary = new Map();
      const foreign = new Map();
      keyRows.forEach((row) => {
        const key = columnKey(row.table_schema, row.table_name, row.column_name);
        if (/PRIMARY/i.test(row.constraint_type || '')) primary.set(key, Number(row.ordinal_position) || 1);
        if (/FOREIGN/i.test(row.constraint_type || '') && row.referenced_table_name) {
          if (!foreign.has(key)) foreign.set(key, []);
          foreign.get(key).push({
            name: row.constraint_name,
            referencedSchema: row.referenced_table_schema,
            referencedTable: row.referenced_table_name,
            referencedColumn: row.referenced_column_name,
          });
        }
      });
      const kinds = new Map(tableRows.map((row) => [`${row.table_schema}.${row.table_name}`, row.table_type]));
      const tables = new Map();
      columnRows.forEach((row) => {
        const name = `${row.table_schema}.${row.table_name}`;
        if (!kinds.has(name)) return;
        if (!tables.has(name)) {
          tables.set(name, {
            name: row.table_name,
            type: /VIEW/i.test(kinds.get(name) || '') ? 'VIEW' : 'TABLE',
            schema: row.table_schema,
            columns: [],
          });
        }
        const key = columnKey(row.table_schema, row.table_name, row.column_name);
        const sequence = primary.get(key) || 0;
        tables.get(name).columns.push({
          name: row.column_name,
          typeName: String(row.data_type || ''),
          ordinalPosition: Number(row.ordinal_position) || tables.get(name).columns.length + 1,
          primaryKeySequenceId: sequence,
          columnDisplaySize: Number(row.character_maximum_length || row.numeric_precision) || 0,
          scale: Number(row.numeric_scale) || 0,
          precision: Number(row.numeric_precision) || 0,
          columnProperties: [],
          autoincrement: String(row.auto_increment).toUpperCase() === 'YES' || String(row.is_identity).toUpperCase() === 'YES',
          primaryKey: sequence > 0,
          nullable: String(row.is_nullable).toUpperCase() === 'YES',
          foreignKeys: foreign.get(key) || [],
        });
      });
      // A table whose columns were not listed (no access) still shows.
      tableRows.forEach((row) => {
        const name = `${row.table_schema}.${row.table_name}`;
        if (!tables.has(name)) {
          tables.set(name, { name: row.table_name, type: /VIEW/i.test(row.table_type || '') ? 'VIEW' : 'TABLE', schema: row.table_schema, columns: [] });
        }
      });
      return { tables: Array.from(tables.values()) };
    });
  } catch (error) {
    throw new Error(messageOf(error));
  }
};

// The schemas of the namespace, for the form's schema picker.
const listSchemas = async (conn) => {
  await validateServer(conn);
  try {
    return await withConnection(conn, async (handle) => {
      const rows = await objects(handle, 'SELECT SCHEMA_NAME FROM INFORMATION_SCHEMA.SCHEMATA');
      const names = rows.map((row) => String(row.schema_name)).filter((name) => conn.showSystemSchemas === true || !isSystemSchema(name));
      if (!names.includes(DEFAULT_SCHEMA)) names.push(DEFAULT_SCHEMA);
      return names.sort((a, b) => a.localeCompare(b));
    });
  } catch (error) {
    throw new Error(messageOf(error));
  }
};

// The namespaces of the instance the user may open, for the namespace picker.
const listNamespaces = async (conn) => {
  await validateServer(conn);
  try {
    return await withConnection(conn, async (handle) => {
      const rows = await objects(handle, 'SELECT Nsp FROM %SYS.Namespace_List()');
      return rows.map((row) => String(row.nsp)).filter((name) => name && name !== '%SYS').sort();
    });
  } catch (error) {
    throw new Error(messageOf(error));
  }
};

const sameTarget = (a, b) =>
  hostOf(a).toLowerCase() === hostOf(b).toLowerCase() &&
  portOf(a) === portOf(b) &&
  namespaceOf(a).toUpperCase() === namespaceOf(b).toUpperCase();

const nameHint = (conn) => (conn.namespace ? `${namespaceOf(conn)}` : hostOf(conn) || conn.name);

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to InterSystems IRIS (IRIS SQL). A namespace holds schemas; unqualified table names resolve to the schema SQLUser, ' +
  'so qualify names as schema.table. Identifiers are case-insensitive; quote them with double quotes. ' +
  'Limit rows with SELECT TOP n (LIMIT n works only from IRIS 2025.1 on). An ORDER BY inside a subquery needs TOP. ' +
  'Dates are DATE, TIME and TIMESTAMP literals in ODBC form (\'2026-01-31\', \'2026-01-31 12:00:00\'); use DATEADD, DATEDIFF, DATEPART, ' +
  'TO_DATE, TO_CHAR, CURRENT_DATE, NOW(). Strings: || or CONCAT, SUBSTRING, %SQLUPPER, %EXACT for case-sensitive comparison, %STARTSWITH for a prefix. ' +
  'Use JSON_OBJECT / JSON_ARRAY, window functions, common table expressions, the -> implicit join to a referenced table, ' +
  'and system tables in INFORMATION_SCHEMA. One statement per run: no ; separated batches inside one statement.';

exports.activate = (api) => {
  // From here on Studio can save, test and query IRIS connections, show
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
    dispose: () => {},
    integrations: {
      'rosetta.dbt': dbtSupport,
      'rosetta.rosetta-cli': rosettaSupport,
    },
  });
  // The form's pickers. They answer { ok: true, items } or { ok: false, error }.
  const picker = (channel, list) =>
    api.ipc.handle(channel, async (_event, conn) => {
      try {
        return { ok: true, items: await list(conn || {}) };
      } catch (error) {
        return { ok: false, error: (error && error.message) || String(error) };
      }
    });
  picker('iris:list-schemas', listSchemas);
  picker('iris:list-namespaces', listNamespaces);
  api.log.info('InterSystems IRIS connections are available');
};

exports.deactivate = () => {};

// For the extension's own tests.
exports.internals = {
  descriptor,
  dbtSupport,
  rosettaSupport,
  validate,
  validateServer,
  test,
  query,
  extractSchema,
  listSchemas,
  listNamespaces,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  irisMessage,
  uniqueNames,
  toCell,
  typeLabel,
  splitStatements,
  studioPaging,
  withEmptyDefault,
  horologDate,
  horologTime,
  posixTimestamp,
  withScale,
  isSystemSchema,
  setConnector: (fake) => {
    connector = fake;
  },
  setStopGrace: (ms) => {
    stopGraceMs = ms;
  },
};
