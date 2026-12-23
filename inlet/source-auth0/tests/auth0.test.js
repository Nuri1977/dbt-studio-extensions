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
const hooks = require('../hooks');
const definition = require('../connector.json');
const { createAuth0Api, ORIGIN, AUDIENCE } = require('./recorded/auth0Api');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { domain: 'acme.us.auth0.com', client_id: 'c', client_secret: 's', start_date: '2025-01-01', lookback_minutes: 10 };
const STREAMS = ['users', 'logs', 'clients', 'connections', 'resource_servers', 'roles', 'organizations', 'organization_members', 'actions'];

const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {}, now: new Date().toISOString() };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};

const withApi = async (fn) => {
  const api = createAuth0Api();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server });
  try {
    await fn(api, server);
  } finally {
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
};

// Collects a read hook's records, with send answering from a list of pages.
const collect = async (gen) => {
  const out = [];
  for await (const r of gen) out.push(r);
  return out;
};

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
});

test('the tenant domain: typed any way; a custom domain is not changed', () => {
  for (const [domain, want] of [
    ['acme.us.auth0.com', 'acme.us.auth0.com'],
    [' ACME.eu.auth0.com ', 'acme.eu.auth0.com'],
    ['https://acme.auth0.com/', 'acme.auth0.com'],
    ['https://acme.us.auth0.com/api/v2/', 'acme.us.auth0.com'],
  ]) assert.equal(varsOf({ domain }).domain, want, domain);
  assert.equal(varsOf({ domain: 'acme' }).domain, null);
  assert.equal(varsOf({}).domain, null);
  assert.equal(definition.requester.base, 'https://{{ vars.domain }}/api/v2');
});

test('sign-in: a client credentials token for the Management API audience; the secret is a secret', () => {
  const { auth } = definition.requester;
  assert.equal(auth.type, 'client_credentials');
  const scope = { config, vars: varsOf(config) };
  assert.equal(expr.render(auth.tokenUrl, scope), 'https://acme.us.auth0.com/oauth/token');
  assert.equal(expr.render(auth.extra.audience, scope), 'https://acme.us.auth0.com/api/v2/');
  assert.equal(varsOf({ client_id: ' c ', client_secret: ' s ' }).client_secret, 's');
  assert.equal(definition.spec.properties.client_secret.secret, true);
  assert.deepEqual(definition.spec.required, ['domain', 'client_id', 'client_secret']);
});

test('error text: the message with its error code, else the OAuth error description', () => {
  const [message, description, plain] = definition.requester.error;
  assert.equal(expr.render(message, { response: { statusCode: 403, error: 'Forbidden', message: 'Insufficient scope, expected any of: read:users', errorCode: 'insufficient_scope' } }), 'Insufficient scope, expected any of: read:users (insufficient_scope)');
  assert.equal(expr.render(message, { response: { statusCode: 404, error: 'Not Found', message: 'Not Found' } }), 'Not Found');
  assert.equal(expr.render(description, { response: { error: 'access_denied', error_description: 'Unauthorized' } }), 'Unauthorized');
  assert.equal(expr.render(plain, { response: { error: 'access_denied' } }), 'access_denied');
});

test('search times: cut to the second, in the format Auth0 documents', () => {
  assert.equal(hooks.searchTime('2025-01-01'), '2025-01-01T00:00:00');
  assert.equal(hooks.searchTime('2025-03-04T05:06:07.890Z'), '2025-03-04T05:06:07');
  assert.equal(hooks.searchTime('2025-03-04T07:06:07.890+02:00'), '2025-03-04T05:06:07');
  assert.equal(hooks.searchTime(null), '1970-01-01T00:00:00');
  assert.equal(hooks.searchDay('2025-03-04T05:06:07Z'), '2025-03-04');
  assert.equal(hooks.searchDay(''), '1970-01-01');
});

test('identity provider tokens are taken out of identities', () => {
  const u = hooks.withoutTokens({ user_id: 'x', identities: [{ provider: 'google-oauth2', connection: 'google-oauth2', access_token: 'a', refresh_token: 'r', isSocial: true }] });
  assert.deepEqual(u.identities, [{ provider: 'google-oauth2', connection: 'google-oauth2', isSocial: true }]);
  assert.deepEqual(hooks.withoutTokens({ user_id: 'y' }), { user_id: 'y' });
});

