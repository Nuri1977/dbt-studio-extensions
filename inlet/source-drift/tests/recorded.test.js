'use strict';
// End to end against recorded Drift REST API responses
// (tests/recorded/driftApi.js, written by hand from Drift's API reference,
// not captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then new and changed conversations and messages and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createDriftApi, ORIGIN } = require('./recorded/driftApi');
const connector = require('../main');

const api = createDriftApi();
const config = { access_token: ` ${api.token} `, start_date: '2025-01-01', meeting_days_ahead: 90 };

runRecordedApiSuite({
  name: 'Drift',
  type: 'source-drift',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, access_token: 'wrong' },
  badMessage: /Drift refused the access token or it may not read users \(Missing proper authorization\)/,
  streams: ['conversations', 'messages', 'contacts', 'accounts', 'users', 'teams', 'playbooks', 'meetings'],
  // Conversations updated since the start date (28 of the 260 were last
  // updated in 2024; two older ones were reopened in February 2025), their
  // messages made since then (one 57-message conversation every 40, so
  // some take two pages; the reopened ones only their new message), their
  // 119 contacts (one more is gone and answers 404), and the rest whole.
  first: { conversations: 232, messages: 1015, contacts: 119, accounts: 150, users: 12, teams: 3, playbooks: 6, meetings: 132 },
  // The newest conversation again (the cursor is inclusive), three new
  // ones, one with a new message and one closed; the newest message again
  // and the 10 new ones; the contacts of those six conversations (one new).
  // Accounts, users, teams, playbooks and meetings are read whole.
  second: { conversations: 6, messages: 11, contacts: 6, accounts: 151, users: 13, teams: 3, playbooks: 6, meetings: 133 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.conversations'), 235);
    assert.equal(await n("SELECT count(*) AS n FROM raw.conversations WHERE updated_at < TIMESTAMPTZ '2025-01-01 00:00:00+00'"), 0, 'nothing updated before the start date');
    const [c] = await warehouse('SELECT status, contact_id::BIGINT AS contact_id, inbox_id::INTEGER AS inbox_id, typeof(updated_at) AS ty, updated_at = TIMESTAMPTZ \'2025-02-10 00:00:00+00\' AS reopened FROM raw.conversations WHERE id = 7000020');
    assert.deepEqual(c, { status: 'open', contact_id: 900020n, inbox_id: 62491, ty: 'TIMESTAMP WITH TIME ZONE', reopened: true });
    assert.equal((await warehouse('SELECT status FROM raw.conversations WHERE id = 7000101'))[0].status, 'closed');
    assert.equal(await n('SELECT count(*) AS n FROM raw.messages'), 1025);
    assert.equal(await n('SELECT count(*) AS n FROM raw.messages WHERE conversation_id = 7000020'), 1, 'only the message made after the start date');
    assert.equal(await n('SELECT count(*) AS n FROM raw.messages WHERE conversation_id = 7000047'), 57, 'both pages of a long conversation');
    const [m] = await warehouse('SELECT type, author_type, author_id::INTEGER AS author_id, author_bot, body FROM raw.messages WHERE id = 700010098');
    assert.deepEqual(m, { type: 'chat', author_type: 'user', author_id: 5001, author_bot: true, body: 'Thanks for asking (1)' });
    assert.equal((await warehouse("SELECT context->>'ip' AS ip FROM raw.messages WHERE id = 700004700"))[0].ip, '192.0.2.10');
    assert.equal(await n('SELECT count(*) AS n FROM raw.contacts'), 120);
    const [p] = await warehouse("SELECT email, phone, external_id, attributes->>'company_size' AS size, json_array_length(tags)::INTEGER AS tags FROM raw.contacts WHERE id = 900000");
    assert.deepEqual(p, { email: 'visitor0@example.com', phone: '+12065550000', external_id: 'crm-0', size: '51-200', tags: 1 });
    assert.equal(await n('SELECT count(*) AS n FROM raw.contacts WHERE id = 900119'), 0, 'a contact that is gone is skipped');
    assert.equal(await n("SELECT count(*) AS n FROM raw.contacts WHERE id = 900500 AND email = 'visitor500@example.com'"), 1);
    const [a] = await warehouse("SELECT name, owner_id::INTEGER AS owner_id, targeted, custom_properties->0->>'value' AS tier FROM raw.accounts WHERE account_id = '1000_company0.example.com'");
    assert.deepEqual(a, { name: 'Company 0', owner_id: 5000, targeted: true, tier: 'Gold' });
    assert.equal((await warehouse("SELECT json_array_length(members)::INTEGER AS n FROM raw.teams WHERE name = 'Sales'"))[0].n, 4);
    assert.equal((await warehouse("SELECT report_type FROM raw.playbooks WHERE id = 301"))[0].report_type, 'BOOK_MORE_MEETINGS');
    const [mt] = await warehouse("SELECT meeting_notes, booked_by::INTEGER AS booked_by, slot_end - slot_start AS len FROM raw.meetings WHERE slug = 'mtg0000'");
    assert.deepEqual([mt.meeting_notes, mt.booked_by], ['Wants a demo', 5000]);
    // Requests: the token trimmed, as a Bearer token; conversations 50 a
    // page with Drift's next cursor, stopping at the page that reaches back
    // past the start; messages paged; accounts by index; meetings by window.
    const bearer = `Bearer ${api.token}`;
    assert.deepEqual(requests.filter((r) => r.headers.authorization !== bearer).map((r) => r.headers.authorization), ['Bearer wrong']);
    const lists = requests.filter((r) => r.path === '/conversations/list');
    assert.ok(lists.every((r) => r.query.get('limit') === '50'));
    assert.deepEqual(lists.slice(0, 5).map((r) => r.query.get('next')), [null, '50', '100', '150', '200'], 'the first sync stops at the fifth page');
    assert.equal(lists.length, 3 * 5 + 3 * 1, 'conversations, messages and contacts each read the list; the incremental sync needs one page');
    assert.ok(requests.some((r) => r.path === '/conversations/7000047/messages' && r.query.get('next') === '50'), 'messages were paged');
    assert.ok(requests.some((r) => r.path === '/contacts/900119'), 'the gone contact was asked for');
    assert.deepEqual(requests.filter((r) => r.path === '/accounts').slice(0, 3).map((r) => `${r.query.get('index')}/${r.query.get('size')}`), ['0/65', '65/65', '130/65']);
    const windows = requests.filter((r) => r.path === '/users/meetings/org');
    assert.equal(windows.length, 2 * 18, '120 days in 7-day windows, on each sync');
    assert.ok(windows.every((r) => /^\d{13}$/.test(r.query.get('min_start_time')) && /^\d{13}$/.test(r.query.get('max_start_time')) && r.query.get('limit') === '1000'));
  },
});
