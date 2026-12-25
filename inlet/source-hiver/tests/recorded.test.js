'use strict';
// End to end against recorded Hiver responses (tests/recorded/hiverApi.js,
// sample data written by hand in the shape of Hiver's API reference, not
// captured from a real account): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then a new
// conversation and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createHiverApi, ORIGIN } = require('./recorded/hiverApi');
const connector = require('../main');

const api = createHiverApi();

runRecordedApiSuite({
  name: 'Hiver',
  type: 'source-hiver',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_key: ` ${api.key} ` },
  badConfig: { api_key: 'wrong' },
  badMessage: /Hiver refused the API key \(Invalid or expired API key\)/,
  streams: ['inboxes', 'inbox_users', 'tags', 'conversations'],
  first: { inboxes: 2, inbox_users: 6, tags: 4, conversations: 155 },
  // Hiver has no changed-since filter, so every stream is read whole again.
  second: { inboxes: 2, inbox_users: 6, tags: 4, conversations: 156 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/v1/inboxes/101/conversations' && r.query.get('next_page')));
    assert.equal(await n("SELECT count(*) AS n FROM raw.conversations WHERE inbox_id = '101'"), 150);
    const [c] = await warehouse("SELECT assignee_email AS a, status AS s FROM raw.conversations WHERE id = '102-c3'");
    assert.deepEqual(c, { a: 'agent1@help.example', s: 'open' });
    const [i] = await warehouse("SELECT source_user_email AS e FROM raw.inboxes WHERE id = '101'");
    assert.equal(i.e, 'owner@acme.example');
  },
});
