'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { fakeApi } = require('../../core/tests/support/studio');
const { startApi, redirect } = require('../../core/tests/support/apiServer');
const core = require('../../core/main');
const { validateDefinition, loadConfigSource } = require('../../core/lib/declarative');
const expr = require('../../core/lib/expr');
const hooks = require('../hooks');
const connector = require('../main');
const definition = require('../connector.json');
const { createGustoApi, API, COMPANY } = require('./recorded/gustoApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'), { hooks });
const COMPANY_ID = '7b1d0df1-6403-4a06-8768-c1dd7d24d27a';
const config = { environment: 'production', auth_type: 'oauth', client_id: 'c', client_secret: 's', refresh_token: 'r', company_id: COMPANY_ID, start_date: '2025-01-01', lookback_days: 45 };
const STREAMS = ['companies', 'locations', 'departments', 'employees', 'jobs', 'contractors', 'pay_schedules', 'payrolls', 'payroll_employee_compensations', 'contractor_payments', 'time_off_policies', 'earning_types', 'company_benefits', 'admins'];
const INCREMENTAL = ['payrolls', 'payroll_employee_compensations', 'contractor_payments'];

// The connector's vars for a config, worked out in order as the engine does.
const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {} };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope, hooks);
  return scope.vars;
};
const byName = async (cfg = config) => Object.fromEntries((await source().streams(cfg)).map((s) => [s.name, s]));
const failure = async (cfg) => source().checkConnection(cfg).catch((e) => [false, e.message]);

const withApi = async (fn) => {
  const api = createGustoApi();
  const server = await startApi(api.handler);
  redirect({ [API]: server });
  try {
    await fn(api, server);
  } finally {
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
    hooks.forgetAccessTokens();
    hooks.forgetCompanies();
  }
};

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
});

test('vars: the environment picks the host; the API version, company, start and look-back', () => {
  assert.equal(varsOf({}).host, 'https://api.gusto.com');
  assert.equal(varsOf({ environment: 'demo' }).host, 'https://api.gusto-demo.com');
  assert.equal(varsOf({}).version, '2026-12-01');
  assert.equal(varsOf({ api_version: ' 2025-06-15 ' }).version, '2025-06-15');
  assert.equal(varsOf({ company_id: ` ${COMPANY_ID.toUpperCase()} ` }).company, COMPANY_ID);
  assert.equal(varsOf({ company_id: '' }).company, null);
  assert.equal(varsOf({}).start, '2012-01-01');
  assert.equal(varsOf({ start_date: '2025-01-01' }).start, '2025-01-01');
  assert.equal(varsOf({}).lookback, 45);
  assert.equal(varsOf({ lookback_days: 0 }).lookback, 0);
  assert.equal(definition.requester.headers['X-Gusto-API-Version'], '{{ vars.version }}');
});

test('settings problems say what to fix', async () => {
  for (const [cfg, want] of [
    [{ ...config, environment: 'staging' }, /production or demo/],
    [{ ...config, refresh_token: '' }, /OAuth needs the client ID and secret/],
    [{ ...config, client_secret: '' }, /OAuth needs the client ID and secret/],
    [{ environment: 'production', auth_type: 'access_token' }, /Paste a company access token/],
    [{ ...config, company_id: 'acme' }, /company UUID looks like/],
    [{ ...config, api_version: 'v1' }, /API version is a date/],
  ]) {
    const [ok, message] = await failure(cfg); // eslint-disable-line no-await-in-loop
    assert.equal(ok, false);
    assert.match(message, want);
  }
});

test('sign-in: OAuth through the hook, or a pasted access token; secrets are secret', () => {
  assert.deepEqual(Object.keys(definition.requester.auth.cases), ['oauth', 'access_token']);
  assert.deepEqual(definition.requester.auth.cases.oauth, { type: 'hook', name: 'gustoAuth' });
  assert.deepEqual(definition.requester.auth.cases.access_token, { type: 'bearer', token: '{{ config.access_token | trim }}' });
  for (const k of ['client_secret', 'refresh_token', 'access_token']) assert.equal(definition.spec.properties[k].secret, true, k);
  assert.equal(definition.spec.properties.client_id.secret, undefined);
});

