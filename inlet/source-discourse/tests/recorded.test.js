'use strict';
// End to end against recorded Discourse responses (tests/recorded/discourseApi.js,
// sample data written by hand in the shape of Discourse's API reference, not
// captured from a real forum): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then a new
// post and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createDiscourseApi, ORIGIN } = require('./recorded/discourseApi');
const connector = require('../main');

const DAY = 86400000;
const api = createDiscourseApi();
const day = (t) => new Date(t).toISOString().slice(0, 10);
const config = { forum_url: 'forum.example.com/latest', api_key: ` ${api.key} `, start_date: day(Date.now() - 60 * DAY) };

runRecordedApiSuite({
  name: 'Discourse',
  type: 'source-discourse',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /Discourse \(forum\.example\.com\) refused the API key for system \(You are not permitted/,
  streams: ['topics', 'posts', 'categories', 'users', 'groups', 'tags'],
  // Posts made on the last 60 days (two a day, and today's); all the rest.
  first: { topics: 70, posts: 121, categories: 3, users: 130, groups: 5, tags: 3 },
  // Posts made in the day up to the newest one read (three), and the new one.
  second: { topics: 70, posts: 4, categories: 3, users: 130, groups: 5, tags: 3 },
  after: async ({ n, warehouse, requests }) => {
    const p = requests.filter((r) => r.path === '/posts.json');
    assert.equal(p[0].query.get('before'), null);
    assert.ok(p.some((r) => r.query.get('before') === '191'));
    assert.ok(!p.some((r) => r.query.get('before') === '41'), 'stops paging once posts are older than the start');
    assert.equal(await n('SELECT count(*) AS n FROM raw.posts'), 122);
    const [r] = await warehouse("SELECT username AS u, topic_id::INTEGER AS t FROM raw.posts WHERE id = 200");
    assert.deepEqual(r, { u: 'member2', t: 61 });
    assert.equal(await n("SELECT count(*) AS n FROM raw.topics WHERE has_accepted_answer"), 18);
  },
});
