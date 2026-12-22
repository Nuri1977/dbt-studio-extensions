'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { fakeApi } = require('../../core/tests/support/studio');
const core = require('../../core/main');
const { validateDefinition, loadConfigSource } = require('../../core/lib/declarative');
const connector = require('../main');
const hooks = require('../hooks');
const definition = require('../connector.json');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
});

test('the search body leaves out the cursor on the first page', () => {
  assert.equal('start_cursor' in hooks.searchBody('page', null), false);
  assert.equal(hooks.searchBody('data_source', 'abc').start_cursor, 'abc');
  assert.equal(hooks.searchBody('page').filter.value, 'page');
});

test('rows: the title from whichever property is the title, the parent id of any kind', async () => {
  const pages = (await source().streams({ access_token: 't' })).find((s) => s.name === 'pages');
  const row = pages.toRow({ id: 'p1', parent: { type: 'page_id', page_id: 'p0' }, properties: { Task: { type: 'title', title: [{ plain_text: 'Write ' }, { plain_text: 'docs' }] } }, last_edited_time: '2025-03-01T10:00:00.000Z' }, {});
  assert.deepEqual([row.title, row.parent_type, row.parent_id, row.last_edited_time], ['Write docs', 'page_id', 'p0', '2025-03-01T10:00:00.000Z']);
  assert.equal(hooks.pageTitle(null), null);
  assert.equal(hooks.plainText(undefined), null);
});

test('spec: the secret is hidden; the version is pinned to one that returns all properties', () => {
  assert.equal(definition.spec.properties.access_token.secret, true);
  assert.equal(definition.spec.properties.api_version.default, '2026-03-11');
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  const catalog = await coreApi.invoke('inlet:discover', 'source-notion', { access_token: 't' });
  assert.deepEqual(catalog.streams.map((s) => s.name), ['users', 'pages', 'data_sources']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