test('the sign-in posts JSON to the token endpoint, keeps the replaced refresh token and uses it next time', async () => {
  const issued = ['r0'];
  const seen = [];
  const http = {
    request: async ({ method, url, json }) => {
      seen.push({ method, url, json });
      if (json.refresh_token !== issued[issued.length - 1]) {
        const e = new Error('invalid_grant');
        e.status = 400;
        e.body = { error: 'invalid_grant', error_description: 'The provided authorization grant is invalid.' };
        throw e;
      }
      issued.push(`r${issued.length}`);
      return { body: { access_token: `a${issued.length}`, refresh_token: issued[issued.length - 1], expires_in: 7200, token_type: 'Bearer' } };
    },
  };
  const cfg = { environment: 'demo', client_id: ' c ', client_secret: 's ', refresh_token: 'r0', redirect_uri: ' https://example.com/cb ' };
  hooks.useKeystore(null);
  assert.deepEqual(await hooks.gustoAuth({ config: cfg }, { http }), { headers: { authorization: 'Bearer a2' } });
  assert.deepEqual(seen[0], { method: 'POST', url: 'https://api.gusto-demo.com/oauth/token', json: { grant_type: 'refresh_token', refresh_token: 'r0', client_id: 'c', client_secret: 's', redirect_uri: 'https://example.com/cb' } });
  assert.deepEqual(await hooks.gustoAuth({ config: cfg }, { http }), { headers: { authorization: 'Bearer a2' } }, 'the access token is kept while it lasts');
  assert.equal(seen.length, 1);
  hooks.forgetAccessTokens();
  assert.deepEqual(await hooks.gustoAuth({ config: cfg }, { http }), { headers: { authorization: 'Bearer a3' } }, 'signed in with the kept refresh token');
  assert.equal(seen[1].json.refresh_token, 'r1');
  hooks.forgetAccessTokens();
  await assert.rejects(hooks.gustoAuth({ config: { ...cfg, refresh_token: 'r-old' } }, { http }), (e) => e.failureType === 'config_error' && /Gusto refused the sign-in: The provided authorization grant is invalid.*paste the new refresh token/.test(e.message));
  hooks.forgetAccessTokens();
});

test('the sign-in: no redirect URI when empty; two requests at once share one refresh', async () => {
  let calls = 0;
  const http = {
    request: async ({ json }) => {
      calls += 1;
      assert.ok(!('redirect_uri' in json));
      await new Promise((r) => setTimeout(r, 10));
      return { body: { access_token: 'a', refresh_token: `n${calls}`, expires_in: 7200 } };
    },
  };
  hooks.useKeystore(null);
  const cfg = { client_id: 'once', client_secret: 's', refresh_token: 'r' };
  const [a, b] = await Promise.all([hooks.gustoAuth({ config: cfg }, { http }), hooks.gustoAuth({ config: cfg }, { http })]);
  assert.deepEqual([a, b, calls], [{ headers: { authorization: 'Bearer a' } }, { headers: { authorization: 'Bearer a' } }, 1]);
  hooks.forgetAccessTokens();
});

test('the sign-in keeps the refresh token in Studio\'s keystore when there is one', async () => {
  const saved = new Map();
  hooks.useKeystore({ getCredential: async (k) => saved.get(k), setCredential: async (k, v) => saved.set(k, v) });
  const http = { request: async () => ({ body: { access_token: 'a', refresh_token: 'r-new', expires_in: 7200 } }) };
  await hooks.gustoAuth({ config: { client_id: 'k', client_secret: 's', refresh_token: 'r' } }, { http });
  assert.deepEqual([...saved.values()], ['r-new']);
  assert.match([...saved.keys()][0], /^inlet-gusto-[0-9a-f]{32}$/);
  assert.notEqual(hooks.nameOf({ client_id: 'k', refresh_token: 'r' }), hooks.nameOf({ environment: 'demo', client_id: 'k', refresh_token: 'r' }), 'demo and production are kept apart');
  hooks.useKeystore(null);
  hooks.forgetAccessTokens();
});

test('error text: Gusto\'s errors list, a message, or an OAuth error', () => {
  const text = (body) => definition.requester.error.map((t) => expr.render(t, { response: body })).find((x) => x !== null && x !== undefined && x !== '');
  assert.equal(text({ errors: [{ error_key: 'end_date', category: 'invalid_attribute_value', message: 'start_date and end_date cannot be more than 1 year apart' }] }), 'start_date and end_date cannot be more than 1 year apart');
  assert.equal(text({ errors: [{ error_key: 'base', category: 'rate_limit_exceeded' }] }), 'base: rate_limit_exceeded');
  assert.equal(text({ message: 'The access token is invalid or has expired' }), 'The access token is invalid or has expired');
  assert.equal(text({ error: 'invalid_grant', error_description: 'expired' }), 'expired');
  assert.equal(text({ error: 'invalid_client' }), 'invalid_client');
});

