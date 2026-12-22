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

test('rows: a day of stats takes its metrics; a bounce its time from Unix seconds', async () => {
  const source = loadConfigSource(path.join(__dirname, '..', 'connector.json'));
  const streams = await source.streams({ api_key: 'k' });
  const day = streams.find((s) => s.name === 'stats').toRow({ date: '2025-01-01', stats: [{ metrics: { delivered: 9, opens: 4 } }] }, {});
  assert.deepEqual([day.date, day.delivered, day.opens, day.clicks], ['2025-01-01', 9, 4, null]);
  const bounce = streams.find((s) => s.name === 'bounces').toRow({ created: 1735689600, email: 'a@example.com', reason: 'x', status: '5.1.1' }, {});
  assert.deepEqual([bounce.email, bounce.created], ['a@example.com', '2025-01-01T00:00:00.000Z']);
});

test('the region picks the address, and the key is a secret', () => {
  assert.match(definition.requester.base, /api\.eu\.sendgrid\.com/);
  assert.equal(definition.spec.properties.api_key.secret, true);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  const catalog = await coreApi.invoke('inlet:discover', 'source-sendgrid', { api_key: 'k' });
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['bounces', 'blocks', 'spam_reports', 'invalid_emails', 'global_unsubscribes', 'stats']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
