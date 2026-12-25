'use strict';
// Recorded Clicky analytics API for the tests, written by hand in the shape of
// Clicky's API documentation (clicky.com/help/api); NOT captured from a real
// site. Every name in it is made up.
//
// GET /api/stats/4 with site_id, sitekey, type, date (a day or "from,to"),
// output=json, limit and page. The answer is a list with one object per type:
// [{ type, dates: [{ date, items: [...] }] }], newest day first. Times are Unix
// seconds as text. A wrong key answers HTTP 200 with [{ error }]. One 429.

const ORIGIN = 'https://api.clicky.com';
const SITE = '101202';
const KEY = 'clicky_recorded_key';
const DAY = 86400000;
const day = (t) => new Date(t).toISOString().slice(0, 10);

const createClickyApi = () => {
  let calls = 0;
  const today = Math.floor(Date.now() / DAY) * DAY;
  const visitors = [];
  const actions = [];
  const addVisit = (k, t) => {
    const sid = `s${100000 + k}`;
    visitors.push({ time: String(Math.floor(t / 1000)), time_pretty: 'x', time_total: String(30 + k), ip_address: '203.0.113.9', uid: `u${k % 40}`, session_id: sid, actions: String(1 + (k % 3)), total_visits: String(1 + (k % 5)), landing_page: 'https://shop.example/', web_browser: 'Firefox', operating_system: 'Linux', screen_resolution: '1920x1080', language: 'en', referrer_url: k % 2 ? 'https://search.example/?q=shoes' : null, referrer_domain: k % 2 ? 'search.example' : null, referrer_search: k % 2 ? 'shoes' : null, geolocation: 'Skopje, MK', country_code: 'mk', latitude: '41.99', longitude: '21.43', hostname: null, organization: 'Example ISP', custom: k % 7 ? undefined : { plan: 'gold' } });
    for (let a = 0; a < 1 + (k % 3); a += 1) actions.push({ time: String(Math.floor(t / 1000) + a * 30), time_pretty: 'x', ip_address: '203.0.113.9', uid: `u${k % 40}`, session_id: sid, action_type: a ? 'click' : 'pageview', action_title: `Page ${a}`, action_url: `https://shop.example/p${a}`, referrer_url: null });
  };
  // 4 visits a day for 30 days, the last at 06:00 UTC today.
  for (let k = 0; k < 120; k += 1) addVisit(k, today - (29 - Math.floor(k / 4)) * DAY + (k % 4) * 3600000 + 3 * 3600000);
  const inRange = (q, t) => {
    const [from, to] = q.get('date').split(',');
    return day(t) >= from && day(t) <= (to || from);
  };
  const byDay = (rows) => {
    const out = new Map();
    for (const r of rows) { const d = day(Number(r.time) * 1000); if (!out.has(d)) out.set(d, []); out.get(d).push(r); }
    return [...out.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([date, items]) => ({ date, items }));
  };
  const handler = (req) => {
    const q = req.query;
    if (q.get('site_id') !== SITE || q.get('sitekey') !== KEY) return { json: [{ error: 'Invalid sitekey' }] };
    if (q.get('output') !== 'json') return { body: '<xml/>' };
    if (req.path !== '/api/stats/4') return { status: 404, json: [{ error: 'Not found' }] };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: [{ error: 'Too many requests' }] };
    const type = q.get('type');
    if (q.get('date') === 'today') return { json: [{ type, dates: [{ date: day(Date.now()), items: [{ value: '4' }] }] }] };
    if (type === 'visitors-list' || type === 'actions-list') {
      const rows = (type === 'visitors-list' ? visitors : actions).filter((r) => inRange(q, Number(r.time) * 1000));
      const limit = Number(q.get('limit') || 100);
      const page = Number(q.get('page') || 1);
      const slice = rows.slice().reverse().slice((page - 1) * limit, page * limit);
      return { json: [{ type, dates: byDay(slice) }] };
    }
    if ((type === 'visitors' || type === 'actions') && q.get('daily') === '1') {
      const [from, to] = q.get('date').split(',');
      const dates = [];
      for (let t = Date.parse(to); day(t) >= from; t -= DAY) {
        const rows = (type === 'visitors' ? visitors : actions).filter((r) => day(Number(r.time) * 1000) === day(t));
        dates.push({ date: day(t), items: [{ value: String(rows.length) }] });
      }
      return { json: [{ type, dates }] };
    }
    return { json: [{ error: `Unknown type ${type}` }] };
  };
  return { site: SITE, key: KEY, day, today, handler, advance: () => addVisit(120, today + 7 * 3600000) };
};

module.exports = { createClickyApi, ORIGIN };
