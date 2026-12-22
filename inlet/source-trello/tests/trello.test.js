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

test('rows: an action takes its board, card and list from data', async () => {
  const source = loadConfigSource(path.join(__dirname, '..', 'connector.json'));
  const actions = (await source.streams({ api_key: 'k', token: 't' })).find((s) => s.name === 'actions');
  const row = actions.toRow({ id: 'a1', type: 'commentCard', date: '2025-01-01T00:00:00.000Z', data: { card: { id: 'c1' }, list: { id: 'l1' }, text: 'hi' } }, { slice: { parent: { id: 'b1' } } });
  assert.deepEqual([row.board_id, row.card_id, row.list_id, row.text, row.date], ['b1', 'c1', 'l1', 'hi', '2025-01-01T00:00:00.000Z']);
});

test('sign-in: the key and token go in the OAuth header, not the address', () => {
  assert.equal(definition.requester.auth.type, 'header');
  assert.match(definition.requester.auth.value, /oauth_consumer_key=.*oauth_token=/);
  assert.equal(definition.spec.properties.token.secret, true);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  const catalog = await coreApi.invoke('inlet:discover', 'source-trello', { api_key: 'k', token: 't' });
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['actions']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
