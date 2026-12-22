'use strict';
// The Oracle source of Rosetta Inlet: reads the tables and views of an
// Oracle database (12c and later, Autonomous Database, Oracle Database Free)
// through an Oracle connection saved in dbt Studio.

// Schemas Oracle itself owns, left out unless the user names them.
const SYSTEM_SCHEMAS = [
  'SYS', 'SYSTEM', 'OUTLN', 'DBSNMP', 'APPQOSSYS', 'AUDSYS', 'CTXSYS', 'DBSFWUSER', 'DVSYS', 'DVF', 'GGSYS', 'GSMADMIN_INTERNAL',
  'GSMCATUSER', 'GSMUSER', 'LBACSYS', 'MDSYS', 'OJVMSYS', 'OLAPSYS', 'ORDDATA', 'ORDPLUGINS', 'ORDSYS', 'REMOTE_SCHEDULER_AGENT',
  'SI_INFORMTN_SCHEMA', 'SYS$UMF', 'SYSBACKUP', 'SYSDG', 'SYSKM', 'SYSRAC', 'WMSYS', 'XDB', 'XS$NULL', 'ANONYMOUS', 'MDDATA',
  'DGPDB_INT', 'GSMROOTUSER', 'DIP', 'PDBADMIN', 'OPS$ORACLE', 'VECSYS', 'BAASSYS', 'GRAPH$METADATA', 'GRAPH$PROXY_USER',
];

const quote = (name) => `"${String(name).replace(/"/g, '""')}"`;
const TS = 'YYYY-MM-DD"T"HH24:MI:SS.FF6';
const DT = 'YYYY-MM-DD"T"HH24:MI:SS';

// ALL_TAB_COLUMNS' DATA_TYPE to JSON Schema, and how it is read. Studio's
// Oracle connection gives dates in the session's own format, so dates and
// timestamps are read as ISO text here, and the cursor is written back with
// the same format.
const typeInfo = (dataType, column = {}) => {
  const t = String(dataType || '').toUpperCase();
  if (t === 'NUMBER') {
    const integer = column.scale === 0 || column.scale === '0';
    return integer ? { jsonSchema: { type: ['null', 'integer'] }, numeric: true, select: (q) => `TO_CHAR(${q})` } : { jsonSchema: { type: ['null', 'number'] }, numeric: true, select: (q) => `TO_CHAR(${q}, 'TM9', 'NLS_NUMERIC_CHARACTERS=''.,''')` };
  }
  if (t === 'FLOAT' || t === 'BINARY_FLOAT' || t === 'BINARY_DOUBLE') return { jsonSchema: { type: ['null', 'number'] }, numeric: true, select: (q) => `TO_CHAR(${q}, 'TM9', 'NLS_NUMERIC_CHARACTERS=''.,''')` };
  if (t === 'DATE') return { jsonSchema: { type: ['null', 'string'], format: 'date-time', 'x-inlet-type': 'timestamp_without_timezone' }, select: (q) => `TO_CHAR(${q}, '${DT}')`, cursorLiteral: (v) => `TO_DATE('${String(v).replace(/'/g, "''")}', '${DT}')` };
  if (/^TIMESTAMP.*WITH (LOCAL )?TIME ZONE/.test(t)) return { jsonSchema: { type: ['null', 'string'], format: 'date-time', 'x-inlet-type': 'timestamp_with_timezone' }, select: (q) => `TO_CHAR(${q} AT TIME ZONE 'UTC', '${TS}')`, cursorLiteral: (v) => `FROM_TZ(TO_TIMESTAMP('${String(v).replace(/'/g, "''")}', '${TS}'), 'UTC')` };
  if (t.startsWith('TIMESTAMP')) return { jsonSchema: { type: ['null', 'string'], format: 'date-time', 'x-inlet-type': 'timestamp_without_timezone' }, select: (q) => `TO_CHAR(${q}, '${TS}')`, cursorLiteral: (v) => `TO_TIMESTAMP('${String(v).replace(/'/g, "''")}', '${TS}')` };
  if (t === 'JSON') return { jsonSchema: { 'x-inlet-type': 'json' }, orderable: false, select: (q) => `JSON_SERIALIZE(${q} RETURNING CLOB)`, parse: (v) => (typeof v === 'string' ? JSON.parse(v) : v) };
  if (t === 'CLOB' || t === 'NCLOB' || t === 'LONG' || t === 'XMLTYPE') return { jsonSchema: { type: ['null', 'string'] }, orderable: false };
  if (t === 'BLOB' || t === 'RAW' || t === 'LONG RAW' || t === 'BFILE') return { jsonSchema: { type: ['null', 'string'] }, orderable: false, select: (q) => (t === 'RAW' ? `RAWTOHEX(${q})` : 'CAST(NULL AS VARCHAR2(1))') };
  if (t.startsWith('INTERVAL')) return { jsonSchema: { type: ['null', 'string'] }, select: (q) => `TO_CHAR(${q})` };
  return { jsonSchema: { type: ['null', 'string'] } };
};

