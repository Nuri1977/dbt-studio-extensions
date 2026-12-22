'use strict';
// Live test against a real MongoDB, through the Inlet core and this
// repository's MongoDB extension, into a DuckDB warehouse. Not part of
// `npm test`: run `npm run test:live` at the repository root. Skipped unless
// INLET_MONGODB_HOST is set and the server answers. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
//
//   INLET_MONGODB_HOST=localhost node --test tests/live.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { multiStudio, fakeApi } = require('../../core/tests/support/studio');
const core = require('../../core/main');
const connector = require('../main');

const e = process.env;
const database = e.INLET_MONGODB_DATABASE || 'inlet_live';
const mongo = {
  id: 'source',
  type: 'mongodb',
  name: 'Mongo',
  connectionString: '',
  host: e.INLET_MONGODB_HOST,
  port: Number(e.INLET_MONGODB_PORT || 27017),
  authType: e.INLET_MONGODB_PASSWORD ? 'password' : 'none',
  username: e.INLET_MONGODB_USER || '',
  password: e.INLET_MONGODB_PASSWORD || '',
  authSource: '',
  database,
  directConnection: true,
};
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inlet-mongodb-'));
const warehouseConn = { id: 'warehouse', type: 'duckdb', name: 'Warehouse', database_path: path.join(dir, 'warehouse.duckdb'), schema: 'main' };
const kit = multiStudio([warehouseConn, mongo]);
const why = !kit.available('duckdb') || !kit.available('mongodb') ? 'set INLET_DUCKDB_NODE_API (see core/tests/support/studio.js)' : !mongo.host ? 'set INLET_MONGODB_HOST' : false;

const run = async (type, conn, command) => {
  const res = await kit.run(type, conn, command);
  if (!res.success) throw new Error(`${res.error}\n${command.slice(0, 300)}`);
  return res.data;
};
const exec = (command) => run('mongodb', mongo, command);
const warehouse = (sql) => run('duckdb', warehouseConn, sql);
const n = async (sql) => Number((await warehouse(sql))[0].n);

const orders = Array.from({ length: 2500 }, (_, k) => {
  const i = k + 1;
  return `{ order_no: ${i}, customer_id: ${(i % 3) + 1}, total: ${i * 1.5}, paid: ${i % 2 === 0}, lines: [{ sku: "S${i % 7}", qty: ${(i % 4) + 1} }] }`;
});

let coreApi;
let inlet;
let saved;
let catalog;
const reachable = { ok: false };
const live = () => why || (reachable.ok ? false : 'the server is not reachable');

test('MongoDB: the server answers and the test database is made', { skip: why }, async (t) => {
  try {
    await exec('db.runCommand({ ping: 1 })');
    reachable.ok = true;
  } catch (error) {
    t.skip(`MongoDB is not reachable: ${error.message.split('\n')[0]}`);
    return;
  }
  for (const c of ['customers', 'orders', 'paid_orders']) await exec(`db.${c}.drop()`).catch(() => {}); // eslint-disable-line no-await-in-loop
  await exec(`db.customers.insertMany([
    { _id: 1, name: "Ada", amount: NumberDecimal("12.50"), attributes: { tier: "gold", tags: ["new", "vip"] }, signed_up: ISODate("2026-01-02T00:00:00Z"), updated_at: ISODate("2026-03-01T10:00:00Z") },
    { _id: 2, name: "Linus", amount: NumberDecimal("7.25"), attributes: null, updated_at: ISODate("2026-03-01T10:00:00Z") },
    { _id: NumberLong("9007199254740993"), name: "Grace", attributes: { tier: "silver" }, updated_at: ISODate("2026-03-02T09:30:00.123Z") }
  ])`);
  // In pages, to keep each command small.
  for (let i = 0; i < orders.length; i += 500) await exec(`db.orders.insertMany([${orders.slice(i, i + 500).join(',')}])`); // eslint-disable-line no-await-in-loop
  await exec("db.createView('paid_orders', 'orders', [{ $match: { paid: true } }, { $project: { order_no: 1, total: 1 } }])");
  coreApi = fakeApi({ studio: kit.studio });
  inlet = core.activate(coreApi);
  const connectorApi = fakeApi({ studio: kit.studio });
  connectorApi.exportsById.set('dbt-studio.inlet', inlet);
  connector.activate(connectorApi);
});

test('MongoDB: check and discover', { skip: why }, async (t) => {
  if (live()) return t.skip(live());
  const ok = await coreApi.invoke('inlet:check', 'source', 'source-mongodb', { connection_id: 'source' });
  assert.equal(ok.status, 'SUCCEEDED', ok.message);
  assert.match(ok.message, /3 collections in inlet_live/);
  const wrong = await coreApi.invoke('inlet:check', 'source', 'source-mongodb', { connection_id: 'warehouse' });
  assert.equal(wrong.status, 'FAILED');
  assert.match(wrong.message, /is a duckdb connection/);
  catalog = await coreApi.invoke('inlet:discover', 'source-mongodb', { connection_id: 'source' });
  const names = catalog.streams.map((s) => `${s.namespace}.${s.name}`).sort();
  assert.deepEqual(names, ['inlet_live.customers', 'inlet_live.orders', 'inlet_live.paid_orders']);
  const customers = catalog.streams.find((s) => s.name === 'customers');
  assert.deepEqual(customers.sourceDefinedPrimaryKey, [['_id']]);
  assert.deepEqual(customers.defaultCursorField, ['updated_at']);
  const p = customers.jsonSchema.properties;
  assert.deepEqual(p._id.type, ['null', 'integer']);
  assert.deepEqual(p.amount.type, ['null', 'number']);
  assert.deepEqual(p.attributes.type, ['null', 'object']);
  assert.equal(p.updated_at.format, 'date-time');
  const o = catalog.streams.find((s) => s.name === 'orders').jsonSchema.properties;
  assert.deepEqual(o.lines.type, ['null', 'array']);
  assert.deepEqual(o.paid.type, ['null', 'boolean']);
  t.diagnostic(`streams: ${names.join(', ')}`);
});

