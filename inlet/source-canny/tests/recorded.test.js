'use strict';
// End to end against recorded Canny responses (tests/recorded/cannyApi.js,
// sample data written by hand in the shape of Canny's API reference, not
// captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then new and changed data and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createCannyApi, ORIGIN } = require('./recorded/cannyApi');
const connector = require('../main');

const api = createCannyApi();
// The key pasted with spaces around it.
const config = { api_key: ` ${api.key} `, start_date: '2025-01-01' };

runRecordedApiSuite({
  name: 'Canny',
  type: 'source-canny',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /Canny refused the API key/,
  streams: ['boards', 'categories', 'tags', 'posts', 'comments', 'status_changes', 'users', 'companies', 'changelog_entries'],
  // Every board, category, tag, post, user, company and changelog entry;
  // comments and status changes made since the start date (Canny gives them
  // newest first, so reading stops at the first page older than that).
  first: { boards: 4, categories: 30, tags: 150, posts: 640, comments: 2300, status_changes: 360, users: 520, companies: 140, changelog_entries: 35 },
  // Full refresh streams again in full (two new posts, a new user, company
  // and entry); comments and status changes: the newest one already read,
  // again, and the new ones.
  second: { boards: 4, categories: 30, tags: 150, posts: 642, comments: 6, status_changes: 3, users: 521, companies: 141, changelog_entries: 36 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.every((r) => r.method === 'POST'), 'every call is a POST');
    const bodies = requests.map((r) => (r.body || {}));
    assert.ok(bodies.every((b) => b.apiKey === api.key || b.apiKey === 'wrong'), 'the key in every body, trimmed');
    const posts = requests.filter((r) => r.path === '/api/v1/posts/list').map((r) => r.body);
    assert.deepEqual([...new Set(posts.map((b) => b.skip))].slice(0, 3), [0, 100, 200], 'posts paged by skip (a request answered 429 is sent again)');
    assert.ok(posts.every((b) => b.limit === 100 && b.sort === 'oldest'));
    const comments = requests.filter((r) => r.path === '/api/v2/comments/list').map((r) => r.body);
    assert.equal(comments[0].cursor, undefined, 'no cursor on the first page');
    assert.ok(comments.slice(1).some((b) => typeof b.cursor === 'string'), 'later pages send the cursor');
    assert.ok(comments.every((b) => b.limit === 100));
    assert.equal(await n('SELECT count(*) AS n FROM raw.comments'), 2305);
    assert.equal(await n("SELECT count(*) AS n FROM raw.posts WHERE status = 'complete'"), 108);
    const [p] = await warehouse("SELECT board_id IS NOT NULL AS b, json_array_length(tag_ids)::INTEGER AS tags, typeof(created) AS ty FROM raw.posts WHERE title IS NOT NULL ORDER BY created LIMIT 1 OFFSET 1");
    assert.deepEqual(p, { b: true, tags: 2, ty: 'TIMESTAMP WITH TIME ZONE' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.categories WHERE parent_id IS NOT NULL'), 9);
  },
});
