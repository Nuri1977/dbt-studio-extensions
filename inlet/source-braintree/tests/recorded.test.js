'use strict';
// End to end against recorded Braintree GraphQL responses
// (tests/recorded/braintreeApi.js): check, a refused key, discover, a first
// sync of every stream into a DuckDB warehouse (with one rate limit answer on
// the way), then new and changed transactions, refunds, disputes, customers
// and subscriptions and an incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createBraintreeApi } = require('./recorded/braintreeApi');
const connector = require('../main');

const api = createBraintreeApi();
const config = { environment: 'production', public_key: api.publicKey, private_key: api.privateKey, start_date: api.day(-120), lookback_days: 7, window_days: 30 };

runRecordedApiSuite({
  name: 'Braintree',
  type: 'source-braintree',
  connector,
  api: { origins: { 'https://payments.braintree-api.com': api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, private_key: 'recorded-wrong-private-key' },
  badMessage: /Braintree refused the API key: Authentication credentials are invalid/,
  streams: ['merchant_accounts', 'transactions', 'refunds', 'disputes', 'customers', 'subscriptions'],
  first: { merchant_accounts: 3, transactions: 520, refunds: 52, disputes: 12, customers: 180, subscriptions: 40 },
  // Transactions: the 34 created in the 7 days of lookback before the newest
  // one, 2 of them now settled, and 6 new. Refunds: 4 in the lookback and 2
  // new. Disputes: the one whose last status day was the cursor (the filter
  // is on days, gte), one won today and one new. Customers: the newest again
  // (gte) and 3 new. Subscriptions are read in full: 40 and a new one.
  second: { merchant_accounts: 3, transactions: 40, refunds: 6, disputes: 3, customers: 4, subscriptions: 41 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.transactions'), 526);
    assert.equal(await n("SELECT count(*) AS n FROM raw.transactions WHERE status = 'SETTLED' AND legacy_id IN ('t0000001', 't0000002')"), 2);
    const [t] = await warehouse("SELECT amount::DOUBLE AS amount, currency_code, merchant_account_id, card_brand, card_last4, payment_method_type, json_array_length(refund_ids)::INTEGER AS refunds FROM raw.transactions WHERE legacy_id = 't0000010'");
    assert.deepEqual(t, { amount: 35, currency_code: 'USD', merchant_account_id: 'rosettashop_usd', card_brand: 'MASTERCARD', card_last4: '1010', payment_method_type: 'CreditCardTransactionDetails', refunds: 1 });
    const [p] = await warehouse("SELECT paypal_payer_email, card_brand FROM raw.transactions WHERE legacy_id = 't0000003'");
    assert.deepEqual(p, { paypal_payer_email: 'payer3@example.com', card_brand: null });
    assert.equal(await n("SELECT count(*) AS n FROM raw.transactions WHERE currency_code = 'EUR'"), 87);
    const [d] = await warehouse("SELECT status, amount_won::DOUBLE AS won, last_status_date::VARCHAR AS last FROM raw.disputes WHERE legacy_id = 'd000009'");
    assert.deepEqual(d, { status: 'WON', won: Number(api.transactions()[83].amount.value), last: api.day(0) });
    assert.equal(await n('SELECT count(*) AS n FROM raw.disputes'), 13);
    assert.equal(await n('SELECT count(*) AS n FROM raw.refunds'), 54);
    assert.equal(await n('SELECT count(*) AS n FROM raw.customers'), 183);
    assert.equal(await n("SELECT count(*) AS n FROM raw.subscriptions WHERE status = 'CANCELED'"), 5);
    const pages = requests.filter((r) => /transactions \(input/.test((r.body && r.body.query) || ''));
    assert.ok(pages.filter((r) => r.body.variables.after).length >= 6, 'transactions were paged with after');
    assert.ok(pages.every((r) => r.body.variables.input.createdAt.greaterThanOrEqualTo && r.body.variables.input.createdAt.lessThanOrEqualTo), 'every search has a createdAt window');
    assert.ok(requests.every((r) => r.headers['braintree-version'] === '2026-12-22'), 'the version header is sent');
  },
});
