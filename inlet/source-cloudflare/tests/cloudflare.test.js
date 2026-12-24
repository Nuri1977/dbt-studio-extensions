'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { fakeApi } = require('../../core/tests/support/studio');
const { startApi, redirect } = require('../../core/tests/support/apiServer');
const core = require('../../core/main');
const { validateDefinition, loadConfigSource } = require('../../core/lib/declarative');
const expr = require('../../core/lib/expr');
const connector = require('../main');
const definition = require('../connector.json');
const { createCloudflareApi, ORIGIN } = require('./recorded/cloudflareApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { api_token: 't', account_id: '', start_date: '2025-01-01', lookback_minutes: 15 };
const STREAMS = ['accounts', 'zones', 'dns_records', 'account_members', 'workers_scripts', 'pages_projects', 'r2_buckets', 'load_balancers', 'zone_rulesets', 'audit_logs'];
const NOW = '2026-12-23T10:00:00.000Z';

// The connector's vars for a config, worked out in order as the engine does.
const varsOf = (cfg, now = NOW) => {
  const scope = { config: cfg, vars: {}, now };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};

const withApi = async (fn) => {
  const api = createCloudflareApi();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server });
  try {
    await fn(api, server);
  } finally {
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
};

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition), []);
});

test('sign-in: the API token as a bearer token, trimmed; a secret', () => {
  assert.equal(definition.requester.base, 'https://api.cloudflare.com/client/v4');
  assert.deepEqual(definition.requester.auth, { type: 'bearer', token: '{{ vars.token }}' });
  assert.equal(varsOf({ api_token: '  abc \n' }).token, 'abc');
  assert.equal(definition.spec.properties.api_token.secret, true);
  assert.deepEqual(definition.spec.required, ['api_token']);
});

test('settings: the account ID is trimmed and lower-cased, empty for every account; audit logs from the start date or 30 days back', () => {
  assert.equal(varsOf({ account_id: ' A1B2C3D4E5F60718293A4B5C6D7E8F90 ' }).account_id, 'a1b2c3d4e5f60718293a4b5c6d7e8f90');
  assert.equal(varsOf({ account_id: '' }).account_id, null);
  assert.equal(varsOf({}).account_id, null);
  assert.equal(varsOf({ start_date: '2025-05-05' }).audit_start, '2025-05-05');
  assert.equal(varsOf({}).audit_start, '2026-11-23');
  const asserts = definition.assert.map((a) => ({ ...a, when: (cfg) => expr.truthy(expr.render(a.when, { config: cfg, vars: varsOf(cfg) })) }));
  assert.equal(asserts[0].when({ api_token: ' ' }), true);
  assert.equal(asserts[0].when({ api_token: 'x' }), false);
  assert.equal(asserts[1].when({ api_token: 'x', account_id: 'acme' }), true, 'not a 32-character account ID');
  assert.equal(asserts[1].when({ api_token: 'x', account_id: 'a1b2c3d4e5f60718293a4b5c6d7e8f90' }), false);
  assert.equal(asserts[1].when({ api_token: 'x' }), false);
});

test('error text: the messages of the v4 envelope', () => {
  const [messages, plain] = definition.requester.error;
  assert.equal(expr.render(messages, { response: { success: false, errors: [{ code: 9109, message: 'Invalid access token' }] } }), 'Invalid access token');
  assert.equal(expr.render(messages, { response: { errors: [{ code: 1, message: 'a' }, { code: 2, message: 'b' }] } }), 'a; b');
  assert.equal(expr.render(messages, { response: { errors: [] } }), null);
  assert.equal(expr.render(messages, { response: {} }), null);
  assert.equal(expr.render(plain, { response: { error: 'not found' } }), 'not found');
});

