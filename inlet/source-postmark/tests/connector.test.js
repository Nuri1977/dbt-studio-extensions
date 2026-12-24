'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeApi } = require('../../core/tests/support/studio');
const { validateDefinition } = require('../../core/lib/declarative');
const core = require('../../core/main');
const connector = require('../main');
const definition = require('../connector.json');

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition), []);
});

test('the core lists the connector and its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === definition.type));
  const catalog = await coreApi.invoke('inlet:discover', definition.type, { server_token: 'x' });
  assert.deepEqual(catalog.streams.map((s) => s.name), definition.streams.map((s) => s.name));
  api.dispose();
  coreApi.dispose();
});

const path = require('node:path');
const { startApi, redirect } = require('../../core/tests/support/apiServer');
const { loadConfigSource } = require('../../core/lib/declarative');
const expr = require('../../core/lib/expr');
const { createPostmarkApi, ORIGIN } = require('./recorded/postmarkApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));

test('sign-in: the server token header', () => {
  assert.deepEqual(definition.requester.auth, { type: 'header', name: 'X-Postmark-Server-Token', value: '{{ vars.token }}' });
  assert.equal(definition.spec.properties.server_token.secret, true);
});

test('streams: messages and bounces one day at a time, from a day before the cursor', async () => {
  const streams = await source().streams({ server_token: 'k' });
  assert.deepEqual(streams.filter((s) => s.def.incremental).map((s) => s.name), ['outbound_messages', 'bounces']);
  const m = streams.find((s) => s.name === 'outbound_messages').def;
  assert.equal(m.incremental.filter, true);
  assert.equal(expr.render(m.slices.from, { start: '2026-12-10T03:00:00Z' }), '2026-12-09');
  assert.equal(expr.render(m.request.query.todate, { slice: { end: '2026-12-11T00:00:00.000Z' } }), '2026-12-10');
});

test('Test source: signed in, refused token, missing token', async () => {
  const api = createPostmarkApi();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server });
  try {
    const ok = await source().check({ server_token: api.token });
    assert.equal(ok.connectionStatus.message, 'Signed in to Postmark: server Acme production (23).');
    assert.match((await source().check({ server_token: 'nope' })).connectionStatus.message, /refused the server API token/);
    assert.match((await source().check({ server_token: ' ' })).connectionStatus.message, /Paste your Postmark server API token/);
  } finally {
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
});
