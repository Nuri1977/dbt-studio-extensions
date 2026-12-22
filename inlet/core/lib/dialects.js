'use strict';
// How the Studio connection destination writes SQL for each family of
// databases: quoting, column types, literals and the few statements that
// differ. DuckDB is the family tested end to end; the others follow each
// database's documented syntax and are marked as untested in the README.

const quoteWith = (open, close = open) => (name) => `${open}${String(name).split(close).join(close + close)}${close}`;

const stringLiteral = (value) => `'${String(value).replace(/'/g, "''")}'`;

const FAMILIES = {
  duckdb: {
    quote: quoteWith('"'),
    types: { string: 'VARCHAR', integer: 'BIGINT', number: 'DOUBLE', boolean: 'BOOLEAN', date: 'DATE', timestamp: 'TIMESTAMP', timestamptz: 'TIMESTAMPTZ', time: 'TIME', json: 'JSON', bigint: 'HUGEINT' },
    createSchema: (q, schema, ref) => [`CREATE SCHEMA IF NOT EXISTS ${ref ? ref(schema) : q(schema)}`],
    trueLiteral: 'TRUE',
    falseLiteral: 'FALSE',
  },
  postgres: {
    quote: quoteWith('"'),
    types: { string: 'TEXT', integer: 'BIGINT', number: 'DOUBLE PRECISION', boolean: 'BOOLEAN', date: 'DATE', timestamp: 'TIMESTAMP', timestamptz: 'TIMESTAMPTZ', time: 'TIME', json: 'JSONB', bigint: 'NUMERIC(39,0)' },
    createSchema: (q, schema) => [`CREATE SCHEMA IF NOT EXISTS ${q(schema)}`],
    trueLiteral: 'TRUE',
    falseLiteral: 'FALSE',
  },
  snowflake: {
    quote: quoteWith('"'),
    // VALUES takes constants only, so JSON goes into a VARCHAR column.
    types: { string: 'VARCHAR', integer: 'NUMBER(38,0)', number: 'FLOAT', boolean: 'BOOLEAN', date: 'DATE', timestamp: 'TIMESTAMP_NTZ', timestamptz: 'TIMESTAMP_TZ', time: 'TIME', json: 'VARCHAR', bigint: 'NUMBER(38,0)' },
    createSchema: (q, schema) => [`CREATE SCHEMA IF NOT EXISTS ${q(schema)}`],
    trueLiteral: 'TRUE',
    falseLiteral: 'FALSE',
  },
  mysql: {
    quote: quoteWith('`'),
    types: { string: 'LONGTEXT', integer: 'BIGINT', number: 'DOUBLE', boolean: 'BOOLEAN', date: 'DATE', timestamp: 'DATETIME(6)', timestamptz: 'DATETIME(6)', time: 'TIME(6)', json: 'JSON', bigint: 'DECIMAL(39,0)' },
    createSchema: (q, schema) => [`CREATE DATABASE IF NOT EXISTS ${q(schema)}`],
    trueLiteral: 'TRUE',
    falseLiteral: 'FALSE',
  },
  sqlserver: {
    quote: quoteWith('[', ']'),
    types: { string: 'NVARCHAR(MAX)', integer: 'BIGINT', number: 'FLOAT', boolean: 'BIT', date: 'DATE', timestamp: 'DATETIME2', timestamptz: 'DATETIMEOFFSET', time: 'TIME', json: 'NVARCHAR(MAX)', bigint: 'DECIMAL(38,0)' },
    createSchema: (q, schema) => [`IF NOT EXISTS (SELECT 1 FROM sys.schemas WHERE name = ${stringLiteral(schema)}) EXEC(${stringLiteral(`CREATE SCHEMA ${q(schema)}`)})`],
    trueLiteral: '1',
    falseLiteral: '0',
  },
  bigquery: {
    quote: quoteWith('`'),
    types: { string: 'STRING', integer: 'INT64', number: 'FLOAT64', boolean: 'BOOL', date: 'DATE', timestamp: 'DATETIME', timestamptz: 'TIMESTAMP', time: 'TIME', json: 'JSON', bigint: 'BIGNUMERIC' },
    createSchema: (q, schema) => [`CREATE SCHEMA IF NOT EXISTS ${q(schema)}`],
    trueLiteral: 'TRUE',
    falseLiteral: 'FALSE',
  },
};

