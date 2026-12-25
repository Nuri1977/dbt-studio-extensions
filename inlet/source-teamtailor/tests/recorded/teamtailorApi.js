'use strict';
// Recorded Teamtailor API for the tests, written by hand in the shape of
// Teamtailor's API reference (docs.teamtailor.com); NOT captured from a real
// company. Every name in it is made up.
//
// "Authorization: Token token=<key>" and an X-Api-Version header. JSON:API:
// { data: [{ id, type, attributes, relationships }], links: { next } }, with
// attribute names in kebab case. page[size] is at most 30, page[number]
// counts from 1. Candidates and job applications take
// filter[updated-at][from]. Errors are { errors: [{ title, detail }] }; one
// 429 on the way.

const ORIGIN = 'https://api.teamtailor.com';
const KEY = 'tt_recorded_key';
const HOUR = 3600000;
const DAY = 24 * HOUR;
const iso = (t) => new Date(t).toISOString();

const createTeamtailorApi = () => {
  let calls = 0;
  const MIDNIGHT = Math.floor(Date.now() / DAY) * DAY;
  const one = (type, id) => ({ data: id === null ? null : { type, id: String(id) } });
  const candidate = (k, t) => ({ id: String(k), type: 'candidates', attributes: { 'first-name': `Cand${k}`, 'last-name': 'Example', email: `cand${k}@mail.example`, phone: null, 'linkedin-url': null, pitch: 'Hello', sourced: k % 4 === 0, 'referring-site': 'careers', internal: false, unsubscribed: false, tags: k % 3 ? [] : ['senior'], 'created-at': iso(t - 5 * DAY), 'updated-at': iso(t) }, links: { self: `${ORIGIN}/v1/candidates/${k}` } });
  const application = (k, t) => ({ id: String(500 + k), type: 'job-applications', attributes: { 'cover-letter': null, sourced: false, 'referring-site': 'careers', 'rejected-at': k % 5 === 1 ? iso(t) : null, 'changed-stage-at': iso(t), 'created-at': iso(t - 2 * DAY), 'updated-at': iso(t) }, relationships: { candidate: one('candidates', k), job: one('jobs', k % 4), stage: one('stages', k % 3) } });
  // 120 candidates and applications, changed one every 18 hours (the newest today).
  const candidates = Array.from({ length: 120 }, (_, k) => candidate(k, MIDNIGHT - (119 - k) * 18 * HOUR + HOUR));
  const applications = Array.from({ length: 120 }, (_, k) => application(k, MIDNIGHT - (119 - k) * 18 * HOUR + HOUR));
  const jobs = Array.from({ length: 4 }, (_, k) => ({ id: String(k), type: 'jobs', attributes: { title: ['Barista', 'Chef', 'Manager', 'Driver'][k], status: k === 3 ? 'archived' : 'open', 'employment-type': 'fulltime', 'employment-level': 'none', 'remote-status': 'none', currency: 'SEK', 'salary-time-unit': 'monthly', 'min-salary': 30000, 'max-salary': 40000, internal: false, tags: [], 'start-date': null, 'end-date': null, 'created-at': iso(MIDNIGHT - 200 * DAY), 'updated-at': iso(MIDNIGHT - 3 * DAY) }, relationships: { department: one('departments', k % 2), location: one('locations', 0) }, links: { 'careersite-job-url': `https://career.example.com/jobs/${k}` } }));
  const stages = Array.from({ length: 3 }, (_, k) => ({ id: String(k), type: 'stages', attributes: { name: ['Inbox', 'Interview', 'Hired'][k], 'stage-type': ['inbox', 'in_process', 'hired'][k], 'row-order': k, 'active-job-applications-count': 10 - k, 'rejected-job-applications-count': k }, relationships: { job: one('jobs', 0) } }));
  const users = Array.from({ length: 3 }, (_, k) => ({ id: String(k), type: 'users', attributes: { name: `Recruiter ${k}`, email: `rec${k}@company.example`, role: k ? 'user' : 'admin', title: 'Recruiter', visible: true, 'created-at': iso(MIDNIGHT - 400 * DAY), 'updated-at': iso(MIDNIGHT - 4 * DAY) } }));
  const departments = ['Kitchen', 'Front'].map((name, k) => ({ id: String(k), type: 'departments', attributes: { name } }));
  const locations = [{ id: '0', type: 'locations', attributes: { name: 'Stockholm', city: 'Stockholm', country: 'Sweden', zip: '111 22', address: 'Main street 1', headquarters: true, lat: 59.33, long: 18.06 } }];

  const list = (req, rows) => {
    const size = Number(req.query.get('page[size]') || 10);
    if (size > 30) return { status: 400, json: { errors: [{ title: 'Bad request', detail: 'page[size] must be 30 or less' }] } };
    let kept = rows;
    const from = req.query.get('filter[updated-at][from]');
    if (from) {
      if (Number.isNaN(Date.parse(from))) return { status: 400, json: { errors: [{ title: 'Bad request', detail: 'filter is not a date' }] } };
      kept = kept.filter((r) => r.attributes['updated-at'] >= iso(Date.parse(from)));
    }
    const page = Number(req.query.get('page[number]') || 1);
    const next = new URLSearchParams(req.query);
    next.set('page[number]', String(page + 1));
    return { json: { data: kept.slice((page - 1) * size, page * size), links: { next: page * size < kept.length ? `${ORIGIN}${req.path}?${next}` : null }, meta: { 'record-count': kept.length } } };
  };

  const handler = (req) => {
    if (req.headers.authorization !== `Token token=${KEY}`) return { status: 401, json: { errors: [{ status: '401', title: 'Unauthorized', detail: 'Invalid API key' }] } };
    if (req.headers['x-api-version'] !== '20240404') return { status: 406, json: { errors: [{ title: 'Not acceptable', detail: 'X-Api-Version missing' }] } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { errors: [{ title: 'Too many requests' }] } };
    if (req.path === '/v1/company') return { json: { data: { id: 'c1', type: 'companies', attributes: { name: 'Hippo Coffee' } } } };
    const route = { '/v1/candidates': candidates, '/v1/job-applications': applications, '/v1/jobs': jobs, '/v1/stages': stages, '/v1/users': users, '/v1/departments': departments, '/v1/locations': locations }[req.path];
    if (route) return list(req, route);
    return { status: 404, json: { errors: [{ title: 'Not found' }] } };
  };

  return {
    key: KEY,
    handler,
    // A new candidate applies.
    advance: () => {
      candidates.push(candidate(120, MIDNIGHT + 3 * HOUR));
      applications.push(application(120, MIDNIGHT + 3 * HOUR));
    },
  };
};

module.exports = { createTeamtailorApi, ORIGIN };
