'use strict';
// Recorded Mouseflow REST API for the tests, written by hand in the shape of
// Mouseflow's API documentation (api-docs.mouseflow.com); NOT captured from a
// real account. Every name in it is made up.
//
// Basic sign-in with the account email and an API key. /websites answers a
// list; recordings answer { recordings, chart, count } and take fromDate,
// toDate, limit and offset; the page list answers { pages, count }; forms a
// list. Errors are { message }; one 429.

const ORIGIN = 'https://api-us.mouseflow.com';
const EMAIL = 'owner@shop.example';
const KEY = 'mouseflow_recorded_key';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString();

const createMouseflowApi = () => {
  let calls = 0;
  const T0 = Date.now() - 20 * 24 * HOUR;
  const websites = [{ id: 'w-a1', name: 'shop.example', created: iso(T0 - 90 * 24 * HOUR), status: 'Recording', readOnly: false, cdnDomainName: 'cdn.shop.example', isDemo: false }, { id: 'w-b2', name: 'blog.example', created: iso(T0 - 60 * 24 * HOUR), status: 'Paused', readOnly: false, isDemo: false }];
  const recordings = { 'w-a1': [], 'w-b2': [] };
  const add = (w, k, t) => recordings[w].push({ id: `${w}-r${k}`, token: `tk${k}`, created: iso(t), lastActivity: iso(t + 120000), pages: 1 + (k % 4), duration: 60000 + k, engagementTime: 40000, friction: k % 3 ? 0 : 1.5, country: 'mk', city: 'Skopje', lang: 'en', userAgent: 'x', browser: 'Chrome', browserVersion: '130', os: 'Windows', osVersion: '11', device: k % 2 ? 'Desktop' : 'Phone', referrer: '', referrerType: 'direct', screenRes: '1920x1080', entry: '/', entryPage: '/', tags: k % 5 ? [] : ['converted'], variables: k % 5 ? {} : { plan: 'pro' }, watched: false, starred: k === 3, visitorId: `v${k % 30}`, playbackUrl: 'x' });
  for (let k = 0; k < 130; k += 1) add('w-a1', k, T0 + k * HOUR);
  for (let k = 0; k < 20; k += 1) add('w-b2', k, T0 + k * 2 * HOUR);
  const toTime = (s) => Date.parse(/Z|[+-]\d\d:?\d\d$/.test(s) ? s : `${s.length === 10 ? `${s}T00:00:00` : s}Z`);
  const handler = (req) => {
    const want = `Basic ${Buffer.from(`${EMAIL}:${KEY}`).toString('base64')}`;
    if (req.headers.authorization !== want) return { status: 401, json: { message: 'Invalid credentials' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'Too many requests' } };
    const q = req.query;
    if (req.path === '/websites') return { json: websites };
    const m = /^\/websites\/([^/]+)\/(recordings|pagelist|forms)$/.exec(req.path);
    if (!m || !recordings[m[1]]) return { status: 404, json: { message: 'Not found' } };
    if (m[2] === 'forms') return { json: m[1] === 'w-a1' ? [{ id: 'f-1', name: 'Checkout', url: '/checkout', created: iso(T0), fields: [{ name: 'email' }, { name: 'card' }] }] : [] };
    if (m[2] === 'pagelist') return { json: { pages: m[1] === 'w-a1' ? ['/', '/shoes', '/checkout'].map((u, i) => ({ displayUrl: u, title: `Page ${i}`, views: 100 - i * 30, visitTime: 20.5, engagementTime: 12, renderTime: 0.8, scroll: 55, clicks: 40 - i, friction: 0.2 })) : [], count: 3 } };
    const from = toTime(q.get('fromDate'));
    const to = toTime(q.get('toDate'));
    const rows = recordings[m[1]].filter((r) => Date.parse(r.created) >= from && Date.parse(r.created) <= to).reverse();
    const at = Number(q.get('offset') || 0);
    const limit = Math.min(Number(q.get('limit') || 50), 100);
    return { json: { recordings: rows.slice(at, at + limit), chart: {}, count: rows.length } };
  };
  return { email: EMAIL, key: KEY, handler, advance: () => add('w-a1', 130, Date.now() - 1000) };
};

module.exports = { createMouseflowApi, ORIGIN };
