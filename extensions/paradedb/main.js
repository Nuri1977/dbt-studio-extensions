// Main-process half of the ParadeDB extension: how Studio reaches ParadeDB
// (the `paradedb/paradedb` Docker image, a self-managed ParadeDB, or
// PostgreSQL with the pg_search extension installed).
//
// ParadeDB is PostgreSQL with pg_search, which adds BM25 full-text search
// indexes (Tantivy inside Postgres), and pgvector. It speaks PostgreSQL's
// wire protocol, so queries go through node-postgres (`pg`), a
// pure-JavaScript driver. It is bundled into vendor/pg.js, so the extension
// has no native parts and installs as it is. `.build/` holds what rebuilds
// that file.
//
// A saved connection looks like:
//   { type: 'paradedb', name, host, port, database, schema, username,
//     password, sslmode }
//
// sslmode is one of disable, require, verify-ca, verify-full (as libpq).

const DEFAULT_PORT = 5432;
const DEFAULT_DATABASE = 'postgres';
const DEFAULT_SCHEMA = 'public';
const DEFAULT_USER = 'postgres';
const SSL_MODES = ['disable', 'require', 'verify-ca', 'verify-full'];
const CLIENT_IDLE_MS = 5 * 60 * 1000;
// Schemas PostgreSQL and ParadeDB keep for themselves; not shown in the Data
// tree or the schema picker. pg_search puts its functions and types in
// paradedb (the older API, with its own bookkeeping tables) and pdb (the
// current one); pg_cron, which the Docker image loads, keeps its jobs in
// cron. Any other schema or view an extension owns is left out too.
const SYSTEM_SCHEMAS = ['pg_catalog', 'information_schema', 'pg_toast', 'paradedb', 'pdb', 'cron'];
// The index access methods of pg_search: paradedb (current) and bm25 (the
// older name, still accepted).
const SEARCH_METHODS = ['paradedb', 'bm25'];

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'paradedb',
  displayName: 'ParadeDB',
  aliases: ['pg_search', 'pg-search'],
  capabilities: { dbt: true },
  sql: { rules: { quote: 'double', folding: 'lower', limit: 'limit' } },
  lineageDialect: 'postgres',
};

const hostOf = (conn) => String(conn.host || '').trim();
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const sslModeOf = (conn) => (SSL_MODES.includes(conn.sslmode) ? conn.sslmode : 'disable');
const databaseOf = (conn) => String(conn.database || '').trim() || DEFAULT_DATABASE;
const schemaOf = (conn) => String(conn.schema || '').trim() || DEFAULT_SCHEMA;
const isTemplated = (value) => typeof value === 'string' && value.includes('{{');

// ------------------------------------------------------------------ dbt

