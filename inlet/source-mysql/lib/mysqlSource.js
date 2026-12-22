'use strict';
// The MySQL source of Rosetta Inlet: reads the tables and views of a MySQL
// (or MariaDB) server with its own driver (mysql2, bundled in
// vendor/mysql2.js), so it needs no Studio connection and no other extension.

const SYSTEM_SCHEMAS = ['information_schema', 'mysql', 'performance_schema', 'sys'];

const quote = (name) => `\`${String(name).replace(/`/g, '``')}\``;

// information_schema's DATA_TYPE to JSON Schema, and how it is read.
// COLUMN_TYPE (castType) tells unsigned BIGINT apart.
const typeInfo = (dataType, column = {}) => {
  const t = String(dataType || '').toLowerCase();
  const full = String(column.castType || '').toLowerCase();
  if (t === 'bigint' && full.includes('unsigned')) return { jsonSchema: { type: ['null', 'integer'], 'x-inlet-type': 'big_integer' }, numeric: true, select: (q) => `CAST(${q} AS CHAR)` };
  // Studio's MySQL connection reads BIGINT as a JavaScript number, which
  // loses digits past 2^53, so BIGINT is read as text and turned into a
  // number only when it fits.
  if (t === 'bigint') return { jsonSchema: { type: ['null', 'integer'] }, numeric: true, select: (q) => `CAST(${q} AS CHAR)` };
  if (['tinyint', 'smallint', 'mediumint', 'int', 'integer', 'year'].includes(t)) return { jsonSchema: { type: ['null', 'integer'] }, numeric: true };
  if (t === 'bit') return { jsonSchema: { type: ['null', 'integer'] }, numeric: true, select: (q) => `CAST(${q} + 0 AS UNSIGNED)` };
  if (t === 'decimal' || t === 'numeric') return { jsonSchema: { type: ['null', 'number'] }, numeric: true, select: (q) => `CAST(${q} AS CHAR)` };
  if (t === 'float' || t === 'double' || t === 'real') return { jsonSchema: { type: ['null', 'number'] }, numeric: true };
  if (t === 'date') return { jsonSchema: { type: ['null', 'string'], format: 'date' }, select: (q) => `DATE_FORMAT(${q}, '%Y-%m-%d')` };
  if (t === 'datetime') return { jsonSchema: { type: ['null', 'string'], format: 'date-time', 'x-inlet-type': 'timestamp_without_timezone' }, select: (q) => `DATE_FORMAT(${q}, '%Y-%m-%d %H:%i:%s.%f')` };
  // TIMESTAMP is stored in UTC and shown in the session's time zone; read as UTC text.
  if (t === 'timestamp') return { jsonSchema: { type: ['null', 'string'], format: 'date-time', 'x-inlet-type': 'timestamp_without_timezone' }, select: (q) => `DATE_FORMAT(${q}, '%Y-%m-%d %H:%i:%s.%f')` };
  if (t === 'time') return { jsonSchema: { type: ['null', 'string'], format: 'time' }, select: (q) => `CAST(${q} AS CHAR)` };
  if (t === 'json') return { jsonSchema: { 'x-inlet-type': 'json' }, orderable: false, select: (q) => `CAST(${q} AS CHAR)`, parse: (v) => (typeof v === 'string' ? JSON.parse(v) : v) };
  if (/(blob|binary)$/.test(t)) return { jsonSchema: { type: ['null', 'string'], contentEncoding: 'base64' }, orderable: false, select: (q) => `TO_BASE64(${q})` };
  if (['geometry', 'point', 'linestring', 'polygon', 'multipoint', 'multilinestring', 'multipolygon', 'geometrycollection'].includes(t)) return { jsonSchema: { type: ['null', 'string'] }, orderable: false, select: (q) => `ST_AsText(${q})` };
  return { jsonSchema: { type: ['null', 'string'] } };
};

const discover = (inlet) => async (query, config) => {
  const { schemaFilter, groupTables } = inlet.studioSql;
  const filter = schemaFilter('c.TABLE_SCHEMA', config, SYSTEM_SCHEMAS);
  const columns = await query(
    `SELECT c.TABLE_SCHEMA AS schema_name, c.TABLE_NAME AS table_name, c.COLUMN_NAME AS column_name,
            c.DATA_TYPE AS data_type, c.COLUMN_TYPE AS cast_type, t.TABLE_TYPE AS table_type
     FROM information_schema.COLUMNS c
     JOIN information_schema.TABLES t ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME
     WHERE ${filter}
     ORDER BY c.TABLE_SCHEMA, c.TABLE_NAME, c.ORDINAL_POSITION`,
  );
  const keys = await query(
    `SELECT TABLE_SCHEMA AS schema_name, TABLE_NAME AS table_name, COLUMN_NAME AS column_name
     FROM information_schema.KEY_COLUMN_USAGE
     WHERE CONSTRAINT_NAME = 'PRIMARY'
     ORDER BY TABLE_SCHEMA, TABLE_NAME, ORDINAL_POSITION`,
  );
  return groupTables(columns, keys);
};

// The login fields of the form, and a connection with them.
const connection = {
  required: ['host', 'username'],
  properties: {
    host: { type: 'string', title: 'Host', examples: ['db.example.com'], order: 0 },
    port: { type: 'integer', title: 'Port', default: 3306, minimum: 1, maximum: 65535, order: 1 },
    database: { type: 'string', title: 'Database to connect to', description: 'Optional; pick the databases to read below.', order: 2 },
    username: { type: 'string', title: 'User', order: 3 },
    password: { type: 'string', title: 'Password', secret: true, order: 4 },
    ssl_mode: { type: 'string', title: 'SSL', enum: ['disable', 'require', 'verify-full'], default: 'disable', description: 'require encrypts without checking the certificate; verify-full also checks it.', order: 5 },
  },
  open: async (login) => {
    const mysql = require('../vendor/mysql2.js'); // eslint-disable-line global-require
    const ssl = login.ssl_mode === 'verify-full' ? {} : login.ssl_mode === 'require' ? { rejectUnauthorized: false } : undefined;
    const conn = await mysql.createConnection({ host: login.host, port: login.port || 3306, user: login.username, password: login.password || '', database: login.database || undefined, ssl, connectTimeout: 15000 });
    conn.on('error', () => {}); // a dropped connection is reopened on the next sync
    return {
      query: async (sql) => {
        const [rows] = await conn.query(sql);
        return Array.isArray(rows) ? rows : [];
      },
      close: () => conn.end(),
    };
  },
};

const createMySqlSource = (inlet) =>
  inlet.kit.createStudioSqlSource({
    type: 'source-mysql',
    displayName: 'MySQL',
    description: 'Reads the tables and views of a MySQL or MariaDB server.',
    icon: inlet.kit.badgeIcon('My', '#00758F'),
    documentationUrl: 'https://github.com/Nuri1977/rosetta-studio-extensions/tree/main/inlet/source-mysql',
    connection,
    schemaLabel: 'Databases',
    quote,
    typeInfo,
    discover: discover(inlet),
    // MySQL compares a quoted value with a column of any type, so the cursor needs no CAST.
    literal: (value, column) => (typeof value === 'number' || typeof value === 'bigint' || (column.info.numeric && /^-?\d+(\.\d+)?$/.test(String(value))) ? String(value) : `'${String(value).replace(/\\/g, '\\\\').replace(/'/g, "''")}'`),
  });

module.exports = { createMySqlSource, typeInfo, connection, SYSTEM_SCHEMAS };
