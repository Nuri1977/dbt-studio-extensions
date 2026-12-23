'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { fakeApi } = require('../../core/tests/support/studio');
const { startApi, redirect } = require('../../core/tests/support/apiServer');
const core = require('../../core/main');
const { validateDefinition, loadConfigSource, selectRecords } = require('../../core/lib/declarative');
const expr = require('../../core/lib/expr');
const connector = require('../main');
const hooks = require('../hooks');
const definition = require('../connector.json');
const { createWrikeApi, ORIGIN, WRONG_ORIGIN } = require('./recorded/wrikeApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'), { hooks });
const config = { access_token: 't', host: 'www.wrike.com', start_date: '2025-01-01', comment_window_days: 7 };
const STREAMS = ['account', 'contacts', 'spaces', 'folders', 'projects', 'tasks', 'timelogs', 'comments', 'workflows', 'custom_statuses', 'custom_fields'];

// The connector's vars for a config, worked out in order as the engine does.
const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {} };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};

const withApi = async (fn) => {
  const api = createWrikeApi();
  const server = await startApi(api.handler);
  const wrong = await startApi(api.wrongHandler);
  redirect({ [ORIGIN]: server, [WRONG_ORIGIN]: wrong });
  try {
    await fn(api, server);
  } finally {
    await server.close();
    await wrong.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
};

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
});

test('the host: a data center, typed alone or as the whole address; www.wrike.com when empty', () => {
  for (const [host, want] of [
    ['www.wrike.com', 'www.wrike.com'],
    ['APP-EU.wrike.com ', 'app-eu.wrike.com'],
    ['https://app-us2.wrike.com/workspace.htm?acc=123#path=folder', 'app-us2.wrike.com'],
    ['wrike.com', 'wrike.com'],
    ['', 'www.wrike.com'],
    [undefined, 'www.wrike.com'],
  ]) assert.equal(varsOf({ host }).host, want, String(host));
  assert.equal(varsOf({ host: 'example.com' }).host, null);
  assert.equal(varsOf({ host: 'wrike.com.evil.example' }).host, null);
  assert.equal(definition.requester.base, 'https://{{ vars.host }}/api/v4');
});

test('sign-in: the permanent token as a Bearer token; it is a secret', () => {
  assert.equal(varsOf({ access_token: ' abc ' }).token, 'abc');
  assert.deepEqual(definition.requester.auth, { type: 'bearer', token: '{{ vars.token }}' });
  assert.equal(definition.spec.properties.access_token.secret, true);
  assert.deepEqual(definition.spec.required, ['access_token']);
});

test('error text: Wrike\'s errorDescription, else its error code', () => {
  const [description, code] = definition.requester.error;
  assert.equal(expr.render(description, { response: { error: 'not_authorized', errorDescription: 'Access token is unknown or invalid' } }), 'Access token is unknown or invalid');
  assert.equal(expr.render(code, { response: { error: 'server_error' } }), 'server_error');
});

test('tasks and time logs ask for changes since the cursor, in Wrike\'s time format without milliseconds', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  const tasks = streams.find((s) => s.name === 'tasks');
  const q = tasks.def.request.query;
  assert.equal(expr.render(q.updatedDate, { start: '2025-01-01' }), '{"start":"2025-01-01T00:00:00Z"}');
  assert.equal(expr.render(q.updatedDate, { start: '2025-03-04T05:06:07Z' }), '{"start":"2025-03-04T05:06:07Z"}');
  assert.equal(expr.render(q.updatedDate, { start: '2025-03-04T05:06:07.890Z' }), '{"start":"2025-03-04T05:06:07Z"}');
  assert.equal(expr.render(q.updatedDate, { start: null }), null);
  assert.deepEqual([q.sortField, q.sortOrder, q.subTasks, q.pageSize], ['UpdatedDate', 'Asc', true, 1000]);
  assert.ok(JSON.parse(q.fields).includes('responsibleIds') && JSON.parse(q.fields).includes('customFields'));
  assert.equal(expr.render(q.nextPageToken, { page: { token: null } }), null);
  assert.equal(expr.render(q.nextPageToken, { page: { token: 'abc' } }), 'abc');
  assert.equal(expr.render(tasks.def.paginate.token, { response: { nextPageToken: 'n2' } }), 'n2');
  assert.equal(tasks.def.incremental.cursor, 'updated_date');
  assert.equal(tasks.def.incremental.sorted, true);
  const timelogs = streams.find((s) => s.name === 'timelogs');
  assert.equal(expr.render(timelogs.def.request.query.updatedDate, { start: '2025-01-01' }), '{"start":"2025-01-01T00:00:00Z"}');
  assert.equal(timelogs.def.incremental.sorted, undefined, 'time logs come in no documented order');
  for (const name of ['folders', 'projects']) {
    const f = streams.find((s) => s.name === name);
    assert.equal(f.def.request.query.project, name === 'projects', 'a project filter puts /folders in its paged mode');
    assert.equal(f.def.request.query.pageSize, 1000);
    assert.equal(f.def.incremental, undefined);
  }
});

