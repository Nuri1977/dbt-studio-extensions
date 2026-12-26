'use strict';
// Recorded Formstack REST API (v2) for the tests, written by hand in the shape
// of Formstack's API reference (developers.formstack.com); NOT captured from a
// real account. Every name in it is made up.
//
// Bearer token. GET /form.json answers { forms, total }; GET
// /form/{id}/submission.json answers { submissions, total, pages } and takes
// page, per_page, sort and min_time ("YYYY-MM-DD HH:MM:SS"). Ids come as text.
// Errors are { status, error }; one 429.

const ORIGIN = 'https://www.formstack.com';
const TOKEN = 'formstack_recorded_token';
const DAY = 24 * 3600000;
const stamp = (t) => new Date(t).toISOString().replace('T', ' ').slice(0, 19);

const createFormstackApi = () => {
  let calls = 0;
  const T0 = Date.now() - 400 * DAY;
  const forms = [{ id: '5001', name: 'Contact us', folder: '0', views: '900', submissions: '150', submissions_unread: '3', last_submission_time: stamp(T0), url: 'https://acme.formstack.example/forms/contact', inactive: false, encrypted: false, timezone: 'US/Eastern', created: stamp(T0), updated: stamp(T0) },
    { id: '5002', name: 'Event sign-up', folder: '7', views: '40', submissions: '20', submissions_unread: '0', last_submission_time: stamp(T0), url: 'https://acme.formstack.example/forms/event', inactive: true, encrypted: false, timezone: 'US/Eastern', created: stamp(T0), updated: stamp(T0) }];
  const subs = { 5001: [], 5002: [] };
  let next = 9000;
  const add = (form, k) => { next += 1; subs[form].push({ id: String(next), timestamp: stamp(T0 + k * 2 * DAY), user_agent: 'Mozilla/5.0', remote_addr: '203.0.113.7', latitude: '40.7', longitude: '-74.0', read: k % 2 ? '1' : '0', data: { 7001: { field: '7001', value: `Name ${k}` } } }); };
  for (let k = 0; k < 150; k += 1) add(5001, k);
  for (let k = 0; k < 20; k += 1) add(5002, k);
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { status: 'error', error: 'Invalid access token' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { status: 'error', error: 'Rate limit exceeded' } };
    const size = Math.min(Number(req.query.get('per_page') || 25), 100);
    const p = Number(req.query.get('page') || 1);
    if (req.path === '/api/v2/form.json') return { json: { forms: forms.slice((p - 1) * size, p * size), total: forms.length } };
    const m = req.path.match(/^\/api\/v2\/form\/(\d+)\/submission\.json$/);
    if (m && subs[m[1]]) {
      const min = req.query.get('min_time') || '';
      const rows = subs[m[1]].filter((s) => s.timestamp >= min);
      return { json: { submissions: rows.slice((p - 1) * size, p * size), total: rows.length, pages: Math.ceil(rows.length / size) } };
    }
    return { status: 404, json: { status: 'error', error: 'Not found' } };
  };
  return { token: TOKEN, handler, advance: () => add(5001, 151) };
};

module.exports = { createFormstackApi, ORIGIN };
