'use strict';
// Recorded Pinpoint API (v1) for the tests, written by hand in the shape of
// Pinpoint's API reference (developers.pinpointhq.com); NOT captured from a
// real account. Every name in it is made up.
//
// X-API-KEY header on https://<subdomain>.pinpointhq.com/api/v1. JSON:API:
// lists take page[number] and page[size] and answer { data: [{ id, type,
// attributes, relationships }], links: { self, next }, meta }; ids are text.
// Errors are { errors: [{ detail }] }; one 429 on the way.

const ORIGIN = 'https://acme.pinpointhq.com';
const KEY = 'recorded-pinpoint-key';
const DAY = 86400000;
const iso = (t) => new Date(t).toISOString();
const rel = (type, id) => ({ data: id === null ? null : { id: String(id), type } });

const createPinpointApi = () => {
  let calls = 0;
  const T0 = Date.parse('2026-05-01T00:00:00Z');
  const stamp = (t) => ({ created_at: iso(t), updated_at: iso(t + DAY) });
  const row = (type, id, attributes, relationships = {}) => ({ id: String(id), type, attributes, relationships });
  const departments = [0, 1, 2].map((k) => row('departments', 10 + k, { name: ['Engineering', 'Sales', 'People'][k], ...stamp(T0) }));
  const locations = [0, 1].map((k) => row('locations', 20 + k, { name: ['Manchester', 'Remote'][k], city: k ? '' : 'Manchester', country: 'GB', ...stamp(T0) }));
  const jobs = Array.from({ length: 9 }, (_, k) => row('jobs', 100 + k, { title: `Job ${k}`, status: k % 4 === 3 ? 'closed' : 'open', employment_type: 'full_time', workplace_type: ['onsite', 'hybrid', 'remote'][k % 3], reference: `REF-${k}`, compensation_minimum: 40000, compensation_maximum: 55000, compensation_currency: 'GBP', opened_at: iso(T0 + k * DAY), closed_at: k % 4 === 3 ? iso(T0 + (k + 60) * DAY) : null, ...stamp(T0 + k * DAY) }, { department: rel('departments', 10 + (k % 3)), location: rel('locations', 20 + (k % 2)) }));
  const candidate = (k) => row('candidates', 5000 + k, { first_name: `First${k}`, last_name: `Last${k}`, email: `c${k}@mail.example`, tags: k % 7 ? [] : ['referral'], ...stamp(T0 + k * DAY / 3) });
  const application = (k) => row('applications', 8000 + k, { stage_name: ['Applied', 'Interview', 'Offer', 'Hired'][k % 4], status: k % 4 === 3 ? 'hired' : k % 11 === 5 ? 'rejected' : 'in_progress', source_name: 'Careers site', rejection_reason: k % 11 === 5 ? 'Not a fit' : null, hired_at: k % 4 === 3 ? iso(T0 + (k + 30) * DAY / 3) : null, rejected_at: k % 11 === 5 ? iso(T0 + (k + 10) * DAY / 3) : null, ...stamp(T0 + k * DAY / 3) }, { job: rel('jobs', 100 + (k % 9)), candidate: rel('candidates', 5000 + k), stage: rel('stages', 30 + (k % 4)) });
  const data = { departments, locations, jobs, candidates: Array.from({ length: 230 }, (_, k) => candidate(k)), applications: Array.from({ length: 230 }, (_, k) => application(k)) };

  const handler = (req) => {
    if (req.headers['x-api-key'] !== KEY) return { status: 401, json: { errors: [{ status: '401', detail: 'Invalid API key' }] } };
    calls += 1;
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { errors: [{ status: '429', detail: 'Too many requests' }] } };
    const key = req.path.replace(/^\/api\/v1\//, '');
    const rows = data[key];
    if (!rows) return { status: 404, json: { errors: [{ status: '404', detail: 'Not found' }] } };
    const size = Math.min(100, Number(req.query.get('page[size]') || 25));
    const number = Number(req.query.get('page[number]') || 1);
    const last = Math.max(1, Math.ceil(rows.length / size));
    const link = (n) => `${ORIGIN}/api/v1/${key}?page%5Bnumber%5D=${n}&page%5Bsize%5D=${size}`;
    return { json: { data: rows.slice((number - 1) * size, number * size), links: { self: link(number), first: link(1), last: link(last), ...(number < last ? { next: link(number + 1) } : {}) }, meta: { total: rows.length } } };
  };

  return { key: KEY, handler, advance: () => { data.candidates.push(candidate(230)); data.applications.push(application(230)); data.applications[7].attributes.stage_name = 'Hired'; } };
};

module.exports = { createPinpointApi, ORIGIN };
