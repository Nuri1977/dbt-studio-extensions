'use strict';
// End to end against recorded Etsy responses (tests/recorded/etsyApi.js,
// written by hand from Etsy's Open API v3 reference, not captured from a real
// shop): the token endpoint and the API. Check, discover, a first sync of
// every stream into a DuckDB warehouse (with one rate limit answer on the
// way), then new and changed data and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createEtsyApi, ORIGIN } = require('./recorded/etsyApi');
const hooks = require('../hooks');
const connector = require('../main');

const api = createEtsyApi();
const config = { keystring: ` ${api.keystring} `, shared_secret: api.sharedSecret, refresh_token: api.refreshToken, shop_id: String(api.shopId), start_date: '2025-01-01' };

runRecordedApiSuite({
  name: 'Etsy',
  type: 'source-etsy',
  connector,
  api: {
    origins: { [ORIGIN]: api.handler },
    advance: () => {
      api.advance();
      hooks.forgetAccessTokens();
    },
  },
  config,
  badConfig: { ...config, refresh_token: '81234567.recorded-etsy-refresh-revoked' },
  badMessage: /Etsy refused the sign-in: Invalid refresh token\. .*paste the new refresh token/,
  streams: ['shop', 'shop_sections', 'listings', 'receipts', 'transactions', 'ledger_entries', 'reviews', 'shipping_profiles', 'return_policies', 'production_partners'],
  // Every listing (660 active, 40 inactive, 90 sold out, 25 drafts, 90
  // expired); receipts (and their transactions) changed, reviews written and
  // ledger entries made on or after the start date.
  first: { shop: 1, shop_sections: 12, listings: 905, receipts: 1200, transactions: 2400, ledger_entries: 2680, reviews: 440, shipping_profiles: 6, return_policies: 3, production_partners: 2 },
  // In each incremental stream the newest record of the first sync again
  // (the filters include the cursor), and the new and changed ones: two new
  // listings, a draft published and a listing sold out; three new and two
  // refunded receipts with their 11 transactions (and the 3 of the receipt
  // at the cursor); four reviews; six ledger entries. The rest read whole.
  second: { shop: 1, shop_sections: 13, listings: 5, receipts: 6, transactions: 14, ledger_entries: 7, reviews: 5, shipping_profiles: 6, return_policies: 3, production_partners: 2 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.listings'), 907);
    assert.equal(await n("SELECT count(*) AS n FROM raw.listings WHERE state = 'active'"), 662);
    assert.equal((await warehouse('SELECT state FROM raw.listings WHERE listing_id = 1500000500'))[0].state, 'sold_out');
    assert.equal((await warehouse('SELECT state FROM raw.listings WHERE listing_id = 1500000140'))[0].state, 'active');
    const [l] = await warehouse('SELECT price, currency_code, json_array_length(tags)::INTEGER AS tags, typeof(updated_timestamp) AS ty FROM raw.listings WHERE listing_id = 1500000003');
    assert.deepEqual(l, { price: 18.75, currency_code: 'EUR', tags: 2, ty: 'TIMESTAMP WITH TIME ZONE' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.receipts'), 1203);
    const [r] = await warehouse('SELECT status, json_array_length(refunds)::INTEGER AS refunds, grandtotal, json_array_length(transaction_ids)::INTEGER AS t FROM raw.receipts WHERE receipt_id = 2700001300');
    assert.deepEqual(r, { status: 'Fully Refunded', refunds: 1, grandtotal: 128.9, t: 2 });
    assert.equal(await n('SELECT count(*) AS n FROM raw.transactions'), 2406);
    const [t] = await warehouse('SELECT receipt_id::VARCHAR AS receipt_id, price, shipping_cost, sku, json_array_length(variations)::INTEGER AS v FROM raw.transactions WHERE transaction_id = 3900013011');
    assert.deepEqual(t, { receipt_id: '2700001301', price: 42.5, shipping_cost: 0, sku: 'SKU-1301-1', v: 1 });
    assert.equal(await n('SELECT count(*) AS n FROM raw.ledger_entries'), 2686);
    assert.equal(await n('SELECT count(*) AS n FROM raw.reviews'), 444);
    assert.equal(await n('SELECT count(*) AS n FROM raw.shipping_profiles WHERE json_array_length(shipping_profile_destinations) = 2'), 6);
    assert.equal((await warehouse('SELECT shop_name FROM raw.shop'))[0].shop_name, 'RecordedCraftShop');

    const apiRequests = requests.filter((q) => q.path.startsWith('/v3/application/'));
    assert.ok(apiRequests.every((q) => q.headers['x-api-key'] === `${api.keystring}:${api.sharedSecret}`), 'every request sends keystring:shared secret');
    assert.ok(apiRequests.every((q) => /^Bearer 81234567\.recorded-etsy-access-\d+$/.test(q.headers.authorization)));
    const listings = apiRequests.filter((q) => q.path === `/v3/application/shops/${api.shopId}/listings`);
    assert.ok(listings.every((q) => q.query.get('sort_on') === 'updated' && q.query.get('sort_order') === 'desc' && q.query.get('limit') === '100'));
    assert.ok(listings.some((q) => q.query.get('state') === 'active' && q.query.get('offset') === '600'), 'active listings were paged');
    const lastSync = listings.slice(listings.findLastIndex((q) => q.query.get('state') === 'active' && q.query.get('offset') === '0'));
    assert.equal(lastSync.filter((q) => q.query.get('state') === 'active').length, 1, 'the incremental sync stops after the first page that reaches back past the cursor');
    const receipts = apiRequests.filter((q) => q.path === `/v3/application/shops/${api.shopId}/receipts`);
    assert.ok(receipts.every((q) => q.query.get('min_last_modified') !== null && q.query.get('sort_on') === 'updated'));
    assert.equal(receipts[0].query.get('min_last_modified'), '1735689600');
    const ledger = apiRequests.filter((q) => q.path.endsWith('/payment-account/ledger-entries'));
    assert.ok(ledger.every((q) => Number(q.query.get('max_created')) - Number(q.query.get('min_created')) <= 30 * 86400), 'ledger entries are asked for 30 days at a time');
    const tokens = requests.filter((q) => q.path === '/v3/public/oauth/token' && q.body.refresh_token === api.refreshToken);
    assert.ok(tokens.length >= 2 && tokens.every((q) => q.body.grant_type === 'refresh_token' && q.body.client_id === api.keystring));
  },
});
