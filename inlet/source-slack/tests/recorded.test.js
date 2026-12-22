'use strict';
// End to end against recorded Slack responses (tests/recorded/slackApi.js):
// check, discover, a first sync of every stream into a DuckDB warehouse (with
// one rate limit answer on the way), then new messages and an incremental
// sync. Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createSlackApi } = require('./recorded/slackApi');
const connector = require('../main');

const api = createSlackApi();
const config = { bot_token: api.token, start_date: '2025-01-01' };

runRecordedApiSuite({
  name: 'Slack',
  type: 'source-slack',
  connector,
  api: { origins: { 'https://slack.com': api.handler }, advance: api.advance },
  config,
  badConfig: { bot_token: 'wrong' },
  badMessage: /Slack refused the token: invalid_auth/,
  streams: ['users', 'channels', 'channel_members', 'messages'],
  // Channels: the six public ones (archived included, private left out);
  // members: 10..14 of the five channels that are not archived; messages:
  // only the three public channels the app is in, 450 + 120 + 30.
  first: { users: 230, channels: 6, channel_members: 60, messages: 600 },
  // 7 new messages, and the newest message of the last sync again (oldest is
  // inclusive); one new user.
  second: { users: 231, channels: 6, channel_members: 60, messages: 8 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.messages'), 607);
    assert.equal(await n("SELECT count(*) AS n FROM raw.messages WHERE channel_id = 'C0100000001'"), 455);
    const [m] = await warehouse("SELECT user, text, reply_count::INTEGER AS reply_count, thread_ts IS NOT NULL AS thread, sent_at::VARCHAR AS sent, json_extract_string(reactions, '$[0].name') AS reaction FROM raw.messages WHERE channel_id = 'C0100000002' AND text = 'Message 50 in data'");
    assert.deepEqual(m, { user: 'U0000001010', text: 'Message 50 in data', reply_count: 3, thread: true, sent: '2025-01-03 09:00:00+00', reaction: null });
    assert.equal(await n("SELECT count(*) AS n FROM raw.messages WHERE subtype = 'bot_message' AND bot_id IS NOT NULL"), 5);
    assert.equal(await n("SELECT count(*) AS n FROM raw.users WHERE email IS NULL"), 3);
    assert.ok(requests.some((r) => r.path === '/api/conversations.history' && r.query.get('cursor')), 'next_cursor was followed');
    assert.ok(!requests.some((r) => r.path === '/api/conversations.history' && r.query.get('channel') === 'C0100000004'), 'channels the app is not in are not read');
    assert.ok(!requests.some((r) => r.path === '/api/conversations.list' && r.query.get('types').includes('private')), 'private channels only when asked');
  },
});