test('MongoDB: first sync into DuckDB', { skip: why }, async (t) => {
  if (live()) return t.skip(live());
  const stream = (name) => catalog.streams.find((s) => s.name === name);
  saved = await coreApi.invoke('inlet:save', {
    name: 'Mongo to warehouse',
    source: { type: 'source-mongodb', config: { connection_id: 'source', page_size: 1000 } },
    destination: { type: 'studio-connection', config: { connection_id: 'warehouse', schema: 'raw' } },
    catalog: {
      streams: [
        { stream: stream('customers'), syncMode: 'incremental', destinationSyncMode: 'append_dedup', cursorField: ['updated_at'], primaryKey: [['_id']] },
        { stream: stream('orders'), syncMode: 'full_refresh', destinationSyncMode: 'overwrite', cursorField: [], primaryKey: [['_id']] },
        { stream: stream('paid_orders'), syncMode: 'full_refresh', destinationSyncMode: 'append', cursorField: [], primaryKey: [] },
      ],
    },
  });
  const job = await inlet.sync(saved.id);
  assert.equal(job.status, 'succeeded', `${job.error}\n${job.logs.map((l) => l.message).join('\n')}`);
  assert.equal(job.recordsRead, 3 + 2500 + 1250);
  const rows = await warehouse('SELECT * FROM raw.customers ORDER BY _id');
  assert.equal(rows.length, 3);
  assert.equal(rows[0].name, 'Ada');
  assert.equal(Number(rows[0].amount), 12.5);
  assert.match(String(rows[0].updated_at), /^2026-03-01 10:00:00/);
  assert.deepEqual(JSON.parse(rows[0].attributes), { tier: 'gold', tags: ['new', 'vip'] });
  assert.equal(String(rows[2]._id), '9007199254740993', 'a 64-bit id arrives whole');
  assert.equal(await n('SELECT count(*) AS n FROM raw.orders'), 2500);
  assert.equal(await n('SELECT count(DISTINCT _id) AS n FROM raw.orders'), 2500, 'ObjectId keyset paging misses none and repeats none');
  assert.equal(await n("SELECT count(*) AS n FROM raw.orders WHERE json_extract_string(lines, '$[0].sku') IS NOT NULL"), 2500);
  assert.equal(await n('SELECT count(*) AS n FROM raw.paid_orders'), 1250);
  const state = await coreApi.invoke('inlet:state', saved.id);
  t.diagnostic(`saved cursor: ${JSON.stringify(state.streams)}`);
  assert.equal(state.streams['inlet_live.customers'].updated_at, '2026-03-02T09:30:00.123Z');
});

test('MongoDB: incremental sync reads only the changed documents and keeps one row per key', { skip: why }, async (t) => {
  if (live()) return t.skip(live());
  await exec('db.customers.updateOne({ _id: 1 }, { $set: { name: "Ada L.", updated_at: ISODate("2026-03-05T08:00:00Z") } })');
  await exec('db.customers.insertOne({ _id: 4, name: "Edsger", updated_at: ISODate("2026-03-05T08:00:00Z") })');
  const job = await inlet.sync(saved.id);
  assert.equal(job.status, 'succeeded', job.error);
  assert.equal(job.streams['inlet_live.customers'].read, 2);
  const rows = await warehouse('SELECT _id, name FROM raw.customers ORDER BY _id');
  assert.deepEqual(rows.map((r) => `${r._id}:${r.name}`), ['1:Ada L.', '2:Linus', '4:Edsger', '9007199254740993:Grace']);
  assert.equal(await n('SELECT count(*) AS n FROM raw.orders'), 2500, 'overwrite');
  assert.equal(await n('SELECT count(*) AS n FROM raw.paid_orders'), 2500, 'append');
  const again = await inlet.sync(saved.id);
  assert.equal(again.streams['inlet_live.customers'].read, 0, 'nothing new, nothing read');
});

test('MongoDB: a reset reads everything again, still one row per key', { skip: why }, async (t) => {
  if (live()) return t.skip(live());
  await coreApi.invoke('inlet:reset-state', saved.id, ['inlet_live.customers']);
  const job = await inlet.sync(saved.id);
  assert.equal(job.streams['inlet_live.customers'].read, 4);
  assert.equal(await n('SELECT count(*) AS n FROM raw.customers'), 4);
});

test('MongoDB: clean up', { skip: why }, async (t) => {
  if (live()) return t.skip(live());
  for (const c of ['paid_orders', 'customers', 'orders']) await exec(`db.${c}.drop()`).catch(() => {}); // eslint-disable-line no-await-in-loop
  coreApi.dispose();
  kit.dispose();
});
