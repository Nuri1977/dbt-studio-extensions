'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { fakeApi } = require('../../core/tests/support/studio');
const core = require('../../core/main');
const { validateDefinition, loadConfigSource } = require('../../core/lib/declarative');
const connector = require('../main');
const definition = require('../connector.json');

const config = { site: 'rosetta', email: 'reader@example.com', api_token: 't' };

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition), []);
});

test('the site can be given as its first part, its host or its address', async () => {
  const source = loadConfigSource(path.join(__dirname, '..', 'connector.json'));
  for (const site of ['rosetta', 'Rosetta.atlassian.net', 'https://rosetta.atlassian.net/wiki/spaces/ENG']) {
    const [stream] = await source.streams({ ...config, site }); // eslint-disable-line no-await-in-loop
    assert.equal(stream.rt.scope.vars.site, 'rosetta');
  }
  await assert.rejects(source.streams({ ...config, site: 'https://example.com/wiki' }), /Confluence Cloud address/);
});

test('rows: a page takes its last change from its version and its address from the site', async () => {
  const source = loadConfigSource(path.join(__dirname, '..', 'connector.json'));
  const pages = (await source.streams(config)).find((s) => s.name === 'pages');
  const row = pages.toRow({ id: '98300001', status: 'current', title: 'Runbook', spaceId: '65500', parentId: '65600', parentType: 'page', position: 3, createdAt: '2025-01-01T00:00:00.000Z', version: { number: 4, createdAt: '2025-02-01T10:00:00.000Z', minorEdit: false, authorId: 'a1' }, body: { storage: { representation: 'storage', value: '<p>Hi</p>' } }, _links: { webui: '/spaces/ENG/pages/98300001/Runbook' } }, pages.scope({}));
  assert.deepEqual([row.space_id, row.version_number, row.last_modified_at, row.body_storage, row.url], ['65500', 4, '2025-02-01T10:00:00.000Z', '<p>Hi</p>', 'https://rosetta.atlassian.net/wiki/spaces/ENG/pages/98300001/Runbook']);
});

test('sign-in: the email and API token go as HTTP Basic; the token is secret', () => {
  assert.equal(definition.requester.auth.type, 'basic');
  assert.match(definition.requester.auth.username, /config\.email/);
  assert.match(definition.requester.auth.password, /config\.api_token/);
  assert.equal(definition.spec.properties.api_token.secret, true);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  const catalog = await coreApi.invoke('inlet:discover', 'source-confluence', config);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['pages', 'blog_posts', 'footer_comments', 'inline_comments', 'attachments']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
