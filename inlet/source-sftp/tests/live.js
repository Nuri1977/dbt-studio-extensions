'use strict';
// Live test against a real SFTP server, through the Inlet core, into a
// DuckDB warehouse. Not part of `npm test`: run `npm run test:live` at the
// repository root. Skipped unless INLET_SFTP_HOST is set. The test writes
// its files under INLET_SFTP_FOLDER (default inlet_live in the user's home)
// and removes them at the end. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
//
//   INLET_SFTP_HOST=localhost INLET_SFTP_PORT=2222 INLET_SFTP_USER=... INLET_SFTP_PASSWORD=... \
//   INLET_SFTP_KEY_FILE=... INLET_SFTP_KEY_PASSPHRASE=... INLET_SFTP_FINGERPRINT=SHA256:... node --test tests/live.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');

const { multiStudio, fakeApi } = require('../../core/tests/support/studio');
const core = require('../../core/main');
const connector = require('../main');
const { Client } = require('../vendor/ssh2.js');

const e = process.env;
const folder = e.INLET_SFTP_FOLDER || 'inlet_live';
const base = {
  host: e.INLET_SFTP_HOST,
  port: Number(e.INLET_SFTP_PORT || 22),
  username: e.INLET_SFTP_USER,
  credentials: { auth_method: 'password', password: e.INLET_SFTP_PASSWORD },
  host_key_sha256: e.INLET_SFTP_FINGERPRINT || '',
  folder,
};
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inlet-sftp-'));
const warehouseConn = { id: 'warehouse', type: 'duckdb', name: 'Warehouse', database_path: path.join(dir, 'warehouse.duckdb'), schema: 'main' };
const kit = multiStudio([warehouseConn]);
const why = !kit.available('duckdb') ? 'set INLET_DUCKDB_NODE_API (see core/tests/support/studio.js)' : !base.host || !base.username ? 'set INLET_SFTP_HOST and INLET_SFTP_USER' : false;

const warehouse = async (sql) => {
  const res = await kit.run('duckdb', warehouseConn, sql);
  if (!res.success) throw new Error(`${res.error}\n${sql}`);
  return res.data;
};
const n = async (sql) => Number((await warehouse(sql))[0].n);

// Writes and removes the test files over SFTP, with set modified times.
const remote = () =>
  new Promise((resolve, reject) => {
    const client = new Client();
    client
      .on('ready', () => client.sftp((error, sftp) => (error ? reject(error) : resolve({ client, sftp }))))
      .on('error', reject)
      .connect({ host: base.host, port: base.port, username: base.username, password: base.credentials.password });
  });
const p = (fn) => new Promise((resolve, reject) => fn((error, v) => (error ? reject(error) : resolve(v))));
const put = async (sftp, name, body, modified) => {
  await p((cb) => sftp.writeFile(`${folder}/${name}`, body, cb));
  const t = new Date(modified).getTime() / 1000;
  await p((cb) => sftp.utimes(`${folder}/${name}`, t, t, cb));
};
const ordersCsv = (from, to) => `order_id,customer_id,total,ordered_at\n${Array.from({ length: to - from + 1 }, (_, k) => {
  const i = from + k;
  return `${i},${(i % 3) + 1},${(i * 1.5).toFixed(2)},2026-01-01 00:00:${String(i % 60).padStart(2, '0')}`;
}).join('\n')}\n`;

let coreApi;
let inlet;
let saved;
let catalog;
let conn;
const reachable = { ok: false };
const live = () => why || (reachable.ok ? false : 'the server is not reachable');
const groups = [
  { name: 'customers', pattern: 'customers.csv', primary_key: 'id' },
  { name: 'events', pattern: 'events/*.jsonl.gz' },
  { name: 'orders', pattern: 'orders/orders_*.csv', primary_key: 'order_id' },
];

