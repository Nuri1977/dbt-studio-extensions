'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { fakeApi } = require('../../core/tests/support/studio');
const core = require('../../core/main');
const { validateDefinition, loadConfigSource } = require('../../core/lib/declarative');
const expr = require('../../core/lib/expr');
const hooks = require('../hooks');
const connector = require('../main');
const definition = require('../connector.json');

const STREAMS = ['prospects', 'accounts', 'opportunities', 'sequences', 'sequence_states', 'mailings', 'calls', 'tasks', 'users', 'stages'];
const INCREMENTAL = ['prospects', 'accounts', 'opportunities', 'sequence_states', 'mailings', 'calls', 'tasks'];
const config = { client_id: 'c', client_secret: 's', refresh_token: 'r', start_date: '2025-01-01' };
const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const streamOf = async (name) => (await source().streams(config)).find((s) => s.name === name);

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
  assert.deepEqual(definition.streams.map((s) => s.name), STREAMS);
  for (const k of ['client_secret', 'refresh_token']) assert.equal(definition.spec.properties[k].secret, true);
  assert.equal(definition.requester.base, 'https://api.outreach.io/api/v2');
  assert.equal(definition.requester.headers['content-type'], 'application/vnd.api+json');
});

test('outreachCustomFields keeps the custom fields that have a value', () => {
  assert.deepEqual(hooks.outreachCustomFields({ firstName: 'A', custom1: 'x', custom2: null, custom3: '', custom150: 'y', customId: 'z' }), { custom1: 'x', custom150: 'y' });
  assert.equal(hooks.outreachCustomFields({ custom1: null }), null);
  assert.equal(hooks.outreachCustomFields(undefined), null);
});

test('the updatedAt filter is a range from the start, or left out with no start', () => {
  const template = definition.templates.changed.request.query['filter[updatedAt]'];
  assert.equal(expr.render(template, { start: '2025-01-01' }, hooks), '2025-01-01T00:00:00.000Z..inf');
  assert.equal(expr.render(template, { start: '2025-03-04T05:06:07.890Z' }, hooks), '2025-03-04T05:06:07.890Z..inf');
  assert.equal(expr.render(template, { start: null }, hooks), null);
});

test('rows: a prospect flattens its attributes and takes its relationship IDs', async () => {
  const prospects = await streamOf('prospects');
  const row = prospects.toRow({
    type: 'prospect',
    id: 7,
    attributes: { firstName: 'Sally', lastName: 'Ride', emails: ['s@example.com'], emailOptedOut: false, engagedScore: 2.5, openCount: 3, custom4: 'Gold', updatedAt: '2025-01-02T03:04:05.000Z', websiteUrl1: 'https://example.com' },
    relationships: { account: { data: { type: 'account', id: 11 } }, owner: { data: { type: 'user', id: 2 } }, persona: { data: null }, mailings: { links: { related: 'x' } } },
  }, {});
  assert.deepEqual(
    [row.id, row.first_name, row.last_name, row.emails, row.email_opted_out, row.engaged_score, row.open_count, row.account_id, row.owner_id, row.persona_id, row.website_url1, row.custom_fields, row.updated_at],
    [7, 'Sally', 'Ride', ['s@example.com'], false, 2.5, 3, 11, 2, null, 'https://example.com', { custom4: 'Gold' }, '2025-01-02T03:04:05.000Z'],
  );
});

test('rows: a task takes its subject, a call its numbers, a stage its order', async () => {
  const task = (await streamOf('tasks')).toRow({ id: 1, attributes: { completed: true, state: 'complete' }, relationships: { subject: { data: { type: 'opportunity', id: 5 } }, completer: { data: { type: 'user', id: 3 } } } }, {});
  assert.deepEqual([task.subject_type, task.subject_id, task.completer_id, task.completed], ['opportunity', 5, 3, true]);
  const call = (await streamOf('calls')).toRow({ id: 2, attributes: { from: '+1', to: '+2' }, relationships: {} }, {});
  assert.deepEqual([call.from_number, call.to_number], ['+1', '+2']);
  const stage = (await streamOf('stages')).toRow({ id: 3, attributes: { name: 'Cold', order: 1 }, relationships: {} }, {});
  assert.deepEqual([stage.name, stage.stage_order], ['Cold', 1]);
});