const discover = (inlet) => async (query, config) => {
  const { schemaFilter, groupTables } = inlet.studioSql;
  const filter = schemaFilter('c.OWNER', config, SYSTEM_SCHEMAS);
  const columns = await query(
    `SELECT c.OWNER AS "schema_name", c.TABLE_NAME AS "table_name", c.COLUMN_NAME AS "column_name",
            c.DATA_TYPE AS "data_type", c.DATA_SCALE AS "scale", o.OBJECT_TYPE AS "table_type"
     FROM ALL_TAB_COLUMNS c
     JOIN ALL_OBJECTS o ON o.OWNER = c.OWNER AND o.OBJECT_NAME = c.TABLE_NAME AND o.OBJECT_TYPE IN ('TABLE', 'VIEW')
     WHERE ${filter} AND c.TABLE_NAME NOT LIKE 'BIN$%'
     ORDER BY c.OWNER, c.TABLE_NAME, c.COLUMN_ID`,
  );
  const keys = await query(
    `SELECT cc.OWNER AS "schema_name", cc.TABLE_NAME AS "table_name", cc.COLUMN_NAME AS "column_name"
     FROM ALL_CONSTRAINTS k
     JOIN ALL_CONS_COLUMNS cc ON cc.OWNER = k.OWNER AND cc.CONSTRAINT_NAME = k.CONSTRAINT_NAME
     WHERE k.CONSTRAINT_TYPE = 'P' AND ${schemaFilter('k.OWNER', config, SYSTEM_SCHEMAS)}
     ORDER BY cc.OWNER, cc.TABLE_NAME, cc.POSITION`,
  );
  const scaleOf = new Map(columns.map((c) => [`${c.schema_name}.${c.table_name}.${c.column_name}`, c.scale]));
  const tables = groupTables(columns, keys);
  for (const table of tables) for (const column of table.columns) column.scale = scaleOf.get(`${table.namespace}.${table.name}.${column.name}`);
  return tables;
};

const createOracleSource = (inlet) =>
  inlet.kit.createStudioSqlSource({
    type: 'source-oracle',
    displayName: 'Oracle',
    description: 'Reads the tables and views of an Oracle database.',
    icon: inlet.kit.badgeIcon('ORA', '#C74634'),
    documentationUrl: 'https://github.com/Nuri1977/dbt-studio-extensions/tree/main/inlet/source-oracle',
    connectionTypes: ['oracle'],
    quote,
    typeInfo,
    discover: discover(inlet),
    page: (sql, limit, offset) => `${sql} OFFSET ${offset} ROWS FETCH NEXT ${limit} ROWS ONLY`,
    literal: (value, column) => {
      if (column.info.cursorLiteral) return column.info.cursorLiteral(value);
      if (typeof value === 'number' || (column.info.numeric && /^-?\d+(\.\d+)?$/.test(String(value)))) return String(value);
      return `'${String(value).replace(/'/g, "''")}'`;
    },
  });

module.exports = { createOracleSource, typeInfo, SYSTEM_SCHEMAS };
