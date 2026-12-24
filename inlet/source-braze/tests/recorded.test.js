'use strict';
// End to end against recorded Braze responses (tests/recorded/brazeApi.js,
// sample data written by hand in the shape of Braze's API reference, not
// captured from a real workspace): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then new and changed data and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createBrazeApi } = require('./recorded/brazeApi');
const connector = require('../main');

const api = createBrazeApi();
const config = { rest_endpoint: 'https://REST.iad-01.braze.com/ ', api_key: ` ${api.key}`, start_date: '2025-01-01' };

runRecordedApiSuite({
  name: 'Braze',
  type: 'source-braze',
  connector,
  api: { origins: { [api.origin]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /Braze refused the REST API key \(Invalid API key: wrong\)/,
  streams: ['campaigns', 'canvases', 'segments', 'content_blocks', 'email_templates'],
  // Campaigns and Canvases edited after the start date (strictly after, as
  // Braze filters, so the one edited at midnight is left out): 169 of 230,
  // 29 of 40.
  first: { campaigns: 169, canvases: 29, segments: 12, content_blocks: 15, email_templates: 9 },
  // Edited after the saved last_edited: two new campaigns and the renamed
  // one; one new Canvas.
  second: { campaigns: 3, canvases: 1, segments: 13, content_blocks: 15, email_templates: 9 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.campaigns'), 171);
    assert.equal((await warehouse("SELECT name FROM raw.campaigns WHERE id = 'c00000150-0000-4000-8000-000000000000'"))[0].name, 'Campaign 150 (v2)');
    const [c] = await warehouse("SELECT is_api_campaign, tags::VARCHAR AS tags, last_edited::VARCHAR AS t FROM raw.campaigns WHERE id = 'c00000100-0000-4000-8000-000000000000'");
    assert.deepEqual(c, { is_api_campaign: true, tags: '["promo"]', t: '2025-01-04 08:00:00+00' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.canvases'), 30);
    assert.equal(await n('SELECT count(*) AS n FROM raw.segments WHERE analytics_tracking_enabled'), 7);
    const [b] = await warehouse("SELECT content_type, inclusion_count::INTEGER AS used FROM raw.content_blocks WHERE name = 'footer_3'");
    assert.deepEqual(b, { content_type: 'text', used: 3 });
    assert.equal((await warehouse("SELECT tags::VARCHAR AS tags FROM raw.email_templates WHERE template_name = 'Receipt 0'"))[0].tags, '["transactional"]');
    const camp = requests.filter((r) => r.path === '/campaigns/list' && r.query.has('include_archived'));
    assert.equal(camp[0].query.get('last_edit.time[gt]'), '2025-01-01T00:00:00');
    assert.deepEqual(camp.map((r) => r.query.get('page')).filter((p, i, all) => p !== all[i - 1]).slice(0, 2), ['0', '1']);
    assert.match(camp[camp.length - 1].query.get('last_edit.time[gt]'), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/, 'the incremental sync asks after the saved time');
    assert.notEqual(camp[camp.length - 1].query.get('last_edit.time[gt]'), '2025-01-01T00:00:00');
  },
});