test('SFTP: the server answers and the test files are written', { skip: why }, async (t) => {
  try {
    conn = await remote();
    reachable.ok = true;
  } catch (error) {
    t.skip(`SFTP is not reachable: ${error.message}`);
    return;
  }
  const { sftp } = conn;
  for (const d of [folder, `${folder}/orders`, `${folder}/events`]) await p((cb) => sftp.mkdir(d, cb)).catch(() => {}); // eslint-disable-line no-await-in-loop
  await put(sftp, 'customers.csv', 'id,name,amount,attributes,signed_up,updated_at\n1,Ada,12.50,"{""tier"": ""gold""}",2026-01-02,2026-03-01 10:00:00\n2,"Linus, T.",7.25,,2026-02-03,2026-03-01 10:00:00\n9007199254740993,Grace,,"{""tier"": ""silver""}",,2026-03-02 09:30:00.123456\n', '2026-03-02T10:00:00Z');
  await put(sftp, 'events/day1.jsonl.gz', zlib.gzipSync('{"id":1,"kind":"view","props":{"page":"/"}}\n{"id":2,"kind":"buy","props":{"total":3.5}}\n'), '2026-03-01T00:00:00Z');
  await put(sftp, 'orders/orders_2026-01.csv', ordersCsv(1, 1500), '2026-02-01T00:00:00Z');
  await put(sftp, 'orders/orders_2026-02.csv', ordersCsv(1501, 2500), '2026-03-01T00:00:00Z');
  await put(sftp, 'readme.md', '# not data', '2026-03-01T00:00:00Z');
  coreApi = fakeApi({ studio: kit.studio });
  inlet = core.activate(coreApi);
  const connectorApi = fakeApi({ studio: kit.studio });
  connectorApi.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(connectorApi);
});

test('SFTP: sign-in by password and by key; a wrong host key or password is refused', { skip: why }, async (t) => {
  if (live()) return t.skip(live());
  const check = (config) => coreApi.invoke('inlet:check', 'source', 'source-sftp', config);
  const open = await check({ ...base, host_key_sha256: '', streams: groups });
  assert.equal(open.status, 'SUCCEEDED', open.message);
  assert.match(open.message, /customers: 1 file, events: 1 file, orders: 2 files/);
  assert.match(open.message, /Host key SHA256:/);
  t.diagnostic(open.message);
  if (base.host_key_sha256) {
    const pinned = await check({ ...base, streams: groups });
    assert.equal(pinned.status, 'SUCCEEDED', pinned.message);
    assert.doesNotMatch(pinned.message, /Host key/);
  }
  const wrongKey = await check({ ...base, host_key_sha256: 'SHA256:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' });
  assert.equal(wrongKey.status, 'FAILED');
  assert.match(wrongKey.message, /is not the one in the form/);
  const wrongPassword = await check({ ...base, credentials: { auth_method: 'password', password: 'not-it' } });
  assert.equal(wrongPassword.status, 'FAILED');
  assert.match(wrongPassword.message, /refused the sign-in/);
  const plain = await check({ ...base, streams: [] });
  assert.match(plain.message, /customers: 1 file/, 'with no groups, each file at the top of the folder is a table');
  assert.doesNotMatch(plain.message, /readme/);
  if (e.INLET_SFTP_KEY_FILE) {
    const key = await check({ ...base, credentials: { auth_method: 'private_key', private_key: fs.readFileSync(e.INLET_SFTP_KEY_FILE, 'utf8'), passphrase: e.INLET_SFTP_KEY_PASSPHRASE || '' } });
    assert.equal(key.status, 'SUCCEEDED', key.message);
  }
});

test('SFTP: discover', { skip: why }, async (t) => {
  if (live()) return t.skip(live());
  catalog = await coreApi.invoke('inlet:discover', 'source-sftp', { ...base, streams: groups });
  assert.deepEqual(catalog.streams.map((s) => s.name), ['customers', 'events', 'orders']);
  const c = catalog.streams[0];
  assert.deepEqual(c.sourceDefinedPrimaryKey, [['id']]);
  assert.deepEqual(c.defaultCursorField, ['_file_modified_at']);
  const props = c.jsonSchema.properties;
  assert.deepEqual(props.id.type, ['null', 'integer']);
  assert.equal(props.id['x-inlet-type'], 'big_integer');
  assert.deepEqual(props.amount.type, ['null', 'number']);
  assert.equal(props.signed_up.format, 'date');
  assert.equal(props.updated_at.format, 'date-time');
  assert.deepEqual(catalog.streams[1].jsonSchema.properties.props.type, ['null', 'object']);
});

