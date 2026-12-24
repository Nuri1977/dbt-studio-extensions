'use strict';
// Recorded 15Five public API for the tests, written by hand in the shape of
// 15Five's API reference (my.15five.com/api/public); NOT captured from a real
// company. Every name in it is made up.
//
// https://my.15five.com/api/public with "Authorization: Bearer <api key>".
// Lists end in a slash, take page and page_size (at most 100) and answer
// { count, next, previous, results }, next a full link or null. Check-ins
// (/report/) take created_on_start (YYYY-MM-DD). Errors are { detail }; one
// 429 on the way.

const ORIGIN = 'https://my.15five.com';
const KEY = 'fifteenfive_recorded_key';
const DAY = 86400000;

const iso = (t) => new Date(t).toISOString();
const day = (t) => iso(t).slice(0, 10);

const createFifteenFiveApi = () => {
  let calls = 0;
  const MIDNIGHT = Math.floor(Date.now() / DAY) * DAY;
  const users = Array.from({ length: 140 }, (_, k) => ({ id: 100 + k, email: `p${k}@acme.example`, first_name: `First${k}`, last_name: `Last${k}`, title: 'Engineer', is_active: k % 14 !== 0, reviewer: k ? { id: 100, url: '/api/public/user/100/' } : null, location: 'Remote', start_date: '2024-09-01', create_ts: iso(MIDNIGHT - 500 * DAY) }));
  // 210 check-ins, three a day over the last 70 days, the newest today.
  const report = (k, t) => ({ id: 5000 + k, user: { id: 100 + (k % 140) }, reviewer: { id: 100 }, pulse: 1 + (k % 5), is_draft: k % 9 === 0, submit_ts: iso(t + 3600000), review_ts: k % 2 ? iso(t + 2 * 3600000) : null, create_ts: iso(t) });
  const reports = Array.from({ length: 210 }, (_, k) => report(k, MIDNIGHT - (69 - Math.floor(k / 3)) * DAY + 600000 * (k % 3)));
  const data = {
    user: users,
    group: Array.from({ length: 5 }, (_, k) => ({ id: 10 + k, name: `Team ${k}`, description: '', create_ts: iso(MIDNIGHT - 300 * DAY) })),
    report: reports,
    'high-five': Array.from({ length: 35 }, (_, k) => ({ id: 800 + k, text: 'Great demo! #teamwork', creator: { id: 100 + k }, receivers: [{ id: 101 + k }], create_ts: iso(MIDNIGHT - k * DAY) })),
    objective: Array.from({ length: 25 }, (_, k) => ({ id: 900 + k, description: `Objective ${k}`, user: { id: 100 + k }, status: k % 3 ? 'on_track' : 'behind', percentage_complete: k * 4, start_ts: iso(MIDNIGHT - 80 * DAY), end_ts: iso(MIDNIGHT + 10 * DAY), create_ts: iso(MIDNIGHT - 80 * DAY) })),
  };

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${KEY}`) return { status: 401, json: { detail: 'Invalid token.' } };
    calls += 1;
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { detail: 'Request was throttled.' } };
    const m = /^\/api\/public\/([a-z-]+)\/$/.exec(req.path);
    let rows = m && data[m[1]];
    if (!rows) return { status: 404, json: { detail: 'Not found.' } };
    const size = Number(req.query.get('page_size') || 20);
    if (size > 100) return { status: 400, json: { detail: 'page_size must be at most 100' } };
    const since = req.query.get('created_on_start');
    if (m[1] === 'report' && since) {
      if (!/^\d{4}-\d\d-\d\d$/.test(since)) return { status: 400, json: { detail: 'created_on_start must be a date' } };
      rows = rows.filter((r) => r.create_ts.slice(0, 10) >= since);
    }
    const page = Number(req.query.get('page') || 1);
    const link = (p) => { const q = new URLSearchParams(req.query); q.set('page', String(p)); return `${ORIGIN}${req.path}?${q}`; };
    return { json: { count: rows.length, next: page * size < rows.length ? link(page + 1) : null, previous: page > 1 ? link(page - 1) : null, results: rows.slice((page - 1) * size, page * size) } };
  };

  return {
    key: KEY,
    handler,
    // A new check-in today.
    advance: () => { reports.push(report(210, MIDNIGHT + 3 * 600000)); },
  };
};

module.exports = { createFifteenFiveApi, ORIGIN, day };
