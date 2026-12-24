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
const { createWorkableApi, ORIGIN, NEXT_ORIGIN } = require('./recorded/workableApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'), { hooks });
const base = { subdomain: 'acme', access_token: 't' };
const ALL = ['jobs', 'candidates', 'job_activities', 'members', 'recruiters', 'stages', 'disqualification_reasons', 'events', 'departments', 'requisitions'];
const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {}, now: '2026-12-24T10:00:00.000Z' };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
});

test('the account subdomain from the name or any Workable address', () => {
  for (const text of ['acme', ' ACME ', 'acme.workable.com', 'https://acme.workable.com/backend', 'https://apply.workable.com/acme/', 'https://www.workable.com/spi/v3/accounts/acme/jobs']) {
    assert.equal(varsOf({ subdomain: text }).subdomain, 'acme', text);
  }
  assert.equal(definition.requester.base, 'https://{{ vars.subdomain }}.workable.com/spi/v3');
});

test('sign-in: the access token as a bearer token, trimmed and kept secret', () => {
  assert.deepEqual(definition.requester.auth, { type: 'bearer', token: '{{ vars.token }}' });
  assert.equal(varsOf({ access_token: ' tok\n' }).token, 'tok');
  assert.equal(definition.spec.properties.access_token.secret, true);
  assert.deepEqual(definition.spec.required, ['subdomain', 'access_token']);
});

test('lists in either shape: a bare array or under their own name', () => {
  assert.deepEqual(hooks.members({ members: [{ id: 1 }] }), [{ id: 1 }]);
  assert.deepEqual(hooks.departments([{ id: 2 }]), [{ id: 2 }]);
  assert.deepEqual(hooks.stages({ other: [] }), []);
  assert.deepEqual(hooks.events(null), []);
});

test('streams: activities, departments and requisitions as chosen; jobs, candidates and activities incremental', async () => {
  const all = await source().streams({ ...base, include_job_activities: true, include_departments: true, include_requisitions: true });
  assert.deepEqual(all.map((s) => s.name), ALL);
  const fewest = await source().streams({ ...base, include_job_activities: false });
  assert.deepEqual(fewest.map((s) => s.name), ALL.filter((n) => !['job_activities', 'departments', 'requisitions'].includes(n)));
  assert.deepEqual(all.filter((s) => s.def.incremental).map((s) => [s.name, s.def.incremental.cursor]), [['jobs', 'updated_at'], ['candidates', 'updated_at'], ['job_activities', 'created_at']]);
  const jobs = all.find((s) => s.name === 'jobs').def;
  assert.equal(expr.render(jobs.request.query.updated_after, { start: '2025-01-01T00:00:00Z' }), 1735689600, 'updated_after in Unix time');
  assert.equal(expr.render(jobs.request.query.updated_after, { start: null }), null, 'no filter without a start');
  assert.deepEqual(jobs.slices.values, ['draft', 'published', 'closed', 'archived'], 'every job state, not only published');
  assert.deepEqual(all.find((s) => s.name === 'candidates').def.paginate, { type: 'next_url', url: '{{ response.paging.next }}' });
});

test('job activities: a key made for each, which Workable gives none', async () => {
  const s = (await source().streams({ ...base, include_job_activities: true })).find((x) => x.name === 'job_activities');
  const id = expr.render(s.def.columns.id.value, { record: { created_at: '2026-01-01T00:00:00Z', action: 'moved', candidate: { id: 'c1' }, member: { id: 'm1' } }, slice: { parent: { shortcode: 'J1' } } });
  assert.equal(id, 'J1:2026-01-01T00:00:00Z:moved:c1:m1');
});

test('Test source: signed in, refused token and bad settings', async () => {
  const api = createWorkableApi();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server, [NEXT_ORIGIN]: server });
  try {
    const ok = await source().check({ subdomain: 'acme', access_token: api.token });
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, 'Signed in to the Workable account acme.');
    const refused = await source().check({ subdomain: 'acme', access_token: 'wrong' });
    assert.equal(refused.connectionStatus.status, 'FAILED');
    assert.match(refused.connectionStatus.message, /Workable refused the access token/);
    assert.match((await source().check({ subdomain: ' ', access_token: api.token })).connectionStatus.message, /The account subdomain is the first part/);
    assert.match((await source().check({ subdomain: 'acme', access_token: '' })).connectionStatus.message, /Paste a Workable access token/);
  } finally {
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-workable'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-workable', { ...base, include_job_activities: true, include_departments: true, include_requisitions: true });
  assert.deepEqual(catalog.streams.map((s) => s.name), ALL);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
