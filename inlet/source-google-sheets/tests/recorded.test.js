'use strict';
// End to end against recorded Google Sheets responses (tests/recorded/sheetsApi.js):
// a service account's signed sign-in, check, discover, a first sync of three
// tabs into a DuckDB warehouse, then rows added and edited and an expired
// token, and an incremental sync on the Orders tab's updated_at column.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createSheetsApi } = require('./recorded/sheetsApi');
const connector = require('../main');

const api = createSheetsApi();
const config = {
  credentials: { auth_type: 'service_account', service_account_key: JSON.stringify(api.serviceAccount) },
  spreadsheet: `https://docs.google.com/spreadsheets/d/${api.spreadsheetId}/edit#gid=0`,
  sheets: [],
  primary_keys: ['Orders: order_id'],
  batch_rows: 200,
};

runRecordedApiSuite({
  name: 'Google Sheets',
  type: 'source-google-sheets',
  connector,
  api: { origins: { 'https://sheets.googleapis.com': api.handler, 'https://oauth2.googleapis.com': api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, credentials: { auth_type: 'oauth', client_id: api.client.id, client_secret: api.client.secret, refresh_token: '1//revoked' } },
  badMessage: /sign-in was refused: Token has been expired or revoked/,
  streams: ['orders', 'customers', 'products_2025'],
  pick: (stream) => (stream.name === 'orders' ? { syncMode: 'incremental', destinationSyncMode: 'append_dedup', cursorField: ['updated_at'] } : { syncMode: 'full_refresh', destinationSyncMode: 'overwrite', cursorField: [] }),
  first: { orders: 500, customers: 80, products_2025: 15 },
  // 25 new orders, 3 edited ones, and the newest of the last sync again (>= the saved updated_at); the other tabs whole.
  second: { orders: 29, customers: 81, products_2025: 15 },
  after: async ({ warehouse, n, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.orders'), 525);
    const [o] = await warehouse("SELECT order_id::INTEGER AS order_id, order_date, quantity::INTEGER AS quantity, unit_price, paid, updated_at, notes, _row_number::INTEGER AS _row_number, typeof(order_id) AS idt, typeof(unit_price) AS pt, typeof(order_date) AS dt, typeof(paid) AS bt FROM raw.orders WHERE order_id = 10");
    assert.deepEqual(o, { order_id: 10, order_date: '2025-01-06', quantity: 3, unit_price: 19.99, paid: true, updated_at: '2026-02-05 23:30:00', notes: null, _row_number: 11, idt: 'BIGINT', pt: 'DOUBLE', dt: 'DATE', bt: 'BOOLEAN' });
    assert.equal(await n('SELECT _row_number AS n FROM raw.orders WHERE order_id = 101'), 103, 'the empty row is skipped and rows keep their sheet row number');
    assert.equal(await n("SELECT count(*) AS n FROM raw.orders WHERE notes IS NOT NULL"), 58);
    const cols = (await warehouse("SELECT column_name, data_type FROM information_schema.columns WHERE table_schema = 'raw' AND table_name = 'products_2025' ORDER BY ordinal_position")).map((c) => `${c.column_name}:${c.data_type}`);
    assert.deepEqual(cols.filter((c) => !c.startsWith('_inlet')), ['_row_number:BIGINT', 'sku:VARCHAR', 'name:VARCHAR', 'price:BIGINT', 'price_1:BIGINT', 'column_5:VARCHAR', 'stock:VARCHAR']);
    assert.equal(await n("SELECT price AS n FROM raw.products_2025 WHERE sku = 'SKU-103'"), 99);
    assert.equal(await n('SELECT count(*) AS n FROM raw.customers WHERE "VIP"'), 8);
    assert.ok(!requests.some((r) => String(r.path).includes('Scratch')), 'the hidden tab is not read');
    assert.ok(requests.filter((r) => r.path === '/token').length >= 2, 'the expired token was renewed');
  },
});
