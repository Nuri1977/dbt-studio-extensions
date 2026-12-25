'use strict';
// Recorded Wistia Data API (api.wistia.com/v1) for the tests, written by hand
// from Wistia's API documentation (docs.wistia.com/docs/data-api), in the
// shape it documents. NOT captured from a real account: every record here is
// sample data made up for the tests.
//
// Bearer token; a wrong one is a 401 { error }. Lists answer a bare JSON
// array and take page and per_page (at most 100). /stats/events.json takes
// start_date (a day) and answers the newest events first. One 429.

const ORIGIN = 'https://api.wistia.com';
const TOKEN = 'recordedwistiatoken0000000000001';
const DAY = 86400000;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const iso = (t) => new Date(t).toISOString().replace('.000Z', 'Z');

const createWistiaApi = () => {
  let data;
  let calls = 0;
  // Event k came 20 minutes after k-1, from 1 day before the start date.
  const event = (k, at = T0 - DAY + k * 20 * 60000) => ({ received_at: iso(at), event_key: `ev_${String(k).padStart(6, '0')}`, ip: '192.0.2.10', org: 'Example ISP', country: 'MK', region: 'Skopje', city: 'Skopje', lat: 41.99, lon: 21.43, email: k % 4 ? null : `viewer${k}@example.com`, percent_viewed: (k % 10) / 10, embed_url: 'https://www.example.com/watch', conversion_type: null, conversion_data: null, iframe_heatmap_url: '', visitor_key: `v_${k % 50}`, media_id: `h${k % 12}abc`, media_name: `Lesson ${k % 12}`, media_url: '', thumbnail: {}, user_agent_details: { browser: 'Chrome', platform: 'mac', mobile: false } });
  const build = () => {
    data = {
      medias: Array.from({ length: 130 }, (_, k) => ({ id: 4000 + k, hashed_id: `h${k}abc`, name: `Lesson ${k}`, type: k % 20 ? 'Video' : 'Image', archived: k === 129, created: iso(T0 - (130 - k) * DAY), updated: iso(T0 - (130 - k) * DAY + 3600000), duration: k % 20 ? 60.5 + k : null, status: 'ready', description: '', progress: 1, thumbnail: { url: `https://embed-ssl.example.com/${k}.jpg`, width: 200, height: 120 }, project: { id: 10 + (k % 3), name: `Course ${k % 3}`, hashed_id: `p${k % 3}xyz` }, section: k % 2 ? 'Intro' : null })),
      projects: Array.from({ length: 3 }, (_, k) => ({ id: 10 + k, hashed_id: `p${k}xyz`, name: `Course ${k}`, description: null, mediaCount: 43 + (k === 0 ? 1 : 0), created: iso(T0 - 200 * DAY), updated: iso(T0 - DAY), public: k === 0, publicId: k === 0 ? 'pub0' : null, anonymousCanUpload: false, anonymousCanDownload: false })),
      events: Array.from({ length: 250 }, (_, k) => event(k)),
    };
  };
  build();

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { error: 'Invalid credentials' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { error: 'Rate limit exceeded' } };
    if (req.path === '/v1/account.json') return { json: { id: 1, name: 'Acme Academy', url: 'https://acme.wistia.com', mediaCount: 130 } };
    const p = { '/v1/medias.json': 'medias', '/v1/projects.json': 'projects', '/v1/stats/events.json': 'events' }[req.path];
    if (!p) return { status: 404, json: { error: 'Not found' } };
    const per = Number(req.query.get('per_page') ?? 100);
    if (!(per >= 1 && per <= 100)) return { status: 400, json: { error: 'per_page must be between 1 and 100' } };
    let rows = data[p];
    if (p === 'events') {
      const day = req.query.get('start_date');
      if (day) rows = rows.filter((e) => e.received_at.slice(0, 10) >= day);
      rows = rows.slice().sort((a, b) => b.received_at.localeCompare(a.received_at));
    }
    const n = Number(req.query.get('page') ?? 1);
    return { json: rows.slice((n - 1) * per, n * per) };
  };

  return {
    token: TOKEN,
    origin: ORIGIN,
    handler,
    // Seven new events and a new media.
    advance: () => {
      const now = Math.floor(Date.now() / 1000) * 1000;
      for (let k = 0; k < 7; k += 1) data.events.push(event(250 + k, now - (7 - k) * 60000));
      data.medias.push({ ...data.medias[0], id: 4130, hashed_id: 'h130abc', name: 'Holiday special', created: iso(now) });
    },
  };
};

module.exports = { createWistiaApi, ORIGIN };
