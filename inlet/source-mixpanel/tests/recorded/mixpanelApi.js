'use strict';
// Recorded Mixpanel APIs for the tests: a project with three weeks of events,
// 2,350 user profiles, cohorts and annotations, in the shape of Mixpanel's
// API reference, served the way it answers: HTTP Basic with a service
// account's username and secret and project_id in the address; the Raw Event
// Export API on data.mixpanel.com (from_date and to_date, whole UTC days,
// both inclusive, an answer of newline-delimited JSON as text/plain, nothing
// for a day without events, one 429); the Query API's engage on mixpanel.com
// (a form POST, 1,000 profiles a page, session_id and a zero-based page, a
// where expression on $last_seen); cohorts/list; and the annotations of the
// app API. Errors as { error, status }. Event times are relative to today.
// Not captured from a real project.

const PROJECT = '3141592';
const USERNAME = 'recorded-mixpanel.sa';
const SECRET = 'recorded-mixpanel-secret';
const DAY = 86400000;
const HOUR = 3600000;
const day = (ms) => new Date(ms).toISOString().slice(0, 10);
const plain = (ms) => new Date(ms).toISOString().slice(0, 19); // Mixpanel's profile times: UTC, no zone
const NAMES = ['Viewed Page', 'Signed Up', 'Added to Cart', 'Purchased', 'Searched'];

