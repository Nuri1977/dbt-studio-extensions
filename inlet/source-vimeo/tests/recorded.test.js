'use strict';
// End to end against recorded Vimeo responses (tests/recorded/vimeoApi.js,
// sample data written by hand in the shape of Vimeo's API reference, not
// captured from a real account): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then new
// data and a second sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createVimeoApi, ORIGIN } = require('./recorded/vimeoApi');
const connector = require('../main');

const api = createVimeoApi();
const config = { access_token: ` ${api.token} ` };

runRecordedApiSuite({
  name: 'Vimeo',
  type: 'source-vimeo',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { access_token: 'wrong' },
  badMessage: /Vimeo refused the access token \(The authentication token is missing a user ID/,
  streams: ['videos', 'folders', 'showcases'],
  first: { videos: 230, folders: 4, showcases: 2 },
  second: { videos: 232, folders: 4, showcases: 3 },
  after: async ({ n, warehouse, requests }) => {
    const [v] = await warehouse("SELECT name, duration::INTEGER AS d, privacy_view AS p, plays::INTEGER AS plays, tags::VARCHAR AS t, folder_uri AS f FROM raw.videos WHERE id = '880005'");
    assert.deepEqual(v, { name: 'Clip 5', d: 35, p: 'unlisted', plays: 35, t: '[]', f: '/users/42/projects/601' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.videos WHERE tags::VARCHAR = '[\"bts\",\"promo\"]'"), 58);
    assert.equal(await n("SELECT count(*) AS n FROM raw.folders WHERE id = '602' AND video_count = 29"), 1);
    assert.ok(requests.every((r) => r.headers.accept === 'application/vnd.vimeo.*+json;version=3.4'));
    assert.deepEqual([...new Set(requests.filter((r) => r.path === '/me/videos').map((r) => r.query.get('page')))], [null, '2', '3'], 'follows paging.next');
  },
});