test('comments: windows of at most 7 days from the cursor or start date, else the last 7 days', async () => {
  const comments = (await source().streams(config)).find((s) => s.name === 'comments');
  const q = comments.def.request.query;
  assert.equal(expr.render(q.createdDate, { slice: { start: '2025-01-01T00:00:00.000Z', end: '2025-01-08T00:00:00.000Z' } }), '{"start":"2025-01-01T00:00:00Z","end":"2025-01-08T00:00:00Z"}');
  assert.equal(expr.render(comments.def.slices.from, { start: null, now: '2026-12-23T10:00:00.000Z' }), '2026-12-16T10:00:00.000Z');
  assert.equal(expr.render(comments.def.slices.from, { start: '2025-01-01', now: '2026-12-23T10:00:00.000Z' }), '2025-01-01');
  assert.equal(expr.render(comments.def.slices.step, { vars: varsOf(config) }), '7d');
  assert.equal(expr.render(comments.def.slices.step, { vars: varsOf({ ...config, comment_window_days: 2 }) }), '2d');
  assert.equal(varsOf({}).window, 7);
  assert.deepEqual([q.plainText, q.limit], [true, 1000]);
});

test('a comment window with 1,000 comments (Wrike\'s most) stops the sync instead of losing comments', async () => {
  assert.equal(hooks.commentWindow(999, '2025-01-01T00:00:00.000Z', '2025-01-08T00:00:00.000Z'), true);
  assert.equal(hooks.commentWindow(0, null, null), true);
  assert.throws(() => hooks.commentWindow(1000, '2025-01-01T00:00:00.000Z', '2025-01-08T00:00:00.000Z'), /answered 1000 comments.*2025-01-01 to 2025-01-08.*Lower "Days per comment request"/);
  const comments = (await source().streams(config)).find((s) => s.name === 'comments');
  const body = { kind: 'comments', data: Array.from({ length: 1000 }, (_, k) => ({ id: `C${k}` })) };
  assert.throws(() => selectRecords(body, comments.def.records, { slice: { start: '2025-01-01', end: '2025-01-08' } }, hooks, hooks), /answered 1000 comments/);
  assert.equal(selectRecords({ data: body.data.slice(0, 3) }, comments.def.records, { slice: {} }, hooks, hooks).length, 3);
});

test('rows: nested dates, project fields, custom statuses of each workflow', async () => {
  const streams = await source().streams(config);
  const tasks = streams.find((s) => s.name === 'tasks');
  const row = tasks.toRow({ id: 'T1', title: 'A', status: 'Active', dates: { type: 'Planned', start: '2025-03-03T09:00:00', due: '2025-03-04T17:00:00', duration: 960 }, responsibleIds: ['KUAA0001'], updatedDate: '2025-01-02T03:04:05Z', extra: 1 }, {});
  assert.deepEqual([row.id, row.dates_type, row.start_date, row.duration_minutes, row.responsible_ids, row.updated_date], ['T1', 'Planned', '2025-03-03T09:00:00', 960, ['KUAA0001'], '2025-01-02T03:04:05.000Z']);
  assert.equal('extra' in row, false);
  const projects = streams.find((s) => s.name === 'projects');
  const p = projects.toRow({ id: 'F1', title: 'P', project: { status: 'Green', ownerIds: ['U1'], startDate: '2025-02-01', finance: { budget: 5, currency: 'EUR' } } }, {});
  assert.deepEqual([p.project_status, p.project_owner_ids, p.project_start_date, p.project_budget, p.project_currency], ['Green', ['U1'], '2025-02-01', 5, 'EUR']);
  assert.ok(!('project_status' in streams.find((s) => s.name === 'folders').toRow({ id: 'F2' }, {})));
  const statuses = streams.find((s) => s.name === 'custom_statuses');
  const found = selectRecords({ data: [{ id: 'W1', customStatuses: [{ id: 'S1', name: 'Active', group: 'Active' }, { id: 'S2', name: 'Done', group: 'Completed' }] }] }, statuses.def.records, {}, {}, {});
  const rows = found.map(({ record, parent }) => statuses.toRow(record, { parent }));
  assert.deepEqual(rows.map((r) => [r.id, r.workflow_id, r.group]), [['S1', 'W1', 'Active'], ['S2', 'W1', 'Completed']]);
  const contacts = streams.find((s) => s.name === 'contacts');
  const c = contacts.toRow({ id: 'U1', firstName: 'A', profiles: [{ role: 'Collaborator', admin: false, active: true }] }, {});
  assert.deepEqual([c.role, c.admin, c.active, c.me], ['Collaborator', false, true, false]);
});

