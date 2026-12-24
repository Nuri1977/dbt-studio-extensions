'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { fakeApi } = require('../../core/tests/support/studio');
const { startApi, redirect } = require('../../core/tests/support/apiServer');
const core = require('../../core/main');
const { validateDefinition, loadConfigSource } = require('../../core/lib/declarative');
const expr = require('../../core/lib/expr');
const connector = require('../main');
const definition = require('../connector.json');
const { createContentfulApi, ORIGIN } = require('./recorded/contentfulApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { space_id: 'sp', environment: 'master', api: 'delivery', access_token: 't', region: 'us', locale: '', start_date: '2025-01-01', include_taxonomy: false };
const STREAMS = ['space', 'locales', 'content_types', 'content_type_fields', 'entries', 'assets', 'tags'];

const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {}, now: '2026-12-23T10:00:00.000Z' };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};

const withApi = async (fn) => {
  const api = createContentfulApi();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server });
  try {
    await fn(api, server);
  } finally {
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
};

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition), []);
});

test('the API and data region pick the host; the space and environment the path', () => {
  assert.equal(definition.requester.base, 'https://{{ vars.host }}/spaces/{{ vars.space }}/environments/{{ vars.env }}');
  assert.equal(varsOf({}).host, 'cdn.contentful.com');
  assert.equal(varsOf({ api: 'preview' }).host, 'preview.contentful.com');
  assert.equal(varsOf({ region: 'eu' }).host, 'cdn.eu.contentful.com');
  assert.equal(varsOf({ api: 'preview', region: 'eu' }).host, 'preview.eu.contentful.com');
  assert.equal(varsOf({ environment: '' }).env, 'master', 'master when empty');
  assert.equal(varsOf({ environment: ' staging ', space_id: ' abc ' }).env, 'staging');
  assert.equal(varsOf({ space_id: ' abc ' }).space, 'abc');
  assert.deepEqual(definition.spec.properties.api.enum, ['delivery', 'preview']);
  assert.deepEqual(definition.spec.properties.region.enum, ['us', 'eu']);
});

test('sign-in: the delivery or preview token as a bearer token, trimmed and kept secret', () => {
  assert.deepEqual(definition.requester.auth, { type: 'bearer', token: '{{ vars.token }}' });
  assert.equal(varsOf({ access_token: ' tok\n' }).token, 'tok');
  assert.equal(definition.spec.properties.access_token.secret, true);
  assert.deepEqual(definition.spec.required, ['space_id', 'access_token']);
});

test('settings problems: no space, no token, a space or environment with a slash', async () => {
  await assert.rejects(source().streams({ ...config, space_id: ' ' }), /Fill in the Contentful space ID/);
  await assert.rejects(source().streams({ ...config, access_token: '' }), /Paste a Content Delivery API token/);
  await assert.rejects(source().streams({ ...config, environment: 'master/x' }), /single words/);
});

test('error text: Contentful puts it in message, with the error id in sys', () => {
  const [message, id] = definition.requester.error;
  const body = { sys: { type: 'Error', id: 'AccessTokenInvalid' }, message: 'The access token you sent could not be found or is invalid.' };
  assert.equal(expr.render(message, { response: body }), body.message);
  assert.equal(expr.render(id, { response: { sys: { id: 'NotFound' } } }), 'NotFound');
});

test('locale: empty for the default, one code, or * for every locale', () => {
  assert.equal(varsOf({ locale: '' }).locale, null);
  assert.equal(varsOf({ locale: ' de-DE ' }).locale, 'de-DE');
  assert.equal(varsOf({ locale: '*' }).locale, '*');
});

test('streams: taxonomy concepts only when chosen; entries and assets incremental', async () => {
  assert.deepEqual((await source().streams(config)).map((s) => s.name), STREAMS);
  const streams = await source().streams({ ...config, include_taxonomy: true });
  assert.deepEqual(streams.map((s) => s.name), [...STREAMS, 'taxonomy_concepts']);
  assert.deepEqual(streams.filter((s) => s.def.incremental).map((s) => s.name), ['entries', 'assets']);
});

test('entries and assets: cursor paging from the changed-since filter, oldest first', async () => {
  const by = Object.fromEntries((await source().streams(config)).map((s) => [s.name, s.def]));
  for (const name of ['entries', 'assets']) {
    const d = by[name];
    assert.equal(d.request.query.cursor, 'true', name);
    assert.equal(d.request.query.order, 'sys.updatedAt,sys.id', name);
    assert.equal(d.request.query.limit, 200, name);
    assert.deepEqual(d.paginate, { type: 'next_url', url: '{{ response.pages.next }}' }, name);
    assert.deepEqual(d.incremental, { cursor: 'updated_at', start: '{{ config.start_date }}', sorted: true }, name);
    assert.equal(expr.render(d.request.query['sys.updatedAt[gte]'], { start: '2025-01-01' }), '2025-01-01T00:00:00.000Z');
    assert.equal(expr.render(d.request.query['sys.updatedAt[gte]'], { start: '2026-03-01T10:00:00.000Z' }), '2026-03-01T10:00:00.000Z');
    assert.equal(expr.render(d.request.query['sys.updatedAt[gte]'], { start: null }), null, 'no start date: no filter');
    assert.equal(expr.render(d.request.query.locale, { vars: { locale: null } }), null);
  }
  assert.equal(by.entries.request.query.include, 0, 'linked entries are not included');
  for (const name of ['locales', 'content_types', 'content_type_fields', 'tags']) {
    assert.deepEqual(by[name].paginate, { type: 'offset', size: 1000 }, name);
    assert.deepEqual(by[name].request.query, { skip: '{{ page.offset }}', limit: 1000 }, name);
  }
});

