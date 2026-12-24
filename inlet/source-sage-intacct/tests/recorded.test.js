'use strict';
// End to end against recorded Sage Intacct responses
// (tests/recorded/intacctApi.js, sample data written by hand in the shape of
// Sage's REST API documentation, not captured from a real company): the
// client credentials sign-in, check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then new
// data and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createIntacctApi, ORIGIN } = require('./recorded/intacctApi');
const connector = require('../main');
const hooks = require('../hooks');

const DAY = 86400000;
const api = createIntacctApi();
hooks.forgetAccessTokens();
const day = (t) => new Date(t).toISOString().slice(0, 10);
const config = { client_id: api.clientId, client_secret: ` ${api.clientSecret} `, user_id: 'ws_inlet', company_id: 'acme-co', start_date: day(Date.now() - 90 * DAY) };

runRecordedApiSuite({
  name: 'Sage Intacct',
  type: 'source-sage-intacct',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, client_secret: 'wrong' },
  badMessage: /Sage Intacct refused the sign-in: The client ID, client secret and\/or 3rd party application are incorrect/,
  streams: ['customers', 'vendors', 'gl_accounts', 'ar_invoices', 'ap_bills', 'journal_entries'],
  // Invoices changed in the last 90 days (of 104), over three pages of 1,000;
  // the accounts changed before the start date.
  first: { customers: 200, vendors: 40, gl_accounts: 0, ar_invoices: 2159, ap_bills: 300, journal_entries: 700 },
  second: { customers: 2, vendors: 1, gl_accounts: 0, ar_invoices: 3, ap_bills: 2, journal_entries: 2 },
  after: async ({ n, warehouse, requests }) => {
    const q = requests.filter((r) => r.path === '/ia/api/v1/services/core/query' && r.body.object === 'accounts-receivable/invoice');
    assert.deepEqual(q[0].body.filters, [{ $gte: { 'audit.modifiedDateTime': `${config.start_date}T00:00:00Z` } }]);
    assert.deepEqual([...new Set(q.map((r) => r.body.start))], [1, 1001, 2001]); // and one page again after the rate limit
    const [r] = await warehouse("SELECT state, total_due::DOUBLE AS due, customer_id AS c, currency FROM raw.ar_invoices WHERE key = '3400'");
    assert.deepEqual(r, { state: 'paid', due: 0, c: 'C-0000', currency: 'USD' });
    const [c] = await warehouse("SELECT email, customer_type AS t FROM raw.customers WHERE id = 'C-0007'");
    assert.deepEqual(c, { email: 'c7@acme.example', t: 'Retail' });
  },
});
