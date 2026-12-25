'use strict';
// End to end against recorded HelpCrunch responses
// (tests/recorded/helpcrunchApi.js, sample data written by hand in the shape of
// HelpCrunch's REST API v1 reference, not captured from a real organization):
// check, discover, a first sync of every stream into a DuckDB warehouse (with
// one rate limit answer on the way), then a new customer and chat and a second
// sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createHelpcrunchApi, ORIGIN } = require('./recorded/helpcrunchApi');
const connector = require('../main');

const api = createHelpcrunchApi();

runRecordedApiSuite({
  name: 'HelpCrunch',
  type: 'source-helpcrunch',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_key: ` ${api.key} ` },
  badConfig: { api_key: 'wrong' },
  badMessage: /HelpCrunch refused the API key \(Invalid API key\)/,
  streams: ['customers', 'chats', 'messages', 'departments', 'agents'],
  first: { customers: 130, chats: 60, messages: 238, departments: 2, agents: 3 },
  // HelpCrunch has no changed-since filter, so every stream is read whole again.
  second: { customers: 131, chats: 61, messages: 240, departments: 2, agents: 3 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/v1/customers' && r.query.get('offset') === '100'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.messages WHERE chat_id = 7000'), 120);
    const [c] = await warehouse("SELECT agent_id AS a, customer_id::INTEGER AS k, closed_at IS NULL AS open FROM raw.chats WHERE id = 7003");
    assert.deepEqual(c, { a: null, k: 103, open: false });
    const [u] = await warehouse("SELECT tags_data AS t, user_id AS u FROM raw.customers WHERE id = 104");
    assert.equal(JSON.parse(u.t)[0].name, 'vip');
    assert.equal(u.u, null);
  },
});
