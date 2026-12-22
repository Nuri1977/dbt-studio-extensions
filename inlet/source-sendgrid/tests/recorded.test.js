'use strict';
// End to end against recorded SendGrid responses
// (tests/recorded/sendgridApi.js): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then new suppressions and an incremental sync. Needs INLET_DUCKDB_NODE_API
// (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createSendgridApi } = require('./recorded/sendgridApi');
const connector = require('../main');

const api = createSendgridApi();

runRecordedApiSuite({
  name: 'SendGrid',
  type: 'source-sendgrid',
  connector,
  api: { origins: { 'https://api.sendgrid.com': api.handler }, advance: api.advance },
  config: api.config,
  badConfig: { api_key: 'SG.wrong' },
  badMessage: /SendGrid refused the API key: authorization required/,
  streams: ['lists', 'segments', 'single_sends', 'templates', 'bounces', 'blocks', 'spam_reports', 'invalid_emails', 'global_unsubscribes', 'stats'],
  // Lists: two pages of 1,000; single sends: three of 100; bounces: three of
  // 500; stats: the 31 days from the start date.
  first: { lists: 1200, segments: 6, single_sends: 230, templates: 15, bounces: 1200, blocks: 40, spam_reports: 12, invalid_emails: 25, global_unsubscribes: 300, stats: 31 },
  // start_time is inclusive, so the newest suppression of each kind comes
  // again; stats: the last two days again and today.
  second: { lists: 1200, segments: 6, single_sends: 230, templates: 15, bounces: 4, blocks: 1, spam_reports: 1, invalid_emails: 1, global_unsubscribes: 3, stats: 3 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.bounces'), 1203);
    const [b] = await warehouse("SELECT status, reason LIKE '550%' AS hard FROM raw.bounces WHERE email = 'bounces5000@example.com'");
    assert.deepEqual(b, { status: '5.1.1', hard: true });
    assert.equal(await n('SELECT count(*) AS n FROM raw.stats WHERE delivered >= 950 AND processed = 1000'), 31);
    assert.equal(await n('SELECT count(*) AS n FROM raw.templates WHERE version_count = 0'), 3);
    assert.ok(requests.some((r) => r.path === '/v3/marketing/lists' && r.query.get('page_token')), '_metadata.next was followed');
    assert.ok(requests.some((r) => r.path === '/v3/suppression/bounces' && r.query.get('offset') === '1000'), 'suppressions were paged by offset');
  },
});
