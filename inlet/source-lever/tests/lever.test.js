'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fakeApi } = require('../../core/tests/support/studio');
const { startApi, redirect } = require('../../core/tests/support/apiServer');
const core = require('../../core/main');
const { validateDefinition, loadConfigSource } = require('../../core/lib/declarative');
const expr = require('../../core/lib/expr');
const connector = require('../main');
const definition = require('../connector.json');
const { createLeverApi, ORIGIN } = require('./recorded/leverApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { api_key: 'k', environment: 'production', start_date: '2025-01-01', lookback_minutes: 10, include_opportunity_details: true };
const STREAMS = ['opportunities', 'postings', 'requisitions', 'users', 'stages', 'archive_reasons', 'sources', 'tags', 'offers', 'interviews', 'feedback'];

const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {}, now: '2026-12-23T10:00:00.000Z' };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};

// Starts the recorded API, or a handler in its place.
const withApi = async (make, fn) => {
  const api = createLeverApi();
  const server = await startApi(make ? make(api) : api.handler);
  redirect({ [ORIGIN]: server });
  try {
    return await fn({ api, server });
  } finally {
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
};

const readAll = async (stream) => {
  const rows = [];
  for await (const slice of stream.streamSlices({ syncMode: 'full_refresh', streamState: null })) {
    for await (const r of stream.readRecords({ syncMode: 'full_refresh', streamSlice: slice, streamState: null })) rows.push(r);
  }
  return rows;
};

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition), []);
});

test('sign-in: the API key as the Basic user name, trimmed, with an empty password; a secret', () => {
  assert.deepEqual(definition.requester.auth, { type: 'basic', username: '{{ vars.api_key }}', password: '' });
  assert.equal(varsOf({ api_key: '  abc \n' }).api_key, 'abc');
  assert.equal(definition.spec.properties.api_key.secret, true);
  assert.deepEqual(definition.spec.required, ['api_key']);
});

test('the environment picks the host: api.lever.co, or api.sandbox.lever.co', () => {
  assert.equal(definition.requester.base, 'https://{{ vars.host }}/v1');
  assert.equal(varsOf({}).host, 'api.lever.co');
  assert.equal(varsOf({ environment: 'production' }).host, 'api.lever.co');
  assert.equal(varsOf({ environment: 'sandbox' }).host, 'api.sandbox.lever.co');
});

test('paging: limit 100 and the next token as offset, only while hasNext', () => {
  const { paginate, request } = definition.defaults;
  assert.equal(request.query.limit, 100);
  assert.equal(expr.render(request.query.offset, { page: { token: 'abc' } }), 'abc');
  assert.equal(expr.render(paginate.token, { response: { hasNext: true, next: 'n1' } }), 'n1');
  assert.equal(expr.render(paginate.token, { response: { hasNext: false, next: 'n1' } }), null);
  assert.equal(expr.render(paginate.token, { response: { hasNext: false } }), null);
});

test('opportunities are incremental on updated_at, asked for with updated_at_start in milliseconds', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  assert.deepEqual(streams.filter((s) => s.def.incremental).map((s) => s.name), ['opportunities']);
  const opp = streams.find((s) => s.name === 'opportunities');
  assert.equal(opp.def.incremental.cursor, 'updated_at');
  assert.equal(opp.def.incremental.sorted, undefined, 'Lever lists newest first by creation, not by update');
  assert.equal(expr.render(opp.def.incremental.lookback, { config: {} }), '10m');
  const q = opp.def.request.query.updated_at_start;
  assert.equal(expr.render(q, { start: '2025-01-01' }), Date.parse('2025-01-01T00:00:00Z'));
  assert.equal(expr.render(q, { start: '2025-03-04T05:06:07.890Z' }), Date.parse('2025-03-04T05:06:07.890Z'));
  assert.equal(expr.render(q, { start: null }), null);
});

test('offers, interviews and feedback: one opportunity at a time, and left out when switched off', async () => {
  const streams = await source().streams(config);
  for (const name of ['offers', 'interviews', 'feedback']) {
    const s = streams.find((x) => x.name === name);
    assert.deepEqual(s.def.slices, { type: 'parent', stream: 'opportunities' });
    assert.equal(s.def.request.path, `/opportunities/{{ slice.parent.id }}/${name}`);
    assert.equal(s.def.columns.opportunity_id.value, '{{ slice.parent.id }}');
  }
  assert.deepEqual((await source().streams({ ...config, include_opportunity_details: false })).map((s) => s.name), STREAMS.slice(0, 8));
  assert.deepEqual((await source().streams({ api_key: 'k' })).map((s) => s.name), STREAMS, 'on by default');
});

