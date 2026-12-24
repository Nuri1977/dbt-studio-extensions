'use strict';
// Recorded Gusto API for the tests, written by hand in the shape of Gusto's
// own API reference (docs.gusto.com, API version 2026-12-01); the companies,
// people and amounts are made-up sample data, NOT captured from a real
// company.
//
// OAuth: POST /oauth/token with a JSON body (grant_type=refresh_token,
// refresh_token, client_id, client_secret) answers access_token, token_type,
// expires_in (7200), created_at, scope and a NEW refresh_token; as Gusto's
// OAuth guide says, each refresh token works once, so the one just used is
// refused afterwards (400 invalid_grant). The API: every request needs
// "Authorization: Bearer <token>" and is answered in the version of the
// X-Gusto-API-Version header (kept in `versions` for the tests).
// /v1/token_info names the token's company. Lists are JSON arrays paged with
// page and per (25 by default, at most 100) and the X-Page, X-Per-Page,
// X-Total-Count and X-Total-Pages headers, except the employee_compensations
// of one payroll (GET /v1/companies/{id}/payrolls/{payroll_id}), paged by
// page and per inside the payroll, which sends no such headers here. The
// departments, time off policies, earning types ({ default, custom }) and
// company benefits lists are not paged. Payrolls take processing_statuses,
// payroll_types, include=totals and start_date/end_date, which match the pay
// period's start date and may be at most a year apart (422 otherwise).
// Contractor payments need start_date and end_date and answer
// { total, contractor_payments: [{ contractor_uuid, wage_total,
// reimbursement_total, payments: [...] }] }, newest payment first, paged by
// payments. Errors as { errors: [{ error_key, category, message }] }; the
// reference does not show a 401 body, so a refused token answers
// { message } here. One 429 with Retry-After on the way.

const API = 'https://api.gusto.com';
const DAY = 24 * 3600 * 1000;
const CLIENT_ID = 'recorded-gusto-client';
const CLIENT_SECRET = 'recorded-gusto-secret';
const REFRESH = 'recorded-gusto-refresh-0';
const COMPANY_TOKEN = 'recorded-gusto-company-token';

const KIND = { company: 'c0000000', location: 'a1000000', department: 'a2000000', employee: 'a3000000', job: 'a4000000', contractor: 'a5000000', schedule: 'a6000000', payroll: 'a7000000', cpayment: 'a8000000', policy: 'a9000000', earning: 'aa000000', benefit: 'ab000000', admin: 'ac000000', comp: 'ad000000' };
const uid = (kind, k) => `${KIND[kind]}-${String(k % 10000).padStart(4, '0')}-4000-8000-${String(k).padStart(12, '0')}`;
const COMPANY = uid('company', 1);
const day = (t) => new Date(t).toISOString().slice(0, 10);
const ts = (t) => new Date(t).toISOString().replace('.000Z', 'Z');
const D = (s) => Date.parse(`${s}T00:00:00Z`);
const cents = (n) => (Math.round(n * 100) / 100).toFixed(2);

// Who is paid on which schedule (to keep the sample small, only some of the
// 211 current employees are on a regular schedule; every current employee
// gets the December bonus payroll); the last 49 employees were let go
// before 2024.
const ACTIVE = 211;
const scheduleOf = (k) => (k < 10 ? 0 : k < 30 ? 1 : k < 60 ? 2 : null);

