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
const { createGreenhouseApi } = require('./recorded/greenhouseApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { client_id: 'id', client_secret: 'secret', start_date: '2025-01-01', lookback_minutes: 10 };
const STREAMS = ['candidates', 'applications', 'jobs', 'job_posts', 'offers', 'interviews', 'scorecards', 'users', 'departments', 'offices'];

// Starts the recorded API (sign-in and Harvest), or a handler in its place.
const withApi = async (make, fn) => {
  const api = createGreenhouseApi();
  const handlers = typeof make === 'function' ? make(api) : make;
  const harvest = await startApi(handlers.harvest || api.handler);
  const auth = await startApi(handlers.auth || api.tokenHandler);
  redirect({ [api.origin]: harvest, [api.tokenOrigin]: auth });
  try {
    return await fn({ api, harvest, auth });
  } finally {
    await harvest.close();
    await auth.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
};

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition), []);
});

test('sign-in: Harvest v3 client credentials, sent as Basic to auth.greenhouse.io, with the user to act as', () => {
  const auth = definition.requester.auth;
  assert.equal(auth.type, 'client_credentials');
  assert.equal(auth.tokenUrl, 'https://auth.greenhouse.io/token');
  assert.equal(auth.sendAs, 'basic');
  assert.equal(definition.requester.base, 'https://harvest.greenhouse.io/v3');
  assert.equal(definition.spec.properties.client_secret.secret, true);
  assert.deepEqual(definition.spec.required, ['client_id', 'client_secret']);
  assert.equal(expr.render(auth.extra.sub, { config: { user_id: 42 } }), 42);
  assert.equal(expr.render(auth.extra.sub, { config: {} }), null, 'no sub without a user ID: the credential\'s own service user');
  assert.equal(expr.render(auth.clientId, { config: { client_id: '  abc ' } }), 'abc');
});

test('incremental reads ask for updated_at=gte|<ISO time>, and nothing without a start', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  for (const s of streams) {
    const q = s.def.request.query;
    assert.equal(q.per_page, 500, s.name);
    assert.equal(expr.render(q.updated_at, { start: '2025-01-01' }), 'gte|2025-01-01T00:00:00.000Z', s.name);
    assert.equal(expr.render(q.updated_at, { start: '2025-03-04T05:06:07.890Z' }), 'gte|2025-03-04T05:06:07.890Z', s.name);
    assert.equal(expr.render(q.updated_at, { start: null }), null, s.name);
    assert.equal(s.def.incremental.cursor, 'updated_at');
    assert.equal(s.def.incremental.sorted, undefined, 'Greenhouse sorts by id, not by time');
    assert.equal(s.def.paginate.type, 'link_header');
    assert.deepEqual([].concat(s.def.primaryKey), ['id']);
    for (const c of ['id', 'created_at', 'updated_at']) assert.ok(s.def.columns[c], `${s.name}.${c}`);
  }
  assert.equal(expr.render(definition.templates.changed.incremental.lookback, { config: {} }), '10m');
  assert.equal(expr.render(definition.templates.changed.incremental.lookback, { config: { lookback_minutes: 0 } }), '0m');
});

test('rows: ISO times, dates, nested lists kept as JSON, the first email as primary_email', async () => {
  const streams = await source().streams(config);
  const candidates = streams.find((s) => s.name === 'candidates');
  const row = candidates.toRow({ id: 1, first_name: 'Pete', created_at: '2024-01-01T12:30:30.000Z', updated_at: '2024-01-01T12:30:30.000Z', tags: ['current'], email_addresses: [{ value: 'current@example.com', type: 'personal' }, { value: 'b@example.com', type: 'work' }], extra: 1 }, candidates.scope({}));
  assert.deepEqual([row.id, row.first_name, row.primary_email, row.updated_at, row.tags], [1, 'Pete', 'current@example.com', '2024-01-01T12:30:30.000Z', ['current']]);
  assert.equal('extra' in row, false);
  assert.equal(candidates.toRow({ id: 2, email_addresses: [] }, candidates.scope({})).primary_email, null);
  const offers = streams.find((s) => s.name === 'offers');
  const o = offers.toRow({ id: 5, sent_on: '2025-02-01', starts_on: '2025-03-01', resolved_at: null, version: 2 }, offers.scope({}));
  assert.deepEqual([o.sent_on, o.starts_on, o.resolved_at, o.version], ['2025-02-01', '2025-03-01', null, 2]);
});

