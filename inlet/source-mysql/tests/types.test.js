'use strict';
// How mysql column types become Inlet types, and the source's spec. No server.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeApi } = require('../../core/tests/support/studio');
const core = require('../../core/main');
const connector = require('../main');
const { typeInfo } = require('../lib/mysqlSource');

test('types', () => {
  assert.equal(typeInfo('bigint').select('`x`'), 'CAST(`x` AS CHAR)', 'BIGINT is read as text so no digit is lost');
  assert.equal(typeInfo('bigint', { castType: 'bigint unsigned' }).jsonSchema['x-inlet-type'], 'big_integer');
  assert.deepEqual(typeInfo('int').jsonSchema.type, ['null', 'integer']);
  assert.equal(typeInfo('decimal').select('`d`'), 'CAST(`d` AS CHAR)');
  assert.equal(typeInfo('datetime').jsonSchema.format, 'date-time');
  assert.equal(typeInfo('date').select('`d`'), "DATE_FORMAT(`d`, '%Y-%m-%d')");
  assert.equal(typeInfo('json').jsonSchema['x-inlet-type'], 'json');
  assert.equal(typeInfo('longblob').select('`b`'), 'TO_BASE64(`b`)');
  assert.deepEqual(typeInfo('varchar').jsonSchema.type, ['null', 'string']);
});

test('the source registers with Inlet and asks for a Studio mysql connection', async () => {
  const coreApi = fakeApi({ studio: { ConnectorsService: { loadConnections: async () => [], getConnectionById: async () => undefined } } });
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('dbt-studio.inlet', inlet);
  connector.activate(api);
  const listed = (await coreApi.invoke('inlet:connectors')).find((c) => c.type === 'source-mysql');
  assert.ok(listed);
  const field = listed.spec.connectionSpecification.properties.connection_id;
  assert.deepEqual(field['x-inlet-connection-types'], ['mysql']);
  const missing = await coreApi.invoke('inlet:check', 'source', 'source-mysql', { connection_id: 'gone' });
  assert.equal(missing.status, 'FAILED');
  assert.match(missing.message, /no longer exists/);
  api.dispose();
  assert.equal((await coreApi.invoke('inlet:connectors')).some((c) => c.type === 'source-mysql'), false);
  coreApi.dispose();
});
