// Main-process half of the Teiid extension: how Studio reaches a Teiid
// server (a data virtualization server that exposes virtual databases,
// VDBs, made of models over other data sources).
//
// Teiid answers PostgreSQL's wire protocol on its ODBC port (35432 by
// default), so queries go through node-postgres (`pg`), a pure-JavaScript
// driver. It is bundled into vendor/pg.js, so the extension has no native
// parts and installs as it is (no Java, no JDBC jar). `.build/` holds what
// rebuilds that file.
//
// What differs from PostgreSQL, and is handled here:
// - The "database" of a connection is a VDB, optionally with its version
//   (`studio.1`). Its models are the schemas; a table is `model.table`.
//   There is no search path: an unqualified name works when only one model
//   has it.
// - The catalog is Teiid's SYS schema (SYS.Schemas, SYS.Tables,
//   SYS.Columns, SYS.KeyColumns); the Data tree reads it. SYS, SYSADMIN
//   and pg_catalog are Teiid's own and left out unless asked for.
// - Every error has SQLSTATE 50000 (08001 at login) and starts with a
//   TEIIDnnnnn code; the codes a user meets most get a line of help.
// - Teiid ignores the protocol's cancel request. Stop closes the session's
//   socket instead: Teiid then ends the session and the request with it
//   (measured live: the server's CPU went from 100% to idle at once). The
//   next run opens a new session.
//
// A saved connection looks like:
//   { type: 'teiid', name, host, port, database (the VDB), vdbVersion,
//     username, password, sslmode, schema (a model), showSystem }

const DEFAULT_PORT = 35432;
const SSL_MODES = ['disable', 'require', 'verify-ca', 'verify-full'];
const CLIENT_IDLE_MS = 5 * 60 * 1000;
// Schemas every VDB has, that belong to Teiid itself; not shown in the Data
// tree or the model picker unless "Show Teiid's system schemas" is on.
const SYSTEM_SCHEMAS = ['SYS', 'SYSADMIN', 'pg_catalog'];

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'teiid',
  displayName: 'Teiid',
  aliases: ['teiid-vdb', 'teiid-odbc'],
  capabilities: { dbt: false },
  sql: { rules: { quote: 'double', folding: 'none', limit: 'limit' } },
  lineageDialect: 'postgres',
};

const hostOf = (conn) => String(conn.host || '').trim();
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const sslModeOf = (conn) => (SSL_MODES.includes(conn.sslmode) ? conn.sslmode : 'disable');
const vdbOf = (conn) => String(conn.database || '').trim();
const versionOf = (conn) => String(conn.vdbVersion == null ? '' : conn.vdbVersion).trim();
const schemaOf = (conn) => String(conn.schema || '').trim();
const showSystemOf = (conn) => conn.showSystem === true;
// What Teiid's ODBC port takes as the database: the VDB, or `vdb.version`.
const databaseOf = (conn) => (versionOf(conn) ? `${vdbOf(conn)}.${versionOf(conn)}` : vdbOf(conn));

// A string in single quotes, as Teiid reads it.
const quoteText = (value) => `'${String(value).replace(/'/g, "''")}'`;

// ------------------------------------------------------------ the driver

let driver = null;
const loadDriver = () => {
  if (!driver) driver = require('./vendor/pg.js');
  return driver;
};

const sslOf = (conn) => {
  const mode = sslModeOf(conn);
  if (mode === 'disable') return false;
  // require: encrypted, certificate not checked (as libpq).
  if (mode === 'require') return { rejectUnauthorized: false };
  // verify-ca checks the chain; verify-full also the host name.
  if (mode === 'verify-ca') return { rejectUnauthorized: true, checkServerIdentity: () => undefined };
  return { rejectUnauthorized: true };
};

// The pg client settings of a saved connection.
const toConfig = (conn) => ({
  host: hostOf(conn),
  port: portOf(conn),
  user: String(conn.username || '').trim(),
  password: conn.password || '',
  database: databaseOf(conn),
  ssl: sslOf(conn),
  application_name: 'Rosetta DBT Studio',
  connectionTimeoutMillis: 30000,
});

// One client (one Teiid session) per distinct connection settings, reused
// for queries; a client unused for five minutes is closed. Queries on one
// client run one after the other.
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
  // A socket closed by Stop (or by the server) must not throw out of the
  // process; the query that was running gets the error.
  client.on('error', () => {});
  await client.connect();
  return client;
};

