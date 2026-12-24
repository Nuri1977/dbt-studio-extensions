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
const { createTodoistApi, ORIGIN, TOKEN } = require('./recorded/todoistApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { api_token: 'a', start_date: '2025-01-01', lookback_minutes: 60 };
const STREAMS = ['user', 'projects', 'archived_projects', 'collaborators', 'sections', 'tasks', 'completed_tasks', 'labels', 'project_comments'];
const NOW = '2026-12-23T10:00:00.000Z';

const varsOf = (cfg, now = NOW) => {
  const scope = { config: cfg, vars: {}, now };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};
const streamDef = async (name, cfg = { ...config, include_task_comments: true, include_activity: true }) => (await source().streams(cfg)).find((s) => s.name === name).def;

const withCore = async (fn) => {
  const api = createTodoistApi();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server });
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const ext = fakeApi();
  ext.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(ext);
  try {
    await fn({ coreApi, inlet, api, server });
  } finally {
    ext.dispose();
    coreApi.dispose();
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
};

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition), []);
});

test('sign-in: the API token as a Bearer token on the unified API v1, trimmed and secret', () => {
  assert.equal(definition.requester.base, 'https://api.todoist.com/api/v1');
  assert.deepEqual(definition.requester.auth, { type: 'bearer', token: '{{ vars.token }}' });
  assert.equal(varsOf({ api_token: '  t0k \n' }).token, 't0k');
  assert.equal(definition.spec.properties.api_token.secret, true);
  assert.deepEqual(definition.spec.required, ['api_token']);
});

test('error text: Todoist error objects', () => {
  const [text, tag] = definition.requester.error;
  assert.equal(expr.render(text, { response: { error: 'Invalid token', error_tag: 'AUTH_INVALID_TOKEN' } }), 'Invalid token');
  assert.equal(expr.render(tag, { response: { error_tag: 'MAX_REQUESTS_REACHED' } }), 'MAX_REQUESTS_REACHED');
  assert.equal(expr.render(text, { response: {} }), null);
});

test('the history start: the start date, else 365 days back', () => {
  assert.equal(varsOf({ start_date: '2025-03-04' }).history_start, '2025-03-04');
  assert.equal(varsOf({}).history_start, '2025-12-23');
});

test('streams: task comments and the activity log only when chosen', async () => {
  assert.deepEqual((await source().streams(config)).map((s) => s.name), STREAMS);
  assert.deepEqual((await source().streams({ ...config, include_task_comments: true })).map((s) => s.name), [...STREAMS, 'task_comments']);
  const all = await source().streams({ ...config, include_task_comments: true, include_activity: true });
  assert.deepEqual(all.map((s) => s.name), [...STREAMS, 'task_comments', 'activities']);
  assert.deepEqual(all.filter((s) => s.def.incremental).map((s) => s.name), ['completed_tasks', 'activities']);
});

test('lists: 200 a page, the next_cursor as cursor; /user is not paged', async () => {
  const tasks = await streamDef('tasks');
  assert.deepEqual(tasks.request.query, { limit: 200, cursor: '{{ page.token }}' });
  assert.deepEqual(tasks.paginate, { type: 'token', token: '{{ response.next_cursor }}' });
  assert.equal(tasks.records, 'results');
  const user = await streamDef('user');
  assert.deepEqual(user.request.query, { limit: null, cursor: null });
  assert.equal(user.records, '');
});

test('completed tasks: by completion date in 30-day windows (Todoist allows 3 months), incremental on completed_at', async () => {
  const s = await streamDef('completed_tasks');
  assert.equal(s.request.path, '/tasks/completed/by_completion_date');
  assert.equal(s.records, 'items');
  assert.deepEqual(s.slices, { type: 'time_windows', from: '{{ start }}', to: '{{ now }}', step: '30d' });
  assert.deepEqual(s.request.query, { limit: 200, cursor: '{{ page.token }}', since: '{{ slice.start }}', until: '{{ slice.end }}' });
  assert.equal(s.incremental.cursor, 'completed_at');
  assert.equal(expr.render(s.incremental.lookback, { config }), '60m');
  assert.equal(expr.render(s.incremental.lookback, { config: {} }), '60m');
  assert.equal(expr.render(s.incremental.start, { vars: varsOf(config) }), '2025-01-01');
});

