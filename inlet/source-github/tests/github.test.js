'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { fakeApi } = require('../../core/tests/support/studio');
const core = require('../../core/main');
const { validateDefinition, loadConfigSource } = require('../../core/lib/declarative');
const expr = require('../../core/lib/expr');
const connector = require('../main');
const definition = require('../connector.json');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { access_token: 't', repositories: 'rosetta/studio' };

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition), []);
});

test('repositories are read from names and links, and a bad name is a settings problem', async () => {
  const repos = (v) => expr.render(definition.vars.repos, { config: { repositories: v } });
  assert.deepEqual(repos('rosetta/studio, https://github.com/rosetta/docs.git,'), ['rosetta/studio', 'rosetta/docs']);
  const status = await source().check({ ...config, repositories: 'just-a-name' });
  assert.equal(status.connectionStatus.status, 'FAILED');
  assert.match(status.connectionStatus.message, /owner\/name/);
});

test('rows: label and assignee names as JSON lists, nested fields flattened, times as ISO', async () => {
  const streams = await source().streams(config);
  const issues = streams.find((s) => s.name === 'issues');
  const row = issues.toRow({ id: 5, number: 3, user: { login: 'dev1', id: 9 }, labels: [{ name: 'bug' }], assignees: [{ login: 'a' }, { login: 'b' }], milestone: { title: 'v2' }, updated_at: '2025-02-01T10:00:00Z', extra: 1 }, { slice: { value: 'rosetta/studio' } });
  assert.deepEqual([row.repository, row.user_login, row.labels, row.assignees, row.milestone, row.updated_at], ['rosetta/studio', 'dev1', ['bug'], ['a', 'b'], 'v2', '2025-02-01T10:00:00.000Z']);
  assert.equal('extra' in row, false);
  const comments = streams.find((s) => s.name === 'issue_comments');
  assert.equal(comments.toRow({ id: 1, issue_url: 'https://api.github.com/repos/a/b/issues/42' }, {}).issue_number, 42);
  const commits = streams.find((s) => s.name === 'commits');
  assert.deepEqual(commits.primaryKey, ['repository', 'sha']);
  assert.equal(commits.getJsonSchema().properties.committed_at['x-inlet-type'], 'timestamp_with_timezone');
});

test('spec: the token is a secret; the API version is pinned', () => {
  assert.equal(definition.spec.properties.access_token.secret, true);
  assert.equal(definition.spec.properties.api_version.default, '2026-03-10');
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-github'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-github', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), definition.streams.map((s) => s.name));
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['issues', 'pull_requests', 'issue_comments', 'commits']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