test('rows: entry links and tags, content type fields, asset files in one locale or none for every locale', async () => {
  const by = Object.fromEntries((await source().streams({ ...config, include_taxonomy: true })).map((s) => [s.name, s]));
  const e = by.entries.toRow({ metadata: { tags: [{ sys: { type: 'Link', linkType: 'Tag', id: 'tag1' } }], concepts: [] }, sys: { id: 'e1', contentType: { sys: { id: 'blogPost' } }, locale: 'en-US', revision: 4, updatedAt: '2025-01-01T00:00:00Z' }, fields: { title: 'Hi' } }, {});
  assert.deepEqual([e.id, e.content_type_id, e.locale, e.revision, e.fields.title, e.tag_ids, e.concept_ids, e.updated_at], ['e1', 'blogPost', 'en-US', 4, 'Hi', ['tag1'], [], '2025-01-01T00:00:00.000Z']);
  const f = by.content_type_fields.toRow({ id: 'author', type: 'Link', linkType: 'Entry', localized: false, required: true }, { parent: { sys: { id: 'blogPost' } } });
  assert.deepEqual([f.content_type_id, f.id, f.type, f.link_type, f.required], ['blogPost', 'author', 'Link', 'Entry', true]);
  assert.deepEqual(by.content_type_fields.def.primaryKey, ['content_type_id', 'id']);
  const asset = { sys: { id: 'a1', locale: 'en-US' }, fields: { title: 'Pic', file: { url: '//x/a.jpg', fileName: 'a.jpg', contentType: 'image/jpeg', details: { size: 10, image: { width: 2, height: 3 } } } } };
  const a = by.assets.toRow(asset, { vars: { locale: null } });
  assert.deepEqual([a.title, a.url, a.file_name, a.size, a.width, a.height], ['Pic', '//x/a.jpg', 'a.jpg', 10, 2, 3]);
  const all = by.assets.toRow({ sys: { id: 'a1' }, fields: { title: { 'en-US': 'Pic' } } }, { vars: { locale: '*' } });
  assert.deepEqual([all.title, all.url, all.fields.title['en-US']], [null, null, 'Pic'], 'every locale: the file columns stay empty, fields keeps them');
  const c = by.taxonomy_concepts.toRow({ sys: { id: 'c1', version: 2 }, prefLabel: { 'en-US': 'Shoes' }, broader: [{ sys: { id: 'c0' } }], conceptSchemes: [{ sys: { id: 's1' } }] }, {});
  assert.deepEqual([c.id, c.pref_label['en-US'], c.broader_ids, c.related_ids, c.concept_scheme_ids, c.version], ['c1', 'Shoes', ['c0'], [], ['s1'], 2]);
});

test('Test source: the locales of the environment, a refused token, a wrong environment', async () => {
  await withApi(async (api, server) => {
    const cfg = { ...config, space_id: api.space, environment: api.environment, region: 'eu', access_token: api.token };
    const ok = await source().check(cfg);
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, `Signed in to Contentful space ${api.space} (staging, delivery): 3 locale(s), en-US, de-DE, fr-FR.`);
    assert.equal(server.requests[0].path, `/spaces/${api.space}/environments/staging/locales`);
    assert.equal(server.requests[0].headers.authorization, `Bearer ${api.token}`);
    const refused = await source().check({ ...cfg, access_token: 'nope' });
    assert.equal(refused.connectionStatus.status, 'FAILED');
    assert.match(refused.connectionStatus.message, /Contentful refused the access token \(The access token you sent could not be found or is invalid\.\)\. Use the Content Delivery API token of an API key in Settings → API keys of the EU data region\./);
    const wrongEnv = await source().check({ ...cfg, environment: 'nope' });
    assert.match(wrongEnv.connectionStatus.message, /Contentful found no environment nope in space rec0rdedsp4c \(The resource could not be found\.\)/);
  });
});

test('the recorded API answers like Contentful: locked cursor filters, locales, limit at most 1000', () => {
  const api = createContentfulApi();
  const base = `/spaces/${api.space}/environments/${api.environment}`;
  const req = (p, q = {}) => ({ method: 'GET', path: p, query: new URLSearchParams(q), headers: { authorization: `Bearer ${api.token}` } });
  assert.equal(api.handler(req(`${base}/tags`, { limit: '5000' })).status, 400);
  const first = api.handler(req(`${base}/assets`, { cursor: 'true', limit: '100', order: 'sys.updatedAt,sys.id', locale: '*' })).json;
  assert.equal(first.total, undefined, 'cursor pages have no total');
  assert.deepEqual(Object.keys(first.items[0].fields.title), ['en-US', 'de-DE', 'fr-FR']);
  const next = new URL(first.pages.next, 'https://x');
  const second = api.handler(req(next.pathname, Object.fromEntries(next.searchParams))).json;
  assert.equal(second.items[0].sys.id, 'asset-100', 'the filters and order stay with the token');
  assert.ok(second.items[0].fields.title['de-DE'], 'and the locale');
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-contentful'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-contentful', { ...config, include_taxonomy: true });
  assert.deepEqual(catalog.streams.map((s) => s.name), [...STREAMS, 'taxonomy_concepts']);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['entries', 'assets']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
