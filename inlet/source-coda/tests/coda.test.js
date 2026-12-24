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
const { createCodaApi, ORIGIN, TOKEN } = require('./recorded/codaApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { api_token: 'a', doc_ids: '', use_column_names: false, lookback_minutes: 60, include_permissions: false };
const STREAMS = ['docs', 'pages', 'tables', 'columns', 'rows', 'formulas', 'controls'];

const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {}, now: '2026-12-23T10:00:00.000Z' };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};
const streamDef = async (name, cfg = { ...config, include_permissions: true }) => (await source().streams(cfg)).find((s) => s.name === name).def;

const withCore = async (fn) => {
  const api = createCodaApi();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server });
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const ext = fakeApi();
  ext.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(ext);
  try {
    await fn({ coreApi, inlet, api });
  } finally {
    ext.dispose();
    coreApi.dispose();
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
};

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition), []);
});

test('sign-in: the API token as a Bearer token on API v1, trimmed and secret', () => {
  assert.equal(definition.requester.base, 'https://coda.io/apis/v1');
  assert.deepEqual(definition.requester.auth, { type: 'bearer', token: '{{ vars.token }}' });
  assert.equal(varsOf({ api_token: ' tok\t' }).token, 'tok');
  assert.equal(definition.spec.properties.api_token.secret, true);
  assert.deepEqual(definition.spec.required, ['api_token']);
});

test('error text: Coda error objects', () => {
  const [message, status] = definition.requester.error;
  assert.equal(expr.render(message, { response: { statusCode: 404, statusMessage: 'Not Found', message: 'Doc not found' } }), 'Doc not found');
  assert.equal(expr.render(status, { response: { statusCode: 429, statusMessage: 'Too Many Requests' } }), 'Too Many Requests');
  assert.equal(expr.render(message, { response: {} }), null);
});

test('doc IDs: a list with spaces and empty parts taken out; the docs stream keeps only those', () => {
  assert.deepEqual(varsOf({ doc_ids: ' AbC , dEf,, ' }).doc_ids, ['AbC', 'dEf']);
  assert.deepEqual(varsOf({}).doc_ids, []);
  const where = definition.streams[0].records.where;
  assert.equal(expr.render(where, { vars: { doc_ids: [] }, record: { id: 'x' } }), true);
  assert.equal(expr.render(where, { vars: { doc_ids: ['AbC'] }, record: { id: 'AbC' } }), true);
  assert.equal(expr.render(where, { vars: { doc_ids: ['AbC'] }, record: { id: 'x' } }), false);
});

test('streams: permissions only when chosen; rows incremental on updated_at', async () => {
  assert.deepEqual((await source().streams(config)).map((s) => s.name), STREAMS);
  const all = await source().streams({ ...config, include_permissions: true });
  assert.deepEqual(all.map((s) => s.name), [...STREAMS, 'permissions']);
  assert.deepEqual(all.filter((s) => s.def.incremental).map((s) => s.name), ['rows']);
});

test('paging: limit and the nextPageToken sent back as pageToken', async () => {
  for (const name of ['docs', 'pages', 'columns', 'permissions']) {
    const s = await streamDef(name);
    assert.equal(s.records.path ?? s.records, 'items');
    assert.deepEqual(s.paginate, { type: 'token', token: '{{ response.nextPageToken }}' });
    assert.equal(s.request.query.pageToken, '{{ page.token }}');
    assert.equal(s.request.query.limit, 100);
  }
  assert.equal((await streamDef('rows')).request.query.limit, 200);
});

test('per-doc and per-table streams: paths and keys', async () => {
  const pages = await streamDef('pages');
  assert.deepEqual(pages.slices, { type: 'parent', stream: 'docs' });
  assert.equal(expr.render(pages.request.path, { slice: { parent: { id: 'D1' } } }), '/docs/D1/pages');
  assert.deepEqual(pages.primaryKey, ['doc_id', 'id']);
  const cols = await streamDef('columns');
  assert.deepEqual(cols.slices, { type: 'parent', stream: 'tables' });
  assert.equal(expr.render(cols.request.path, { slice: { parent: { id: 'grid-1', doc_id: 'D1' } } }), '/docs/D1/tables/grid-1/columns');
  assert.deepEqual(cols.primaryKey, ['doc_id', 'table_id', 'id']);
  assert.equal(expr.render((await streamDef('permissions')).request.path, { slice: { parent: { id: 'D1' } } }), '/docs/D1/acl/permissions');
});

test('rows: tables only (not views), by update time, lists kept, keyed by ID or by name as chosen', async () => {
  const s = await streamDef('rows');
  assert.equal(expr.render(s.slices.where, { record: { table_type: 'view' } }), false);
  assert.equal(expr.render(s.slices.where, { record: { table_type: 'table' } }), true);
  assert.equal(s.request.query.sortBy, 'updatedAt');
  assert.equal(s.request.query.valueFormat, 'simpleWithArrays');
  assert.equal(expr.render(s.request.query.useColumnNames, { config: { use_column_names: true } }), 'true');
  assert.equal(expr.render(s.request.query.useColumnNames, { config: {} }), 'false');
  assert.deepEqual(s.incremental, { cursor: 'updated_at', lookback: '{{ config.lookback_minutes ?? 60 }}m', filter: true });
  assert.equal(expr.render(s.incremental.lookback, { config: { lookback_minutes: 15 } }), '15m');
});

test('Test source: signed in, a refused token, a missing token', async () => {
  await withCore(async ({ coreApi }) => {
    const ok = await coreApi.invoke('inlet:check', 'source', 'source-coda', { api_token: TOKEN });
    assert.equal(ok.status, 'SUCCEEDED', ok.message);
    assert.equal(ok.message, 'Signed in to Coda as Sam Reader (reader@example.com).');
    const bad = await coreApi.invoke('inlet:check', 'source', 'source-coda', { api_token: 'nope' });
    assert.equal(bad.status, 'FAILED');
    assert.match(bad.message, /Coda refused the API token \(Unauthorized\)/);
    const none = await coreApi.invoke('inlet:check', 'source', 'source-coda', { api_token: '  ' });
    assert.equal(none.status, 'FAILED');
    assert.match(none.message, /Paste a Coda API token/);
  });
});

test('registration: the core lists Coda and discovers its streams', async () => {
  await withCore(async ({ coreApi, inlet }) => {
    assert.ok(inlet.listConnectors().some((c) => c.type === 'source-coda' && c.displayName === 'Coda'));
    const catalog = await coreApi.invoke('inlet:discover', 'source-coda', { api_token: TOKEN });
    assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
    const rows = catalog.streams.find((s) => s.name === 'rows');
    assert.deepEqual(rows.defaultCursorField, ['updated_at']);
    assert.deepEqual(rows.sourceDefinedPrimaryKey.flat(), ['doc_id', 'table_id', 'id']);
  });
});

test('the activate message names the core when it is missing', () => {
  assert.throws(() => connector.activate(fakeApi()), /Rosetta Inlet \(rosetta-studio\.inlet\) 0\.2\.0 or later is not running/);
});
