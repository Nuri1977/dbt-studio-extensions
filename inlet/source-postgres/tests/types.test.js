'use strict';
// How postgres column types become Inlet types, and the source's spec. No server.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeApi } = require('../../core/tests/support/studio');
const core = require('../../core/main');
const connector = require('../main');
const { typeInfo } = require('../lib/postgresSource');

test('types', () => {
  assert.deepEqual(typeInfo('bigint').jsonSchema.type, ['null', 'integer']);
  assert.equal(typeInfo('numeric').select('"x"'), '"x"::text');
  assert.equal(typeInfo('timestamp with time zone').jsonSchema['x-inlet-type'], 'timestamp_with_timezone');
  assert.equal(typeInfo('timestamp without time zone').jsonSchema.format, 'date-time');
  assert.equal(typeInfo('date').jsonSchema.format, 'date');
  assert.equal(typeInfo('jsonb').jsonSchema['x-inlet-type'], 'json');
  assert.equal(typeInfo('jsonb').orderable, false);
  assert.deepEqual(typeInfo('ARRAY').parse('[1,2]'), [1, 2]);
  assert.equal(typeInfo('bytea').select('"b"'), `encode("b", 'base64')`);
  assert.equal(typeInfo('mood').select('"m"'), '"m"::text', 'an enum is read as its text');
});

test('the source registers with Inlet and asks for a Studio postgres connection', async () => {
  const coreApi = fakeApi({ studio: { ConnectorsService: { loadConnections: async () => [], getConnectionById: async () => undefined } } });
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('dbt-studio.inlet', inlet);
  connector.activate(api);
  const listed = (await coreApi.invoke('inlet:connectors')).find((c) => c.type === 'source-postgres');
  assert.ok(listed);
  const field = listed.spec.connectionSpecification.properties.connection_id;
  assert.deepEqual(field['x-inlet-connection-types'], ['postgres']);
  const missing = await coreApi.invoke('inlet:check', 'source', 'source-postgres', { connection_id: 'gone' });
  assert.equal(missing.status, 'FAILED');
  assert.match(missing.message, /no longer exists/);
  api.dispose();
  assert.equal((await coreApi.invoke('inlet:connectors')).some((c) => c.type === 'source-postgres'), false);
  coreApi.dispose();
});
