'use strict';
// End to end against recorded QuickBooks Online responses
// (tests/recorded/quickbooksApi.js): Intuit's token endpoint and the query
// endpoint. Check, discover, a first sync of every stream into a DuckDB
// warehouse (with one rate limit answer on the way), then new and changed
// records and an incremental sync. Between the syncs the access token is
// forgotten, and the refresh token the user pasted no longer works (Intuit
// replaced it), so the second sync only signs in with the newest refresh
// token the hook kept. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createQuickbooksApi } = require('./recorded/quickbooksApi');
const hooks = require('../hooks');
const connector = require('../main');

const api = createQuickbooksApi();
const config = { client_id: api.clientId, client_secret: api.clientSecret, refresh_token: api.refreshToken, realm_id: ` ${api.realm} `, environment: 'production', start_date: '2025-01-01' };

runRecordedApiSuite({
  name: 'QuickBooks Online',
  type: 'source-quickbooks',
  connector,
  api: {
    origins: { 'https://oauth.platform.intuit.com': api.token, 'https://quickbooks.api.intuit.com': api.api },
    advance: () => {
      api.advance();
      hooks.forgetAccessTokens();
      assert.ok(!api.validRefreshTokens().includes(api.refreshToken), 'the pasted refresh token was replaced');
    },
  },
  config,
  badConfig: { ...config, refresh_token: 'RT1-expired' },
  badMessage: /QuickBooks refused the sign-in: Incorrect or invalid refresh token\. .*paste the new refresh token/,
  streams: ['customers', 'vendors', 'items', 'accounts', 'invoices', 'payments', 'bills', 'purchases'],
  // Inactive customers, items and accounts too (Active in (true, false)).
  first: { customers: 220, vendors: 40, items: 75, accounts: 60, invoices: 1100, payments: 700, bills: 300, purchases: 450 },
  // The time filter is inclusive, so the newest record of each stream comes again.
  second: { customers: 5, vendors: 1, items: 1, accounts: 1, invoices: 8, payments: 4, bills: 1, purchases: 1 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.customers'), 223);
    assert.equal(await n('SELECT count(*) AS n FROM raw.customers WHERE NOT active'), 11);
    const [inv] = await warehouse("SELECT doc_number, customer_name, total_amt, balance, txn_date::VARCHAR AS d, json_extract_string(lines, '$[0].SalesItemLineDetail.ItemRef.name') AS item, updated_at > created_at AS changed FROM raw.invoices WHERE id = '2033'");
    assert.deepEqual(inv, { doc_number: '1033', customer_name: 'Customer 34', total_amt: 430, balance: 0, d: '2025-01-12', item: 'Item 34', changed: true });
    assert.equal(await n("SELECT count(*) AS n FROM raw.items WHERE type = 'Inventory'"), 25);
    const queries = requests.filter((r) => r.path.endsWith('/query'));
    assert.ok(queries.some((r) => / startposition 1001 maxresults 1000$/.test(r.query.get('query'))), 'the second page of invoices was read');
    assert.ok(queries.every((r) => r.query.get('minorversion') === '75'));
    const refreshes = requests.filter((r) => r.path === '/oauth2/v1/tokens/bearer');
    assert.ok(refreshes.length >= 2 && refreshes.every((r) => r.headers.authorization.startsWith('Basic ')));
  },
});
