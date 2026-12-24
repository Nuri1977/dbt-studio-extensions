'use strict';
// End to end against recorded Gusto responses (tests/recorded/gustoApi.js,
// written by hand from Gusto's API reference with made-up sample data, not
// captured from a real company): the OAuth token endpoint, which hands out
// a new refresh token on every refresh, and the API. Check, discover, a
// first sync of every stream into a DuckDB warehouse (with one rate limit
// answer on the way), then new and changed data and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createGustoApi, API, COMPANY } = require('./recorded/gustoApi');
const hooks = require('../hooks');
const connector = require('../main');

const api = createGustoApi();
// No company UUID: the source asks which company the token is for.
const config = { environment: 'production', auth_type: 'oauth', client_id: api.clientId, client_secret: ` ${api.clientSecret} `, refresh_token: api.refreshToken, start_date: '2025-01-01', lookback_days: 45 };
const STREAMS = ['companies', 'locations', 'departments', 'employees', 'jobs', 'contractors', 'pay_schedules', 'payrolls', 'payroll_employee_compensations', 'contractor_payments', 'time_off_policies', 'earning_types', 'company_benefits', 'admins'];

runRecordedApiSuite({
  name: 'Gusto',
  type: 'source-gusto',
  connector,
  api: {
    origins: { [API]: api.handler },
    advance: () => {
      api.advance();
      hooks.forgetAccessTokens();
    },
  },
  config,
  badConfig: { ...config, refresh_token: 'recorded-gusto-refresh-revoked' },
  badMessage: /Gusto refused the sign-in: The provided authorization grant is invalid.*paste the new refresh token/,
  streams: STREAMS,
  // Payrolls whose pay period starts on or after the start date (52 weekly,
  // 26 every other week, 24 twice a month, 4 bonus and the year-end bonus),
  // each one's employee pay (the year-end bonus in three pages), and the
  // contractor payments of 2025; the rest read whole.
  first: { companies: 1, locations: 130, departments: 12, employees: 260, jobs: 312, contractors: 140, pay_schedules: 3, payrolls: 107, payroll_employee_compensations: 1983, contractor_payments: 720, time_off_policies: 3, earning_types: 11, company_benefits: 6, admins: 7 },
  // From 45 days before each cursor: 9 payrolls of December again and the 3
  // new ones; the pay of every payroll paid since then (444 again, 32 new);
  // two months of contractor payments again (120) and 3 new ones.
  second: { companies: 1, locations: 131, departments: 12, employees: 261, jobs: 314, contractors: 140, pay_schedules: 3, payrolls: 12, payroll_employee_compensations: 476, contractor_payments: 123, time_off_policies: 3, earning_types: 11, company_benefits: 6, admins: 8 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.payrolls'), 110);
    assert.equal(await n('SELECT count(*) AS n FROM raw.payroll_employee_compensations'), 2015);
    assert.equal(await n('SELECT count(*) AS n FROM raw.contractor_payments'), 723);
    const [bonus] = await warehouse("SELECT off_cycle, off_cycle_reason, check_date::VARCHAR AS check_date, typeof(gross_pay) AS ty, pay_schedule_uuid FROM raw.payrolls WHERE pay_period_start_date = DATE '2025-12-15' AND off_cycle");
    assert.deepEqual(bonus, { off_cycle: true, off_cycle_reason: 'Bonus', check_date: '2025-12-19', ty: 'DOUBLE', pay_schedule_uuid: null });
    // Paid on 2025-12-19: the year-end bonus (211), a weekly payroll (10) and
    // an every-other-week payroll (20).
    assert.equal(await n("SELECT count(*) AS n FROM raw.payroll_employee_compensations WHERE check_date = DATE '2025-12-19'"), 241);
    assert.equal(await n("SELECT count(*) AS n FROM raw.payroll_employee_compensations c JOIN raw.payrolls p ON p.uuid = c.payroll_uuid WHERE p.off_cycle AND p.pay_period_start_date = DATE '2025-12-15'"), 211);
    const [pay] = await warehouse("SELECT gross_pay, net_pay, json_array_length(hourly_compensations)::INTEGER AS h, json_array_length(taxes)::INTEGER AS t FROM raw.payroll_employee_compensations WHERE employee_uuid = 'a3000000-0001-4000-8000-000000000001' AND check_date = DATE '2025-01-17'");
    assert.deepEqual(pay, { gross_pay: 1085, net_pay: 802.9, h: 1, t: 2 });
    assert.equal((await warehouse("SELECT title FROM raw.departments WHERE uuid = 'a2000000-0003-4000-8000-000000000003'"))[0].title, 'Finance & Accounting');
    assert.equal((await warehouse("SELECT title FROM raw.employees WHERE employee_code = 'E0010'"))[0].title, 'Senior Engineer');
    assert.equal(await n("SELECT count(*) AS n FROM raw.employees WHERE terminated"), 50, "49 at first, and the employee added later is past ACTIVE");
    assert.deepEqual(await warehouse("SELECT kind, count(*)::INTEGER AS n FROM raw.earning_types GROUP BY kind ORDER BY kind"), [{ kind: 'custom', n: 3 }, { kind: 'default', n: 8 }]);
    assert.equal((await warehouse("SELECT json_array_length(employee_balances)::INTEGER AS n FROM raw.time_off_policies WHERE name = 'Vacation'"))[0].n, 211);
    // An hourly contractor's payment: (20 + n % 15) hours at 60, plus 100 every 12th.
    const [cp] = await warehouse("SELECT invoice_number, wage_total, typeof(date) AS ty FROM raw.contractor_payments WHERE contractor_uuid = 'a5000000-0001-4000-8000-000000000001' ORDER BY date LIMIT 1");
    const k = Number(cp.invoice_number.replace('INV-', ''));
    assert.deepEqual({ wage_total: cp.wage_total, ty: cp.ty }, { wage_total: (20 + (k % 15)) * 60 + (k % 12 === 0 ? 100 : 0), ty: 'DATE' });
    const [job] = await warehouse("SELECT rate, payment_unit, employee_uuid FROM raw.jobs WHERE uuid = 'a4000000-0050-4000-8000-000000000050'");
    assert.deepEqual(job, { rate: 35, payment_unit: 'Hour', employee_uuid: 'a3000000-0005-4000-8000-000000000005' });
    // Sensitive personal fields are not columns.
    const cols = (await warehouse("SELECT column_name FROM information_schema.columns WHERE table_schema = 'raw' AND table_name IN ('employees', 'contractors', 'companies')")).map((r) => r.column_name);
    for (const c of ['ssn', 'hidden_ssn', 'date_of_birth', 'garnishments', 'ein', 'masked_ein', 'address', 'current_home_address']) assert.ok(!cols.includes(c), c);

    const apiRequests = requests.filter((r) => r.path.startsWith('/v1/'));
    assert.ok(apiRequests.every((r) => r.headers['x-gusto-api-version'] === '2026-12-01'), 'every request names the API version');
    assert.ok(apiRequests.filter((r) => r.path.startsWith('/v1/companies/')).every((r) => r.path.startsWith(`/v1/companies/${COMPANY}`)), 'the company from token_info');
    assert.ok(apiRequests.some((r) => r.path === '/v1/token_info'));
    const lists = apiRequests.filter((r) => r.path === `/v1/companies/${COMPANY}/payrolls`);
    assert.ok(lists.every((r) => r.query.get('include') === 'totals' && r.query.get('processing_statuses') === 'processed' && r.query.get('payroll_types') === 'regular,off_cycle,external' && r.query.get('per') === '100'));
    assert.ok(lists.some((r) => r.query.get('page') === '2'), 'payrolls were paged');
    assert.ok(lists.every((r) => Date.parse(r.query.get('end_date')) - Date.parse(r.query.get('start_date')) <= 365 * 86400000), 'windows of at most a year');
    assert.ok(apiRequests.some((r) => /\/payrolls\/[^/]+$/.test(r.path) && r.query.get('page') === '3'), 'employee pay paged within a payroll');
    assert.ok(apiRequests.filter((r) => r.path.endsWith('/contractor_payments')).some((r) => r.query.get('page') === '8'));
    // Each refresh token works once: the pasted one once, then the kept one.
    const tokens = requests.filter((r) => r.path === '/oauth/token');
    assert.ok(tokens.every((r) => r.body.grant_type === 'refresh_token' && r.body.client_id === api.clientId && r.body.client_secret === api.clientSecret && !('redirect_uri' in r.body)));
    assert.equal(tokens.filter((r) => r.body.refresh_token === api.refreshToken).length, 1);
    assert.equal(tokens[tokens.length - 1].body.refresh_token, 'recorded-gusto-refresh-1');
  },
});
