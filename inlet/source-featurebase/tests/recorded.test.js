'use strict';
// End to end against recorded Featurebase answers (tests/recorded/featurebaseApi.js,
// sample data written by hand in the shape of Featurebase's API reference, not
// captured from a real organization): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a new post and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createFeaturebaseApi, ORIGIN } = require('./recorded/featurebaseApi');
const connector = require('../main');

const api = createFeaturebaseApi();

runRecordedApiSuite({
  name: 'Featurebase',
  type: 'source-featurebase',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_key: ` ${api.key} ` },
  badConfig: { api_key: 'wrong' },
  badMessage: /Featurebase refused the API key \(Invalid API key\)/,
  streams: ['posts', 'changelogs', 'boards'],
  first: { posts: 230, changelogs: 3, boards: 2 },
  // No changed-since filter, so every stream is read whole again.
  second: { posts: 231, changelogs: 3, boards: 2 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/v2/posts' && r.query.get('page') === '3'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.posts'), 231);
    const [p] = await warehouse("SELECT board AS b, status_type AS s, tags AS t FROM raw.posts WHERE id = 'p1005'");
    assert.deepEqual({ ...p, t: JSON.parse(p.t) }, { b: 'Bugs', s: 'completed', t: [] });
  },
});
