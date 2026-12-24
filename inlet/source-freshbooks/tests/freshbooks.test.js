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
const { createFreshbooksApi, API } = require('./recorded/freshbooksApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'), { hooks });
const config = { auth_type: 'oauth', client_id: 'c', client_secret: 's', redirect_uri: 'https://localhost/oauth', refresh_token: 'r', account_id: 'zDmNq', business_id: '77128', start_date: '2025-01-01' };
const ACCOUNTING = ['clients', 'invoices', 'payments', 'expenses', 'items', 'taxes', 'estimates', 'credit_notes', 'other_incomes', 'bills'];
const BUSINESS = ['projects', 'time_entries', 'team_members', 'services'];
const STREAMS = ACCOUNTING.concat(BUSINESS);
const INCREMENTAL = ['clients', 'invoices', 'payments', 'expenses', 'items', 'projects'];
const fns = hooks;

// The connector's vars for a config, worked out in order as the engine does.
const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {} };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope, fns);
  return scope.vars;
};
const render = (template, scope) => expr.render(template, scope, fns);

const withApi = async (fn) => {
  const api = createFreshbooksApi();
  const server = await startApi(api.handler);
  redirect({ [API]: server });
  try {
    await fn(api, server);
  } finally {
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
};

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
  assert.equal(definition.requester.base, 'https://api.freshbooks.com');
});

test('vars: the account ID (letters and digits) and business ID (a number), trimmed', () => {
  assert.deepEqual([varsOf({ account_id: ' zDmNq ', business_id: ' 77128 ' }).account, varsOf({ business_id: ' 77128 ' }).business], ['zDmNq', '77128']);
  assert.equal(varsOf({ account_id: 'zD mNq' }).account, null);
  assert.equal(varsOf({ business_id: 'abc' }).business, null);
  assert.equal(varsOf({}).account, null);
  assert.equal(varsOf({}).team, true);
  assert.equal(varsOf({ team_time_entries: false }).team, false);
});

test('sign-in: OAuth through the hook, or a pasted token; each needs its fields; bad IDs are settings problems', async () => {
  assert.deepEqual(Object.keys(definition.requester.auth.cases), ['oauth', 'access_token']);
  assert.deepEqual(definition.requester.auth.cases.oauth, { type: 'hook', name: 'freshbooksAuth' });
  for (const k of ['client_secret', 'refresh_token', 'access_token']) assert.equal(definition.spec.properties[k].secret, true, k);
  for (const [cfg, want] of [
    [{ ...config, redirect_uri: '' }, /OAuth needs the client ID, secret and redirect URI/],
    [{ auth_type: 'access_token' }, /Paste a FreshBooks access token/],
    [{ ...config, account_id: 'zD-mNq' }, /account ID is letters and digits/],
    [{ ...config, business_id: 'x1' }, /business ID is a number/],
  ]) {
    const [ok, message] = await source().checkConnection(cfg).catch((e) => [false, e.message]); // eslint-disable-line no-await-in-loop
    assert.equal(ok, false);
    assert.match(message, want);
  }
});

test('the sign-in sends the redirect URI, keeps the one-time-use refresh token FreshBooks replaces and uses it next time', async () => {
  const issued = ['r0'];
  const http = {
    request: async ({ url, json }) => {
      assert.equal(url, 'https://api.freshbooks.com/auth/oauth/token');
      assert.deepEqual([json.grant_type, json.client_id, json.client_secret, json.redirect_uri], ['refresh_token', 'c', 's', 'https://localhost/oauth']);
      if (json.refresh_token !== issued[issued.length - 1]) {
        const e = new Error('invalid_grant');
        e.status = 400;
        e.body = { error: 'invalid_grant', error_description: 'The provided authorization grant is invalid.' };
        throw e;
      }
      issued.push(`r${issued.length}`);
      return { body: { access_token: `a${issued.length}`, refresh_token: issued[issued.length - 1], expires_in: 43200, token_type: 'Bearer' } };
    },
  };
  const cfg = { client_id: ' c ', client_secret: 's', redirect_uri: ' https://localhost/oauth ', refresh_token: 'r0' };
  hooks.useKeystore(null);
  assert.deepEqual(await hooks.freshbooksAuth({ config: cfg }, { http }), { headers: { authorization: 'Bearer a2' } });
  assert.deepEqual(await hooks.freshbooksAuth({ config: cfg }, { http }), { headers: { authorization: 'Bearer a2' } }, 'the access token is kept while it lasts');
  hooks.forgetAccessTokens();
  assert.deepEqual(await hooks.freshbooksAuth({ config: cfg }, { http }), { headers: { authorization: 'Bearer a3' } }, 'signed in with the kept refresh token, not the used one');
  hooks.forgetAccessTokens();
  await assert.rejects(hooks.freshbooksAuth({ config: { ...cfg, refresh_token: 'r-old' } }, { http }), (e) => e.failureType === 'config_error' && /refused the sign-in: The provided authorization grant is invalid\. Check/.test(e.message));
});

