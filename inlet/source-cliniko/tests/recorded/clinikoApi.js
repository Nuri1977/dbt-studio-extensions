'use strict';
// Recorded Cliniko API (v1) for the tests, written by hand in the shape of
// Cliniko's API documentation (docs.api.cliniko.com); NOT captured from a real
// practice. Every name in it is made up, and no record is a real patient.
//
// Basic auth with the API key as user name on https://api.<region>.cliniko.com/v1,
// the region being the key's last part; a User-Agent is required. Lists answer
// { <kind>: [...], total_entries, links: { self, next } }, take per_page (100
// at most) and q[] filters such as updated_at:>time. Related records are
// links. Errors are { message }; one 429 on the way.

const ORIGIN = 'https://api.uk2.cliniko.com';
const KEY = 'MS0xMjM0NTY3OD-uk2';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString();
const link = (kind, id) => ({ links: { self: `${ORIGIN}/v1/${kind}/${id}` } });

const createClinikoApi = () => {
  let calls = 0;
  const T0 = Date.now() - 30 * 24 * HOUR;
  const st = (t) => ({ created_at: iso(T0), updated_at: iso(t) });
  const patients = [];
  const addPatient = (k, t) => patients.push({ id: String(1000 + k), first_name: 'Sam', last_name: `Sample ${k}`, title: 'Mx', date_of_birth: '1990-01-01', sex: 'X', email: `sam${k}@example.com`, patient_phone_numbers: [{ phone_type: 'Mobile', number: '000' }], city: 'Testville', country: 'United Kingdom', archived_at: null, ...st(t) });
  for (let k = 0; k < 120; k += 1) addPatient(k, T0 + k * HOUR);
  const appointments = Array.from({ length: 40 }, (_, k) => ({ id: String(5000 + k), starts_at: iso(T0 + k * HOUR), ends_at: iso(T0 + k * HOUR + 1800000), patient: link('patients', 1000 + k), practitioner: link('practitioners', 1), business: link('businesses', 1), appointment_type: link('appointment_types', 1 + (k % 2)), patient_arrived: k % 2 === 0, did_not_arrive: false, cancelled_at: null, archived_at: null, ...st(T0 + k * HOUR) }));
  const invoices = Array.from({ length: 20 }, (_, k) => ({ id: String(7000 + k), number: 100 + k, issue_date: '2026-11-02', status: 20, status_description: 'Paid', total_amount: '60.0', net_amount: '50.0', tax_amount: '10.0', patient: link('patients', 1000 + k), practitioner: link('practitioners', 1), business: link('businesses', 1), appointment: link('individual_appointments', 5000 + k), closed_at: null, deleted_at: null, ...st(T0 + k * HOUR) }));
  const practitioners = [{ id: '1', first_name: 'Robin', last_name: 'Physio', title: 'Dr', designation: 'Physiotherapist', active: true, show_in_online_bookings: true, ...st(T0) }];
  const businesses = [{ id: '1', business_name: 'Testville Clinic', city: 'Testville', country: 'United Kingdom', time_zone: 'London', archived_at: null, ...st(T0) }];
  const appointmentTypes = [1, 2].map((id) => ({ id: String(id), name: id === 1 ? 'First visit' : 'Follow up', category: 'Physio', color: '#2266aa', duration_in_minutes: 30, show_in_online_bookings: true, archived_at: null, ...st(T0) }));
  const all = { patients, individual_appointments: appointments, invoices, practitioners, businesses, appointment_types: appointmentTypes };
  const good = `Basic ${Buffer.from(`${KEY}:`).toString('base64')}`;
  const handler = (req) => {
    if (req.headers.authorization !== good) return { status: 401, json: { message: 'Unauthorized' } };
    if (!req.headers['user-agent']) return { status: 400, json: { message: 'User-Agent required' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'Too many requests' } };
    if (req.path === '/v1/user') return { json: { id: '9', first_name: 'Robin', last_name: 'Physio' } };
    const kind = req.path.replace('/v1/', '');
    let rows = all[kind];
    if (!rows) return { status: 404, json: { message: 'Not found' } };
    const f = /^updated_at:>(.+)$/.exec(req.query.get('q[]') || '');
    if (f) rows = rows.filter((r) => Date.parse(r.updated_at) > Date.parse(f[1]));
    const per = Math.min(Number(req.query.get('per_page') || 50), 100);
    const page = Number(req.query.get('page') || 1);
    let next;
    if (page * per < rows.length) { const q = new URLSearchParams(req.query); q.set('page', String(page + 1)); next = `${ORIGIN}${req.path}?${q}`; }
    return { json: { [kind]: rows.slice((page - 1) * per, page * per), total_entries: rows.length, links: { self: `${ORIGIN}${req.path}`, ...(next ? { next } : {}) } } };
  };
  return { key: KEY, handler, advance: () => addPatient(120, Date.now() - 1000) };
};

module.exports = { createClinikoApi, ORIGIN };
