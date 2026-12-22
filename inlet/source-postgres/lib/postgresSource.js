'use strict';
// The PostgreSQL source of Rosetta Inlet: reads the tables and views of a
// PostgreSQL database with its own driver (pg, bundled in vendor/pg.js), so
// it needs no Studio connection and no other extension.

const SYSTEM_SCHEMAS = ['information_schema', 'pg_catalog', 'pg_toast'];

const quote = (name) => `"${String(name).replace(/"/g, '""')}"`;

// information_schema's data_type (for arrays 'ARRAY', for enums and other
// user types the type's own name) to JSON Schema, and how it is read.
const typeInfo = (dataType) => {
  const t = String(dataType || '').toLowerCase();
  const asText = (q) => `${q}::text`;
  if (t === 'smallint' || t === 'integer') return { jsonSchema: { type: ['null', 'integer'] }, numeric: true };
  if (t === 'bigint') return { jsonSchema: { type: ['null', 'integer'] }, numeric: true };
  if (t === 'numeric' || t === 'decimal') return { jsonSchema: { type: ['null', 'number'] }, numeric: true, select: asText };
  if (t === 'real' || t === 'double precision') return { jsonSchema: { type: ['null', 'number'] }, numeric: true };
  if (t === 'boolean') return { jsonSchema: { type: ['null', 'boolean'] } };
  if (t === 'date') return { jsonSchema: { type: ['null', 'string'], format: 'date' }, select: asText };
  if (t === 'timestamp with time zone') return { jsonSchema: { type: ['null', 'string'], format: 'date-time', 'x-inlet-type': 'timestamp_with_timezone' }, select: asText };
  if (t.startsWith('timestamp')) return { jsonSchema: { type: ['null', 'string'], format: 'date-time', 'x-inlet-type': 'timestamp_without_timezone' }, select: asText };
  if (t.startsWith('time')) return { jsonSchema: { type: ['null', 'string'], format: 'time' }, select: asText };
  if (t === 'json' || t === 'jsonb') return { jsonSchema: { 'x-inlet-type': 'json' }, orderable: false, select: (q) => `${q}::text`, parse: (v) => (typeof v === 'string' ? JSON.parse(v) : v) };
  if (t === 'array') return { jsonSchema: { type: ['null', 'array'] }, orderable: false, select: (q) => `to_json(${q})::text`, parse: (v) => (typeof v === 'string' ? JSON.parse(v) : v) };
  if (t === 'bytea') return { jsonSchema: { type: ['null', 'string'], contentEncoding: 'base64' }, orderable: false, select: (q) => `encode(${q}, 'base64')` };
  if (t === 'xml' || t === 'tsvector' || t === 'point' || t === 'polygon') return { jsonSchema: { type: ['null', 'string'] }, orderable: false, select: asText };
  if (['text', 'character varying', 'character', 'uuid', 'citext', 'name'].includes(t)) return { jsonSchema: { type: ['null', 'string'] } };
  // Intervals, network types, enums and other user types: as their text.
  return { jsonSchema: { type: ['null', 'string'] }, select: asText };
};

const discover = (inlet) => async (query, config) => {
  const { schemaFilter, groupTables } = inlet.studioSql;
  const filter = schemaFilter('c.table_schema', config, SYSTEM_SCHEMAS);
  const columns = await query(
    `SELECT c.table_schema AS schema_name, c.table_name, c.column_name,
            CASE WHEN c.data_type = 'USER-DEFINED' THEN c.udt_name ELSE c.data_type END AS data_type,
            format_type(a.atttypid, a.atttypmod) AS cast_type, t.table_type
     FROM information_schema.columns c
     JOIN information_schema.tables t
       ON t.table_catalog = c.table_catalog AND t.table_schema = c.table_schema AND t.table_name = c.table_name
     JOIN pg_catalog.pg_namespace n ON n.nspname = c.table_schema
     JOIN pg_catalog.pg_class r ON r.relnamespace = n.oid AND r.relname = c.table_name
     JOIN pg_catalog.pg_attribute a ON a.attrelid = r.oid AND a.attname = c.column_name AND NOT a.attisdropped
     WHERE ${filter}
     ORDER BY c.table_schema, c.table_name, c.ordinal_position`,
  );
  const keys = await query(
    `SELECT kcu.table_schema AS schema_name, kcu.table_name, kcu.column_name
     FROM information_schema.table_constraints tc
     JOIN information_schema.key_column_usage kcu
       ON kcu.constraint_schema = tc.constraint_schema AND kcu.constraint_name = tc.constraint_name
      AND kcu.table_schema = tc.table_schema AND kcu.table_name = tc.table_name
     WHERE tc.constraint_type = 'PRIMARY KEY'
     ORDER BY kcu.table_schema, kcu.table_name, kcu.ordinal_position`,
  );
  return groupTables(columns, keys);
};

// The login fields of the form, and a connection with them. Rows come as
// pg gives them; the columns that need care are read as text (typeInfo).
const connection = {
  required: ['host', 'database', 'username'],
  properties: {
    host: { type: 'string', title: 'Host', examples: ['db.example.com'], order: 0 },
    port: { type: 'integer', title: 'Port', default: 5432, minimum: 1, maximum: 65535, order: 1 },
    database: { type: 'string', title: 'Database', default: 'postgres', order: 2 },
    username: { type: 'string', title: 'User', order: 3 },
    password: { type: 'string', title: 'Password', secret: true, order: 4 },
    ssl_mode: { type: 'string', title: 'SSL', enum: ['disable', 'require', 'verify-full'], default: 'disable', description: 'require encrypts without checking the certificate; verify-full also checks it.', order: 5 },
  },
  open: async (login) => {
    const { Client } = require('../vendor/pg.js'); // eslint-disable-line global-require
    const ssl = login.ssl_mode === 'verify-full' ? true : login.ssl_mode === 'require' ? { rejectUnauthorized: false } : false;
    const client = new Client({ host: login.host, port: login.port || 5432, database: login.database, user: login.username, password: login.password || '', ssl, connectionTimeoutMillis: 15000, application_name: 'Rosetta Inlet' });
    await client.connect();
    client.on('error', () => {}); // a dropped connection is reopened on the next sync
    return {
      query: async (sql) => {
        const results = await client.query(sql);
        return (Array.isArray(results) ? results[results.length - 1] : results).rows;
      },
      close: () => client.end(),
    };
  },
};

const createPostgresSource = (inlet) =>
  inlet.kit.createStudioSqlSource({
    type: 'source-postgres',
    displayName: 'PostgreSQL',
    description: 'Reads the tables and views of a PostgreSQL database.',
    icon: inlet.kit.badgeIcon('PG', '#336791'),
    documentationUrl: 'https://github.com/Nuri1977/rosetta-studio-extensions/tree/main/inlet/source-postgres',
    connection,
    quote,
    typeInfo,
    discover: discover(inlet),
  });

module.exports = { createPostgresSource, typeInfo, connection, SYSTEM_SCHEMAS };
