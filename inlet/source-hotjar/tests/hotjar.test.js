'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { fakeApi } = require('../../core/tests/support/studio');
const { startApi, redirect } = require('../../core/tests/support/apiServer');
const core = require('../../core/main');
const { validateDefinition, loadConfigSource } = require('../../core/lib/declarative');
const expr = require('../../core/lib/expr');
const connector = require('../main');
const definition = require('../connector.json');
const { createHotjarApi, ORIGIN } = require('./recorded/hotjarApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { client_id: 'i', client_secret: 's', site_id: '1', start_date: '2025-01-01' };

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition), []);
});

test('sign-in: client credentials at Hotjar\'s token endpoint; the site ID a number', () => {
  assert.deepEqual(definition.requester.auth, { type: 'client_credentials', tokenUrl: 'https://api.hotjar.io/v1/oauth/token', clientId: '{{ vars.client_id }}', clientSecret: '{{ vars.client_secret }}' });
  assert.equal(definition.spec.properties.client_secret.secret, true);
  const site = (v) => expr.render(definition.vars.site_id, { config: { site_id: v } });
  assert.deepEqual([site(' 123 '), site('12a'), site('')], ['123', null, null]);
});

test('streams: responses per survey, incremental on created_time', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), ['surveys', 'survey_responses']);
  const r = streams[1].def;
  assert.deepEqual(r.slices, { type: 'parent', stream: 'surveys' });
  assert.deepEqual(r.incremental, { cursor: 'created_time', start: '{{ config.start_date or null }}' });
  const row = streams[1].toRow({ id: 'x', created_time: '2025-01-01T00:00:00Z', answers: [{ question_id: 'q', answer: '5' }] }, { slice: { parent: { id: 9 } } });
  assert.deepEqual([row.survey_id, row.answers], [9, [{ question_id: 'q', answer: '5' }]]);
  const where = (start, t) => expr.truthy(expr.render(r.records.where, { start, record: { created_time: t } }));
  assert.equal(where('2025-01-01', '2024-12-31T23:00:00Z'), false);
  assert.equal(where(null, '2020-01-01T00:00:00Z'), true);
});

test('Test source: signed in, refused client, unknown site and missing settings', async () => {
  const api = createHotjarApi();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server });
  try {
    const cfg = { client_id: api.clientId, client_secret: api.clientSecret, site_id: String(api.siteId) };
    assert.equal((await source().check(cfg)).connectionStatus.message, `Signed in to Hotjar; site ${api.siteId} can be read.`);
    assert.equal(server.requests[0].body.grant_type, 'client_credentials');
    assert.equal((await source().check({ ...cfg, client_secret: 'nope' })).connectionStatus.status, 'FAILED');
    assert.match((await source().check({ ...cfg, site_id: '1' })).connectionStatus.message, /Hotjar has no site 1/);
    assert.match((await source().check({ ...cfg, site_id: 'abc' })).connectionStatus.message, /Fill in the Hotjar site ID/);
    assert.match((await source().check({ site_id: '1' })).connectionStatus.message, /Paste the client ID and client secret/);
  } finally {
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
});

test('the recorded API answers like Hotjar: token first, 100 at most, next_cursor', () => {
  const api = createHotjarApi();
  const tok = api.handler({ method: 'POST', path: '/v1/oauth/token', query: new URLSearchParams(), headers: {}, body: { grant_type: 'client_credentials', client_id: api.clientId, client_secret: api.clientSecret } }).json;
  assert.equal(tok.token_type, 'Bearer');
  const req = (p, q = {}) => ({ method: 'GET', path: p, query: new URLSearchParams(q), headers: { authorization: `Bearer ${tok.access_token}` } });
  const page = api.handler(req(`/v1/sites/${api.siteId}/surveys/880005/responses`)).json;
  assert.deepEqual([page.results.length, page.next_cursor], [100, '100']);
  assert.ok(page.results[0].created_time > page.results[1].created_time, 'newest first');
  assert.equal(api.handler(req(`/v1/sites/${api.siteId}/surveys`, { limit: '101' })).status, 400);
  assert.equal(api.handler(req('/v1/sites/1/surveys')).status, 404);
  assert.equal(api.handler(req(`/v1/sites/${api.siteId}/surveys`)).status, 429, 'the fourth request is rate limited');
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  const catalog = await coreApi.invoke('inlet:discover', 'source-hotjar', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), ['surveys', 'survey_responses']);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['survey_responses']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
