'use strict';
// End to end against recorded Circle responses (tests/recorded/circleApi.js,
// sample data written by hand in the shape of Circle's Admin API v2 reference,
// not captured from a real community): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a new member and post and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createCircleApi, ORIGIN } = require('./recorded/circleApi');
const connector = require('../main');

const api = createCircleApi();
const config = { api_token: ` ${api.token} ` };

runRecordedApiSuite({
  name: 'Circle',
  type: 'source-circle',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { api_token: 'wrong' },
  badMessage: /Circle refused the token \(Your account could not be authenticated\.\)/,
  streams: ['community_members', 'spaces', 'posts', 'comments', 'events'],
  first: { community_members: 130, spaces: 3, posts: 40, comments: 80, events: 2 },
  // Circle has no changed-since filter, so every stream is read whole again.
  second: { community_members: 131, spaces: 3, posts: 41, comments: 80, events: 2 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/api/admin/v2/community_members' && r.query.get('page') === '2'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.community_members'), 131);
    const [r] = await warehouse('SELECT post_id::INTEGER AS p, user_email AS e, body_text AS b FROM raw.comments WHERE id = 4041');
    assert.deepEqual(r, { p: 3001, e: 'm41@mail.example', b: '<p>Comment 41</p>' });
    const [e] = await warehouse('SELECT rsvp_count::INTEGER AS r, duration_in_seconds::INTEGER AS d FROM raw.events WHERE id = 6002');
    assert.deepEqual(e, { r: 12, d: 3600 });
  },
});
