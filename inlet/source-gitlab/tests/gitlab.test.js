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
const { createGitlabApi } = require('./recorded/gitlabApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { access_token: 't' };

// The connector's vars for a config, worked out in order as the engine does.
const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {} };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition), []);
});

test('groups and projects become the requests that list projects; none means my projects', async () => {
  assert.deepEqual(varsOf({}).project_sources, ['/projects']);
  assert.deepEqual(varsOf({}).group_sources, ['/groups']);
  const v = varsOf({ groups: 'rosetta, rosetta/data', projects: 'other-team/infra,42,' });
  assert.deepEqual(v.project_sources, ['/groups/rosetta/projects', '/groups/rosetta%2Fdata/projects', '/projects/other-team%2Finfra', '/projects/42']);
  assert.deepEqual(v.group_sources, ['/groups/rosetta', '/groups/rosetta%2Fdata', '/groups/rosetta/descendant_groups', '/groups/rosetta%2Fdata/descendant_groups']);
  assert.equal(varsOf({}).gitlab, 'https://gitlab.com');
  assert.equal(varsOf({ gitlab_url: 'https://git.example.com/gitlab/api/v4/' }).gitlab, 'https://git.example.com/gitlab');
  const status = await source().check({ ...config, gitlab_url: 'http://git.example.com' });
  assert.equal(status.connectionStatus.status, 'FAILED');
  assert.match(status.connectionStatus.message, /https only/);
});

test('rows: user names and labels as JSON lists, nested fields flattened, commit keys with the project', async () => {
  const streams = await source().streams(config);
  const issues = streams.find((s) => s.name === 'issues');
  const row = issues.toRow({ id: 5, iid: 3, project_id: 7, author: { id: 9, username: 'dev9' }, assignees: [{ username: 'a' }, { username: 'b' }], labels: ['bug'], milestone: { id: 1, title: 'v1' }, time_stats: { time_estimate: 3600 }, references: { full: 'g/p#3' }, due_date: '2025-12-31', updated_at: '2025-02-01T10:00:00.000Z', extra: 1 }, {});
  assert.deepEqual([row.author_username, row.assignees, row.labels, row.milestone_title, row.time_estimate, row.reference, row.due_date, row.updated_at], ['dev9', ['a', 'b'], ['bug'], 'v1', 3600, 'g/p#3', '2025-12-31', '2025-02-01T10:00:00.000Z']);
  assert.equal('extra' in row, false);
  const commits = streams.find((s) => s.name === 'commits');
  assert.deepEqual(commits.primaryKey, ['project_id', 'id']);
  assert.equal(commits.toRow({ id: 'abc' }, { slice: { parent: { id: 7 } } }).project_id, 7);
  assert.deepEqual(streams.find((s) => s.name === 'releases').primaryKey, ['project_id', 'tag_name']);
});

test('sign-in: the token goes in PRIVATE-TOKEN and is a secret', () => {
  assert.deepEqual([definition.requester.auth.type, definition.requester.auth.name], ['header', 'PRIVATE-TOKEN']);
  assert.equal(definition.spec.properties.access_token.secret, true);
  assert.equal(definition.spec.properties.gitlab_url.default, 'https://gitlab.com');
});

test('with no groups or projects, the projects you are a member of are read', async () => {
  const api = createGitlabApi();
  const server = await startApi(api.handler);
  redirect({ 'https://gitlab.com': server });
  try {
    const projects = (await source().streams({ access_token: api.token })).find((s) => s.name === 'projects');
    const rows = [];
    for await (const slice of projects.streamSlices({ syncMode: 'full_refresh' })) {
      for await (const row of projects.readRecords({ syncMode: 'full_refresh', streamSlice: slice })) rows.push(row);
    }
    assert.deepEqual(rows.map((r) => r.id), [101, 102, 103, 201, 301]);
    assert.equal(server.requests[0].query.get('membership'), 'true');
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
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-gitlab'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-gitlab', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), definition.streams.map((s) => s.name));
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['issues', 'merge_requests', 'pipelines', 'commits']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
