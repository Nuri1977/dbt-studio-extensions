'use strict';
// Main half of Rosetta Inlet: the registry that source and destination
// connectors plug into, the saved Inlet connections (source + destination +
// streams + schedule), the sync jobs, and the channels the Inlet screen uses.
//
// A connector is its own extension. Its manifest lists
// "extensionDependencies": ["rosetta-studio.inlet"], and its main half does:
//
//   const inlet = api.extensions.getExports('rosetta-studio.inlet');
//   api.subscriptions.push(inlet.registerSource(mySource));
//
// so the connector is listed while it is switched on and gone when it is off.

const protocol = require('./lib/protocol');
const specTools = require('./lib/spec');
const kit = require('./lib/kit');
const sql = require('./lib/sql');
const studioSql = require('./lib/studioSql');
const files = require('./lib/files');
const http = require('./lib/http');
const declarative = require('./lib/declarative');
const expr = require('./lib/expr');
const dialects = require('./lib/dialects');
const { runSync, applyState } = require('./lib/runner');
const { createStore } = require('./lib/store');
const { createStudioConnectionDestination } = require('./lib/destination');

const API_VERSION = 1;
const SCHEDULER_TICK_MS = 30 * 1000;

const messageOf = (error) => (error && error.message ? error.message : String(error));

// The parts of Studio Inlet uses, through api.studio. Kept in one place so
// the tests can hand in a stand-in.
const createStudioAdapter = (api) => {
  const { ConnectorsService } = api.studio;
  const findConnector = api.studio.findConnectorOfType || api.studio.getConnector;

  const run = async (connectionId, query) => {
    const response = await ConnectorsService.executeQueryForConnection({ connectionId, query });
    if (!response || !response.success) throw new Error((response && response.error) || 'The query failed');
    return response;
  };

  return {
    listConnections: async () => {
      const all = await ConnectorsService.loadConnections();
      return all.map((c) => ({ id: c.id, name: c.connection.name, type: c.connection.type }));
    },
    describe: async (connectionId) => {
      const model = await ConnectorsService.getConnectionById(connectionId);
      if (!model) return null;
      const connector = findConnector ? findConnector(model.connection.type) : null;
      const rules = connector && connector.descriptor && connector.descriptor.sql && connector.descriptor.sql.rules;
      return { id: model.id, name: model.connection.name, type: model.connection.type, quote: rules && rules.quote, connection: model.connection };
    },
    exec: async (connectionId, query) => (await run(connectionId, query)).data || [],
    select: async (connectionId, query) => {
      const response = await run(connectionId, query);
      return { rows: response.data || [], fields: response.fields || [] };
    },
    // Runs a statement with a connection object that is not saved in Studio
    // (a source pointed at a file), through the connector of its type.
    queryWith: async (connection, query) => {
      const connector = findConnector ? findConnector(connection.type) : null;
      if (!connector) throw new Error(`Studio has no ${connection.type} connection type`);
      const response = await connector.query(connection, query, { onCancelable: () => {} });
      if (!response || !response.success) throw new Error((response && response.error) || 'The query failed');
      return response;
    },
  };
};

// Secrets of saved Inlet connections, in Studio's keystore.
const createSecrets = (api) => {
  const keystore = api.studio.SecureStorageService;
  const account = (connectionId, side, fieldPath) => `inlet-${connectionId}-${side}-${fieldPath}`;
  const memory = new Map(); // when the keystore is missing (tests)
  return {
    get: async (connectionId, side, fieldPath) =>
      keystore ? keystore.getCredential(account(connectionId, side, fieldPath)) : memory.get(account(connectionId, side, fieldPath)) || null,
    set: async (connectionId, side, fieldPath, value) =>
      keystore ? keystore.setCredential(account(connectionId, side, fieldPath), value) : memory.set(account(connectionId, side, fieldPath), value),
    removeAll: async (connectionId) => {
      if (!keystore) {
        for (const key of [...memory.keys()]) if (key.startsWith(`inlet-${connectionId}-`)) memory.delete(key);
        return;
      }
      const all = (await keystore.findCredentials()) || [];
      const names = all.map((c) => (typeof c === 'string' ? c : c.account));
      for (const name of names.filter((n) => n && n.startsWith(`inlet-${connectionId}-`))) await keystore.deleteCredential(name); // eslint-disable-line no-await-in-loop
    },
  };
};

