'use strict';
// End to end against recorded Freshdesk responses
// (tests/recorded/freshdeskApi.js): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then new and changed tickets, contacts and ratings and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createFreshdeskApi } = require('./recorded/freshdeskApi');
const connector = require('../main');

const api = createFreshdeskApi();
const config = { domain: 'https://Rosetta.freshdesk.com/a/tickets', api_key: api.key };

runRecordedApiSuite({
  name: 'Freshdesk',
  type: 'source-freshdesk',
  connector,
  api: { origins: { 'https://rosetta.freshdesk.com': api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /refused the API key for rosetta\.freshdesk\.com: You have to be logged in/,
  streams: ['tickets', 'contacts', 'companies', 'agents', 'groups', 'satisfaction_ratings'],
  // No start date: every ticket, contact and rating (Freshdesk returns only
  // the last 30 days when no date is sent).
  first: { tickets: 650, contacts: 300, companies: 45, agents: 12, groups: 5, satisfaction_ratings: 120 },
  // The dates are inclusive, so the newest record of the last sync comes again.
  second: { tickets: 11, contacts: 6, companies: 46, agents: 12, groups: 5, satisfaction_ratings: 5 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.tickets'), 656);
    assert.equal(await n('SELECT count(*) AS n FROM raw.tickets WHERE id IN (1, 2, 99, 300) AND status = 5'), 4);
    const [t] = await warehouse("SELECT subject, json_extract_string(custom_fields, '$.cf_order_number') AS ord, json_extract_string(stats, '$.first_responded_at') AS fr, typeof(due_by) AS ty FROM raw.tickets WHERE id = 42");
    assert.deepEqual(t, { subject: 'Order 42 has not arrived', ord: 'ORD-42', fr: '2025-01-22T02:00:00Z', ty: 'TIMESTAMP WITH TIME ZONE' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.contacts WHERE job_title = 'Owner'"), 2);
    assert.equal(await n("SELECT count(*) AS n FROM raw.agents WHERE email = 'agent3@example.com'"), 1);
    const ticketPages = requests.filter((r) => r.path === '/api/v2/tickets');
    assert.ok(ticketPages.some((r) => r.query.get('page') === '7'), 'the Link header was followed');
    assert.ok(ticketPages.every((r) => r.query.get('updated_since') && r.query.get('order_type') === 'asc'));
    assert.equal(ticketPages[0].query.get('updated_since'), '2000-01-01T00:00:00Z');
  },
});
