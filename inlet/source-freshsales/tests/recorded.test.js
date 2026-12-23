'use strict';
// End to end against recorded Freshsales responses
// (tests/recorded/freshsalesApi.js, written by hand from Freshsales' API
// reference, not captured from a real account): check, discover, a first
// sync of every stream into a DuckDB warehouse (with one rate limit answer
// on the way), then new and changed data and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createFreshsalesApi, ORIGIN } = require('./recorded/freshsalesApi');
const connector = require('../main');

const api = createFreshsalesApi();
// The domain typed as the whole address; the built-in All views.
const config = { domain: 'https://rosetta-test.myfreshworks.com/crm/sales/contacts/view/4', api_key: ` ${api.apiKey} `, start_date: '2025-01-01' };

runRecordedApiSuite({
  name: 'Freshsales',
  type: 'source-freshsales',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /Freshsales at rosetta-test\.myfreshworks\.com refused the API key \(Incorrect or expired API key\)/,
  streams: ['views', 'contacts', 'sales_accounts', 'deals', 'sales_activities', 'tasks', 'appointments', 'users', 'deal_pipelines', 'deal_stages'],
  // Contacts, accounts and deals changed since the start date (20 contacts,
  // 10 accounts and 15 deals were last changed in 2024); the rest whole.
  first: { views: 10, contacts: 240, sales_accounts: 110, deals: 165, sales_activities: 140, tasks: 105, appointments: 42, users: 6, deal_pipelines: 2, deal_stages: 9 },
  // In each incremental stream: the record at the saved cursor, read again,
  // and the new and changed ones (two new contacts and one changed; one
  // account changed; a new deal and one won). The other streams are full
  // refresh (a new sales activity and a new task; an appointment moved from
  // open to completed).
  second: { views: 10, contacts: 4, sales_accounts: 2, deals: 3, sales_activities: 141, tasks: 106, appointments: 42, users: 6, deal_pipelines: 2, deal_stages: 9 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.contacts'), 242);
    assert.equal(await n("SELECT count(*) AS n FROM raw.contacts WHERE updated_at < TIMESTAMPTZ '2025-01-01 00:00:00+00'"), 0, 'nothing before the start date');
    const [c] = await warehouse("SELECT job_title, email, json_array_length(emails)::INTEGER AS emails, custom_field->>'cf_segment' AS segment, owner_id::INTEGER AS owner, open_deals_amount::DOUBLE AS amount, typeof(updated_at) AS ty FROM raw.contacts WHERE id = 7100");
    assert.deepEqual(c, { job_title: 'Head of Sales', email: 'contact100@example.com', emails: 1, segment: 'Enterprise', owner: 15, amount: 1000.5, ty: 'TIMESTAMP WITH TIME ZONE' });
    const [t] = await warehouse("SELECT created_at = TIMESTAMPTZ '2025-07-10 00:05:00+00' AS at FROM raw.contacts WHERE id = 7120");
    assert.deepEqual(t, { at: true }, 'times with +05:30 are read as the same instant');
    assert.equal((await warehouse('SELECT number_of_employees::INTEGER AS n FROM raw.sales_accounts WHERE id = 4050'))[0].n, 999);
    const [d] = await warehouse("SELECT deal_stage_id::INTEGER AS stage, probability::INTEGER AS p, closed_date IS NOT NULL AS closed, typeof(expected_close) AS ty FROM raw.deals WHERE id = 8020");
    assert.deepEqual(d, { stage: 204, p: 100, closed: true, ty: 'DATE' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.deals'), 166);
    assert.equal(await n("SELECT count(*) AS n FROM raw.views WHERE entity = 'contacts'"), 4);
    assert.equal(await n('SELECT count(*) AS n FROM raw.tasks WHERE status = 1'), 45);
    assert.equal(await n('SELECT count(*) AS n FROM raw.appointments WHERE outcome_id IS NOT NULL'), 31);
    assert.equal(await n('SELECT count(*) AS n FROM raw.deal_stages WHERE deal_pipeline_id = 102'), 4);
    assert.ok(requests.every((r) => r.headers.authorization === `Token token=${api.apiKey}` || r.headers.authorization === 'Token token=wrong'), 'the key is sent as Token token=..., trimmed');
    assert.equal(requests.filter((r) => r.headers.authorization === 'Token token=wrong').length, 1);
    const views = requests.filter((r) => /\/view\/\d+$/.test(r.path));
    assert.deepEqual([...new Set(views.map((r) => r.path))].sort(), ['/crm/sales/api/contacts/view/4', '/crm/sales/api/deals/view/32', '/crm/sales/api/sales_accounts/view/22'], 'only the All views are read');
    assert.ok(views.every((r) => r.query.get('sort') === 'updated_at' && r.query.get('sort_type') === 'desc' && r.query.get('per_page') === '100'));
    const contacts = views.filter((r) => r.path.endsWith('/contacts/view/4')).map((r) => r.query.get('page'));
    // The first page is asked for twice: its first answer is the 429.
    assert.deepEqual(contacts, ['1', '1', '2', '3', '1'], 'contacts: three pages, then stops at the start date; one page on the incremental sync');
    const activities = requests.filter((r) => r.path.endsWith('/sales_activities')).map((r) => r.query.get('page'));
    assert.deepEqual(activities, ['1', '2', '3', '1', '2', '3'], 'without total_pages the read ends at the first empty page');
    assert.deepEqual(requests.filter((r) => r.path.endsWith('/tasks')).map((r) => r.query.get('filter')), ['open', 'completed', 'open', 'completed']);
    assert.ok(!requests.some((r) => r.path.includes('/selector/') && r.query.has('page')), 'selector lists are not paged');
  },
});
