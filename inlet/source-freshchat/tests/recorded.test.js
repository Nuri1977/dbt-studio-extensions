'use strict';
// End to end against recorded Freshchat responses
// (tests/recorded/freshchatApi.js, sample data written by hand in the shape of
// Freshchat's API v2 reference, not captured from a real account): check,
// discover, a first sync of every stream into a DuckDB warehouse (with one rate
// limit answer on the way), then a new user with a conversation and a second,
// incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createFreshchatApi, ORIGIN } = require('./recorded/freshchatApi');
const connector = require('../main');

const api = createFreshchatApi();

runRecordedApiSuite({
  name: 'Freshchat',
  type: 'source-freshchat',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  // The address pasted as a link.
  config: { domain: 'https://Acme.freshchat.com/', api_key: ` ${api.key} ` },
  badConfig: { domain: 'acme.freshchat.com', api_key: 'wrong' },
  badMessage: /Freshchat refused the API key \(Unauthorized: invalid token\)/,
  streams: ['agents', 'groups', 'channels', 'users', 'conversations', 'messages'],
  first: { agents: 3, groups: 2, channels: 2, users: 120, conversations: 120, messages: 298 },
  // Users are read from the last one read; conversations and messages are read
  // for every user from the start date again.
  second: { agents: 3, groups: 2, channels: 2, users: 2, conversations: 121, messages: 300 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/v2/conversations/conv-0/messages' && r.query.get('page') === '2'));
    assert.equal(await n("SELECT count(*) AS n FROM raw.messages WHERE conversation_id = 'conv-0'"), 60);
    const [c] = await warehouse("SELECT user_id AS u, assigned_agent_id AS a FROM raw.conversations WHERE id = 'conv-3'");
    assert.deepEqual(c, { u: 'user-0003', a: null });
  },
});
