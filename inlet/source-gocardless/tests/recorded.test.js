'use strict';
// End to end against recorded GoCardless responses (tests/recorded/gocardlessApi.js,
// sample data written by hand in the shape of GoCardless' API reference, not
// captured from a real account): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then new
// data and an incremental sync, on the sandbox host. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createGocardlessApi } = require('./recorded/gocardlessApi');
const connector = require('../main');

const api = createGocardlessApi();
const config = { access_token: ` ${api.token} `, environment: 'sandbox', start_date: '2025-01-01' };

runRecordedApiSuite({
  name: 'GoCardless',
  type: 'source-gocardless',
  connector,
  api: { origins: { [api.origins.sandbox]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, access_token: 'wrong' },
  badMessage: /GoCardless \(api-sandbox\.gocardless\.com\) refused the access token \(Invalid access token\)/,
  streams: ['customers', 'mandates', 'payments', 'payouts', 'subscriptions'],
  // 1,188 of 1,200 payments were created on or after the start date, over three pages.
  first: { customers: 300, mandates: 300, payments: 1188, payouts: 40, subscriptions: 100 },
  // The newest one read again, and the ten new ones.
  second: { customers: 300, mandates: 300, payments: 11, payouts: 41, subscriptions: 100 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.payments'), 1198);
    const [p] = await warehouse("SELECT amount::INTEGER AS a, status, charge_date::VARCHAR AS d, mandate_id AS m, subscription_id AS s, payout_id AS po FROM raw.payments WHERE id = 'PM000013'");
    assert.deepEqual(p, { a: 1800, status: 'paid_out', d: '2025-01-04', m: 'MD000013', s: 'SB000013', po: 'PO000013' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.mandates WHERE status = 'cancelled'"), 20);
    const [s] = await warehouse("SELECT interval_unit AS u, upcoming_payments->0->>'charge_date' AS next FROM raw.subscriptions WHERE id = 'SB000001'");
    assert.deepEqual(s, { u: 'monthly', next: '2025-02-01' });
    const pays = requests.filter((r) => r.path === '/payments');
    assert.equal(pays[0].query.get('created_at[gte]'), '2025-01-01T00:00:00.000Z');
    assert.ok(pays.some((r) => r.query.get('after') === 'PM000511'), 'pages after the last id read');
    assert.ok(requests.every((r) => r.headers['gocardless-version'] === '2015-07-06'));
  },
});
