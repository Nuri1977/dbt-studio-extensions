'use strict';
// End to end against recorded Salesforce responses (tests/recorded/salesforceApi.js):
// sign-in, check, discover from the org's describes, a first sync into a
// DuckDB warehouse, then a record changed, one deleted, two added and the
// session expired, and an incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js); skipped without it.
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createSalesforceApi, INSTANCE, CLIENT } = require('./recorded/salesforceApi');
const connector = require('../main');

const api = createSalesforceApi();
const credentials = { auth_type: 'refresh_token', login_url: 'https://login.salesforce.com', client_id: CLIENT.id, client_secret: CLIENT.secret, refresh_token: CLIENT.refresh };
const config = { credentials, objects: ['Account', 'Contact', 'Lead', 'Opportunity', 'Case', 'User', 'Invoice__c', 'Nope__c', 'AccountHistoryShadow'] };

runRecordedApiSuite({
  name: 'Salesforce',
  type: 'source-salesforce',
  connector,
  api: {
    origins: { 'https://login.salesforce.com': api.handler, [INSTANCE]: api.handler },
    advance: () => {
      api.advance();
      api.expireTokens();
    },
  },
  config,
  badConfig: { ...config, credentials: { ...credentials, refresh_token: 'revoked' } },
  badMessage: /refused the sign-in: expired access\/refresh token/,
  streams: ['Account', 'Contact', 'Lead', 'Opportunity', 'Case', 'User', 'Invoice__c'],
  first: { Account: 300, Contact: 2600, Lead: 180, Opportunity: 420, Case: 90, User: 12, Invoice__c: 75 },
  // The record at the saved cursor is read again (SystemModstamp >= cursor) and kept once.
  second: { Account: 2, Contact: 2, Lead: 1, Opportunity: 3, Case: 1, User: 1, Invoice__c: 1 },
  after: async ({ warehouse, n, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.Contact'), 2600);
    assert.equal(await n('SELECT count(*) AS n FROM raw.Contact WHERE IsDeleted'), 1);
    assert.equal(await n('SELECT count(*) AS n FROM raw.Opportunity'), 422);
    const [a] = await warehouse("SELECT Name, typeof(SystemModstamp) AS t, typeof(AnnualRevenue) AS r, typeof(NumberOfEmployees) AS e FROM raw.Account WHERE Id = '001Rec000000000005'");
    assert.deepEqual(a, { Name: 'Account 5 (renamed)', t: 'TIMESTAMP WITH TIME ZONE', r: 'DOUBLE', e: 'BIGINT' });
    const cols = (await warehouse("SELECT column_name FROM information_schema.columns WHERE table_schema = 'raw' AND table_name = 'Account'")).map((r) => r.column_name);
    assert.ok(!cols.includes('BillingAddress') && !cols.includes('Logo__c'), 'compound and base64 fields are left out');
    const q = requests.filter((r) => /queryAll$/.test(r.path)).map((r) => r.query.get('q'));
    assert.ok(q.some((s) => /FROM Contact WHERE SystemModstamp >= 20\d\d-\d\d-\d\dT\d\d:\d\d:\d\dZ ORDER BY SystemModstamp ASC, Id ASC$/.test(s)), q.join('\n'));
    assert.ok(requests.some((r) => /\/queryAll\/01gRec/.test(r.path)), 'the 2,600 contacts came in two batches');
    assert.ok(requests.some((r) => r.path === '/services/data/v62.0/sobjects'), 'the newest API version is used');
  },
});