test('activities: date_from from where the read starts, keyed without the id (which can be null)', async () => {
  const s = await streamDef('activities');
  assert.equal(expr.render(s.request.query.date_from, { start: '2025-01-01' }), '2025-01-01T00:00:00.000Z');
  assert.deepEqual(s.primaryKey, ['object_type', 'object_id', 'event_type', 'event_date']);
  assert.equal(s.incremental.cursor, 'event_date');
});

test('per-parent streams: collaborators of shared projects, comments by project or by task', async () => {
  const collab = await streamDef('collaborators');
  assert.deepEqual(collab.slices, { type: 'parent', stream: 'projects', where: '{{ record.is_shared }}' });
  assert.equal(expr.render(collab.request.path, { slice: { parent: { id: 'P1' } } }), '/projects/P1/collaborators');
  assert.deepEqual(collab.primaryKey, ['project_id', 'id']);
  const pc = await streamDef('project_comments');
  assert.equal(pc.request.query.project_id, '{{ slice.parent.id }}');
  assert.equal(pc.request.query.task_id, undefined);
  const tc = await streamDef('task_comments');
  assert.equal(tc.request.query.task_id, '{{ slice.parent.id }}');
  assert.equal(tc.request.query.project_id, undefined);
  assert.equal(tc.slices.stream, 'tasks');
});

test('rows: a task with its due date, recurrence, deadline and labels', () => {
  const api = createTodoistApi();
  const t = api.data().tasks[12];
  const s = definition.templates.task.columns;
  assert.deepEqual(s.due_date, { type: 'string', from: 'due.date', description: 'YYYY-MM-DD, or a date and time for a task due at a time' });
  assert.equal(t.due.date, '2027-01-04');
  assert.equal(s.priority.type, 'integer');
  assert.equal(s.labels, 'json');
});

test('Test source: signed in, a refused token, a missing token', async () => {
  await withCore(async ({ coreApi }) => {
    const ok = await coreApi.invoke('inlet:check', 'source', 'source-todoist', { api_token: TOKEN });
    assert.equal(ok.status, 'SUCCEEDED', ok.message);
    assert.equal(ok.message, 'Signed in to Todoist as Sam Reader (reader@example.com).');
    const bad = await coreApi.invoke('inlet:check', 'source', 'source-todoist', { api_token: 'nope' });
    assert.equal(bad.status, 'FAILED');
    assert.match(bad.message, /Todoist refused the API token \(Invalid token\)/);
    const none = await coreApi.invoke('inlet:check', 'source', 'source-todoist', { api_token: '   ' });
    assert.equal(none.status, 'FAILED');
    assert.match(none.message, /Paste your Todoist API token/);
  });
});

test('registration: the core lists Todoist and discovers its streams', async () => {
  await withCore(async ({ coreApi, inlet }) => {
    assert.ok(inlet.listConnectors().some((c) => c.type === 'source-todoist' && c.displayName === 'Todoist'));
    const catalog = await coreApi.invoke('inlet:discover', 'source-todoist', { api_token: TOKEN });
    assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
    const done = catalog.streams.find((s) => s.name === 'completed_tasks');
    assert.ok(done.supportedSyncModes.includes('incremental'));
    assert.deepEqual(done.defaultCursorField, ['completed_at']);
  });
});

test('the activate message names the core when it is missing', () => {
  const api = fakeApi();
  assert.throws(() => connector.activate(api), /Rosetta Inlet \(rosetta-studio\.inlet\) 0\.2\.0 or later is not running/);
});
