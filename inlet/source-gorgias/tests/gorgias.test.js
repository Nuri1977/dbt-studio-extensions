'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { fakeApi } = require('../../core/tests/support/studio');
const core = require('../../core/main');
const { validateDefinition, loadConfigSource } = require('../../core/lib/declarative');
const expr = require('../../core/lib/expr');
const connector = require('../main');
const hooks = require('../hooks');
const definition = require('../connector.json');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { domain: 'rosetta', email: 'ana@rosetta.example', api_key: 'recorded-gorgias-key' };

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
});

test('the domain is read from a name, a domain or a link', async () => {
  const d = (v) => expr.render(definition.vars.domain, { config: { domain: v } });
  assert.equal(d('rosetta'), 'rosetta');
  assert.equal(d('https://Rosetta.gorgias.com/app/tickets/12'), 'rosetta');
  assert.equal(d('help.example.com'), null);
  const status = await source().check({ ...config, domain: 'help.example.com' });
  assert.equal(status.connectionStatus.status, 'FAILED');
  assert.match(status.connectionStatus.message, /first part of your Gorgias address/);
});

test('utc: Gorgias times without a zone are UTC', () => {
  assert.equal(hooks.utc('2019-07-05T14:42:00.384938'), '2019-07-05T14:42:00.384Z');
  assert.equal(hooks.utc('2019-07-05T14:42:00'), '2019-07-05T14:42:00Z');
  assert.equal(hooks.utc('2018-12-04T03:29:37-08:00'), '2018-12-04T03:29:37-08:00');
  assert.equal(hooks.utc(null), null);
  assert.equal(hooks.utc(''), null);
});

test('rows: times as UTC, the customer and assignee as ids, tags as names', async () => {
  const tickets = (await source().streams(config)).find((s) => s.name === 'tickets');
  const row = tickets.toRow({ id: 7, subject: 'Refund?', customer: { id: 3924, email: 'c@example.com' }, assignee_user: null, tags: [{ name: 'urgent', decoration: { color: '#F58D86' } }], updated_datetime: '2020-01-27T10:42:21.932637', satisfaction_survey: { score: 4 } }, tickets.scope({}));
  assert.deepEqual([row.customer_id, row.customer_email, row.assignee_user_id, row.tags, row.updated_datetime, row.satisfaction_score], [3924, 'c@example.com', null, ['urgent'], '2020-01-27T10:42:21.932Z', 4]);
});

test('incremental lists stop at the first page older than the start', () => {
  const tpl = definition.templates.changed;
  const stop = (start, last) => expr.truthy(expr.render(tpl.paginate.stop, { start, response: { data: [{ updated_datetime: last }] } }, hooks));
  assert.equal(stop('2025-03-01T00:00:00.000Z', '2025-02-28T23:59:59.000000'), true);
  assert.equal(stop('2025-03-01T00:00:00.000Z', '2025-03-01T00:00:00.000000'), false);
  assert.equal(stop(null, '2020-01-01T00:00:00.000000'), false);
});

test('sign-in: basic auth with the email and the API key, which is a secret', () => {
  assert.equal(definition.requester.auth.type, 'basic');
  assert.match(definition.requester.auth.username, /config\.email/);
  assert.match(definition.requester.auth.password, /config\.api_key/);
  assert.equal(definition.spec.properties.api_key.secret, true);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  const catalog = await coreApi.invoke('inlet:discover', 'source-gorgias', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), ['tickets', 'messages', 'customers', 'satisfaction_surveys', 'events', 'users', 'teams', 'tags', 'views', 'integrations']);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['tickets', 'messages', 'customers', 'events']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
