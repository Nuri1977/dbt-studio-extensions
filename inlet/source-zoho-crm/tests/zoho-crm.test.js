'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { fakeApi } = require('../../core/tests/support/studio');
const core = require('../../core/main');
const { validateDefinition, loadConfigSource } = require('../../core/lib/declarative');
const connector = require('../main');
const hooks = require('../hooks');
const definition = require('../connector.json');

const config = { data_center: 'eu', client_id: 'c', client_secret: 's', refresh_token: 'r' };

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
});

test('every module asks for at most 50 fields, and for each field it maps', () => {
  for (const s of definition.streams.filter((x) => x.use === 'module')) {
    const fields = s.request.query.fields.split(',');
    assert.ok(fields.length <= 50, `${s.name} asks for ${fields.length} fields`);
    for (const [col, c] of Object.entries(s.columns)) if (c.from) assert.ok(fields.includes(c.from.split('.')[0]), `${s.name}.${col} reads ${c.from}, which is not asked for`);
  }
});

test('rows: a deal takes its owner and account from the lookups, and times keep their offset', async () => {
  const source = loadConfigSource(path.join(__dirname, '..', 'connector.json'));
  const deals = (await source.streams(config)).find((s) => s.name === 'deals');
  const row = deals.toRow({ id: '5725767000000001013', Deal_Name: 'Big one', Amount: 1200.5, Closing_Date: '2025-02-01', Owner: { name: 'Ana Seller 0', id: '9', email: 'a@example.com' }, Account_Name: { name: 'Acme', id: '7' }, Modified_Time: '2025-01-06T01:00:00-08:00' }, {});
  assert.deepEqual([row.id, row.deal_name, row.amount, row.owner_id, row.owner_name, row.account_id, row.closing_date, row.modified_time], ['5725767000000001013', 'Big one', 1200.5, '9', 'Ana Seller 0', '7', '2025-02-01', '2025-01-06T09:00:00.000Z']);
});

test('the data center picks the accounts server and the API address', async () => {
  const source = loadConfigSource(path.join(__dirname, '..', 'connector.json'));
  const hosts = {};
  for (const dc of ['us', 'eu', 'au', 'ca', 'cn', 'jp']) {
    const [stream] = await source.streams({ ...config, data_center: dc }); // eslint-disable-line no-await-in-loop
    hosts[dc] = [stream.rt.scope.vars.accounts, stream.rt.scope.vars.suffix];
  }
  assert.deepEqual(hosts, {
    us: ['https://accounts.zoho.com', 'com'],
    eu: ['https://accounts.zoho.eu', 'eu'],
    au: ['https://accounts.zoho.com.au', 'com.au'],
    ca: ['https://accounts.zohocloud.ca', 'ca'],
    cn: ['https://accounts.zoho.com.cn', 'com.cn'],
    jp: ['https://accounts.zoho.jp', 'jp'],
  });
  await assert.rejects(source.streams({ ...config, data_center: 'xx' }), /data center is one of/);
});

test('sign-in: a hook sends the token as Zoho-oauthtoken; the secrets are secret', async () => {
  assert.deepEqual(definition.requester.auth, { type: 'hook', name: 'zohoAuth' });
  assert.equal(definition.spec.properties.client_secret.secret, true);
  assert.equal(definition.spec.properties.refresh_token.secret, true);
  hooks.forgetAccessTokens();
  const answers = [{ status: 200, body: { error: 'invalid_code' } }, { status: 200, body: { access_token: 'recorded-zoho-access', expires_in: 3600 } }];
  const sent = [];
  const http = { request: async (req) => { sent.push(req); return answers.shift(); } };
  const scope = { config, vars: { accounts: 'https://accounts.zoho.eu' } };
  await assert.rejects(hooks.zohoAuth(scope, { http }), /Zoho refused the sign-in: invalid_code/);
  assert.deepEqual(await hooks.zohoAuth(scope, { http }), { headers: { authorization: 'Zoho-oauthtoken recorded-zoho-access' } });
  assert.deepEqual(await hooks.zohoAuth(scope, { http }), { headers: { authorization: 'Zoho-oauthtoken recorded-zoho-access' } });
  assert.equal(sent.length, 2, 'the access token is kept for its hour');
  assert.equal(sent[0].url, 'https://accounts.zoho.eu/oauth/v2/token');
  assert.equal(sent[0].form.grant_type, 'refresh_token');
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  const catalog = await coreApi.invoke('inlet:discover', 'source-zoho-crm', config);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['leads', 'contacts', 'accounts', 'deals', 'tasks', 'calls', 'meetings', 'products']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
