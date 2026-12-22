'use strict';
// End to end against recorded Confluence Cloud responses
// (tests/recorded/confluenceApi.js): check, refused credentials, discover, a
// first sync of every stream into a DuckDB warehouse (with the page content,
// several pages of answers through the next links, and one rate limit answer
// on the way), then edited and new content and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createConfluenceApi } = require('./recorded/confluenceApi');
const connector = require('../main');

const api = createConfluenceApi();
const config = { site: 'https://rosetta-test.atlassian.net/wiki', email: api.email, api_token: api.token, include_body: true, start_date: '2025-01-01' };

runRecordedApiSuite({
  name: 'Confluence',
  type: 'source-confluence',
  connector,
  api: { origins: { 'https://rosetta-test.atlassian.net': api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_token: 'recorded-wrong-token' },
  badMessage: /Confluence refused the sign-in to rosetta-test\.atlassian\.net: check the email and API token \(Unauthorized\)/,
  streams: ['spaces', 'pages', 'blog_posts', 'footer_comments', 'inline_comments', 'attachments', 'labels', 'page_labels'],
  // Pages: 620 in three answers of 250; the docs label is on 260 pages (two answers).
  first: { spaces: 4, pages: 620, blog_posts: 45, footer_comments: 300, inline_comments: 80, attachments: 140, labels: 9, page_labels: 642 },
  // The edited and new content, and the newest item of the last sync again
  // (the cursor is read from that moment on); spaces and labels in full.
  second: { spaces: 4, pages: 10, blog_posts: 3, footer_comments: 5, inline_comments: 2, attachments: 3, labels: 9, page_labels: 643 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.pages'), 623);
    assert.equal(await n("SELECT count(*) AS n FROM raw.pages WHERE status = 'archived'"), 21);
    assert.equal(await n("SELECT count(*) AS n FROM raw.pages WHERE title LIKE '%(edited)'"), 6);
    const [p] = await warehouse("SELECT title, version_number::INTEGER AS v, body_storage, url FROM raw.pages WHERE title = 'Page 100 in OPS (edited)'");
    assert.equal(p.v, 2);
    assert.equal(p.body_storage, '<p>Notes for page 100.</p>');
    assert.match(p.url, /^https:\/\/rosetta-test\.atlassian\.net\/wiki\/spaces\/OPS\/pages\/\d+\/Page\+100$/);
    assert.equal(await n("SELECT count(*) AS n FROM raw.inline_comments WHERE resolution_status = 'resolved'"), 21);
    assert.equal(await n('SELECT count(*) AS n FROM raw.footer_comments WHERE parent_comment_id IS NOT NULL'), 61);
    assert.equal(await n('SELECT count(*) AS n FROM raw.footer_comments WHERE blog_post_id IS NOT NULL'), 30);
    assert.equal(await n("SELECT count(*) AS n FROM raw.page_labels WHERE label_name = 'docs'"), 261);
    assert.equal(await n("SELECT count(*) AS n FROM raw.spaces WHERE type = 'personal'"), 1);
    const pageCalls = requests.filter((r) => r.path === '/wiki/api/v2/pages');
    assert.ok(pageCalls.filter((r) => r.query.get('cursor')).length >= 2, 'pages were read through the next links');
    assert.ok(pageCalls.length === 5, `the incremental sync stopped after the first answer of pages (${pageCalls.length} page requests in all)`);
    assert.ok(pageCalls.every((r) => r.query.get('sort') === '-modified-date' && r.query.get('body-format') === 'storage'), 'pages were asked for newest change first, with their content');
  },
});
