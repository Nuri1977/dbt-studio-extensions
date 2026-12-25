'use strict';
// Recorded Manatal Open API (v3) for the tests, written by hand in the shape
// of Manatal's API reference (developers.manatal.com); NOT captured from a
// real account. Every name in it is made up.
//
// "Authorization: Token <key>". Lists end in a slash, take page and
// page_size (at most 100) and answer { count, next, previous, results }.
// Errors are { detail }; one 429 on the way.

const ORIGIN = 'https://api.manatal.com';
const KEY = 'recorded-manatal-key';
const DAY = 86400000;
const iso = (t) => new Date(t).toISOString();

const createManatalApi = () => {
  let calls = 0;
  const T0 = Date.parse('2026-04-01T00:00:00Z');
  const stamp = (t) => ({ created_at: iso(t), updated_at: iso(t + DAY) });
  const candidate = (k) => ({ id: 40000 + k, full_name: `Candidate ${k}`, email: `c${k}@mail.example`, source_type: ['applied', 'sourced', 'referral'][k % 3], current_company: `Company ${k % 17}`, current_position: 'Engineer', owner: 11, creator: 11, address: 'Singapore', latest_degree: 'BSc', tags: k % 8 ? [] : ['shortlist'], ...stamp(T0 + k * DAY / 4) });
  const data = {
    candidates: Array.from({ length: 245 }, (_, k) => candidate(k)),
    organizations: Array.from({ length: 7 }, (_, k) => ({ id: 300 + k, name: `Client ${k}`, external_id: '', website: '', industry: 'Software', owner: 11, ...stamp(T0) })),
    contacts: Array.from({ length: 10 }, (_, k) => ({ id: 500 + k, full_name: `Contact ${k}`, email: `h${k}@client.example`, position: 'HR lead', organization: 300 + (k % 7), owner: 11, ...stamp(T0) })),
    jobs: Array.from({ length: 12 }, (_, k) => ({ id: 700 + k, position_name: `Role ${k}`, organization: 300 + (k % 7), status: k % 5 === 4 ? 'closed' : 'active', headcount: 1 + (k % 3), owner: 11, address: 'Singapore', is_remote: k % 2 === 0, contract_details: 'full_time', salary_min: 5000, salary_max: 8000, currency: 'SGD', ...stamp(T0 + k * DAY) })),
  };
  const match = (k) => ({ id: 90000 + k, candidate: 40000 + k, job: 700 + (k % 12), stage: { id: 1 + (k % 5), name: ['New Candidates', 'Screening', 'Interview', 'Offer', 'Hired'][k % 5] }, is_active: k % 13 !== 6, owner: 11, ...stamp(T0 + k * DAY / 4) });
  data.matches = Array.from({ length: 245 }, (_, k) => match(k));

  const handler = (req) => {
    if (req.headers.authorization !== `Token ${KEY}`) return { status: 401, json: { detail: 'Invalid token.' } };
    calls += 1;
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { detail: 'Request was throttled.' } };
    const m = /^\/open\/v3\/([a-z]+)\/$/.exec(req.path);
    if (!m || !data[m[1]]) return { status: 404, json: { detail: 'Not found.' } };
    const rows = data[m[1]];
    const size = Math.min(100, Number(req.query.get('page_size') || 25));
    const page = Number(req.query.get('page') || 1);
    const link = (n) => `${ORIGIN}${req.path}?page=${n}&page_size=${size}`;
    return { json: { count: rows.length, next: page * size < rows.length ? link(page + 1) : null, previous: page > 1 ? link(page - 1) : null, results: rows.slice((page - 1) * size, page * size) } };
  };

  return { key: KEY, handler, advance: () => { data.candidates.push(candidate(245)); data.matches.push(match(245)); data.matches[12].stage = { id: 5, name: 'Hired' }; } };
};

module.exports = { createManatalApi, ORIGIN };
