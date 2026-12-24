'use strict';
// End to end against recorded Apollo.io REST API responses
// (tests/recorded/apolloApi.js, written by hand from Apollo's API reference,
// not captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then new and changed data and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createApolloApi, ORIGIN } = require('./recorded/apolloApi');
const connector = require('../main');

const api = createApolloApi();
const config = { api_key: ` ${api.apiKey} `, start_date: '2025-01-01', lookback_hours: 24, include_calls: true };

runRecordedApiSuite({
  name: 'Apollo',
  type: 'source-apollo',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong-key-for-tests' },
  badMessage: /Apollo refused the API key \(Invalid access credentials\. \(AUTH\.AUTHENTICATION\.API_KEY_INVALID\)\)\. Copy it again/,
  streams: ['contacts', 'accounts', 'deals', 'sequences', 'tasks', 'calls', 'users', 'email_accounts', 'lists', 'contact_stages', 'account_stages', 'deal_stages'],
  // Contacts changed since the start date (20 are older), calls made since
  // then (30 are older); the rest whole.
  first: { contacts: 240, accounts: 230, deals: 140, sequences: 12, tasks: 180, calls: 120, users: 7, email_accounts: 5, lists: 6, contact_stages: 5, account_stages: 4, deal_stages: 6 },
  // Contacts: the five changed within 24 hours before the saved cursor (6
  // hours apart), read again, a new one and one changed. Calls: the last
  // one read again (the day filter brings back its whole day, the earlier
  // call that day is dropped) and three new ones. The rest read whole: a new
  // account, deal, two tasks, a user and a list.
  second: { contacts: 7, accounts: 231, deals: 141, sequences: 12, tasks: 182, calls: 4, users: 8, email_accounts: 5, lists: 7, contact_stages: 5, account_stages: 4, deal_stages: 6 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.contacts'), 241);
    assert.equal(await n("SELECT count(*) AS n FROM raw.contacts WHERE updated_at < TIMESTAMPTZ '2025-01-01 00:00:00+00'"), 0, 'nothing changed before the start date');
    const [c] = await warehouse(
      "SELECT title, contact_stage_id, typeof(updated_at) AS ty, typed_custom_fields->>'$.\"300000000000000000000001\"' AS src, json_array_length(phone_numbers)::INTEGER AS phones, email_unsubscribed FROM raw.contacts WHERE id = 'c00000000000000000000064'",
    );
    assert.deepEqual(c, { title: 'Chief Revenue Officer', contact_stage_id: 'f00000000000000000000004', ty: 'TIMESTAMP WITH TIME ZONE', src: 'Inbound', phones: 1, email_unsubscribed: true });
    const [a] = await warehouse("SELECT name, num_contacts::INTEGER AS num, typed_custom_fields->>'$.\"300000000000000000000003\"' AS tier FROM raw.accounts WHERE id = 'b00000000000000000000009'");
    assert.deepEqual(a, { name: 'Company 9', num: 1, tier: 'Enterprise' });
    const [d] = await warehouse("SELECT is_won, deal_probability::INTEGER AS p, currency, amount::INTEGER AS amount, closed_won_reason FROM raw.deals WHERE id = '600000000000000000000007'");
    assert.deepEqual(d, { is_won: true, p: 100, currency: 'USD', amount: 8000, closed_won_reason: 'Signed' });
    const [s] = await warehouse("SELECT visibility, num_steps::INTEGER AS steps FROM raw.sequences WHERE id = '200000000000000000000004'");
    assert.deepEqual(s, { visibility: 'restricted', steps: 3 });
    assert.equal(await n("SELECT count(*) AS n FROM raw.tasks WHERE status = 'completed'"), 46);
    assert.equal(await n('SELECT count(*) AS n FROM raw.calls'), 123);
    assert.equal((await warehouse("SELECT duration::INTEGER AS d FROM raw.calls WHERE id = '80000000000000000000001f'"))[0].d, 61);
    assert.equal((await warehouse("SELECT deliverability_score::INTEGER AS s FROM raw.email_accounts WHERE id = 'a10000000000000000000002'"))[0].s, 72);
    assert.equal((await warehouse("SELECT modality FROM raw.lists WHERE id = '100000000000000000000001'"))[0].modality, 'accounts');
    // Requests: the key in x-api-key; contacts searched with a JSON body,
    // newest change first, stopping at the start; the rest paged.
    assert.deepEqual(requests.filter((r) => r.headers['x-api-key'] !== api.apiKey).map((r) => r.headers['x-api-key']), ['wrong-key-for-tests']);
    const contacts = requests.filter((r) => r.path === '/api/v1/contacts/search');
    assert.ok(contacts.every((r) => r.method === 'POST' && r.body.sort_by_field === 'contact_updated_at' && r.body.sort_ascending === false && r.body.per_page === 100));
    assert.deepEqual(contacts.map((r) => r.body.page), [1, 2, 3, 1], 'the first sync reads three pages; the incremental one stops at the first page older than its start');
    const accounts = requests.filter((r) => r.path === '/api/v1/accounts/search');
    assert.deepEqual(accounts.map((r) => r.body.page), [1, 2, 3, 3, 1, 2, 3], 'page 3 of the first sync was rate limited once (429) and asked again');
    assert.ok(accounts.every((r) => r.body.sort_by_field === 'account_created_at' && r.body.sort_ascending === true));
    const deals = requests.filter((r) => r.path === '/api/v1/opportunities/search');
    assert.ok(deals.every((r) => r.method === 'GET' && r.query.get('per_page') === '100' && r.query.get('sort_by_field') === 'opportunity_created_at'));
    assert.deepEqual(deals.map((r) => r.query.get('page')), ['1', '2', '1', '2']);
    const calls = requests.filter((r) => r.path === '/api/v1/phone_calls/search');
    assert.equal(calls[0].query.get('date_range[min]'), '2025-01-01');
    assert.equal(calls[calls.length - 1].query.get('date_range[min]'), '2025-02-19', 'the day of the saved cursor');
    assert.ok(requests.filter((r) => r.path === '/api/v1/tasks/search').every((r) => r.method === 'POST' && r.query.get('sort_by_field') === 'task_due_at'));
    assert.ok(!requests.some((r) => ['/api/v1/labels', '/api/v1/email_accounts', '/api/v1/contact_stages'].includes(r.path) && r.query.has('page')), 'whole lists are not paged');
  },
});
