'use strict';
// End to end against recorded Mollie responses (tests/recorded/mollieApi.js,
// sample data written by hand in the shape of Mollie's API reference, not
// captured from a real account): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then new
// data and a second sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createMollieApi, ORIGIN } = require('./recorded/mollieApi');
const connector = require('../main');

const api = createMollieApi();
const config = { api_key: ` ${api.key} ` };

runRecordedApiSuite({
  name: 'Mollie',
  type: 'source-mollie',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { api_key: 'test_wrongkey' },
  badMessage: /Mollie refused the API key \(Missing authentication, or failed to authenticate\)/,
  streams: ['payments', 'refunds', 'chargebacks', 'customers', 'subscriptions'],
  first: { payments: 700, refunds: 24, chargebacks: 3, customers: 50, subscriptions: 20 },
  second: { payments: 706, refunds: 25, chargebacks: 3, customers: 50, subscriptions: 20 },
  after: async ({ n, warehouse, requests }) => {
    const [p] = await warehouse("SELECT status, amount, currency, amount_refunded AS r, method, customer_id AS c, strftime(paid_at, '%Y-%m-%d %H:%M') AS paid FROM raw.payments WHERE id = 'tr_00000030'");
    assert.deepEqual(p, { status: 'paid', amount: 10.3, currency: 'EUR', r: 5, method: 'ideal', c: 'cst_30', paid: '2025-01-02 06:01' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.payments WHERE status = 'failed'"), 100);
    const [c] = await warehouse("SELECT amount, reason_code AS code, payment_id AS p FROM raw.chargebacks WHERE id = 'chb_1xkz'");
    assert.deepEqual(c, { amount: 10.14, code: 'AC01', p: 'tr_00000014' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.subscriptions WHERE next_payment_date = DATE '2025-01-15'"), 16);
    const pays = requests.filter((r) => r.path === '/v2/payments');
    assert.ok(pays.some((r) => r.query.get('from') === 'tr_00000449'), 'follows _links.next');
  },
});
