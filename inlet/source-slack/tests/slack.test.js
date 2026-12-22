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

test('rows: a message takes its channel, its time from ts, and file ids', async () => {
  const source = loadConfigSource(path.join(__dirname, '..', 'connector.json'));
  const messages = (await source.streams({ bot_token: 't' })).find((s) => s.name === 'messages');
  const row = messages.toRow({ ts: '1735689600.000100', text: 'hi', edited: { ts: '1735689700.000000' }, files: [{ id: 'F1' }] }, { slice: { parent: { id: 'C1' } } });
  assert.deepEqual([row.channel_id, row.ts, row.sent_at, row.edited_at, row.files], ['C1', '1735689600.000100', '2025-01-01T00:00:00.000Z', '2025-01-01T00:01:40.000Z', ['F1']]);
  const members = (await source.streams({ bot_token: 't' })).find((s) => s.name === 'channel_members');
  assert.deepEqual(members.toRow('U1', { slice: { parent: { id: 'C1' } } }), { channel_id: 'C1', user_id: 'U1' });
});

test('slackOk turns ok: false into an error, and a refused token into a settings problem', () => {
  assert.deepEqual(hooks.slackOk({ ok: true, members: [1] }), { ok: true, members: [1] });
  assert.throws(() => hooks.slackOk({ ok: false, error: 'missing_scope', needed: 'channels:history' }), (e) => /channels:history/.test(e.message) && e.failureType === 'config_error');
  assert.throws(() => hooks.slackOk({ ok: false, error: 'internal_error' }), (e) => !e.failureType);
});

test('spec: the token is a secret', () => {
  assert.equal(definition.spec.properties.bot_token.secret, true);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  const catalog = await coreApi.invoke('inlet:discover', 'source-slack', { bot_token: 't' });
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['messages']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
