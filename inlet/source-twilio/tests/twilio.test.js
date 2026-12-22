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

test('rows: RFC 2822 dates become UTC, prices numbers', async () => {
  const source = loadConfigSource(path.join(__dirname, '..', 'connector.json'));
  const messages = (await source.streams({ account_sid: 'AC00000000000000000000000000000001', secret: 's' })).find((s) => s.name === 'messages');
  const row = messages.toRow({ sid: 'SM1', date_sent: 'Wed, 01 Jan 2025 10:00:00 +0200', price: '-0.00790', num_segments: '2' }, {});
  assert.equal(row.date_sent, '2025-01-01T08:00:00.000Z');
  assert.equal(Number(row.price), -0.0079);
  assert.equal(Number(row.num_segments), 2);
});

test('sign-in: the API key SID when there is one, else the Account SID', () => {
  assert.equal(definition.requester.auth.type, 'basic');
  assert.match(definition.requester.auth.username, /api_key_sid.*account_sid/);
  assert.equal(definition.spec.properties.secret.secret, true);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  const catalog = await coreApi.invoke('inlet:discover', 'source-twilio', { account_sid: 'AC00000000000000000000000000000001', secret: 's' });
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['messages', 'calls', 'recordings', 'usage_records']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