const createInlet = ({ api, studio, secrets, store, log, broadcast }) => {
  const sources = new Map(); // type -> { connector, extensionId }
  const destinations = new Map();
  const running = new Map(); // inlet connection id -> { controller, job }

  const describeConnector = (kind, connector) => {
    const s = connector.spec();
    return {
      kind,
      type: connector.type,
      displayName: connector.displayName || connector.type,
      description: connector.description || '',
      icon: connector.icon || null,
      releaseStage: connector.releaseStage || 'alpha',
      documentationUrl: s.documentationUrl || connector.documentationUrl || null,
      spec: s,
      builtin: !!connector.builtin,
    };
  };

  const register = (map, kind, connector, assert) => {
    assert(connector);
    if (map.has(connector.type)) throw new Error(`An Inlet ${kind} of type ${connector.type} is already registered`);
    map.set(connector.type, connector);
    log.info(`Inlet ${kind} registered: ${connector.type}`);
    broadcast('inlet:connectors-changed', {});
    return {
      dispose: () => {
        if (map.get(connector.type) === connector) {
          map.delete(connector.type);
          broadcast('inlet:connectors-changed', {});
        }
      },
    };
  };

  const registerSource = (connector) => register(sources, 'source', connector, kit.assertSource);
  // A source written as a config (see CONNECTORS.md): the parsed JSON, or
  // the path of the JSON file. options: { hooks, baseDir }.
  const registerConfigSource = (definitionOrFile, options = {}) => {
    const source = typeof definitionOrFile === 'string'
      ? declarative.loadConfigSource(definitionOrFile, options)
      : declarative.createConfigSource(definitionOrFile, options);
    return registerSource(source);
  };
  const registerDestination = (connector) => register(destinations, 'destination', connector, kit.assertDestination);

  const connectorOf = (kind, type) => {
    const connector = (kind === 'source' ? sources : destinations).get(type);
    if (!connector) {
      const error = new Error(`The ${kind} connector ${type} is not installed or is switched off. Install or switch on its extension in Settings → Extensions.`);
      error.failureType = protocol.FailureType.CONFIG_ERROR;
      throw error;
    }
    return connector;
  };

  // The config as a connector gets it: secrets put back, defaults filled in,
  // checked against its spec.
  const resolveConfig = async (kind, type, config, savedId) => {
    const connector = connectorOf(kind, type);
    const spec = connector.spec().connectionSpecification;
    let full = config || {};
    if (savedId) full = await specTools.restoreSecrets(spec, full, (p) => secrets.get(savedId, kind, p));
    full = specTools.applyDefaults(spec, full);
    const problems = specTools.validate(spec, full);
    if (problems.length) {
      const error = new Error(problems.join('; '));
      error.failureType = protocol.FailureType.CONFIG_ERROR;
      throw error;
    }
    return { connector, config: full, spec };
  };

  const check = async (kind, type, config, savedId) => {
    try {
      const { connector, config: full } = await resolveConfig(kind, type, config, savedId);
      const status = await connector.check(full);
      return status.connectionStatus;
    } catch (error) {
      return { status: 'FAILED', message: messageOf(error) };
    }
  };

  const discover = async (type, config, savedId) => {
    const { connector, config: full } = await resolveConfig('source', type, config, savedId);
    const catalog = await connector.discover(full);
    const problems = catalog.streams.flatMap((s, i) => protocol.validateStream(s, `stream ${s.name || i}`));
    if (problems.length) throw new Error(`The source described its streams wrongly: ${problems.join('; ')}`);
    return catalog;
  };

  // Saves an Inlet connection. Secrets in either config go to the keystore.
  const saveConnection = async (input) => {
    const draft = { ...input };
    const existing = draft.id ? store.get(draft.id) : null;
    if (!draft.name || !String(draft.name).trim()) throw new Error('Give the connection a name');
    for (const side of ['source', 'destination']) {
      if (!draft[side] || !draft[side].type) throw new Error(`Pick a ${side}`);
      connectorOf(side, draft[side].type);
    }
    const problems = protocol.validateConfiguredCatalog(draft.catalog, null);
    if (problems.length) throw new Error(problems.join('; '));
    // The id is needed for the keystore names, so save once to get it.
    const saved = existing || store.save({ name: draft.name, source: { type: draft.source.type, config: {} }, destination: { type: draft.destination.type, config: {} }, catalog: draft.catalog, draft: true });
    for (const side of ['source', 'destination']) {
      const spec = connectorOf(side, draft[side].type).spec().connectionSpecification;
      const { config, secrets: found } = specTools.splitSecrets(spec, draft[side].config || {});
      for (const s of found) await secrets.set(saved.id, side, s.path, s.value); // eslint-disable-line no-await-in-loop
      draft[side] = { type: draft[side].type, config };
    }
    const result = store.save({
      id: saved.id,
      name: String(draft.name).trim(),
      source: draft.source,
      destination: draft.destination,
      catalog: draft.catalog,
      schedule: draft.schedule || { type: 'manual' },
      draft: false,
    });
    broadcast('inlet:connections-changed', { id: result.id });
    return result;
  };

  const deleteConnection = async (id) => {
    if (running.has(id)) throw new Error('Stop the running sync first');
    store.remove(id);
    await secrets.removeAll(id);
    broadcast('inlet:connections-changed', { id });
  };

  const publicJob = (job) => ({ ...job });

  // Starts a sync of a saved connection. Resolves to the job once it is
  // started; the job's progress comes as 'inlet:job' events.
  const startSync = async (id, { trigger = 'manual' } = {}) => {
    const connection = store.get(id);
    if (!connection) throw new Error('This Inlet connection no longer exists');
    if (running.has(id)) throw new Error('A sync of this connection is already running');
    const job = {
      id: `${Date.now()}`,
      connectionId: id,
      trigger,
      status: 'running',
      startedAt: new Date().toISOString(),
      endedAt: null,
      streams: {},
      recordsRead: 0,
      recordsCommitted: 0,
      error: null,
      logs: [],
    };
    const controller = new AbortController();
    running.set(id, { controller, job });
    const addLog = (level, text) => {
      const line = { at: new Date().toISOString(), level, message: String(text) };
      job.logs.push(line);
      if (job.logs.length > 2000) job.logs.splice(0, job.logs.length - 2000);
      broadcast('inlet:job-log', { connectionId: id, jobId: job.id, line });
    };
    broadcast('inlet:job', publicJob({ ...job, logs: [] }));

    const finish = (result) => {
      Object.assign(job, {
        status: result.status,
        endedAt: new Date().toISOString(),
        streams: result.streams || job.streams,
        recordsRead: result.recordsRead || 0,
        recordsCommitted: result.recordsCommitted || 0,
        error: result.error || null,
        durationMs: result.durationMs,
      });
      running.delete(id);
      const saved = store.saveJob(id, job);
      store.save({ id, lastSync: { jobId: job.id, status: job.status, endedAt: job.endedAt, recordsCommitted: job.recordsCommitted } });
      broadcast('inlet:job', publicJob(saved));
      broadcast('inlet:connections-changed', { id });
      return saved;
    };

    const work = (async () => {
      try {
        addLog('INFO', `Sync started (${trigger})`);
        const src = await resolveConfig('source', connection.source.type, connection.source.config, id);
        const dst = await resolveConfig('destination', connection.destination.type, connection.destination.config, id);
        const result = await runSync({
          source: src.connector,
          sourceConfig: src.config,
          destination: dst.connector,
          destinationConfig: dst.config,
          catalog: connection.catalog,
          state: store.getState(id),
          signal: controller.signal,
          onLog: addLog,
          onProgress: (streams) => {
            job.streams = streams;
            broadcast('inlet:job', publicJob({ ...job, logs: [] }));
          },
          onState: (state) => store.setState(id, state),
        });
        addLog(result.status === 'succeeded' ? 'INFO' : 'ERROR', `Sync ${result.status}: ${result.recordsRead} read, ${result.recordsCommitted} written`);
        return finish(result);
      } catch (error) {
        addLog('ERROR', messageOf(error));
        return finish({ status: controller.signal.aborted ? 'cancelled' : 'failed', error: messageOf(error) });
      }
    })();
    job.done = undefined;
    running.get(id).promise = work;
    return { ...publicJob({ ...job, logs: [] }), wait: () => work };
  };

  const cancelSync = (id) => {
    const entry = running.get(id);
    if (!entry) return false;
    entry.controller.abort();
    return true;
  };

  // Interval schedules: { type: 'interval', minutes }.
  const tick = () => {
    const now = Date.now();
    for (const c of store.list()) {
      if (c.draft || !c.schedule || c.schedule.type !== 'interval' || running.has(c.id)) continue;
      const minutes = Math.max(5, Number(c.schedule.minutes) || 60);
      const last = c.lastSync && c.lastSync.endedAt ? Date.parse(c.lastSync.endedAt) : 0;
      if (now - last >= minutes * 60 * 1000) startSync(c.id, { trigger: 'schedule' }).catch((e) => log.warn(`Scheduled sync of ${c.name} did not start: ${messageOf(e)}`));
    }
  };

  const listConnectors = () => [
    ...[...sources.values()].map((c) => describeConnector('source', c)),
    ...[...destinations.values()].map((c) => describeConnector('destination', c)),
  ];

  // A saved connection as the UI gets it: secrets masked.
  const viewConnection = (c) => {
    if (!c) return null;
    const out = { ...c, running: running.has(c.id) };
    for (const side of ['source', 'destination']) {
      const connector = (side === 'source' ? sources : destinations).get(c[side].type);
      out[side] = { ...c[side], available: !!connector };
    }
    return out;
  };

  return {
    registerSource,
    registerConfigSource,
    registerDestination,
    listConnectors,
    check,
    discover,
    saveConnection,
    deleteConnection,
    startSync,
    cancelSync,
    tick,
    viewConnection,
    running,
    sources,
    destinations,
    store,
    studio,
  };
};

