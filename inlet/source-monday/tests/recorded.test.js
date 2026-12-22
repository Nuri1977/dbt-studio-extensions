'use strict';
// End to end against recorded monday.com responses
// (tests/recorded/mondayApi.js): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one complexity answer on the way),
// then new and changed items and a second sync. monday.com has no reliable
// "changed since" filter for items, so every stream is a full refresh. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createMondayApi } = require('./recorded/mondayApi');
const connector = require('../main');

const api = createMondayApi();
const config = { api_token: api.token };

runRecordedApiSuite({
  name: 'monday.com',
  type: 'source-monday',
  connector,
  api: { origins: { 'https://api.monday.com': api.handler }, advance: api.advance },
  config,
  badConfig: { api_token: 'wrong' },
  badMessage: /monday\.com refused the API token: Unauthorized/,
  streams: ['workspaces', 'users', 'boards', 'columns', 'groups', 'items', 'updates'],
  // Active boards only (the document left out): Roadmap and Leads; items
  // 1200 (three pages of 500) + 300.
  first: { workspaces: 2, users: 25, boards: 2, columns: 8, groups: 6, items: 1500, updates: 230 },
  second: { workspaces: 2, users: 25, boards: 2, columns: 8, groups: 6, items: 1504, updates: 233 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.items'), 1504);
    const [i] = await warehouse("SELECT name, group_title, json_extract_string(column_values, '$[0].text') AS status FROM raw.items WHERE id = '7000100010'");
    assert.deepEqual(i, { name: 'Item 10 on Leads (renamed)', group_title: 'In progress', status: 'Done' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.columns WHERE type = 'status' AND json_extract_string(settings, '$.labels.2') = 'Stuck'"), 2);
    assert.ok(requests.some((r) => /next_items_page/.test(r.body.query)), 'next_items_page was followed');
    assert.ok(requests.every((r) => r.headers['api-version'] === '2026-10'), 'every request names the API version');
  },
});
