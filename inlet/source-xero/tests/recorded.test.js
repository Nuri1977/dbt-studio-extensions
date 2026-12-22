'use strict';
// End to end against recorded Xero responses (tests/recorded/xeroApi.js):
// Xero's token endpoint and the Accounting API. Check, discover, a first
// sync of every stream into a DuckDB warehouse (with one rate limit answer on
// the way), then new and changed records and an incremental sync. Between
// the syncs the access token is forgotten, and the refresh token the user
// pasted no longer works (Xero replaced it), so the second sync only signs in
// with the newest refresh token the hook kept. Needs INLET_DUCKDB_NODE_API
// (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createXeroApi } = require('./recorded/xeroApi');
const hooks = require('../hooks');
const connector = require('../main');

const api = createXeroApi();
const config = { auth_type: 'oauth', client_id: api.clientId, client_secret: api.clientSecret, refresh_token: api.refreshToken, tenant_id: ` ${api.tenant} `, start_date: '2025-01-01' };

runRecordedApiSuite({
  name: 'Xero',
  type: 'source-xero',
  connector,
  api: {
    origins: { 'https://identity.xero.com': api.identity, 'https://api.xero.com': api.api },
    advance: () => {
      api.advance();
      hooks.forgetAccessTokens();
      assert.ok(!api.validRefreshTokens().includes(api.refreshToken), 'the pasted refresh token was replaced');
    },
  },
  config,
  badConfig: { ...config, refresh_token: 'recorded-xero-refresh-expired' },
  badMessage: /Xero refused the sign-in: invalid_grant\. .*paste the new refresh token/,
  streams: ['contacts', 'invoices', 'credit_notes', 'payments', 'bank_transactions', 'accounts', 'items'],
  first: { contacts: 1500, invoices: 2200, credit_notes: 40, payments: 900, bank_transactions: 350, accounts: 60, items: 45 },
  // If-Modified-Since is inclusive here, so the newest record of each
  // incremental stream comes again.
  second: { contacts: 4, invoices: 5, credit_notes: 1, payments: 3, bank_transactions: 1, accounts: 60, items: 45 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.invoices'), 2202);
    const [inv] = await warehouse("SELECT invoice_number, type, status, amount_due, total, date::VARCHAR AS d, json_extract_string(line_items, '$[0].AccountCode') AS account FROM raw.invoices WHERE invoice_id = '00000002-0000-4000-8000-000000000002'");
    assert.deepEqual(inv, { invoice_number: 'INV-00002', type: 'ACCREC', status: 'PAID', amount_due: 0, total: 138, d: '2025-01-01', account: '200' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.contacts WHERE updated_at = TIMESTAMPTZ '2025-01-01 05:00:00+00'"), 1);
    assert.ok(requests.some((r) => r.path === '/api.xro/2.0/Invoices' && r.query.get('page') === '3'), 'the third page of invoices was read');
    assert.ok(requests.filter((r) => r.path.startsWith('/api.xro/')).every((r) => r.headers['xero-tenant-id'] === api.tenant), 'the tenant ID is trimmed and sent');
    assert.ok(requests.some((r) => r.headers['if-modified-since'] && !r.headers['if-modified-since'].includes('.')), 'If-Modified-Since is sent to the second');
  },
});