test('Test source: the right data center, the wrong one, a refused token and bad settings', async () => {
  await withApi(async (api, server) => {
    const ok = await source().check({ access_token: api.token, host: 'app-eu.wrike.com' });
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, 'Signed in to Wrike (app-eu.wrike.com) as Person0 Tester0 (person0@example.com).');
    assert.equal(server.requests[0].path, '/api/v4/contacts');
    assert.equal(server.requests[0].query.get('me'), 'true');
    assert.equal(server.requests[0].headers.authorization, `Bearer ${api.token}`);
    const wrongCenter = await source().check({ access_token: api.token });
    assert.equal(wrongCenter.connectionStatus.status, 'FAILED');
    assert.match(wrongCenter.connectionStatus.message, /Wrike refused the token \(Access token is unknown or invalid\)\. A token works only on the host/);
    const refused = await source().check({ access_token: 'nope', host: 'app-eu.wrike.com' });
    assert.equal(refused.connectionStatus.status, 'FAILED');
    const badHost = await source().check({ access_token: 'x', host: 'example.com' });
    assert.match(badHost.connectionStatus.message, /The Wrike host is the start of your Wrike address/);
    const noToken = await source().check({ access_token: ' ' });
    assert.match(noToken.connectionStatus.message, /Paste a Wrike permanent access token/);
    const badWindow = await source().check({ access_token: 'x', comment_window_days: 10 });
    assert.match(badWindow.connectionStatus.message, /from 1 to 7/);
  });
});

test('the recorded API answers like Wrike: time format, paging tokens tied to their request, 7-day comment ranges', () => {
  const api = createWrikeApi();
  const req = (p, q = {}) => ({ method: 'GET', path: `/api/v4${p}`, query: new URLSearchParams(q), headers: { authorization: `Bearer ${api.token}` } });
  assert.equal(api.handler(req('/tasks', { updatedDate: '{"start":"2025-01-01T00:00:00.000Z"}' })).status, 400, 'milliseconds are refused');
  const first = api.handler(req('/tasks', { pageSize: '1000', subTasks: 'true' })).json;
  assert.equal(first.data.length, 1000);
  assert.equal(first.responseSize, 2300);
  assert.equal(api.handler(req('/tasks', { nextPageToken: first.nextPageToken })).status, 400, 'a token without its filters is refused');
  assert.equal(api.handler(req('/tasks', { nextPageToken: first.nextPageToken, subTasks: 'true' })).status, 429, 'the fourth request is rate limited');
  assert.equal(api.handler(req('/tasks', { nextPageToken: first.nextPageToken, subTasks: 'true' })).json.data.length, 1000);
  assert.equal(api.handler(req('/tasks', { pageSize: '1001' })).status, 400);
  assert.equal(api.handler(req('/tasks', {})).json.data.length, 2200, 'subtasks only with subTasks=true');
  assert.equal(api.handler(req('/comments', { createdDate: '{"start":"2025-01-01T00:00:00Z","end":"2025-01-09T00:00:00Z"}' })).status, 400);
  assert.equal(api.handler(req('/spaces')).json.data.length, 2, 'archived spaces only with withArchived');
  assert.equal(api.handler(req('/folders')).json.kind, 'folderTree');
  assert.equal(api.handler({ ...req('/tasks'), headers: {} }).status, 401);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-wrike'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-wrike', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['tasks', 'timelogs', 'comments']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
