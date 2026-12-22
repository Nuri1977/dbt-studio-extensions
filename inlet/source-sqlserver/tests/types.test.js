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

test('the source registers with Inlet and asks for its own login, with no Studio connection', async () => {
  const coreApi = fakeApi({ studio: { ConnectorsService: { loadConnections: async () => [], getConnectionById: async () => undefined } } });
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  const listed = (await coreApi.invoke('inlet:connectors')).find((c) => c.type === 'source-sqlserver');
  assert.ok(listed);
  const props = listed.spec.connectionSpecification.properties;
  assert.equal(props.connection_id, undefined, 'no saved Studio connection is asked for');
  for (const key of ['host', 'port', 'database', 'username', 'password']) assert.ok(props[key], key);
  assert.equal(props.password.secret, true, 'the password goes to the keystore');
  const closed = await coreApi.invoke('inlet:check', 'source', 'source-sqlserver', { host: '127.0.0.1', port: 1, database: 'x', username: 'u', password: 'p' });
  assert.equal(closed.status, 'FAILED', 'a server that is not there fails the check');
  api.dispose();
  assert.equal((await coreApi.invoke('inlet:connectors')).some((c) => c.type === 'source-sqlserver'), false);
  coreApi.dispose();
});
