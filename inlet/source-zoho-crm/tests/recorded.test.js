'use strict';
// End to end against recorded Zoho CRM responses (tests/recorded/zohoApi.js):
// check, refused credentials, discover, a first sync of every stream into a
// DuckDB warehouse (leads past 2,000 records with page_token, 50 leads older
// than the start date left out, one rate limit answer on the way), then new
// and changed records and an incremental sync. Needs INLET_DUCKDB_NODE_API
// (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createZohoApi } = require('./recorded/zohoApi');
const connector = require('../main');
const hooks = require('../hooks');

const api = createZohoApi();
hooks.forgetAccessTokens();
const config = { data_center: 'us', client_id: api.clientId, client_secret: api.clientSecret, refresh_token: api.refreshToken, start_date: '2024-01-01' };

runRecordedApiSuite({
  name: 'Zoho CRM',
  type: 'source-zoho-crm',
  connector,
  api: { origins: { 'https://accounts.zoho.com': api.token, 'https://www.zohoapis.com': api.api }, advance: api.advance },
  config,
  badConfig: { ...config, refresh_token: 'recorded-zoho-wrong-refresh-token' },
  badMessage: /Zoho refused the sign-in: invalid_code/,
  streams: ['leads', 'contacts', 'accounts', 'deals', 'tasks', 'calls', 'meetings', 'products', 'users'],
  // Leads: 2,450 less 50 changed before the start date (13 pages, past 2,000 with page_token).
  first: { leads: 2400, contacts: 640, accounts: 210, deals: 380, tasks: 300, calls: 150, meetings: 90, products: 40, users: 12 },
  // The new and changed records, and the newest record of the last sync again
  // (the cursor is read from that second on); users are read in full.
  second: { leads: 9, contacts: 3, accounts: 1, deals: 5, tasks: 2, calls: 1, meetings: 1, products: 1, users: 12 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.leads'), 2405);
    assert.equal(await n('SELECT count(*) AS n FROM raw.leads WHERE converted'), 121);
    assert.equal(await n("SELECT count(*) AS n FROM raw.leads WHERE lead_status = 'Contacted'"), 604);
    assert.equal(await n("SELECT count(*) AS n FROM raw.deals WHERE stage = 'Closed Won'"), 80);
    assert.equal(await n('SELECT count(*) AS n FROM raw.contacts'), 642);
    const [d] = await warehouse("SELECT deal_name, amount::DOUBLE AS amount, probability::INTEGER AS probability, account_name, contact_id IS NOT NULL AS has_contact, owner_name FROM raw.deals WHERE deal_name = 'Deal 12'");
    assert.deepEqual(d, { deal_name: 'Deal 12', amount: 8000, probability: 75, account_name: 'Company 12', has_contact: true, owner_name: 'Dara Seller 3' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.users WHERE status = 'active'"), 10);
    const leadPages = requests.filter((r) => r.path === '/crm/v8/Leads');
    assert.ok(leadPages.some((r) => r.query.get('page_token')), 'leads were paged with page_token');
    assert.ok(leadPages.length === 15, `the incremental sync stopped after the first page of leads (${leadPages.length} lead requests in all)`);
    assert.ok(leadPages.every((r) => r.query.get('converted') === 'both' && r.query.get('sort_by') === 'Modified_Time'), 'leads asked for converted ones too, newest change first');
    assert.ok(requests.every((r) => r.path === '/oauth/v2/token' || /^Zoho-oauthtoken /.test(r.headers.authorization || '')), 'the access token went in a Zoho-oauthtoken header');
  },
});
