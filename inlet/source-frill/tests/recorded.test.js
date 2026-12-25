'use strict';
// End to end against recorded Frill answers (tests/recorded/frillApi.js,
// sample data written by hand in the shape of Frill's API reference, not
// captured from a real workspace): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a new idea and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createFrillApi, ORIGIN } = require('./recorded/frillApi');
const connector = require('../main');

const api = createFrillApi();

runRecordedApiSuite({
  name: 'Frill',
  type: 'source-frill',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_key: ` ${api.key} ` },
  badConfig: { api_key: 'wrong' },
  badMessage: /Frill refused the API key \(Unauthenticated\.\)/,
  streams: ['ideas', 'announcements', 'topics', 'statuses', 'followers'],
  first: { ideas: 150, announcements: 2, topics: 1, statuses: 3, followers: 40 },
  // No changed-since filter, so every stream is read whole again.
  second: { ideas: 151, announcements: 2, topics: 1, statuses: 3, followers: 40 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/v1/ideas' && r.query.get('after') === '100'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.ideas'), 151);
    const [i] = await warehouse("SELECT status_idx AS s, author_idx AS a, vote_count::INTEGER AS v FROM raw.ideas WHERE idx = 'id_20'");
    assert.deepEqual(i, { s: 'st_2', a: 'fl_20', v: 3 });
  },
});
