'use strict';
// Recorded Breezy HR API (v3) for the tests, written by hand in the shape of
// Breezy's API reference (developer.breezy.hr); NOT captured from a real
// company. Every name in it is made up.
//
// POST /v3/signin { email, password } answers { access_token }, sent back in
// the Authorization header as it is. /companies answers a list; a company's
// positions take state; a position's candidates take page, page_size and
// sort and answer a list; pipelines answer a list. Errors are { error }; one
// 429 on the way.

const ORIGIN = 'https://api.breezy.hr';
const EMAIL = 'api@acme.example';
const PASSWORD = 'recorded-breezy-password';
const COMPANY = '5f1c0ffee0a1';
const DAY = 86400000;
const iso = (t) => new Date(t).toISOString();

const createBreezyApi = () => {
  let calls = 0;
  let signins = 0;
  const T0 = Date.parse('2026-09-01T00:00:00Z');
  const states = ['published', 'published', 'closed', 'archived', 'draft'];
  const positions = states.map((state, k) => ({ _id: `pos${k}`, friendly_id: `role-${k}`, name: `Role ${k}`, state, type: { id: 'fullTime', name: 'Full-Time' }, department: ['Engineering', 'Sales'][k % 2], location: { name: 'Berlin, DE', city: 'Berlin', country: { id: 'DE', name: 'Germany' }, is_remote: k === 1 }, category: { id: 'it', name: 'Software Development' }, experience: { id: 'mid', name: 'Mid-Level' }, education: { id: 'bachelors', name: "Bachelor's Degree" }, pipeline_id: 'default', creation_date: iso(T0 + k * DAY), updated_date: iso(T0 + (k + 5) * DAY) }));
  const counts = [120, 35, 8, 3, 0];
  const cand = (p, k) => ({ _id: `c${p}x${k}`, name: `Candidate ${p}-${k}`, email_address: `c${p}.${k}@mail.example`, headline: '', stage: { id: ['applied', 'feedback', 'interviewing', 'hired'][k % 4], name: ['Applied', 'Feedback', 'Interviewing', 'Hired'][k % 4] }, source: { id: 'site', name: 'Careers Site' }, origin: 'applied', overall_score: { average_score: k % 5 }, creation_date: iso(T0 + (10 + k) * DAY / 4), updated_date: iso(T0 + (11 + k) * DAY / 4) });
  const candidates = counts.map((n, p) => Array.from({ length: n }, (_, k) => cand(p, k)));
  const pipelines = [{ _id: 'default', name: 'Default', stages: [{ id: 'applied', name: 'Applied' }, { id: 'hired', name: 'Hired' }] }];

  const handler = (req) => {
    if (req.path === '/v3/signin') {
      const b = req.body || {};
      if (req.method !== 'POST' || b.email !== EMAIL || b.password !== PASSWORD) return { status: 401, json: { error: 'Invalid email or password' } };
      signins += 1;
      return { json: { access_token: `recorded-breezy-token-${signins}`, user: { _id: 'u1', email_address: EMAIL } } };
    }
    if (!/^recorded-breezy-token-\d+$/.test(req.headers.authorization || '')) return { status: 401, json: { error: 'Unauthorized' } };
    calls += 1;
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { error: 'Too many requests' } };
    if (req.path === '/v3/companies') return { json: [{ _id: COMPANY, name: 'Acme', friendly_id: 'acme' }, { _id: 'other1', name: 'Other', friendly_id: 'other' }] };
    let m = /^\/v3\/company\/([^/]+)\/(.+)$/.exec(req.path);
    if (!m || m[1] !== COMPANY) return { status: 404, json: { error: 'Company not found' } };
    if (m[2] === 'positions') return { json: positions.filter((p) => p.state === (req.query.get('state') || 'published')) };
    if (m[2] === 'pipelines') return { json: pipelines };
    m = /^position\/pos(\d+)\/candidates$/.exec(m[2]);
    if (m) {
      const size = Number(req.query.get('page_size') || 10);
      const page = Number(req.query.get('page') || 1);
      const rows = [...candidates[Number(m[1])]].sort((a, b) => b.updated_date.localeCompare(a.updated_date));
      return { json: rows.slice((page - 1) * size, page * size) };
    }
    return { status: 404, json: { error: 'Not found' } };
  };

  return { email: EMAIL, password: PASSWORD, company: COMPANY, handler, signins: () => signins, advance: () => { candidates[1].push(cand(1, 35)); candidates[0][3].stage = { id: 'hired', name: 'Hired' }; } };
};

module.exports = { createBreezyApi, ORIGIN };
