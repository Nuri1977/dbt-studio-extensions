'use strict';
// An end-to-end test for a source that reads a SaaS app's API, run against
// recorded responses: a local server answers as the API does (see
// apiServer.js), and the connector is synced through the real Inlet core
// into a DuckDB warehouse, then the data changes and it is synced again.
//
// options:
//   name          e.g. 'Stripe'
//   type          the source type, e.g. 'source-stripe'
//   connector     the connector's main.js
//   api           { origins: { 'https://api.stripe.com': handler, ... }, advance() }
//                 advance() changes the recorded data between the syncs
//   config        the source config
//   badConfig     a config the API refuses, and badMessage, a pattern of the reason
//   streams       the stream names discover is expected to list
//   pick(stream)  optional: { syncMode, destinationSyncMode, cursorField } for a stream
//   first         { stream: rows read } on the first sync
//   second        { stream: rows read } on the incremental sync
//   after(ctx)    more checks, with ctx.warehouse(sql), ctx.n(sql), ctx.requests
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { multiStudio, fakeApi } = require('./studio');
const { startApi, redirect } = require('./apiServer');
const core = require('../../main');

const runRecordedApiSuite = (options) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `inlet-${options.type}-`));
  const warehouseConn = { id: 'warehouse', type: 'duckdb', name: 'Warehouse', database_path: path.join(dir, 'warehouse.duckdb'), schema: 'main' };
  const kit = multiStudio([warehouseConn]);
  const why = kit.available('duckdb') ? false : 'set INLET_DUCKDB_NODE_API (see core/tests/support/studio.js)';
  const warehouse = async (sql) => {
    // Read in UTC, so the checks do not depend on the machine's time zone.
    const res = await kit.run('duckdb', warehouseConn, sql, { timeZone: 'UTC' });
    if (!res.success) throw new Error(`${res.error}\n${sql}`);
    return res.data;
  };
  const n = async (sql) => Number((await warehouse(sql))[0].n);
  const servers = [];
  const requests = () => servers.flatMap((s) => s.requests);
  let coreApi;
  let inlet;
  let catalog;
  let saved;

  test(`${options.name}: recorded API up, core and connector on`, { skip: why }, async () => {
    const map = {};
    for (const [origin, handler] of Object.entries(options.api.origins)) {
      const server = await startApi(handler); // eslint-disable-line no-await-in-loop
      servers.push(server);
      map[origin] = server;
    }
    redirect(map);
    coreApi = fakeApi({ studio: kit.studio });
    inlet = core.activate(coreApi);
    const connectorApi = fakeApi({ studio: kit.studio });
    connectorApi.exportsById.set('rosetta-studio.inlet', inlet);
    options.connector.activate(connectorApi);
  });

  test(`${options.name}: check, and refused credentials are reported`, { skip: why }, async (t) => {
    const ok = await coreApi.invoke('inlet:check', 'source', options.type, options.config);
    assert.equal(ok.status, 'SUCCEEDED', ok.message);
    t.diagnostic(`check: ${ok.message}`);
    if (options.badConfig) {
      const bad = await coreApi.invoke('inlet:check', 'source', options.type, options.badConfig);
      assert.equal(bad.status, 'FAILED');
      if (options.badMessage) assert.match(bad.message, options.badMessage);
      t.diagnostic(`refused: ${bad.message}`);
    }
  });

  test(`${options.name}: discover`, { skip: why }, async () => {
    catalog = await coreApi.invoke('inlet:discover', options.type, options.config);
    assert.deepEqual(catalog.streams.map((s) => s.name), options.streams);
    for (const s of catalog.streams) assert.ok(Object.keys(s.jsonSchema.properties).length > 1, `${s.name} has columns`);
  });

  const configured = () =>
    catalog.streams.map((stream) => {
      const picked = options.pick ? options.pick(stream) : null;
      const incremental = stream.supportedSyncModes.includes('incremental');
      const pk = stream.sourceDefinedPrimaryKey || [];
      const base = incremental
        ? { syncMode: 'incremental', destinationSyncMode: pk.length ? 'append_dedup' : 'append', cursorField: stream.defaultCursorField || [] }
        : { syncMode: 'full_refresh', destinationSyncMode: 'overwrite', cursorField: [] };
      return { stream, ...base, ...(picked || {}), primaryKey: pk };
    });

  test(`${options.name}: first sync into DuckDB`, { skip: why }, async (t) => {
    saved = await coreApi.invoke('inlet:save', {
      name: `${options.name} to warehouse`,
      source: { type: options.type, config: options.config },
      destination: { type: 'studio-connection', config: { connection_id: 'warehouse', schema: 'raw' } },
      catalog: { streams: configured() },
    });
    const job = await inlet.sync(saved.id);
    assert.equal(job.status, 'succeeded', `${job.error}\n${job.logs.map((l) => l.message).join('\n')}`);
    const read = Object.fromEntries(Object.entries(job.streams).map(([k, v]) => [k, v.read]));
    t.diagnostic(`first sync read ${job.recordsRead}: ${JSON.stringify(read)}`);
    assert.deepEqual(read, options.first);
    const state = await coreApi.invoke('inlet:state', saved.id);
    t.diagnostic(`state: ${JSON.stringify(state.streams)}`);
  });

  test(`${options.name}: incremental sync after the data changed`, { skip: why }, async (t) => {
    options.api.advance();
    const job = await inlet.sync(saved.id);
    assert.equal(job.status, 'succeeded', `${job.error}\n${job.logs.map((l) => l.message).join('\n')}`);
    const read = Object.fromEntries(Object.entries(job.streams).map(([k, v]) => [k, v.read]));
    t.diagnostic(`incremental sync read ${job.recordsRead}: ${JSON.stringify(read)}`);
    assert.deepEqual(read, options.second);
    if (options.after) await options.after({ warehouse, n, requests: requests(), t });
  });

  test(`${options.name}: stop`, { skip: why }, async () => {
    coreApi.dispose();
    for (const s of servers) await s.close(); // eslint-disable-line no-await-in-loop
    delete process.env.INLET_HTTP_REDIRECT;
  });
};

module.exports = { runRecordedApiSuite };
