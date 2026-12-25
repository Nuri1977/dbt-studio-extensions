'use strict';
// Recorded Fathom Analytics v1 API for the tests, written by hand in the shape
// of Fathom's API docs (usefathom.com/api); NOT captured from a real account.
// Every name in it is made up.
//
// Bearer key. Lists take limit and starting_after and answer
// { object: 'list', has_more, data }. /aggregations answers a plain list of
// rows whose numbers are text. Errors are { error }; one 429 on the way.

const ORIGIN = 'https://api.usefathom.com';
const KEY = 'fathom_recorded_key';
const DAY = 86400000;
const day = (t) => new Date(t).toISOString().slice(0, 10);

const createFathomApi = () => {
  let calls = 0;
  const today = Math.floor(Date.now() / DAY) * DAY;
  const sites = [{ id: 'ABCDEF', object: 'site', name: 'Shop', sharing: 'none', created_at: '2025-01-02 10:00:00' }, { id: 'GHIJKL', object: 'site', name: 'Blog', sharing: 'public', created_at: '2025-03-04 11:00:00' }];
  const events = { ABCDEF: [], GHIJKL: [] };
  const addEvent = (s, k) => events[s].push({ id: `${s.toLowerCase()}-ev${k}`, object: 'event', name: `Signup ${k}`, created_at: '2025-05-06 12:00:00' });
  for (const s of Object.keys(events)) for (const k of [1, 2, 3]) addEvent(s, k);
  let bump = 0;
  const nums = (d, k) => { const v = 10 + ((d / DAY) % 17) + k + (d === today ? bump : 0); return { visits: String(v), uniques: String(v - 2), pageviews: String(v * 3), avg_duration: String(41.5), bounce_rate: String(0.4) }; };
  const days = (from, to) => {
    const out = [];
    for (let d = Math.max(Date.parse(from.slice(0, 10)), today - 59 * DAY); d <= Math.min(Date.parse(to.slice(0, 10)), today); d += DAY) out.push(d);
    return out;
  };
  const list = (rows, q) => {
    const after = q.get('starting_after');
    const lim = Number(q.get('limit') || 10);
    const i = after ? rows.findIndex((r) => r.id === after) + 1 : 0;
    return { json: { object: 'list', url: '/v1/x', has_more: i + lim < rows.length, data: rows.slice(i, i + lim) } };
  };
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${KEY}`) return { status: 401, json: { error: 'Unauthenticated' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { error: 'Too many attempts' } };
    const p = req.path.replace('/v1', '');
    const q = req.query;
    if (p === '/account') return { json: { id: 1, object: 'account', name: 'Acme Media', email: 'owner@acme.example' } };
    if (p === '/sites') return list(sites, q);
    const ev = p.match(/^\/sites\/([A-Z]+)\/events$/);
    if (ev) return list(events[ev[1]] || [], q);
    if (p === '/aggregations') {
      if (q.get('entity') !== 'pageview' || q.get('date_grouping') !== 'day') return { status: 400, json: { error: 'Bad query' } };
      const ds = days(q.get('date_from'), q.get('date_to'));
      const g = q.get('field_grouping');
      const rows = [];
      for (const d of ds) {
        if (!g) rows.push({ ...nums(d, 0), date: day(d) });
        else if (g === 'hostname,pathname') ['/', '/pricing', '/blog/hello'].forEach((path, k) => rows.push({ ...nums(d, k), date: day(d), hostname: 'https://shop.example', pathname: path }));
        else if (g === 'referrer_hostname') ['https://search.example', ''].forEach((h, k) => rows.push({ ...nums(d, k), date: day(d), referrer_hostname: h }));
      }
      return { json: rows };
    }
    return { status: 404, json: { error: 'Not found' } };
  };

  return {
    key: KEY,
    today,
    day,
    handler,
    // More visits today, and a new event on the shop.
    advance: () => { bump = 100; addEvent('ABCDEF', 4); },
  };
};

module.exports = { createFathomApi, ORIGIN };
