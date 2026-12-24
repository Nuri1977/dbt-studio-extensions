'use strict';
// End to end against recorded Lago responses (tests/recorded/lagoApi.js,
// sample data written by hand in the shape of Lago's API reference, not
// captured from a real organization): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a new invoice and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createLagoApi, ORIGIN } = require('./recorded/lagoApi');
const connector = require('../main');

const DAY = 86400000;
const api = createLagoApi();
const day = (t) => new Date(t).toISOString().slice(0, 10);
const config = { api_key: ` ${api.key} `, start_date: day(Date.now() - 90 * DAY) };

runRecordedApiSuite({
  name: 'Lago',
  type: 'source-lago',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /Lago \(api\.getlago\.com\) refused the API key \(Unauthorized\)/,
  streams: ['customers', 'subscriptions', 'invoices', 'credit_notes', 'plans', 'billable_metrics', 'coupons'],
  // Invoices issued on the last 91 days, three a day, over three pages;
  // subscriptions of every status, not only the active ones.
  first: { customers: 120, subscriptions: 40, invoices: 273, credit_notes: 12, plans: 3, billable_metrics: 2, coupons: 1 },
  // Issued in the week before the newest one read, and the new one.
  second: { customers: 120, subscriptions: 40, invoices: 25, credit_notes: 12, plans: 3, billable_metrics: 2, coupons: 1 },
  after: async ({ n, warehouse, requests }) => {
    const inv = requests.filter((r) => r.path === '/api/v1/invoices');
    assert.equal(inv[0].query.get('issuing_date_from'), config.start_date);
    assert.ok(inv.every((r) => r.query.get('per_page') === '100'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.invoices'), 274);
    const [r] = await warehouse("SELECT external_customer_id AS c, total_amount_cents::INTEGER AS t, payment_status AS s FROM raw.invoices WHERE lago_id = 'i-595'");
    assert.deepEqual(r, { c: 'cust_115', t: 1795, s: 'pending' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.subscriptions WHERE status = 'terminated'"), 10);
  },
});
