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
const config = { company_domain: 'rosetta', api_token: 't' };

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition), []);
});

test('the company domain is read from a name, a domain or a link', async () => {
  const d = (v) => expr.render(definition.vars.domain, { config: { company_domain: v } });
  assert.equal(d('rosetta'), 'rosetta');
  assert.equal(d('https://Rosetta.pipedrive.com/deals'), 'rosetta');
  assert.equal(d('crm.example.com'), null);
  const status = await source().check({ ...config, company_domain: 'crm.example.com' });
  assert.equal(status.connectionStatus.status, 'FAILED');
});

test('updated_since is sent without fractions of a second', () => {
  const q = definition.templates.changed.request.query.updated_since;
  assert.equal(expr.render(q, { start: '2025-03-01T10:00:00.000Z' }), '2025-03-01T10:00:00Z');
  assert.equal(expr.render(q, { start: '2025-03-01' }), '2025-03-01T00:00:00Z');
  assert.equal(expr.render(q, { start: null }), null);
});

test('rows: dates, times and custom fields', async () => {
  const deals = (await source().streams(config)).find((s) => s.name === 'deals');
  const row = deals.toRow({ id: 1, expected_close_date: '2025-02-06', update_time: '2025-01-01T10:00:00Z', custom_fields: { abc: 'x' } }, {});
  assert.deepEqual([row.expected_close_date, row.update_time, row.custom_fields], ['2025-02-06', '2025-01-01T10:00:00.000Z', { abc: 'x' }]);
});

test('spec: the token is a secret', () => {
  assert.equal(definition.spec.properties.api_token.secret, true);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  const catalog = await coreApi.invoke('inlet:discover', 'source-pipedrive', config);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['deals', 'persons', 'organizations', 'activities']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
