'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { fakeApi } = require('../../core/tests/support/studio');
const core = require('../../core/main');
const { validateDefinition, loadConfigSource } = require('../../core/lib/declarative');
const hooks = require('../hooks');
const connector = require('../main');
const definition = require('../connector.json');

const config = { client_id: 'recorded-client', client_secret: 'recorded-youtube-client-secret', refresh_token: 'recorded-youtube-refresh-token' };
const day = (n) => new Date(Math.floor(Date.now() / 86400000) * 86400000 + n * 86400000).toISOString().slice(0, 10);

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
});

test('hooks: report rows become objects by column name; durations become seconds', () => {
  const body = { kind: 'youtubeAnalytics#resultTable', columnHeaders: [{ name: 'day', columnType: 'DIMENSION', dataType: 'STRING' }, { name: 'views', columnType: 'METRIC', dataType: 'INTEGER' }, { name: 'averageViewPercentage', columnType: 'METRIC', dataType: 'FLOAT' }], rows: [['2025-01-01', 120, 41.5], ['2025-01-02', 98, 39.25]] };
  assert.deepEqual(hooks.reportRows(body), [{ day: '2025-01-01', views: 120, averageViewPercentage: 41.5 }, { day: '2025-01-02', views: 98, averageViewPercentage: 39.25 }]);
  assert.deepEqual(hooks.reportRows({ kind: 'youtubeAnalytics#resultTable', columnHeaders: [{ name: 'day' }] }), []);
  assert.equal(hooks.durationSeconds('PT1H2M3S'), 3723);
  assert.equal(hooks.durationSeconds('PT45S'), 45);
  assert.equal(hooks.durationSeconds('P1DT2H'), 93600);
  assert.equal(hooks.durationSeconds('P0D'), 0);
  assert.equal(hooks.durationSeconds(null), null);
  assert.equal(hooks.durationSeconds('PT'), null);
});

test('rows: a daily report takes the day and metrics; a one-day report its day from the slice; a video its counts as numbers', async () => {
  const source = loadConfigSource(path.join(__dirname, '..', 'connector.json'));
  const streams = await source.streams(config);
  const daily = streams.find((s) => s.name === 'traffic_source_daily');
  const r = daily.toRow({ day: '2025-03-01', insightTrafficSourceType: 'YT_SEARCH', views: 10, engagedViews: 8, estimatedMinutesWatched: 31 }, {});
  assert.deepEqual(r, { date: '2025-03-01', traffic_source_type: 'YT_SEARCH', views: 10, engaged_views: 8, estimated_minutes_watched: 31 });
  const byVideo = streams.find((s) => s.name === 'video_daily');
  const v = byVideo.toRow({ video: 'abc', views: 5, averageViewPercentage: 50.5 }, { slice: { start: '2025-03-02T00:00:00.000Z', end: '2025-03-03T00:00:00.000Z' } });
  assert.deepEqual([v.date, v.video_id, v.views, v.average_view_percentage], ['2025-03-02', 'abc', 5, 50.5]);
  const videos = streams.find((s) => s.name === 'videos');
  const row = videos.toRow({ id: 'abc', snippet: { title: 'T', publishedAt: '2025-01-01T10:00:00Z', tags: ['a'] }, contentDetails: { duration: 'PT10M', caption: 'true' }, statistics: { viewCount: '1234', likeCount: '5' }, status: { privacyStatus: 'public' } }, {});
  assert.deepEqual([row.title, row.duration_seconds, row.caption, row.view_count, row.like_count, row.comment_count, row.tags], ['T', 600, true, 1234, 5, null, ['a']]);
});

test('requests: report windows end the day before the window ends, one-day reports ask for one day, and pages go by startIndex', async (t) => {
  const sent = [];
  const realFetch = global.fetch;
  global.fetch = async (url, options) => {
    const u = new URL(String(url));
    sent.push(u);
    if (u.hostname === 'oauth2.googleapis.com') return new Response(JSON.stringify({ access_token: 'recorded-access', expires_in: 3599 }), { status: 200, headers: { 'content-type': 'application/json' } });
    return new Response(JSON.stringify({ kind: 'youtubeAnalytics#resultTable', columnHeaders: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  t.after(() => { global.fetch = realFetch; });
  const source = loadConfigSource(path.join(__dirname, '..', 'connector.json'));
  const streams = await source.streams({ ...config, start_date: day(-40) });
  const read = async (name) => {
    const stream = streams.find((s) => s.name === name);
    for await (const slice of stream.streamSlices({ syncMode: 'full_refresh', streamState: null })) {
      for await (const row of stream.readRecords({ syncMode: 'full_refresh', streamSlice: slice, streamState: null })) assert.fail(`no rows expected, got ${JSON.stringify(row)}`);
    }
  };
  await read('channel_daily');
  const windows = sent.filter((u) => u.pathname === '/v2/reports').map((u) => [u.searchParams.get('startDate'), u.searchParams.get('endDate')]);
  assert.deepEqual(windows, [[day(-40), day(-11)], [day(-10), day(-1)]]);
  const first = sent.find((u) => u.pathname === '/v2/reports');
  assert.deepEqual([first.searchParams.get('ids'), first.searchParams.get('dimensions'), first.searchParams.get('startIndex'), first.searchParams.get('maxResults')], ['channel==MINE', 'day', '1', '200']);
  sent.length = 0;
  await read('video_daily');
  const days = sent.filter((u) => u.pathname === '/v2/reports');
  assert.equal(days.length, 41);
  assert.ok(days.every((u) => u.searchParams.get('startDate') === u.searchParams.get('endDate') && u.searchParams.get('sort') === '-views'));
});

test('sign-in: an OAuth refresh token at Google\'s token endpoint; the secrets are secret', () => {
  assert.deepEqual([definition.requester.auth.type, definition.requester.auth.tokenUrl], ['oauth_refresh', 'https://oauth2.googleapis.com/token']);
  assert.equal(definition.spec.properties.client_secret.secret, true);
  assert.equal(definition.spec.properties.refresh_token.secret, true);
  assert.match(definition.spec.properties.refresh_token.description, /service account cannot be used/);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  const catalog = await coreApi.invoke('inlet:discover', 'source-youtube-analytics', config);
  assert.deepEqual(catalog.streams.filter((s) => !s.sourceDefinedCursor).map((s) => s.name), ['channels', 'videos']);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['channel_daily', 'video_daily', 'country_daily', 'traffic_source_daily', 'playback_location_daily', 'device_daily', 'demographics_daily']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
