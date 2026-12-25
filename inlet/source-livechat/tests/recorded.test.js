'use strict';
// End to end against recorded LiveChat responses (tests/recorded/livechatApi.js,
// sample data written by hand in the shape of LiveChat's v3.5 API references,
// not captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// two new chat threads and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createLiveChatApi, ORIGIN } = require('./recorded/livechatApi');
const connector = require('../main');

const api = createLiveChatApi();

runRecordedApiSuite({
  name: 'LiveChat',
  type: 'source-livechat',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { account_id: api.account, token: ` ${api.token} ` },
  badConfig: { account_id: api.account, token: 'wrong' },
  badMessage: /LiveChat refused the token \(Invalid access token\)/,
  streams: ['agents', 'groups', 'customers', 'archives'],
  first: { agents: 2, groups: 2, customers: 130, archives: 220 },
  // The last thread again (an hour of lookback) and the two new ones.
  second: { agents: 2, groups: 2, customers: 130, archives: 3 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/v3.5/agent/action/list_archives' && r.body.page_id && Object.keys(r.body).length === 1));
    assert.equal(await n('SELECT count(*) AS n FROM raw.archives'), 222);
    const [t] = await warehouse("SELECT id, customer_id AS c, tags AS g, events AS e FROM raw.archives WHERE thread_id = 'TH8'");
    assert.equal(t.id, 'CHAT8');
    assert.equal(t.c, 'cust-0008');
    assert.deepEqual(JSON.parse(t.g), ['sales']);
    assert.equal(JSON.parse(t.e)[0].text, 'Hello 8');
    const [c] = await warehouse("SELECT chats_count::INTEGER AS n FROM raw.customers WHERE id = 'cust-0004'");
    assert.equal(c.n, 2);
  },
});
