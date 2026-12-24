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
const { createCircleciApi, ORIGIN } = require('./recorded/circleciApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { api_token: 't', project_slugs: 'gh/acme/api', start_date: '2025-01-01', lookback_hours: 24, insights_window: 'last-90-days' };
const STREAMS = ['projects', 'pipelines', 'workflows', 'jobs', 'schedules', 'project_environment_variables', 'workflow_insights', 'contexts', 'context_environment_variables', 'collaborations'];
const NOW = '2026-12-23T10:00:00.000Z';

const varsOf = (cfg, now = NOW) => {
  const scope = { config: cfg, vars: {}, now };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope, hooks);
  return scope.vars;
};

const withApi = async (fn) => {
  const api = createCircleciApi();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server });
  try {
    await fn(api, server);
  } finally {
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
};

// A send() that answers from a map of path -> list of pages.
const fakeSend = (routes) => {
  const sent = [];
  const send = async (req) => {
    sent.push(req);
    const pages = routes[req.path] || [[]];
    const token = req.query && req.query['page-token'];
    const k = token ? Number(token) : 0;
    return { status: 200, body: { items: pages[k] || [], next_page_token: k + 1 < pages.length ? String(k + 1) : null } };
  };
  return { send, sent };
};

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
});

test('sign-in: the token as the Circle-Token header, trimmed; a secret', () => {
  assert.equal(definition.requester.base, 'https://circleci.com/api/v2');
  assert.deepEqual(definition.requester.auth, { type: 'header', name: 'Circle-Token', value: '{{ vars.token }}' });
  assert.equal(varsOf({ api_token: ' abc\n' }).token, 'abc');
  assert.equal(definition.spec.properties.api_token.secret, true);
  assert.deepEqual(definition.spec.required, ['api_token', 'project_slugs']);
  assert.equal(expr.render(definition.requester.error, { response: { message: 'Project not found' } }), 'Project not found');
});

test('project slugs: separated by commas, spaces or lines; web app addresses read as slugs; duplicates once', () => {
  assert.deepEqual(hooks.slugs('gh/acme/api, gh/acme/web\nbb/acme/svc'), ['gh/acme/api', 'gh/acme/web', 'bb/acme/svc']);
  assert.deepEqual(hooks.slugs('https://app.circleci.com/pipelines/github/acme/api https://app.circleci.com/pipelines/bitbucket/acme/svc/'), ['gh/acme/api', 'bb/acme/svc']);
  assert.deepEqual(hooks.slugs('circleci/b1c2d3e4-0000-4000-8000-000000000001/a0000000-0000-4000-8000-000000000003'), ['circleci/b1c2d3e4-0000-4000-8000-000000000001/a0000000-0000-4000-8000-000000000003']);
  assert.deepEqual(hooks.slugs('gh/acme/api gh/acme/api github/acme/api'), ['gh/acme/api']);
  assert.deepEqual(hooks.slugs('acme, gh/acme, svn/acme/x, '), [], 'not slugs');
  assert.deepEqual(hooks.slugs(undefined), []);
  assert.deepEqual(varsOf({ project_slugs: 'gh/acme/api' }).slugs, ['gh/acme/api']);
});

test('the start: the start date, else 90 days back; the insights window', () => {
  assert.equal(varsOf({ start_date: '2025-06-01' }).start, '2025-06-01');
  assert.equal(varsOf({}).start, '2026-09-24');
  assert.equal(varsOf({}).insights_window, 'last-90-days');
  assert.equal(varsOf({ insights_window: 'last-7-days' }).insights_window, 'last-7-days');
  assert.deepEqual(definition.spec.properties.insights_window.enum, ['last-24-hours', 'last-7-days', 'last-30-days', 'last-60-days', 'last-90-days']);
});

