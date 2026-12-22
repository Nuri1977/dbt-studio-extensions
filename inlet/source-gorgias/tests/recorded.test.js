'use strict';
// End to end against recorded Gorgias responses (tests/recorded/gorgiasApi.js):
// check, discover, a first sync of every stream into a DuckDB warehouse (with
// one rate limit answer on the way), then new and changed tickets, messages,
// customers, surveys and events and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createGorgiasApi } = require('./recorded/gorgiasApi');
const connector = require('../main');

const api = createGorgiasApi();
const config = { domain: 'https://Rosetta.gorgias.com/app/tickets', email: ` ${api.email}`, api_key: api.key };

runRecordedApiSuite({
  name: 'Gorgias',
  type: 'source-gorgias',
  connector,
  api: { origins: { 'https://rosetta.gorgias.com': api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /refused the username and API key for rosetta\.gorgias\.com: Unauthorized: wrong username or API key/,
  streams: ['tickets', 'messages', 'customers', 'satisfaction_surveys', 'events', 'users', 'teams', 'tags', 'views', 'integrations'],
  // No start date: everything on the first sync.
  first: { tickets: 640, messages: 1920, customers: 280, satisfaction_surveys: 150, events: 900, users: 14, teams: 4, tags: 25, views: 9, integrations: 6 },
  // Tickets, messages, customers and events read newest first down to the
  // saved cursor, which is inclusive, so the newest record of the last sync
  // comes again; surveys, users, teams, tags, views and integrations again in full.
  second: { tickets: 9, messages: 14, customers: 5, satisfaction_surveys: 153, events: 21, users: 14, teams: 4, tags: 26, views: 9, integrations: 6 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.tickets'), 645);
    assert.equal(await n("SELECT count(*) AS n FROM raw.tickets WHERE id IN (5, 50, 500) AND status = 'closed'"), 3);
    const [t] = await warehouse("SELECT subject, customer_id::INTEGER AS customer_id, assignee_user_id::INTEGER AS assignee_user_id, assignee_team_id::INTEGER AS assignee_team_id, tags::VARCHAR AS tags, json_extract_string(custom_fields, '$.12.value') AS reason, epoch(created_datetime)::BIGINT::VARCHAR AS created, typeof(updated_datetime) AS ty FROM raw.tickets WHERE id = 43");
    assert.deepEqual(t, { subject: 'Where is order #1043?', customer_id: 5043, assignee_user_id: 301, assignee_team_id: 43, tags: '["tag-18"]', reason: 'Shipping', created: String(Date.parse('2025-01-06T09:00:00Z') / 1000), ty: 'TIMESTAMP WITH TIME ZONE' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.messages'), 1933);
    assert.equal(await n("SELECT count(*) AS n FROM raw.messages WHERE ticket_id = 500"), 5);
    assert.equal(await n("SELECT count(*) AS n FROM raw.customers WHERE note = 'Moved to wholesale'"), 2);
    assert.equal(await n('SELECT count(*) AS n FROM raw.events'), 920);
    assert.equal(await n("SELECT count(*) AS n FROM raw.users WHERE role = 'admin'"), 1);
    assert.equal(await n("SELECT count(*) AS n FROM raw.views WHERE shared_with_teams::VARCHAR = '[42]'"), 1);
    // The first sync paged through every ticket by cursor; the second stopped
    // at the first page that reached the saved cursor.
    const ticketPages = requests.filter((r) => r.path === '/api/tickets');
    assert.ok(ticketPages.every((r) => r.query.get('order_by') === 'updated_datetime:desc' && r.query.get('limit') === '100'));
    // (one of them was answered 429 and asked again)
    assert.equal(new Set(ticketPages.map((r) => r.query.get('cursor'))).size, 7, 'seven pages on the first sync');
    assert.equal(ticketPages.length, 9, 'seven pages and one asked again on the first sync, one page on the second');
    const eventPages = requests.filter((r) => r.path === '/api/events');
    assert.equal(eventPages[0].query.get('created_datetime[gte]'), null);
    assert.match(eventPages[eventPages.length - 1].query.get('created_datetime[gte]'), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    assert.ok(requests.some((r) => r.headers.authorization && r.path === '/api/account'));
  },
});
