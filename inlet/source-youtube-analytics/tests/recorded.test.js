'use strict';
// End to end against recorded YouTube Data API v3 and YouTube Analytics API
// v2 responses (tests/recorded/youtubeApi.js): check (with a refresh token),
// a refused refresh token, discover, a first sync of every stream into a
// DuckDB warehouse (with one rate limit answer on the way), then one more
// settled day, late views and a new video, and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createYouTubeApi } = require('./recorded/youtubeApi');
const connector = require('../main');

const api = createYouTubeApi();
const config = { client_id: api.clientId, client_secret: api.clientSecret, refresh_token: api.refreshToken, start_date: api.day(-60), lookback_days: 3 };

runRecordedApiSuite({
  name: 'YouTube Analytics',
  type: 'source-youtube-analytics',
  connector,
  api: {
    origins: { 'https://oauth2.googleapis.com': api.tokenHandler, 'https://youtube.googleapis.com': api.dataHandler, 'https://youtubeanalytics.googleapis.com': api.analyticsHandler },
    advance: api.advance,
  },
  config,
  badConfig: { ...config, refresh_token: 'recorded-wrong-refresh-token' },
  badMessage: /The sign-in was refused: Token has been expired or revoked/,
  streams: ['channels', 'videos', 'channel_daily', 'video_daily', 'country_daily', 'traffic_source_daily', 'playback_location_daily', 'device_daily', 'demographics_daily'],
  // 59 settled days (60 days ago to the day before yesterday): 48 of the 64
  // videos with views each day, 12 countries, 9 traffic sources, 5 playback
  // locations, 6 device and system pairs, 16 age and gender groups.
  first: { channels: 1, videos: 64, channel_daily: 59, video_daily: 2832, country_daily: 708, traffic_source_daily: 531, playback_location_daily: 295, device_daily: 354, demographics_daily: 944 },
  // 5 days: the 3 days of lookback before the last settled day, that day,
  // and yesterday, now settled; the new video has views yesterday.
  second: { channels: 1, videos: 65, channel_daily: 5, video_daily: 241, country_daily: 60, traffic_source_daily: 45, playback_location_daily: 25, device_daily: 30, demographics_daily: 80 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.channel_daily'), 60);
    const late = api.metricsFor(api.day(-3), 'channel');
    assert.ok(late.views > 250);
    const [d] = await warehouse(`SELECT views::INTEGER AS views, likes::INTEGER AS likes FROM raw.channel_daily WHERE date = '${api.day(-3)}'`);
    assert.deepEqual(d, { views: late.views, likes: late.likes });
    const [v] = await warehouse("SELECT title, duration_seconds::INTEGER AS secs, caption, view_count::INTEGER AS views, privacy_status, json_extract_string(tags, '$[0]') AS tag FROM raw.videos WHERE id = 'rv000000010'");
    assert.deepEqual(v, { title: 'Rosetta Studio tutorial 10', secs: 3723, caption: false, views: 1370, privacy_status: 'public', tag: 'dbt' });
    assert.equal(await n(`SELECT count(*) AS n FROM raw.video_daily WHERE video_id = 'rv000000064' AND date = '${api.day(-1)}'`), 1);
    assert.equal(await n('SELECT count(DISTINCT date) AS n FROM raw.video_daily'), 60);
    const [c] = await warehouse('SELECT title, uploads_playlist_id, subscriber_count::INTEGER AS subs, video_count::INTEGER AS videos FROM raw.channels');
    assert.deepEqual(c, { title: 'Rosetta Studio', uploads_playlist_id: 'UUrosettastudio000000001', subs: 2310, videos: 65 });
    assert.equal(await n("SELECT count(*) AS n FROM raw.demographics_daily WHERE gender = 'user_specified'"), 2 * 60);
    const reports = requests.filter((r) => r.path === '/v2/reports');
    assert.ok(reports.every((r) => r.query.get('ids') === 'channel==MINE'), 'every report is for the signed-in channel');
    assert.ok(reports.filter((r) => r.query.get('dimensions') === 'day,insightTrafficSourceType' && r.query.get('startIndex') === '201').length >= 1, 'traffic sources were paged with startIndex');
    assert.ok(reports.filter((r) => r.query.get('dimensions') === 'video').every((r) => r.query.get('startDate') === r.query.get('endDate')), 'the video report is read one day at a time');
    assert.ok(requests.filter((r) => r.path === '/youtube/v3/playlistItems' && r.query.get('pageToken')).length >= 2, 'the uploads playlist was paged');
  },
});
