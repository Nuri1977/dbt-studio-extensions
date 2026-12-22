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

test('xeroDate reads /Date(ms+0000)/ and ISO text', () => {
  assert.equal(hooks.xeroDate('/Date(1735689600000+0000)/'), '2025-01-01T00:00:00.000Z');
  assert.equal(hooks.xeroDate('/Date(1735689600000)/'), '2025-01-01T00:00:00.000Z');
  assert.equal(hooks.xeroDate('2025-01-01T00:00:00'), '2025-01-01T00:00:00.000Z');
  assert.equal(hooks.xeroDate(null), null);
});

test('rows: an invoice takes its contact, its day and its change time', async () => {
  const source = loadConfigSource(path.join(__dirname, '..', 'connector.json'));
  const invoices = (await source.streams({ client_id: 'c', client_secret: 's', refresh_token: 'r', tenant_id: 't' })).find((s) => s.name === 'invoices');
  const row = invoices.toRow({ InvoiceID: 'i1', Contact: { ContactID: 'c1' }, Date: '/Date(1735689600000+0000)/', Total: 10, UpdatedDateUTC: '/Date(1735693200000+0000)/' }, {});
  assert.deepEqual([row.invoice_id, row.contact_id, row.date, row.total, row.updated_at], ['i1', 'c1', '2025-01-01', 10, '2025-01-01T01:00:00.000Z']);
});

test('sign-in: OAuth with a kept refresh token, or client_credentials for one organisation; OAuth needs the tenant', async () => {
  assert.deepEqual(Object.keys(definition.requester.auth.cases), ['oauth', 'client_credentials']);
  assert.equal(definition.requester.auth.cases.client_credentials.tokenUrl, 'https://identity.xero.com/connect/token');
  const source = loadConfigSource(path.join(__dirname, '..', 'connector.json'));
  const [ok, message] = await source.checkConnection({ auth_type: 'oauth', client_id: 'c', client_secret: 's', refresh_token: 'r' }).catch((e) => [false, e.message]);
  assert.equal(ok, false);
  assert.match(message, /tenant ID/);
  for (const k of ['client_secret', 'refresh_token']) assert.equal(definition.spec.properties[k].secret, true);
});

test('the sign-in keeps the newest refresh token and uses it next time', async () => {
  const issued = ['r0'];
  const http = {
    request: async ({ form, headers }) => {
      assert.match(headers.authorization, /^Basic /);
      if (form.refresh_token !== issued[issued.length - 1]) {
        const e = new Error('invalid_grant');
        e.status = 400;
        e.body = { error: 'invalid_grant' };
        throw e;
      }
      issued.push(`r${issued.length}`);
      return { body: { access_token: `a${issued.length}`, refresh_token: issued[issued.length - 1], expires_in: 1800 } };
    },
  };
  const config = { client_id: 'c', client_secret: 's', refresh_token: 'r0', tenant_id: 't' };
  hooks.useKeystore(null);
  assert.deepEqual(await hooks.xeroAuth({ config }, { http }), { headers: { authorization: 'Bearer a2' } });
  hooks.forgetAccessTokens();
  assert.deepEqual(await hooks.xeroAuth({ config }, { http }), { headers: { authorization: 'Bearer a3' } });
  hooks.forgetAccessTokens();
  await assert.rejects(hooks.xeroAuth({ config: { ...config, refresh_token: 'r-old' } }, { http }), (e) => e.failureType === 'config_error' && /paste the new refresh token/.test(e.message));
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  const catalog = await coreApi.invoke('inlet:discover', 'source-xero', { auth_type: 'client_credentials', client_id: 'c', client_secret: 's' });
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['contacts', 'invoices', 'credit_notes', 'payments', 'bank_transactions']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
