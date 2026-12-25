'use strict';
// End to end against recorded MailerLite responses (tests/recorded/mailerliteApi.js,
// sample data written by hand in the shape of MailerLite's API reference, not
// captured from a real account): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then new
// data and a second sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createMailerliteApi } = require('./recorded/mailerliteApi');
const connector = require('../main');

const api = createMailerliteApi();
const config = { api_token: ` ${api.token} ` };

runRecordedApiSuite({
  name: 'MailerLite',
  type: 'source-mailerlite',
  connector,
  api: { origins: { [api.origin]: api.handler }, advance: api.advance },
  config,
  badConfig: { api_token: 'wrong' },
  badMessage: /MailerLite refused the API token \(Unauthenticated\.\)/,
  streams: ['subscribers', 'groups', 'segments', 'campaigns', 'automations'],
  first: { subscribers: 250, groups: 5, segments: 3, campaigns: 12, automations: 4 },
  second: { subscribers: 253, groups: 5, segments: 3, campaigns: 13, automations: 4 },
  after: async ({ n, warehouse, requests }) => {
    const [s] = await warehouse("SELECT email, status, strftime(created_at, '%Y-%m-%d %H:%M') AS c, fields->>'city' AS city, group_ids::VARCHAR AS g FROM raw.subscribers WHERE id = '100003'");
    assert.deepEqual(s, { email: 'reader3@example.com', status: 'unsubscribed', c: '2025-01-01 03:00', city: 'Skopje', g: '["503"]' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.campaigns WHERE status = 'draft'"), 5);
    assert.equal(await n('SELECT count(*) AS n FROM raw.groups WHERE open_rate = 0.5'), 5);
    const subs = requests.filter((r) => r.path === '/api/subscribers');
    assert.ok(subs.every((r) => r.query.get('page') === null), 'subscribers page by cursor only');
    assert.equal(subs.filter((r) => r.query.get('cursor')).length, 5, 'two more pages on each sync, and one asked again after the rate limit');
    assert.deepEqual([...new Set(requests.filter((r) => r.path === '/api/campaigns').map((r) => r.query.get('filter[status]')))], ['sent', 'draft', 'ready']);
  },
});
