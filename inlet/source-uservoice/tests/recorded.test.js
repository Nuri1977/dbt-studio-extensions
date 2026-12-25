'use strict';
// End to end against recorded UserVoice answers (tests/recorded/uservoiceApi.js,
// sample data written by hand in the shape of UserVoice's API reference, not
// captured from a real site): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then a new
// suggestion and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createUservoiceApi, ORIGIN } = require('./recorded/uservoiceApi');
const connector = require('../main');

const api = createUservoiceApi();

runRecordedApiSuite({
  name: 'UserVoice',
  type: 'source-uservoice',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { subdomain: ' acme.uservoice.com ', api_token: ` ${api.token} ` },
  badConfig: { subdomain: 'acme', api_token: 'wrong' },
  badMessage: /UserVoice refused the API token \(Invalid access token\)/,
  streams: ['suggestions', 'comments', 'users', 'forums', 'categories', 'labels', 'statuses'],
  first: { suggestions: 140, comments: 50, users: 30, forums: 1, categories: 1, labels: 1, statuses: 2 },
  // Suggestions, comments and users changed after an hour before the last one
  // read (the last one of each again, and the new suggestion); the rest whole.
  second: { suggestions: 2, comments: 1, users: 1, forums: 1, categories: 1, labels: 1, statuses: 2 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/api/v2/admin/suggestions' && r.query.get('cursor') === '100'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.suggestions'), 141);
    const [s] = await warehouse('SELECT status_id::INTEGER AS s, category_id AS c, labels AS l FROM raw.suggestions WHERE id = 7010');
    assert.deepEqual({ ...s, l: JSON.parse(s.l) }, { s: 31, c: null, l: [21] });
  },
});
