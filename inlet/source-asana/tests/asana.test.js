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

test('rows: a task takes its project, first section, tag names and assignee', async () => {
  const source = loadConfigSource(path.join(__dirname, '..', 'connector.json'));
  const tasks = (await source.streams({ access_token: 't' })).find((s) => s.name === 'tasks');
  const row = tasks.toRow({ gid: '1', name: 'x', assignee: { gid: '9', name: 'Ana' }, memberships: [{ section: { name: 'Doing' } }], tags: [{ name: 'Bug' }], due_on: '2025-02-01', modified_at: '2025-01-01T00:00:00.000Z' }, { slice: { parent: { gid: 'p1' } } });
  assert.deepEqual([row.project_gid, row.section, row.tags, row.assignee_name, row.due_on, row.modified_at], ['p1', 'Doing', ['Bug'], 'Ana', '2025-02-01', '2025-01-01T00:00:00.000Z']);
  assert.equal(tasks.toRow({ gid: '2' }, { slice: { parent: { gid: 'p1' } } }).section, null);
});

test('every request asks for the fields it reads (Asana answers compact records otherwise)', () => {
  for (const s of definition.streams) assert.ok(s.request.query.opt_fields, s.name);
});

test('spec: the token is a secret', () => {
  assert.equal(definition.spec.properties.access_token.secret, true);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  const catalog = await coreApi.invoke('inlet:discover', 'source-asana', { access_token: 't' });
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['tasks']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
