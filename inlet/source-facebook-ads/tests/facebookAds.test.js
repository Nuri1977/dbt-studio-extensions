'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { isoTime, toValue, accountRef, spec, ENTITIES } = require('../lib/facebookAdsSource');

test('values: Meta times, numbers sent as text, account ids', () => {
  assert.equal(isoTime('2026-03-01T10:00:00+0000'), '2026-03-01T10:00:00.000Z');
  assert.equal(toValue('i', '5000'), 5000);
  assert.equal(toValue('n', '12.34'), 12.34);
  assert.equal(toValue('n', ''), null);
  assert.equal(accountRef('123'), 'act_123');
  assert.equal(accountRef('act_123'), 'act_123');
  assert.equal(accountRef('nope'), null);
});

test('spec: the token is a secret; campaigns, ad sets and ads have a cursor', () => {
  assert.equal(spec().connectionSpecification.properties.access_token.secret, true);
  assert.deepEqual(Object.entries(ENTITIES).filter(([, d]) => d.cursor).map(([k]) => k), ['campaigns', 'ad_sets', 'ads']);
});
