'use strict';
// A source for a SQL database (PostgreSQL, MySQL, SQL Server, Oracle and
// the others). With `connection`, the source has its own driver and its own
// connection settings in the Inlet form, and needs nothing from Studio's
// connections or another extension. Without it, the source reads through
// one of the user's saved Studio connections.
//
//   connection   { properties, required, open(config) -> { query(sql) -> rows, close() } }
//                properties and required are the form fields of the login
//                (secret: true for a password); open connects with them.
//
// A connector gives what differs per database:
//   type, displayName, description, icon, documentationUrl
//   connectionTypes   the Studio connection types it reads, e.g. ['postgres']
//   quote(name)       identifier quoting
//   systemSchemas     schemas left out unless the user names them
//   discover(query, config) -> [{ namespace, name, isView, columns: [{ name, type }], primaryKey: [] }]
//   typeInfo(type, column) -> { jsonSchema, select?(quotedName), parse?(value), numeric?, orderable? }
//   page(sql, limit, offset)       paging syntax; default LIMIT/OFFSET
//   literal(value, column)         a cursor value as SQL; default CAST('text' AS type)
//   stableOrder(table) / tieBreak(table)  order for paging without a primary key
//   likelyCursor      a regular expression for column names offered as the cursor

const { Source } = require('./kit');
const { SqlTableStream } = require('./sql');
const { ConfigError } = require('./protocol');

// `inlet` is { studio } from the core: describe(connectionId) and query(connectionId, sql).

const text = (value) => `'${String(value).replace(/'/g, "''")}'`;

const toSafeNumber = (value) => {
  if (typeof value === 'bigint') return value <= BigInt(Number.MAX_SAFE_INTEGER) && value >= BigInt(Number.MIN_SAFE_INTEGER) ? Number(value) : value.toString();
  if (typeof value === 'string' && /^-?\d+$/.test(value)) {
    const n = Number(value);
    return Number.isSafeInteger(n) ? n : value;
  }
  if (typeof value === 'string' && /^-?\d*\.?\d+(e[-+]?\d+)?$/i.test(value)) return Number(value);
  return value;
};

const LIKELY_CURSOR = /^(updated_at|updatedat|modified_at|modifiedat|last_modified|last_modified_at|lastmodified|updated|modified|_updated_at|update_time|last_update|systemmodstamp)$/i;

const loginProperties = (def) => (def.connection
  ? def.connection.properties
  : {
      connection_id: {
        type: 'string',
        title: `Studio ${def.displayName} connection`,
        description: `A ${def.displayName} connection saved in Studio (Connections → Add). Its login stays in Studio's keystore.`,
        'x-inlet-widget': 'studio-connection',
        'x-inlet-connection-types': def.connectionTypes,
        order: 0,
      },
    });
const loginCount = (def) => Object.keys(loginProperties(def)).length;

const studioSqlSpec = (def) => ({
  documentationUrl: def.documentationUrl,
  supportsIncremental: true,
  connectionSpecification: {
    type: 'object',
    title: def.displayName,
    required: def.connection ? def.connection.required || [] : ['connection_id'],
    properties: {
      ...loginProperties(def),
      schemas: {
        type: 'array',
        title: def.schemaLabel || 'Schemas',
        description: `Only these ${(def.schemaLabel || 'schemas').toLowerCase()}. Empty for every one the login can read.`,
        items: { type: 'string' },
        default: [],
        order: loginCount(def) + 1,
      },
      include_views: { type: 'boolean', title: 'Include views', default: true, order: loginCount(def) + 2 },
      page_size: {
        type: 'integer',
        title: 'Rows per query',
        description: 'Records are read in pages of this many rows.',
        default: 10000,
        minimum: 100,
        maximum: 1000000,
        order: loginCount(def) + 3,
      },
    },
  },
});

// Open connections of a source's own driver, one per set of login
// settings, kept while they are used and closed after a short idle time.
const pooledLogins = (open, { idleMs = 30000 } = {}) => {
  const clients = new Map();
  const touch = (key, entry) => {
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => {
      clients.delete(key);
      Promise.resolve(entry.client).then((c) => c && c.close && c.close()).catch(() => {});
    }, idleMs);
    if (entry.timer.unref) entry.timer.unref();
  };
  return async (login) => {
    const key = JSON.stringify(login);
    let entry = clients.get(key);
    if (!entry) {
      entry = { client: open(login), timer: null };
      clients.set(key, entry);
      entry.client.catch(() => clients.delete(key));
    }
    touch(key, entry);
    const client = await entry.client;
    return async (sql) => {
      touch(key, entry);
      return client.query(sql);
    };
  };
};

