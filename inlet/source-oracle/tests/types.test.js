'use strict';
// How Oracle column types become Inlet types, and the source's spec. No server.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeApi } = require('../../core/tests/support/studio');
const core = require('../../core/main');
const connector = require('../main');
const { typeInfo } = require('../lib/oracleSource');

test('types', () => {
  assert.deepEqual(typeInfo('NUMBER', { scale: 0 }).jsonSchema.type, ['null', 'integer'], 'NUMBER with no scale is a whole number');
  assert.equal(typeInfo('NUMBER', { scale: 0 }).select('"X"'), 'TO_CHAR("X")', 'read as text so no digit is lost');
  assert.deepEqual(typeInfo('NUMBER', { scale: 2 }).jsonSchema.type, ['null', 'number']);
  assert.equal(typeInfo('DATE').jsonSchema.format, 'date-time', 'an Oracle DATE holds a time too');
  assert.match(typeInfo('DATE').cursorLiteral("2026-03-01T10:00:00"), /^TO_DATE\('2026-03-01T10:00:00', /);
  assert.equal(typeInfo('TIMESTAMP(6) WITH TIME ZONE').jsonSchema['x-inlet-type'], 'timestamp_with_timezone');
  assert.match(typeInfo('TIMESTAMP(6) WITH TIME ZONE').cursorLiteral('2026-03-01'), /^FROM_TZ\(TO_TIMESTAMP/);
  assert.equal(typeInfo('JSON').jsonSchema['x-inlet-type'], 'json');
  assert.deepEqual(typeInfo('JSON').parse('{"a":1}'), { a: 1 });
  assert.equal(typeInfo('RAW').select('"R"'), 'RAWTOHEX("R")');
  assert.deepEqual(typeInfo('VARCHAR2').jsonSchema.type, ['null', 'string']);
});

test('the source registers with Inlet and asks for a Studio oracle connection', async () => {
  const coreApi = fakeApi({ studio: { ConnectorsService: { loadConnections: async () => [], getConnectionById: async () => undefined } } });
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('dbt-studio.inlet', inlet);
  connector.activate(api);
  const listed = (await coreApi.invoke('inlet:connectors')).find((c) => c.type === 'source-oracle');
  assert.ok(listed);
  assert.deepEqual(listed.spec.connectionSpecification.properties.connection_id['x-inlet-connection-types'], ['oracle']);
  api.dispose();
  coreApi.dispose();
});
