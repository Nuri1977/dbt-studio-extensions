'use strict';
// Recorded SmartRecruiters API (api.smartrecruiters.com) for the tests,
// written by hand from SmartRecruiters' API reference
// (developers.smartrecruiters.com), in the shape it documents. NOT captured
// from a real company: every record here is sample data made up for the tests.
//
// The key goes in X-SmartToken; a wrong one is a 401 { code, message }. Lists
// answer { limit, nextPageId, totalFound, content } and take limit (at most
// 100) and pageId. Candidates take updatedAfter. One 429.

const ORIGIN = 'https://api.smartrecruiters.com';
const KEY = 'DCRA1-recordedsmarttoken00000001';
const DAY = 86400000;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const iso = (t) => new Date(t).toISOString();
const STATUSES = ['NEW', 'IN_REVIEW', 'INTERVIEW', 'OFFER', 'HIRED', 'REJECTED'];

const createSmartrecruitersApi = () => {
  let data;
  let calls = 0;
  // Candidate k was updated 4 hours after k-1, from 2 days before the start date.
  const candidate = (k, at = T0 - 2 * DAY + k * 4 * 3600000) => ({ id: `c0ffee00-0000-4000-8000-${String(k).padStart(12, '0')}`, internal: k % 20 === 0, firstName: 'Applicant', lastName: String(k), email: `applicant${k}@example.com`, phoneNumber: null, location: { city: 'Skopje', country: 'mk' }, web: {}, createdOn: iso(at - 5 * DAY), updatedOn: iso(at), primaryAssignment: { job: { id: `job-${k % 150}`, title: `Engineer ${k % 150}` }, status: STATUSES[k % 6], subStatus: k % 6 === 2 ? 'Onsite' : null, startsOn: null }, secondaryAssignments: [] });
  const build = () => {
    data = {
      jobs: Array.from({ length: 150 }, (_, k) => ({ id: `job-${k}`, title: `Engineer ${k}`, refNumber: `REF${1000 + k}`, createdOn: iso(T0 - (150 - k) * DAY), updatedOn: iso(T0 - (150 - k) * DAY + DAY), lastActivityOn: iso(T0 - k * 3600000), department: { id: `d${k % 4}`, label: ['Engineering', 'Sales', 'Support', 'Finance'][k % 4] }, location: { city: k % 3 ? 'Skopje' : 'Berlin', country: k % 3 ? 'mk' : 'de', remote: k % 5 === 0 }, status: k % 10 ? 'SOURCING' : 'FILLED', postingStatus: k % 7 ? 'PUBLIC' : 'INTERNAL', creator: { id: 'u1' } })),
      candidates: Array.from({ length: 450 }, (_, k) => candidate(k)),
      users: Array.from({ length: 12 }, (_, k) => ({ id: `u${k}`, email: `recruiter${k}@example.com`, firstName: 'Recruiter', lastName: String(k), role: k === 0 ? 'ADMINISTRATOR' : 'EMPLOYEE', active: k !== 11, updatedOn: iso(T0 - k * DAY) })),
    };
  };
  build();

  const handler = (req) => {
    if (req.headers['x-smarttoken'] !== KEY) return { status: 401, json: { code: 'UNAUTHORIZED', message: 'Invalid SmartToken' } };
    calls += 1;
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { code: 'TOO_MANY_REQUESTS', message: 'Rate limit exceeded' } };
    const p = req.path.replace(/^\//, '').replace(/\/+$/, '');
    if (!data[p]) return { status: 404, json: { code: 'NOT_FOUND', message: 'Not found' } };
    const limit = Number(req.query.get('limit') ?? 10);
    if (!(limit >= 1 && limit <= 100)) return { status: 400, json: { code: 'BAD_REQUEST', message: 'limit must be between 1 and 100' } };
    let rows = data[p];
    const after = req.query.get('updatedAfter');
    if (p === 'candidates' && after) rows = rows.filter((c) => Date.parse(c.updatedOn) >= Date.parse(after));
    const from = req.query.get('pageId') ? Number(Buffer.from(req.query.get('pageId'), 'base64').toString()) : 0;
    const more = from + limit < rows.length;
    return { json: { limit, nextPageId: more ? Buffer.from(String(from + limit)).toString('base64') : null, totalFound: rows.length, content: rows.slice(from, from + limit) } };
  };

  return {
    key: KEY,
    origin: ORIGIN,
    handler,
    // Five new candidates, and a candidate moved on to an offer.
    advance: () => {
      const now = Math.floor(Date.now() / 1000) * 1000;
      for (let k = 0; k < 5; k += 1) data.candidates.push(candidate(450 + k, now - (6 - k) * 60000));
      Object.assign(data.candidates[100], { updatedOn: iso(now - 30000), primaryAssignment: { ...data.candidates[100].primaryAssignment, status: 'OFFER' } });
    },
  };
};

module.exports = { createSmartrecruitersApi, ORIGIN };
