'use strict';
// End to end against recorded Chatwoot responses (tests/recorded/chatwootApi.js,
// sample data written by hand in the shape of Chatwoot's Application API
// reference, not captured from a real account): check, discover, a first sync
// of every stream into a DuckDB warehouse (with one rate limit answer on the
// way), then a new contact and conversation and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createChatwootApi, ORIGIN } = require('./recorded/chatwootApi');
const connector = require('../main');

const api = createChatwootApi();

runRecordedApiSuite({
  name: 'Chatwoot',
  type: 'source-chatwoot',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  // A self-hosted server, typed with a slash at the end.
  config: { api_token: ` ${api.token} `, account_id: '7', base_url: 'https://chat.example.org/' },
  badConfig: { api_token: 'wrong', account_id: '7', base_url: 'https://chat.example.org' },
  badMessage: /Chatwoot refused the access token \(You need to sign in/,
  streams: ['agents', 'teams', 'inboxes', 'contacts', 'conversations', 'messages'],
  first: { agents: 3, teams: 2, inboxes: 2, contacts: 40, conversations: 60, messages: 163 },
  // No changed-since filter, so every stream is read whole again.
  second: { agents: 3, teams: 2, inboxes: 2, contacts: 41, conversations: 61, messages: 165 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/api/v1/accounts/7/conversations/500/messages' && r.query.get('before')));
    assert.equal(await n('SELECT count(*) AS n FROM raw.messages WHERE conversation_id = 500'), 45);
    const [c] = await warehouse('SELECT contact_id::INTEGER AS c, assignee_id AS a, labels AS l FROM raw.conversations WHERE id = 505');
    assert.equal(c.c, 105);
    assert.equal(Number(c.a), 2);
    assert.deepEqual(JSON.parse(c.l), ['refund']);
  },
});
