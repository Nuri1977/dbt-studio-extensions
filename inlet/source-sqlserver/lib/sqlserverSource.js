'use strict';
// The SQL Server source of Rosetta Inlet: reads the tables and views of a
// SQL Server, Azure SQL Database or Azure SQL Managed Instance database
// with its own driver (mssql, bundled in vendor/mssql.js), so it needs no
// Studio connection and no other extension.

const SYSTEM_SCHEMAS = ['sys', 'INFORMATION_SCHEMA', 'guest', 'db_owner', 'db_accessadmin', 'db_securityadmin', 'db_ddladmin', 'db_backupoperator', 'db_datareader', 'db_datawriter', 'db_denydatareader', 'db_denydatawriter'];

const quote = (name) => `[${String(name).replace(/]/g, ']]')}]`;

// INFORMATION_SCHEMA's DATA_TYPE to JSON Schema, and how it is read. The
// driver turns DECIMAL into a JavaScript number and dates into Date objects
// in UTC, so those are read as text instead, which keeps every digit and
// lets the saved cursor compare exactly.
const typeInfo = (dataType) => {
  const t = String(dataType || '').toLowerCase();
  if (t === 'bigint') return { jsonSchema: { type: ['null', 'integer'] }, numeric: true, select: (q) => `CONVERT(VARCHAR(20), ${q})` };
  if (['int', 'smallint', 'tinyint'].includes(t)) return { jsonSchema: { type: ['null', 'integer'] }, numeric: true };
  if (t === 'bit') return { jsonSchema: { type: ['null', 'boolean'] } };
  if (['decimal', 'numeric', 'money', 'smallmoney'].includes(t)) return { jsonSchema: { type: ['null', 'number'] }, numeric: true, select: (q) => `CONVERT(VARCHAR(50), ${q})` };
  if (t === 'float' || t === 'real') return { jsonSchema: { type: ['null', 'number'] }, numeric: true };
  if (t === 'date') return { jsonSchema: { type: ['null', 'string'], format: 'date' }, select: (q) => `CONVERT(VARCHAR(10), ${q}, 23)` };
  if (t === 'datetimeoffset') return { jsonSchema: { type: ['null', 'string'], format: 'date-time', 'x-inlet-type': 'timestamp_with_timezone' }, select: (q) => `CONVERT(VARCHAR(40), ${q}, 126)` };
  if (['datetime', 'datetime2', 'smalldatetime'].includes(t)) return { jsonSchema: { type: ['null', 'string'], format: 'date-time', 'x-inlet-type': 'timestamp_without_timezone' }, select: (q) => `CONVERT(VARCHAR(33), ${q}, 126)` };
  if (t === 'time') return { jsonSchema: { type: ['null', 'string'], format: 'time' }, select: (q) => `CONVERT(VARCHAR(16), ${q})` };
  if (t === 'uniqueidentifier') return { jsonSchema: { type: ['null', 'string'] }, select: (q) => `CONVERT(VARCHAR(36), ${q})` };
  if (t === 'xml' || t === 'text' || t === 'ntext') return { jsonSchema: { type: ['null', 'string'] }, orderable: false, select: (q) => `CONVERT(NVARCHAR(MAX), ${q})` };
  if (['geography', 'geometry', 'hierarchyid'].includes(t)) return { jsonSchema: { type: ['null', 'string'] }, orderable: false, select: (q) => `${q}.ToString()` };
  if (['binary', 'varbinary', 'image', 'timestamp', 'rowversion'].includes(t)) return { jsonSchema: { type: ['null', 'string'] }, orderable: t === 'timestamp' || t === 'rowversion' };
  if (t === 'sql_variant') return { jsonSchema: { type: ['null', 'string'] }, orderable: false, select: (q) => `CONVERT(NVARCHAR(4000), ${q})` };
  return { jsonSchema: { type: ['null', 'string'] } };
};

