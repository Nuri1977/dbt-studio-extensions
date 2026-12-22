'use strict';
// Live test against a real S3 or S3-compatible store, through the Inlet
// core, into a DuckDB warehouse. Not part of `npm test`: run
// `npm run test:live` at the repository root. Skipped unless
// INLET_S3_BUCKET and INLET_S3_ACCESS_KEY_ID are set. The test makes the
// bucket when it is missing, writes its objects under the prefix inlet_live/
// and deletes them at the end. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
//
//   INLET_S3_ENDPOINT=http://127.0.0.1:9000 INLET_S3_PATH_STYLE=1 INLET_S3_BUCKET=inlet-test \
//   INLET_S3_ACCESS_KEY_ID=... INLET_S3_SECRET_ACCESS_KEY=... node --test tests/live.js
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');

const { multiStudio, fakeApi } = require('../../core/tests/support/studio');
const core = require('../../core/main');
const connector = require('../main');
const { signRequest, addressOf, encode } = require('../lib/s3Source');

const e = process.env;
const prefix = 'inlet_live';
const base = {
  bucket: e.INLET_S3_BUCKET,
  prefix,
  region: e.INLET_S3_REGION || 'us-east-1',
  endpoint: e.INLET_S3_ENDPOINT || '',
  path_style: !!e.INLET_S3_PATH_STYLE,
  credentials: { auth_method: 'access_key', access_key_id: e.INLET_S3_ACCESS_KEY_ID, secret_access_key: e.INLET_S3_SECRET_ACCESS_KEY },
};
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inlet-s3-'));
const warehouseConn = { id: 'warehouse', type: 'duckdb', name: 'Warehouse', database_path: path.join(dir, 'warehouse.duckdb'), schema: 'main' };
const kit = multiStudio([warehouseConn]);
const why = !kit.available('duckdb') ? 'set INLET_DUCKDB_NODE_API (see core/tests/support/studio.js)' : !base.bucket || !e.INLET_S3_ACCESS_KEY_ID ? 'set INLET_S3_BUCKET and INLET_S3_ACCESS_KEY_ID' : false;

const warehouse = async (sql) => {
  const res = await kit.run('duckdb', warehouseConn, sql);
  if (!res.success) throw new Error(`${res.error}\n${sql}`);
  return res.data;
};
const n = async (sql) => Number((await warehouse(sql))[0].n);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// PUT and DELETE for the test's own objects, signed the same way.
const send = (method, key, body = Buffer.alloc(0)) =>
  new Promise((resolve, reject) => {
    const a = addressOf(base);
    const p = key ? `${a.basePath}/${key}` : a.basePath || '/';
    const signed = signRequest({ method, host: a.host, path: p, payloadHash: crypto.createHash('sha256').update(body).digest('hex'), headers: { 'content-length': body.length } }, { accessKeyId: base.credentials.access_key_id, secretAccessKey: base.credentials.secret_access_key, region: base.region });
    const req = (a.protocol === 'http:' ? http : https).request({ method, hostname: a.hostname, port: a.port, path: encode(p, true), headers: signed.headers }, (res) => {
      let text = '';
      res.on('data', (c) => (text += c));
      res.on('end', () => (res.statusCode < 300 || (method === 'PUT' && !key && /BucketAlready/.test(text)) ? resolve(text) : reject(new Error(`${method} ${key}: ${res.statusCode} ${text}`))));
    });
    req.on('error', reject);
    req.end(body);
  });
const put = (key, body) => send('PUT', `${prefix}/${key}`, Buffer.isBuffer(body) ? body : Buffer.from(body));
const ordersCsv = (from, to) => `order_id,customer_id,total\n${Array.from({ length: to - from + 1 }, (_, k) => `${from + k},${((from + k) % 3) + 1},${((from + k) * 1.5).toFixed(2)}`).join('\n')}\n`;
const KEYS = ['customers.csv', 'events/day1.jsonl.gz', 'orders/2026/01.csv', 'orders/2026/02.csv', 'orders/2026/03.csv', 'notes.md'];

let coreApi;
let inlet;
let saved;
let catalog;
const reachable = { ok: false };
const live = () => why || (reachable.ok ? false : 'the store is not reachable');
const groups = [
  { name: 'customers', pattern: 'customers.csv', primary_key: 'id' },
  { name: 'events', pattern: 'events/*.jsonl.gz' },
  { name: 'orders', pattern: 'orders/**/*.csv' },
];