test('the company: the setting, or the one token_info names', async () => {
  assert.equal(hooks.gustoCompany({ company_id: ` ${COMPANY_ID.toUpperCase()} ` }), COMPANY_ID);
  assert.throws(() => hooks.gustoCompany({ access_token: 'unknown' }), /company is not known yet/);
  assert.deepEqual(await hooks.findCompany({ company_id: COMPANY_ID }, { send: async () => assert.fail('no request when the UUID is set') }), []);
  const cfg = { auth_type: 'access_token', access_token: 't-found' };
  assert.deepEqual(await hooks.findCompany(cfg, { send: async (req) => ({ body: { resource: { type: 'Company', uuid: COMPANY_ID.toUpperCase() } }, req }) }), []);
  assert.equal(hooks.gustoCompany(cfg), COMPANY_ID);
  await assert.rejects(hooks.findCompany({ auth_type: 'access_token', access_token: 't-user' }, { send: async () => ({ body: { resource: { type: 'User', uuid: COMPANY_ID } } }) }), (e) => e.failureType === 'config_error' && /not for one company \(it is for User\)/.test(e.message));
  hooks.forgetCompanies();
  assert.throws(() => hooks.gustoCompany(cfg), /not known yet/);
});

test('streams: every path under the company; payrolls, employee pay and contractor payments incremental', async () => {
  const by = await byName();
  assert.deepEqual(Object.keys(by), STREAMS);
  for (const s of Object.values(by)) assert.ok(expr.render(s.def.request.path, { config, slice: { parent: { uuid: 'p1' } } }, hooks).startsWith(`/v1/companies/${COMPANY_ID}`), s.name);
  assert.deepEqual(Object.values(by).filter((s) => s.def.incremental).map((s) => s.name), INCREMENTAL);
  assert.equal(by.payrolls.def.incremental.cursor, 'check_date');
  assert.equal(by.payroll_employee_compensations.def.incremental.cursor, 'check_date');
  assert.equal(by.contractor_payments.def.incremental.cursor, 'date');
  assert.deepEqual(by.payroll_employee_compensations.def.primaryKey, ['payroll_uuid', 'employee_uuid']);
  assert.equal(by.employees.def.primaryKey, 'uuid');
});

test('paging: page and per=100, stopping at X-Total-Pages or a short page', async () => {
  const by = await byName();
  for (const name of ['locations', 'employees', 'jobs', 'contractors', 'pay_schedules', 'payrolls', 'payroll_employee_compensations', 'contractor_payments', 'admins']) {
    assert.equal(by[name].def.paginate.type, 'page_number', name);
    assert.deepEqual([by[name].def.request.query.page, by[name].def.request.query.per], ['{{ page.number }}', 100], name);
  }
  for (const name of ['companies', 'departments', 'time_off_policies', 'earning_types', 'company_benefits']) assert.equal(by[name].def.paginate.type, 'none', name);
  const stop = (scope) => expr.truthy(expr.render(by.locations.def.paginate.stop, scope));
  assert.equal(stop({ headers: { 'x-total-pages': '2' }, page: { number: 1, count: 100 } }), false);
  assert.equal(stop({ headers: { 'x-total-pages': '2' }, page: { number: 2, count: 30 } }), true);
  assert.equal(stop({ headers: {}, page: { number: 3, count: 100 } }), false, 'no headers (employee pay inside a payroll): a full page goes on');
  assert.equal(stop({ headers: {}, page: { number: 3, count: 11 } }), true);
});

test('payrolls: processed regular, off-cycle and external payrolls with totals, by pay period in windows under a year', async () => {
  const by = await byName();
  const p = by.payrolls.def;
  assert.deepEqual([p.slices.type, p.slices.step], ['time_windows', '364d']);
  const q = expr.renderDeep(p.request.query, { slice: { start: '2025-01-01T00:00:00.000Z', end: '2025-12-31T00:00:00.000Z' }, page: { number: 2 } });
  assert.deepEqual(q, { processing_statuses: 'processed', payroll_types: 'regular,off_cycle,external', include: 'totals', start_date: '2025-01-01', end_date: '2025-12-31', sort_order: 'asc', page: 2, per: 100 });
  assert.deepEqual([p.incremental.lookback, p.incremental.start], ['{{ vars.lookback }}d', '{{ vars.start }}']);
  assert.equal(p.dedupe, true, 'a payroll read again in the look-back is kept once');
  const e = by.payroll_employee_compensations.def;
  assert.deepEqual([e.slices.type, e.slices.stream], ['parent', 'payrolls']);
  assert.equal(e.request.query.include, 'taxes');
  const where = (start, check) => expr.truthy(expr.render(e.slices.where, { start, record: { check_date: check } }));
  assert.equal(where('2025-06-01', '2025-05-31'), false);
  assert.equal(where('2025-06-01', '2025-06-01'), true);
  assert.equal(where(null, '2012-01-01'), true);
  const c = by.contractor_payments.def;
  assert.equal(c.request.query.group_by_date, false);
  assert.deepEqual(c.records, { path: 'contractor_payments', each: 'payments' });
});

