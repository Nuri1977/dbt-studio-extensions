'use strict';
// End to end against recorded FreshBooks responses
// (tests/recorded/freshbooksApi.js, written by hand from FreshBooks' API
// reference, not captured from a real account): the token endpoint, the
// identity, the accounting lists and the projects, time tracking, team and
// services APIs. Check, discover, a first sync of every stream into a DuckDB
// warehouse (with one rate limit answer on the way), then new and changed
// data and an incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createFreshbooksApi, API } = require('./recorded/freshbooksApi');
const hooks = require('../hooks');
const connector = require('../main');

const api = createFreshbooksApi();
const config = { auth_type: 'oauth', client_id: api.clientId, client_secret: api.clientSecret, redirect_uri: api.redirectUri, refresh_token: api.refreshToken, account_id: ' zDmNq ', business_id: '77128', start_date: '2025-01-01' };
const STREAMS = ['clients', 'invoices', 'payments', 'expenses', 'items', 'taxes', 'estimates', 'credit_notes', 'other_incomes', 'bills', 'projects', 'time_entries', 'team_members', 'services'];

runRecordedApiSuite({
  name: 'FreshBooks',
  type: 'source-freshbooks',
  connector,
  api: {
    origins: { [API]: api.handler },
    advance: () => {
      api.advance();
      hooks.forgetAccessTokens();
    },
  },
  config,
  badConfig: { ...config, refresh_token: 'recorded-freshbooks-refresh-revoked' },
  badMessage: /FreshBooks refused the sign-in: The provided authorization grant is invalid.*paste the new refresh token/,
  streams: STREAMS,
  // Records changed on or after the start date in the incremental streams
  // (the older ones are left out), time entries started on or after it, and
  // every record of the others.
  first: { clients: 230, invoices: 800, payments: 500, expenses: 400, items: 120, taxes: 6, estimates: 210, credit_notes: 45, other_incomes: 75, bills: 160, projects: 100, time_entries: 1200, team_members: 12, services: 18 },
  // In each incremental stream the newest record of the first sync again
  // (the cursor is inclusive), and the new and changed ones; the other
  // streams are read whole.
  second: { clients: 4, invoices: 6, payments: 3, expenses: 2, items: 1, taxes: 6, estimates: 211, credit_notes: 46, other_incomes: 75, bills: 161, projects: 3, time_entries: 1203, team_members: 13, services: 18 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.invoices'), 803);
    const [inv] = await warehouse("SELECT status::INTEGER AS status, v3_status, paid::DOUBLE AS paid, outstanding::DOUBLE AS outstanding, typeof(updated) AS ty, json_array_length(lines)::INTEGER AS lines FROM raw.invoices WHERE invoice_number = '0000303'");
    assert.deepEqual(inv, { status: 4, v3_status: 'paid', paid: inv.paid, outstanding: 0, ty: 'TIMESTAMP WITH TIME ZONE', lines: 1 });
    assert.ok(inv.paid > 0);
    assert.equal((await warehouse("SELECT organization FROM raw.clients WHERE id = 300100"))[0].organization, 'Client Co 100 (renamed)');
    // US/Eastern without a zone, read as UTC: client 30 changed at 2025-01-01 01:01 UTC (20:01 the day before in New York).
    const src = api.data().lists.clients[30];
    assert.equal(src.updated, '2024-12-31 20:01:00');
    assert.equal((await warehouse("SELECT strftime(updated AT TIME ZONE 'UTC', '%Y-%m-%d %H:%M:%S') AS t FROM raw.clients WHERE id = 300030"))[0].t, '2025-01-01 01:01:00');
    const [exp] = await warehouse("SELECT vendor, tax_name1, tax_amount1::DOUBLE AS t1, currency_code FROM raw.expenses WHERE id = 800201");
    assert.deepEqual(exp, { vendor: 'Vendor 21', tax_name1: 'HST', t1: 1.3, currency_code: 'USD' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.projects WHERE complete'), 11);
    assert.equal(await n("SELECT count(*) AS n FROM raw.team_members WHERE business_role_name = 'manager'"), 2);
    assert.equal(await n('SELECT count(*) AS n FROM raw.time_entries WHERE timer_running = false AND duration > 0'), 1203);
    assert.equal((await warehouse('SELECT clientid::INTEGER AS c FROM raw.credit_notes WHERE id = 400001'))[0].c, 300001);

    const data = requests.filter((r) => r.path !== '/auth/oauth/token');
    assert.ok(data.every((r) => /^Bearer recorded-freshbooks-access-\d+$/.test(r.headers.authorization)));
    const invoices = data.filter((r) => r.path === '/accounting/account/zDmNq/invoices/invoices');
    assert.ok(invoices.every((r) => r.query.get('per_page') === '100' && r.query.get('include[]') === 'lines'));
    assert.ok(invoices.some((r) => r.query.get('page') === '8'), 'invoices were paged');
    const firstPages = invoices.filter((r) => r.query.get('page') === '1');
    assert.deepEqual(firstPages.map((r) => r.query.get('search[updated_min]')), ['2024-12-31', firstPages[1].query.get('search[updated_min]')]);
    assert.match(firstPages[1].query.get('search[updated_min]'), /^2025-\d{2}-\d{2}$/);
    assert.ok(!data.some((r) => r.path.endsWith('/estimates/estimates') && r.query.has('search[updated_min]')), 'estimates have no updated filter');
    const projects = data.filter((r) => r.path === '/projects/business/77128/projects');
    assert.equal(projects[0].query.get('updated_since'), '2025-01-01T00:00:00');
    assert.match(projects[projects.length - 1].query.get('updated_since'), /^2025-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/);
    const times = data.filter((r) => r.path === '/timetracking/business/77128/time_entries');
    assert.ok(times.every((r) => r.query.get('team') === 'true' && r.query.get('started_from') === '2025-01-01T00:00:00Z'));
    // One-time-use refresh tokens: every token request used the newest one.
    const tokens = requests.filter((r) => r.path === '/auth/oauth/token' && r.body.refresh_token !== 'recorded-freshbooks-refresh-revoked');
    assert.ok(tokens.length >= 2);
    assert.deepEqual(tokens.map((r) => r.body.refresh_token), tokens.map((r, i) => (i === 0 ? api.refreshToken : `${api.refreshToken}-${i}`)));
    assert.ok(tokens.every((r) => r.body.grant_type === 'refresh_token' && r.body.redirect_uri === api.redirectUri && r.headers['content-type'] === 'application/json'));
  },
});
