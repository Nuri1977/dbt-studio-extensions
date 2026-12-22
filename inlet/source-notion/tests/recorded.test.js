'use strict';
// End to end against recorded Notion responses (tests/recorded/notionApi.js):
// check, discover, a first sync of users, pages and data sources into a
// DuckDB warehouse (with one rate limit answer on the way), then edited and
// new pages and a renamed data source, and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createNotionApi } = require('./recorded/notionApi');
const connector = require('../main');

const api = createNotionApi();
const config = { access_token: api.secret };

runRecordedApiSuite({
  name: 'Notion',
  type: 'source-notion',
  connector,
  api: { origins: { 'https://api.notion.com': api.handler }, advance: api.advance },
  config,
  badConfig: { access_token: 'ntn_wrong' },
  badMessage: /Notion refused the integration secret: API token is invalid\.$/,
  streams: ['users', 'pages', 'data_sources'],
  first: { users: 40, pages: 450, data_sources: 12 },
  // Pages: 6 edited and 3 new, and the newest of the last sync again; data
  // sources: the renamed one, and the newest of the last sync again.
  second: { users: 40, pages: 10, data_sources: 2 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.pages'), 453);
    assert.equal(await n("SELECT count(*) AS n FROM raw.pages WHERE parent_type = 'data_source_id'"), 302);
    const [p] = await warehouse("SELECT title, json_extract_string(properties, '$.Status.status.name') AS status, parent_id, typeof(last_edited_time) AS ty FROM raw.pages WHERE title = 'Task 100'");
    assert.deepEqual(p, { title: 'Task 100', status: 'Done', parent_id: 'd50005-0000-4000-8000-000000000000'.slice(0, 36), ty: 'TIMESTAMP WITH TIME ZONE' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.pages WHERE title LIKE 'Note %'"), 151);
    assert.equal(await n("SELECT count(*) AS n FROM raw.data_sources WHERE name = 'Customers (renamed)'"), 1);
    assert.equal(await n("SELECT count(*) AS n FROM raw.users WHERE type = 'person' AND email LIKE '%@example.com'"), 35);
    const searches = requests.filter((r) => r.path === '/v1/search');
    assert.ok(searches.some((r) => typeof r.body.start_cursor === 'string'), 'search pages were followed');
    assert.ok(searches.every((r) => r.body.sort.timestamp === 'last_edited_time'));
  },
});
