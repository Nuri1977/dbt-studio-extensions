'use strict';
// End to end against recorded Razorpay responses (tests/recorded/razorpayApi.js,
// sample data written by hand in the shape of Razorpay's API reference, not
// captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a new order and payment and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createRazorpayApi, ORIGIN } = require('./recorded/razorpayApi');
const connector = require('../main');

const DAY = 86400000;
const api = createRazorpayApi();
const day = (t) => new Date(t).toISOString().slice(0, 10);
const config = { key_id: ` ${api.keyId} `, key_secret: api.secret, start_date: day(Date.now() - 100 * DAY) };

runRecordedApiSuite({
  name: 'Razorpay',
  type: 'source-razorpay',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, key_secret: 'wrong' },
  badMessage: /Razorpay refused the key rzp_test_recorded \(The api key provided is invalid\)/,
  streams: ['payments', 'orders', 'refunds', 'customers', 'settlements', 'invoices', 'plans', 'subscriptions'],
  first: { payments: 230, orders: 230, refunds: 9, customers: 45, settlements: 20, invoices: 5, plans: 1, subscriptions: 7 },
  // Made in the day up to the newest one read, and the new one; refunds since the newest refund.
  second: { payments: 4, orders: 4, refunds: 1, customers: 45, settlements: 20, invoices: 5, plans: 1, subscriptions: 7 },
  after: async ({ n, warehouse, requests }) => {
    const p = requests.filter((r) => r.path === '/v1/payments' && r.query.get('count') === '100');
    assert.equal(Number(p[0].query.get('from')), Date.parse(config.start_date) / 1000);
    assert.ok(p.some((r) => r.query.get('skip') === '200'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.payments'), 231);
    const [r] = await warehouse("SELECT method AS m, vpa AS v, notes->>'cart' AS c FROM raw.payments WHERE id = 'pay_7'");
    assert.deepEqual(r, { m: 'upi', v: 'buyer@upi', c: '7' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.plans WHERE item_amount = 99900"), 1);
  },
});
