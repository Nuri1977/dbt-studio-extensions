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
const hooks = require('../hooks');
const definition = require('../connector.json');
const { createConstantContactApi, ORIGIN, AUTH_ORIGIN } = require('./recorded/constantContactApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'), { hooks });
const STREAMS = ['contacts', 'contact_lists', 'contact_tags', 'custom_fields', 'segments', 'email_campaigns', 'email_campaign_summaries'];

const withApi = async (fn) => {
  const api = createConstantContactApi();
  const server = await startApi(api.handler);
  const auth = await startApi(api.tokenHandler);
  redirect({ [ORIGIN]: server, [AUTH_ORIGIN]: auth });
  hooks.useKeystore(null);
  hooks.forgetAccessTokens();
  try {
    await fn(api, server, auth);
  } finally {
    await server.close();
    await auth.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
};
const configOf = (api, more = {}) => ({ client_id: api.clientId, client_secret: api.clientSecret, refresh_token: api.refreshToken, start_date: '2025-01-01', ...more });

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
});

test('the form: the client secret and refresh token are secrets; deleted contacts are read by default', () => {
  const p = definition.spec.properties;
  assert.equal(p.client_secret.secret, true);
  assert.equal(p.refresh_token.secret, true);
  assert.equal(p.include_deleted_contacts.default, true);
  assert.equal(definition.requester.base, 'https://api.cc.email/v3');
  assert.deepEqual(definition.requester.auth, { type: 'hook', name: 'constantContactAuth' });
});

test('error text: the list of error messages Constant Contact sends', () => {
  const [list] = definition.requester.error;
  assert.equal(expr.render(list, { response: { text: [{ error_key: 'unauthorized', error_message: 'The access token used is invalid.' }, { error_key: 'x', error_message: 'Two.' }] } }), 'The access token used is invalid.; Two.');
});

test('next pages: /v3 links kept, internal paths turned into the stream path with the same query', () => {
  assert.equal(hooks.ccNext('/v3/contacts?cursor=abc', '/contacts'), '/v3/contacts?cursor=abc');
  assert.equal(hooks.ccNext('/contacts-service/v3/accounts/1/contact_tags?cursor=xyz', '/contact_tags'), 'contact_tags?cursor=xyz');
  assert.equal(hooks.ccNext('/v1/accounts/1/segments/?next=n1', '/segments'), 'segments?next=n1');
  assert.equal(hooks.ccNext(null, '/x'), null);
  assert.equal(hooks.ccNext('/v1/accounts/1/segments/', '/segments'), null);
});

test('contacts: changed since the cursor, deleted ones too unless switched off; campaigns after the cursor', async () => {
  const streams = await source().streams({ client_id: 'a', refresh_token: 'b' });
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  const contacts = streams.find((s) => s.name === 'contacts').def;
  assert.equal(expr.render(contacts.request.query.updated_after, { start: '2025-01-01' }), '2025-01-01T00:00:00.000Z');
  assert.equal(expr.render(contacts.request.query.updated_after, { start: null }), null);
  assert.equal(expr.render(contacts.request.query.status, { config: {} }), 'all');
  assert.equal(expr.render(contacts.request.query.status, { config: { include_deleted_contacts: false } }), null);
  assert.equal(contacts.incremental.cursor, 'updated_at');
  const campaigns = streams.find((s) => s.name === 'email_campaigns').def;
  assert.equal(expr.render(campaigns.request.query.after_date, { start: '2025-03-01T10:00:00Z' }), '2025-03-01T10:00:00.000Z');
  assert.ok(!streams.find((s) => s.name === 'segments').def.incremental, 'segments are read whole');
});

test('sign-in: Basic with the API key and secret, the replaced refresh token kept and used next time', async () => {
  await withApi(async (api, server, auth) => {
    const config = configOf(api);
    const first = await hooks.constantContactAuth({ config }, { http: require('../../core/lib/http') });
    assert.match(first.headers.authorization, /^Bearer sample-access-token-for-tests-/);
    assert.equal(auth.requests[0].headers.authorization, `Basic ${Buffer.from(`${api.clientId}:${api.clientSecret}`).toString('base64')}`);
    assert.ok(!api.validRefreshTokens().includes(api.refreshToken), 'the pasted token was replaced');
    hooks.forgetAccessTokens();
    const second = await hooks.constantContactAuth({ config }, { http: require('../../core/lib/http') });
    assert.notEqual(second.headers.authorization, first.headers.authorization);
    assert.equal(auth.requests.length, 2);
    assert.notEqual(new URLSearchParams(auth.requests[1].body).get('refresh_token'), api.refreshToken, 'the kept token, not the pasted one');
  });
});

test('Test source: signed in, a refused refresh token', async () => {
  await withApi(async (api, server, auth) => {
    const ok = await source().check(configOf(api));
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.match(ok.connectionStatus.message, /^Signed in to Constant Contact; the application can read contacts/);
    hooks.forgetAccessTokens();
    const refused = await source().check(configOf(api, { refresh_token: 'sample-refresh-token-expired' }));
    assert.equal(refused.connectionStatus.status, 'FAILED');
    assert.match(refused.connectionStatus.message, /Constant Contact refused the sign-in: The refresh token is invalid or expired\. Check/);
  });
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-constant-contact'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-constant-contact', { client_id: 'a', client_secret: 'b', refresh_token: 'c' });
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['contacts', 'email_campaigns']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
