'use strict';
// End to end against recorded YouTrack responses (tests/recorded/youtrackApi.js,
// sample data written by hand in the shape of YouTrack's API reference, not
// captured from a real instance): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a new issue and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createYoutrackApi, ORIGIN } = require('./recorded/youtrackApi');
const connector = require('../main');

const DAY = 86400000;
const api = createYoutrackApi();
const day = (t) => new Date(t).toISOString().slice(0, 10);
const config = { instance_url: 'https://acme.youtrack.cloud/', token: ` ${api.token} `, start_date: day(Date.now() - 100 * DAY) };

runRecordedApiSuite({
  name: 'YouTrack',
  type: 'source-youtrack',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, token: 'perm:wrong' },
  badMessage: /YouTrack \(acme\.youtrack\.cloud\) refused the token \(Invalid token\)/,
  streams: ['issues', 'projects', 'users', 'work_items', 'tags'],
  first: { issues: 210, projects: 2, users: 4, work_items: 130, tags: 2 },
  // Updated since the day before the newest one read, and the new one.
  second: { issues: 4, projects: 2, users: 4, work_items: 130, tags: 2 },
  after: async ({ n, warehouse, requests }) => {
    const i = requests.filter((r) => r.path === '/api/issues');
    assert.equal(i[0].query.get('query'), `updated: ${config.start_date} .. Today sort by: updated asc`);
    assert.ok(i.some((r) => r.query.get('$skip') === '200'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.issues'), 211);
    const [r] = await warehouse("SELECT id_readable AS i, project_short_name AS p, tags::VARCHAR AS t, custom_fields->0->'value'->>'name' AS pr FROM raw.issues WHERE id = '2-5'");
    assert.deepEqual(r, { i: 'APP-6', p: 'APP', t: '["ui"]', pr: 'Major' });
  },
});