test('readUsers: windows of at most 1,000 search results, each from the last user\'s second', async () => {
  // 2,500 users, each a second apart.
  const all = Array.from({ length: 2500 }, (_, k) => ({ user_id: `u${k}`, updated_at: new Date(Date.parse('2025-01-01T00:00:00Z') + k * 1000 + 250).toISOString() }));
  const seen = [];
  const send = async ({ query }) => {
    seen.push(query);
    const from = Date.parse(`${/\[(\S+) TO/.exec(query.q)[1]}Z`);
    const rows = all.filter((u) => Date.parse(u.updated_at) >= from);
    if ((query.page + 1) * query.per_page > 1000) throw new Error('past 1,000');
    return { body: rows.slice(query.page * query.per_page, (query.page + 1) * query.per_page) };
  };
  const users = await collect(hooks.readUsers({ start: '2025-01-01', send }));
  assert.equal(new Set(users.map((u) => u.user_id)).size, 2500, 'every user, some read twice');
  assert.deepEqual([...new Set(seen.map((q) => q.q))], ['updated_at:[2025-01-01T00:00:00 TO *]', 'updated_at:[2025-01-01T00:16:39 TO *]', 'updated_at:[2025-01-01T00:33:18 TO *]']);
  assert.ok(seen.every((q) => q.sort === 'updated_at:1' && q.search_engine === 'v3' && q.per_page === 100 && q.page <= 9));
});

test('readUsers: 1,000 users in one second stop the sync instead of skipping users', async () => {
  const send = async ({ query }) => ({ body: Array.from({ length: 100 }, (_, i) => ({ user_id: `u${query.page}-${i}`, updated_at: '2025-01-01T00:00:00.500Z' })) });
  await assert.rejects(collect(hooks.readUsers({ start: '2025-01-01', send })), /more than that were changed at 2025-01-01T00:00:00 UTC/);
});

test('readLogs: the oldest event by search on the first read, then by checkpoint; from the saved log ID after', async () => {
  const ids = Array.from({ length: 250 }, (_, k) => `9002025${String(k).padStart(10, '0')}`);
  const requests = [];
  const send = async ({ query }) => {
    requests.push(query);
    if (query.q) return { body: [{ log_id: ids[0], date: '2025-01-01T00:00:00.000Z' }] };
    return { body: ids.filter((id) => id > query.from).slice(0, query.take).map((log_id) => ({ log_id })) };
  };
  const first = await collect(hooks.readLogs({ config: { start_date: '2025-01-01' }, start: null, send }));
  assert.equal(first.length, 250);
  assert.deepEqual(requests[0], { q: 'date:[2025-01-01 TO *]', sort: 'date:1', page: 0, per_page: 1 });
  assert.deepEqual(requests.slice(1).map((q) => q.from), [ids[0], ids[100], ids[200]]);
  requests.length = 0;
  const next = await collect(hooks.readLogs({ config: {}, start: ids[240], send }));
  assert.equal(next.length, 9);
  assert.deepEqual(requests, [{ from: ids[240], take: 100 }]);
  const none = await collect(hooks.readLogs({ config: {}, start: null, send: async () => ({ body: [] }) }));
  assert.equal(none.length, 0, 'a tenant with no log events');
});

test('streams: checkpoint paging, page paging from 0, members of each organization', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  const clients = streams.find((s) => s.name === 'clients');
  assert.deepEqual(clients.def.paginate, { type: 'token', token: '{{ response.next }}' });
  assert.equal(expr.render(clients.def.request.query.from, { page: { token: null } }), null, 'no from on the first page');
  assert.equal(clients.def.request.query.take, 100);
  const roles = streams.find((s) => s.name === 'roles');
  assert.deepEqual(roles.def.paginate, { type: 'page_number', startAt: 0, size: 100 });
  const members = streams.find((s) => s.name === 'organization_members');
  assert.equal(expr.render(members.def.request.path, { slice: { parent: { id: 'org_1' } } }), '/organizations/org_1/members');
  const m = members.toRow({ user_id: 'auth0|1', email: 'a@example.com' }, { slice: { parent: { id: 'org_1' } } });
  assert.deepEqual([m.organization_id, m.user_id, m.email], ['org_1', 'auth0|1', 'a@example.com']);
  const users = streams.find((s) => s.name === 'users');
  assert.equal(users.def.incremental.sorted, true);
  assert.equal(expr.render(users.def.incremental.lookback, { config }), '10m');
  const u = users.toRow({ user_id: 'auth0|1', identities: [{ connection: 'Username-Password-Authentication', provider: 'auth0' }], logins_count: 3, updated_at: '2025-01-01T00:00:00.000Z' }, {});
  assert.deepEqual([u.connection, u.provider, u.logins_count], ['Username-Password-Authentication', 'auth0', 3]);
  const clientRow = clients.toRow({ client_id: 'c1', client_secret: 'x', signing_keys: [], name: 'A' }, {});
  assert.equal('client_secret' in clientRow, false, 'client secrets are left out');
  const connections = streams.find((s) => s.name === 'connections');
  assert.equal('options' in connections.toRow({ id: 'con_1', options: { client_secret: 'x' } }, {}), false, 'connection options are left out');
  const actions = streams.find((s) => s.name === 'actions');
  const a = actions.toRow({ id: 'a', supported_triggers: [{ id: 'post-login', version: 'v3' }], secrets: [{ name: 'K', updated_at: 'x' }], deployed_version: { number: 4 } }, {});
  assert.deepEqual([a.trigger_id, a.trigger_version, a.secret_names, a.deployed_version], ['post-login', 'v3', ['K'], 4]);
  const logs = streams.find((s) => s.name === 'logs');
  assert.equal(logs.def.incremental.cursor, 'log_id');
  assert.equal(logs.toRow({ log_id: '900', isMobile: true, location_info: { country_code: 'MK' } }, {}).country_code, 'MK');
});

