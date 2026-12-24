'use strict';
// Recorded Personio API (v2) for the tests, written by hand in the shape of
// Personio's developer reference (developer.personio.de); NOT captured from
// a real company. Every name in it is made up.
//
// POST https://api.personio.de/v2/auth/token (a web form with grant_type
// client_credentials, client_id, client_secret) gives an access token sent as
// "Authorization: Bearer". Lists take limit (at most 50) and answer
// { _data, _meta: { links: { self, next } } }, next.href carrying a cursor.
// Persons and attendance periods take updated_at.gte (ISO time). Errors are
// { errors: [{ title, detail }] }; one 429 on the way.

const ORIGIN = 'https://api.personio.de';
const CLIENT_ID = 'papi-recorded-id';
const CLIENT_SECRET = 'papi-recorded-secret';
const TOKEN = 'personio_recorded_token';
const HOUR = 3600000;
const DAY = 24 * HOUR;

const iso = (t) => new Date(t).toISOString();
const fail = (status, title, detail) => ({ status, json: { errors: [{ title, detail }] } });

const createPersonioApi = () => {
  let calls = 0;
  const MIDNIGHT = Math.floor(Date.now() / DAY) * DAY;
  const person = (k, t) => ({ id: String(1000 + k), email: `p${k}@acme.example`, first_name: `First${k}`, last_name: `Last${k}`, preferred_name: '', gender: 'DIVERSE', status: k % 12 ? 'ACTIVE' : 'INACTIVE', custom_attributes: [{ id: 'dynamic_1', value: k % 3 }], employments: [{ id: String(5000 + k) }], created_at: iso(MIDNIGHT - 300 * DAY), updated_at: iso(t) });
  // 60 people, one changed each day over the last 60 days (the newest today).
  const persons = Array.from({ length: 60 }, (_, k) => person(k, MIDNIGHT - (59 - k) * DAY + HOUR));
  const employment = (k) => ({ id: String(5000 + k), status: 'ACTIVE', type: 'INTERNAL', position: { title: k % 4 ? 'Engineer' : 'Lead' }, start_date: '2024-01-15', termination: { termination_date: null }, legal_entity: { id: 'le1' }, supervisor: k ? { id: '1000' } : null, office: { id: `o${k % 2}` }, weekly_working_hours: 40, org_units: [{ id: `ou${k % 3}`, type: 'department' }], created_at: iso(MIDNIGHT - 300 * DAY), updated_at: iso(MIDNIGHT - 10 * DAY) });
  // 240 attendance periods, two a day over the last 120 days.
  const attendance = (k, t) => ({ id: `a${k}`, person: { id: String(1000 + (k % 60)) }, type: k % 2 ? 'BREAK' : 'WORK', status: 'CONFIRMED', start: { date_time: iso(t + 8 * HOUR) }, end: { date_time: iso(t + 16 * HOUR) }, comment: '', created_at: iso(t + 17 * HOUR), updated_at: iso(t + 17 * HOUR) });
  const attendances = Array.from({ length: 240 }, (_, k) => attendance(k, MIDNIGHT - (120 - Math.floor(k / 2)) * DAY));
  const absences = Array.from({ length: 25 }, (_, k) => ({ id: `ab${k}`, person: { id: String(1000 + k) }, absence_type: { id: `t${k % 3}` }, starts_from: { date_time: iso(MIDNIGHT + k * DAY), type: 'FIRST_HALF' }, ends_at: { date_time: iso(MIDNIGHT + (k + 2) * DAY), type: 'SECOND_HALF' }, timezone: 'Europe/Berlin', status: 'APPROVED', created_at: iso(MIDNIGHT - 30 * DAY), updated_at: iso(MIDNIGHT - 30 * DAY) }));
  const types = [{ id: 't0', name: 'Vacation', category: 'PAID_VACATION', unit: 'DAY' }, { id: 't1', name: 'Sick leave', category: 'SICK_LEAVE', unit: 'DAY' }, { id: 't2', name: 'Home office', category: 'OTHER', unit: 'HOUR' }];

  const list = (req, rows) => {
    const limit = Number(req.query.get('limit') || 10);
    if (limit > 50) return fail(400, 'Bad request', 'limit must be between 1 and 50');
    const gte = req.query.get('updated_at.gte');
    if (gte && Number.isNaN(Date.parse(gte))) return fail(400, 'Bad request', 'updated_at.gte is not a date-time');
    const kept = gte ? rows.filter((r) => r.updated_at >= iso(Date.parse(gte))) : rows;
    const at = Number(req.query.get('cursor') || 0);
    const next = new URLSearchParams(req.query);
    next.set('cursor', String(at + limit));
    return { json: { _data: kept.slice(at, at + limit), _meta: { links: { self: { href: `${ORIGIN}${req.path}?${req.query}` }, ...(at + limit < kept.length ? { next: { href: `${ORIGIN}${req.path}?${next}` } } : {}) } } } };
  };

  const handler = (req) => {
    if (req.path === '/v2/auth/token') {
      const b = req.body || {};
      if (req.method !== 'POST' || b.grant_type !== 'client_credentials') return { status: 400, json: { error: 'unsupported_grant_type', error_description: 'Grant type not supported' } };
      if (b.client_id !== CLIENT_ID || b.client_secret !== CLIENT_SECRET) return { status: 401, json: { error: 'invalid_client', error_description: 'Client authentication failed' } };
      return { json: { access_token: TOKEN, token_type: 'Bearer', expires_in: 86400 } };
    }
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return fail(401, 'Unauthorized', 'Invalid token');
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { errors: [{ title: 'Too Many Requests', detail: 'Rate limit exceeded' }] } };
    const p = req.path.replace(/^\/v2/, '');
    const emp = /^\/persons\/(\d+)\/employments$/.exec(p);
    if (emp) return list(req, [employment(Number(emp[1]) - 1000)]);
    if (p === '/persons') return list(req, persons);
    if (p === '/attendance-periods') return list(req, attendances);
    if (p === '/absence-periods') return list(req, absences);
    if (p === '/absence-types') return list(req, types);
    return fail(404, 'Not found', 'No such route');
  };

  return {
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    handler,
    // A person changes today, and a new attendance period comes in.
    advance: () => { persons[3] = person(3, MIDNIGHT + 2 * HOUR); attendances.push(attendance(240, MIDNIGHT)); },
  };
};

module.exports = { createPersonioApi, ORIGIN };