const discover = (inlet) => async (query, config) => {
  const { schemaFilter, groupTables } = inlet.studioSql;
  const filter = schemaFilter('c.TABLE_SCHEMA', config, SYSTEM_SCHEMAS);
  const columns = await query(
    `SELECT c.TABLE_SCHEMA AS schema_name, c.TABLE_NAME AS table_name, c.COLUMN_NAME AS column_name,
            c.DATA_TYPE AS data_type,
            CASE WHEN c.DATA_TYPE IN ('datetime2', 'datetimeoffset', 'time') THEN c.DATA_TYPE + '(' + CAST(c.DATETIME_PRECISION AS VARCHAR(2)) + ')' ELSE c.DATA_TYPE END AS cast_type,
            t.TABLE_TYPE AS table_type
     FROM INFORMATION_SCHEMA.COLUMNS c
     JOIN INFORMATION_SCHEMA.TABLES t ON t.TABLE_CATALOG = c.TABLE_CATALOG AND t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME
     WHERE ${filter}
     ORDER BY c.TABLE_SCHEMA, c.TABLE_NAME, c.ORDINAL_POSITION`,
  );
  const keys = await query(
    `SELECT k.TABLE_SCHEMA AS schema_name, k.TABLE_NAME AS table_name, k.COLUMN_NAME AS column_name
     FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc
     JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE k
       ON k.CONSTRAINT_SCHEMA = tc.CONSTRAINT_SCHEMA AND k.CONSTRAINT_NAME = tc.CONSTRAINT_NAME
     WHERE tc.CONSTRAINT_TYPE = 'PRIMARY KEY'
     ORDER BY k.TABLE_SCHEMA, k.TABLE_NAME, k.ORDINAL_POSITION`,
  );
  return groupTables(columns, keys);
};

// Column names for a row: SQL Server allows empty and repeated ones.
const uniqueNames = (columns) => {
  const seen = new Map();
  return columns.map((column, index) => {
    const base = column && column.name ? column.name : `column${index + 1}`;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
};

// The error of a batch: the first message says why.
const messageOf = (error) => {
  const parts = [...(error.precedingErrors || []).map((e) => e && e.message).filter(Boolean), error.message || String(error)];
  const original = error.originalError && error.originalError.message;
  if (original && !parts.includes(original)) parts.push(original);
  return parts.join('\n');
};

// The login fields of the form (SQL Server sign-in), and a connection with them.
const connection = {
  required: ['host', 'database', 'username'],
  properties: {
    host: { type: 'string', title: 'Host', examples: ['myserver.database.windows.net'], order: 0 },
    port: { type: 'integer', title: 'Port', default: 1433, minimum: 1, maximum: 65535, order: 1 },
    database: { type: 'string', title: 'Database', order: 2 },
    username: { type: 'string', title: 'User', order: 3 },
    password: { type: 'string', title: 'Password', secret: true, order: 4 },
    encrypt: { type: 'boolean', title: 'Encrypt the connection', default: true, order: 5 },
    trust_server_certificate: { type: 'boolean', title: 'Trust the server certificate', description: 'For a server with a self-signed certificate.', default: false, order: 6 },
  },
  open: async (login) => {
    const mssql = require('../vendor/mssql.js'); // eslint-disable-line global-require
    const pool = new mssql.ConnectionPool({
      server: String(login.host || '').trim(),
      port: login.port || 1433,
      database: login.database,
      user: login.username,
      password: login.password || '',
      connectionTimeout: 30000,
      requestTimeout: 0,
      options: { encrypt: login.encrypt !== false, trustServerCertificate: login.trust_server_certificate === true, appName: 'Rosetta Inlet', enableArithAbort: true },
      pool: { max: 2, min: 0, idleTimeoutMillis: 60000 },
    });
    try {
      await pool.connect();
    } catch (error) {
      throw new Error(messageOf(error));
    }
    return {
      query: async (sql) => {
        const request = pool.request();
        request.arrayRowMode = true;
        let result;
        try {
          result = await request.query(sql);
        } catch (error) {
          throw new Error(messageOf(error));
        }
        const sets = result.recordsets || [];
        if (!sets.length) return [];
        const last = sets.length - 1;
        const names = uniqueNames((result.columns || [])[last] || []);
        return (sets[last] || []).map((row) => Object.fromEntries(names.map((name, i) => [name, Buffer.isBuffer(row[i]) ? `0x${row[i].toString('hex').toUpperCase()}` : row[i]])));
      },
      close: () => pool.close(),
    };
  },
};

const createSqlServerSource = (inlet) =>
  inlet.kit.createStudioSqlSource({
    type: 'source-sqlserver',
    displayName: 'SQL Server',
    description: 'Reads the tables and views of a SQL Server or Azure SQL database.',
    icon: inlet.kit.badgeIcon('SQL', '#A91D22'),
    documentationUrl: 'https://github.com/Nuri1977/rosetta-studio-extensions/tree/main/inlet/source-sqlserver',
    connection,
    quote,
    typeInfo,
    discover: discover(inlet),
    // T-SQL pages an ordered SELECT with OFFSET ... FETCH.
    page: (sql, limit, offset) => `${sql} OFFSET ${offset} ROWS FETCH NEXT ${limit} ROWS ONLY`,
  });

module.exports = { createSqlServerSource, typeInfo, connection, SYSTEM_SCHEMAS };
