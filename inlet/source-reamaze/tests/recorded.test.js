'use strict';
// End to end against recorded Re:amaze responses (tests/recorded/reamazeApi.js,
// sample data written by hand in the shape of Re:amaze's API v1 reference, not
// captured from a real brand): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then a new
// conversation and contact and a second, incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createReamazeApi, ORIGIN } = require('./recorded/reamazeApi');
const connector = require('../main');

const api = createReamazeApi();

runRecordedApiSuite({
  name: 'Re:amaze',
  type: 'source-reamaze',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  // The brand pasted as its whole address.
  config: { brand: 'https://Acme.reamaze.com', email: api.email, api_token: ` ${api.token} ` },
  badConfig: { brand: 'acme', email: api.email, api_token: 'wrong' },
  badMessage: /Re:amaze refused the email and token \(Invalid credentials\)/,
  streams: ['conversations', 'messages', 'contacts', 'staff', 'channels'],
  first: { conversations: 45, messages: 90, contacts: 35, staff: 2, channels: 2 },
  // Conversations and messages from an hour before the last one read; the rest whole.
  second: { conversations: 3, messages: 5, contacts: 36, staff: 2, channels: 2 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/api/v1/messages' && r.query.get('page') === '3'));
    assert.equal(await n("SELECT count(*) AS n FROM raw.messages WHERE conversation_slug = 'question-45'"), 2);
    const [c] = await warehouse("SELECT category_slug AS s, channel::INTEGER AS ch, assignee_email AS a FROM raw.conversations WHERE slug = 'question-4'");
    assert.deepEqual(c, { s: 'support', ch: 6, a: null });
  },
});
