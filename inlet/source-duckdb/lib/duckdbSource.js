'use strict';
// The DuckDB source of Rosetta Inlet: reads the tables and views of a DuckDB
// database file into any Inlet destination.
//
// It runs its queries through dbt Studio's own DuckDB connection type (the
// DuckDB engine Studio ships), so this extension bundles no native driver.
// The database is either a DuckDB connection saved in Studio or a file path.

const fs = require('node:fs');

const SYSTEM_SCHEMAS = ['information_schema', 'pg_catalog'];

const icon =
  'data:image/svg+xml;base64,' +
  Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="32" fill="#1a1a1a"/><circle cx="27" cy="32" r="14" fill="#fff100"/><rect x="43" y="26" width="10" height="12" rx="3" fill="#fff100"/></svg>',
  ).toString('base64');

const spec = () => ({
  documentationUrl: 'https://github.com/Nuri1977/dbt-studio-extensions/tree/main/inlet/source-duckdb',
  supportsIncremental: true,
  connectionSpecification: {
    type: 'object',
    title: 'DuckDB',
    properties: {
      connection_id: {
        type: 'string',
        title: 'Studio DuckDB connection',
        description: 'A DuckDB connection saved in Studio. Or leave it empty and give a file below.',
        'x-inlet-widget': 'studio-connection',
        'x-inlet-connection-types': ['duckdb'],
        order: 0,
      },
      database_path: {
        type: 'string',
        title: 'Database file',
        description: 'The path of a .duckdb file, when no Studio connection is picked.',
        'x-inlet-widget': 'file',
        examples: ['/Users/me/data/shop.duckdb'],
        order: 1,
      },
      schemas: {
        type: 'array',
        title: 'Schemas',
        description: 'Only these schemas. Empty for every schema.',
        items: { type: 'string' },
        default: [],
        order: 2,
      },
      include_views: {
        type: 'boolean',
        title: 'Include views',
        default: true,
        order: 3,
      },
      page_size: {
        type: 'integer',
        title: 'Rows per query',
        description: 'Records are read in pages of this many rows.',
        default: 10000,
        minimum: 100,
        maximum: 1000000,
        order: 4,
      },
    },
  },
});

