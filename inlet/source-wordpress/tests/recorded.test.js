'use strict';
// End to end against recorded WordPress responses
// (tests/recorded/wordpressApi.js, sample data written by hand in the shape of
// the WordPress REST API handbook, not captured from a real site): check,
// discover, a first sync of every stream into a DuckDB warehouse (with one
// rate limit answer on the way), then new data and a second sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createWordPressApi, ORIGIN } = require('./recorded/wordpressApi');
const connector = require('../main');

const api = createWordPressApi();

runRecordedApiSuite({
  name: 'WordPress',
  type: 'source-wordpress',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { site_url: `${ORIGIN}/wp-admin/`, username: ` ${api.user} `, application_password: api.password },
  badConfig: { site_url: ORIGIN, username: api.user, application_password: 'nope' },
  badMessage: /WordPress \(blog\.example\.com\) refused the sign-in \(The provided password is an invalid application password\.\)/,
  streams: ['posts', 'pages', 'comments', 'categories', 'tags', 'users', 'media'],
  first: { posts: 230, pages: 12, comments: 120, categories: 8, tags: 25, users: 3, media: 40 },
  second: { posts: 5, pages: 1, comments: 121, categories: 8, tags: 25, users: 3, media: 40 },
  after: async ({ n, warehouse, requests }) => {
    const [p] = await warehouse("SELECT slug, status, title, author, sticky, categories->>'$[0]' AS c, strftime(created_at, '%Y-%m-%d %H:%M') AS made, strftime(modified_at, '%Y-%m-%d %H:%M') AS changed FROM raw.posts WHERE id = 1007");
    assert.deepEqual(p, { slug: 'post-7', status: 'publish', title: 'Post 7', author: 2n, sticky: true, c: '8', made: '2025-01-01 07:00', changed: '2025-01-01 07:10' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.posts WHERE status = 'draft'"), 24);
    assert.equal(await n("SELECT count(*) AS n FROM raw.posts WHERE title = 'Post 5, edited'"), 1);
    assert.equal(await n('SELECT count(*) AS n FROM raw.posts'), 233);
    assert.equal(await n("SELECT count(*) AS n FROM raw.media WHERE mime_type = 'image/jpeg' AND alt_text = 'Alt 3'"), 1);
    assert.equal(await n('SELECT count(*) AS n FROM raw.posts WHERE featured_media = 9004 AND comment_status = \'open\''), 1);
    const posts = requests.filter((r) => r.path === '/wp-json/wp/v2/posts');
    assert.ok(posts.some((r) => r.query.get('page') === '3'), 'follows the Link header');
  },
});
