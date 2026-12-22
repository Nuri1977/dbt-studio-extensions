'use strict';
// End to end against recorded HubSpot responses (tests/recorded/hubspotApi.js):
// OAuth sign-in, check, discover, a first sync of every stream into a DuckDB
// warehouse, then new and changed records, an expired token and an
// incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js); skipped without it.
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createHubspotApi, COUNTS } = require('./recorded/hubspotApi');
const connector = require('../main');

const api = createHubspotApi();
const config = { credentials: { auth_type: 'oauth', ...api.oauth }, objects: [], custom_objects: true, associations: true };
const objects = ['contacts', 'companies', 'deals', 'tickets', 'products', 'line_items', 'calls', 'emails', 'meetings', 'notes', 'tasks'];
const streams = [...objects, 'pets', 'owners', 'pipelines'];
const first = { ...Object.fromEntries(objects.map((o) => [o, COUNTS[o]])), pets: COUNTS['2-3456789'], owners: 9, pipelines: 3 };
// New and changed records, plus the newest record of the last sync read again (>= the saved time) and kept once.
const changed = { contacts: 6, companies: 1, deals: 4, tickets: 2, notes: 5, pets: 1 };
const second = { ...Object.fromEntries(objects.map((o) => [o, (changed[o] || 0) + 1])), pets: 2, owners: 9, pipelines: 3 };

runRecordedApiSuite({
  name: 'HubSpot',
  type: 'source-hubspot',
  connector,
  api: { origins: { 'https://api.hubapi.com': api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, credentials: { auth_type: 'access_token', access_token: 'pat-eu1-wrong' } },
  badMessage: /refused the token: INVALID_AUTHENTICATION: Authentication credentials not found/,
  streams,
  first,
  second,
  after: async ({ warehouse, n, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.contacts'), 324);
    assert.equal(await n('SELECT count(DISTINCT id) AS n FROM raw.deals'), 151);
    const [c] = await warehouse("SELECT email, city, hs_email_optout, num_associated_deals, date_of_birth, typeof(updatedAt) AS t, typeof(num_associated_deals) AS nt, json_extract(associations, '$.companies') AS companies FROM raw.contacts WHERE id = '1004'");
    assert.deepEqual(c, { email: 'contact4@example.com', city: 'Vienna', hs_email_optout: false, num_associated_deals: 0, date_of_birth: '1974-05-15', t: 'TIMESTAMP WITH TIME ZONE', nt: 'DOUBLE', companies: '["2005"]' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.contacts WHERE json_array_length(associations, '$.companies') = 0"), 36, 'contacts with no company get an empty list');
    assert.equal(await n("SELECT count(*) AS n FROM raw.deals WHERE json_array_length(associations, '$.contacts') = 2"), 151);
    assert.equal(await n("SELECT count(*) AS n FROM raw.deals WHERE dealstage = 'closedwon' AND hs_is_closed_won"), 25);
    assert.equal(await n("SELECT count(*) AS n FROM raw.pets WHERE adopted"), 18);
    assert.equal(await n("SELECT count(*) AS n FROM raw.pipelines WHERE object_type = 'deals'"), 2);
    assert.equal(await n('SELECT count(*) AS n FROM raw.owners WHERE archived'), 1);
    const searches = requests.filter((r) => r.path === '/crm/v3/objects/contacts/search');
    assert.ok(searches.every((r) => r.body.limit === 200 && r.body.sorts[0].propertyName === 'lastmodifieddate'));
    const last = searches[searches.length - 1].body;
    assert.equal(last.filterGroups[0].filters[0].operator, 'GTE');
    assert.ok(requests.filter((r) => r.path === '/oauth/v1/token').length >= 2, 'the expired token was renewed');
    assert.ok(!requests.some((r) => r.path === '/crm/v3/objects/quotes/search'), 'quotes (no scope) are not read');
  },
});
