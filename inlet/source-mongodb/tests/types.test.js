'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fieldSchema, literal, parseField, toCell, spec } = require('../lib/mongodbSource');

test('BSON types from a sample become JSON Schema', () => {
  assert.deepEqual(fieldSchema(['int', 'long']).schema.type, ['null', 'integer']);
  assert.equal(fieldSchema(['int', 'long']).kind, 'long');
  assert.deepEqual(fieldSchema(['int', 'double', 'null']).schema.type, ['null', 'number']);
  assert.equal(fieldSchema(['date']).schema.format, 'date-time');
  assert.deepEqual(fieldSchema(['object']).schema.type, ['null', 'object']);
  assert.deepEqual(fieldSchema(['array', 'missing']).schema.type, ['null', 'array']);
  assert.equal(fieldSchema(['string', 'int']).schema['x-inlet-type'], 'json', 'mixed types are kept as JSON');
  assert.deepEqual(fieldSchema(['null']).schema.type, ['null', 'string']);
});

test('cursor values become the BSON values a query compares with', () => {
  assert.equal(literal('2026-03-01T10:00:00.000Z', 'date').toISOString(), '2026-03-01T10:00:00.000Z');
  assert.equal(literal('65a1b2c3d4e5f60718293a4b', 'objectId').toHexString(), '65a1b2c3d4e5f60718293a4b');
  assert.equal(literal('9007199254740993', 'long').toString(), '9007199254740993');
  assert.equal(literal(7, 'int'), 7);
  assert.equal(literal('a"b', 'string'), 'a"b');
});

test('documents become cells: nested values as JSON, BSON types as exact text', () => {
  const { ObjectId, Decimal128 } = require('../vendor/mongodb.js');
  assert.equal(toCell(new ObjectId('65a1b2c3d4e5f60718293a4b')), '65a1b2c3d4e5f60718293a4b');
  assert.equal(toCell(Decimal128.fromString('12.50')), '12.50');
  assert.equal(toCell({ at: new Date('2026-01-01T00:00:00Z'), n: [1] }), '{"at":"2026-01-01T00:00:00.000Z","n":[1]}');
});

test('cells are parsed back', () => {
  assert.deepEqual(parseField('{"a":[1,2]}', 'json'), { a: [1, 2] });
  assert.equal(parseField('9007199254740993', 'long'), '9007199254740993', 'beyond 2^53 stays text');
  assert.equal(parseField('12', 'long'), 12);
  assert.equal(parseField('12.50', 'number'), 12.5);
  assert.equal(parseField('not json {', 'mixed'), 'not json {');
  assert.equal(parseField(null, 'json'), null);
});

test('the page size has a ceiling', () => {
  assert.equal(spec().connectionSpecification.properties.page_size.maximum, 10000);
});
