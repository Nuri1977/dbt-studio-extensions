'use strict';
// Unit tests of the SFTP source. No server: the provider is replaced by a
// folder in memory, so the connector's own parts are tested here and the
// SSH side in tests/live.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { fakeApi } = require('../../core/tests/support/studio');
const core = require('../../core/main');
const { createSftpSource, depthFor, fingerprintOf, sameFingerprint } = require('../lib/sftpSource');

test('listing depth follows the patterns', () => {
  assert.equal(depthFor([]), 0);
  assert.equal(depthFor([{ pattern: '*.csv' }]), 0);
  assert.equal(depthFor([{ pattern: 'a/b/*.csv' }, { pattern: 'c/*.csv' }]), 2);
  assert.equal(depthFor([{ pattern: '**/*.csv' }]), Infinity);
});

test('host key fingerprints compare with or without the prefix and padding', () => {
  const fp = fingerprintOf(Buffer.from('key'));
  assert.match(fp, /^SHA256:[A-Za-z0-9+/]+$/);
  assert.ok(sameFingerprint(fp, fp.replace('SHA256:', '')));
  assert.ok(sameFingerprint(`${fp}=`, fp));
  assert.ok(!sameFingerprint(fp, 'SHA256:other'));
});

test('the source registers, marks the password as secret, and reads through its provider', async () => {
  const coreApi = fakeApi({ studio: {} });
  const inlet = core.activate(coreApi);
  const folder = { 'sales.csv': 'id,total\n1,9.5\n2,3\n' };
  const source = createSftpSource(inlet, {
    providerFor: () => ({
      root: '/in',
      list: async () => Object.keys(folder).map((name) => ({ path: `/in/${name}`, relative: name, size: 1, modified: new Date('2026-03-01T00:00:00Z') })),
      open: async (p) => Readable.from([Buffer.from(folder[p.replace('/in/', '')])]),
      close() {},
      fingerprint: () => 'SHA256:abc',
    }),
  });
  coreApi.subscriptions.push(inlet.registerSource(source));
  const config = { host: 'h', username: 'u', credentials: { auth_method: 'password', password: 'pw' } };
  const listed = (await coreApi.invoke('inlet:connectors')).find((c) => c.type === 'source-sftp');
  assert.equal(listed.spec.connectionSpecification.properties.credentials.oneOf[0].properties.password.secret, true);
  const ok = await coreApi.invoke('inlet:check', 'source', 'source-sftp', config);
  assert.equal(ok.status, 'SUCCEEDED');
  assert.match(ok.message, /sales: 1 file\. Host key SHA256:abc/);
  const bad = await coreApi.invoke('inlet:check', 'source', 'source-sftp', { host: 'h', username: 'u', credentials: { auth_method: 'private_key' } });
  assert.equal(bad.status, 'FAILED');
  assert.match(bad.message, /private_key is required/);
  const catalog = await coreApi.invoke('inlet:discover', 'source-sftp', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), ['sales']);
  assert.deepEqual(catalog.streams[0].jsonSchema.properties.total.type, ['null', 'number']);
  coreApi.dispose();
});