test('rows: nested pay period and totals, IDs of linked records, numbers from strings', async () => {
  const by = await byName();
  const pr = by.payrolls.toRow({ payroll_uuid: 'p1', company_uuid: COMPANY_ID, check_date: '2025-01-17', off_cycle: false, pay_period: { start_date: '2025-01-01', end_date: '2025-01-07', pay_schedule_uuid: 's0' }, totals: { gross_pay: '1435.00', net_pay: '1061.90', employer_taxes: '114.80', employee_taxes: '373.10', company_debit: '1549.80' } }, {});
  assert.deepEqual([pr.uuid, pr.pay_period_start_date, pr.pay_period_end_date, pr.pay_schedule_uuid, pr.check_date, pr.gross_pay, pr.net_pay, pr.company_debit, pr.totals.gross_pay], ['p1', '2025-01-01', '2025-01-07', 's0', '2025-01-17', 1435, 1061.9, 1549.8, '1435.00']);
  const ec = by.payroll_employee_compensations.toRow({ employee_uuid: 'e1', gross_pay: '500.00', net_pay: '370.00', check_amount: '370.00', taxes: [{ name: 'Social Security', employer: true, amount: '31.00' }] }, { slice: { parent: { uuid: 'p1', check_date: '2025-12-19' } } });
  assert.deepEqual([ec.payroll_uuid, ec.employee_uuid, ec.check_date, ec.gross_pay, ec.taxes.length], ['p1', 'e1', '2025-12-19', 500, 1]);
  const emp = by.employees.toRow({ uuid: 'e1', first_name: 'A', jobs: [{ uuid: 'j1' }, { uuid: 'j2' }], ssn: '123-45-6789', date_of_birth: '1990-01-01', has_ssn: true }, {});
  assert.deepEqual([emp.job_uuids, emp.has_ssn], [['j1', 'j2'], true]);
  for (const k of ['ssn', 'date_of_birth', 'garnishments', 'current_home_address']) assert.ok(!(k in emp), `${k} is left out`);
  const ctr = by.contractors.toRow({ uuid: 'k1', hourly_rate: '60.00', department_title: 'Sales', ein: '00-0000000', masked_ein: 'XX-XXX0000', address: { city: 'Austin' } }, {});
  assert.deepEqual([ctr.hourly_rate, ctr.department], [60, 'Sales']);
  for (const k of ['ein', 'masked_ein', 'address', 'ssn']) assert.ok(!(k in ctr), `${k} is left out`);
  assert.ok(!('ein' in by.companies.toRow({ uuid: COMPANY_ID, ein: '00-0000000', locations: [{ uuid: 'l1' }], primary_payroll_admin: { uuid: 'a1' } }, {})));
  const co = by.companies.toRow({ uuid: COMPANY_ID, locations: [{ uuid: 'l1' }], primary_payroll_admin: { uuid: 'a1' } }, {});
  assert.deepEqual([co.location_uuids, co.primary_payroll_admin_uuid], [['l1'], 'a1']);
  const job = by.jobs.toRow({ uuid: 'j1', rate: '35.00', payment_unit: 'Hour' }, { parent: { uuid: 'e9' } });
  assert.deepEqual([job.employee_uuid, job.rate], ['e9', 35]);
  const pay = by.contractor_payments.toRow({ uuid: 'cp1', date: '2025-01-28', wage_total: '2100.00', hours: '35.0' }, { parent: { contractor_uuid: 'k1' } });
  assert.deepEqual([pay.contractor_uuid, pay.wage_total, pay.hours, pay.date], ['k1', 2100, 35, '2025-01-28']);
  const dep = by.departments.toRow({ uuid: 'd1', title: 'Sales', employees: [{ uuid: 'e1' }], contractors: [] }, {});
  assert.deepEqual([dep.employee_uuids, dep.contractor_uuids], [['e1'], []]);
  const et = by.earning_types;
  assert.deepEqual(expr.render(et.def.slices.values, {}), ['default', 'custom']);
  assert.equal(et.toRow({ uuid: 'x', name: 'Bonus' }, { slice: { value: 'custom' } }).kind, 'custom');
  const pol = by.time_off_policies.toRow({ uuid: 'p', accrual_rate: '0.0385', employees: [{ uuid: 'e1', balance: '10' }] }, {});
  assert.deepEqual([pol.accrual_rate, pol.employee_balances], [0.0385, [{ uuid: 'e1', balance: '10' }]]);
  assert.equal(by.pay_schedules.toRow({ uuid: 's', auto_pilot: true }, {}).auto_payroll, true, 'the older name of the field is read too');
});

