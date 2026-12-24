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
const { createLemlistApi, ORIGIN } = require('./recorded/lemlistApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { api_key: 'k', start_date: '2025-01-01' };
const STREAMS = ['campaigns', 'activities', 'unsubscribes'];

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition), []);
});

test('sign-in: basic with an empty user name and the API key as the password', () => {
  assert.equal(definition.requester.base, 'https://api.lemlist.com/api');
  assert.deepEqual(definition.requester.auth, { type: 'basic', username: '', password: '{{ vars.key }}' });
  assert.equal(expr.render(definition.vars.key, { config: { api_key: ' abc\n' } }), 'abc');
  assert.equal(definition.spec.properties.api_key.secret, true);
});

test('streams: activities incremental on created_at, newest first, stop past the start', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  assert.deepEqual(streams.filter((s) => s.def.incremental).map((s) => s.name), ['activities']);
  const act = streams[1].def;
  const stop = (start, createdAt) => expr.truthy(expr.render(act.paginate.stop, { start, page: { lastRecord: createdAt ? { createdAt } : null } }));
  assert.equal(stop('2025-01-01', '2024-12-31T23:00:00.000Z'), true);
  assert.equal(stop('2025-01-01', '2025-01-01T00:00:00.000Z'), false);
  assert.equal(stop(null, '2020-01-01T00:00:00.000Z'), false, 'no start: read to the end');
  assert.equal(stop('2025-01-01', null), false);
  const where = (start, createdAt) => expr.truthy(expr.render(act.records.where, { start, record: { createdAt } }));
  assert.equal(where('2025-01-01', '2024-12-31T23:59:59.000Z'), false);
  assert.equal(where('2025-01-01T10:00:00.000Z', '2025-01-01T10:00:00.000Z'), true, 'the record at the saved cursor is kept');
  assert.equal(where(null, '2020-01-01T00:00:00.000Z'), true);
  const vars = { campaign: expr.render(definition.vars.campaign, { config: { campaign_id: ' cam_1 ' } }) };
  assert.equal(vars.campaign, 'cam_1');
  assert.equal(expr.render(definition.vars.campaign, { config: {} }), null);
});

test('rows: campaigns from v2 { campaigns } or a plain list; camelCase fields', async () => {
  const by = Object.fromEntries((await source().streams(config)).map((s) => [s.name, s]));
  const records = by.campaigns.def.records;
  assert.deepEqual(expr.render(records, { response: { campaigns: [{ _id: 'a' }] } }), [{ _id: 'a' }]);
  assert.deepEqual(expr.render(records, { response: [{ _id: 'b' }] }), [{ _id: 'b' }]);
  const a = by.activities.toRow({ _id: 'act_1', campaignId: 'cam_1', leadEmail: 'x@example.com', sequenceStep: 2, createdAt: '2025-01-01T00:00:00Z' }, {});
  assert.deepEqual([a.campaign_id, a.lead_email, a.sequence_step, a.created_at], ['cam_1', 'x@example.com', 2, '2025-01-01T00:00:00.000Z']);
});

test('Test source: signed in, refused key and an empty one', async () => {
  const api = createLemlistApi();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server });
  try {
    const ok = await source().check({ api_key: api.key });
    assert.equal(ok.connectionStatus.message, 'Signed in to lemlist team Acme Sales.');
    assert.equal(server.requests[0].headers.authorization, `Basic ${Buffer.from(`:${api.key}`).toString('base64')}`);
    const refused = await source().check({ api_key: 'nope' });
    assert.match(refused.connectionStatus.message, /lemlist refused the API key/);
    assert.match((await source().check({ api_key: '' })).connectionStatus.message, /Paste the lemlist team's API key/);
  } finally {
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
});

test('the recorded API answers like lemlist: newest first, 100 at most, campaign filter', () => {
  const api = createLemlistApi();
  const auth = `Basic ${Buffer.from(`:${api.key}`).toString('base64')}`;
  const req = (p, q = {}) => ({ method: 'GET', path: p, query: new URLSearchParams(q), headers: { authorization: auth } });
  const page = api.handler(req('/api/activities', { limit: '100' })).json;
  assert.equal(page.length, 100);
  assert.ok(page[0].createdAt > page[1].createdAt);
  assert.equal(api.handler(req('/api/activities', { limit: '101' })).status, 400);
  assert.ok(api.handler(req('/api/activities', { campaignId: api.campaignId })).json.every((a) => a.campaignId === api.campaignId));
  assert.equal(api.handler(req('/api/campaigns')).status, 429, 'the fourth request is rate limited');
  assert.equal(api.handler(req('/api/campaigns', { version: 'v2' })).json.campaigns.length, 7);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  const catalog = await coreApi.invoke('inlet:discover', 'source-lemlist', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['activities']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
