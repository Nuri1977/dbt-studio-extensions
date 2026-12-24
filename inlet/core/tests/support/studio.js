'use strict';
// Stand-ins for what Inlet gets from Rosetta Studio, for the tests.
//
// fakeApi() is an extension `api` with ipc, storage, log and subscriptions.
// duckdbStudio() gives api.studio pieces that run real DuckDB through
// @duckdb/node-api the way Studio's DuckDB connection type does (a new
// instance per statement, object values turned into their text, bigints
// passed through), so a sync can be tested end to end without the app. It
// returns null when @duckdb/node-api cannot be loaded: point
// INLET_DUCKDB_NODE_API at a folder that has it (Rosetta Studio's
// release/app/node_modules/@duckdb/node-api, for example).

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const loadDuckDB = () => {
  const candidates = [process.env.INLET_DUCKDB_NODE_API, '@duckdb/node-api'].filter(Boolean);
  for (const candidate of candidates) {
    try {
      return require(candidate); // eslint-disable-line global-require, import/no-dynamic-require
    } catch (error) {
      /* try the next */
    }
  }
  return null;
};

const toDisplayValue = (value) => (value !== null && typeof value === 'object' ? String(value) : value);

// options.timeZone sets DuckDB's TimeZone for this one statement. Inlet's own
// statements run without it, in the machine's zone as in Studio; the tests'
// own reads pass 'UTC', so a TIMESTAMPTZ shows and compares the same way in
// any zone.
const runDuckDB = async (duck, databasePath, sql, options = {}) => {
  const instance = await duck.DuckDBInstance.create(databasePath);
  const connection = await instance.connect();
  try {
    if (options.timeZone) await connection.run(`SET TimeZone = '${options.timeZone.replace(/'/g, "''")}'`);
    const result = await connection.run(sql);
    const rows = await result.getRows();
    const names = result.columnNames();
    const types = result.columnTypes();
    const fields = names.map((name, i) => ({ name, type: types[i] ? types[i].toString() : 'UNKNOWN' }));
    return {
      success: true,
      data: rows.map((row) => Object.fromEntries(fields.map((f, i) => [f.name, toDisplayValue(row[i])]))),
      fields,
    };
  } catch (error) {
    return { success: false, error: error.message };
  } finally {
    try {
      connection.closeSync();
    } catch (e) {
      /* closed */
    }
    try {
      instance.closeSync();
    } catch (e) {
      /* closed */
    }
  }
};

const duckdbStudio = (connections = []) => {
  const duck = loadDuckDB();
  if (!duck) return null;
  const models = connections.map((c) => ({ id: c.id, connection: c }));
  const duckdbConnector = {
    descriptor: { type: 'duckdb', displayName: 'DuckDB', sql: { rules: { quote: 'double' } } },
    query: (conn, sql) => runDuckDB(duck, conn.database_path, sql),
  };
  const ConnectorsService = {
    loadConnections: async () => models,
    getConnectionById: async (id) => models.find((m) => m.id === id),
    executeQueryForConnection: async ({ connectionId, query }) => {
      const model = models.find((m) => m.id === connectionId);
      if (!model) throw new Error(`Connection with id ${connectionId} not found`);
      return duckdbConnector.query(model.connection, query);
    },
  };
  return {
    duck,
    run: (databasePath, sql) => runDuckDB(duck, databasePath, sql),
    studio: {
      ConnectorsService,
      findConnectorOfType: (type) => (type === 'duckdb' ? duckdbConnector : undefined),
    },
  };
};

const fakeApi = ({ studio, storagePath } = {}) => {
  const handlers = new Map();
  const sent = [];
  const exportsById = new Map();
  const api = {
    storagePath: storagePath || fs.mkdtempSync(path.join(os.tmpdir(), 'inlet-test-')),
    subscriptions: [],
    log: { info() {}, warn() {}, error() {} },
    studio: studio || {},
    ipc: {
      handle: (channel, fn) => {
        if (handlers.has(channel)) throw new Error(`${channel} is registered twice`);
        handlers.set(channel, fn);
      },
      send: (channel, payload) => sent.push({ channel, payload }),
    },
    extensions: { getExports: (id) => exportsById.get(id) },
    // test helpers
    invoke: (channel, ...args) => {
      const fn = handlers.get(channel);
      if (!fn) throw new Error(`No handler for ${channel}`);
      return fn({}, ...args);
    },
    handlers,
    sent,
    exportsById,
    dispose: () => {
      for (const d of api.subscriptions.splice(0)) d.dispose();
    },
  };
  return api;
};

