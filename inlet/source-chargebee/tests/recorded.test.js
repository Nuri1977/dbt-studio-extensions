'use strict';
// End to end against recorded Chargebee responses (tests/recorded/chargebeeApi.js):
// check, discover, a first sync of every stream into a DuckDB warehouse (with
// one rate limit answer on the way), then new and changed data and an
// incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createChargebeeApi } = require('./recorded/chargebeeApi');
const connector = require('../main');

const api = createChargebeeApi();
const config = { site: `${api.site}.chargebee.com`, api_key: api.apiKey, product_catalog: '2.0', start_date: '2025-01-01', include_deleted: true, lookback_minutes: 10 };

runRecordedApiSuite({
  name: 'Chargebee',
  type: 'source-chargebee',
  connector,
  api: { origins: { [`https://${api.site}.chargebee.com`]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /Chargebee refused the API key for the site rosetta-test: Sorry, authentication failed\. Invalid api key/,
  streams: ['customers', 'subscriptions', 'invoices', 'credit_notes', 'transactions', 'items', 'item_prices', 'coupons', 'events'],
  // Customers: the 300 changed since the start date (6 of them deleted); the
  // 20 last changed in 2024 are not asked for.
  first: { customers: 300, subscriptions: 250, invoices: 480, credit_notes: 45, transactions: 600, items: 8, item_prices: 25, coupons: 12, events: 700 },
  // The new and changed records, and in each stream the record at the saved
  // cursor, read again (the cursor second and the look-back).
  second: { customers: 6, subscriptions: 2, invoices: 4, credit_notes: 2, transactions: 3, items: 1, item_prices: 2, coupons: 1, events: 9 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.customers'), 303);
    assert.equal(await n('SELECT count(*) AS n FROM raw.customers WHERE deleted'), 7, 'deletions arrive as deleted = true');
    const [c] = await warehouse("SELECT email, typeof(updated_at) AS ty, created_at = TIMESTAMPTZ '2024-12-31 00:05:00+00' AS at, json_extract_string(billing_address, '$.city') AS city FROM raw.customers WHERE id = 'cust_rec_0000'");
    assert.deepEqual(c, { email: 'customer0@example.com', ty: 'TIMESTAMP WITH TIME ZONE', at: true, city: 'Skopje' });
    assert.equal((await warehouse("SELECT email FROM raw.customers WHERE id = 'cust_rec_0010'"))[0].email, 'changed10@example.com');
    const [s] = await warehouse("SELECT status, cancel_reason_code, mrr::INTEGER AS mrr, json_extract_string(subscription_items, '$[0].item_price_id') AS price FROM raw.subscriptions WHERE id = 'sub_rec_0003'");
    assert.deepEqual(s, { status: 'cancelled', cancel_reason_code: 'Not needed', mrr: 5900, price: 'plan-3-USD-monthly' });
    const [i] = await warehouse("SELECT status, amount_due::INTEGER AS amount_due, total::INTEGER AS total, sub_total::INTEGER AS sub_total, tax::INTEGER AS tax FROM raw.invoices WHERE id = '10009'");
    assert.deepEqual(i, { status: 'paid', amount_due: 0, total: 8142, sub_total: 6900, tax: 1242 });
    assert.equal((await warehouse("SELECT price::INTEGER AS price FROM raw.item_prices WHERE id = 'plan-1-USD-monthly'"))[0].price, 4400);
    assert.equal(await n("SELECT count(*) AS n FROM raw.events WHERE event_type = 'subscription_cancelled' AND json_extract_string(content, '$.subscription.id') = 'sub_rec_0003'"), 8);
    const checks = requests.filter((r) => r.query.get('limit') === '1');
    assert.ok(checks.length >= 1 && checks.every((r) => r.path === '/api/v2/items'), 'Test source asks for one item (Product catalog 2.0)');
    const lists = requests.filter((r) => r.path.startsWith('/api/v2/') && r.query.get('limit') !== '1');
    assert.ok(lists.every((r) => r.query.get('limit') === '100'), 'pages of 100');
    assert.ok(lists.filter((r) => r.path === '/api/v2/customers').every((r) => r.query.get('include_deleted') === 'true' && r.query.get('sort_by[asc]') === 'updated_at'));
    assert.ok(lists.filter((r) => r.path === '/api/v2/credit_notes').every((r) => r.query.get('sort_by[asc]') === 'date'), 'credit notes sort by date, the only sort they allow');
    assert.ok(lists.filter((r) => r.path === '/api/v2/coupons').every((r) => !r.query.has('sort_by[asc]') && !r.query.has('include_deleted')));
    assert.ok(lists.some((r) => r.path === '/api/v2/invoices' && r.query.has('offset')), 'invoices were paged with next_offset');
    assert.equal(lists.find((r) => r.path === '/api/v2/customers').query.get('updated_at[after]'), String(Date.parse('2025-01-01T00:00:00Z') / 1000 - 1));
    assert.ok(!lists.some((r) => r.path === '/api/v2/plans' || r.path === '/api/v2/addons'), 'no Product catalog 1.0 streams on a 2.0 site');
  },
});