const acquire = (conn) => {
  const config = toConfig(conn);
  const key = JSON.stringify(config);
  let entry = clients.get(key);
  if (!entry) {
    entry = { client: connectNew(config), active: 0, lastUsed: Date.now(), key };
    clients.set(key, entry);
    entry.client
      .then((client) => {
        // A client the server dropped is not reused.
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
  // Stop: the session is closed, and the next query opens a new one.
  const drop = async () => {
    if (clients.get(key) === entry) clients.delete(key);
    try {
      const client = await entry.client;
      if (client.connection && client.connection.stream) client.connection.stream.destroy();
      else await client.end();
    } catch {
      // Never connected, or already closed.
    }
  };
  return { client: entry.client, release, drop };
};

const closeAllClients = async () => {
  if (sweeper) {
    clearInterval(sweeper);
    sweeper = null;
  }
  await Promise.all(Array.from(clients.keys()).map(closeClient));
};

// A line of help for the Teiid errors a user meets most, by the code at the
// start of Teiid's message (or the message itself). Teiid's own message
// follows.
const TEIID_HINTS = [
  [/TEIID50072|could not be authenticated/i, 'Wrong user name or password (Teiid\'s security domain refused the login).'],
  [/TEIID40046|VDB "[^"]*" version "[^"]*" does not exist/i, 'The VDB does not exist on this server, or is not active (yet). Check its name and version.'],
  [/TEIID31100|Parsing error/i, 'Syntax error.'],
  [
    /Group does not exist|TEIID31080/i,
    'The table or view was not found. Teiid names it model.table (the models are the schemas in the Data tree); a name that more than one model has must be qualified.',
  ],
  [/TEIID31118|is not defined by any relevant group/i, 'The column was not found in the tables of the query.'],
  [/TEIID31117|ambiguous/i, 'The name is in more than one table or model: qualify it.'],
  [/TEIID30492|not authorized|TEIID31095/i, 'This user may not do that (the VDB\'s data roles).'],
  [/TEIID40099|TEIID40096|is not in a valid state|not active/i, 'The VDB is loading or has failed; see the Teiid server log.'],
];

// Errors in words a user can act on.
const messageOf = (error) => {
  if (!error) return 'Unknown error';
  if (error.code === 'ECONNREFUSED') {
    return `Nothing answers at ${error.address || 'the host'}:${error.port || ''}. Is Teiid running, with its ODBC (PostgreSQL) port on this port (35432 by default)?`;
  }
  if (error.code === 'ENOTFOUND') return `The host ${error.hostname || ''} was not found`;
  if (error.code === 'ETIMEDOUT') return 'The server did not answer in time. Check the host, port and firewall';
  const message = error.message || String(error);
  if (/does not support SSL/i.test(message)) {
    return `${message}\nTeiid's ODBC port has SSL off unless the server sets it up: pick SSL mode disable.`;
  }
  if (/Connection terminated unexpectedly|timeout expired/i.test(message)) {
    return `${message}\nIs this Teiid's ODBC (PostgreSQL) port? Its JDBC port (31000) speaks another protocol.`;
  }
  const parts = [];
  const hint = TEIID_HINTS.find(([pattern]) => pattern.test(message));
  if (hint) parts.push(hint[1]);
  parts.push(message);
  // Teiid repeats its message as the DETAIL, with the Java class in front.
  if (error.detail && !String(error.detail).includes(message)) parts.push(`DETAIL: ${error.detail}`);
  if (error.hint) parts.push(`HINT: ${error.hint}`);
  return parts.join('\n');
};

// A value as the result grid can show it.
const toCell = (value) => {
  if (Buffer.isBuffer(value)) return `\\x${value.toString('hex')}`;
  if (value instanceof Date) return value.toISOString();
  if (value !== null && typeof value === 'object') return JSON.stringify(value);
  return value;
};

// Column names for a row object: SQL allows repeated ones (expr1, expr1).
const uniqueNames = (fields) => {
  const seen = new Map();
  return fields.map((field, index) => {
    const base = field && field.name ? field.name : `column${index + 1}`;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
};

// Dates, times, timestamps and big numbers (long, biginteger, bigdecimal)
// come back as the text Teiid sent, so nothing is shifted into the
// computer's time zone or rounded.
const TEXT_TYPES = [1082, 1083, 1114, 1184, 1266, 1186, 20, 1700];
const typesFor = () => {
  const pg = loadDriver();
  return {
    getTypeParser: (oid, format) =>
      TEXT_TYPES.includes(oid) ? (value) => value : pg.types.getTypeParser(oid, format),
  };
};

// ----------------------------------------------------- what Studio calls

// Host, port, VDB and user: enough to reach the server (the model picker).
const validate = async (conn) => {
  if (!hostOf(conn)) throw new Error('Host is required');
  if (conn.port !== undefined && conn.port !== '' && conn.port !== null) {
    const port = Number(conn.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Port must be a number between 1 and 65535');
    }
  }
  if (!vdbOf(conn)) throw new Error('VDB is required (the name of the virtual database)');
  if (/[\s.]/.test(vdbOf(conn))) throw new Error('The VDB name cannot contain spaces or dots; put the version in VDB version');
  if (versionOf(conn) && !/^[0-9][0-9A-Za-z.]*$/.test(versionOf(conn))) {
    throw new Error('VDB version must be like 1 or 1.0.0');
  }
  if (!conn.username || !String(conn.username).trim()) throw new Error('User is required');
  if (conn.sslmode && !SSL_MODES.includes(conn.sslmode)) {
    throw new Error(`Unknown SSL mode "${conn.sslmode}"`);
  }
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f]/.test(schemaOf(conn))) throw new Error('The model name cannot contain control characters');
};

// The test opens its own connection, so new settings are really tried. A
// model that the VDB does not have is reported.
const test = async (conn) => {
  await validate(conn);
  let client = null;
  try {
    client = await connectNew(toConfig(conn));
    const result = await client.query({ text: 'SELECT 1 AS "ok"', rowMode: 'array' });
    const schema = schemaOf(conn);
    if (schema) {
      const found = await client.query({
        text: 'SELECT 1 FROM SYS.Schemas WHERE UCASE(Name) = UCASE($1)',
        values: [schema],
        rowMode: 'array',
      });
      if (!found.rows.length) {
        throw new Error(`The model ${schema} was not found in VDB ${databaseOf(conn)}`);
      }
    }
    return Boolean(result.rows && result.rows[0] && Number(result.rows[0][0]) === 1);
  } catch (error) {
    if (error && !error.code && /^The model /.test(error.message)) throw error;
    throw new Error(messageOf(error));
  } finally {
    if (client) {
      try {
        await client.end();
      } catch {
        // Already closed.
      }
    }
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
      // Teiid ignores the protocol's cancel request, so Stop closes the
      // session; Teiid ends its running request with it.
      ctx.onCancelable(async () => {
        cancelled = true;
        await handle.drop();
      });
    }
    const result = await client.query({ text: sql, rowMode: 'array', types: typesFor() });
    // Several statements in one run return several results; the grid shows
    // the last one.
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
    return { success: false, error: cancelled ? 'Query cancelled' : messageOf(error) };
  } finally {
    if (handle) handle.release();
  }
};

// Teiid's defaults for a column declared without a length or precision
// (string(4000), bigdecimal(32767,16383)): such columns show the bare type.
const DEFAULT_STRING_LENGTH = 4000;
const DEFAULT_DECIMAL_PRECISION = 32767;

// A readable type name from Teiid's own type names: string(100),
// bigdecimal(10,2), varbinary(16); other types as they are.
const typeLabel = (row) => {
  const type = String(row.data_type || '');
  const length = Number(row.length) || 0;
  const precision = Number(row.precision) || 0;
  const scale = Number(row.scale) || 0;
  if (/^(string|varbinary)$/i.test(type) && length > 0 && length !== DEFAULT_STRING_LENGTH) return `${type}(${length})`;
  if (/^(bigdecimal|decimal)$/i.test(type) && precision > 0 && precision !== DEFAULT_DECIMAL_PRECISION) {
    return `${type}(${precision},${scale})`;
  }
  return type;
};

// The schemas (models) to leave out, as a WHERE condition on `col`.
const schemaFilter = (col, conn) =>
  showSystemOf(conn) ? '1 = 1' : `${col} NOT IN (${SYSTEM_SCHEMAS.map(quoteText).join(', ')})`;

// Every selected column has a quoted lower-case alias, so the row objects
// have the same names whatever the server does with case. With `only`, the
// query takes the model as $1 and lists only it.
const columnsSql = (conn, only = false) => `
SELECT c.SchemaName AS "table_schema", c.TableName AS "table_name", t.Type AS "table_type",
       t.IsPhysical AS "is_physical", c.Name AS "column_name", c.Position AS "ordinal_position",
       c.DataType AS "data_type", c.Length AS "length", c.Precision AS "precision", c.Scale AS "scale",
       c.NullType AS "null_type", c.IsAutoIncremented AS "is_auto", c.DefaultValue AS "column_default"
  FROM SYS.Columns AS c
  JOIN SYS.Tables AS t ON t.SchemaName = c.SchemaName AND t.Name = c.TableName
 WHERE ${schemaFilter('c.SchemaName', conn)}${only ? '\n   AND UCASE(c.SchemaName) = UCASE($1)' : ''}
 ORDER BY c.SchemaName, c.TableName, c.Position`;

// Primary keys, and foreign keys with the column they point at (the key a
// foreign key refers to is found by its UID).
const keysSql = (conn, only = false) => `
SELECT k.SchemaName AS "table_schema", k.TableName AS "table_name", k.Name AS "column_name",
       k.KeyName AS "constraint_name", k.KeyType AS "constraint_type", k.Position AS "ordinal_position",
       r.SchemaName AS "ref_schema", r.TableName AS "ref_table", r.Name AS "ref_column"
  FROM SYS.KeyColumns AS k
  LEFT OUTER JOIN SYS.KeyColumns AS r
    ON k.KeyType = 'Foreign' AND r.UID = k.RefKeyUID AND r.Position = k.Position
 WHERE k.KeyType IN ('Primary', 'Foreign')
   AND ${schemaFilter('k.SchemaName', conn)}${only ? '\n   AND UCASE(k.SchemaName) = UCASE($1)' : ''}`;

const isTrue = (value) => value === true || value === 't' || value === 'true';

// A table of a virtual model (a view defined in the VDB) and a source view
// show as views.
const isView = (row) => /VIEW/i.test(String(row.table_type || '')) || !isTrue(row.is_physical);

const extractSchema = async (conn) => {
  const handle = acquire(conn);
  try {
    const client = await handle.client;
    // A model set on the connection: only it in the Data tree.
    const only = Boolean(schemaOf(conn));
    const values = only ? [schemaOf(conn)] : [];
    const columns = (await client.query(columnsSql(conn, only), values)).rows || [];
    const keys = (await client.query(keysSql(conn, only), values)).rows || [];
    const columnKey = (row) => `${row.table_schema}.${row.table_name}.${row.column_name}`;
    const primary = new Map();
    const foreign = new Map();
    keys.forEach((row) => {
      if (row.constraint_type === 'Primary') {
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
          type: isView(row) ? 'VIEW' : 'TABLE',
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
        columnDisplaySize: Number(row.length) || 0,
        scale: Number(row.scale) || 0,
        precision: Number(row.precision) || 0,
        columnProperties: [],
        autoincrement: isTrue(row.is_auto),
        primaryKey: sequence > 0,
        nullable: row.null_type !== 'No Nulls',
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

// The models of the VDB, for the form's model picker.
const listSchemas = async (conn) => {
  await validate(conn);
  let client = null;
  try {
    client = await connectNew(toConfig(conn));
    const result = await client.query(
      `SELECT Name AS "name" FROM SYS.Schemas WHERE ${schemaFilter('Name', conn)} ORDER BY Name`,
    );
    return result.rows.map((row) => row.name);
  } catch (error) {
    throw new Error(messageOf(error));
  } finally {
    if (client) client.end().catch(() => {});
  }
};

const sameTarget = (a, b) =>
  hostOf(a).toLowerCase() === hostOf(b).toLowerCase() &&
  portOf(a) === portOf(b) &&
  databaseOf(a).toLowerCase() === databaseOf(b).toLowerCase();

const nameHint = (conn) => vdbOf(conn) || conn.host || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to a Teiid server (data virtualization) through one VDB (virtual database). ' +
  'Write Teiid SQL: its models are the schemas and a table is model.table (an unqualified name works only when one model has it); names are not case sensitive; double quotes quote a name. ' +
  'Types are Teiid\'s: string, integer, long, bigdecimal, date, timestamp and so on; CAST(x AS string), PARSEDATE, FORMATTIMESTAMP, TIMESTAMPADD and TIMESTAMPDIFF work. ' +
  'Row limits: LIMIT n, LIMIT offset, n, or OFFSET m ROWS FETCH NEXT n ROWS ONLY. ' +
  'The catalog is the SYS schema (SYS.Schemas, SYS.Tables, SYS.Columns, SYS.Keys, SYS.Procedures); there is no information_schema. ' +
  'Views of virtual models run against their sources at query time; procedures run with EXEC model.proc(args).';

exports.activate = (api) => {
  // From here on Studio can save, test and query Teiid connections and
  // show their tables. Removed again when the extension is disabled.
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
  });
  // The form's model picker. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('teiid:list-models', async (_event, conn) => {
    try {
      return { ok: true, items: await listSchemas(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('Teiid connections are available');
};

exports.deactivate = () => closeAllClients();

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a SELECT with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// Teiid drops the ORDER BY of a derived table, so the cap is put on the
// query itself instead. A query that already limits its rows is left
// wrapped.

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
  // A trailing line comment would swallow the LIMIT, hence the new line.
  return `${body}\nLIMIT ${n}`;
}

// For the extension's own tests.
exports.internals = {
  descriptor,
  toConfig,
  databaseOf,
  validate,
  test,
  query,
  extractSchema,
  listSchemas,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  typeLabel,
  uniqueNames,
  toCell,
  studioPaging,
  columnsSql,
  keysSql,
  schemaFilter,
  closeAllClients,
  clients,
  SYSTEM_SCHEMAS,
  DEFAULT_PORT,
  setDriver: (fake) => {
    driver = fake;
  },
};
