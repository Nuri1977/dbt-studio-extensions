'use strict';
// End to end against recorded Zoho Invoice responses
// (tests/recorded/zohoInvoiceApi.js, sample data written by hand in the shape of
// Zoho's API reference, not captured from a real organization): the refresh
// token sign-in, check, discover, a first sync of every stream into a DuckDB
// warehouse (with one rate limit answer on the way), then new data and an
// incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createZohoInvoiceApi } = require('./recorded/zohoInvoiceApi');
const connector = require('../main');
const hooks = require('../hooks');

const DAY = 86400000;
const api = createZohoInvoiceApi();
hooks.forgetAccessTokens();
const day = (t) => new Date(t).toISOString().slice(0, 10);
const config = { data_center: 'us', client_id: api.clientId, client_secret: api.clientSecret, refresh_token: api.refreshToken, organization_id: ` ${api.org} `, start_date: day(Date.now() - 45 * DAY) };

runRecordedApiSuite({
  name: 'Zoho Invoice',
  type: 'source-zoho-invoice',
  connector,
  api: { origins: { 'https://accounts.zoho.com': api.token, 'https://www.zohoapis.com': api.api }, advance: api.advance },
  config,
  badConfig: { ...config, refresh_token: 'recorded-zoho-invoice-wrong-refresh-token' },
  badMessage: /Zoho refused the sign-in: invalid_code/,
  streams: ['contacts', 'invoices', 'estimates', 'items', 'customer_payments', 'expenses'],
  // Invoices changed in the last 45 days (of 50), over six pages of 200; contacts changed in the last 45 days.
  first: { contacts: 270, invoices: 1079, estimates: 150, items: 30, customer_payments: 500, expenses: 100 },
  // From a minute before the newest one read: that one again and the new and
  // changed ones.
  second: { contacts: 2, invoices: 2, estimates: 2, items: 30, customer_payments: 2, expenses: 2 },
  after: async ({ n, warehouse, requests }) => {
    const inv = requests.filter((r) => r.path === '/invoice/v3/invoices');
    assert.equal(inv[0].query.get('last_modified_time'), `${config.start_date}T00:00:00+0000`);
    assert.ok(inv.every((r) => r.headers['x-com-zoho-invoice-organizationid'] === api.org && !r.query.has('organization_id') && r.query.get('per_page') === '200'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.invoices'), 1079);
    const [r] = await warehouse("SELECT status, balance::INTEGER AS b, customer_name AS c FROM raw.invoices WHERE invoice_number = 'INV-001198'");
    assert.deepEqual(r, { status: 'paid', b: 0, c: 'Contact 297' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.contacts WHERE contact_type = 'vendor'"), 67);
  },
});
