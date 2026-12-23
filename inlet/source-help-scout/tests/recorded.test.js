'use strict';
// End to end against recorded Help Scout Inbox API responses
// (tests/recorded/helpScoutApi.js, written by hand from Help Scout's API
// reference, not captured from a real account): check, discover, a first
// sync of every stream into a DuckDB warehouse (with one rate limit answer
// on the way), then new and changed data and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createHelpScoutApi, ORIGIN } = require('./recorded/helpScoutApi');
const connector = require('../main');

const api = createHelpScoutApi();
// Conversations of two of the three inboxes (103 is left out).
const config = { app_id: ` ${api.appId} `, app_secret: api.appSecret, inbox_ids: '101, 102', start_date: '2025-01-01', lookback_hours: 1 };

runRecordedApiSuite({
  name: 'Help Scout',
  type: 'source-help-scout',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, app_secret: 'wrong' },
  badMessage: /Help Scout refused the App ID and App Secret \(Invalid client credentials\)\. Copy both again/,
  streams: ['conversations', 'threads', 'customers', 'mailboxes', 'mailbox_folders', 'users', 'teams', 'tags', 'workflows'],
  // Conversations of inboxes 101 and 102 changed after the start date (14
  // of their 107 were last changed in 2024), with their 232 threads;
  // customers changed after the start date (15 of 140 are older); the rest
  // whole (users and tags over two and three pages).
  first: { conversations: 93, threads: 232, customers: 125, mailboxes: 3, mailbox_folders: 18, users: 55, teams: 3, tags: 120, workflows: 8 },
  // A new conversation (two threads) and a reply on another (now two
  // threads), both read since the last sync less an hour; the conversation
  // changed in inbox 103 is not read. Customers: the newest one again (an
  // hour of lookback), a new one and a changed one. One new user and tag.
  second: { conversations: 2, threads: 4, customers: 3, mailboxes: 3, mailbox_folders: 18, users: 56, teams: 3, tags: 121, workflows: 8 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.conversations'), 94);
    assert.equal(await n('SELECT count(*) AS n FROM raw.conversations WHERE mailbox_id = 103'), 0, 'only the named inboxes');
    const [c] = await warehouse('SELECT status, threads::INTEGER AS threads, typeof(user_updated_at) AS ty, synced_at IS NOT NULL AS synced FROM raw.conversations WHERE number = 200');
    assert.deepEqual(c, { status: 'pending', threads: 2, ty: 'TIMESTAMP WITH TIME ZONE', synced: true });
    const [d] = await warehouse("SELECT subject, type, assignee_id::INTEGER AS assignee, primary_customer_email AS email, tags::VARCHAR AS tags, created_at = TIMESTAMPTZ '2025-01-08 00:00:00+00' AS at FROM raw.conversations WHERE number = 125");
    assert.deepEqual(d, { subject: 'Question 25', type: 'chat', assignee: 5, email: 'customer25@example.com', tags: '["tag-0"]', at: true });
    assert.equal(await n("SELECT count(*) AS n FROM raw.conversations WHERE status = 'spam'"), 19, 'every status is read, spam too');
    assert.equal(await n('SELECT count(*) AS n FROM raw.threads'), 235);
    assert.equal(await n('SELECT count(*) AS n FROM raw.threads WHERE conversation_id = 5100'), 2, 'the reply is a new thread');
    const [t] = await warehouse("SELECT type, rating, opened_at IS NOT NULL AS opened, saved_reply_id::INTEGER AS reply FROM raw.threads WHERE conversation_id = 5033 AND type = 'message'");
    assert.deepEqual(t, { type: 'message', rating: 'great', opened: true, reply: 77 });
    assert.equal((await warehouse("SELECT action_type FROM raw.threads WHERE type = 'lineitem' LIMIT 1"))[0].action_type, 'changed-ticket-assignee');
    assert.equal(await n('SELECT count(*) AS n FROM raw.customers'), 126);
    const [cu] = await warehouse('SELECT email, json_array_length(emails)::INTEGER AS emails, job_title FROM raw.customers WHERE id = 952');
    assert.deepEqual(cu, { email: 'customer52@example.com', emails: 2, job_title: 'Buyer' });
    assert.equal((await warehouse('SELECT job_title FROM raw.customers WHERE id = 950'))[0].job_title, 'Manager');
    assert.equal(await n('SELECT count(*) AS n FROM raw.mailbox_folders WHERE mailbox_id = 102'), 6);
    // Requests: one token per sign-in, the Bearer token on every call, typed
    // v3 filters and cursor paging, page numbers on v2 lists.
    assert.ok(api.tokens() >= 3 && api.tokens() <= 8, `tokens asked for: ${api.tokens()}`);
    const tokenCalls = requests.filter((r) => r.path === '/v2/oauth2/token');
    assert.ok(tokenCalls.every((r) => r.method === 'POST' && r.body.grant_type === 'client_credentials' && r.body.client_id === api.appId));
    assert.ok(requests.filter((r) => r.path !== '/v2/oauth2/token').every((r) => r.headers.authorization === `Bearer ${api.token}`));
    const convs = requests.filter((r) => r.path === '/v3/conversations');
    assert.ok(convs.every((r) => r.query.get('status') === 'all' && r.query.get('inboxId') === '101,102' && r.query.get('sortField') === 'createdAt' && r.query.get('sortOrder') === 'asc' && !r.query.has('page')));
    assert.equal(convs[0].query.get('modifiedSince'), '2025-01-01T00:00:00Z');
    assert.ok(convs.some((r) => r.query.has('cursor')), 'conversations were paged with the cursor');
    assert.ok(convs.some((r) => r.query.get('embed') === 'threads') && convs.some((r) => !r.query.has('embed')));
    const last = convs[convs.length - 1].query.get('modifiedSince');
    assert.match(last, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    assert.ok(Date.parse(last) > Date.now() - 3 * 3600 * 1000, 'the incremental sync asks from the last sync less an hour');
    const customers = requests.filter((r) => r.path === '/v3/customers');
    assert.equal(customers[0].query.get('modifiedSince'), '2025-01-01T00:00:00Z');
    assert.equal(customers[customers.length - 1].query.get('modifiedSince'), '2025-05-05T05:00:00Z', 'the saved cursor less an hour');
    assert.ok(requests.some((r) => r.path === '/v2/tags' && r.query.get('page') === '3'), 'tags were read over three pages');
  },
});