test('Test source: signed in with OAuth or a pasted token; refused, wrong company and non-company tokens say why', async () => {
  await withApi(async (api, server) => {
    const oauth = { environment: 'production', auth_type: 'oauth', client_id: api.clientId, client_secret: api.clientSecret, refresh_token: api.refreshToken };
    assert.deepEqual(await source().checkConnection(oauth), [true, `Signed in to Gusto (production) for company ${COMPANY} as CompanyAdmin.`]);
    const tokenInfo = server.requests.find((r) => r.path === '/v1/token_info');
    assert.equal(tokenInfo.headers.authorization, 'Bearer recorded-gusto-access-1');
    assert.equal(tokenInfo.headers['x-gusto-api-version'], '2026-12-01');
    const pat = { environment: 'production', auth_type: 'access_token', access_token: ` ${api.companyToken} `, company_id: COMPANY };
    assert.deepEqual(await source().checkConnection(pat), [true, `Signed in to Gusto (production) for company ${COMPANY} as CompanyAdmin.`]);
    const [, wrong] = await failure({ ...pat, company_id: COMPANY_ID });
    assert.match(wrong, new RegExp(`This token is for company ${COMPANY}, not ${COMPANY_ID}`));
    const [, refused] = await failure({ ...pat, access_token: 'nope' });
    assert.match(refused, /Gusto refused the token: The access token is invalid or has expired/);
    hooks.forgetAccessTokens();
    const [, revoked] = await failure({ ...oauth, refresh_token: 'recorded-gusto-refresh-revoked' });
    assert.match(revoked, /Gusto refused the sign-in: The provided authorization grant is invalid/);
    const [, client] = await failure({ ...oauth, client_secret: 'wrong' });
    assert.match(client, /Gusto refused the sign-in: Client authentication failed/);
  });
});

test('the recorded API answers like Gusto: paging headers, a year at most, single-use refresh tokens', () => {
  const api = createGustoApi();
  const req = (p, q = {}, extra = {}) => ({ method: 'GET', path: p, query: new URLSearchParams(q), headers: { authorization: `Bearer ${api.companyToken}`, ...extra.headers }, ...extra });
  assert.equal(api.handler(req('/v1/token_info')).json.resource.uuid, COMPANY);
  const loc = api.handler(req(`/v1/companies/${COMPANY}/locations`));
  assert.deepEqual([loc.json.length, loc.headers['x-total-pages'], loc.headers['x-per-page']], [25, '6', '25'], 'per defaults to 25');
  assert.equal(api.handler(req(`/v1/companies/${COMPANY}/payrolls`, { start_date: '2024-01-01', end_date: '2025-06-01' })).status, 422);
  api.handler(req(`/v1/companies/${COMPANY}/departments`));
  assert.equal(api.handler(req(`/v1/companies/${COMPANY}/departments`)).json.length, 12);
  assert.equal(api.handler(req(`/v1/companies/${COMPANY}/departments`)).status, 429, 'the fifth company request is rate limited');
  const token = (refresh) => api.handler({ method: 'POST', path: '/oauth/token', query: new URLSearchParams(), headers: { 'content-type': 'application/json' }, body: { grant_type: 'refresh_token', refresh_token: refresh, client_id: api.clientId, client_secret: api.clientSecret } });
  const first = token(api.refreshToken);
  assert.equal(first.json.refresh_token, 'recorded-gusto-refresh-1');
  assert.equal(token(api.refreshToken).status, 400, 'a refresh token works once');
  const bonus = api.data().payrolls.find((p) => p.off_cycle && p.check_date === '2025-12-19');
  const one = (n) => api.handler(req(`/v1/companies/${COMPANY}/payrolls/${bonus.uuid}`, { page: String(n), per: '100' })).json.employee_compensations.length;
  assert.deepEqual([one(1), one(2), one(3)], [100, 100, 11]);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === definition.type));
  const catalog = await coreApi.invoke('inlet:discover', 'source-gusto', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), INCREMENTAL);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