exports.activate = (api) => {
  const store = createStore(api.storagePath);
  const studio = createStudioAdapter(api);
  const secrets = createSecrets(api);
  const broadcast = (channel, payload) => {
    try {
      api.ipc.send(channel, payload);
    } catch (error) {
      /* no window open */
    }
  };
  const inlet = createInlet({ api, studio, secrets, store, log: api.log, broadcast });
  api.subscriptions.push(inlet.registerDestination(createStudioConnectionDestination(studio)));

  // Channels of the Inlet screen. Errors reach the screen as rejected calls.
  const handle = (channel, fn) => api.ipc.handle(channel, (_event, ...args) => fn(...args));
  handle('inlet:connectors', () => inlet.listConnectors());
  handle('inlet:studio-connections', () => studio.listConnections());
  handle('inlet:check', (kind, type, config, savedId) => inlet.check(kind, type, config, savedId));
  handle('inlet:discover', (type, config, savedId) => inlet.discover(type, config, savedId));
  handle('inlet:connections', () => store.list().filter((c) => !c.draft).map(inlet.viewConnection));
  handle('inlet:connection', (id) => inlet.viewConnection(store.get(id)));
  handle('inlet:save', (connection) => inlet.saveConnection(connection).then(inlet.viewConnection));
  handle('inlet:delete', (id) => inlet.deleteConnection(id));
  handle('inlet:sync', (id) => inlet.startSync(id).then(({ wait, ...job }) => job));
  handle('inlet:cancel', (id) => inlet.cancelSync(id));
  handle('inlet:jobs', (id) => store.listJobs(id).map(({ logs, ...rest }) => ({ ...rest, logCount: logs ? logs.length : 0 })));
  handle('inlet:job', (id, jobId) => {
    const live = inlet.running.get(id);
    if (live && live.job.id === jobId) return live.job;
    return store.listJobs(id).find((j) => j.id === jobId) || null;
  });
  handle('inlet:state', (id) => store.getState(id));
  handle('inlet:reset-state', (id, streamKeys) => {
    if (inlet.running.has(id)) throw new Error('Stop the running sync first');
    store.resetState(id, streamKeys);
    return store.getState(id);
  });

  const timer = setInterval(() => inlet.tick(), SCHEDULER_TICK_MS);
  if (timer.unref) timer.unref();
  api.subscriptions.push({ dispose: () => clearInterval(timer) });
  api.subscriptions.push({
    dispose: () => {
      for (const entry of inlet.running.values()) entry.controller.abort();
    },
  });

  const exportsStudio = { listConnections: studio.listConnections, describe: studio.describe, query: studio.select, queryWith: studio.queryWith };
  // What connector extensions (and other extensions) get.
  return {
    apiVersion: API_VERSION,
    protocolVersion: protocol.PROTOCOL_VERSION,
    registerSource: inlet.registerSource,
    // A source that is a config file run by the connector engine.
    registerConfigSource: inlet.registerConfigSource,
    configFormat: declarative.FORMAT_VERSION,
    registerDestination: inlet.registerDestination,
    listConnectors: inlet.listConnectors,
    // Runs a sync of a saved Inlet connection; resolves to the finished job.
    sync: async (id) => (await inlet.startSync(id, { trigger: 'api' })).wait(),
    protocol,
    spec: specTools,
    kit: { ...kit, files, http, config: { createSource: declarative.createConfigSource, loadSource: declarative.loadConfigSource, validate: declarative.validateDefinition, expr }, SqlTableStream: sql.SqlTableStream, createStudioSqlSource: (def) => studioSql.createStudioSqlSource({ kit, protocol, studio: exportsStudio }, def), pooledLogins: studioSql.pooledLogins },
    sql: { ...sql, dialects },
    runSync,
    applyState,
    // Queries through Studio's connections, for connectors that read a
    // database Studio already connects to.
    studio: exportsStudio,
    // Helpers for sources that read a database through a Studio connection.
    studioSql: { schemaFilter: studioSql.schemaFilter, groupTables: studioSql.groupTables, toSafeNumber: studioSql.toSafeNumber, text: studioSql.text },
  };
};

exports.deactivate = () => {};

// For the tests.
exports.createInlet = createInlet;
exports.createStudioAdapter = createStudioAdapter;
exports.createSecrets = createSecrets;
