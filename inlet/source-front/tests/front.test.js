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
const config = { api_token: 'recorded-front-token' };
const stream = (name) => definition.streams.find((s) => s.name === name);

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition), []);
});

test('rows: seconds with decimals become timestamps, nested objects become ids', async () => {
  const streams = await source().streams(config);
  const conversations = streams.find((s) => s.name === 'conversations');
  const row = conversations.toRow({ id: 'cnv_1', subject: 'Hi', assignee: { id: 'tea_6r55a', email: 'a@example.com' }, recipient: { handle: 'c@example.com', role: 'from' }, tags: [{ id: 'tag_1', name: 'vip' }], created_at: 1701292649.333, updated_at: 1701292650, waiting_since: null }, conversations.scope({}));
  assert.deepEqual([row.assignee_id, row.recipient_handle, row.tag_ids, row.created_at, row.updated_at, row.waiting_since], ['tea_6r55a', 'c@example.com', ['tag_1'], '2023-11-29T21:17:29.333Z', '2023-11-29T21:17:30.000Z', null]);
  const events = streams.find((s) => s.name === 'events');
  const e = events.toRow({ id: 'evt_1', type: 'tag', emitted_at: 1453770984.123, source: { _meta: { type: 'teammate' }, data: { id: 'tea_1' } }, target: { _meta: { type: 'tag' }, data: { id: 'tag_2' } }, conversation: { id: 'cnv_3' } }, events.scope({}));
  assert.deepEqual([e.source_type, e.source_id, e.target_type, e.target_id, e.conversation_id], ['teammate', 'tea_1', 'tag', 'tag_2', 'cnv_3']);
});

test('conversations stop at the first page older than the start', () => {
  const stop = (start, last) => expr.truthy(expr.render(stream('conversations').paginate.stop, { start, response: { _results: [{ updated_at: last }] } }));
  assert.equal(stop('2025-03-01T00:00:00.000Z', Date.parse('2025-02-28T23:59:59Z') / 1000), true);
  assert.equal(stop('2025-03-01T00:00:00.000Z', Date.parse('2025-03-01T00:00:00Z') / 1000 + 0.5), false);
  assert.equal(stop(null, 1), false);
});

test('messages are read only for conversations changed since the start (parent rows carry ISO times)', () => {
  const keep = (start, updated) => expr.truthy(expr.render(stream('messages').slices.where, { start, record: { updated_at: updated, created_at: '2020-01-01T00:00:00.000Z' } }));
  assert.equal(keep('2025-03-01T00:00:00.000Z', '2025-03-02T00:00:00.000Z'), true);
  assert.equal(keep('2025-03-01T00:00:00.000Z', '2025-02-01T00:00:00.000Z'), false);
  assert.equal(keep(null, '2020-01-01T00:00:00.000Z'), true);
});

test('contacts and events send the start as whole seconds, and nothing without one', () => {
  const q = (name, key, start) => expr.render(stream(name).request.query[key], { start });
  assert.equal(q('contacts', 'q[updated_after]', '2025-01-01T00:00:00.500Z'), Date.parse('2025-01-01T00:00:00Z') / 1000);
  assert.equal(q('events', 'q[after]', '2025-01-01'), Date.parse('2025-01-01T00:00:00Z') / 1000);
  assert.equal(q('events', 'q[after]', null), null);
  assert.equal(stream('events').request.query.limit, 15);
});

test('sign-in: a bearer API token, which is a secret', () => {
  assert.equal(definition.requester.auth.type, 'bearer');
  assert.match(definition.requester.auth.token, /config\.api_token/);
  assert.equal(definition.spec.properties.api_token.secret, true);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  const catalog = await coreApi.invoke('inlet:discover', 'source-front', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), ['conversations', 'messages', 'contacts', 'accounts', 'events', 'inboxes', 'teammates', 'teams', 'tags']);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['conversations', 'messages', 'contacts', 'events']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