test('rows: millisecond times as timestamps, nested fields, JSON lists', async () => {
  const streams = await source().streams(config);
  const opp = streams.find((s) => s.name === 'opportunities');
  const row = opp.toRow({ id: 'o1', name: 'A', createdAt: 1735689600000, updatedAt: 1735693200000, archived: { reason: 'r1', archivedAt: 1735696800000 }, stageChanges: [{ toStageId: 's' }], urls: { show: 'https://hire.lever.co/candidates/o1' }, extra: 1 }, opp.scope({}));
  assert.deepEqual([row.created_at, row.updated_at, row.archived_at, row.archive_reason, row.url], ['2025-01-01T00:00:00.000Z', '2025-01-01T01:00:00.000Z', '2025-01-01T02:00:00.000Z', 'r1', 'https://hire.lever.co/candidates/o1']);
  assert.deepEqual(row.stage_changes, [{ toStageId: 's' }]);
  assert.equal('extra' in row, false);
  assert.equal(opp.toRow({ id: 'o2', archived: null }, opp.scope({})).archived_at, null);
  const postings = streams.find((s) => s.name === 'postings');
  const p = postings.toRow({ id: 'p1', categories: { team: 'T', allLocations: ['A', 'B'] }, salaryRange: { min: 1, max: 2, currency: 'EUR', interval: 'per-year-salary' } }, postings.scope({}));
  assert.deepEqual([p.team, p.all_locations, p.salary_min, p.salary_max, p.salary_interval], ['T', ['A', 'B'], 1, 2, 'per-year-salary']);
  const offers = streams.find((s) => s.name === 'offers');
  assert.equal(offers.toRow({ id: 'f1' }, offers.scope({ slice: { parent: { id: 'o9' } } })).opportunity_id, 'o9');
});

test('Test source: signed in, a refused key, and a key without access to opportunities', async () => {
  await withApi(null, async ({ api }) => {
    const ok = await source().check({ api_key: api.apiKey });
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED');
    assert.equal(ok.connectionStatus.message, 'Signed in to Lever (production); opportunities can be read.');
    const bad = await source().check({ api_key: 'nope' });
    assert.equal(bad.connectionStatus.status, 'FAILED');
    assert.match(bad.connectionStatus.message, /Lever \(production\) refused the API key \(Invalid API key\)/);
    const empty = await source().check({ api_key: '  ' });
    assert.equal(empty.connectionStatus.status, 'FAILED');
    assert.match(empty.connectionStatus.message, /Paste a Lever API key/);
  });
  await withApi(() => () => ({ status: 403, json: { code: 'ForbiddenError', message: 'Key may not read opportunities' } }), async ({ api }) => {
    const status = await source().check({ api_key: api.apiKey });
    assert.equal(status.connectionStatus.status, 'FAILED');
    assert.match(status.connectionStatus.message, /may not read opportunities \(Key may not read opportunities\)/);
  });
});

test('a list is read page by page, and a 429 is waited out', async () => {
  await withApi(null, async ({ api, server }) => {
    const opp = (await source().streams({ ...config, api_key: api.apiKey, start_date: null })).find((s) => s.name === 'opportunities');
    opp.def.request.query.limit = 40;
    const rows = await readAll(opp);
    assert.equal(rows.length, 300, 'every opportunity without a start date');
    const reqs = server.requests.filter((r) => r.path === '/v1/opportunities');
    assert.equal(reqs.filter((r) => r.query.has('offset')).length, 8, 'seven next pages, one of them asked twice after the 429');
    assert.ok(reqs.every((r) => !r.query.has('updated_at_start')));
  });
});

test('the connector registers with the core', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-lever'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-lever', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['opportunities']);
  assert.deepEqual(catalog.streams.find((s) => s.name === 'sources').sourceDefinedPrimaryKey, [['text']]);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});

test('the package is an ingestion extension that needs the Inlet core', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  assert.equal(pkg.name, 'inlet-source-lever');
  assert.equal(pkg.publisher, 'rosetta-studio');
  assert.equal(pkg.category, 'ingestion');
  assert.deepEqual(pkg.extensionDependencies, ['rosetta-studio.inlet']);
  assert.equal(pkg.engines.rosettaStudio, '>=2.0.0');
});
