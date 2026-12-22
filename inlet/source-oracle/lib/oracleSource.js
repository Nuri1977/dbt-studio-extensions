'use strict';
// The Oracle source of Rosetta Inlet: reads the tables and views of an
// Oracle database (12c and later, Autonomous Database, Oracle Database Free)
// with its own driver (oracledb in thin mode, bundled in vendor/oracledb.js),
// so it needs no Oracle Client, no Studio connection and no other extension.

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

// The login fields of the form, and a connection with them. Numbers past
// 15 digits and every date type come as text, 64-bit numbers and LOBs as
// text, so nothing loses digits on the way.
const connection = {
  required: ['host', 'service_name', 'username'],
  properties: {
    host: { type: 'string', title: 'Host', examples: ['db.example.com'], order: 0 },
    port: { type: 'integer', title: 'Port', default: 1521, minimum: 1, maximum: 65535, order: 1 },
    service_name: { type: 'string', title: 'Service name', examples: ['FREEPDB1', 'ORCLPDB1'], order: 2 },
    username: { type: 'string', title: 'User', order: 3 },
    password: { type: 'string', title: 'Password', secret: true, order: 4 },
  },
  open: async (login) => {
    const oracledb = require('../vendor/oracledb.js'); // eslint-disable-line global-require
    const conn = await oracledb.getConnection({ user: login.username, password: login.password || '', connectString: `${login.host}:${login.port || 1521}/${login.service_name}`, connectTimeout: 15 });
    const asText = { type: oracledb.DB_TYPE_VARCHAR };
    const dateTypes = [oracledb.DB_TYPE_DATE, oracledb.DB_TYPE_TIMESTAMP, oracledb.DB_TYPE_TIMESTAMP_TZ, oracledb.DB_TYPE_TIMESTAMP_LTZ];
    return {
      query: async (sql) => {
        const text = sql.trim();
        const result = await conn.execute(/^(BEGIN|DECLARE)\b/i.test(text) ? text : text.replace(/;$/, ''), [], {
          autoCommit: true,
          outFormat: oracledb.OUT_FORMAT_OBJECT,
          fetchTypeHandler: (meta) => {
            if (meta.dbType === oracledb.DB_TYPE_NUMBER && !(meta.precision >= 1 && meta.precision <= 15 && meta.scale === 0)) return asText;
            if (dateTypes.includes(meta.dbType)) return asText;
            return undefined;
          },
        });
        if (!result.metaData) return [];
        const rows = [];
        for (const row of result.rows || []) {
          const out = {};
          for (const meta of result.metaData) {
            let value = row[meta.name];
            if (value && typeof value === 'object' && typeof value.getData === 'function') value = String(await value.getData()); // eslint-disable-line no-await-in-loop
            else if (typeof value === 'bigint') value = value.toString();
            out[meta.name] = value === undefined ? null : value;
          }
          rows.push(out);
        }
        return rows;
      },
      close: () => conn.close(),
    };
  },
};

const createOracleSource = (inlet) =>
  inlet.kit.createStudioSqlSource({
    type: 'source-oracle',
    displayName: 'Oracle',
    description: 'Reads the tables and views of an Oracle database.',
    icon: inlet.kit.badgeIcon('ORA', '#C74634'),
    documentationUrl: 'https://github.com/Nuri1977/rosetta-studio-extensions/tree/main/inlet/source-oracle',
    connection,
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

module.exports = { createOracleSource, typeInfo, connection, SYSTEM_SCHEMAS };