test('streams: every stream; audit logs incremental on when, from the start date, with look-back', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  assert.deepEqual(streams.filter((s) => s.def.incremental).map((s) => s.name), ['audit_logs']);
  const audit = streams.find((s) => s.name === 'audit_logs');
  assert.equal(audit.def.incremental.cursor, 'when');
  assert.equal(audit.def.incremental.sorted, true);
  assert.equal(expr.render(audit.def.incremental.lookback, { config }), '15m');
  assert.equal(expr.render(audit.def.incremental.lookback, { config: {} }), '15m');
  const q = audit.def.request.query;
  assert.deepEqual([q.direction, q.per_page], ['asc', 1000]);
  assert.equal(expr.render(q.since, { start: '2025-01-01' }), '2025-01-01T00:00:00.000Z');
  assert.equal(expr.render(q.before, { now: NOW }), NOW);
  assert.deepEqual(audit.def.slices, { type: 'parent', stream: 'accounts' });
});

test('slices: account lists per account, zone lists per zone', async () => {
  const by = Object.fromEntries((await source().streams(config)).map((s) => [s.name, s.def]));
  for (const name of ['account_members', 'workers_scripts', 'pages_projects', 'r2_buckets', 'audit_logs']) assert.deepEqual(by[name].slices, { type: 'parent', stream: 'accounts' }, name);
  for (const name of ['dns_records', 'load_balancers', 'zone_rulesets']) assert.deepEqual(by[name].slices, { type: 'parent', stream: 'zones' }, name);
  assert.equal(expr.render(by.dns_records.request.path, { slice: { parent: { id: 'z1' } } }), '/zones/z1/dns_records');
  assert.equal(expr.render(by.r2_buckets.request.path, { slice: { parent: { id: 'a1' } } }), '/accounts/a1/r2/buckets');
});

test('paging: page and per_page with total_pages, cursors for R2 buckets and rulesets, one list for Workers and load balancers', async () => {
  const by = Object.fromEntries((await source().streams(config)).map((s) => [s.name, s.def]));
  for (const name of ['accounts', 'zones', 'account_members']) {
    assert.equal(by[name].paginate.type, 'page_number', name);
    assert.equal(by[name].paginate.startAt, 1, name);
    assert.equal(by[name].paginate.size, 50, name);
    assert.equal(by[name].request.query.per_page, 50, name);
  }
  assert.deepEqual([by.dns_records.paginate.size, by.dns_records.request.query.per_page], [1000, 1000]);
  assert.deepEqual([by.pages_projects.paginate.size, by.pages_projects.request.query.per_page], [10, 10]);
  assert.deepEqual([by.audit_logs.paginate.size, by.audit_logs.request.query.per_page], [1000, 1000]);
  const stop = expr.compile(by.zones.paginate.stop);
  assert.equal(expr.truthy(stop({ response: { result_info: { page: 3, total_pages: 3 } } })), true);
  assert.equal(expr.truthy(stop({ response: { result_info: { page: 2, total_pages: 3 } } })), false);
  assert.equal(expr.truthy(stop({ response: { result_info: { page: 1, per_page: 50, count: 50, total_count: 70 } } })), false, 'without total_pages, a short page stops');
  assert.deepEqual(by.r2_buckets.paginate, { type: 'token', token: '{{ response.result_info.cursor }}' });
  assert.equal(by.r2_buckets.records, 'result.buckets');
  assert.deepEqual(by.zone_rulesets.paginate, { type: 'token', token: '{{ response.result_info.cursors.after }}' });
  assert.equal(by.workers_scripts.paginate.type, 'none');
  assert.equal(by.load_balancers.paginate.type, 'none');
});

test('an account ID limits the accounts, so every per-account list, and the zones', async () => {
  const streams = await source().streams({ ...config, account_id: 'A1B2C3D4E5F60718293A4B5C6D7E8F90' });
  const by = Object.fromEntries(streams.map((s) => [s.name, s.def]));
  const vars = varsOf({ account_id: 'A1B2C3D4E5F60718293A4B5C6D7E8F90' });
  assert.equal(expr.render(by.zones.request.query['account.id'], { vars }), 'a1b2c3d4e5f60718293a4b5c6d7e8f90');
  assert.equal(expr.render(by.zones.request.query['account.id'], { vars: varsOf({}) }), null, 'left out of the query without one');
  const where = expr.compile(by.accounts.records.where);
  assert.equal(expr.truthy(where({ vars, record: { id: 'a1b2c3d4e5f60718293a4b5c6d7e8f90' } })), true);
  assert.equal(expr.truthy(where({ vars, record: { id: 'f0e1d2c3b4a5968778695a4b3c2d1e0f' } })), false);
  assert.equal(expr.truthy(where({ vars: varsOf({}), record: { id: 'anything' } })), true);
});