test('SFTP: first sync into DuckDB', { skip: why }, async (t) => {
  if (live()) return t.skip(live());
  const [customers, events, orders] = catalog.streams;
  saved = await coreApi.invoke('inlet:save', {
    name: 'SFTP to warehouse',
    source: { type: 'source-sftp', config: { ...base, streams: groups } },
    destination: { type: 'studio-connection', config: { connection_id: 'warehouse', schema: 'raw' } },
    catalog: {
      streams: [
        { stream: customers, syncMode: 'incremental', destinationSyncMode: 'append_dedup', cursorField: ['_file_modified_at'], primaryKey: [['id']] },
        { stream: events, syncMode: 'full_refresh', destinationSyncMode: 'overwrite', cursorField: [], primaryKey: [] },
        { stream: orders, syncMode: 'incremental', destinationSyncMode: 'append', cursorField: ['_file_modified_at'], primaryKey: [] },
      ],
    },
  });
  const job = await inlet.sync(saved.id);
  assert.equal(job.status, 'succeeded', `${job.error}\n${job.logs.map((l) => l.message).join('\n')}`);
  assert.equal(job.recordsRead, 3 + 2 + 2500);
  const rows = await warehouse('SELECT * FROM raw.customers ORDER BY id');
  assert.equal(rows[0].name, 'Ada');
  assert.equal(rows[1].name, 'Linus, T.');
  assert.equal(Number(rows[0].amount), 12.5);
  assert.match(String(rows[0].signed_up), /^2026-01-02/);
  assert.match(String(rows[0].updated_at), /^2026-03-01 10:00:00/);
  assert.equal(String(rows[2].id), '9007199254740993', 'a 64-bit id arrives whole');
  assert.equal(rows[0]._file_path.endsWith(`${folder}/customers.csv`), true);
  assert.equal(await n('SELECT count(*) AS n FROM raw.orders'), 2500);
  assert.equal(await n('SELECT count(DISTINCT order_id) AS n FROM raw.orders'), 2500);
  assert.equal(await n("SELECT count(*) AS n FROM raw.events WHERE json_extract_string(props, '$.page') = '/'"), 1);
  const state = await coreApi.invoke('inlet:state', saved.id);
  t.diagnostic(`saved cursor: ${JSON.stringify(state.streams)}`);
  assert.equal(state.streams.orders._file_modified_at, '2026-03-01T00:00:00.000Z');
});

test('SFTP: incremental sync reads only new and changed files', { skip: why }, async (t) => {
  if (live()) return t.skip(live());
  const { sftp } = conn;
  await put(sftp, 'orders/orders_2026-03.csv', ordersCsv(2501, 2600), '2026-04-01T00:00:00Z');
  await put(sftp, 'customers.csv', 'id,name,amount,attributes,signed_up,updated_at\n1,Ada L.,12.50,,2026-01-02,2026-03-05 08:00:00\n4,Edsger,,,,2026-03-05 08:00:00\n', '2026-03-05T08:00:00Z');
  const job = await inlet.sync(saved.id);
  assert.equal(job.status, 'succeeded', job.error);
  assert.equal(job.streams.orders.read, 100);
  assert.equal(job.streams.customers.read, 2);
  const rows = await warehouse('SELECT id, name FROM raw.customers ORDER BY id');
  assert.deepEqual(rows.map((r) => `${r.id}:${r.name}`), ['1:Ada L.', '2:Linus, T.', '4:Edsger', '9007199254740993:Grace']);
  assert.equal(await n('SELECT count(*) AS n FROM raw.orders'), 2600);
  assert.equal(await n('SELECT count(*) AS n FROM raw.events'), 2, 'overwrite');
  const again = await inlet.sync(saved.id);
  assert.equal(again.streams.orders.read, 0, 'nothing new, nothing read');
  assert.equal(again.streams.customers.read, 0);
});

test('SFTP: a reset reads every file again', { skip: why }, async (t) => {
  if (live()) return t.skip(live());
  await coreApi.invoke('inlet:reset-state', saved.id, ['orders']);
  const job = await inlet.sync(saved.id);
  assert.equal(job.streams.orders.read, 2600);
  assert.equal(await n('SELECT count(*) AS n FROM raw.orders'), 5200, 'append keeps the earlier rows');
});

test('SFTP: clean up', { skip: why }, async (t) => {
  if (live()) return t.skip(live());
  const { sftp, client } = conn;
  for (const f of ['customers.csv', 'readme.md', 'events/day1.jsonl.gz', 'orders/orders_2026-01.csv', 'orders/orders_2026-02.csv', 'orders/orders_2026-03.csv']) await p((cb) => sftp.unlink(`${folder}/${f}`, cb)).catch(() => {}); // eslint-disable-line no-await-in-loop
  for (const d of [`${folder}/orders`, `${folder}/events`, folder]) await p((cb) => sftp.rmdir(d, cb)).catch(() => {}); // eslint-disable-line no-await-in-loop
  client.end();
  coreApi.dispose();
});