test('streams: pipelines, workflows and jobs incremental, with the look-back; one slice per project', async () => {
  const streams = await source().streams({ ...config, project_slugs: 'gh/acme/api gh/acme/web' });
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  assert.deepEqual(streams.filter((s) => s.def.incremental).map((s) => [s.name, s.def.incremental.cursor]), [['pipelines', 'created_at'], ['workflows', 'created_at'], ['jobs', 'workflow_created_at']]);
  for (const s of streams.filter((x) => x.def.incremental)) assert.equal(expr.render(s.def.incremental.lookback, { config }), '24h');
  assert.equal(expr.render(streams[1].def.incremental.lookback, { config: {} }), '24h', 'the look-back defaults to 24 hours');
  const slices = [];
  for await (const slice of streams[1].streamSlices({ syncMode: 'full_refresh', streamState: null })) slices.push(slice.value);
  assert.deepEqual(slices, ['gh/acme/api', 'gh/acme/web']);
  const pipelines = streams.find((s) => s.name === 'pipelines');
  const stop = expr.compile(pipelines.def.paginate.stop);
  assert.equal(expr.truthy(stop({ start: '2025-01-02', page: { lastRecord: { created_at: '2025-01-01T23:59:59Z' } } })), true, 'pages stop once they go past the start');
  assert.equal(expr.truthy(stop({ start: '2025-01-02', page: { lastRecord: { created_at: '2025-01-02T00:00:00Z' } } })), false);
  assert.equal(expr.truthy(stop({ start: null, page: { lastRecord: { created_at: '2020-01-01T00:00:00Z' } } })), false);
});

test('rows: pipelines, schedules, insights, collaborations', async () => {
  const streams = await source().streams(config);
  const by = (n) => streams.find((s) => s.name === n);
  const p = by('pipelines').toRow({ id: 'p1', number: 7, created_at: '2025-01-01T00:00:00Z', trigger: { type: 'webhook', actor: { login: 'dev' } }, vcs: { branch: 'main', commit: { subject: 'Fix' }, review_url: 'https://x' }, errors: [] }, {});
  assert.deepEqual([p.trigger_type, p.trigger_actor_login, p.vcs_branch, p.vcs_commit_subject, p.vcs_review_url, p.vcs_tag, p.created_at], ['webhook', 'dev', 'main', 'Fix', 'https://x', null, '2025-01-01T00:00:00.000Z']);
  assert.equal(by('schedules').toRow({ id: 's', 'project-slug': 'gh/acme/api' }, { slice: { value: 'x' } }).project_slug, 'gh/acme/api');
  assert.equal(by('schedules').toRow({ id: 's' }, { slice: { value: 'gh/acme/web' } }).project_slug, 'gh/acme/web');
  const i = by('workflow_insights').toRow({ name: 'w', metrics: { total_runs: 3, success_rate: 0.5, duration_metrics: { p95: 9 } } }, { slice: { value: 'gh/a/b' }, vars: { insights_window: 'last-7-days' } });
  assert.deepEqual([i.project_slug, i.total_runs, i.success_rate, i.duration_p95_seconds, i.reporting_window], ['gh/a/b', 3, 0.5, 9, 'last-7-days']);
  assert.equal(by('collaborations').toRow({ 'vcs-type': 'github', id: 'o' }, {}).vcs_type, 'github');
  assert.deepEqual(Object.keys(by('project_environment_variables').def.columns), ['project_slug', 'name', 'created_at'], 'names only, never values');
  assert.equal(by('contexts').def.dedupe, true, 'projects of one organization share its contexts');
});

test('readWorkflows: pipelines newest first until they are older than the start; the workflows of each, paged', async () => {
  const { send, sent } = fakeSend({
    '/project/gh/acme/api/pipeline': [
      [{ id: 'p3', number: 3, created_at: '2025-01-03T00:00:00Z' }, { id: 'p2', number: 2, created_at: '2025-01-02T00:00:00Z' }],
      [{ id: 'p1', number: 1, created_at: '2025-01-01T00:00:00Z' }],
      [{ id: 'p0', number: 0, created_at: '2024-12-31T00:00:00Z' }],
    ],
    '/pipeline/p3/workflow': [[{ id: 'w3a', name: 'a', created_at: '2025-01-03T00:00:30Z' }], [{ id: 'w3b', name: 'b', created_at: '2025-01-03T00:00:31Z' }]],
    '/pipeline/p2/workflow': [[{ id: 'w2', name: 'a', created_at: '2025-01-02T00:00:30Z' }]],
  });
  const out = [];
  for await (const w of hooks.readWorkflows({ start: '2025-01-02', slice: { value: 'gh/acme/api' }, send })) out.push(w);
  assert.deepEqual(out.map((w) => [w.id, w.pipeline_id, w.pipeline_number, w.project_slug]), [['w3a', 'p3', 3, 'gh/acme/api'], ['w3b', 'p3', 3, 'gh/acme/api'], ['w2', 'p2', 2, 'gh/acme/api']]);
  assert.deepEqual(sent.filter((r) => r.path.endsWith('/pipeline')).map((r) => r.query['page-token'] ?? null), [null, '1'], 'the third page of pipelines is never asked for');
});