// Runs SQL the way Studio's PostgreSQL and MySQL connection types do: a new
// client per statement, the driver's own rows and fields. The drivers come
// from INLET_NODE_MODULES (Rosetta Studio's release/app/node_modules has both).
const loadDriver = (name) => {
  const base = process.env.INLET_NODE_MODULES;
  if (!base) return null;
  try {
    return require(path.join(base, name)); // eslint-disable-line global-require, import/no-dynamic-require
  } catch (error) {
    return null;
  }
};

// Oracle the way Studio's Oracle connection type reads it: thin mode, rows as
// objects, NUMBER beyond 15 digits and every date type fetched as text,
// bigints and LOBs turned into text. oracledb comes from INLET_ORACLE_NODE_MODULES
// (Rosetta Studio's release/app/node_modules has it), else INLET_NODE_MODULES.
const oracleRunner = () => {
  let driver = null;
  for (const base of [process.env.INLET_ORACLE_NODE_MODULES, process.env.INLET_NODE_MODULES].filter(Boolean)) {
    try {
      driver = require(path.join(base, 'oracledb')); // eslint-disable-line global-require, import/no-dynamic-require
      break;
    } catch (error) {
      /* next */
    }
  }
  if (!driver) return null;
  return async (conn, sql) => {
    let connection = null;
    try {
      connection = await driver.getConnection({ user: conn.username, password: conn.password, connectString: `${conn.host}:${conn.port}/${conn.serviceName}`, connectTimeout: 10 });
      const text = sql.trim();
      const result = await connection.execute(/^(BEGIN|DECLARE)\b/i.test(text) ? text : text.replace(/;$/, ''), [], {
        autoCommit: true,
        outFormat: driver.OUT_FORMAT_OBJECT,
        fetchTypeHandler: (meta) => {
          if (meta.dbType === driver.DB_TYPE_NUMBER && !(meta.precision >= 1 && meta.precision <= 15 && meta.scale === 0)) return { type: driver.DB_TYPE_VARCHAR };
          if ([driver.DB_TYPE_DATE, driver.DB_TYPE_TIMESTAMP, driver.DB_TYPE_TIMESTAMP_TZ, driver.DB_TYPE_TIMESTAMP_LTZ].includes(meta.dbType)) return { type: driver.DB_TYPE_VARCHAR };
          return undefined;
        },
      });
      if (!result.metaData) return { success: true, data: [], fields: [], rowCount: result.rowsAffected || 0 };
      const data = [];
      for (const row of result.rows || []) {
        const mapped = {};
        for (const meta of result.metaData) {
          let value = row[meta.name];
          if (value && typeof value === 'object' && typeof value.getData === 'function') value = String(await value.getData()); // eslint-disable-line no-await-in-loop
          else if (typeof value === 'bigint') value = value.toString();
          mapped[meta.name] = value === undefined ? null : value;
        }
        data.push(mapped);
      }
      return { success: true, data, fields: result.metaData.map((m) => ({ name: m.name, type: 0 })), rowCount: data.length };
    } catch (error) {
      return { success: false, error: error.message };
    } finally {
      if (connection) await connection.close().catch(() => {});
    }
  };
};