test('settings problems are named before any request', async () => {
  const [ok, message] = await source().checkConnection({ client_id: 'c', client_secret: 's', refresh_token: ' ' }).catch((e) => [false, e.message]);
  assert.equal(ok, false);
  assert.match(message, /refresh token/);
});

const tokenServer = (opts = {}) => {
  const issued = ['r0'];
  const forms = [];
  const http = {
    request: async ({ url, form }) => {
      assert.equal(url, 'https://api.outreach.io/oauth/token');
      forms.push(form);
      if (form.client_secret !== 's' || form.refresh_token !== issued[issued.length - 1]) {
        throw Object.assign(new Error('invalid_grant'), { status: 400, body: { error: 'invalid_grant', error_description: 'The provided authorization grant is invalid.' } });
      }
      issued.push(`r${issued.length}`);
      return { status: 200, body: { access_token: `a${issued.length}`, token_type: 'bearer', expires_in: opts.expiresIn || 7200, refresh_token: issued[issued.length - 1], created_at: 1 } };
    },
  };
  return { http, forms, issued };
};

test('the sign-in keeps the newest refresh token and uses it next time', async () => {
  const { http, forms } = tokenServer();
  const cfg = { client_id: ' c ', client_secret: 's', refresh_token: 'r0' };
  hooks.useKeystore(null);
  hooks.forgetAccessTokens();
  assert.deepEqual(await hooks.outreachAuth({ config: cfg }, { http }), { headers: { authorization: 'Bearer a2' } });
  assert.deepEqual(forms[0], { client_id: 'c', client_secret: 's', grant_type: 'refresh_token', refresh_token: 'r0' });
  // The access token is reused while it lasts (Outreach gives one a minute at most).
  assert.deepEqual(await hooks.outreachAuth({ config: cfg }, { http }), { headers: { authorization: 'Bearer a2' } });
  assert.equal(forms.length, 1);
  hooks.forgetAccessTokens();
  assert.deepEqual(await hooks.outreachAuth({ config: cfg }, { http }), { headers: { authorization: 'Bearer a3' } });
  assert.equal(forms[1].refresh_token, 'r1');
  hooks.forgetAccessTokens();
  await assert.rejects(hooks.outreachAuth({ config: { ...cfg, refresh_token: 'r-old' } }, { http }), (e) => e.failureType === 'config_error' && /The provided authorization grant is invalid\..*paste the new refresh token/.test(e.message));
});

test('the sign-in uses a keystore when Studio has one, and sends the redirect URI when filled', async () => {
  const saved = new Map();
  hooks.useKeystore({ getCredential: async (k) => saved.get(k), setCredential: async (k, v) => saved.set(k, v) });
  const { http, forms } = tokenServer();
  const cfg = { client_id: 'c', client_secret: 's', refresh_token: 'r0', redirect_uri: ' https://example.com/callback ' };
  hooks.forgetAccessTokens();
  await hooks.outreachAuth({ config: cfg }, { http });
  assert.equal(forms[0].redirect_uri, 'https://example.com/callback');
  assert.equal(saved.get(hooks.nameOf(cfg)), 'r1');
  hooks.useKeystore(null);
  hooks.forgetAccessTokens();
});

test('a kept refresh token that no longer works falls back to the pasted one once', async () => {
  const saved = new Map();
  const cfg = { client_id: 'c', client_secret: 's', refresh_token: 'r0' };
  saved.set(hooks.nameOf(cfg), 'r-revoked');
  hooks.useKeystore({ getCredential: async (k) => saved.get(k), setCredential: async (k, v) => saved.set(k, v) });
  const { http, forms } = tokenServer();
  hooks.forgetAccessTokens();
  assert.deepEqual(await hooks.outreachAuth({ config: cfg }, { http }), { headers: { authorization: 'Bearer a2' } });
  assert.deepEqual(forms.map((f) => f.refresh_token), ['r-revoked', 'r0']);
  assert.equal(saved.get(hooks.nameOf(cfg)), 'r1');
  hooks.useKeystore(null);
  hooks.forgetAccessTokens();
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-outreach'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-outreach', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), INCREMENTAL);
  for (const s of catalog.streams) assert.deepEqual(s.sourceDefinedPrimaryKey, [['id']]);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
