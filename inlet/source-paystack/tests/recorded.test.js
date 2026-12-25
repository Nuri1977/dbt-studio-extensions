'use strict';
// End to end against recorded Paystack responses (tests/recorded/paystackApi.js,
// sample data written by hand in the shape of Paystack's API reference, not
// captured from a real business): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a new customer, a new transaction and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createPaystackApi, ORIGIN } = require('./recorded/paystackApi');
const connector = require('../main');

const DAY = 86400000;
const api = createPaystackApi();
const day = (t) => new Date(t).toISOString().slice(0, 10);
const config = { secret_key: ` ${api.key} `, start_date: day(Date.now() - 100 * DAY) };

runRecordedApiSuite({
  name: 'Paystack',
  type: 'source-paystack',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, secret_key: 'sk_test_wrong' },
  badMessage: /Paystack refused the secret key \(Invalid key\)/,
  streams: ['transactions', 'customers', 'refunds', 'settlements', 'subscriptions', 'plans', 'transfers', 'disputes'],
  first: { transactions: 260, customers: 80, refunds: 6, settlements: 30, subscriptions: 12, plans: 1, transfers: 4, disputes: 1 },
  // Made in the day up to the newest one read, and the new ones.
  second: { transactions: 5, customers: 3, refunds: 6, settlements: 30, subscriptions: 12, plans: 1, transfers: 4, disputes: 1 },
  after: async ({ n, warehouse, requests }) => {
    const t = requests.filter((r) => r.path === '/transaction');
    assert.equal(Date.parse(t[0].query.get('from')), Date.parse(config.start_date));
    assert.ok(t.some((r) => r.query.get('page') === '3'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.transactions'), 261);
    const [r] = await warehouse('SELECT customer_code AS c, amount::INTEGER AS a, card_type AS k FROM raw.transactions WHERE id = 400085');
    assert.deepEqual(r, { c: 'CUS_5', a: 508500, k: 'visa' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.refunds WHERE transaction_id IS NOT NULL'), 6);
  },
});