test('the next page is the Link header alone: no query is sent again with the cursor', async () => {
  await withApi({}, async ({ harvest }) => {
    const departments = (await source().streams({ ...config, client_id: 'recorded-greenhouse-client', client_secret: 'recorded-greenhouse-secret', start_date: null })).find((s) => s.name === 'departments');
    departments.def.request.query.per_page = 3;
    const rows = [];
    for await (const r of departments.readRecords({ syncMode: 'full_refresh' })) rows.push(r);
    assert.equal(rows.length, 8);
    assert.deepEqual(rows.map((r) => r.id), [57, 56, 55, 54, 53, 52, 51, 50], 'id descending, as Greenhouse sorts');
    const reqs = harvest.requests.filter((r) => r.path === '/v3/departments');
    assert.equal(reqs.length, 3);
    assert.equal(reqs[0].query.get('per_page'), '3');
    assert.ok(reqs.slice(1).every((r) => [...r.query.keys()].join() === 'cursor'));
  });
});

test('Test source: refused secret, a credential without the users scope, and success', async () => {
  await withApi({}, async ({ api }) => {
    const ok = await source().check({ client_id: api.clientId, client_secret: api.clientSecret });
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED');
    assert.equal(ok.connectionStatus.message, 'Signed in to Greenhouse Harvest v3.');
    const bad = await source().check({ client_id: api.clientId, client_secret: 'nope' });
    assert.equal(bad.connectionStatus.status, 'FAILED');
    assert.match(bad.connectionStatus.message, /Greenhouse refused the sign-in: Client authentication failed/);
  });
  await withApi({ harvest: () => ({ status: 403, json: { error: { message: 'Missing scope harvest:users:list' } } }) }, async ({ api }) => {
    const status = await source().check({ client_id: api.clientId, client_secret: api.clientSecret, user_id: 3 });
    assert.equal(status.connectionStatus.status, 'FAILED');
    assert.match(status.connectionStatus.message, /may not list users; give it the harvest:users:list scope.*Missing scope harvest:users:list/);
  });
});

test('an expired token is replaced once after a 401', async () => {
  let refused = false;
  const make = (api) => ({
    harvest: (req) => {
      // The first list request is refused as an expired token would be.
      if (!refused && req.query.get('per_page') === '500') {
        refused = true;
        return { status: 401, json: { error: { message: 'Token expired' } } };
      }
      return api.handler(req);
    },
  });
  await withApi(make, async ({ api, harvest }) => {
    const offices = (await source().streams({ client_id: api.clientId, client_secret: api.clientSecret })).find((s) => s.name === 'offices');
    const rows = [];
    for await (const r of offices.readRecords({ syncMode: 'full_refresh' })) rows.push(r);
    assert.equal(rows.length, 5);
    assert.equal(api.tokens().length, 2, 'a second token after the 401');
    assert.equal(harvest.requests.length, 2);
  });
});

test('the connector registers with the core and every stream is incremental', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-greenhouse'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-greenhouse', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), STREAMS);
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
  assert.equal(pkg.name, 'inlet-source-greenhouse');
  assert.equal(pkg.publisher, 'rosetta-studio');
  assert.equal(pkg.category, 'ingestion');
  assert.deepEqual(pkg.extensionDependencies, ['rosetta-studio.inlet']);
  assert.equal(pkg.engines.rosettaStudio, '>=2.0.0');
});
