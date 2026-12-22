'use strict';
// End to end: a DuckDB file is synced into another DuckDB database through
// Rosetta Inlet, the way the app does it (the Inlet core and this connector
// activated as extensions, the destination written through a Studio
// connection). The source file is shop.duckdb with a schema named shop,
// so every name must be qualified with the database. Real DuckDB, through @duckdb/node-api; skipped when that
// package cannot be loaded (see ../../core/tests/support/studio.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { duckdbStudio, fakeApi } = require('../../core/tests/support/studio');
const core = require('../../core/main');
const connector = require('../main');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inlet-duckdb-'));
const sourcePath = path.join(dir, 'shop.duckdb');
const warehousePath = path.join(dir, 'warehouse.duckdb');

const kit = duckdbStudio([
  { id: 'warehouse', type: 'duckdb', name: 'Warehouse', database_path: warehousePath, schema: 'main' },
  { id: 'shop', type: 'duckdb', name: 'Shop', database_path: sourcePath, schema: 'main' },
]);
const skip = kit ? false : 'set INLET_DUCKDB_NODE_API to a folder with @duckdb/node-api';

const run = async (file, sql) => {
  const res = await kit.run(file, sql);
  if (!res.success) throw new Error(`${res.error}\n${sql}`);
  return res.data;
};

let coreApi;
let sourceApi;
let inlet;

test('setup: the source database and both extensions', { skip }, async () => {
  await run(sourcePath, 'CREATE SCHEMA shop');
  await run(
    sourcePath,
    `CREATE TABLE shop.shop.customers (id INTEGER PRIMARY KEY, name VARCHAR, amount DECIMAL(10,2), big HUGEINT,
      tags VARCHAR[], address STRUCT(city VARCHAR, zip VARCHAR), signed_up DATE, updated_at TIMESTAMP, note JSON)`,
  );
  await run(
    sourcePath,
    `INSERT INTO shop.shop.customers VALUES
      (1, 'Ada', 12.50, 170141183460469231731687303715884105727, ['vip','early'], {'city': 'Skopje', 'zip': '1000'}, DATE '2026-01-02', TIMESTAMP '2026-03-01 10:00:00', '{"a": 1}'),
      (2, 'Linus', 7.25, 2, [], {'city': 'Ohrid', 'zip': '6000'}, DATE '2026-02-03', TIMESTAMP '2026-03-01 10:00:00', NULL),
      (3, 'Grace', NULL, NULL, NULL, NULL, NULL, TIMESTAMP '2026-03-02 09:30:00', '[1,2]')`,
  );
  await run(sourcePath, 'CREATE TABLE shop.shop.orders (order_id BIGINT, customer_id INTEGER, total DOUBLE, paid BOOLEAN)');
  await run(sourcePath, "INSERT INTO shop.shop.orders SELECT i, (i % 3) + 1, i * 1.5, i % 2 = 0 FROM range(1, 2501) t(i)");
  await run(sourcePath, "CREATE VIEW shop.shop.paid_orders AS SELECT order_id, total FROM shop.shop.orders WHERE paid");
  await run(warehousePath, 'SELECT 1');

  coreApi = fakeApi({ studio: kit.studio });
  inlet = core.activate(coreApi);
  sourceApi = fakeApi({ studio: kit.studio });
  sourceApi.exportsById.set('dbt-studio.inlet', inlet);
  connector.activate(sourceApi);

  const connectors = await coreApi.invoke('inlet:connectors');
  assert.deepEqual(connectors.map((c) => `${c.kind}:${c.type}`).sort(), ['destination:studio-connection', 'source:source-duckdb']);
});

