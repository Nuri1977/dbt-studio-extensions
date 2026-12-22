'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { columnOf, isoTime, pickObjects, spec } = require('../lib/salesforceSource');

test('field types become columns; compound and base64 fields are left out', () => {
  assert.deepEqual(columnOf({ type: 'currency', precision: 18, scale: 2 }).type, ['null', 'number']);
  assert.deepEqual(columnOf({ type: 'double', precision: 18, scale: 0 }).type, ['null', 'integer']);
  assert.equal(columnOf({ type: 'datetime' })['x-inlet-type'], 'timestamp_with_timezone');
  assert.equal(columnOf({ type: 'date' }).format, 'date');
  assert.equal(columnOf({ type: 'address' }), null);
  assert.equal(columnOf({ type: 'base64' }), null);
  assert.deepEqual(columnOf({ type: 'multipicklist' }).type, ['null', 'string']);
});

test('Salesforce times become ISO text', () => {
  assert.equal(isoTime('2026-03-01T10:00:00.000+0000'), '2026-03-01T10:00:00.000Z');
  assert.equal(isoTime('2026-03-01T12:00:00.000+0200'), '2026-03-01T10:00:00.000Z');
  assert.equal(isoTime(null), null);
});

test('objects: the usual list, a given list, or every queryable one', () => {
  const described = [{ name: 'Account', queryable: true }, { name: 'Contact', queryable: true }, { name: 'Setup', queryable: false }, { name: 'Widget__c', queryable: true }];
  assert.deepEqual(pickObjects(['account', 'Widget__c', 'Gone__c', 'Setup'], described), { found: ['Account', 'Widget__c'], missing: ['Gone__c', 'Setup'] });
  assert.deepEqual(pickObjects(['*'], described).found, ['Account', 'Contact', 'Widget__c']);
  assert.deepEqual(pickObjects([], described).found, ['Account', 'Contact']);
});

test('spec: secrets are marked in both sign-in options', () => {
  const [refresh, cc] = spec().connectionSpecification.properties.credentials.oneOf;
  assert.equal(refresh.properties.refresh_token.secret, true);
  assert.equal(refresh.properties.client_secret.secret, true);
  assert.equal(cc.properties.client_secret.secret, true);
});