test('the sign-in keeps the refresh token in Studio\'s keystore when there is one', async () => {
  const saved = new Map();
  hooks.useKeystore({ getCredential: async (k) => saved.get(k), setCredential: async (k, v) => saved.set(k, v) });
  const http = { request: async () => ({ body: { access_token: 'a', refresh_token: 'r-new', expires_in: 43200 } }) };
  await hooks.freshbooksAuth({ config: { client_id: 'k', client_secret: 's', redirect_uri: 'u', refresh_token: 'r' } }, { http });
  assert.deepEqual([...saved.values()], ['r-new']);
  assert.match([...saved.keys()][0], /^inlet-freshbooks-[0-9a-f]{32}$/);
  hooks.useKeystore(null);
  hooks.forgetAccessTokens();
});

test('times: accounting times without a zone are US/Eastern, newer services\' are UTC, zoned times as they are', () => {
  assert.equal(hooks.eastern('2021-04-16 10:31:59'), '2021-04-16T14:31:59.000Z', 'daylight saving time');
  assert.equal(hooks.eastern('2025-01-15 09:00:00'), '2025-01-15T14:00:00.000Z', 'standard time');
  assert.equal(hooks.eastern('2025-03-09 01:30:00'), '2025-03-09T06:30:00.000Z', 'just before the change');
  assert.equal(hooks.eastern('2025-03-09 03:30:00'), '2025-03-09T07:30:00.000Z', 'just after the change');
  assert.equal(hooks.eastern('2025-01-15T09:00:00Z'), '2025-01-15T09:00:00.000Z');
  assert.equal(hooks.eastern('2025-01-15T09:00:00-05:00'), '2025-01-15T14:00:00.000Z');
  assert.equal(hooks.utc('2017-07-12T15:00:53'), '2017-07-12T15:00:53.000Z');
  assert.equal(hooks.utc('2017-07-12 15:00:53'), '2017-07-12T15:00:53.000Z');
  for (const v of [null, undefined, '', '0000-00-00 00:00:00']) assert.equal(hooks.eastern(v), null);
  assert.equal(hooks.eastern('2025-01-15'), '2025-01-15', 'a date alone is left as it is');
});

test('error text: accounting errors, sign-in errors and the newer services\' messages', () => {
  const [accounting, oauth, message] = definition.requester.error;
  assert.equal(render(accounting, { response: { response: { errors: [{ errno: 1012, message: 'The requested account was not found.' }] } } }), 'The requested account was not found.');
  assert.equal(render(oauth, { response: { error: 'invalid_token', error_description: 'The access token is invalid' } }), 'The access token is invalid');
  assert.equal(render(message, { response: { message: 'Business not found' } }), 'Business not found');
});

test('streams: accounting lists need the account ID, the others the business ID', async () => {
  assert.deepEqual((await source().streams(config)).map((s) => s.name), STREAMS);
  assert.deepEqual((await source().streams({ ...config, business_id: '' })).map((s) => s.name), ACCOUNTING);
  assert.deepEqual((await source().streams({ ...config, account_id: '' })).map((s) => s.name), BUSINESS);
  const streams = await source().streams(config);
  assert.deepEqual(streams.filter((s) => s.def.incremental).map((s) => s.name), INCREMENTAL);
  const paths = Object.fromEntries(streams.map((s) => [s.name, render(s.def.request.path, { vars: varsOf(config) })]));
  assert.deepEqual(paths, {
    clients: '/accounting/account/zDmNq/users/clients',
    invoices: '/accounting/account/zDmNq/invoices/invoices',
    payments: '/accounting/account/zDmNq/payments/payments',
    expenses: '/accounting/account/zDmNq/expenses/expenses',
    items: '/accounting/account/zDmNq/items/items',
    taxes: '/accounting/account/zDmNq/taxes/taxes',
    estimates: '/accounting/account/zDmNq/estimates/estimates',
    credit_notes: '/accounting/account/zDmNq/credit_notes/credit_notes',
    other_incomes: '/accounting/account/zDmNq/other_incomes/other_incomes',
    bills: '/accounting/account/zDmNq/bills/bills',
    projects: '/projects/business/77128/projects',
    time_entries: '/timetracking/business/77128/time_entries',
    team_members: '/auth/api/v1/businesses/77128/team_members',
    services: '/comments/business/77128/services',
  });
});

