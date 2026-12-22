'use strict';
// The MySQL source of Rosetta Inlet: reads the tables and views of a MySQL
// (or MariaDB) server through a MySQL connection saved in dbt Studio.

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

const createMySqlSource = (inlet) =>
  inlet.kit.createStudioSqlSource({
    type: 'source-mysql',
    displayName: 'MySQL',
    description: 'Reads the tables and views of a MySQL or MariaDB server.',
    icon: inlet.kit.badgeIcon('My', '#00758F'),
    documentationUrl: 'https://github.com/Nuri1977/dbt-studio-extensions/tree/main/inlet/source-mysql',
    connectionTypes: ['mysql'],
    schemaLabel: 'Databases',
    quote,
    typeInfo,
    discover: discover(inlet),
    // MySQL compares a quoted value with a column of any type, so the cursor needs no CAST.
    literal: (value, column) => (typeof value === 'number' || typeof value === 'bigint' || (column.info.numeric && /^-?\d+(\.\d+)?$/.test(String(value))) ? String(value) : `'${String(value).replace(/\\/g, '\\\\').replace(/'/g, "''")}'`),
  });

module.exports = { createMySqlSource, typeInfo, SYSTEM_SCHEMAS };