test('rows: nested fields, IDs from the parent, role names, keys', async () => {
  const by = Object.fromEntries((await source().streams(config)).map((s) => [s.name, s]));
  const z = by.zones.toRow({ id: 'z1', name: 'a.example', account: { id: 'acc', name: 'Acme' }, plan: { id: 'p', name: 'Free Website' }, name_servers: ['x'], created_on: '2025-01-01T00:00:00Z' }, {});
  assert.deepEqual([z.account_id, z.account_name, z.plan_name, z.name_servers, z.created_on], ['acc', 'Acme', 'Free Website', ['x'], '2025-01-01T00:00:00.000Z']);
  const d = by.dns_records.toRow({ id: 'r1', name: 'a.example', type: 'A', content: '1.2.3.4', ttl: 1 }, { slice: { parent: { id: 'z1', name: 'a.example' } } });
  assert.deepEqual([d.zone_id, d.zone_name, d.ttl], ['z1', 'a.example', 1]);
  assert.equal(by.dns_records.toRow({ id: 'r2', zone_id: 'z9', zone_name: 'b.example' }, { slice: { parent: { id: 'z1', name: 'a.example' } } }).zone_id, 'z9', 'an older answer names its zone');
  const m = by.account_members.toRow({ id: 'm1', email: 'a@example.com', user: { first_name: 'Ann', two_factor_authentication_enabled: true }, roles: [{ id: 'r', name: 'Administrator' }, { id: 's', name: 'Billing' }] }, { slice: { parent: { id: 'acc' } } });
  assert.deepEqual([m.account_id, m.first_name, m.two_factor_authentication_enabled, m.role_names], ['acc', 'Ann', true, ['Administrator', 'Billing']]);
  assert.deepEqual(by.account_members.toRow({ id: 'm2' }, { slice: { parent: { id: 'acc' } } }).role_names, []);
  const b = by.r2_buckets.toRow({ name: 'logs', creation_date: '2025-01-01T00:00:00.000Z', location: 'weur' }, { slice: { parent: { id: 'acc' } } });
  assert.deepEqual([b.name, b.account_id, b.location], ['logs', 'acc', 'weur']);
  const p = by.pages_projects.toRow({ id: 'p1', name: 'site', source: { type: 'github', config: { owner: 'acme', repo_name: 'site' } }, latest_deployment: { id: 'd1', latest_stage: { name: 'deploy', status: 'success' } } }, { slice: { parent: { id: 'acc' } } });
  assert.deepEqual([p.source_type, p.repo_owner, p.latest_deployment_id, p.latest_deployment_status], ['github', 'acme', 'd1', 'success']);
  const l = by.audit_logs.toRow({ id: 'l1', when: '2025-01-01T00:00:00Z', action: { type: 'update', result: true }, actor: { email: 'a@example.com', type: 'user' }, owner: { id: 'acc' }, resource: { type: 'zone' }, newValue: 'on', oldValue: 'off' }, { slice: { parent: { id: 'other' } } });
  assert.deepEqual([l.account_id, l.action_type, l.action_result, l.actor_email, l.resource_type, l.new_value, l.old_value, l.when], ['acc', 'update', true, 'a@example.com', 'zone', 'on', 'off', '2025-01-01T00:00:00.000Z']);
  assert.deepEqual(by.account_members.def.primaryKey, ['account_id', 'id']);
  assert.deepEqual(by.workers_scripts.def.primaryKey, ['account_id', 'id']);
  assert.deepEqual(by.r2_buckets.def.primaryKey, ['account_id', 'name']);
  assert.deepEqual(by.zone_rulesets.def.primaryKey, ['zone_id', 'id'], 'a managed ruleset has the same ID in every zone');
});