test('incremental accounting lists: search[updated_min] a day before the cursor, then only records changed since it', async () => {
  const invoices = (await source().streams(config)).find((s) => s.name === 'invoices');
  const q = invoices.def.request.query;
  assert.equal(render(q['search[updated_min]'], { start: '2025-03-10T02:00:00.000Z' }), '2025-03-09');
  assert.equal(render(q['search[updated_min]'], { start: null }), null);
  assert.deepEqual([q.per_page, q['include[]']], [100, 'lines']);
  const where = invoices.def.records.where;
  assert.equal(expr.truthy(render(where, { start: '2025-01-01T01:00:00.000Z', record: { updated: '2024-12-31 20:00:00' } })), true, 'the cursor itself is read again (20:00 New York is 01:00 UTC)');
  assert.equal(expr.truthy(render(where, { start: '2025-01-01T01:00:00.000Z', record: { updated: '2024-12-31 19:59:59' } })), false);
  assert.equal(expr.truthy(render(where, { start: null, record: { updated: '2010-01-01 00:00:00' } })), true);
  assert.equal(invoices.def.incremental.cursor, 'updated');
  const estimates = (await source().streams(config)).find((s) => s.name === 'estimates');
  assert.equal(estimates.def.request.query['search[updated_min]'], undefined, 'estimates have no updated filter in the reference');
  assert.equal(estimates.def.incremental, undefined);
});

test('paging: page and per_page, until the last page FreshBooks reports', async () => {
  const streams = await source().streams(config);
  const invoices = streams.find((s) => s.name === 'invoices');
  assert.equal(invoices.def.paginate.type, 'page_number');
  assert.equal(invoices.def.paginate.stopOnEmpty, false, 'a page whose records are all older than the cursor is not the end');
  assert.equal(render(invoices.def.request.query.page, { page: { number: 3 } }), 3);
  const stop = invoices.def.paginate.stop;
  assert.equal(expr.truthy(render(stop, { response: { response: { result: { page: 2, pages: 9 } } } })), false);
  assert.equal(expr.truthy(render(stop, { response: { response: { result: { page: 9, pages: 9 } } } })), true);
  assert.equal(expr.truthy(render(stop, { response: { response: { result: { page: 1, pages: 0 } } } })), true, 'an empty list');
  const projects = streams.find((s) => s.name === 'projects');
  assert.equal(expr.truthy(render(projects.def.paginate.stop, { response: { meta: { page: 1, pages: 2 } } })), false);
  assert.equal(expr.truthy(render(projects.def.paginate.stop, { response: { meta: { page: 2, pages: 2 } } })), true);
  const team = streams.find((s) => s.name === 'team_members');
  assert.equal(expr.truthy(render(team.def.paginate.stop, { response: { meta: { page: 1, per_page: 100, total: 12 } } })), true, 'team members have no page count');
  assert.equal(expr.truthy(render(team.def.paginate.stop, { response: { meta: { page: 1, per_page: 5, total: 12 } } })), false);
});

test('projects and time entries: updated_since and started_from in UTC, every team member\'s time when chosen', async () => {
  const streams = await source().streams(config);
  const projects = streams.find((s) => s.name === 'projects');
  assert.equal(render(projects.def.request.query.updated_since, { start: '2025-02-03T04:05:06.000Z' }), '2025-02-03T04:05:06');
  assert.equal(render(projects.def.request.query.updated_since, { start: null }), null);
  const times = streams.find((s) => s.name === 'time_entries');
  const q = times.def.request.query;
  assert.equal(render(q.started_from, { config }), '2025-01-01T00:00:00Z');
  assert.equal(render(q.started_from, { config: {} }), null);
  assert.equal(render(q.team, { vars: { team: true } }), 'true');
  assert.equal(render(q.team, { vars: { team: false } }), null);
  assert.equal(times.def.incremental, undefined, 'time entries have no time of last change to keep');
});

