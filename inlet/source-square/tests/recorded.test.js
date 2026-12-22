'use strict';
// End to end against recorded Square responses (tests/recorded/squareApi.js):
// check, discover, a first sync of every stream into a DuckDB warehouse (with
// one rate limit answer on the way), then new and changed data and an
// incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createSquareApi } = require('./recorded/squareApi');
const connector = require('../main');

const api = createSquareApi();
const config = { access_token: api.token, environment: 'production', start_date: '2025-01-01', api_version: '2026-11-18' };

runRecordedApiSuite({
  name: 'Square',
  type: 'source-square',
  connector,
  api: { origins: { 'https://connect.squareup.com': api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, access_token: 'wrong' },
  badMessage: /Square refused the access token \(it must be from the production environment\): UNAUTHORIZED: This request could not be authorized/,
  streams: ['locations', 'payments', 'refunds', 'orders', 'customers', 'catalog_objects', 'team_members', 'invoices', 'inventory_counts'],
  // Payments 260 + 80 + 5 over three locations; orders 1,150 + 120; catalog
  // 340 of the asked-for types and 5 deleted (the 20 images are not asked for).
  first: { locations: 3, payments: 345, refunds: 30, orders: 1270, customers: 240, catalog_objects: 345, team_members: 14, invoices: 225, inventory_counts: 240 },
  // The newest record of each incremental stream is read again (five
  // minutes back), with the new and changed ones; the rest in full.
  second: { locations: 3, payments: 7, refunds: 2, orders: 6, customers: 4, catalog_objects: 4, team_members: 15, invoices: 226, inventory_counts: 4 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.payments'), 350);
    const [p] = await warehouse("SELECT location_id, status, source_type, amount::INTEGER AS amount, total_amount::INTEGER AS total, card_brand, refunded_amount::INTEGER AS refunded, json_array_length(refund_ids)::INTEGER AS refunds, typeof(updated_at) AS t FROM raw.payments WHERE id = 'PREC0100000010'");
    assert.deepEqual(p, { location_id: 'LREC0001SHOP', status: 'COMPLETED', source_type: 'CARD', amount: 1750, total: 1750, card_brand: 'MASTERCARD', refunded: 500, refunds: 1, t: 'TIMESTAMP WITH TIME ZONE' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.orders WHERE id = 'OREC0100000003' AND state = 'COMPLETED' AND version = 4"), 1);
    assert.equal(await n('SELECT count(*) AS n FROM raw.orders'), 1274);
    const [item] = await warehouse("SELECT type, name, json_extract_string(data, '$.category_id') AS category FROM raw.catalog_objects WHERE id = 'ITREC000001'");
    assert.deepEqual(item, { type: 'ITEM', name: 'Coffee 1', category: 'CATREC0001' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.catalog_objects WHERE is_deleted'), 6);
    assert.equal(await n("SELECT count(*) AS n FROM raw.catalog_objects WHERE type = 'IMAGE'"), 0);
    assert.equal(await n("SELECT count(*) AS n FROM raw.inventory_counts WHERE quantity = 3"), 3);
    assert.equal(await n("SELECT count(*) AS n FROM raw.customers WHERE email_address = 'guest7@new.example.com'"), 1);
    const sent = requests.find((r) => r.path === '/v2/payments');
    assert.equal(sent.headers['square-version'], '2026-11-18');
    assert.equal(sent.query.get('sort_field'), 'UPDATED_AT');
    assert.ok(requests.filter((r) => r.path === '/v2/orders/search' && r.body.cursor).length >= 2, 'orders were paged with the cursor');
    assert.ok(requests.filter((r) => r.path === '/v2/payments' && r.query.get('cursor')).length >= 2, 'payments were paged with the cursor');
  },
});
