'use strict';
// Recorded Umami Cloud API for the tests, written by hand in the shape of
// Umami's API docs (umami.is/docs/api); NOT captured from a real account.
// Every name in it is made up.
//
// x-umami-api-key header. Lists take page and pageSize and answer
// { data, count, page, pageSize }, newest first. /pageviews answers
// { pageviews: [{ x, y }], sessions: [{ x, y }] }, x as 'YYYY-MM-DD 00:00:00'.
// Times in the query are startAt and endAt in milliseconds. Errors are
// { error: { message } }; one 429 on the way.

const ORIGIN = 'https://api.umami.is';
const KEY = 'umami_recorded_key';
const DAY = 86400000;
const HOUR = 3600000;
const day = (t) => new Date(t).toISOString().slice(0, 10);
const iso = (t) => new Date(t).toISOString();

const createUmamiApi = () => {
  let calls = 0;
  const today = Math.floor(Date.now() / DAY) * DAY;
  const T0 = today - 20 * DAY;
  const websites = ['a1', 'b2'].map((k, i) => ({ id: `0f6c${k}-site`, name: `Site ${i + 1}`, domain: `site${i + 1}.example`, shareId: null, teamId: null, userId: 'u-1', resetAt: null, createdAt: '2025-01-01T00:00:00.000Z', updatedAt: '2025-02-01T00:00:00.000Z', deletedAt: null }));
  const sessions = {};
  const events = {};
  const addSession = (w, k) => sessions[w].push({ id: `${w}-s${k}`, websiteId: w, hostname: 'site.example', browser: 'firefox', os: 'Linux', device: 'desktop', screen: '1920x1080', language: 'en-US', country: 'MK', subdivision1: 'MK-85', city: 'Skopje', visits: 1, views: 1 + (k % 4), firstAt: iso(T0 + k * 4 * HOUR), lastAt: iso(T0 + k * 4 * HOUR + 600000), createdAt: iso(T0 + k * 4 * HOUR) });
  const addEvent = (w, k) => events[w].push({ id: `${w}-e${k}`, websiteId: w, sessionId: `${w}-s${Math.floor(k / 2)}`, createdAt: iso(T0 + k * 2 * HOUR), urlPath: `/p${k % 5}`, urlQuery: '', referrerPath: '', referrerQuery: '', referrerDomain: k % 3 ? '' : 'search.example', pageTitle: `Page ${k % 5}`, eventType: k % 10 ? 1 : 2, eventName: k % 10 ? null : 'signup' });
  for (const w of websites) {
    sessions[w.id] = [];
    events[w.id] = [];
    for (let k = 0; k < 120; k += 1) addSession(w.id, k);
    for (let k = 0; k < 230; k += 1) addEvent(w.id, k);
  }
  let bump = 0;
  const y = (d, k) => 50 + ((d / DAY) % 9) + k + (d === today ? bump : 0);
  const list = (rows, q) => {
    const page = Number(q.get('page') || 1);
    const pageSize = Number(q.get('pageSize') || 20);
    return { json: { data: rows.slice((page - 1) * pageSize, page * pageSize), count: rows.length, page, pageSize } };
  };
  const inWindow = (rows, q) => rows.filter((r) => Date.parse(r.createdAt) >= Number(q.get('startAt')) && Date.parse(r.createdAt) <= Number(q.get('endAt'))).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const handler = (req) => {
    if (req.headers['x-umami-api-key'] !== KEY) return { status: 401, json: { error: { message: 'Unauthorized', code: 'unauthorized', status: 401 } } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { error: { message: 'Too many requests' } } };
    const p = req.path.replace('/v1', '');
    const q = req.query;
    if (p === '/websites') return list(websites, q);
    const m = p.match(/^\/websites\/([^/]+)\/(pageviews|sessions|events)$/);
    if (!m || !sessions[m[1]]) return { status: 404, json: { error: { message: 'Not found' } } };
    if (m[2] === 'sessions') return list(inWindow(sessions[m[1]], q), q);
    if (m[2] === 'events') return list(inWindow(events[m[1]], q), q);
    if (q.get('unit') !== 'day') return { status: 400, json: { error: { message: 'Bad unit' } } };
    const ds = [];
    for (let d = Math.max(Math.floor(Number(q.get('startAt')) / DAY) * DAY, today - 59 * DAY); d <= Math.min(Number(q.get('endAt')), today); d += DAY) ds.push(d);
    return { json: { pageviews: ds.map((d) => ({ x: `${day(d)} 00:00:00`, y: y(d, 20) })), sessions: ds.map((d) => ({ x: `${day(d)} 00:00:00`, y: y(d, 0) })) } };
  };
  return {
    key: KEY,
    today,
    day,
    handler,
    // More pageviews today, a new session and two new events on the first site.
    advance: () => { bump = 30; addSession(websites[0].id, 120); addEvent(websites[0].id, 230); addEvent(websites[0].id, 231); },
  };
};

module.exports = { createUmamiApi, ORIGIN };