test('Test source: signed in, a refused secret, no Management API grant and bad settings', async () => {
  await withApi(async (api, server) => {
    const ok = await source().check({ domain: 'rosetta-test.us.auth0.com', client_id: api.clientId, client_secret: api.clientSecret });
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, 'Signed in to Auth0 tenant rosetta-test.us.auth0.com.');
    assert.equal(server.requests[0].path, '/oauth/token');
    assert.deepEqual(server.requests[0].body, { grant_type: 'client_credentials', client_id: api.clientId, client_secret: api.clientSecret, audience: AUDIENCE });
    assert.equal(server.requests[1].path, '/api/v2/users');
    const refused = await source().check({ domain: 'rosetta-test.us.auth0.com', client_id: api.clientId, client_secret: 'nope' });
    assert.equal(refused.connectionStatus.status, 'FAILED');
    assert.match(refused.connectionStatus.message, /Auth0 refused the sign-in \(Unauthorized\)/);
    const noDomain = await source().check({ domain: 'acme', client_id: 'c', client_secret: 's' });
    assert.match(noDomain.connectionStatus.message, /The tenant domain is your tenant's Auth0 address/);
    const noSecret = await source().check({ domain: 'acme.us.auth0.com', client_id: 'c', client_secret: ' ' });
    assert.match(noSecret.connectionStatus.message, /Paste the application's Client Secret/);
  });
});

test('Test source: an application without a grant for the Management API is told what to do', async () => {
  const rule = definition.check.errors.find((e) => e.status === 403);
  const scope = { vars: { domain: 'acme.us.auth0.com' } };
  assert.match(expr.render(rule.message, { ...scope, error: 'Client is not authorized to access "https://acme.us.auth0.com/api/v2/". You need to create a "client-grant" associated to this API.' }), /not authorized for the Auth0 Management API of acme\.us\.auth0\.com/);
  assert.match(expr.render(rule.message, { ...scope, error: 'Insufficient scope, expected any of: read:users (insufficient_scope)' }), /may not read users \(Insufficient scope/);
});

test('the recorded API answers like Auth0: the 1,000 search limit, checkpoint pages, token errors', () => {
  const api = createAuth0Api();
  const req = (p, q = {}, extra = {}) => ({ method: 'GET', path: `/api/v2${p}`, query: new URLSearchParams(q), headers: { authorization: 'Bearer recorded-auth0-access-token' }, ...extra });
  assert.equal(api.handler(req('/users', { search_engine: 'v3', q: 'updated_at:[2025-01-01T00:00:00 TO *]', page: '10', per_page: '100' })).json.errorCode, 'invalid_paging');
  const orgs = api.handler(req('/organizations', { take: '100' }));
  assert.equal(orgs.json.organizations.length, 100);
  assert.ok(orgs.json.next);
  const rest = api.handler(req('/organizations', { take: '100', from: orgs.json.next }));
  assert.equal(rest.json.organizations.length, 30);
  assert.equal(rest.json.next, undefined);
  assert.equal(api.handler(req('/roles', { page: '1', per_page: '100' })).json.length, 20);
  assert.equal(api.handler(req('/actions/actions')).json.total, 6);
  assert.equal(api.handler(req('/roles')).status, 429, 'the sixth request is rate limited');
  assert.equal(api.handler({ ...req('/roles'), headers: {} }).status, 401);
  const token = api.handler({ method: 'POST', path: '/oauth/token', query: new URLSearchParams(), headers: {}, body: { grant_type: 'client_credentials', client_id: api.clientId, client_secret: api.clientSecret, audience: 'https://other/' } });
  assert.equal(token.status, 403);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-auth0'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-auth0', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['users', 'logs']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
