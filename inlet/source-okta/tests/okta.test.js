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
const { createOktaApi, ORIGIN } = require('./recorded/oktaApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { domain: 'acme.okta.com', api_token: 't', start_date: '2025-01-01', lookback_minutes: 10 };
const STREAMS = ['users', 'groups', 'group_members', 'group_rules', 'applications', 'application_group_assignments', 'user_types', 'logs'];
const NOW = '2026-12-23T10:00:00.000Z';

// The connector's vars for a config, worked out in order as the engine does.
const varsOf = (cfg, now = NOW) => {
  const scope = { config: cfg, vars: {}, now };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};

const withApi = async (fn) => {
  const api = createOktaApi();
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

test('the domain: the org address typed any way, the admin console address too', () => {
  for (const [domain, want] of [
    ['acme.okta.com', 'acme.okta.com'],
    [' ACME.okta.com ', 'acme.okta.com'],
    ['https://acme.okta.com/', 'acme.okta.com'],
    ['https://acme-admin.okta.com/admin/dashboard', 'acme.okta.com'],
    ['acme.oktapreview.com', 'acme.oktapreview.com'],
    ['dev-123456.okta.com', 'dev-123456.okta.com'],
    ['login.example.com', 'login.example.com'],
  ]) assert.equal(varsOf({ domain }).domain, want, domain);
  assert.equal(varsOf({ domain: 'acme' }).domain, null);
  assert.equal(varsOf({}).domain, null);
  assert.equal(definition.requester.base, 'https://{{ vars.domain }}/api/v1');
});

test('sign-in: the API token as SSWS; a pasted "SSWS " prefix is dropped; the token is a secret', () => {
  assert.equal(varsOf({ api_token: ' abc ' }).token, 'abc');
  assert.equal(varsOf({ api_token: 'SSWS abc' }).token, 'abc');
  assert.deepEqual(definition.requester.auth, { type: 'header', name: 'Authorization', value: 'SSWS {{ vars.token }}' });
  assert.equal(definition.spec.properties.api_token.secret, true);
  assert.deepEqual(definition.spec.required, ['domain', 'api_token']);
});

test('error text: the summary with its causes, else the summary and code', () => {
  const [withCauses, withCode, summary] = definition.requester.error;
  const body = { errorCode: 'E0000001', errorSummary: 'Api validation failed: since', errorCauses: [{ errorSummary: 'since: Value must be within the last 90 days' }] };
  assert.equal(expr.render(withCauses, { response: body }), 'Api validation failed: since: since: Value must be within the last 90 days');
  assert.equal(expr.render(withCauses, { response: { ...body, errorCauses: [] } }), null);
  assert.equal(expr.render(withCode, { response: { errorCode: 'E0000011', errorSummary: 'Invalid token provided', errorCauses: [] } }), 'Invalid token provided (E0000011)');
  assert.equal(expr.render(summary, { response: { errorSummary: 'Not found' } }), 'Not found');
});

test('users: Okta\'s search on lastUpdated (DEPROVISIONED included), oldest first; groups on either change time', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  const users = streams.find((s) => s.name === 'users');
  const q = users.def.request.query;
  assert.equal(expr.render(q.search, { start: '2025-01-01' }), 'lastUpdated gt "2025-01-01T00:00:00.000Z"');
  assert.equal(expr.render(q.search, { start: '2025-03-04T05:06:07.890Z' }), 'lastUpdated gt "2025-03-04T05:06:07.890Z"');
  assert.equal(expr.render(q.search, { start: null }), 'lastUpdated gt "1970-01-01T00:00:00.000Z"', 'always a search, so deprovisioned users come too');
  assert.deepEqual([q.sortBy, q.sortOrder, q.limit], ['lastUpdated', 'asc', 200]);
  assert.equal(users.def.incremental.sorted, true);
  assert.equal(expr.render(users.def.incremental.lookback, { config }), '10m');
  assert.equal(users.def.paginate.type, 'link_header');
  const groups = streams.find((s) => s.name === 'groups');
  assert.equal(expr.render(groups.def.request.query.search, { start: '2025-01-01' }), 'lastUpdated gt "2025-01-01T00:00:00.000Z" or lastMembershipUpdated gt "2025-01-01T00:00:00.000Z"');
  assert.equal(groups.def.incremental.start, undefined, 'groups ignore the start date, so the members of every group are read');
  const row = groups.toRow({ id: 'g', lastUpdated: '2025-01-01T00:00:00.000Z', lastMembershipUpdated: '2025-02-01T00:00:00.000Z', profile: { name: 'G' } }, {});
  assert.equal(row.last_changed, '2025-02-01T00:00:00.000Z');
  assert.equal(groups.toRow({ id: 'g', lastUpdated: '2025-03-01T00:00:00.000Z', lastMembershipUpdated: null }, {}).last_changed, '2025-03-01T00:00:00.000Z');
});

test('System Log: bounded requests (since and until), oldest first; since never older than 89 days', async () => {
  const logs = (await source().streams(config)).find((s) => s.name === 'logs');
  const q = logs.def.request.query;
  const vars = varsOf(config);
  assert.equal(vars.since_floor, '2026-09-25T10:00:00.000Z');
  assert.equal(expr.render(q.since, { start: '2025-01-01', vars }), '2026-09-25T10:00:00.000Z', 'an old start date becomes 89 days back');
  assert.equal(expr.render(q.since, { start: null, vars }), '2026-09-25T10:00:00.000Z');
  assert.equal(expr.render(q.since, { start: '2026-12-01T08:00:00.123Z', vars }), '2026-12-01T08:00:00.123Z');
  assert.equal(expr.render(q.until, { now: NOW }), NOW, 'with until the request is bounded, so its pages end');
  assert.deepEqual([q.sortOrder, q.limit], ['ASCENDING', 1000]);
  assert.equal(logs.def.incremental.cursor, 'published');
  assert.equal(logs.def.incremental.sorted, true);
  assert.deepEqual(logs.def.primaryKey, 'uuid');
});

test('rows: profile fields, credentials, nested log details; parents give the group and app', async () => {
  const streams = await source().streams(config);
  const users = streams.find((s) => s.name === 'users');
  const u = users.toRow({ id: '00u1', status: 'ACTIVE', profile: { login: 'a@example.com', firstName: 'A', costCenter: 'X' }, type: { id: 'oty1' }, credentials: { provider: { type: 'OKTA', name: 'OKTA' }, password: {} }, lastUpdated: '2025-01-01T00:00:00.000Z', _links: {} }, {});
  assert.deepEqual([u.id, u.login, u.first_name, u.type_id, u.credentials_provider_type, u.profile.costCenter], ['00u1', 'a@example.com', 'A', 'oty1', 'OKTA', 'X']);
  assert.equal('credentials' in u, false, 'credentials are not kept whole');
  const members = streams.find((s) => s.name === 'group_members');
  const m = members.toRow({ id: '00u1', status: 'ACTIVE', profile: { login: 'a@example.com' } }, { slice: { parent: { id: '00g1' } } });
  assert.deepEqual([m.group_id, m.user_id, m.login], ['00g1', '00u1', 'a@example.com']);
  assert.deepEqual(members.def.primaryKey, ['group_id', 'user_id']);
  const assignments = streams.find((s) => s.name === 'application_group_assignments');
  const a = assignments.toRow({ id: '00g2', priority: 1, lastUpdated: '2025-01-01T00:00:00.000Z' }, { slice: { parent: { id: '0oa1' } } });
  assert.deepEqual([a.app_id, a.group_id, a.priority], ['0oa1', '00g2', 1]);
  const apps = streams.find((s) => s.name === 'applications');
  assert.equal('credentials' in apps.toRow({ id: '0oa1', credentials: { oauthClient: { client_id: 'x' } } }, {}), false, 'app credentials and settings are left out');
  const logs = streams.find((s) => s.name === 'logs');
  const e = logs.toRow({ uuid: 'u1', published: '2026-12-01T00:00:00.000Z', eventType: 'user.session.start', actor: { id: '00u1', alternateId: 'a@example.com' }, client: { ipAddress: '198.51.100.1', geographicalContext: { country: 'Germany' } }, outcome: { result: 'FAILURE', reason: 'INVALID_CREDENTIALS' } }, {});
  assert.deepEqual([e.uuid, e.event_type, e.actor_alternate_id, e.client_ip_address, e.client_country, e.outcome_reason], ['u1', 'user.session.start', 'a@example.com', '198.51.100.1', 'Germany', 'INVALID_CREDENTIALS']);
  const types = streams.find((s) => s.name === 'user_types');
  assert.equal(types.def.paginate.type, 'none');
  assert.equal(types.def.request.query.limit, null, 'user types take no limit');
});

test('Test source: signed in, a refused token, the wrong domain and bad settings', async () => {
  await withApi(async (api, server) => {
    const ok = await source().check({ domain: 'rosetta-test.okta.com', api_token: api.token });
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, 'Signed in to Okta org rosetta-test.okta.com as reader@example.com.');
    assert.equal(server.requests[0].path, '/api/v1/users/me');
    assert.equal(server.requests[0].headers.authorization, `SSWS ${api.token}`);
    const refused = await source().check({ domain: 'rosetta-test.okta.com', api_token: 'nope' });
    assert.equal(refused.connectionStatus.status, 'FAILED');
    assert.match(refused.connectionStatus.message, /Okta refused the API token \(Invalid token provided \(E0000011\)\)/);
    const badDomain = await source().check({ domain: 'acme', api_token: 'x' });
    assert.match(badDomain.connectionStatus.message, /The Okta domain is the start of your org's address/);
    const noToken = await source().check({ domain: 'acme.okta.com', api_token: ' ' });
    assert.match(noToken.connectionStatus.message, /Paste an Okta API token/);
  });
});

test('the recorded API answers like Okta: no deprovisioned users without search, Link paging, polling System Log', () => {
  const api = createOktaApi();
  const req = (p, q = {}) => ({ method: 'GET', path: `/api/v1${p}`, query: new URLSearchParams(q), headers: { authorization: `SSWS ${api.token}` } });
  const plain = api.handler(req('/users', { limit: '500' }));
  assert.equal(plain.json.length, 200, 'limit is capped at 200');
  assert.ok(plain.json.every((u) => u.status !== 'DEPROVISIONED'));
  assert.match(plain.headers.link, /rel="next"/);
  assert.equal(api.handler(req('/users', { search: 'lastUpdated gt 2025-01-01' })).status, 400);
  const polling = api.handler(req('/logs', { since: new Date(Date.now() - 3600000).toISOString() }));
  assert.match(polling.headers.link, /rel="next"/, 'a polling request always has a next link');
  const bounded = api.handler(req('/logs', { since: new Date(Date.now() - 3600000).toISOString(), until: new Date().toISOString() }));
  assert.doesNotMatch(bounded.headers.link, /rel="next"/);
  assert.equal(api.handler(req('/logs', { since: '2025-01-01T00:00:00.000Z', until: new Date().toISOString() })).status, 400, 'older than 90 days is refused');
  assert.equal(api.handler(req('/apps')).status, 429, 'the sixth request is rate limited');
  assert.equal(api.handler({ ...req('/users'), headers: {} }).status, 401);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-okta'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-okta', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['users', 'groups', 'logs']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
