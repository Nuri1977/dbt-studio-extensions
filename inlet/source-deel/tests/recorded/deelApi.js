'use strict';
// Recorded Deel API (REST v2) for the tests, written by hand in the shape of
// Deel's developer reference (developer.deel.com); NOT captured from a real
// organization. Every name and amount in it is made up.
//
// https://api.letsdeel.com/rest/v2 with "Authorization: Bearer <token>".
// Lists answer { data, page }. Contracts page with limit and after_cursor
// (page.cursor, null on the last page); the others with limit (at most 100)
// and offset. Invoices take issued_from_date (YYYY-MM-DD). Errors are
// { errors: [{ message }] }; one 429 on the way.

const ORIGIN = 'https://api.letsdeel.com';
const TOKEN = 'deel_recorded_token';
const DAY = 86400000;

const iso = (t) => new Date(t).toISOString();
const day = (t) => iso(t).slice(0, 10);
const fail = (status, message) => ({ status, json: { errors: [{ message }] } });

const createDeelApi = () => {
  let calls = 0;
  const MIDNIGHT = Math.floor(Date.now() / DAY) * DAY;
  const TYPES = ['ongoing_time_based', 'pay_as_you_go_time_based', 'milestones', 'eor'];
  const contracts = Array.from({ length: 140 }, (_, k) => ({ id: `ctr${k}`, title: `Contract ${k}`, type: TYPES[k % 4], status: k % 10 ? 'in_progress' : 'terminated', worker: { id: `w${k}`, full_name: `Worker ${k}`, email: `w${k}@contractor.example`, country: ['DE', 'BR', 'IN'][k % 3] }, client: { legal_entity: { id: `le${k % 2}`, name: 'Acme' }, team: { id: 't1', name: 'Core' } }, start_date: '2025-01-01', termination_date: k % 10 ? null : '2026-09-30', created_at: iso(MIDNIGHT - 500 * DAY + k * DAY) }));
  const people = Array.from({ length: 160 }, (_, k) => ({ id: `per${k}`, first_name: `First${k}`, last_name: `Last${k}`, full_name: `First${k} Last${k}`, work_email: `p${k}@acme.example`, country: 'DE', hiring_status: k % 16 ? 'active' : 'offboarding', hiring_type: k % 2 ? 'contractor' : 'employee', job_title: 'Engineer', start_date: '2025-02-01', department: { id: `d${k % 3}`, name: `Dept ${k % 3}` }, employments: [{ id: `ctr${k % 140}` }], created_at: iso(MIDNIGHT - 400 * DAY), updated_at: iso(MIDNIGHT - 5 * DAY) }));
  // 150 invoices, one issued a day over the last 150 days, the newest today.
  const invoice = (k, t) => ({ id: `inv${k}`, label: `INV-${k}`, status: k % 6 ? 'paid' : 'pending', contract_id: `ctr${k % 140}`, currency: 'USD', amount: '1000.00', total: '1012.50', issued_at: iso(t), due_date: day(t + 14 * DAY), paid_at: k % 6 ? iso(t + 3 * DAY) : null, created_at: iso(t) });
  const invoices = Array.from({ length: 150 }, (_, k) => invoice(k, MIDNIGHT - (149 - k) * DAY));
  const payments = Array.from({ length: 20 }, (_, k) => ({ id: `pay${k}`, label: `Payment ${k}`, status: 'paid', payment_currency: 'USD', total: '5060.00', payment_method: { type: 'bank_transfer' }, workers: [{ id: `w${k}`, name: `Worker ${k}` }], created_at: iso(MIDNIGHT - k * 7 * DAY), paid_at: iso(MIDNIGHT - k * 7 * DAY + DAY) }));
  const entities = [{ id: 'le0', name: 'Acme Inc', country: 'US', type: 'company', created_at: '2024-01-01T00:00:00.000Z' }, { id: 'le1', name: 'Acme GmbH', country: 'DE', type: 'company', created_at: '2024-06-01T00:00:00.000Z' }];

  const byOffset = (req, rows) => {
    const limit = Number(req.query.get('limit') || 10);
    if (limit > 100) return fail(400, 'limit must be less than or equal to 100');
    const offset = Number(req.query.get('offset') || 0);
    return { json: { data: rows.slice(offset, offset + limit), page: { offset, items_per_page: limit, total_rows: rows.length } } };
  };

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return fail(401, 'Unauthorized');
    calls += 1;
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { errors: [{ message: 'Too many requests' }] } };
    const p = req.path.replace(/^\/rest\/v2/, '');
    if (p === '/contracts') {
      if (req.query.has('offset')) return fail(400, 'offset is not allowed, use after_cursor');
      const limit = Number(req.query.get('limit') || 10);
      const after = req.query.get('after_cursor');
      const from = after ? Number(Buffer.from(after, 'base64').toString()) : 0;
      const end = from + limit;
      return { json: { data: contracts.slice(from, end), page: { cursor: end < contracts.length ? Buffer.from(String(end)).toString('base64') : null, total_rows: contracts.length } } };
    }
    if (p === '/people') return byOffset(req, people);
    if (p === '/invoices') {
      const from = req.query.get('issued_from_date');
      if (from && !/^\d{4}-\d\d-\d\d$/.test(from)) return fail(400, 'issued_from_date must be a date');
      return byOffset(req, invoices.filter((i) => !from || i.issued_at.slice(0, 10) >= from));
    }
    if (p === '/payments') return byOffset(req, payments);
    if (p === '/legal-entities') return { json: { data: entities } };
    return fail(404, 'Not found');
  };

  return {
    token: TOKEN,
    handler,
    // A new invoice issued today.
    advance: () => { invoices.push(invoice(150, MIDNIGHT + 3600000)); },
  };
};

module.exports = { createDeelApi, ORIGIN };