const createMixpanelApi = () => {
  const TODAY = Math.floor(Date.now() / DAY) * DAY;
  let events;
  let profiles;
  let exports = 0;
  let sessions = 0;

  const event = (at, k, withInsertId = true) => ({
    event: NAMES[k % NAMES.length],
    properties: {
      time: Math.floor(at / 1000),
      distinct_id: `user-${k % 400}`,
      $device_id: `dev-${(k * 7) % 900}`,
      ...(k % 3 ? { $user_id: `user-${k % 400}` } : {}),
      ...(withInsertId ? { $insert_id: `ins${at.toString(36)}${k}` } : {}),
      mp_processing_time_ms: at + 1500,
      mp_lib: k % 2 ? 'web' : 'python',
      $browser: k % 2 ? 'Chrome' : null,
      $city: ['Skopje', 'Berlin', 'Lisbon'][k % 3],
      plan: ['free', 'team', 'business'][k % 3],
      ...(k % 5 === 3 ? { amount: 19 + (k % 4) * 10 } : {}),
    },
  });

  const profile = (k) => ({
    $distinct_id: k % 10 === 0 ? 100000 + k : `user-${k}`,
    $properties: {
      $created: plain(TODAY - (200 - (k % 150)) * DAY),
      $email: `person${k}@example.com`,
      $first_name: 'Person',
      $last_name: String(k),
      ...(k % 4 ? { $name: `Person ${k}` } : {}),
      $city: ['Skopje', 'Berlin', 'Lisbon'][k % 3],
      $country_code: ['MK', 'DE', 'PT'][k % 3],
      $last_seen: plain(TODAY - ((k % 60) + 1) * DAY + (k % 24) * HOUR),
      plan: ['free', 'team', 'business'][k % 3],
    },
  });

  const build = () => {
    // 20 days before today, 30 to 50 events a day at different hours; the
    // first two of each day were sent without an $insert_id.
    events = [];
    for (let d = 20; d >= 1; d -= 1) {
      const n = 30 + (d % 5) * 5;
      for (let k = 0; k < n; k += 1) events.push(event(TODAY - d * DAY + Math.floor((k * 23 * HOUR) / n) + 1000 * k, d * 100 + k, k >= 2));
    }
    profiles = Array.from({ length: 2350 }, (_, k) => profile(k));
  };
  build();

  const signedIn = (req) => req.headers.authorization === `Basic ${Buffer.from(`${USERNAME}:${SECRET}`).toString('base64')}`;
  const refused = (req) => {
    if (!signedIn(req)) return { status: 401, json: { error: 'Invalid username or secret', status: 'error' } };
    if (req.query.get('project_id') !== PROJECT && !req.path.includes(`/projects/${PROJECT}/`)) return { status: 403, json: { error: 'Service account does not have access to this project', status: 'error' } };
    return null;
  };

  // Raw Event Export API.
  const data = (req) => {
    const no = refused(req);
    if (no) return no;
    if (req.path !== '/api/2.0/export') return { status: 404, json: { error: 'Not found', status: 'error' } };
    exports += 1;
    if (exports === 2) return { status: 429, headers: { 'retry-after': '1' }, json: { error: 'Rate limit exceeded: 60 queries per hour', status: 'error' } };
    const from = req.query.get('from_date');
    const to = req.query.get('to_date');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from || '') || !/^\d{4}-\d{2}-\d{2}$/.test(to || '')) return { status: 400, json: { error: "'from_date' and 'to_date' are required (yyyy-mm-dd)", status: 'error' } };
    if (to < from) return { status: 400, json: { error: "'to_date' cannot be before 'from_date'", status: 'error' } };
    if (to > day(Date.now())) return { status: 400, json: { error: "'to_date' cannot be later than today", status: 'error' } };
    const lines = events.filter((e) => day(e.properties.time * 1000) >= from && day(e.properties.time * 1000) <= to).map((e) => JSON.stringify(e));
    return { text: lines.length ? `${lines.join('\n')}\n` : '' };
  };

  // Query API (engage, cohorts/list) and the app API (annotations).
  const query = (req) => {
    const no = refused(req);
    if (no) return no;
    if (req.method === 'POST' && req.path === '/api/query/engage') {
      const form = req.body || {};
      const page = Number(form.page || 0);
      if (page > 0 && !form.session_id) return { status: 400, json: { error: 'session_id is required when page is above 0', status: 'error' } };
      let rows = profiles;
      if (form.where) {
        const m = /^properties\["\$last_seen"\] >= datetime\("(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})"\)$/.exec(form.where);
        if (!m) return { status: 400, json: { error: `Unable to parse the where expression: ${form.where}`, status: 'error' } };
        rows = profiles.filter((p) => p.$properties.$last_seen >= m[1]);
      }
      const size = 1000;
      sessions += page === 0 ? 1 : 0;
      return { json: { page, page_size: size, session_id: form.session_id || `1700000000-RECORD${sessions}`, status: 'ok', total: rows.slice(page * size, (page + 1) * size).length, results: rows.slice(page * size, (page + 1) * size) } };
    }
    if (req.method === 'POST' && req.path === '/api/query/cohorts/list') {
      return {
        json: [
          { count: 150, is_visible: 1, description: 'Bought twice in 30 days.', created: '2026-03-19 23:49:51', project_id: Number(PROJECT), id: 1000, name: 'Repeat buyers' },
          { count: 25, is_visible: 0, description: 'Signed up, never came back.', created: '2026-04-02 23:22:01', project_id: Number(PROJECT), id: 2000, name: 'Churn risk' },
          { count: 812, is_visible: 1, description: '', created: '2026-06-11 08:00:00', project_id: Number(PROJECT), id: 3000, name: 'Team plan' },
        ],
      };
    }
    if (req.method === 'GET' && req.path === `/api/app/projects/${PROJECT}/annotations`) {
      const all = [
        { date: '2026-09-15 12:00:00', description: 'Pricing page redesign', id: 11, user: { id: 501, first_name: 'Ana', last_name: 'Petrova' }, tags: [{ id: 1, name: 'release' }] },
        { date: '2026-10-01 00:00:00', description: 'Black week campaign', id: 12, user: { id: 502, first_name: 'Luka', last_name: 'Ilievski' }, tags: [] },
        { date: '2026-11-20 09:30:00', description: 'Tracking plan v2', id: 13, user: { id: 501, first_name: 'Ana', last_name: 'Petrova' }, tags: [{ id: 2, name: 'tracking' }] },
        { date: '2026-12-01 16:00:00', description: 'Mobile app 4.0', id: 14, user: { id: 503, first_name: 'Mila', last_name: 'Stojanova' }, tags: [{ id: 1, name: 'release' }] },
      ];
      const from = req.query.get('fromDate');
      const to = req.query.get('toDate');
      return { json: { status: 'ok', results: all.filter((a) => (!from || a.date.slice(0, 10) >= from) && (!to || a.date.slice(0, 10) <= to)) } };
    }
    return { status: 404, json: { error: 'Not found', status: 'error' } };
  };

  return {
    config: { username: USERNAME, secret: SECRET, project_id: PROJECT, region: 'us', start_date: day(TODAY - 20 * DAY), window_days: 7, lookback_days: 3 },
    data,
    query,
    reset: build,
    // 6 new events today, 3 that arrive late (they happened two days ago),
    // 4 profiles seen again today and 2 new profiles.
    advance: () => {
      for (let k = 0; k < 6; k += 1) events.push(event(Date.now() - (k + 1) * 1000, 9000 + k));
      for (let k = 0; k < 3; k += 1) events.push(event(TODAY - 2 * DAY + 5 * HOUR + k * 1000, 9100 + k));
      for (const k of [3, 77, 1500, 2001]) profiles[k].$properties.$last_seen = plain(Date.now() - 60000);
      profiles.push(profile(2350), profile(2351));
      for (const k of [2350, 2351]) profiles[k].$properties.$last_seen = plain(Date.now() - 30000);
    },
  };
};

module.exports = { createMixpanelApi };