test('S3: the store answers and the test objects are written', { skip: why }, async (t) => {
  try {
    await send('PUT', '');
    reachable.ok = true;
  } catch (error) {
    t.skip(`S3 is not reachable: ${error.message}`);
    return;
  }
  await put('customers.csv', 'id,name,amount,updated_at\n1,Ada,12.50,2026-03-01 10:00:00\n2,Linus,7.25,2026-03-01 10:00:00\n9007199254740993,Grace,,2026-03-02 09:30:00\n');
  await put('events/day1.jsonl.gz', zlib.gzipSync('{"id":1,"kind":"view","props":{"page":"/"}}\n{"id":2,"kind":"buy","props":{"total":3.5}}\n'));
  await put('orders/2026/01.csv', ordersCsv(1, 1500));
  await put('orders/2026/02.csv', ordersCsv(1501, 2500));
  await put('notes.md', '# not data');
  coreApi = fakeApi({ studio: kit.studio });
  inlet = core.activate(coreApi);
  const connectorApi = fakeApi({ studio: kit.studio });
  connectorApi.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(connectorApi);
});

test('S3: check, and a wrong secret or bucket is refused', { skip: why }, async (t) => {
  if (live()) return t.skip(live());
  const check = (config) => coreApi.invoke('inlet:check', 'source', 'source-s3', config);
  const ok = await check({ ...base, streams: groups });
  assert.equal(ok.status, 'SUCCEEDED', ok.message);
  assert.match(ok.message, /customers: 1 file, events: 1 file, orders: 2 files/);
  t.diagnostic(ok.message);
  const plain = await check({ ...base, streams: [] });
  assert.match(plain.message, /customers: 1 file\./, 'with no groups, only files at the top of the prefix');
  const wrong = await check({ ...base, credentials: { ...base.credentials, secret_access_key: 'not-the-secret' } });
  assert.equal(wrong.status, 'FAILED');
  assert.match(wrong.message, /SignatureDoesNotMatch/);
  t.diagnostic(wrong.message);
  const gone = await check({ ...base, bucket: `${base.bucket}-missing-${Date.now()}` });
  assert.equal(gone.status, 'FAILED');
  assert.match(gone.message, /NoSuchBucket|AccessDenied/);
});

test('S3: discover', { skip: why }, async (t) => {
  if (live()) return t.skip(live());
  catalog = await coreApi.invoke('inlet:discover', 'source-s3', { ...base, streams: groups });
  assert.deepEqual(catalog.streams.map((s) => s.name), ['customers', 'events', 'orders']);
  const props = catalog.streams[0].jsonSchema.properties;
  assert.equal(props.id['x-inlet-type'], 'big_integer');
  assert.deepEqual(props.amount.type, ['null', 'number']);
  assert.equal(props.updated_at.format, 'date-time');
  assert.deepEqual(catalog.streams[1].jsonSchema.properties.props.type, ['null', 'object']);
});

test('S3: first sync into DuckDB', { skip: why }, async (t) => {
  if (live()) return t.skip(live());
  const [customers, events, orders] = catalog.streams;
  saved = await coreApi.invoke('inlet:save', {
    name: 'S3 to warehouse',
    source: { type: 'source-s3', config: { ...base, streams: groups } },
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
  assert.equal(String(rows[2].id), '9007199254740993');
  assert.equal(rows[0]._file_path, `s3://${base.bucket}/${prefix}/customers.csv`);
  assert.equal(await n('SELECT count(DISTINCT order_id) AS n FROM raw.orders'), 2500);
  assert.equal(await n("SELECT count(*) AS n FROM raw.events WHERE json_extract_string(props, '$.page') = '/'"), 1);
  const state = await coreApi.invoke('inlet:state', saved.id);
  t.diagnostic(`saved cursor: ${JSON.stringify(state.streams)}`);
});

test('S3: incremental sync reads only new and changed objects', { skip: why }, async (t) => {
  if (live()) return t.skip(live());
  await sleep(1100); // object times are kept to the second
  await put('orders/2026/03.csv', ordersCsv(2501, 2600));
  await put('customers.csv', 'id,name,amount,updated_at\n1,Ada L.,12.50,2026-03-05 08:00:00\n4,Edsger,,2026-03-05 08:00:00\n');
  const job = await inlet.sync(saved.id);
  assert.equal(job.status, 'succeeded', job.error);
  assert.equal(job.streams.orders.read, 100);
  assert.equal(job.streams.customers.read, 2);
  const rows = await warehouse('SELECT id, name FROM raw.customers ORDER BY id');
  assert.deepEqual(rows.map((r) => `${r.id}:${r.name}`), ['1:Ada L.', '2:Linus', '4:Edsger', '9007199254740993:Grace']);
  assert.equal(await n('SELECT count(*) AS n FROM raw.orders'), 2600);
  const again = await inlet.sync(saved.id);
  assert.equal(again.streams.orders.read, 0, 'nothing new, nothing read');
});

test('S3: clean up', { skip: why }, async (t) => {
  if (live()) return t.skip(live());
  for (const k of KEYS) await send('DELETE', `${prefix}/${k}`).catch(() => {}); // eslint-disable-line no-await-in-loop
  coreApi.dispose();
});
