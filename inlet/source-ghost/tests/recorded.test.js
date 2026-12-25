'use strict';
// End to end against recorded Ghost responses (tests/recorded/ghostApi.js,
// sample data written by hand in the shape of Ghost's Content API reference,
// not captured from a real site): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// new data and a second sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createGhostApi, ORIGIN } = require('./recorded/ghostApi');
const connector = require('../main');

const api = createGhostApi();

runRecordedApiSuite({
  name: 'Ghost',
  type: 'source-ghost',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { site_url: `${ORIGIN}/ghost/`, content_api_key: ` ${api.key} ` },
  badConfig: { site_url: ORIGIN, content_api_key: '00000000000000000000000000' },
  badMessage: /Ghost \(news\.example\.com\) refused the Content API key \(Unknown Content API Key\)/,
  streams: ['posts', 'pages', 'tags', 'authors', 'tiers'],
  first: { posts: 260, pages: 6, tags: 15, authors: 4, tiers: 3 },
  second: { posts: 4, pages: 1, tags: 15, authors: 4, tiers: 3 },
  after: async ({ n, warehouse, requests }) => {
    const [p] = await warehouse("SELECT title, visibility, reading_time AS r, primary_author_id AS a, primary_tag_id AS t, tags->>'$[1]' AS t2, strftime(updated_at, '%Y-%m-%d %H:%M') AS u FROM raw.posts WHERE slug = 'p-10'");
    assert.deepEqual(p, { title: 'Story 10', visibility: 'members', r: 4n, a: 'a2', t: 't10', t2: 'tag-11', u: '2025-01-01 20:01' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.posts WHERE title = 'Story 3, corrected'"), 1);
    assert.equal(await n("SELECT count(*) AS n FROM raw.tiers WHERE monthly_price = 1000 AND currency = 'EUR'"), 1);
    assert.equal(await n("SELECT count(*) AS n FROM raw.tags WHERE visibility = 'internal'"), 1);
    const posts = requests.filter((r) => r.path === '/ghost/api/content/posts/');
    assert.ok(posts.some((r) => r.query.get('page') === '3'), 'reads every page');
  },
});