test('check: the source by file and by Studio connection, and the destination', { skip }, async () => {
  assert.equal((await coreApi.invoke('inlet:check', 'source', 'source-duckdb', { database_path: sourcePath })).status, 'SUCCEEDED');
  assert.equal((await coreApi.invoke('inlet:check', 'source', 'source-duckdb', { connection_id: 'shop' })).status, 'SUCCEEDED');
  const missing = await coreApi.invoke('inlet:check', 'source', 'source-duckdb', { database_path: path.join(dir, 'nope.duckdb') });
  assert.equal(missing.status, 'FAILED');
  assert.match(missing.message, /No DuckDB file/);
  assert.equal(fs.existsSync(path.join(dir, 'nope.duckdb')), false, 'a check must not create the file');
  const neither = await coreApi.invoke('inlet:check', 'source', 'source-duckdb', {});
  assert.match(neither.message, /Pick a Studio DuckDB connection/);
  const dst = await coreApi.invoke('inlet:check', 'destination', 'studio-connection', { connection_id: 'warehouse' });
  assert.equal(dst.status, 'SUCCEEDED', dst.message);
});

let catalog;
test('discover: tables, views, types, primary keys and a likely cursor', { skip }, async () => {
  catalog = await coreApi.invoke('inlet:discover', 'source-duckdb', { database_path: sourcePath });
  const names = catalog.streams.map((s) => `${s.namespace}.${s.name}`).sort();
  assert.deepEqual(names, ['shop.customers', 'shop.orders', 'shop.paid_orders']);
  const customers = catalog.streams.find((s) => s.name === 'customers');
  assert.deepEqual(customers.sourceDefinedPrimaryKey, [['id']]);
  assert.deepEqual(customers.defaultCursorField, ['updated_at']);
  assert.deepEqual(customers.supportedSyncModes, ['full_refresh', 'incremental']);
  const p = customers.jsonSchema.properties;
  assert.deepEqual(p.id.type, ['null', 'integer']);
  assert.deepEqual(p.amount.type, ['null', 'number']);
  assert.deepEqual(p.tags.type, ['null', 'array']);
  assert.deepEqual(p.address.type, ['null', 'object']);
  assert.equal(p.signed_up.format, 'date');
  assert.equal(p.updated_at.format, 'date-time');
  assert.equal(p.note['x-inlet-type'], 'json');
});

