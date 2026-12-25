'use strict';
// Recorded Simple Analytics Stats API (version 6) for the tests, written by
// hand in the shape of its docs (docs.simpleanalytics.com/api); NOT captured
// from a real website. Every name in it is made up.
//
// GET /<hostname>.json with Api-Key and User-Id headers, version, fields,
// start, end and timezone. Asked fields come back as top level keys:
// histogram [{ date, pageviews, visitors }], and pages, referrers, countries
// [{ value, pageviews, visitors }]. Errors are { ok: false, error }; one 429.

const ORIGIN = 'https://simpleanalytics.com';
const KEY = 'sa_api_key_recorded';
const USER = 'sa_user_id_recorded';
const DAY = 86400000;
const day = (t) => new Date(t).toISOString().slice(0, 10);

const createSimpleApi = () => {
  let calls = 0;
  const today = Math.floor(Date.now() / DAY) * DAY;
  let bump = 0;
  const pv = (d, k) => 20 + ((d / DAY) % 13) + k * 2 + (d === today ? bump : 0);
  const dims = { pages: ['/', '/pricing', '/docs'], referrers: ['search.example', 'news.example'], countries: ['US', 'DE', 'MK'] };
  const handler = (req) => {
    if (req.headers['api-key'] !== KEY || req.headers['user-id'] !== USER) return { status: 401, json: { ok: false, error: 'Invalid API key or user ID' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { ok: false, error: 'Too many requests' } };
    if (req.path !== '/shop.example.json') return { status: 404, json: { ok: false, error: 'Website not found' } };
    const q = req.query;
    const from = Math.max(Date.parse(q.get('start')), today - 89 * DAY);
    const to = Math.min(Date.parse(q.get('end')), today);
    const ds = [];
    for (let d = from; d <= to; d += DAY) ds.push(d);
    const out = { ok: true, hostname: 'shop.example', start: q.get('start'), end: q.get('end'), version: 6, timezone: q.get('timezone') };
    for (const f of q.get('fields').split(',')) {
      if (f === 'pageviews') out.pageviews = ds.reduce((s, d) => s + pv(d, 0), 0);
      if (f === 'histogram') out.histogram = ds.map((d) => ({ date: day(d), pageviews: pv(d, 0), visitors: pv(d, 0) - 5 }));
      if (dims[f]) out[f] = dims[f].map((value, k) => ({ value, pageviews: ds.reduce((s, d) => s + pv(d, k), 0), visitors: ds.reduce((s, d) => s + pv(d, k) - 3, 0) }));
    }
    return { json: out };
  };
  return { key: KEY, user: USER, today, day, handler, advance: () => { bump = 50; } };
};

module.exports = { createSimpleApi, ORIGIN };
