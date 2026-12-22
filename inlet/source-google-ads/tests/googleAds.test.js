'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { columnName, valueAtPath, parseGaql, codeOfDataType, toValue, BUILT_IN, FIELD_TYPES } = require('../lib/googleAdsSource');

test('fields become columns and are read from the camelCase JSON', () => {
  assert.equal(columnName('metrics.cost_micros'), 'cost_micros');
  assert.equal(columnName('segments.date'), 'date');
  assert.equal(columnName('ad_group_ad.ad.id'), 'ad_group_ad_ad_id');
  assert.equal(valueAtPath({ adGroupAd: { ad: { finalUrls: ['u'] } } }, 'ad_group_ad.ad.final_urls')[0], 'u');
  assert.equal(toValue('i', '123'), 123);
  assert.equal(toValue('i', '9223372036854775807'), '9223372036854775807');
  assert.equal(toValue('n', 0.5), 0.5);
});

test('GAQL: fields of a custom query; dates and limits are refused', () => {
  assert.deepEqual(parseGaql('SELECT a.b, metrics.clicks FROM ad_group WHERE ad_group.status = "ENABLED"'), { fields: ['a.b', 'metrics.clicks'], from: 'ad_group', where: 'ad_group.status = "ENABLED"' });
  assert.match(parseGaql("SELECT segments.date FROM campaign WHERE segments.date DURING LAST_7_DAYS").error, /segments.date/);
  assert.match(parseGaql('SELECT campaign.id FROM campaign LIMIT 5').error, /LIMIT/);
  assert.equal(parseGaql('nonsense'), null);
  assert.equal(codeOfDataType('INT64', false), 'i');
  assert.equal(codeOfDataType('STRING', true), 'l');
});

test('every built-in field has a type, and keys are columns of the stream', () => {
  for (const def of BUILT_IN) {
    for (const f of def.fields) assert.ok(FIELD_TYPES[f], `${def.name}: ${f}`);
    const cols = new Set(['customer_id', ...def.fields.map(columnName)]);
    for (const k of def.key) assert.ok(cols.has(k), `${def.name}: key ${k}`);
  }
});