// Studio sets db-password-<name> only when a password is stored, and dbt
// stops on an env_var that is not set, so the password reference gets an
// empty default: {{ env_var("db-password-x", "") }}. A local server set to
// trust connections needs no password.
const withEmptyDefault = (ref) =>
  typeof ref === 'string' ? ref.replace(/^\{\{\s*env_var\((["'])([^"']+)\1\)\s*\}\}$/, '{{ env_var("$2", "") }}') : ref;

// dbt runs through the PostgreSQL adapter `dbt-postgres` (type `postgres`):
// ParadeDB is PostgreSQL with extensions and has no adapter of its own. A
// model gets a BM25 index with a post-hook (CREATE INDEX ... USING paradedb).
// Because
// `postgres` is one of the Rust engine's built-in adapters, dbt also runs
// on the v2 engine.
const dbtSupport = {
  adapterType: 'postgres',
  adapterPackage: 'dbt-postgres',
  toProfileOutput: (conn, refs) => ({
    type: 'postgres',
    host: hostOf(conn),
    port: portOf(conn),
    user: refs.env('user'),
    pass: withEmptyDefault(refs.env('password')),
    dbname: databaseOf(conn),
    schema: schemaOf(conn),
    sslmode: sslModeOf(conn),
    threads: 4,
  }),
  // For a dbt project that is cloned or imported: the connection settings
  // of its profiles.yml. Secrets are asked for.
  fromProfileOutput: (output) => {
    const user = output.user || output.username;
    const result = {
      host: output.host,
      port: Number(output.port) || DEFAULT_PORT,
      database: output.dbname || output.database || DEFAULT_DATABASE,
      schema: output.schema || DEFAULT_SCHEMA,
      sslmode: SSL_MODES.includes(output.sslmode) ? output.sslmode : 'disable',
    };
    if (user && !isTemplated(user)) result.username = user;
    return result;
  },
};

// ------------------------------------------------------------- Rosetta

// ParadeDB takes the PostgreSQL JDBC driver (org.postgresql). The user name
// and password are not in the URL:
// Studio writes them to main.conf as `${db-user-<name>}` and
// `${db-password-<name>}`.
const rosettaSupport = {
  toJdbcUrl: (conn) => {
    const properties = [`sslmode=${sslModeOf(conn)}`];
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

const sslOf = (conn) => {
  const mode = sslModeOf(conn);
  if (mode === 'disable') return false;
  // require: encrypted, certificate not checked (as libpq).
  if (mode === 'require') return { rejectUnauthorized: false };
  // verify-ca checks the chain; verify-full also the host name.
  if (mode === 'verify-ca') return { rejectUnauthorized: true, checkServerIdentity: () => undefined };
  return { rejectUnauthorized: true };
};

// The pg client settings of a saved connection. The schema is the search
// path from the start, so unqualified names find the connection's schema
// first, then public.
const toConfig = (conn) => ({
  host: hostOf(conn),
  port: portOf(conn),
  user: String(conn.username || '').trim(),
  password: conn.password || '',
  database: databaseOf(conn),
  ssl: sslOf(conn),
  options: `-c search_path=${schemaOf(conn) === DEFAULT_SCHEMA ? DEFAULT_SCHEMA : `${schemaOf(conn)},${DEFAULT_SCHEMA}`}`,
  application_name: 'Rosetta DBT Studio',
  connectionTimeoutMillis: 30000,
});

// One client per distinct connection settings, reused for queries; a
// client unused for five minutes is closed. Queries on one client run one
// after the other, as on a psql session.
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
  const key = JSON.stringify(config);
  let entry = clients.get(key);
  if (!entry) {
    entry = { client: connectNew(config), active: 0, lastUsed: Date.now(), config };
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
  return { client: entry.client, config: entry.config, release };
};

const closeAllClients = async () => {
  if (sweeper) {
    clearInterval(sweeper);
    sweeper = null;
  }
  await Promise.all(Array.from(clients.keys()).map(closeClient));
};

// Errors in words a user can act on, with the server's DETAIL and HINT.
const messageOf = (error) => {
  if (!error) return 'Unknown error';
  if (error.code === 'ECONNREFUSED') {
    return `Nothing answers at ${error.address || 'the host'}:${error.port || ''}. Is ParadeDB running on this port?`;
  }
  if (error.code === 'ENOTFOUND') return `The host ${error.hostname || ''} was not found`;
  const parts = [error.message || String(error)];
  if (error.detail) parts.push(`DETAIL: ${error.detail}`);
  if (error.hint) parts.push(`HINT: ${error.hint}`);
  // A search operator (@@@, |||, &&&, ###, ===) on a table without a BM25
  // index: pg_search says "`items` does not contain a `USING paradedb` index".
  if (/does not contain a `USING (paradedb|bm25)` index/.test(parts[0])) {
    parts.push('The search operators need a BM25 index on the table: CREATE INDEX <name> ON <table> USING paradedb (id, <columns>).');
  }
  return parts.join('\n');
};

// A value as the result grid can show it.
const toCell = (value) => {
  if (Buffer.isBuffer(value)) return `\\x${value.toString('hex')}`;
  if (value instanceof Date) return value.toISOString();
  if (value !== null && typeof value === 'object') return JSON.stringify(value);
  return value;
};

// Column names for a row object: SQL allows repeated ones (?column?).
const uniqueNames = (fields) => {
  const seen = new Map();
  return fields.map((field, index) => {
    const base = field && field.name ? field.name : `column${index + 1}`;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
};

// Dates, timestamps and big numbers come back as the text ParadeDB sent,
// so nothing is shifted into the computer's time zone or rounded.
const TEXT_TYPES = [1082, 1083, 1114, 1184, 1266, 20, 1700];
const typesFor = () => {
  const pg = loadDriver();
  return {
    getTypeParser: (oid, format) =>
      TEXT_TYPES.includes(oid) ? (value) => value : pg.types.getTypeParser(oid, format),
  };
};

// ----------------------------------------------------- what Studio calls

// Host, port and user: enough to reach the server (the schema picker).
const validate = async (conn) => {
  if (!hostOf(conn)) throw new Error('Host is required');
  if (conn.port !== undefined && conn.port !== '' && conn.port !== null) {
    const port = Number(conn.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Port must be a number between 1 and 65535');
    }
  }
  if (!conn.username || !String(conn.username).trim()) throw new Error('User is required');
  if (conn.sslmode && !SSL_MODES.includes(conn.sslmode)) {
    throw new Error(`Unknown SSL mode "${conn.sslmode}"`);
  }
  if (/[\s,"\\]/.test(schemaOf(conn))) throw new Error('The schema name cannot contain spaces, commas, quotes or backslashes');
};

// The test opens its own connection, so new settings are really tried.
const test = async (conn) => {
  await validate(conn);
  let client = null;
  try {
    client = await connectNew(toConfig(conn));
    const result = await client.query('SELECT 1 AS ok');
    return Boolean(result.rows && result.rows[0] && Number(result.rows[0].ok) === 1);
  } catch (error) {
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
      // A running statement is stopped from a second connection, as psql
      // does on Ctrl+C (pg_cancel_backend on the statement's backend).
      ctx.onCancelable(async () => {
        cancelled = true;
        let other = null;
        try {
          other = await connectNew(handle.config);
          // The process id goes in as an integer, so the call is not
          // ambiguous where an extension adds pg_cancel_backend(bigint).
          await other.query('SELECT pg_cancel_backend($1::integer)', [client.processID]);
        } catch {
          // The statement may already have finished.
        } finally {
          if (other) other.end().catch(() => {});
        }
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
    const code = error && error.code;
    return {
      success: false,
      // 57014 is query_canceled.
      error: cancelled || code === '57014' ? 'Query cancelled' : messageOf(error),
    };
  } finally {
    if (handle) handle.release();
  }
};

// Readable type names from information_schema: varchar(20), numeric(10,2),
// int4[] for arrays, the type's own name for extension and enum types, with
// its modifier when the catalog gives one (vector(768) for pgvector embeddings).
const typeLabel = (row) => {
  const type = String(row.data_type || '');
  if (type === 'ARRAY') return `${String(row.udt_name || '').replace(/^_/, '')}[]`;
  if (type === 'USER-DEFINED') return String(row.full_type || row.udt_name || type);
  if (row.character_maximum_length && /^(character|bit)/.test(type)) return `${type}(${row.character_maximum_length})`;
  if (type === 'numeric' && row.numeric_precision) return `numeric(${row.numeric_precision},${row.numeric_scale || 0})`;
  return type;
};

const schemaFilter = (col) =>
  `${col} NOT IN (${SYSTEM_SCHEMAS.map((name) => `'${name}'`).join(', ')})` +
  ` AND ${col} NOT LIKE 'pg\\_temp\\_%'` +
  ` AND ${col} NOT LIKE 'pg\\_toast\\_temp\\_%'` +
  '';

// Tables and views that belong to an extension, such as the
// pg_stat_statements view in public.
const notExtensionRelation = (schemaCol, tableCol) => `NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_depend AS d
      JOIN pg_catalog.pg_class AS k ON k.oid = d.objid
      JOIN pg_catalog.pg_namespace AS n ON n.oid = k.relnamespace
     WHERE d.classid = 'pg_catalog.pg_class'::regclass AND d.deptype = 'e'
       AND n.nspname = ${schemaCol} AND k.relname = ${tableCol})`;

// Schemas that belong to an extension (pg_search's pdb, pg_cron's cron).
const notExtensionSchema = (schemaCol) => `NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_depend AS d
      JOIN pg_catalog.pg_namespace AS n ON n.oid = d.objid
     WHERE d.classid = 'pg_catalog.pg_namespace'::regclass AND d.deptype = 'e'
       AND n.nspname = ${schemaCol})`;

// The tables and views of the connection's database (every user schema),
// with primary keys and foreign keys, from information_schema.
const columnsSql = () => `
SELECT c.table_schema, c.table_name, t.table_type, c.column_name, c.ordinal_position,
       c.data_type, c.udt_name, c.is_nullable, c.column_default, c.is_identity,
       c.character_maximum_length, c.numeric_precision, c.numeric_scale,
       pg_catalog.format_type(a.atttypid, a.atttypmod) AS full_type
  FROM information_schema.columns AS c
  JOIN information_schema.tables AS t
    ON t.table_catalog = c.table_catalog AND t.table_schema = c.table_schema AND t.table_name = c.table_name
  LEFT JOIN pg_catalog.pg_namespace AS ns ON ns.nspname = c.table_schema
  LEFT JOIN pg_catalog.pg_class AS cl ON cl.relnamespace = ns.oid AND cl.relname = c.table_name
  LEFT JOIN pg_catalog.pg_attribute AS a ON a.attrelid = cl.oid AND a.attname = c.column_name AND NOT a.attisdropped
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

// The BM25 search indexes (pg_search): one row per indexed field, with the
// index, its access method and the field as the index definition gives it:
// a column (description) or a column with a tokenizer cast
// ((description::pdb.simple('stemmer=english'))).
const searchIndexesSql = () => `
SELECT n.nspname AS table_schema, t.relname AS table_name, i.relname AS index_name,
       am.amname AS access_method, k.ord AS field_position,
       pg_catalog.pg_get_indexdef(x.indexrelid, k.ord::integer, true) AS field
  FROM pg_catalog.pg_index AS x
  JOIN pg_catalog.pg_class AS i ON i.oid = x.indexrelid
  JOIN pg_catalog.pg_am AS am ON am.oid = i.relam
  JOIN pg_catalog.pg_class AS t ON t.oid = x.indrelid
  JOIN pg_catalog.pg_namespace AS n ON n.oid = t.relnamespace
  CROSS JOIN LATERAL unnest(x.indkey::int2[]) WITH ORDINALITY AS k(attnum, ord)
 WHERE am.amname IN (${SEARCH_METHODS.map((name) => `'${name}'`).join(', ')})
   AND ${schemaFilter('n.nspname')}
 ORDER BY n.nspname, t.relname, i.relname, k.ord`;

// The column an index field reads, and its tokenizer cast if it has one:
// "description" -> { column: 'description', tokenizer: null };
// "(description::pdb.simple('stemmer=english'))" ->
// { column: 'description', tokenizer: "pdb.simple('stemmer=english')" }.
// Other expressions (lower(description)) name no single column: null.
const parseSearchField = (field) => {
  let text = String(field || '').trim();
  while (/^\(.*\)$/s.test(text)) text = text.slice(1, -1).trim();
  const match = /^("(?:[^"]|"")+"|[A-Za-z_][A-Za-z0-9_$]*)\s*(?:::\s*([\s\S]+))?$/.exec(text);
  if (!match) return null;
  const column = match[1].startsWith('"') ? match[1].slice(1, -1).replace(/""/g, '"') : match[1];
  return { column, tokenizer: match[2] ? match[2].trim() : null };
};

// Search index fields by schema.table.column; empty when pg_search is not
// installed or its catalog cannot be read.
const readSearchIndexes = async (client) => {
  const fields = new Map();
  try {
    const rows = (await client.query(searchIndexesSql())).rows || [];
    rows.forEach((row) => {
      const parsed = parseSearchField(row.field);
      if (!parsed) return;
      const key = `${row.table_schema}.${row.table_name}.${parsed.column}`;
      const list = fields.get(key) || [];
      list.push({ index: row.index_name, method: row.access_method, tokenizer: parsed.tokenizer });
      fields.set(key, list);
    });
  } catch {
    // No pg_search: no search indexes.
  }
  return fields;
};

// What the Data tree shows for a column in a BM25 index: the index (and
// bm25 where it was made with the older access method name) and the
// tokenizer cast, if any.
const searchProperties = (entries) => {
  const properties = [];
  (entries || []).forEach((entry) => {
    properties.push({ key: 'search_index', value: entry.method === 'bm25' ? `${entry.index} (bm25)` : entry.index });
    if (entry.tokenizer) properties.push({ key: 'search_tokenizer', value: entry.tokenizer });
  });
  return properties;
};

const isAutoIncrement = (row) =>
  row.is_identity === 'YES' || /^(nextval\(|unique_rowid\(\))/.test(String(row.column_default || ''));

const extractSchema = async (conn) => {
  const handle = acquire(conn);
  try {
    const client = await handle.client;
    const columns = (await client.query(columnsSql())).rows || [];
    const keys = (await client.query(keysSql())).rows || [];
    const search = await readSearchIndexes(client);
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
          // Views show as views.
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
        columnProperties: searchProperties(search.get(columnKey(row))),
        autoincrement: isAutoIncrement(row),
        primaryKey: sequence > 0,
        nullable: row.is_nullable === 'YES',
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

// The schemas of the connection's database, for the form's schema picker.
const listSchemas = async (conn) => {
  await validate(conn);
  let client = null;
  try {
    client = await connectNew({ ...toConfig(conn), options: undefined });
    const result = await client.query(
      `SELECT schema_name FROM information_schema.schemata WHERE ${schemaFilter('schema_name')} AND ${notExtensionSchema('schema_name')} ORDER BY schema_name`,
    );
    return result.rows.map((row) => row.schema_name);
  } catch (error) {
    throw new Error(messageOf(error));
  } finally {
    if (client) client.end().catch(() => {});
  }
};

const sameTarget = (a, b) =>
  hostOf(a).toLowerCase() === hostOf(b).toLowerCase() && portOf(a) === portOf(b) && databaseOf(a) === databaseOf(b);

const nameHint = (conn) => (conn.database && conn.database !== DEFAULT_DATABASE ? conn.database : conn.host || conn.name);

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to ParadeDB: PostgreSQL (check SELECT version()) with the pg_search extension for BM25 full-text search and pgvector for vector search. ' +
  'Write PostgreSQL SQL: double-quoted identifiers, lower-case folding, LIMIT n OFFSET m, CTEs, window functions and JSONB work. ' +
  'Full-text search needs a BM25 index on the table: CREATE INDEX items_search ON items USING paradedb (id, description, category) (the older form USING bm25 (...) WITH (key_field = \'id\') still works); ' +
  'a tokenizer is a cast on the field, e.g. USING paradedb (id, (description::pdb.simple(\'stemmer=english\'))). One BM25 index per table; it covers text, numeric, boolean, date and JSON columns. ' +
  'Search with the operators on an indexed column: description @@@ \'running shoes\' (query string), ||| (match any term), &&& (match all terms), ### (phrase), === (exact term). ' +
  'Rank with pdb.score(id) (ORDER BY pdb.score(id) DESC with a LIMIT) and highlight with pdb.snippet(description). Combine search with ordinary WHERE filters, joins and aggregates. ' +
  'Vector search uses pgvector (columns vector(n); <-> L2, <=> cosine, <#> inner product; HNSW indexes). ' +
  'The schemas paradedb and pdb hold pg_search\'s functions and cron holds pg_cron\'s jobs; do not create tables there.';

exports.activate = (api) => {
  // From here on Studio can save, test and query ParadeDB connections,
  // show their tables, write dbt profiles and give the Rosetta CLI a JDBC
  // URL. Removed again when the extension is disabled.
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
  api.ipc.handle('paradedb:list-schemas', async (_event, conn) => {
    try {
      return { ok: true, items: await listSchemas(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('ParadeDB connections are available');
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
    } else if (c === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end < 0 ? sql.length : end + 2;
    } else if (c === "'" || c === '"' || c === '`') {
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
  dbtSupport,
  rosettaSupport,
  toConfig,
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
  withEmptyDefault,
  studioPaging,
  closeAllClients,
  clients,
  SYSTEM_SCHEMAS,
  SEARCH_METHODS,
  searchIndexesSql,
  parseSearchField,
  searchProperties,
  DEFAULT_USER,
  setDriver: (fake) => {
    driver = fake;
  },
};