const runners = {
  oracle: oracleRunner,
  postgres: () => {
    const pg = loadDriver('pg');
    if (!pg) return null;
    return async (conn, sql) => {
      const client = new pg.Client({ host: conn.host, port: conn.port, user: conn.username, password: conn.password, database: conn.database, connectionTimeoutMillis: 5000 });
      try {
        await client.connect();
        const results = await client.query(sql);
        const result = Array.isArray(results) ? results[results.length - 1] : results;
        return { success: true, data: result.rows, fields: result.fields.map((f) => ({ name: f.name, type: f.dataTypeID })), rowCount: result.rowCount };
      } catch (error) {
        return { success: false, error: error.message };
      } finally {
        await client.end().catch(() => {});
      }
    };
  },
  mysql: () => {
    const mysql = loadDriver('mysql2/promise');
    if (!mysql) return null;
    return async (conn, sql) => {
      let connection = null;
      try {
        connection = await mysql.createConnection({ host: conn.host, port: conn.port, user: conn.username, password: conn.password, database: conn.database, connectTimeout: 5000 });
        const [rows, fields] = await connection.query(sql);
        if (Array.isArray(rows)) return { success: true, data: rows, fields: (fields || []).map((f) => ({ name: f.name, type: 0 })), rowCount: rows.length };
        return { success: true, data: [], fields: [], rowCount: rows.affectedRows, isCommand: true };
      } catch (error) {
        return { success: false, error: error.message };
      } finally {
        if (connection) await connection.end().catch(() => {});
      }
    };
  },
};

// A database extension of this repository (extensions/<type>), activated with
// a stand-in API so that its own query code runs, as it does in Studio.
const extensionConnectors = new Map();
const loadExtensionConnector = (type) => {
  if (extensionConnectors.has(type)) return extensionConnectors.get(type);
  const main = path.join(__dirname, '..', '..', '..', '..', 'extensions', type, 'main.js');
  let connector = null;
  if (fs.existsSync(main)) {
    const registered = [];
    const api = {
      connections: { register: (c) => { registered.push(c); return { dispose() {} }; }, onWillDelete: () => ({ dispose() {} }) },
      ipc: { handle: () => ({ dispose() {} }), send() {} },
      log: { info() {}, warn() {}, error() {} },
      subscriptions: [],
      storagePath: fs.mkdtempSync(path.join(os.tmpdir(), `ext-${type}-`)),
      studio: {},
      extensions: { getExports: () => undefined },
      ai: { tools: { add: () => ({ dispose() {} }) }, skills: { add: () => ({ dispose() {} }) } },
    };
    require(main).activate(api); // eslint-disable-line global-require, import/no-dynamic-require
    connector = registered.find((c) => c.descriptor && c.descriptor.type === type) || null;
  }
  extensionConnectors.set(type, connector);
  return connector;
};

// api.studio pieces for saved connections of several types. Types whose
// driver cannot be loaded are left out; `available(type)` says which.
const multiStudio = (connections) => {
  const duck = loadDuckDB();
  const query = {};
  if (duck) query.duckdb = (conn, sql, options) => runDuckDB(duck, conn.database_path, sql, options);
  for (const [type, make] of Object.entries(runners)) {
    const run = make();
    if (run) query[type] = run;
  }
  const quoteOf = { duckdb: 'double', postgres: 'double', mysql: 'backtick', oracle: 'double' };
  const connectors = Object.fromEntries(Object.entries(query).map(([type, q]) => [type, { descriptor: { type, sql: { rules: { quote: quoteOf[type] } } }, query: q }]));
  // Types no built-in runner covers come from this repository's database extensions.
  for (const c of connections) {
    if (connectors[c.type]) continue;
    const ext = loadExtensionConnector(c.type);
    if (ext) {
      connectors[c.type] = ext;
      query[c.type] = (conn, sql) => ext.query(conn, sql, { onCancelable() {} });
    }
  }
  const models = connections.map((c) => ({ id: c.id, connection: c }));
  return {
    available: (type) => !!query[type],
    dispose: () => {
      for (const ext of extensionConnectors.values()) if (ext && ext.dispose) ext.dispose();
    },
    // options (the tests' own reads): { timeZone } for DuckDB.
    run: (type, conn, sql, options) => (type === 'duckdb' ? query.duckdb(conn, sql, options) : query[type](conn, sql)),
    studio: {
      ConnectorsService: {
        loadConnections: async () => models,
        getConnectionById: async (id) => models.find((m) => m.id === id),
        executeQueryForConnection: async ({ connectionId, query: sql }) => {
          const model = models.find((m) => m.id === connectionId);
          if (!model) throw new Error(`Connection with id ${connectionId} not found`);
          return connectors[model.connection.type].query(model.connection, sql);
        },
      },
      findConnectorOfType: (type) => connectors[type],
    },
  };
};

module.exports = { duckdbStudio, multiStudio, fakeApi, toDisplayValue };