test('rows: money as numbers, US/Eastern times as UTC, line items as JSON', async () => {
  const streams = await source().streams(config);
  const invoices = streams.find((s) => s.name === 'invoices');
  const row = invoices.toRow({ id: 5, invoiceid: 5, invoice_number: '0000005', customerid: 9, create_date: '2025-06-01', status: 4, amount: { amount: '104.50', code: 'CAD' }, paid: { amount: '104.50', code: 'CAD' }, outstanding: { amount: '0.00', code: 'CAD' }, currency_code: 'CAD', lines: [{ lineid: 1 }], updated: '2025-06-01 08:00:00' }, {});
  assert.deepEqual([row.id, row.amount, row.paid, row.outstanding, row.currency_code, row.create_date, row.updated, row.lines], [5, 104.5, 104.5, 0, 'CAD', '2025-06-01', '2025-06-01T12:00:00.000Z', [{ lineid: 1 }]]);
  const payments = streams.find((s) => s.name === 'payments');
  const p = payments.toRow({ id: 1, amount: { amount: '10.00', code: 'USD' }, updated: '2025-01-15 09:00:00' }, {});
  assert.deepEqual([p.amount, p.currency_code, p.updated], [10, 'USD', '2025-01-15T14:00:00.000Z']);
  const expenses = streams.find((s) => s.name === 'expenses');
  const e = expenses.toRow({ id: 2, taxName1: 'HST', taxPercent1: '13', taxAmount1: { amount: '1.30', code: 'USD' }, taxAmount2: null }, {});
  assert.deepEqual([e.tax_name1, e.tax_percent1, e.tax_amount1, e.tax_amount2], ['HST', '13', 1.3, null]);
  const credits = streams.find((s) => s.name === 'credit_notes');
  assert.equal(credits.toRow({ id: 1, clientid: '300001' }, {}).clientid, 300001);
  const income = streams.find((s) => s.name === 'other_incomes');
  const i = income.toRow({ incomeid: '1234', note: { text: 'x' } }, {});
  assert.deepEqual([i.incomeid, i.note], [1234, '{"text":"x"}']);
  assert.equal(income.toRow({ incomeid: 1, note: 'plain' }, {}).note, 'plain');
  const projects = streams.find((s) => s.name === 'projects');
  assert.equal(projects.toRow({ id: 1, updated_at: '2017-07-12T15:00:53' }, {}).updated_at, '2017-07-12T15:00:53.000Z');
  const times = streams.find((s) => s.name === 'time_entries');
  assert.deepEqual([times.toRow({ id: 1, timer: { id: 3, is_running: true } }, {}).timer_running, times.toRow({ id: 2, timer: null }, {}).timer_running], [true, false]);
});

test('Test source: signed in with a pasted token; missing and wrong IDs list the right ones; a refused token says why', async () => {
  await withApi(async (api) => {
    const pat = { auth_type: 'access_token', access_token: ` ${api.pat} `, account_id: 'zDmNq', business_id: '77128' };
    assert.deepEqual(await source().checkConnection(pat), [true, 'Signed in to FreshBooks as Bruce Wayne: BillSpring.']);
    const list = 'BillSpring (account ID zDmNq, business ID 77128); another_bruce (account ID e6Wmk, business ID 311394)';
    const [, none] = await source().checkConnection({ ...pat, account_id: '', business_id: '' });
    assert.equal(none, `Type the account ID (for invoices, clients and the other accounting records) and the business ID (for projects, time entries, team members and services). This sign-in's businesses: ${list}.`);
    const [, wrong] = await source().checkConnection({ ...pat, account_id: 'abc12' });
    assert.equal(wrong, `Account ID abc12 is not one of this sign-in's businesses: ${list}.`);
    const [, mixed] = await source().checkConnection({ ...pat, account_id: 'e6Wmk' });
    assert.match(mixed, /Account ID e6Wmk and business ID 77128 belong to different businesses/);
    assert.deepEqual(await source().checkConnection({ ...pat, account_id: '' }), [true, 'Signed in to FreshBooks as Bruce Wayne: BillSpring.'], 'the business ID alone is enough');
    const [, refused] = await source().checkConnection({ ...pat, access_token: 'nope' });
    assert.match(refused, /FreshBooks refused the token: The access token is invalid\./);
  });
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === definition.type));
  const catalog = await coreApi.invoke('inlet:discover', 'source-freshbooks', config);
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
