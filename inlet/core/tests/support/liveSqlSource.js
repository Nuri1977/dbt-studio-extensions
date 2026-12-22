'use strict';
// A live test for a source that reads a database with its own driver: a schema with a keyed table (decimal, JSON, a 64-bit id, a
// date, a timestamp cursor), a table with no key and a view is synced into a
// DuckDB warehouse through the real Inlet core, then changed and synced
// again. Each database gives its own SQL for the same data.
//
// options:
//   name           e.g. 'PostgreSQL'
//   type           e.g. 'postgres' (the source is source-<type>)
//   login          the source's login settings (host, port, username, password, ...)
//   connection     the source's own connection ({ open(login) }), also used to set up the data
//   connector      the connector's main.js
//   schema         the schema the test makes (dropped first)
//   setup          statements that make it, given the schema name
//   change         statements that update one row and add one, given the schema name
//   teardown       statements that drop it
//   bigId          the 64-bit id the keyed table holds, as text
//   dateIsTimestamp true when DATE holds a time too (Oracle)
//   jsonColumn     false when the database has no JSON type (attributes is then text holding JSON)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { multiStudio, fakeApi } = require('./studio');
const core = require('../../main');

const runLiveSourceSuite = (options) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `inlet-${options.type}-`));
  const warehousePath = path.join(dir, 'warehouse.duckdb');
  const connections = [{ id: 'warehouse', type: 'duckdb', name: 'Warehouse', database_path: warehousePath, schema: 'main' }];
  const kit = multiStudio(connections);
  let client = null;
  const reachable = { ok: false, reason: '' };
  const skip = () => {
    if (!kit.available('duckdb')) return 'set INLET_DUCKDB_NODE_API (see core/tests/support/studio.js)';
    if (!options.login.host) return `set the ${options.name} host`;
    return false;
  };
  const why = skip();
  const exec = async (sql) => {
    if (!client) client = await options.connection.open(options.login);
    try {
      return await client.query(sql);
    } catch (error) {
      throw new Error(`${error.message}\n${sql}`);
    }
  };
  const warehouse = async (sql) => {
    const res = await kit.run('duckdb', connections[0], sql);
    if (!res.success) throw new Error(`${res.error}\n${sql}`);
    return res.data;
  };
  const n = async (sql) => Number((await warehouse(sql))[0].n);

  let coreApi;
  let inlet;
  let saved;
  const sourceType = `source-${options.type}`;

  test(`${options.name}: the server answers and the test schema is made`, { skip: why }, async (t) => {
    try {
      await exec('SELECT 1');
      reachable.ok = true;
    } catch (error) {
      reachable.reason = error.message;
      t.skip(`${options.name} is not reachable: ${error.message.split('\n')[0]}`);
      return;
    }
    for (const sql of options.setup(options.schema)) await exec(sql); // eslint-disable-line no-await-in-loop
    await warehouse('SELECT 1');
    coreApi = fakeApi({ studio: kit.studio });
    inlet = core.activate(coreApi);
    const connectorApi = fakeApi({ studio: kit.studio });
    connectorApi.exportsById.set('rosetta-studio.inlet', inlet);
    options.connector.activate(connectorApi);
  });

  const live = () => why || (reachable.ok ? false : 'the server is not reachable');

  test(`${options.name}: check and discover`, { skip: why }, async (t) => {
    if (live()) return t.skip(live());
    const ok = await coreApi.invoke('inlet:check', 'source', sourceType, options.login);
    assert.equal(ok.status, 'SUCCEEDED', ok.message);
    const wrong = await coreApi.invoke('inlet:check', 'source', sourceType, { ...options.login, password: 'not-the-password' });
    assert.equal(wrong.status, 'FAILED');
    t.diagnostic(`a wrong password: ${wrong.message.split('\n')[0]}`);
    const catalog = await coreApi.invoke('inlet:discover', sourceType, { ...options.login, schemas: [options.schema] });
    const names = catalog.streams.map((s) => `${s.namespace}.${s.name}`).sort();
    assert.deepEqual(names, [`${options.schema}.customers`, `${options.schema}.orders`, `${options.schema}.paid_orders`]);
    const customers = catalog.streams.find((s) => s.name === 'customers');
    assert.deepEqual(customers.sourceDefinedPrimaryKey, [['id']]);
    assert.deepEqual(customers.defaultCursorField, ['updated_at']);
    const p = customers.jsonSchema.properties;
    assert.deepEqual(p.id.type, ['null', 'integer']);
    assert.deepEqual(p.amount.type, ['null', 'number']);
    assert.equal(p.signed_up.format, options.dateIsTimestamp ? 'date-time' : 'date');
    assert.equal(p.updated_at.format, 'date-time');
    if (options.jsonColumn !== false) assert.equal(p.attributes['x-inlet-type'], 'json');
    t.diagnostic(`streams: ${names.join(', ')}`);
    options.catalog = catalog;
  });

  test(`${options.name}: first sync into DuckDB`, { skip: why }, async (t) => {
    if (live()) return t.skip(live());
    const stream = (name) => options.catalog.streams.find((s) => s.name === name);
    saved = await coreApi.invoke('inlet:save', {
      name: `${options.name} to warehouse`,
      source: { type: sourceType, config: { ...options.login, schemas: [options.schema], page_size: 1000 } },
      destination: { type: 'studio-connection', config: { connection_id: 'warehouse', schema: 'raw' } },
      catalog: {
        streams: [
          { stream: stream('customers'), syncMode: 'incremental', destinationSyncMode: 'append_dedup', cursorField: ['updated_at'], primaryKey: [['id']] },
          { stream: stream('orders'), syncMode: 'full_refresh', destinationSyncMode: 'overwrite', cursorField: [], primaryKey: [] },
          { stream: stream('paid_orders'), syncMode: 'full_refresh', destinationSyncMode: 'append', cursorField: [], primaryKey: [] },
        ],
      },
    });
    const job = await inlet.sync(saved.id);
    assert.equal(job.status, 'succeeded', `${job.error}\n${job.logs.map((l) => l.message).join('\n')}`);
    assert.equal(job.recordsRead, 3 + 2500 + 1250);
    const rows = await warehouse('SELECT * FROM raw.customers ORDER BY id');
    assert.equal(rows.length, 3);
    assert.equal(rows[0].name, 'Ada');
    assert.equal(Number(rows[0].amount), 12.5);
    assert.match(String(rows[0].signed_up), /^2026-01-02/);
    assert.match(String(rows[0].updated_at), /^2026-03-01 10:00:00/);
    assert.equal(JSON.parse(rows[0].attributes).tier, 'gold');
    assert.equal(String(rows[2].id), options.bigId, 'a 64-bit id arrives whole');
    assert.equal(await n('SELECT count(*) AS n FROM raw.orders'), 2500);
    assert.equal(await n('SELECT count(*) AS n FROM raw.paid_orders'), 1250);
    const state = await coreApi.invoke('inlet:state', saved.id);
    t.diagnostic(`saved cursor: ${JSON.stringify(state.streams)}`);
    assert.ok(state.streams[`${options.schema}.customers`].updated_at);
  });

  test(`${options.name}: incremental sync reads only the changed rows and keeps one row per key`, { skip: why }, async (t) => {
    if (live()) return t.skip(live());
    for (const sql of options.change(options.schema)) await exec(sql); // eslint-disable-line no-await-in-loop
    const job = await inlet.sync(saved.id);
    assert.equal(job.status, 'succeeded', job.error);
    assert.equal(job.streams[`${options.schema}.customers`].read, 2);
    const rows = await warehouse('SELECT id, name FROM raw.customers ORDER BY id');
    assert.deepEqual(rows.map((r) => `${r.id}:${r.name}`), ['1:Ada L.', '2:Linus', '4:Edsger', `${options.bigId}:Grace`]);
    assert.equal(await n('SELECT count(*) AS n FROM raw.orders'), 2500, 'overwrite');
    assert.equal(await n('SELECT count(*) AS n FROM raw.paid_orders'), 2500, 'append');
    const again = await inlet.sync(saved.id);
    assert.equal(again.streams[`${options.schema}.customers`].read, 0, 'nothing new, nothing read');
  });

  test(`${options.name}: a reset reads everything again, still one row per key`, { skip: why }, async (t) => {
    if (live()) return t.skip(live());
    await coreApi.invoke('inlet:reset-state', saved.id, [`${options.schema}.customers`]);
    const job = await inlet.sync(saved.id);
    assert.equal(job.streams[`${options.schema}.customers`].read, 4);
    assert.equal(await n('SELECT count(*) AS n FROM raw.customers'), 4);
  });

  test(`${options.name}: clean up`, { skip: why }, async (t) => {
    if (live()) return t.skip(live());
    for (const sql of options.teardown(options.schema)) await exec(sql).catch(() => {}); // eslint-disable-line no-await-in-loop
    coreApi.dispose();
    if (client) await client.close().catch(() => {});
    if (kit.dispose) kit.dispose();
  });
};

module.exports = { runLiveSourceSuite };