test('Test source: signed in, refused tokens and bad settings', async () => {
  await withApi(async (api, server) => {
    const cfg = { api_token: api.token, account_id: api.accountA };
    const ok = await source().check(cfg);
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, `Signed in to Cloudflare; the token can read 2 account(s), reading only account ${api.accountA}.`);
    assert.equal(server.requests[0].path, '/client/v4/accounts');
    assert.equal(server.requests[0].headers.authorization, `Bearer ${api.token}`);
    const refused = await source().check({ ...cfg, api_token: 'nope' });
    assert.equal(refused.connectionStatus.status, 'FAILED');
    assert.match(refused.connectionStatus.message, /Cloudflare refused the API token \(Invalid access token\)\. Check that it is an API token \(not the Global API key\)/);
    const noToken = await source().check({ ...cfg, api_token: '  ' });
    assert.match(noToken.connectionStatus.message, /Paste a Cloudflare API token/);
    const badAccount = await source().check({ ...cfg, account_id: 'acme' });
    assert.match(badAccount.connectionStatus.message, /The account ID is the 32-character ID/);
  });
});

test('the recorded API answers like Cloudflare: bearer tokens, per_page limits, total_pages, cursors, audit log times', () => {
  const api = createCloudflareApi();
  const req = (p, q = {}, headers = { authorization: `Bearer ${api.token}` }) => ({ method: 'GET', path: `/client/v4${p}`, query: new URLSearchParams(q), headers });
  const malformed = api.handler(req('/accounts', {}, { authorization: 'Token x' }));
  assert.deepEqual([malformed.status, malformed.json.errors[0].code], [400, 6003]);
  const wrong = api.handler(req('/accounts', {}, { authorization: 'Bearer nope' }));
  assert.deepEqual([wrong.status, wrong.json.errors[0].message, wrong.json.success], [403, 'Invalid access token', false]);
  assert.equal(api.handler(req('/zones', { per_page: '100' })).status, 400, 'zones: per_page at most 50');
  const zones = api.handler(req('/zones', { per_page: '50', page: '3' })).json;
  assert.deepEqual([zones.result.length, zones.result_info.total_pages, zones.result_info.total_count], [20, 3, 120]);
  assert.equal(api.handler(req('/zones', { 'account.id': api.accountB, per_page: '50' })).json.result_info.total_count, 40);
  const accounts = api.handler(req('/accounts')).json;
  assert.equal(accounts.result_info.total_pages, undefined, 'the accounts list documents no total_pages');
  const buckets = api.handler(req(`/accounts/${api.accountA}/r2/buckets`, { per_page: '1000' })).json;
  assert.equal(buckets.result.buckets.length, 1000);
  assert.ok(buckets.result_info.cursor);
  const rest = api.handler(req(`/accounts/${api.accountA}/r2/buckets`, { per_page: '1000', cursor: buckets.result_info.cursor })).json;
  assert.deepEqual([rest.result.buckets.length, rest.result_info.cursor], [12, undefined]);
  const limited = api.handler(req('/accounts'));
  assert.equal(limited.status, 429, 'the seventh request is rate limited');
  assert.equal(limited.headers['retry-after'], '1');
  assert.equal(api.handler(req(`/accounts/${api.accountA}/r2/buckets`, { per_page: '5000' })).status, 400);
  const audit = api.handler(req(`/accounts/${api.accountA}/audit_logs`, { since: '2024-01-01', per_page: '1000', direction: 'asc' })).json;
  assert.equal(audit.result.length, 1000);
  assert.equal(audit.result_info, undefined, 'audit logs come without result_info, so a short page ends them');
  assert.ok(Date.parse(audit.result[0].when) < Date.parse(audit.result[1].when), 'oldest first');
  assert.equal(api.handler(req(`/accounts/${api.accountA}/audit_logs`, { per_page: '2000' })).status, 400);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-cloudflare'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-cloudflare', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['audit_logs']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
