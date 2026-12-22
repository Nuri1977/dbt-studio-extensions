'use strict';
// End to end against recorded Front responses (tests/recorded/frontApi.js):
// check, discover, a first sync of every stream into a DuckDB warehouse (with
// one rate limit answer on the way), then new and changed conversations,
// messages, contacts and events and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createFrontApi } = require('./recorded/frontApi');
const connector = require('../main');

const api = createFrontApi();
const config = { api_token: ` ${api.token} ` };

runRecordedApiSuite({
  name: 'Front',
  type: 'source-front',
  connector,
  api: { origins: { 'https://api2.frontapp.com': api.handler }, advance: api.advance },
  config,
  badConfig: { api_token: 'wrong' },
  badMessage: /Front refused the API token: Invalid API token/,
  streams: ['conversations', 'messages', 'contacts', 'accounts', 'events', 'inboxes', 'teammates', 'teams', 'tags'],
  // No start date: everything on the first sync (the long thread of 130
  // messages in two pages).
  first: { conversations: 100, messages: 376, contacts: 350, accounts: 40, events: 300, inboxes: 6, teammates: 12, teams: 3, tags: 30 },
  // Conversations newest first down to the saved cursor, the messages of the
  // conversations changed since, contacts and events after the saved cursor
  // (Front takes whole seconds there, so the newest record of the last sync
  // comes again), and the full-refresh streams again.
  second: { conversations: 8, messages: 12, contacts: 6, accounts: 41, events: 13, inboxes: 6, teammates: 12, teams: 3, tags: 31 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.conversations'), 104);
    assert.equal(await n("SELECT count(*) AS n FROM raw.conversations WHERE id IN ('cnv_3', 'cnv_30', 'cnv_90') AND status = 'unassigned'"), 3);
    const [c] = await warehouse("SELECT subject, assignee_id, tag_ids::VARCHAR AS tags, json_extract_string(custom_fields, '$.Priority') AS priority, epoch(created_at)::BIGINT AS created, typeof(updated_at) AS ty FROM raw.conversations WHERE id = 'cnv_11'");
    assert.deepEqual({ ...c, created: Number(c.created) }, { subject: 'Order question cnv_11', assignee_id: 'tea_11', tags: '["tag_11"]', priority: 'High', created: Date.parse('2025-01-03T07:00:00Z') / 1000, ty: 'TIMESTAMP WITH TIME ZONE' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.messages'), 387);
    assert.equal(await n("SELECT count(*) AS n FROM raw.messages WHERE conversation_id = 'cnv_7'"), 130);
    assert.equal(await n("SELECT count(*) AS n FROM raw.messages WHERE conversation_id = 'cnv_90' AND is_inbound"), 3);
    assert.equal(await n("SELECT count(*) AS n FROM raw.contacts WHERE description = '#moved'"), 2);
    assert.equal(await n('SELECT count(*) AS n FROM raw.events'), 312);
    assert.equal(await n("SELECT count(*) AS n FROM raw.events WHERE type = 'tag' AND target_type = 'tag' AND target_id LIKE 'tag_%'"), 62);
    // Messages: 100 conversations, a second page of the long thread and one
    // request asked again after the 429 on the first sync; on the second,
    // only the 7 conversations changed since and the newest one of the last
    // sync (changed at its last message, which is where the read starts).
    const messagePages = requests.filter((r) => /^\/conversations\/cnv_\d+\/messages$/.test(r.path));
    assert.equal(messagePages.length, 110);
    assert.ok(messagePages.every((r) => r.query.get('sort_order') === 'asc' && r.query.get('limit') === '100'));
    assert.ok(messagePages.some((r) => r.query.get('page_token')), 'the next link was followed');
    const events = requests.filter((r) => r.path === '/events');
    assert.ok(events.every((r) => r.query.get('limit') === '15' && r.query.get('sort_order') === 'asc'));
    assert.equal(events[0].query.get('q[after]'), null);
    assert.match(events[events.length - 1].query.get('q[after]'), /^\d{10}$/);
    const contacts = requests.filter((r) => r.path === '/contacts');
    assert.equal(contacts[0].query.get('q[updated_after]'), null);
    assert.match(contacts[contacts.length - 1].query.get('q[updated_after]'), /^\d{10}$/);
  },
});
