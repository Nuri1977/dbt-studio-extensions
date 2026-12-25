'use strict';
// Recorded Sage HR API for the tests, written by hand in the shape of Sage
// HR's API reference (sagehr.docs.apiary.io); NOT captured from a real
// company. Every name in it is made up.
//
// X-Auth-Token header on https://<subdomain>.sage.hr/api. Lists take page and
// answer { data: [...], meta: { current_page, next_page, previous_page,
// total_pages, per_page, total_entries } }; leave requests take from and to
// (days). Errors are { errors: { message } }; one 429 on the way.

const ORIGIN = 'https://acme.sage.hr';
const KEY = 'recorded-sage-hr-key';
const DAY = 86400000;
const day = (t) => new Date(t).toISOString().slice(0, 10);

const createSageHrApi = () => {
  let calls = 0;
  const TODAY = Math.floor(Date.now() / DAY) * DAY;
  const person = (k) => ({ id: 200 + k, email: `p${k}@acme.example`, first_name: `First${k}`, last_name: `Last${k}`, picture_url: '', employment_start_date: day(TODAY - (400 + k * 9) * DAY), team: ['Product', 'Support', 'Finance'][k % 3], team_id: 30 + (k % 3), position: ['Developer', 'Agent', 'Accountant'][k % 3], position_id: 40 + (k % 3), reports_to_employee_id: k ? 200 : null, employment_status: k % 5 ? 'Full-time' : 'Part-time', country: 'GB' });
  const data = {
    employees: Array.from({ length: 57 }, (_, k) => person(k)),
    'terminated-employees': [0, 1, 2].map((k) => ({ ...person(90 + k), termination_date: day(TODAY - (30 + k) * DAY), termination_reason: 'Resignation' })),
    teams: [0, 1, 2].map((k) => ({ id: 30 + k, name: ['Product', 'Support', 'Finance'][k], manager_id: 200 + k, employee_ids: [200 + k, 203 + k] })),
    positions: [0, 1, 2].map((k) => ({ id: 40 + k, title: ['Developer', 'Agent', 'Accountant'][k], code: `P${k}`, description: '' })),
    'leave-management/policies': [0, 1].map((k) => ({ id: 60 + k, name: ['Annual leave', 'Sick'][k], color: '#09f', unit: k ? 'hours' : 'days', allowance_type: k ? 'unlimited' : 'limited' })),
  };
  // A leave request every 4 days, from 500 days ago to 100 days ahead.
  const requests = Array.from({ length: 150 }, (_, k) => {
    const start = TODAY + (k * 4 - 500) * DAY;
    return { id: 7000 + k, employee_id: 200 + (k % 57), policy_id: 60 + (k % 2), status: k % 9 === 4 ? 'Declined' : 'Approved', status_code: k % 9 === 4 ? 'declined' : 'approved', details: '', is_multi_date: true, is_single_day: false, is_part_of_day: false, first_part_of_day: false, second_part_of_day: false, start_date: day(start), end_date: day(start + 2 * DAY), request_date: day(start - 20 * DAY), approval_date: day(start - 18 * DAY), hours: 24, fields: [] };
  });

  const handler = (req) => {
    if (req.headers['x-auth-token'] !== KEY) return { status: 401, json: { errors: { message: 'Unauthorized' } } };
    calls += 1;
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { errors: { message: 'Too many requests' } } };
    const key = req.path.replace(/^\/api\//, '');
    let rows = data[key];
    if (key === 'leave-management/requests') {
      const from = req.query.get('from');
      const to = req.query.get('to');
      if (!/^\d{4}-\d\d-\d\d$/.test(from || '') || !/^\d{4}-\d\d-\d\d$/.test(to || '')) return { status: 422, json: { errors: { message: 'from and to are required' } } };
      rows = requests.filter((r) => r.end_date >= from && r.start_date <= to);
    }
    if (!rows) return { status: 404, json: { errors: { message: 'Not found' } } };
    const per = 50;
    const page = Number(req.query.get('page') || 1);
    const pages = Math.max(1, Math.ceil(rows.length / per));
    return { json: { data: rows.slice((page - 1) * per, page * per), meta: { current_page: page, next_page: page < pages ? page + 1 : null, previous_page: page > 1 ? page - 1 : null, total_pages: pages, per_page: per, total_entries: rows.length } } };
  };

  return { key: KEY, handler, advance: () => { data.employees.push(person(57)); requests[130].status = 'Cancelled'; } };
};

module.exports = { createSageHrApi, ORIGIN };
