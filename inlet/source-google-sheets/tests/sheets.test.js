'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spreadsheetIdOf, streamNameOf, quoteTitle, keysOf, spec } = require('../lib/sheetsSource');
const { fakeApi } = require('../../core/tests/support/studio');
const core = require('../../core/main');
const connector = require('../main');

test('the spreadsheet ID comes from a link or the ID itself', () => {
  assert.equal(spreadsheetIdOf('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit#gid=12'), '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789');
  assert.equal(spreadsheetIdOf(' 1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789 '), '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789');
  assert.equal(spreadsheetIdOf('my sheet'), null);
});

test('tab names become stream names; titles are quoted in ranges; keys are read per tab', () => {
  assert.equal(streamNameOf('Products (2025)'), 'products_2025');
  assert.equal(streamNameOf('Prodaži Q1.2025'), 'prodazi_q1_2025');
  assert.equal(streamNameOf('???'), 'sheet');
  assert.equal(quoteTitle("Bob's list"), "'Bob''s list'");
  assert.deepEqual([...keysOf(['Orders: order_id', 'Lines: order_id, line'])], [['orders', ['order_id']], ['lines', ['order_id', 'line']]]);
  // As the form's list field gives it, split at commas.
  assert.deepEqual([...keysOf(['Lines: order_id', 'line', 'Orders: order_id'])], [['lines', ['order_id', 'line']], ['orders', ['order_id']]]);
  assert.deepEqual([...keysOf(['stray'])], []);
});

test('spec: the key is a secret; the connector registers with the core', () => {
  const [sa, oauth] = spec().connectionSpecification.properties.credentials.oneOf;
  assert.equal(sa.properties.service_account_key.secret, true);
  assert.equal(oauth.properties.refresh_token.secret, true);
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((s) => s.type === 'source-google-sheets'));
  api.dispose();
  coreApi.dispose();
});
