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
const { createRollbarApi, ORIGIN } = require('./recorded/rollbarApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { project_access_token: 'p', start_date: '2025-01-01' };
const PROJECT_STREAMS = ['items', 'occurrences', 'deploys', 'environments'];
const ACCOUNT_STREAMS = ['projects', 'teams', 'users', 'team_projects', 'team_users'];

// The connector's vars for a config, worked out in order as the engine does.
const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {}, now: '2026-12-23T10:00:00.000Z' };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};

const withApi = async (fn) => {
  const api = createRollbarApi();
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

test('sign-in: the project access token as X-Rollbar-Access-Token, trimmed; the account token only on account streams', async () => {
  assert.equal(definition.requester.base, 'https://api.rollbar.com/api/1');
  assert.deepEqual(definition.requester.auth, { type: 'none' });
  assert.deepEqual(definition.requester.headers, { 'x-rollbar-access-token': '{{ vars.project_token }}' });
  const v = varsOf({ project_access_token: ' abc \n', account_access_token: '\tdef ' });
  assert.deepEqual([v.project_token, v.account_token], ['abc', 'def']);
  assert.equal(varsOf({ project_access_token: 'abc', account_access_token: '  ' }).account_token, null);
  assert.equal(definition.spec.properties.project_access_token.secret, true);
  assert.equal(definition.spec.properties.account_access_token.secret, true);
  assert.deepEqual(definition.spec.required, ['project_access_token']);
  const streams = await source().streams({ ...config, account_access_token: 'a' });
  for (const s of streams) {
    const header = (s.def.request.headers || {})['x-rollbar-access-token'];
    if (ACCOUNT_STREAMS.includes(s.name)) assert.equal(header, '{{ vars.account_token }}', s.name);
    else assert.equal(header, undefined, s.name);
  }
});

test('error text: the message of { err: 1, message }', () => {
  assert.equal(expr.render(definition.requester.error, { response: { err: 1, message: 'Invalid access token' } }), 'Invalid access token');
  assert.equal(expr.render(definition.requester.error, { response: {} }), null);
});

test('vars: the environment filter and the occurrences start in milliseconds', () => {
  assert.equal(varsOf(config).environment, null);
  assert.equal(varsOf({ environment: ' production ' }).environment, 'production');
  assert.equal(varsOf(config).occurrences_since_ms, Date.parse('2025-01-01T00:00:00Z'));
  assert.equal(varsOf({}).occurrences_since_ms, null);
});

test('streams: account streams only with an account token; occurrences incremental on id', async () => {
  assert.deepEqual((await source().streams(config)).map((s) => s.name), PROJECT_STREAMS);
  const streams = await source().streams({ ...config, account_access_token: 'a' });
  assert.deepEqual(streams.map((s) => s.name), [...PROJECT_STREAMS, ...ACCOUNT_STREAMS]);
  assert.deepEqual(streams.filter((s) => s.def.incremental).map((s) => s.name), ['occurrences']);
  const occ = streams.find((s) => s.name === 'occurrences').def;
  assert.deepEqual(occ.incremental, { cursor: 'id', filter: true });
  assert.equal(occ.paginate.type, 'token');
  assert.equal(occ.paginate.token, '{{ page.lastRecord.id }}');
  assert.deepEqual(occ.request.query, { limit: 500, last_id: '{{ page.token }}' });
});

test('occurrences: stop at the saved ID or past the start date; older ones dropped', async () => {
  const occ = (await source().streams(config)).find((s) => s.name === 'occurrences').def;
  const stop = (scope) => expr.truthy(expr.render(occ.paginate.stop, scope));
  const vars = varsOf(config);
  const at = (iso) => Math.floor(Date.parse(iso) / 1000);
  assert.equal(stop({ start: null, vars, page: { lastRecord: { id: 50, timestamp: at('2025-02-01T00:00:00Z') } } }), false);
  assert.equal(stop({ start: 60, vars, page: { lastRecord: { id: 50, timestamp: at('2025-02-01T00:00:00Z') } } }), true, 'reached the saved ID');
  assert.equal(stop({ start: 40, vars, page: { lastRecord: { id: 50, timestamp: at('2025-02-01T00:00:00Z') } } }), false);
  assert.equal(stop({ start: null, vars, page: { lastRecord: { id: 50, timestamp: at('2024-12-30T00:00:00Z') } } }), true, 'older than the start date');
  assert.equal(stop({ start: null, vars, page: { lastRecord: { id: 50, timestamp: Date.parse('2024-12-30T00:00:00Z') } } }), true, 'a timestamp in milliseconds reads too');
  assert.equal(stop({ start: null, vars: varsOf({}), page: { lastRecord: { id: 50, timestamp: 0 } } }), false, 'no start date: read to the end');
  assert.equal(stop({ start: 60, vars, page: { lastRecord: null } }), false);
  const where = (record, v = vars) => expr.truthy(expr.render(occ.records.where, { vars: v, record }));
  assert.equal(where({ timestamp: at('2025-01-01T00:00:00Z') }), true);
  assert.equal(where({ timestamp: at('2024-12-31T23:59:59Z') }), false);
  assert.equal(where({ timestamp: 1 }, varsOf({})), true);
});

test('paging: items 100 a page from 1; deploys and environments until an empty page; team users 5,000 a page', async () => {
  const by = Object.fromEntries((await source().streams({ ...config, account_access_token: 'a' })).map((s) => [s.name, s.def]));
  assert.deepEqual(by.items.paginate, { type: 'page_number', size: 100, startAt: 1 });
  assert.deepEqual(by.items.request.query, { page: '{{ page.number }}', environment: '{{ vars.environment }}' });
  for (const name of ['deploys', 'environments']) {
    assert.deepEqual(by[name].paginate, { type: 'page_number', startAt: 1 }, name);
    assert.equal(by[name].dedupe, true);
  }
  assert.deepEqual(by.team_users.paginate, { type: 'page_number', size: 5000, startAt: 1 });
  for (const name of ['projects', 'teams', 'users', 'team_projects']) assert.deepEqual(by[name].paginate, { type: 'none' }, name);
  assert.deepEqual(by.team_projects.slices, { type: 'parent', stream: 'teams' });
  assert.equal(by.team_projects.request.path, '/team/{{ slice.parent.id }}/projects');
});

test('rows: occurrence payload fields, times in seconds, users as a list or under users', async () => {
  const streams = await source().streams({ ...config, account_access_token: 'a' });
  const by = Object.fromEntries(streams.map((s) => [s.name, s]));
  const o = by.occurrences.toRow({ id: 9, item_id: 3, project_id: 1, timestamp: 1735689600, data: { environment: 'production', level: 'error', person: { id: 42, username: 'u' }, request: { url: 'https://x.example/a' }, body: { message: { body: 'hi' } } } }, {});
  assert.deepEqual([o.id, o.timestamp, o.environment, o.level, o.person_id, o.request_url, o.body], [9, '2025-01-01T00:00:00.000Z', 'production', 'error', '42', 'https://x.example/a', { message: { body: 'hi' } }]);
  const i = by.items.toRow({ id: 1, counter: 2, last_occurrence_timestamp: 1735689600, last_resolved_timestamp: null }, {});
  assert.deepEqual([i.counter, i.last_occurrence_timestamp, i.last_resolved_timestamp], [2, '2025-01-01T00:00:00.000Z', null]);
  assert.deepEqual([0, 1, true, null].map((visible) => by.environments.toRow({ id: 1, visible }, {}).visible), [false, true, true, null]);
  const records = by.users.def.records;
  assert.deepEqual(expr.render(records, { response: { result: [{ id: 1 }] } }), [{ id: 1 }]);
  assert.deepEqual(expr.render(records, { response: { result: { users: [{ id: 2 }] } } }), [{ id: 2 }]);
  const tu = by.team_users.toRow({ user_id: 5 }, { slice: { parent: { id: 7 } } });
  assert.deepEqual([tu.team_id, tu.user_id], [7, 5]);
  assert.deepEqual(by.team_users.def.primaryKey, ['team_id', 'user_id']);
  const p = by.projects.toRow({ id: 1, settings_data: { timezone: 'UTC', encryption_at_rest: { enabled: true } }, date_created: 1735689600 }, {});
  assert.deepEqual([p.timezone, p.encryption_at_rest, p.date_created], ['UTC', true, '2025-01-01T00:00:00.000Z']);
});

test('Test source: signed in, refused token and bad settings', async () => {
  await withApi(async (api, server) => {
    const cfg = { project_access_token: ` ${api.projectToken} ` };
    const okRes = await source().check(cfg);
    assert.equal(okRes.connectionStatus.status, 'SUCCEEDED', okRes.connectionStatus.message);
    assert.equal(okRes.connectionStatus.message, `Signed in to Rollbar with the project access token (project ${api.projectId}).`);
    assert.equal(server.requests[0].path, '/api/1/environments');
    assert.equal(server.requests[0].headers['x-rollbar-access-token'], api.projectToken);
    const refused = await source().check({ project_access_token: 'nope' });
    assert.equal(refused.connectionStatus.status, 'FAILED');
    assert.match(refused.connectionStatus.message, /Rollbar refused the project access token \(Invalid access token\)/);
    const none = await source().check({ project_access_token: '  ' });
    assert.match(none.connectionStatus.message, /Paste a Rollbar project access token/);
  });
});

test('the recorded API answers like Rollbar: tokens, page sizes, last_id, plain lists', () => {
  const api = createRollbarApi();
  const req = (p, q = {}, token = api.projectToken) => ({ method: 'GET', path: p, query: new URLSearchParams(q), headers: { 'x-rollbar-access-token': token } });
  assert.equal(api.handler(req('/api/1/items', {}, 'x')).status, 401);
  assert.equal(api.handler(req('/api/1/teams')).status, 403, 'a project token cannot read the account');
  assert.equal(api.handler(req('/api/1/items', {}, api.accountToken)).status, 400, 'an account token needs project_id');
  assert.equal(api.handler(req('/api/1/items')).json.result.items.length, 100);
  const first = api.handler(req('/api/1/instances')).json.result.instances;
  assert.equal(first.length, 20, '20 a page by default');
  assert.ok(first[0].id > first[1].id, 'newest ID first');
  const next = { last_id: String(first[19].id), limit: '500' };
  assert.equal(api.handler(req('/api/1/instances', next)).status, 429, 'the fifth request is rate limited');
  const after = api.handler(req('/api/1/instances', next)).json.result.instances;
  assert.equal(after.length, 500);
  assert.equal(after[0].id, first[19].id - 1);
  assert.equal(api.handler(req('/api/1/deploys', { page: '3' })).json.result.deploys.length, 5);
  assert.ok(Array.isArray(api.handler(req('/api/1/users', {}, api.accountToken)).json.result));
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-rollbar'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-rollbar', { ...config, account_access_token: 'a' });
  assert.deepEqual(catalog.streams.map((s) => s.name), [...PROJECT_STREAMS, ...ACCOUNT_STREAMS]);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['occurrences']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