// Which family a Studio connection type writes as. A type that is not known
// goes by the quoting its descriptor declares.
const FAMILY_OF_TYPE = {
  duckdb: 'duckdb',
  motherduck: 'duckdb',
  postgres: 'postgres',
  redshift: 'postgres',
  cockroachdb: 'postgres',
  timescaledb: 'postgres',
  yugabytedb: 'postgres',
  citus: 'postgres',
  alloydb: 'postgres',
  supabase: 'postgres',
  neon: 'postgres',
  greenplum: 'postgres',
  snowflake: 'snowflake',
  mysql: 'mysql',
  mariadb: 'mysql',
  tidb: 'mysql',
  singlestore: 'mysql',
  sqlserver: 'sqlserver',
  fabric: 'sqlserver',
  bigquery: 'bigquery',
};

const familyFor = (type, descriptorQuote) => {
  if (FAMILY_OF_TYPE[type]) return FAMILY_OF_TYPE[type];
  if (descriptorQuote === 'backtick') return 'mysql';
  if (descriptorQuote === 'bracket') return 'sqlserver';
  return 'postgres';
};

// The kind of column a JSON Schema property becomes.
const columnKind = (schema = {}) => {
  const types = (Array.isArray(schema.type) ? schema.type : [schema.type]).filter((t) => t && t !== 'null');
  const type = types[0] || 'string';
  const tag = schema['x-inlet-type'];
  if (tag === 'json') return 'json';
  if (type === 'string') {
    if (schema.format === 'date-time') return tag === 'timestamp_with_timezone' ? 'timestamptz' : 'timestamp';
    if (schema.format === 'date') return 'date';
    if (schema.format === 'time') return 'time';
    return 'string';
  }
  // Integers past 64 bits (DuckDB HUGEINT, unsigned BIGINT) get a wider column.
  if (type === 'integer') return tag === 'big_integer' ? 'bigint' : 'integer';
  if (type === 'number') return tag === 'integer' ? 'integer' : 'number';
  if (type === 'boolean') return 'boolean';
  if (type === 'object' || type === 'array') return 'json';
  return 'string';
};

const INTEGER_TEXT = /^-?\d+$/;
const INT64_MAX = BigInt('9223372036854775807');
const INT64_MIN = BigInt('-9223372036854775808');
const NUMBER_TEXT = /^-?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/;

// A value as a SQL literal for a column of the given kind. Returns
// { sql, changed } where changed says the value did not fit and was nulled.
const literal = (family, kind, value) => {
  if (value === null || value === undefined) return { sql: 'NULL', changed: false };
  switch (kind) {
    case 'integer':
    case 'bigint': {
      let text = null;
      if (typeof value === 'number' && Number.isFinite(value)) text = String(Math.trunc(value));
      else if (typeof value === 'bigint') text = value.toString();
      else if (typeof value === 'string' && INTEGER_TEXT.test(value.trim())) text = value.trim();
      if (text === null) return { sql: 'NULL', changed: true };
      // A 64-bit column cannot hold more; the value is nulled and counted.
      if (kind === 'integer' && (BigInt(text) > INT64_MAX || BigInt(text) < INT64_MIN)) return { sql: 'NULL', changed: true };
      return { sql: text, changed: typeof value === 'number' && !Number.isInteger(value) };
    }
    case 'number':
      if (typeof value === 'number') return Number.isFinite(value) ? { sql: String(value), changed: false } : { sql: 'NULL', changed: true };
      if (typeof value === 'bigint') return { sql: value.toString(), changed: false };
      if (typeof value === 'string' && NUMBER_TEXT.test(value.trim())) return { sql: value.trim(), changed: false };
      return { sql: 'NULL', changed: true };
    case 'boolean':
      if (typeof value === 'boolean') return { sql: value ? family.trueLiteral : family.falseLiteral, changed: false };
      if (value === 'true' || value === 1) return { sql: family.trueLiteral, changed: false };
      if (value === 'false' || value === 0) return { sql: family.falseLiteral, changed: false };
      return { sql: 'NULL', changed: true };
    case 'json':
      return { sql: stringLiteral(typeof value === 'string' ? value : JSON.stringify(value)), changed: false };
    default:
      return { sql: stringLiteral(typeof value === 'object' ? JSON.stringify(value) : value), changed: false };
  }
};

module.exports = { FAMILIES, familyFor, columnKind, literal, stringLiteral, quoteWith };
