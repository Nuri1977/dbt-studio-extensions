'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHubspotSource, columnOf, toValue, isoTime, spec, setSearchCap } = require('../lib/hubspotSource');
const { fakeApi } = require('../../core/tests/support/studio');
const { startApi, redirect } = require('../../core/tests/support/apiServer');
const { createHubspotApi, TOKEN } = require('./recorded/hubspotApi');
const core = require('../../core/main');
const connector = require('../main');

test('values: HubSpot text becomes numbers, booleans, dates and ISO times', () => {
  assert.equal(toValue({ type: 'number' }, '12.5'), 12.5);
  assert.equal(toValue({ type: 'number' }, ''), null);
  assert.equal(toValue({ type: 'bool' }, 'true'), true);
  assert.equal(toValue({ type: 'bool' }, 'false'), false);
  assert.equal(toValue({ type: 'date' }, '2025-03-04'), '2025-03-04');
  assert.equal(toValue({ type: 'date' }, '1741046400000'), '2025-03-04');
  assert.equal(toValue({ type: 'datetime' }, '2025-03-04T10:00:00Z'), '2025-03-04T10:00:00.000Z');
  assert.equal(isoTime('1741082400000'), '2025-03-04T10:00:00.000Z');
  assert.equal(toValue({ type: 'enumeration' }, 'lead'), 'lead');
  assert.equal(columnOf({ type: 'datetime' })['x-inlet-type'], 'timestamp_with_timezone');
  assert.deepEqual(columnOf({ type: 'phone_number' }).type, ['null', 'string']);
});

test('spec: tokens and secrets are hidden', () => {
  const [token, oauth] = spec().connectionSpecification.properties.credentials.oneOf;
  assert.equal(token.properties.access_token.secret, true);
  assert.equal(oauth.properties.client_secret.secret, true);
  assert.equal(oauth.properties.refresh_token.secret, true);
});

const withSource = async (fn) => {
  const api = createHubspotApi({ searchCap: 50 });
  const server = await startApi(api.handler);
  redirect({ 'https://api.hubapi.com': server });
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const cApi = fakeApi();
  cApi.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(cApi);
  try {
    await fn({ inlet, api, server });
  } finally {
    cApi.dispose();
    coreApi.dispose();
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
};

test('a read longer than the search limit starts a new query from the last time and loses nothing', async () => {
  setSearchCap(50);
  try {
    await withSource(async ({ inlet, server }) => {
      const source = createHubspotSource(inlet);
      const config = { credentials: { auth_type: 'access_token', access_token: TOKEN }, objects: ['contacts'], associations: false };
      const [stream] = await source.streams(config);
      const ids = [];
      let prev = '';
      for await (const row of stream.readRecords({ syncMode: 'full_refresh' })) {
        assert.ok(row.updatedAt >= prev, 'oldest first');
        prev = row.updatedAt;
        ids.push(row.id);
      }
      assert.equal(new Set(ids).size, 320);
      const searches = server.requests.filter((r) => r.path.endsWith('/search'));
      assert.ok(searches.every((r) => Number(r.body.after || 0) < 50), 'never pages past the limit');
      assert.ok(searches.filter((r) => !r.body.after).length >= 7, 'new queries started');
    });
  } finally {
    setSearchCap(10000);
  }
});

test('objects without a read scope are left out and named by the check', async () => {
  await withSource(async ({ inlet }) => {
    const source = createHubspotSource(inlet);
    const [ok, text] = await source.checkConnection({ credentials: { auth_type: 'access_token', access_token: TOKEN }, objects: ['contacts', 'quotes', 'widgets', 'owners'] });
    assert.equal(ok, true);
    assert.match(text, /account 145009876 \(app-eu1\.hubspot\.com\)\. 1 object to read\. No read scope for: quotes\. Not in this account: widgets\./);
    const names = (await source.streams({ credentials: { auth_type: 'access_token', access_token: TOKEN }, objects: ['contacts', 'quotes', 'owners'] })).map((s) => s.name);
    assert.deepEqual(names, ['contacts', 'owners']);
  });
});