// DuckDB's type name to JSON Schema, and how the value is selected and read.
const NESTED = /(\[\d*\]$)|^(STRUCT|MAP|UNION)\(/i;
const typeInfo = (dataType) => {
  const t = String(dataType || '').toUpperCase().trim();
  if (NESTED.test(t)) {
    const isList = /\[\d*\]$/.test(t);
    return { jsonSchema: { type: ['null', isList ? 'array' : 'object'] }, nested: true };
  }
  if (t === 'JSON') return { jsonSchema: { 'x-inlet-type': 'json' }, json: true };
  if (t === 'BOOLEAN' || t === 'BOOL') return { jsonSchema: { type: ['null', 'boolean'] } };
  if (/^(UBIGINT|HUGEINT|UHUGEINT|INT128)$/.test(t)) return { jsonSchema: { type: ['null', 'integer'], 'x-inlet-type': 'big_integer' }, numeric: true };
  if (/^(TINYINT|SMALLINT|INTEGER|INT|BIGINT|UTINYINT|USMALLINT|UINTEGER|INT1|INT2|INT4|INT8)$/.test(t)) return { jsonSchema: { type: ['null', 'integer'] }, numeric: true };
  if (/^(FLOAT|DOUBLE|REAL|FLOAT4|FLOAT8)$/.test(t)) return { jsonSchema: { type: ['null', 'number'] }, numeric: true };
  if (/^(DECIMAL|NUMERIC)/.test(t)) return { jsonSchema: { type: ['null', 'number'] }, numeric: true, decimal: true };
  if (t === 'DATE') return { jsonSchema: { type: ['null', 'string'], format: 'date' } };
  if (/^TIMESTAMP WITH TIME ZONE|^TIMESTAMPTZ/.test(t)) return { jsonSchema: { type: ['null', 'string'], format: 'date-time', 'x-inlet-type': 'timestamp_with_timezone' } };
  if (/^(TIMESTAMP|DATETIME)/.test(t)) return { jsonSchema: { type: ['null', 'string'], format: 'date-time', 'x-inlet-type': 'timestamp_without_timezone' } };
  if (/^TIME/.test(t)) return { jsonSchema: { type: ['null', 'string'], format: 'time' } };
  if (t === 'BLOB' || t === 'BYTEA') return { jsonSchema: { type: ['null', 'string'], contentEncoding: 'base64' }, blob: true };
  return { jsonSchema: { type: ['null', 'string'] } };
};

const quote = (name) => `"${String(name).replace(/"/g, '""')}"`;
const text = (value) => `'${String(value).replace(/'/g, "''")}'`;

const parseValue = (value, column) => {
  if (value === null || value === undefined) return null;
  const info = column.info;
  if (info.nested || info.json) {
    if (typeof value !== 'string') return value;
    try {
      return JSON.parse(value);
    } catch (error) {
      return value;
    }
  }
  if (info.decimal && typeof value === 'string') {
    const n = Number(value);
    return Number.isFinite(n) ? n : value;
  }
  if (typeof value === 'bigint') {
    return value <= BigInt(Number.MAX_SAFE_INTEGER) && value >= BigInt(Number.MIN_SAFE_INTEGER) ? Number(value) : value.toString();
  }
  return value;
};

const createDuckDBSource = ({ inlet }) => {
  const { Source, SqlTableStream } = inlet.kit;
  const { ConfigError } = inlet.protocol;

  // A function that runs one statement on the configured database.
  const queryFor = async (config) => {
    if (config.connection_id) {
      const info = await inlet.studio.describe(config.connection_id);
      if (!info) throw new ConfigError('The Studio connection picked for this source no longer exists');
      if (info.type !== 'duckdb') throw new ConfigError(`${info.name} is a ${info.type} connection, not DuckDB`);
      const path = info.connection && info.connection.database_path;
      if (path && !fs.existsSync(path)) throw new ConfigError(`The database file of ${info.name} is not there any more: ${path}`);
      return async (sql) => (await inlet.studio.query(config.connection_id, sql)).rows;
    }
    if (!config.database_path) throw new ConfigError('Pick a Studio DuckDB connection or give the path of a .duckdb file');
    // DuckDB creates a missing file when it opens it, so a mistyped path must fail here.
    if (!fs.existsSync(config.database_path)) throw new ConfigError(`No DuckDB file at ${config.database_path}`);
    if (fs.statSync(config.database_path).isDirectory()) throw new ConfigError(`${config.database_path} is a folder, not a DuckDB file`);
    const connection = { type: 'duckdb', name: 'Inlet DuckDB source', database_path: config.database_path, schema: 'main' };
    return async (sql) => (await inlet.studio.queryWith(connection, sql)).data || [];
  };

  // Tables and views with their columns and primary keys.
  const readTables = async (query, config) => {
    const wanted = (config.schemas || []).filter(Boolean);
    const schemaFilter = wanted.length
      ? `c.table_schema IN (${wanted.map(text).join(', ')})`
      : `c.table_schema NOT IN (${SYSTEM_SCHEMAS.map(text).join(', ')})`;
    const columns = await query(
      `SELECT c.table_schema AS schema_name, c.table_name, c.column_name, c.data_type, t.table_type
       FROM information_schema.columns c
       JOIN information_schema.tables t
         ON t.table_catalog = c.table_catalog AND t.table_schema = c.table_schema AND t.table_name = c.table_name
       WHERE c.table_catalog = current_database() AND ${schemaFilter}
       ORDER BY c.table_schema, c.table_name, c.ordinal_position`,
    );
    const keys = await query(
      `SELECT schema_name, table_name, to_json(constraint_column_names)::VARCHAR AS key_columns
       FROM duckdb_constraints()
       WHERE constraint_type = 'PRIMARY KEY' AND database_name = current_database()`,
    );
    const [{ db: catalog }] = await query('SELECT current_database() AS db');
    const keyOf = new Map(keys.map((k) => [`${k.schema_name}.${k.table_name}`, JSON.parse(k.key_columns)]));
    const tables = new Map();
    for (const row of columns) {
      const isView = String(row.table_type).toUpperCase().includes('VIEW');
      if (isView && config.include_views === false) continue;
      const id = `${row.schema_name}.${row.table_name}`;
      if (!tables.has(id)) {
        tables.set(id, { catalog, name: row.table_name, namespace: row.schema_name, isView, columns: [], primaryKey: keyOf.get(id) || [] });
      }
      const info = typeInfo(row.data_type);
      tables.get(id).columns.push({ name: row.column_name, type: row.data_type, info, jsonSchema: info.jsonSchema });
    }
    return [...tables.values()];
  };

  const dialectFor = (query, config) => ({
    query,
    quote,
    pageSize: config.page_size || 10000,
    selectExpression: (column) => {
      if (column.info.nested) return `to_json(${quote(column.name)})::VARCHAR`;
      if (column.info.json) return `${quote(column.name)}::VARCHAR`;
      if (column.info.blob) return `to_base64(${quote(column.name)})`;
      return quote(column.name);
    },
    parseValue,
    literal: (value, column) => (typeof value === 'number' || typeof value === 'bigint' ? String(value) : column.info.numeric && /^-?\d+(\.\d+)?$/.test(String(value)) ? String(value) : `CAST(${text(value)} AS ${column.type})`),
    // A full refresh pages in a stable order: the primary key, else the row
    // id of a table, else every column of a view.
    stableOrder: (table) => {
      if (table.primaryKey.length) return table.primaryKey.map(quote).join(', ');
      if (!table.isView) return 'rowid';
      return 'ALL';
    },
    tieBreak: (table) => (table.isView ? table.columns.filter((c) => !c.info.nested && !c.info.json).map((c) => quote(c.name)).join(', ') || null : 'rowid'),
  });

  class DuckDBSource extends Source {
    constructor() {
      super({
        type: 'source-duckdb',
        displayName: 'DuckDB',
        description: 'Reads the tables and views of a DuckDB database file.',
        icon,
        releaseStage: 'alpha',
      });
    }

    spec() {
      return spec();
    }

    async checkConnection(config) {
      try {
        const query = await queryFor(config);
        const rows = await query('SELECT count(*) AS n FROM information_schema.tables WHERE table_catalog = current_database()');
        return [true, `${rows[0] ? rows[0].n : 0} tables and views`];
      } catch (error) {
        return [false, error.message];
      }
    }

    async streams(config) {
      const query = await queryFor(config);
      const dialect = dialectFor(query, config);
      const tables = await readTables(query, config);
      return tables.map((table) => {
        const stream = new SqlTableStream(table, dialect, { pageSize: dialect.pageSize });
        // Offer a likely cursor first: a column named like an update time.
        const likely = table.columns.find((c) => /^(updated_at|modified_at|last_modified|updated|_updated_at)$/i.test(c.name));
        if (likely) stream.cursorField = [likely.name];
        return stream;
      });
    }
  }

  return new DuckDBSource();
};

module.exports = { createDuckDBSource, typeInfo, parseValue, spec };
