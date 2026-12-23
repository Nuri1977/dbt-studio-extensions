'use strict';
// End to end against recorded ActiveCampaign responses
// (tests/recorded/activecampaignApi.js, written by hand from ActiveCampaign's
// developer reference, not captured from a real account): check, discover, a
// first sync of every stream into a DuckDB warehouse (with one rate limit
// answer on the way), then new and changed data and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createActiveCampaignApi, ORIGIN } = require('./recorded/activecampaignApi');
const connector = require('../main');

const api = createActiveCampaignApi();
const config = { api_url: `https://${api.host}/api/3`, api_key: api.apiKey, start_date: '2025-01-01' };

runRecordedApiSuite({
  name: 'ActiveCampaign',
  type: 'source-activecampaign',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /ActiveCampaign refused the API key for rosetta-test\.api-us1\.com \(Forbidden\)/,
  streams: ['contacts', 'contact_lists', 'deals', 'pipelines', 'deal_stages', 'accounts', 'lists', 'tags', 'campaigns', 'automations', 'users'],
  // Contacts and deals changed since the start date: 30 contacts were last
  // changed in mid 2024 and one at 10:00 on 31 December (account time,
  // before 2025 in UTC), which the API sends for the day-wide filter and the
  // connector drops; 20 deals were last changed in 2024. The rest is read
  // whole.
  first: { contacts: 229, contact_lists: 300, deals: 120, pipelines: 2, deal_stages: 7, accounts: 45, lists: 6, tags: 130, campaigns: 25, automations: 12, users: 4 },
  // Contacts: the newest one again (its time is the saved cursor), three new
  // and one renamed. Deals: the newest again, one from 2024 won now and two
  // new. Full refresh streams: three new subscriptions and a new account.
  second: { contacts: 5, contact_lists: 303, deals: 4, pipelines: 2, deal_stages: 7, accounts: 46, lists: 6, tags: 130, campaigns: 25, automations: 12, users: 4 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.contacts'), 232);
    assert.equal(await n("SELECT count(*) AS n FROM raw.contacts WHERE udate < TIMESTAMPTZ '2025-01-01 00:00:00+00'"), 0, 'nothing changed before the start date');
    const [c] = await warehouse("SELECT first_name, typeof(id) AS ty, typeof(udate) AS tu FROM raw.contacts WHERE id = 40");
    assert.deepEqual(c, { first_name: 'Renamed', ty: 'BIGINT', tu: 'TIMESTAMP WITH TIME ZONE' });
    const [b] = await warehouse('SELECT bounced_hard::INTEGER AS hard, bounced_date IS NOT NULL AS dated FROM raw.contacts WHERE id = 57');
    assert.deepEqual(b, { hard: 1, dated: true });
    assert.equal(await n("SELECT count(*) AS n FROM raw.contacts WHERE id <> 57 AND bounced_date IS NOT NULL"), 4, 'zero dates are null');
    assert.equal(await n('SELECT count(*) AS n FROM raw.deals'), 123);
    const [d] = await warehouse("SELECT status::INTEGER AS status, edate IS NOT NULL AS ended, value::INTEGER AS value FROM raw.deals WHERE id = 5");
    assert.deepEqual(d, { status: 1, ended: true, value: 60000 });
    assert.equal(await n('SELECT count(*) AS n FROM raw.contact_lists WHERE status = 2'), 30);
    assert.equal(await n("SELECT count(*) AS n FROM raw.lists WHERE channel = 'sms'"), 1, 'SMS lists are read too');
    const [p] = await warehouse("SELECT title, json_array_length(stages)::INTEGER AS stages FROM raw.pipelines WHERE id = 1");
    assert.deepEqual(p, { title: 'Sales', stages: 5 });
    assert.equal(await n('SELECT count(*) AS n FROM raw.campaigns WHERE sdate IS NULL'), 3, 'unsent campaigns have no send time');
    assert.ok(requests.filter((r) => r.headers['api-token'] !== api.apiKey).every((r) => r.headers['api-token'] === 'wrong'), 'every request signed with Api-Token');
    const contacts = requests.filter((r) => r.path === '/api/3/contacts');
    assert.ok(contacts.every((r) => r.query.get('orders[id]') === 'ASC' && r.query.get('limit') === '100' && !r.query.has('offset')));
    assert.equal(contacts[0].query.get('filters[updated_after]'), '2024-12-31');
    assert.equal(contacts[0].query.has('id_greater'), false);
    assert.deepEqual(contacts.slice(1, 3).map((r) => r.query.get('id_greater')), ['130', '230'], 'contacts were paged with id_greater');
    const deals = requests.filter((r) => r.path === '/api/3/deals');
    assert.deepEqual(deals.slice(0, 2).map((r) => r.query.get('offset')), ['0', '100']);
    assert.ok(deals.every((r) => r.query.get('orders[id]') === 'ASC'));
    assert.ok(requests.filter((r) => r.path === '/api/3/tags').some((r) => r.query.get('offset') === '100'), 'tags were paged with offset');
    assert.ok(requests.some((r) => r.path === '/api/3/lists' && r.query.get('filters[channel]') === 'all'));
  },
});
