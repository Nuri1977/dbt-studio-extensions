'use strict';
// End to end against recorded Stripe responses (tests/recorded/stripeApi.js):
// check, discover, a first sync of every stream into a DuckDB warehouse, then
// new objects and an incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js); skipped without it.
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createStripeApi, RESOURCES } = require('./recorded/stripeApi');
const connector = require('../main');

const api = createStripeApi();
const config = { api_key: api.key, start_date: '2025-01-01', window_days: 90 };
const names = Object.keys(RESOURCES);
const added = { customers: 3, charges: 7, payment_intents: 7, balance_transactions: 7, invoices: 2, events: 10 };

runRecordedApiSuite({
  name: 'Stripe',
  type: 'source-stripe',
  connector,
  api: { origins: { 'https://api.stripe.com': api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'sk_test_wrong' },
  badMessage: /refused the key: Invalid API Key/,
  streams: names,
  first: Object.fromEntries(names.map((n) => [n, RESOURCES[n][2]])),
  // The newest object of the last sync is read again (created >= the saved cursor) and kept once.
  second: Object.fromEntries(names.map((n) => [n, (added[n] || 0) + 1])),
  after: async ({ warehouse, n, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.customers'), 123);
    assert.equal(await n('SELECT count(DISTINCT id) AS n FROM raw.charges'), 267);
    const [c] = await warehouse("SELECT email, json_extract_string(metadata, '$.segment') AS segment, json_extract_string(address, '$.city') AS city, typeof(created) AS t FROM raw.customers WHERE id = 'cus_rec00001'");
    assert.deepEqual(c, { email: 'customer1@example.com', segment: 'smb', city: 'Skopje', t: 'TIMESTAMP WITH TIME ZONE' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.charges WHERE status = 'failed'"), 11);
    assert.equal(await n("SELECT count(*) AS n FROM raw.subscriptions WHERE status = 'canceled'"), 5, 'status=all brings canceled subscriptions too');
    const sent = requests.find((r) => r.path === '/v1/charges');
    assert.equal(sent.headers['stripe-version'], '2026-09-30.endive');
    assert.equal(sent.query.get('limit'), '100');
  },
});
