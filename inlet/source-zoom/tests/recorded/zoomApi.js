'use strict';
// Recorded Zoom API (v2) for the tests: an account with 40 active users (and
// some inactive), groups, scheduled meetings and cloud recordings, in the
// shape of Zoom's API reference, served the way it answers: a
// Server-to-Server OAuth token from zoom.us/oauth/token (Basic client ID and
// secret, grant_type account_credentials and account_id in the form), a
// bearer token on api.zoom.us, page_size (at most 300) and next_page_token,
// recordings by user and day range of at most a month, errors as
// { code, message }, and one 429. Recording times are relative to now, so
// the test reads the last 90 days. Not captured from a real account.

const ACCOUNT = 'RecordedAcct00000001';
const CLIENT_ID = 'recordedzoomclient01';
const CLIENT_SECRET = 'recorded-zoom-secret';
const ACCESS = 'recorded-zoom-access-token';
const DAY = 86400000;
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
const day = (ms) => new Date(ms).toISOString().slice(0, 10);

const createZoomApi = () => {
  const NOW = Math.floor(Date.now() / DAY) * DAY; // today, 00:00 UTC
  let recordings;
  let calls = 0;
  let tokens = 0;
  const users = Array.from({ length: 46 }, (_, k) => ({ id: `zU${String(k).padStart(8, '0')}`, first_name: 'User', last_name: String(k), display_name: `User ${k}`, email: `user${k}@example.com`, type: k < 30 ? 2 : 1, pmi: 1000000000 + k, timezone: 'Europe/Skopje', verified: 1, dept: k % 3 ? '' : 'Data', created_at: iso(NOW - 400 * DAY), user_created_at: iso(NOW - 400 * DAY), last_login_time: iso(NOW - k * 3600000), language: 'en-US', status: k < 40 ? 'active' : 'inactive', role_id: k ? '2' : '0', group_ids: k % 2 ? ['G1'] : [] }));
  const groups = [{ id: 'G1', name: 'Engineering', total_members: 20 }, { id: 'G2', name: 'Sales', total_members: 0 }, { id: 'G3', name: 'Data', total_members: 14 }];
  const meetingsOf = (u) => Array.from({ length: u === 0 ? 310 : u < 10 ? 3 : 0 }, (_, k) => ({ uuid: `m${u}x${k}==`, id: 80000000000 + u * 1000 + k, host_id: users[u].id, topic: `Meeting ${k} of user ${u}`, type: k % 5 ? 2 : 8, start_time: iso(NOW + (k + 1) * DAY), duration: 30, timezone: 'Europe/Skopje', agenda: '', created_at: iso(NOW - 10 * DAY), join_url: `https://zoom.us/j/${80000000000 + u * 1000 + k}`, pmi: '' }));
  const recording = (u, k, at) => ({ uuid: `r${u}x${k}==`, id: 90000000000 + u * 1000 + k, account_id: ACCOUNT, host_id: users[u].id, topic: `Recorded meeting ${k}`, type: 2, start_time: iso(at), duration: 45, total_size: 104857600 + k, recording_count: 2, share_url: `https://zoom.us/rec/share/r${u}x${k}`, recording_files: [{ id: `f${u}x${k}a`, file_type: 'MP4', file_size: 104000000, recording_type: 'shared_screen_with_speaker_view', status: 'completed' }, { id: `f${u}x${k}b`, file_type: 'M4A', file_size: 857600, recording_type: 'audio_only', status: 'completed' }] });
  const build = () => {
    // Users 0-4: six recordings each, 12 to 80 days ago (user 0's newest is
    // the newest of all, alone on its day).
    recordings = users.map((_, u) => (u < 5 ? Array.from({ length: 6 }, (__, k) => recording(u, k, NOW - (80 - k * 13 - u) * DAY + 15 * 3600000)) : []));
  };
  build();

  const list = (req, rows, key) => {
    const size = Number(req.query.get('page_size') || 30);
    if (size > 300) return { status: 400, json: { code: 300, message: 'Invalid field: page_size' } };
    const from = req.query.get('next_page_token') ? Number(Buffer.from(req.query.get('next_page_token'), 'base64').toString()) : 0;
    const more = from + size < rows.length;
    return { json: { page_count: Math.ceil(rows.length / size), page_size: size, total_records: rows.length, next_page_token: more ? Buffer.from(String(from + size)).toString('base64') : '', [key]: rows.slice(from, from + size) } };
  };

  const oauth = (req) => {
    if (req.method !== 'POST' || req.path !== '/oauth/token') return { status: 404, json: { reason: 'Not found' } };
    if (req.headers.authorization !== `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64')}`) return { status: 401, json: { reason: 'Invalid client_id or client_secret', error: 'invalid_client' } };
    if (req.body.grant_type !== 'account_credentials') return { status: 400, json: { reason: 'Unsupported grant type', error: 'unsupported_grant_type' } };
    if (req.body.account_id !== ACCOUNT) return { status: 400, json: { reason: 'Invalid account_id', error: 'invalid_request' } };
    tokens += 1;
    return { json: { access_token: ACCESS, token_type: 'bearer', expires_in: 3599, scope: 'user:read:list_users:admin', api_url: 'https://api.zoom.us' } };
  };

  const api = (req) => {
    if (req.headers.authorization !== `Bearer ${ACCESS}`) return { status: 401, json: { code: 124, message: 'Invalid access token.' } };
    calls += 1;
    if (calls === 5) return { status: 429, headers: { 'retry-after': '1' }, json: { code: 429, message: "You have reached the maximum per-second rate limit for this API. Try again later." } };
    const p = req.path.replace(/^\/v2/, '');
    if (p === '/users') return list(req, users.filter((u) => u.status === (req.query.get('status') || 'active')), 'users');
    if (p === '/groups') return { json: { total_records: groups.length, groups } };
    let m = /^\/users\/([^/]+)\/meetings$/.exec(p);
    let u = m ? users.findIndex((x) => x.id === m[1]) : -1;
    if (m && u >= 0) return list(req, meetingsOf(u), 'meetings');
    m = /^\/users\/([^/]+)\/recordings$/.exec(p);
    u = m ? users.findIndex((x) => x.id === m[1]) : -1;
    if (m && u >= 0) {
      const from = Date.parse(`${req.query.get('from')}T00:00:00Z`);
      const to = Date.parse(`${req.query.get('to') || day(NOW)}T00:00:00Z`) + DAY;
      if (to - from > 31 * DAY) return { status: 300, json: { code: 300, message: 'The date range must be within one month.' } };
      return list(req, recordings[u].filter((r) => Date.parse(r.start_time) >= from && Date.parse(r.start_time) < to).reverse(), 'meetings');
    }
    return { status: 404, json: { code: 1001, message: 'User does not exist.' } };
  };

  return {
    config: { account_id: ACCOUNT, client_id: CLIENT_ID, client_secret: CLIENT_SECRET, start_date: day(NOW - 90 * DAY) },
    oauth,
    api,
    reset: build,
    tokens: () => tokens,
    // 2 new recordings today for user 1.
    advance: () => {
      for (let k = 0; k < 2; k += 1) recordings[1].push(recording(1, 10 + k, Date.now() - 600000 + k * 1000));
    },
  };
};

module.exports = { createZoomApi };
