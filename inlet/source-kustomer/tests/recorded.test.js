'use strict';
// End to end against recorded Kustomer REST API responses
// (tests/recorded/kustomerApi.js, written by hand from Kustomer's API
// reference, not captured from a real account): check, discover, a first
// sync of every stream into a DuckDB warehouse (with one rate limit answer
// on the way), then new and changed data and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createKustomerApi, ORIGIN } = require('./recorded/kustomerApi');
const connector = require('../main');

const api = createKustomerApi();
const config = { organization: ` https://${api.org}.kustomerapp.com `, api_key: ` ${api.apiKey} `, start_date: '2025-01-01', window_days: 30, lookback_minutes: 10 };

runRecordedApiSuite({
  name: 'Kustomer',
  type: 'source-kustomer',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong-key-for-tests' },
  badMessage: /Kustomer refused the API key \(Unauthorized\)\. Copy it again/,
  streams: ['customers', 'conversations', 'messages', 'notes', 'companies', 'users', 'teams', 'queues', 'klasses'],
  // Customers, conversations and messages changed since the start date (40,
  // 25 and 50 are older), in 30-day windows; the rest whole.
  first: { customers: 1300, conversations: 900, messages: 1800, notes: 230, companies: 120, users: 14, teams: 4, queues: 5, klasses: 3 },
  // In each incremental stream, the newest record of the last sync again
  // (within the 10 minutes read again), and the new and changed ones: a new
  // customer and one renamed; a new conversation and one closed; three new
  // messages. The rest are read whole (a new note and a new user).
  second: { customers: 3, conversations: 3, messages: 4, notes: 231, companies: 120, users: 15, teams: 4, queues: 5, klasses: 3 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.customers'), 1301);
    assert.equal(await n("SELECT count(*) AS n FROM raw.customers WHERE updated_at < TIMESTAMPTZ '2025-01-01 00:00:00+00'"), 0, 'nothing changed before the start date');
    const [c] = await warehouse("SELECT name, email, phone, typeof(updated_at) AS ty, custom->>'tierStr' AS tier, open_conversations::INTEGER AS open, json_array_length(emails)::INTEGER AS emails FROM raw.customers WHERE id = 'c0c000000000000000000007'");
    assert.deepEqual(c, { name: 'Customer 7', email: 'customer7@example.com', phone: '+15550000007', ty: 'TIMESTAMP WITH TIME ZONE', tier: 'silver', open: 1, emails: 1 });
    assert.equal((await warehouse("SELECT name FROM raw.customers WHERE id = 'c0c00000000000000000000a'"))[0].name, 'Customer 10 (renamed)');
    assert.equal(await n("SELECT count(*) AS n FROM raw.customers WHERE company_id IS NOT NULL"), 326);
    assert.equal(await n('SELECT count(*) AS n FROM raw.conversations'), 901);
    const [v] = await warehouse("SELECT status, customer_id, priority::INTEGER AS priority, queue_id, json_array_length(assigned_teams)::INTEGER AS teams, ended_at IS NOT NULL AS ended FROM raw.conversations WHERE id = 'c0a00000000000000000001e'");
    assert.deepEqual(v, { status: 'done', customer_id: 'c0c00000000000000000001e', priority: 1, queue_id: '9e0e00000000000000000000', teams: 1, ended: true });
    assert.equal(await n('SELECT count(*) AS n FROM raw.messages'), 1803);
    const [m] = await warehouse("SELECT channel, direction, auto, conversation_id, created_by FROM raw.messages WHERE id = 'e0e000000000000000000003'");
    assert.deepEqual(m, { channel: 'email', direction: 'out', auto: false, conversation_id: 'c0a000000000000000000001', created_by: 'a5e000000000000000000003' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.users WHERE user_type = 'machine'"), 1);
    assert.equal((await warehouse("SELECT json_array_length(members)::INTEGER AS n FROM raw.teams WHERE name = 'support'"))[0].n, 4);
    // Requests: the API key as a bearer token; customers by updatedAt
    // windows, oldest first; conversations and messages by search windows,
    // paged with page and pageSize; whole lists by links.next.
    assert.deepEqual(requests.filter((r) => r.headers.authorization !== `Bearer ${api.apiKey}`).map((r) => r.headers.authorization), ['Bearer wrong-key-for-tests']);
    const customers = requests.filter((r) => r.path === '/v1/customers');
    assert.ok(customers.every((r) => r.query.get('sort') === 'updatedAt' && r.query.get('pageSize') === '500'));
    assert.deepEqual(JSON.parse(customers[0].query.get('filter')), { updatedAt: { gte: '2025-01-01T00:00:00.000Z', lt: '2025-01-31T00:00:00.000Z' } });
    assert.deepEqual(customers.slice(0, 3).map((r) => r.query.get('page')), ['1', '2', '1'], 'the first window has two pages');
    const resumed = customers.find((r, i) => i > 0 && JSON.parse(r.query.get('filter')).updatedAt.gte === '2025-02-24T02:57:00.000Z');
    assert.ok(resumed, 'the incremental sync starts 10 minutes before the saved cursor');
    const searches = requests.filter((r) => r.path === '/v1/customers/search');
    assert.ok(searches.every((r) => r.method === 'POST' && r.query.get('pageSize') === '500' && ['conversation', 'message'].includes(r.body.queryContext)));
    const conv = searches.find((r) => r.body.queryContext === 'conversation');
    assert.deepEqual(conv.body.and, [{ conversation_updated_at: { gte: '2025-01-01T00:00:00.000Z' } }, { conversation_updated_at: { lt: '2025-01-31T00:00:00.000Z' } }]);
    assert.ok(searches.some((r) => r.body.queryContext === 'message' && r.query.get('page') === '3'), 'messages were paged');
    const notes = requests.filter((r) => r.path === '/v1/notes');
    assert.deepEqual(notes.slice(0, 3).map((r) => r.query.get('page') || '1'), ['1', '2', '3'], 'notes follow links.next');
  },
});