test('readJobs: the jobs of each workflow, with the workflow and pipeline they belong to', async () => {
  const { send } = fakeSend({
    '/project/gh/acme/api/pipeline': [[{ id: 'p1', number: 1, created_at: '2025-01-05T00:00:00Z', project_slug: 'gh/acme/api' }]],
    '/pipeline/p1/workflow': [[{ id: 'w1', name: 'build-test', created_at: '2025-01-05T00:00:30Z' }]],
    '/workflow/w1/job': [[{ id: 'j1', name: 'build', status: 'success' }], [{ id: 'j2', name: 'test', status: 'failed' }]],
  });
  const out = [];
  for await (const j of hooks.readJobs({ start: null, slice: { value: 'gh/acme/api' }, send })) out.push(j);
  assert.deepEqual(out.map((j) => [j.id, j.workflow_id, j.workflow_name, j.workflow_created_at, j.pipeline_id, j.pipeline_number, j.project_slug]), [
    ['j1', 'w1', 'build-test', '2025-01-05T00:00:30Z', 'p1', 1, 'gh/acme/api'],
    ['j2', 'w1', 'build-test', '2025-01-05T00:00:30Z', 'p1', 1, 'gh/acme/api'],
  ]);
});

test('Test source: signed in, a refused token and bad settings', async () => {
  await withApi(async (api, server) => {
    const ok = await source().check({ ...config, api_token: api.token });
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, 'Signed in to CircleCI as dev1.');
    assert.equal(server.requests[0].path, '/api/v2/me');
    const refused = await source().check({ ...config, api_token: 'nope' });
    assert.equal(refused.connectionStatus.status, 'FAILED');
    assert.match(refused.connectionStatus.message, /CircleCI refused the token \(You must log in first\.\)/);
    const noToken = await source().check({ ...config, api_token: '  ' });
    assert.match(noToken.connectionStatus.message, /Paste a CircleCI personal API token/);
    const noProjects = await source().check({ ...config, api_token: api.token, project_slugs: 'acme' });
    assert.match(noProjects.connectionStatus.message, /List at least one project slug/);
  });
});

test('the recorded API answers like CircleCI: newest first, 20 a page, token errors, one 429', () => {
  const api = createCircleciApi();
  const req = (p, q = {}, headers = { 'circle-token': api.token }) => ({ method: 'GET', path: `/api/v2${p}`, query: new URLSearchParams(q), headers });
  const first = api.handler(req('/project/gh/acme/api/pipeline'));
  assert.equal(first.json.items.length, 20);
  assert.ok(Date.parse(first.json.items[0].created_at) > Date.parse(first.json.items[19].created_at), 'newest first');
  assert.equal(api.handler(req('/project/gh/acme/api/pipeline', { 'page-token': first.json.next_page_token })).json.items[0].number, 130);
  assert.equal(api.handler(req('/project/gh/acme/nope')).status, 404);
  assert.equal(api.handler(req('/me', {}, {})).status, 401);
  for (let k = 0; k < 4; k += 1) api.handler(req('/me'));
  assert.equal(api.handler(req('/me')).status, 429, 'the ninth request is rate limited');
  assert.equal(api.handler(req('/insights/gh/acme/api/workflows', { 'reporting-window': 'last-year' })).status, 400);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-circleci'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-circleci', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['pipelines', 'workflows', 'jobs']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
