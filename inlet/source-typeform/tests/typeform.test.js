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

test('rows: a response takes its form, score and metadata; a form its workspace', async () => {
  const source = loadConfigSource(path.join(__dirname, '..', 'connector.json'));
  const streams = await source.streams({ access_token: 't' });
  const row = streams.find((s) => s.name === 'responses').toRow({ token: 'tok', submitted_at: '2025-01-01T00:00:00Z', calculated: { score: 7 }, metadata: { platform: 'mobile' }, answers: [] }, { slice: { parent: { id: 'F1' } } });
  assert.deepEqual([row.response_id, row.form_id, row.score, row.platform, row.submitted_at], ['tok', 'F1', 7, 'mobile', '2025-01-01T00:00:00.000Z']);
  const form = streams.find((s) => s.name === 'forms').toRow({ id: 'F1', workspace: { href: 'https://api.typeform.com/workspaces/Wk2' } }, {});
  assert.equal(form.workspace_id, 'Wk2');
});

test('the data center picks the address', async () => {
  assert.deepEqual(definition.spec.properties.api_host.enum, ['api.typeform.com', 'api.eu.typeform.com', 'api.typeform.eu']);
  assert.match(definition.requester.base, /config\.api_host/);
  assert.equal(definition.spec.properties.access_token.secret, true);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  const catalog = await coreApi.invoke('inlet:discover', 'source-typeform', { access_token: 't' });
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['responses']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
