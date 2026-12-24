'use strict';
// End to end against recorded Zendesk Sell responses
// (tests/recorded/zendeskSellApi.js, sample data written by hand in the
// shape of Zendesk Sell's API documentation, not captured from a real
// account): check, discover, a first sync of every stream into a DuckDB
// warehouse (with one rate limit answer on the way), then new data and a
// second sync. Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createZendeskSellApi, ORIGIN } = require('./recorded/zendeskSellApi');
const connector = require('../main');

const api = createZendeskSellApi();
const config = { access_token: ` ${api.token} ` };

runRecordedApiSuite({
  name: 'Zendesk Sell',
  type: 'source-zendesk-sell',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { access_token: 'wrong' },
  badMessage: /Zendesk Sell refused the access token \(Invalid or expired token\)/,
  streams: ['contacts', 'leads', 'deals', 'tasks', 'users', 'pipelines', 'stages'],
  // 100 to a page (contacts over three pages, tasks over three).
  first: { contacts: 260, leads: 140, deals: 95, tasks: 210, users: 5, pipelines: 2, stages: 6 },
  // The Sell API has no filter by update time, so every stream is read
  // whole again: one more contact.
  second: { contacts: 261, leads: 140, deals: 95, tasks: 210, users: 5, pipelines: 2, stages: 6 },
  after: async ({ n, warehouse, requests }) => {
    const c = requests.filter((r) => r.path === '/v2/contacts');
    assert.ok(c.every((r) => r.query.get('per_page') === '100' && r.query.get('sort_by') === 'id'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.contacts'), 261);
    const [d] = await warehouse('SELECT stage_id::INTEGER AS stage, value, hot FROM raw.deals WHERE id = 3000');
    assert.deepEqual(d, { stage: 44, value: 1000, hot: true });
    const [d2] = await warehouse('SELECT value FROM raw.deals WHERE id = 3001');
    assert.equal(d2.value, 2000, 'a value sent as text is read as a number');
    const [s] = await warehouse("SELECT category, likelihood::INTEGER AS l FROM raw.stages WHERE name = 'Quote'");
    assert.deepEqual(s, { category: 'in_progress', l: 50 });
  },
});