const createStudioSqlSource = (inlet, def) => {
  const quote = def.quote;
  const loginKeys = def.connection ? Object.keys(def.connection.properties) : [];
  const own = def.connection ? pooledLogins(def.connection.open, def.connection) : null;

  const queryFor = async (config) => {
    if (own) return own(Object.fromEntries(loginKeys.map((k) => [k, config[k]])));
    if (!config.connection_id) throw new ConfigError(`Pick a Studio ${def.displayName} connection`);
    const info = await inlet.studio.describe(config.connection_id);
    if (!info) throw new ConfigError(`The Studio connection picked for this source no longer exists`);
    if (!def.connectionTypes.includes(info.type)) throw new ConfigError(`${info.name} is a ${info.type} connection, not ${def.displayName}`);
    return async (sql) => (await inlet.studio.query(config.connection_id, sql)).rows;
  };

  const columnOf = (column) => {
    const info = def.typeInfo(column.type, column);
    return { ...column, info, jsonSchema: info.jsonSchema };
  };

  const dialectFor = (query, config) => ({
    query,
    quote,
    pageSize: config.page_size || 10000,
    page: def.page,
    selectExpression: (column) => (column.info.select ? column.info.select(quote(column.name)) : quote(column.name)),
    parseValue: (value, column) => {
      if (value === null || value === undefined) return null;
      if (column.info.parse) return column.info.parse(value);
      if (value instanceof Date) return value.toISOString();
      if (column.info.numeric) return toSafeNumber(value);
      return value;
    },
    literal: def.literal || ((value, column) => (typeof value === 'number' || typeof value === 'bigint' ? String(value) : column.info.numeric && /^-?\d+(\.\d+)?$/.test(String(value)) ? String(value) : `CAST(${text(value)} AS ${column.castType || column.type})`)),
    stableOrder: (table) => {
      if (table.primaryKey.length) return table.primaryKey.map(quote).join(', ');
      if (def.stableOrder) return def.stableOrder(table);
      return table.columns.filter((c) => c.info.orderable !== false).map((c) => quote(c.name)).join(', ');
    },
    tieBreak: (table) => (def.tieBreak ? def.tieBreak(table) : table.columns.filter((c) => c.info.orderable !== false).map((c) => quote(c.name)).join(', ') || null),
  });

  class StudioSqlSource extends Source {
    constructor() {
      super({ type: def.type, displayName: def.displayName, description: def.description, icon: def.icon, releaseStage: def.releaseStage || 'alpha', documentationUrl: def.documentationUrl });
    }

    spec() {
      return studioSqlSpec(def);
    }

    async checkConnection(config) {
      try {
        const query = await queryFor(config);
        const tables = await def.discover(query, { ...config, include_views: true });
        return [true, `${tables.length} tables and views`];
      } catch (error) {
        return [false, error.message];
      }
    }

    async streams(config) {
      const query = await queryFor(config);
      const dialect = dialectFor(query, config);
      const tables = await def.discover(query, config);
      return tables
        .filter((t) => config.include_views !== false || !t.isView)
        .map((raw) => {
          const table = { ...raw, columns: raw.columns.map(columnOf), primaryKey: raw.primaryKey || [] };
          const stream = new SqlTableStream(table, dialect, { pageSize: dialect.pageSize });
          const likely = table.columns.find((c) => (def.likelyCursor || LIKELY_CURSOR).test(c.name));
          if (likely) stream.cursorField = [likely.name];
          return stream;
        });
    }
  }

  return new StudioSqlSource();
};

// The schemas a source reads: the ones named, else every one but the system ones.
const schemaFilter = (column, config, systemSchemas) => {
  const wanted = (config.schemas || []).filter(Boolean);
  return wanted.length ? `${column} IN (${wanted.map(text).join(', ')})` : `${column} NOT IN (${systemSchemas.map(text).join(', ')})`;
};

// Groups rows of (schema, table, column, type, table_type) into tables, with
// primary keys from rows of (schema, table, column) in key order.
const groupTables = (columnRows, keyRows, names = {}) => {
  const n = { schema: 'schema_name', table: 'table_name', column: 'column_name', type: 'data_type', tableType: 'table_type', ...names };
  const keys = new Map();
  for (const k of keyRows) {
    const id = `${k[n.schema]}.${k[n.table]}`;
    if (!keys.has(id)) keys.set(id, []);
    keys.get(id).push(k[n.column]);
  }
  const tables = new Map();
  for (const row of columnRows) {
    const id = `${row[n.schema]}.${row[n.table]}`;
    if (!tables.has(id)) {
      tables.set(id, {
        namespace: row[n.schema],
        name: row[n.table],
        isView: /VIEW/i.test(String(row[n.tableType] || '')),
        columns: [],
        primaryKey: keys.get(id) || [],
      });
    }
    tables.get(id).columns.push({ name: row[n.column], type: row[n.type], ...(row.cast_type ? { castType: row.cast_type } : {}) });
  }
  return [...tables.values()];
};

module.exports = { createStudioSqlSource, pooledLogins, studioSqlSpec, schemaFilter, groupTables, toSafeNumber, text };
