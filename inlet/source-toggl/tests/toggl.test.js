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
const hooks = require('../hooks');
const { createTogglApi, ORIGIN } = require('./recorded/togglApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'), { hooks });
const config = { api_token: 't', start_date: '2025-01-01', workspace_ids: '', lookback_days: 14, report_page_size: 50 };
const STREAMS = ['me', 'organizations', 'workspaces', 'workspace_users', 'groups', 'projects', 'clients', 'tags', 'tasks', 'time_entries'];
const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {}, now: '2026-12-24T10:00:00.000Z' };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};
const withApi = async (fn) => {
  const api = createTogglApi();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server });
  try { await fn(api, server); } finally { await server.close(); delete process.env.INLET_HTTP_REDIRECT; }
};

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
});

test('sign-in: the API token as the basic auth user name and "api_token" as the password, trimmed; a secret', () => {
  assert.deepEqual(definition.requester.auth, { type: 'basic', username: '{{ vars.token }}', password: 'api_token' });
  assert.equal(varsOf({ api_token: ' abc\n' }).token, 'abc');
  assert.equal(definition.spec.properties.api_token.secret, true);
  assert.deepEqual(definition.spec.required, ['api_token']);
});

test('workspace IDs: split on commas, checked as numbers', () => {
  assert.deepEqual(varsOf({ api_token: 't', workspace_ids: '1, 2' }).workspace_ids, ['1', '2']);
  const [, ids] = definition.assert;
  assert.equal(expr.render(ids.when, { vars: varsOf({ api_token: 't', workspace_ids: '12,34' }) }), false);
  assert.equal(expr.render(ids.when, { vars: varsOf({ api_token: 't', workspace_ids: 'abc' }) }), true);
  assert.equal(Boolean(expr.render(ids.when, { vars: varsOf({ api_token: 't', workspace_ids: '' }) })), false);
});

test('streams: projects, tasks and time entries incremental; paging as Toggl documents', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  const by = Object.fromEntries(streams.map((s) => [s.name, s.def]));
  assert.deepEqual(streams.filter((s) => s.def.incremental).map((s) => s.name), ['projects', 'tasks', 'time_entries']);
  assert.equal(by.projects.incremental.cursor, 'at');
  assert.equal(expr.render(by.projects.request.query.since, { start: '2025-01-01T00:00:00Z' }), 1735689600);
  assert.equal(expr.render(by.projects.request.query.since, { start: null }), null, 'the first sync reads every project');
  assert.deepEqual(by.projects.paginate, { type: 'page_number', size: 200 });
  assert.equal(by.tasks.records, 'data');
  assert.equal(expr.render(by.tasks.paginate.stop, { page: { number: 2 }, response: { per_page: 200, total_count: 401 } }), false);
  assert.equal(expr.render(by.tasks.paginate.stop, { page: { number: 3 }, response: { per_page: 200, total_count: 401 } }), true);
  assert.equal(by.time_entries.read, 'readTimeEntries');
  assert.equal(by.time_entries.incremental.cursor, 'start');
  assert.equal(expr.render(by.time_entries.incremental.lookback, { config }), '14d');
});

test('report windows: at most a year each, start before end, from the day before the start', () => {
  const D = 86400000;
  const w = hooks.windows(Date.parse('2024-01-01T00:00:00Z'), Date.parse('2025-06-01T00:00:00Z'));
  assert.deepEqual(w, [{ start_date: '2024-01-01', end_date: '2024-12-30' }, { start_date: '2024-12-31', end_date: '2025-06-01' }]);
  const one = hooks.windows(Date.parse('2025-06-01T00:00:00Z'), Date.parse('2025-06-01T00:00:00Z'));
  assert.deepEqual(one, [{ start_date: '2025-05-31', end_date: '2025-06-01' }], 'never a one-day window');
  assert.equal(hooks.reportStart('2025-01-10', Date.now()), Date.parse('2025-01-09T00:00:00Z'));
  assert.equal(hooks.reportStart('2025-01-10T15:30:00Z', Date.now()), Date.parse('2025-01-09T00:00:00Z'));
  const now = Date.parse('2026-12-24T10:00:00Z');
  assert.equal(hooks.reportStart(null, now), Date.parse('2026-12-24T00:00:00Z') - 365 * D);
});

test('Test source: signed in, refused token, no token, bad workspace IDs', async () => {
  await withApi(async (api, server) => {
    const ok = await source().check({ ...config, api_token: api.token });
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, 'Signed in to Toggl Track as Member 0 (member0@example.com).');
    assert.equal(server.requests[0].path, '/api/v9/me');
    const refused = await source().check({ ...config, api_token: 'nope' });
    assert.equal(refused.connectionStatus.status, 'FAILED');
    assert.match(refused.connectionStatus.message, /Toggl Track refused the API token \(Incorrect username and\/or password\)/);
    assert.match((await source().check({ ...config, api_token: ' ' })).connectionStatus.message, /Paste your Toggl Track API token/);
    assert.match((await source().check({ ...config, api_token: api.token, workspace_ids: 'x' })).connectionStatus.message, /Workspace IDs are numbers/);
  });
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-toggl'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-toggl', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
