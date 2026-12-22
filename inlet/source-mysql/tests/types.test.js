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

test('the source registers with Inlet and asks for its own login, with no Studio connection', async () => {
  const coreApi = fakeApi({ studio: { ConnectorsService: { loadConnections: async () => [], getConnectionById: async () => undefined } } });
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  const listed = (await coreApi.invoke('inlet:connectors')).find((c) => c.type === 'source-mysql');
  assert.ok(listed);
  const props = listed.spec.connectionSpecification.properties;
  assert.equal(props.connection_id, undefined, 'no saved Studio connection is asked for');
  for (const key of ['host', 'port', 'username', 'password']) assert.ok(props[key], key);
  assert.equal(props.password.secret, true, 'the password goes to the keystore');
  const closed = await coreApi.invoke('inlet:check', 'source', 'source-mysql', { host: '127.0.0.1', port: 1, username: 'u', password: 'p' });
  assert.equal(closed.status, 'FAILED', 'a server that is not there fails the check');
  api.dispose();
  assert.equal((await coreApi.invoke('inlet:connectors')).some((c) => c.type === 'source-mysql'), false);
  coreApi.dispose();
});
