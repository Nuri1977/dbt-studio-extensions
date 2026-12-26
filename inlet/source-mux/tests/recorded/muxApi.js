'use strict';
// Recorded Mux Video API (v1) for the tests, written by hand in the shape of
// Mux's API reference (docs.mux.com/api-reference); NOT captured from a real
// environment. Every name in it is made up.
//
// Basic auth with the token ID and secret. Lists answer { data } and take
// limit (100 at most) and page. created_at is Unix seconds as text. Errors
// are { error: { type, messages } }; one 429.

const ORIGIN = 'https://api.mux.com';
const AUTH = `Basic ${Buffer.from('mux_id_recorded:mux_secret_recorded').toString('base64')}`;
const HOUR = 3600;

const createMuxApi = () => {
  let calls = 0;
  const T0 = Math.floor(Date.now() / 1000) - 30 * 24 * HOUR;
  const assets = [];
  const add = (k) => assets.push({ id: `asset${1000 + k}`, status: k % 10 ? 'ready' : 'errored', duration: 61.5 + k, aspect_ratio: '16:9', max_stored_resolution: 'HD', max_stored_frame_rate: 29.97, resolution_tier: '1080p', video_quality: 'basic', passthrough: `video-${k}`, live_stream_id: k % 20 ? undefined : 'ls1', is_live: false, test: false, playback_ids: [{ id: `pb${k}`, policy: 'public' }], tracks: [{ type: 'video' }], created_at: String(T0 + k * HOUR) });
  for (let k = 0; k < 230; k += 1) add(k);
  const live = [{ id: 'ls1', status: 'idle', latency_mode: 'standard', reconnect_window: 60, max_continuous_duration: 43200, active_asset_id: null, recent_asset_ids: ['asset1000'], passthrough: 'weekly show', test: false, playback_ids: [{ id: 'pbl', policy: 'public' }], created_at: String(T0) }];
  const uploads = [{ id: 'up1', status: 'asset_created', asset_id: 'asset1001', timeout: 3600, cors_origin: '*', test: false, new_asset_settings: { playback_policy: ['public'] } }];
  const page = (rows, q) => {
    const limit = Math.min(Number(q.get('limit') || 25), 100);
    const p = Number(q.get('page') || 1);
    return { json: { data: rows.slice((p - 1) * limit, p * limit) } };
  };
  const handler = (req) => {
    if (req.headers.authorization !== AUTH) return { status: 401, json: { error: { type: 'unauthorized', messages: ['Unauthorized request'] } } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { error: { type: 'too_many_requests', messages: ['Rate limit exceeded'] } } };
    if (req.path === '/video/v1/assets') return page(assets, req.query);
    if (req.path === '/video/v1/live-streams') return page(live, req.query);
    if (req.path === '/video/v1/uploads') return page(uploads, req.query);
    return { status: 404, json: { error: { type: 'not_found', messages: ['Not found'] } } };
  };
  return { handler, advance: () => add(230) };
};

module.exports = { createMuxApi, ORIGIN };