let saved;
test('save and run a first sync', { skip }, async () => {
  const stream = (name) => catalog.streams.find((s) => s.name === name);
  saved = await coreApi.invoke('inlet:save', {
    name: 'Shop to warehouse',
    source: { type: 'source-duckdb', config: { database_path: sourcePath, page_size: 1000 } },
    destination: { type: 'studio-connection', config: { connection_id: 'warehouse', schema: 'raw_shop' } },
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
  assert.equal(job.recordsCommitted, 3 + 2500 + 1250);

  const customers = await run(warehousePath, 'SELECT * FROM raw_shop.customers ORDER BY id');
  assert.equal(customers.length, 3);
  assert.equal(customers[0].name, 'Ada');
  assert.equal(Number(customers[0].amount), 12.5);
  assert.equal(String(customers[0].big), '170141183460469231731687303715884105727');
  assert.equal(customers[0].tags, '["vip","early"]');
  assert.match(customers[0].address, /Skopje/);
  assert.equal(customers[0].signed_up, '2026-01-02');
  assert.equal(customers[0].updated_at, '2026-03-01 10:00:00');
  assert.ok(customers[0]._inlet_raw_id);
  assert.ok(customers[0]._inlet_extracted_at);
  const types = await run(warehousePath, "SELECT column_name, data_type FROM information_schema.columns WHERE table_schema = 'raw_shop' AND table_name = 'customers'");
  const typeOf = Object.fromEntries(types.map((t) => [t.column_name, t.data_type]));
  assert.equal(typeOf.id, 'BIGINT');
  assert.equal(typeOf.updated_at, 'TIMESTAMP');
  assert.equal(typeOf.signed_up, 'DATE');
  assert.equal(typeOf.tags, 'JSON');
  assert.equal(typeOf.paid, undefined);

  assert.equal((await run(warehousePath, 'SELECT count(*) AS n FROM raw_shop.orders'))[0].n, 2500n);
  assert.equal((await run(warehousePath, 'SELECT count(*) AS n FROM raw_shop.paid_orders'))[0].n, 1250n);
  const leftovers = await run(warehousePath, "SELECT table_name FROM information_schema.tables WHERE table_name LIKE '_inlet_%'");
  assert.deepEqual(leftovers, [], 'no stage tables are left behind');

  const state = await coreApi.invoke('inlet:state', saved.id);
  assert.deepEqual(state.streams['shop.customers'], { updated_at: '2026-03-02 09:30:00' });
  assert.equal(state.streams['shop.orders'], undefined, 'a full refresh stream keeps no state');
});

test('second sync: incremental reads only new rows and keeps one row per key', { skip }, async () => {
  await run(sourcePath, "UPDATE shop.shop.customers SET name = 'Ada L.', updated_at = TIMESTAMP '2026-03-05 08:00:00' WHERE id = 1");
  await run(sourcePath, "INSERT INTO shop.shop.customers (id, name, updated_at) VALUES (4, 'Edsger', TIMESTAMP '2026-03-05 08:00:00')");
  await run(sourcePath, 'DELETE FROM shop.shop.orders WHERE order_id > 2000');

  const job = await inlet.sync(saved.id);
  assert.equal(job.status, 'succeeded', job.error);
  assert.equal(job.streams['shop.customers'].read, 2, 'only the changed and the new customer are read');
  const customers = await run(warehousePath, 'SELECT id, name FROM raw_shop.customers ORDER BY id');
  assert.deepEqual(customers.map((c) => `${c.id}:${c.name}`), ['1:Ada L.', '2:Linus', '3:Grace', '4:Edsger']);
  assert.equal((await run(warehousePath, 'SELECT count(*) AS n FROM raw_shop.orders'))[0].n, 2000n, 'overwrite replaces the table');
  assert.equal((await run(warehousePath, 'SELECT count(*) AS n FROM raw_shop.paid_orders'))[0].n, 2250n, 'append adds again');
  const state = await coreApi.invoke('inlet:state', saved.id);
  assert.deepEqual(state.streams['shop.customers'], { updated_at: '2026-03-05 08:00:00' });

  const jobs = await coreApi.invoke('inlet:jobs', saved.id);
  assert.equal(jobs.length, 2);
  assert.equal(jobs[0].status, 'succeeded');
});

test('a sync with nothing new reads nothing; a reset reads everything again', { skip }, async () => {
  let job = await inlet.sync(saved.id);
  assert.equal(job.streams['shop.customers'].read, 0);
  await coreApi.invoke('inlet:reset-state', saved.id, ['shop.customers']);
  job = await inlet.sync(saved.id);
  assert.equal(job.streams['shop.customers'].read, 4);
  assert.equal((await run(warehousePath, 'SELECT count(*) AS n FROM raw_shop.customers'))[0].n, 4n, 'dedup keeps one row per key');
});

test('a failing source marks the job failed and leaves the overwrite table as it was', { skip }, async () => {
  const before = (await run(warehousePath, 'SELECT count(*) AS n FROM raw_shop.orders'))[0].n;
  // The source file goes away: the sync fails with the reason.
  const broken = await coreApi.invoke('inlet:save', { ...saved, source: { type: 'source-duckdb', config: { database_path: path.join(dir, 'gone.duckdb') } } });
  const job = await inlet.sync(broken.id);
  assert.equal(job.status, 'failed');
  assert.match(job.error, /No DuckDB file/);
  assert.equal((await run(warehousePath, 'SELECT count(*) AS n FROM raw_shop.orders'))[0].n, before);
});

test('switching the connector off removes it from Inlet', { skip }, async () => {
  sourceApi.dispose();
  const connectors = await coreApi.invoke('inlet:connectors');
  assert.deepEqual(connectors.map((c) => c.type), ['studio-connection']);
  const view = await coreApi.invoke('inlet:connection', saved.id);
  assert.equal(view.source.available, false);
  coreApi.dispose();
});
