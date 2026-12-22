'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { fakeApi } = require('../../core/tests/support/studio');
const core = require('../../core/main');
const { validateDefinition, loadConfigSource } = require('../../core/lib/declarative');
const connector = require('../main');
const definition = require('../connector.json');

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition), []);
});

test('rows: a task reads its times from Unix milliseconds in text, and its list, assignees and tags', async () => {
  const source = loadConfigSource(path.join(__dirname, '..', 'connector.json'));
  const tasks = (await source.streams({ api_token: 't' })).find((s) => s.name === 'tasks');
  const row = tasks.toRow({ id: 'abc', name: 'x', status: { status: 'to do', type: 'open' }, list: { id: 'l1' }, assignees: [{ id: 7 }], tags: [{ name: 'bug' }], date_updated: '1735689600000' }, { slice: { parent: { id: 'w1' } } });
  assert.deepEqual([row.workspace_id, row.status, row.status_type, row.list_id, row.assignee_ids, row.tags, row.date_updated], ['w1', 'to do', 'open', 'l1', [7], ['bug'], '2025-01-01T00:00:00.000Z']);
});

test('a member row takes the workspace it was found in', async () => {
  const source = loadConfigSource(path.join(__dirname, '..', 'connector.json'));
  const members = (await source.streams({ api_token: 't' })).find((s) => s.name === 'members');
  const row = members.toRow({ user: { id: 5, username: 'Ana', role: 3 } }, { parent: { id: 'w1' } });
  assert.deepEqual([row.workspace_id, String(row.user_id), row.username, row.role], ['w1', '5', 'Ana', 3]);
});

test('spec: the token is a secret', () => {
  assert.equal(definition.spec.properties.api_token.secret, true);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  const catalog = await coreApi.invoke('inlet:discover', 'source-clickup', { api_token: 't' });
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['tasks']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
