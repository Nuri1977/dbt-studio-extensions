'use strict';
// End to end against recorded Zendesk Support responses
// (tests/recorded/zendeskApi.js): API token sign-in, check, discover, a first
// sync of every stream into a DuckDB warehouse (with one rate limit answer
// on the way), then new and changed records and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createZendeskApi } = require('./recorded/zendeskApi');
const connector = require('../main');

const api = createZendeskApi();
const config = { subdomain: 'rosetta.zendesk.com', credentials: { auth_type: 'api_token', email: api.email, api_token: api.apiToken }, start_date: '2025-01-01' };

runRecordedApiSuite({
  name: 'Zendesk',
  type: 'source-zendesk',
  connector,
  api: { origins: { 'https://rosetta.zendesk.com': api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, credentials: { auth_type: 'api_token', email: api.email, api_token: 'wrong' } },
  badMessage: /refused the sign-in to rosetta\.zendesk\.com: Couldn't authenticate you/,
  streams: ['tickets', 'ticket_comments', 'users', 'organizations', 'groups', 'ticket_fields', 'satisfaction_ratings'],
  first: { tickets: 600, ticket_comments: 1500, users: 250, organizations: 60, groups: 6, ticket_fields: 18, satisfaction_ratings: 150 },
  // New and changed records, plus the newest of the last sync again (the exports start at its second).
  second: { tickets: 14, ticket_comments: 26, users: 4, organizations: 2, groups: 6, ticket_fields: 18, satisfaction_ratings: 5 },
  after: async ({ warehouse, n, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.tickets'), 608);
    assert.equal(await n("SELECT count(*) AS n FROM raw.tickets WHERE status = 'pending'"), 103);
    assert.equal(await n("SELECT count(*) AS n FROM raw.tickets WHERE status = 'deleted'"), 11);
    const [t] = await warehouse("SELECT subject, priority, organization_id::INTEGER AS org, json_extract_string(custom_fields, '$[0].value') AS channel, typeof(updated_at) AS ty FROM raw.tickets WHERE id = 13");
    assert.deepEqual(t, { subject: 'Help with order 13', priority: 'normal', org: 514, channel: 'web_shop', ty: 'TIMESTAMP WITH TIME ZONE' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.ticket_comments WHERE ticket_id = 12'), 2, 'the new comment of an answered ticket came in');
    assert.equal(await n('SELECT count(*) AS n FROM raw.ticket_comments WHERE NOT public'), 305);
    assert.equal(await n("SELECT count(*) AS n FROM raw.users WHERE role = 'agent'"), 9);
    assert.equal(await n("SELECT count(*) AS n FROM raw.organizations WHERE name = 'Company 10 Ltd'"), 1);
    assert.equal(await n("SELECT count(*) AS n FROM raw.satisfaction_ratings WHERE score = 'bad'"), 26);
    const exports = requests.filter((r) => r.path === '/api/v2/incremental/ticket_events.json');
    assert.ok(exports.length > 10, 'the time-based export was paged');
    assert.ok(exports.every((r) => r.query.get('include') === 'comment_events'));
  },
});
