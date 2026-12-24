'use strict';
// End to end against recorded OneSignal responses (tests/recorded/onesignalApi.js,
// sample data written by hand in the shape of OneSignal's API reference, not
// captured from a real app): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then new
// data and an incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createOnesignalApi } = require('./recorded/onesignalApi');
const connector = require('../main');

const api = createOnesignalApi();
const config = { app_id: ` ${api.appId.toUpperCase()} `, api_key: `${api.key}\n`, start_date: '2025-01-01' };

runRecordedApiSuite({
  name: 'OneSignal',
  type: 'source-onesignal',
  connector,
  api: { origins: { [api.origin]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'os_v2_app_wrong' },
  badMessage: /OneSignal refused the App API key \(Access denied/,
  streams: ['notifications', 'templates', 'segments'],
  // 280 of 400 notifications were queued on or after the start date.
  first: { notifications: 280, templates: 60, segments: 8 },
  // Notifications: the one at the saved queued_at, read again, and the three new.
  second: { notifications: 4, templates: 61, segments: 8 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.notifications'), 283);
    assert.equal(await n("SELECT count(*) AS n FROM raw.notifications WHERE queued_at < TIMESTAMPTZ '2025-01-01 00:00:00+00'"), 0);
    const [x] = await warehouse("SELECT name, heading, content, successful::INTEGER AS ok, converted::INTEGER AS clicks, excluded_segments::VARCHAR AS ex, platform_delivery_stats->'ios'->>'successful' AS ios, queued_at::VARCHAR AS q FROM raw.notifications WHERE id = 'b98881cc-1e94-4366-bbd9-000000000200'");
    assert.deepEqual(x, { name: 'Campaign 200', heading: 'Sale 200', content: 'Everything 0% off today', ok: 1200, clicks: 110, ex: '[]', ios: '600', q: '2025-01-11 00:00:00+00' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.templates WHERE channel = 'sms'"), 20);
    assert.equal(await n('SELECT count(*) AS n FROM raw.segments WHERE read_only'), 2);
    const notes = requests.filter((r) => r.path === '/notifications' && r.query.get('limit') === '50');
    assert.ok(notes.every((r) => r.query.get('app_id') === api.appId), 'the app ID trimmed and lowercased');
    assert.deepEqual(notes.map((r) => r.query.get('offset')).filter((o, i, all) => o !== all[i - 1]), ['0', '50', '100', '150', '200', '250', '0'], 'six pages (one asked twice after the rate limit), then the incremental sync stops after one');
    assert.deepEqual(requests.filter((r) => r.path === '/templates').slice(0, 2).map((r) => r.query.get('offset')), ['0', '50']);
  },
});
