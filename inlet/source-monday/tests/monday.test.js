'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { fakeApi } = require('../../core/tests/support/studio');
const core = require('../../core/main');
const { validateDefinition, loadConfigSource } = require('../../core/lib/declarative');
const hooks = require('../hooks');
const connector = require('../main');
const definition = require('../connector.json');

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
});

test('rows: an item takes its board and group, a column its settings as JSON', async () => {
  const source = loadConfigSource(path.join(__dirname, '..', 'connector.json'));
  const streams = await source.streams({ api_token: 't' });
  const row = streams.find((s) => s.name === 'items').toRow({ id: '1', name: 'x', group: { id: 'g', title: 'Planned' }, column_values: [{ id: 'status', text: 'Done' }], updated_at: '2025-01-01T00:00:00Z' }, { slice: { parent: { id: 'b1' } } });
  assert.deepEqual([row.board_id, row.group_id, row.group_title, row.column_values[0].text, row.updated_at], ['b1', 'g', 'Planned', 'Done', '2025-01-01T00:00:00.000Z']);
  const col = streams.find((s) => s.name === 'columns').toRow({ id: 'status', settings_str: '{"labels":{"1":"Done"}}' }, { parent: { id: 'b1' } });
  assert.deepEqual([col.board_id, col.settings], ['b1', { labels: { 1: 'Done' } }]);
});

test('mondayData turns an errors list into an error; mondayItems reads both paging answers', () => {
  assert.throws(() => hooks.mondayData({ data: null, errors: [{ message: 'User unauthorized to perform action', extensions: { code: 'UserUnauthorizedException' } }] }), (e) => /UserUnauthorizedException/.test(e.message) && e.failureType === 'config_error');
  assert.deepEqual(hooks.mondayItems({ data: { boards: [{ items_page: { cursor: 'c', items: [{ id: 1 }] } }] } }), [{ id: 1 }]);
  assert.deepEqual(hooks.mondayItems({ data: { next_items_page: { cursor: null, items: [{ id: 2 }] } } }), [{ id: 2 }]);
  assert.deepEqual(hooks.mondayItems({ data: { boards: [] } }), []);
});

test('every request names the API version, and the token is a secret', () => {
  assert.match(definition.requester.headers['API-Version'], /^\d{4}-\d{2}$/);
  assert.equal(definition.spec.properties.api_token.secret, true);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  const catalog = await coreApi.invoke('inlet:discover', 'source-monday', { api_token: 't' });
  assert.deepEqual(catalog.streams.map((s) => s.name), ['workspaces', 'users', 'boards', 'columns', 'groups', 'items', 'updates']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
