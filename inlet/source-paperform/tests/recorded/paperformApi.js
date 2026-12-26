'use strict';
// Recorded Paperform REST API (v1) for the tests, written by hand in the
// shape of Paperform's API reference (paperform.readme.io); NOT captured
// from a real account. Every name in it is made up.
//
// Bearer API key. Lists answer { status, results: { <things> }, total,
// has_more, limit, skip } and take limit (100 at most) and skip. Errors are
// { status: 'error', message }; one 429.

const ORIGIN = 'https://api.paperform.co';
const KEY = 'paperform_recorded_key';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString();

const createPaperformApi = () => {
  let calls = 0;
  const T0 = Date.now() - 30 * 24 * HOUR;
  const forms = [
    { id: '5f1a0001', slug: 'contact-us', custom_slug: null, title: 'Contact us', description: 'Say hello', url: 'https://contact-us.paperform.co', live: true, space_id: 4, tags: ['site'], submission_count: 212, created_at: iso(T0), updated_at: iso(T0) },
    { id: '5f1a0002', slug: 'rsvp', custom_slug: 'party', title: 'RSVP', description: '', url: 'https://party.paperform.co', live: false, space_id: null, tags: [], submission_count: 1, created_at: iso(T0), updated_at: iso(T0) },
  ];
  const subs = { '5f1a0001': [], '5f1a0002': [] };
  const add = (fid, k) => subs[fid].push({ id: `${fid}-s${k}`, form_id: fid, data: { name: `Visitor ${k}`, email: `visitor${k}@mail.example`, rating: (k % 5) + 1 }, device: { type: k % 2 ? 'desktop' : 'mobile', device: 'Mac', browser: 'Chrome' }, charge: k % 10 ? null : { total: 25, currency: 'usd' }, created_at: iso(T0 + k * HOUR), created_at_utc: iso(T0 + k * HOUR) });
  for (let k = 0; k < 212; k += 1) add('5f1a0001', k);
  add('5f1a0002', 0);
  const spaces = [{ id: 4, name: 'Website', created_at: iso(T0), updated_at: iso(T0) }];
  const page = (key, rows, q) => {
    const limit = Math.min(Number(q.get('limit') || 20), 100);
    const skip = Number(q.get('skip') || 0);
    return { json: { status: 'ok', results: { [key]: rows.slice(skip, skip + limit) }, total: rows.length, has_more: skip + limit < rows.length, limit, skip } };
  };
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${KEY}`) return { status: 401, json: { status: 'error', message: 'Unauthenticated.' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { status: 'error', message: 'Too Many Attempts.' } };
    if (req.path === '/v1/forms') return page('forms', forms, req.query);
    if (req.path === '/v1/spaces') return page('spaces', spaces, req.query);
    const m = req.path.match(/^\/v1\/forms\/([^/]+)\/submissions$/);
    if (m && subs[m[1]]) return page('submissions', subs[m[1]], req.query);
    return { status: 404, json: { status: 'error', message: 'Not found.' } };
  };
  return { handler, advance: () => add('5f1a0002', 1) };
};

module.exports = { createPaperformApi, ORIGIN };