const createGustoApi = () => {
  let data;
  let calls = 0;
  let refreshN = 0;
  let accessN = 0;
  const valid = new Set([REFRESH]);
  const access = new Set();
  const versions = new Set();

  const location = (k) => ({
    uuid: uid('location', k),
    version: `v${k}`,
    company_uuid: COMPANY,
    phone_number: `415555${String(1000 + k)}`,
    street_1: `${100 + k} Market St`,
    street_2: k % 3 ? null : `Suite ${k}`,
    city: k % 2 ? 'San Francisco' : 'Denver',
    state: k % 2 ? 'CA' : 'CO',
    zip: k % 2 ? '94105' : '80202',
    country: 'USA',
    mailing_address: k === 0,
    filing_address: k === 0,
    created_at: ts(D('2022-01-01') + k * DAY),
    updated_at: ts(D('2024-06-01') + k * DAY),
    active: k % 10 !== 9,
    inactive: k % 10 === 9,
    warnings: [],
  });
  const department = (k) => ({
    uuid: uid('department', k),
    company_uuid: COMPANY,
    title: ['Engineering', 'Sales', 'Support', 'Finance', 'People', 'Design', 'Marketing', 'Legal', 'Operations', 'Product', 'Data', 'Facilities'][k] || `Department ${k}`,
    version: `d${k}`,
    employees: Array.from({ length: 3 }, (_, i) => ({ uuid: uid('employee', k * 3 + i) })),
    contractors: k < 4 ? [{ uuid: uid('contractor', k) }] : [],
  });
  const comp = (k, j) => ({ uuid: uid('comp', k * 10 + j), version: 'c1', job_uuid: uid('job', k * 10 + j), employee_uuid: uid('employee', k), title: j ? 'On call' : 'Associate', effective_date: '2023-01-01', rate: k % 4 ? '35.00' : '95000.00', payment_unit: k % 4 ? 'Hour' : 'Year', flsa_status: k % 4 ? 'Nonexempt' : 'Exempt', adjust_for_minimum_wage: false, minimum_wages: [] });
  const job = (k, j) => ({
    uuid: uid('job', k * 10 + j),
    version: `j${k}`,
    employee_uuid: uid('employee', k),
    hire_date: day(D('2020-01-06') + (k % 900) * DAY),
    title: j ? 'On call' : ['Engineer', 'Account Executive', 'Support Specialist', 'Accountant'][k % 4],
    primary: j === 0,
    two_percent_shareholder: false,
    state_wc_covered: null,
    state_wc_class_code: null,
    location_uuid: uid('location', k % 130),
    location: location(k % 130),
    rate: comp(k, j).rate,
    payment_unit: comp(k, j).payment_unit,
    current_compensation_uuid: comp(k, j).uuid,
    compensations: [comp(k, j)],
    treasury_tipped_occupation_codes: [],
  });
  const employee = (k) => {
    const gone = k >= ACTIVE;
    return {
      uuid: uid('employee', k),
      first_name: `First${k}`,
      middle_initial: k % 5 ? null : 'Q',
      last_name: `Last${k}`,
      email: `first${k}@example.com`,
      company_uuid: COMPANY,
      manager_uuid: k ? uid('employee', 0) : null,
      version: `e${k}`,
      current_employment_status: k % 7 ? 'full_time' : 'part_time_twenty_plus_hours',
      onboarding_status: 'onboarding_completed',
      preferred_first_name: k % 9 ? null : `Pref${k}`,
      department_uuid: uid('department', k % 12),
      department: department(k % 12).title,
      title: job(k, 0).title,
      employee_code: `E${String(k).padStart(4, '0')}`,
      payment_method: k % 6 ? 'Direct Deposit' : 'Check',
      terminated: gone,
      two_percent_shareholder: false,
      onboarded: true,
      historical: false,
      has_ssn: true,
      onboarding_documents_config: { uuid: null, i9_document: false },
      hired_at: job(k, 0).hire_date,
      flsa_status: comp(k, 0).flsa_status,
      jobs: k % 5 === 0 ? [job(k, 0), job(k, 1)] : [job(k, 0)],
      eligible_paid_time_off: [{ name: 'Vacation Hours', policy_name: 'Vacation', policy_uuid: uid('policy', 0), accrual_unit: 'Hour', accrual_rate: '3.08', accrual_period: 'Pay Period', accrual_balance: String(10 + (k % 30)), maximum_accrual_balance: '120.0', paid_at_termination: true }],
      terminations: gone ? [{ uuid: uid('employee', 5000 + k), version: 't1', employee_uuid: uid('employee', k), active: true, cancelable: false, effective_date: '2023-11-30', run_termination_payroll: false }] : [],
      garnishments: [],
      date_of_birth: '1990-01-01',
      ssn: '',
      phone: `303555${String(1000 + k)}`,
      work_email: `first${k}@work.example.com`,
    };
  };
  const contractor = (k) => ({
    uuid: uid('contractor', k),
    company_uuid: COMPANY,
    wage_type: k % 3 ? 'Hourly' : 'Fixed',
    is_active: k < 120,
    version: `k${k}`,
    type: k % 4 ? 'Individual' : 'Business',
    first_name: k % 4 ? `Contractor${k}` : null,
    last_name: k % 4 ? `Smith${k}` : null,
    middle_initial: null,
    business_name: k % 4 ? null : `Studio ${k} LLC`,
    has_ein: k % 4 === 0,
    masked_ein: k % 4 ? null : 'XX-XXX1234',
    email: `contractor${k}@example.com`,
    work_email: null,
    start_date: day(D('2022-03-01') + k * DAY),
    dismissal_date: k < 120 ? '' : '2024-06-30',
    address: { street_1: `${k} Oak Ave`, street_2: null, city: 'Austin', state: 'TX', zip: '78701', country: 'USA' },
    hourly_rate: k % 3 ? '60.00' : '0.00',
    file_new_hire_report: false,
    work_state: 'TX',
    onboarded: true,
    onboarding_status: 'onboarding_completed',
    payment_method: 'Direct Deposit',
    has_ssn: k % 4 !== 0,
    department_uuid: k < 4 ? uid('department', k) : null,
    department_title: k < 4 ? department(k).title : null,
    upcoming_employment: null,
    dismissal_cancellation_eligible: false,
    rehire_cancellation_eligible: false,
  });
  const schedules = [
    { uuid: uid('schedule', 0), version: 's0', frequency: 'Every week', anchor_pay_date: '2024-01-12', anchor_end_of_pay_period: '2024-01-07', day_1: null, day_2: null, name: 'Hourly', custom_name: 'Weekly hourly', auto_payroll: false, active: true, workweek_start_day: 'Monday' },
    { uuid: uid('schedule', 1), version: 's1', frequency: 'Every other week', anchor_pay_date: '2024-01-19', anchor_end_of_pay_period: '2024-01-14', day_1: null, day_2: null, name: 'Salaried', custom_name: 'Every other week', auto_payroll: true, active: true, workweek_start_day: null },
    { uuid: uid('schedule', 2), version: 's2', frequency: 'Twice per month', anchor_pay_date: '2024-01-20', anchor_end_of_pay_period: '2024-01-15', day_1: 15, day_2: 31, name: null, custom_name: 'Twice per month', auto_payroll: false, active: true, workweek_start_day: null },
  ];

  // An employee's pay in a payroll.
  const pay = (k, n, offCycle) => {
    const hourly = k % 4 !== 0;
    const gross = offCycle ? 500 + (k % 5) * 100 : hourly ? 35 * (30 + (k % 11)) : 95000 / 26;
    return {
      employee_uuid: uid('employee', k),
      excluded: false,
      first_name: `First${k}`,
      preferred_first_name: k % 9 ? null : `Pref${k}`,
      last_name: `Last${k}`,
      gross_pay: cents(gross),
      net_pay: cents(gross * 0.74),
      check_amount: cents(gross * 0.74),
      payment_method: k % 6 ? 'Direct Deposit' : 'Check',
      memo: null,
      fixed_compensations: offCycle ? [{ name: 'Bonus', amount: cents(gross), job_uuid: uid('job', k * 10) }] : hourly ? [] : [{ name: 'Salary', amount: cents(gross), job_uuid: uid('job', k * 10) }],
      hourly_compensations: !offCycle && hourly ? [{ name: 'Regular Hours', hours: String(30 + (k % 11)), amount: cents(gross), job_uuid: uid('job', k * 10), compensation_multiplier: 1, flsa_status: 'Nonexempt' }] : [],
      paid_time_off: [{ name: 'Vacation Hours', hours: '0.000', final_payout_unused_hours_input: null }],
      reimbursements: n % 10 === 0 ? [{ amount: '42.00', description: 'Internet', uuid: null, recurring: false }] : [],
      custom_withholdings: [],
      deductions: [],
      taxes: [{ name: 'Federal Income Tax', employer: false, amount: cents(gross * 0.12) }, { name: 'Social Security', employer: true, amount: cents(gross * 0.062) }],
    };
  };

  // A payroll: n, its kind, pay period, check date, who is on it.
  const payroll = (n, { schedule, start, end, check, offCycle, people }) => {
    const comps = people.map((k) => pay(k, n, offCycle));
    const gross = comps.reduce((a, c) => a + Number(c.gross_pay), 0);
    const p = {
      payroll_uuid: uid('payroll', n),
      uuid: uid('payroll', n),
      company_uuid: COMPANY,
      off_cycle: !!offCycle,
      external: false,
      auto_payroll: schedule === 1,
      processed: true,
      processed_date: day(D(check) - 2 * DAY),
      calculated_at: ts(D(check) - 2 * DAY - 3600 * 1000),
      payroll_deadline: ts(D(check) - 2 * DAY + 23 * 3600 * 1000),
      check_date: check,
      created_at: ts(D(start)),
      pay_period: { start_date: start, end_date: end, pay_schedule_uuid: schedule === null ? null : uid('schedule', schedule) },
      totals: { company_debit: cents(gross * 1.08), net_pay_debit: cents(gross * 0.74), tax_debit: cents(gross * 0.34), reimbursement_debit: '0.00', child_support_debit: '0.00', reimbursements: '0.00', net_pay: cents(gross * 0.74), gross_pay: cents(gross), employee_bonuses: '0.00', employee_commissions: '0.00', employee_cash_tips: '0.00', employee_paycheck_tips: '0.00', additional_earnings: '0.00', owners_draw: '0.00', check_amount: cents(gross * 0.74), employer_taxes: cents(gross * 0.08), employee_taxes: cents(gross * 0.26), benefits: '0.00', employee_benefits_deductions: '0.00', deferred_payroll_taxes: '0.00', other_deductions: '0.00' },
      employee_compensations: comps,
    };
    if (offCycle) p.off_cycle_reason = 'Bonus';
    return p;
  };
  const onSchedule = (s) => Array.from({ length: 260 }, (_, k) => k).filter((k) => scheduleOf(k) === s);

  const contractorPayment = (n, k, date, extra = {}) => {
    const hourly = k % 3 !== 0;
    const hours = hourly ? 20 + (n % 15) : 0;
    const wage = hourly ? 0 : 2500;
    const bonus = n % 12 === 0 ? 100 : 0;
    return {
      uuid: uid('cpayment', n),
      contractor_uuid: uid('contractor', k),
      bonus: cents(bonus),
      date,
      hours: hourly ? `${hours}.0` : '0.0',
      payment_method: 'Direct Deposit',
      reimbursement: n % 7 === 0 ? '35.00' : '0.00',
      status: 'Funded',
      hourly_rate: hourly ? '60.0' : '0.0',
      may_cancel: false,
      wage: cents(wage),
      wage_type: hourly ? 'Hourly' : 'Fixed',
      wage_total: cents(hours * (hourly ? 60 : 0) + wage + bonus),
      invoice_number: `INV-${n}`,
      memo: null,
      ...extra,
    };
  };

  const build = () => {
    const payrolls = [];
    let n = 0;
    // Pay periods that start in 2024 and 2025.
    for (let t = D('2024-01-01'); t <= D('2025-12-31'); t += 7 * DAY) payrolls.push(payroll(n++, { schedule: 0, start: day(t), end: day(t + 6 * DAY), check: day(t + 11 * DAY), people: onSchedule(0) }));
    for (let t = D('2024-01-01'); t <= D('2025-12-31'); t += 14 * DAY) payrolls.push(payroll(n++, { schedule: 1, start: day(t), end: day(t + 13 * DAY), check: day(t + 18 * DAY), people: onSchedule(1) }));
    for (let y = 2024; y <= 2025; y += 1) {
      for (let m = 0; m < 12; m += 1) {
        const first = Date.UTC(y, m, 1);
        const last = Date.UTC(y, m + 1, 0);
        payrolls.push(payroll(n++, { schedule: 2, start: day(first), end: day(first + 14 * DAY), check: day(first + 19 * DAY), people: onSchedule(2) }));
        payrolls.push(payroll(n++, { schedule: 2, start: day(first + 15 * DAY), end: day(last), check: day(last + 5 * DAY), people: onSchedule(2) }));
      }
      for (const q of [2, 5, 8, 11]) {
        const t = Date.UTC(y, q, 20);
        payrolls.push(payroll(n++, { schedule: null, start: day(t), end: day(t), check: day(t + 5 * DAY), offCycle: true, people: [q, q + 1, q + 2] }));
      }
      // The year-end bonus, for everyone (three pages of employee pay).
      payrolls.push(payroll(n++, { schedule: null, start: `${y}-12-15`, end: `${y}-12-15`, check: `${y}-12-19`, offCycle: true, people: Array.from({ length: ACTIVE }, (_, k) => k) }));
    }
    const payments = [];
    let p = 0;
    for (let k = 0; k < 60; k += 1) {
      for (let t = D('2024-01-28'); t <= D('2025-12-31'); t = Date.UTC(new Date(t).getUTCFullYear(), new Date(t).getUTCMonth() + 1, 28)) payments.push(contractorPayment(p++, k, day(t)));
    }
    data = {
      locations: Array.from({ length: 130 }, (_, k) => location(k)),
      departments: Array.from({ length: 12 }, (_, k) => department(k)),
      employees: Array.from({ length: 260 }, (_, k) => employee(k)),
      contractors: Array.from({ length: 140 }, (_, k) => contractor(k)),
      schedules,
      payrolls,
      payments,
      next: { payroll: n, payment: p, employee: 260, location: 130 },
      policies: [
        { uuid: uid('policy', 0), company_uuid: COMPANY, name: 'Vacation', policy_type: 'vacation', accrual_method: 'per_hour_paid', accrual_rate: '0.0385', accrual_rate_unit: '1.0', paid_out_on_termination: true, accrual_waiting_period_days: 0, carryover_limit_hours: '40.0', max_accrual_hours_per_year: '80.0', max_hours: '120.0', policy_reset_date: '01-01', complete: true, version: 'p0', is_active: true, employees: Array.from({ length: ACTIVE }, (_, k) => ({ uuid: uid('employee', k), balance: String(10 + (k % 30)) })) },
        { uuid: uid('policy', 1), company_uuid: COMPANY, name: 'Sick leave', policy_type: 'sick', accrual_method: 'per_calendar_year', accrual_rate: '40.0', accrual_rate_unit: null, paid_out_on_termination: false, accrual_waiting_period_days: 90, carryover_limit_hours: null, max_accrual_hours_per_year: null, max_hours: '48.0', policy_reset_date: null, complete: true, version: 'p1', is_active: true, employees: [{ uuid: uid('employee', 1), balance: '16.0' }] },
        { uuid: uid('policy', 2), company_uuid: COMPANY, name: 'Old floating holiday', policy_type: 'custom', accrual_method: 'unlimited', accrual_rate: null, accrual_rate_unit: null, paid_out_on_termination: false, accrual_waiting_period_days: null, carryover_limit_hours: null, max_accrual_hours_per_year: null, max_hours: null, policy_reset_date: null, complete: true, version: null, is_active: false, employees: [] },
      ],
      earning: {
        default: ['Bonus', 'Cash Tips', 'Commission', 'Correction Payment', 'Paycheck Tips', 'Severance', 'Minimum Wage Adjustment', 'Reimbursement'].map((name, k) => ({ uuid: uid('earning', k), name, active: true })),
        custom: [
          { uuid: uid('earning', 100), name: 'Shift differential', active: true, category: 'Other', included_in_overtime_pay: true },
          { uuid: uid('earning', 101), name: 'Referral bonus', active: true, category: 'DiscretionaryBonus', included_in_overtime_pay: false },
          { uuid: uid('earning', 102), name: 'Old stipend', active: false, category: 'OtherNonTaxable', included_in_overtime_pay: false },
        ],
      },
      benefits: Array.from({ length: 6 }, (_, k) => ({ uuid: uid('benefit', k), version: `b${k}`, company_uuid: COMPANY, benefit_type: [1, 2, 3, 5, 105, 6][k], active: k !== 5, description: ['Medical plan', 'Dental plan', 'Vision plan', '401(k)', 'Roth 401(k)', 'Old commuter'][k], source: k < 3 ? 'external' : 'partnered', partner_name: k < 3 ? null : 'Retirement Co', enrollment_count: [180, 150, 90, 120, 40, 0][k], deletable: k === 5, supports_percentage_amounts: k === 3 || k === 4, responsible_for_employer_taxes: false, responsible_for_employee_w2: false, catch_up_type: k === 3 ? 'elective' : null })),
      admins: Array.from({ length: 7 }, (_, k) => ({ uuid: uid('admin', k), email: `admin${k}@example.com`, first_name: `Admin${k}`, last_name: 'Payroll', phone: k % 2 ? null : `212555${1000 + k}` })),
    };
  };
  build();

  const fail = (status, message, key = 'base', category = 'invalid_attribute_value') => ({ status, json: { errors: [{ error_key: key, category, message }] } });

  const sizeOf = (req) => {
    const per = req.query.has('per') ? Number(req.query.get('per')) : 25;
    const page = req.query.has('page') ? Number(req.query.get('page')) : 1;
    return { per: Math.min(Math.max(per, 1), 100), page: Math.max(page, 1) };
  };
  // One page of a list, with Gusto's paging headers.
  const page = (req, rows) => {
    const { per, page: n } = sizeOf(req);
    const pages = Math.ceil(rows.length / per);
    return { json: rows.slice((n - 1) * per, n * per), headers: { 'x-page': String(n), 'x-per-page': String(per), 'x-total-count': String(rows.length), 'x-total-pages': String(pages) } };
  };
  const dateParam = (req, name) => {
    const v = req.query.get(name);
    return v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
  };

  const oauth = (req) => {
    const b = req.body || {};
    if (!String(req.headers['content-type'] || '').includes('json')) return { status: 415, json: { error: 'unsupported_media_type' } };
    if (b.client_id !== CLIENT_ID || b.client_secret !== CLIENT_SECRET) return { status: 401, json: { error: 'invalid_client', error_description: 'Client authentication failed due to unknown client, no client authentication included, or unsupported authentication method.' } };
    if (b.grant_type !== 'refresh_token' || !valid.has(b.refresh_token)) return { status: 400, json: { error: 'invalid_grant', error_description: 'The provided authorization grant is invalid, expired, revoked, does not match the redirection URI used in the authorization request, or was issued to another client.' } };
    valid.delete(b.refresh_token); // each refresh token works once
    refreshN += 1;
    accessN += 1;
    const refresh = `recorded-gusto-refresh-${refreshN}`;
    valid.add(refresh);
    const token = `recorded-gusto-access-${accessN}`;
    access.add(token);
    return { json: { access_token: token, token_type: 'Bearer', expires_in: 7200, created_at: Math.floor(Date.now() / 1000), refresh_token: refresh, scope: 'public companies:read employees:read payrolls:read' } };
  };

  const handler = (req) => {
    if (req.path === '/oauth/token' && req.method === 'POST') return oauth(req);
    const token = (req.headers.authorization || '').replace(/^Bearer /, '');
    if (!access.has(token) && token !== COMPANY_TOKEN) return { status: 401, json: { message: 'The access token is invalid or has expired' } };
    if (req.headers['x-gusto-api-version']) versions.add(req.headers['x-gusto-api-version']);
    if (req.method !== 'GET') return fail(405, 'Method not allowed');
    if (req.path === '/v1/token_info') return { json: { scope: 'companies:read employees:read payrolls:read public', resource: { type: 'Company', uuid: COMPANY }, resource_owner: { type: 'CompanyAdmin', uuid: uid('admin', 0) } } };
    const m = /^\/v1\/companies\/([^/]+)(\/.*)?$/.exec(req.path);
    if (!m) return fail(404, 'Not found', 'base', 'not_found');
    if (m[1] !== COMPANY) return fail(404, 'Company not found', 'company_uuid', 'not_found');
    calls += 1;
    if (calls === 5) return { status: 429, headers: { 'retry-after': '1' }, json: { errors: [{ error_key: 'base', category: 'rate_limit_exceeded', message: 'Rate limit exceeded' }] } };
    const p = m[2] || '';
    if (p === '') return { json: { uuid: COMPANY, name: 'Sample Bakery Inc.', slug: 'sample-bakery', trade_name: 'Sample Bakery', ein: '00-0000000', entity_type: 'C-Corporation', company_status: 'Approved', tier: 'plus', is_suspended: false, is_partner_managed: false, contractor_only: false, is_high_risk_business: false, is_marijuana_business: false, pay_schedule_type: 'by_department', join_date: '2019-03-01', funding_type: 'ach', locations: data.locations.slice(0, 2).map((l) => ({ uuid: l.uuid, street_1: l.street_1, city: l.city, state: l.state, zip: l.zip, country: 'USA', active: true })), compensations: { hourly: [{ name: 'Overtime', multiple: 1.5 }], fixed: [{ name: 'Bonus' }], paid_time_off: [{ name: 'Vacation Hours' }] }, primary_signatory: null, primary_payroll_admin: { uuid: uid('admin', 0), first_name: 'Admin0', last_name: 'Payroll', email: 'admin0@example.com', phone: null } } };
    if (p === '/locations') return page(req, data.locations);
    if (p === '/departments') return { json: data.departments };
    if (p === '/employees') {
      if (req.query.get('sort_by') && !/^(created_at|name|onboarding_status)(:(asc|desc))?$/.test(req.query.get('sort_by'))) return { status: 422, json: { errors: [{ error_key: 'sort_by', category: 'invalid_attribute_value', message: 'sort_by is not supported' }] } };
      return page(req, data.employees);
    }
    if (p === '/contractors') return page(req, data.contractors);
    if (p === '/pay_schedules') return page(req, data.schedules);
    if (p === '/admins') return page(req, data.admins);
    if (p === '/time_off_policies') return { json: data.policies };
    if (p === '/earning_types') return { json: data.earning };
    if (p === '/company_benefits') return { json: data.benefits.map((b) => { const out = { ...b }; if (req.query.get('enrollment_count') !== 'true') delete out.enrollment_count; return out; }) };
    if (p === '/payrolls') {
      const from = dateParam(req, 'start_date');
      const to = dateParam(req, 'end_date');
      if (!from || !to) return fail(422, 'start_date and end_date are required here', 'start_date');
      if (D(to) - D(from) > 366 * DAY) return fail(422, 'start_date and end_date cannot be more than 1 year apart', 'end_date');
      const statuses = (req.query.get('processing_statuses') || 'processed').split(',');
      const types = (req.query.get('payroll_types') || 'regular').split(',');
      const rows = data.payrolls
        .filter((x) => statuses.includes(x.processed ? 'processed' : 'unprocessed') && types.includes(x.external ? 'external' : x.off_cycle ? 'off_cycle' : 'regular'))
        .filter((x) => x.pay_period.start_date >= from && x.pay_period.start_date <= to)
        .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.uuid.localeCompare(b.uuid))
        .map((x) => {
          const { employee_compensations: _, totals, ...rest } = x;
          return (req.query.get('include') || '').split(',').includes('totals') ? { ...rest, totals } : rest;
        });
      return page(req, rows);
    }
    const one = /^\/payrolls\/([^/]+)$/.exec(p);
    if (one) {
      const x = data.payrolls.find((r) => r.uuid === one[1]);
      if (!x) return fail(404, 'Payroll not found', 'payroll_uuid', 'not_found');
      const { per, page: n } = sizeOf(req);
      const taxes = (req.query.get('include') || '').split(',').includes('taxes');
      const { totals: _, ...rest } = x;
      return { json: { ...rest, employee_compensations: x.employee_compensations.slice((n - 1) * per, n * per).map((c) => { if (taxes) return c; const { taxes: __, ...out } = c; return out; }) } };
    }
    if (p === '/contractor_payments') {
      const from = dateParam(req, 'start_date');
      if (!from) return fail(422, 'start_date is required', 'start_date');
      const to = dateParam(req, 'end_date') || day(Date.now());
      const rows = data.payments.filter((x) => x.date >= from && x.date <= to).sort((a, b) => b.date.localeCompare(a.date) || a.uuid.localeCompare(b.uuid));
      const out = page(req, rows);
      const groups = new Map();
      for (const pmt of out.json) {
        if (!groups.has(pmt.contractor_uuid)) groups.set(pmt.contractor_uuid, { contractor_uuid: pmt.contractor_uuid, reimbursement_total: 0, wage_total: 0, payments: [] });
        const g = groups.get(pmt.contractor_uuid);
        g.payments.push(pmt);
        g.reimbursement_total += Number(pmt.reimbursement);
        g.wage_total += Number(pmt.wage_total);
      }
      const list = [...groups.values()].map((g) => ({ ...g, reimbursement_total: cents(g.reimbursement_total), wage_total: cents(g.wage_total) }));
      return { headers: out.headers, json: { total: { reimbursements: cents(rows.reduce((a, x) => a + Number(x.reimbursement), 0)), wages: cents(rows.reduce((a, x) => a + Number(x.wage_total), 0)) }, contractor_payments: list } };
    }
    return fail(404, 'Not found', 'base', 'not_found');
  };

  return {
    company: COMPANY,
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    refreshToken: REFRESH,
    companyToken: COMPANY_TOKEN,
    handler,
    versions,
    data: () => data,
    // New and changed data: a new weekly and a new every-other-week payroll
    // and a bonus payroll, all paid yesterday; three new contractor payments;
    // a new employee (two jobs) and a changed one; a new location; a renamed
    // department; a new admin.
    advance: () => {
      const now = Date.now();
      const today = D(day(now));
      const add = (opts) => data.payrolls.push(payroll(data.next.payroll++, opts));
      add({ schedule: 0, start: day(today - 12 * DAY), end: day(today - 6 * DAY), check: day(today - DAY), people: onSchedule(0) });
      add({ schedule: 1, start: day(today - 19 * DAY), end: day(today - 6 * DAY), check: day(today - DAY), people: onSchedule(1) });
      add({ schedule: null, start: day(today - 2 * DAY), end: day(today - 2 * DAY), check: day(today - DAY), offCycle: true, people: [7, 8] });
      for (const k of [1, 2, 3]) data.payments.push(contractorPayment(data.next.payment++, k, day(today - DAY)));
      data.employees.push(employee(data.next.employee++));
      Object.assign(data.employees[10], { title: 'Senior Engineer', version: 'e10b' });
      data.locations.push(location(data.next.location++));
      data.departments[3].title = 'Finance & Accounting';
      data.admins.push({ uuid: uid('admin', 7), email: 'admin7@example.com', first_name: 'Admin7', last_name: 'Payroll', phone: null });
    },
  };
};

module.exports = { createGustoApi, API, COMPANY, uid };
