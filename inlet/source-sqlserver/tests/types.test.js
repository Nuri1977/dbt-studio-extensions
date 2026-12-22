'use strict';
// How SQL Server column types become Inlet types, and the source's spec. No server.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeApi } = require('../../core/tests/support/studio');
const core = require('../../core/main');
const connector = require('../main');
const { typeInfo } = require('../lib/sqlserverSource');

test('types', () => {
  assert.equal(typeInfo('bigint').select('[x]'), 'CONVERT(VARCHAR(20), [x])', 'BIGINT is read as text so no digit is lost');
  assert.deepEqual(typeInfo('int').jsonSchema.type, ['null', 'integer']);
  assert.equal(typeInfo('decimal').select('[d]'), 'CONVERT(VARCHAR(50), [d])');
  assert.equal(typeInfo('date').select('[d]'), 'CONVERT(VARCHAR(10), [d], 23)');
  assert.equal(typeInfo('datetime2').jsonSchema.format, 'date-time');
  assert.equal(typeInfo('datetimeoffset').jsonSchema['x-inlet-type'], 'timestamp_with_timezone');
  assert.equal(typeInfo('uniqueidentifier').select('[g]'), 'CONVERT(VARCHAR(36), [g])');
  assert.equal(typeInfo('xml').orderable, false);
  assert.deepEqual(typeInfo('nvarchar').jsonSchema.type, ['null', 'string']);
});

test('the source registers with Inlet and asks for a Studio sqlserver connection', async () => {
  const coreApi = fakeApi({ studio: { ConnectorsService: { loadConnections: async () => [], getConnectionById: async () => undefined } } });
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('dbt-studio.inlet', inlet);
  connector.activate(api);
  const listed = (await coreApi.invoke('inlet:connectors')).find((c) => c.type === 'source-sqlserver');
  assert.ok(listed);
  assert.deepEqual(listed.spec.connectionSpecification.properties.connection_id['x-inlet-connection-types'], ['sqlserver']);
  const missing = await coreApi.invoke('inlet:check', 'source', 'source-sqlserver', { connection_id: 'gone' });
  assert.match(missing.message, /no longer exists/);
  api.dispose();
  coreApi.dispose();
});
