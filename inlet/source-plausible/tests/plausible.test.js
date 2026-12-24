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
const { createPlausibleApi, ORIGIN, API_KEY, SITE } = require('./recorded/plausibleApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { api_key: API_KEY, site_id: SITE, start_date: '2025-01-01', lookback_days: 3, window_days: 31 };
const SITES = ['site', 'goals', 'custom_properties'];
const STATS = ['daily_stats', 'pages', 'entry_pages', 'exit_pages', 'sources', 'referrers', 'utm_campaigns', 'countries', 'devices', 'browsers', 'operating_systems', 'goal_conversions'];
const SESSION_METRICS = ['bounce_rate', 'views_per_visit', 'visit_duration'];

const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {}, now: '2026-12-23T10:00:00.000Z' };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope);
  return scope;
};
const asserted = (cfg) => {
  const scope = varsOf(cfg);
  const hit = definition.assert.find((rule) => expr.truthy(expr.render(rule.when, scope)));
  return hit ? hit.message : null;
};

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition), []);
});

test('the address: Plausible Cloud unless a self-hosted one is given; the site as Plausible names it', () => {
  assert.equal(varsOf({}).vars.base, 'https://plausible.io');
  assert.equal(varsOf({ base_url: ' https://stats.example.org/ ' }).vars.base, 'https://stats.example.org/');
  assert.equal(varsOf({ site_id: ' https://Shop.Example.com/ ' }).vars.site_id, 'shop.example.com');
  assert.equal(varsOf({ site_id: 'example.com' }).vars.site_id, 'example.com');
  assert.equal(varsOf({}).vars.stats_start, '2026-09-24', 'the last 90 days by default');
  assert.equal(definition.requester.base, '{{ vars.base }}');
});

test('settings problems: no key, no site, an address without https://', () => {
  assert.equal(asserted(config), null);
  assert.match(asserted({ ...config, api_key: ' ' }), /Stats API key/);
  assert.match(asserted({ ...config, site_id: '' }), /site's domain/);
  assert.match(asserted({ ...config, base_url: 'stats.example.org' }), /starts with https:\/\//);
  assert.equal(asserted({ ...config, base_url: 'http://10.0.0.7:8000' }), null);
});

test('sign-in: the Stats API key as a Bearer token, trimmed, kept as a secret', () => {
  assert.deepEqual(definition.requester.auth, { type: 'bearer', token: '{{ vars.api_key }}' });
  assert.equal(varsOf({ api_key: '\tk\n' }).vars.api_key, 'k');
  assert.equal(definition.spec.properties.api_key.secret, true);
  assert.deepEqual(definition.spec.required, ['api_key', 'site_id']);
  assert.equal(expr.render(definition.requester.error[0], { response: { error: 'Invalid API key' } }), 'Invalid API key');
});

test('streams: the Sites API streams only when chosen; every stats stream incremental by day', async () => {
  assert.deepEqual((await source().streams(config)).map((s) => s.name), [...SITES, ...STATS]);
  assert.deepEqual((await source().streams({ ...config, include_site: false })).map((s) => s.name), STATS);
  const streams = await source().streams(config);
  assert.deepEqual(streams.filter((s) => s.def.incremental).map((s) => s.name), STATS);
  for (const s of streams.filter((x) => STATS.includes(x.name))) {
    const body = s.def.request.json;
    assert.equal(s.def.request.method, 'POST');
    assert.equal(s.def.request.path, '/api/v2/query');
    assert.equal(s.def.incremental.cursor, 'date');
    assert.equal(s.def.columns.date.type, 'date');
    assert.equal(body.dimensions[0], 'time:day', `${s.name} by day`);
    assert.deepEqual(body.order_by, body.dimensions.map((x) => [x, 'asc']), `${s.name}: a stable order to page through`);
    assert.deepEqual(s.def.primaryKey, ['date', ...Object.keys(s.def.columns).slice(1, body.dimensions.length)], `${s.name}: keyed by day and its dimensions`);
    if (body.dimensions.some((x) => x.startsWith('event:'))) assert.ok(!body.metrics.some((m) => SESSION_METRICS.includes(m)), `${s.name}: no session metrics with an event dimension`);
    assert.deepEqual(Object.keys(s.def.columns).slice(body.dimensions.length), body.metrics, `${s.name}: a column for each metric, in order`);
    assert.deepEqual(s.def.paginate, { type: 'offset', size: 10000 });
    assert.equal(expr.render(s.def.incremental.lookback, { config }), '3d');
    assert.equal(expr.render(s.def.incremental.lookback, { config: { lookback_days: 0 } }), '0d');
    assert.equal(expr.render(s.def.slices.step, { config: {} }), '31d');
  }
  const goals = streams.find((s) => s.name === 'goal_conversions');
  assert.deepEqual(goals.def.request.json.metrics, ['visitors', 'events', 'conversion_rate']);
});

test('a window becomes the days it covers; the last window ends today', () => {
  const t = definition.templates.stats.request.json.date_range;
  const render = (slice) => t.map((x) => expr.render(x, { slice }));
  assert.deepEqual(render({ start: '2025-01-01T00:00:00.000Z', end: '2025-02-01T00:00:00.000Z' }), ['2025-01-01', '2025-01-31']);
  assert.deepEqual(render({ start: '2026-12-20T00:00:00.000Z', end: '2026-12-23T10:00:00.000Z' }), ['2026-12-20', '2026-12-23']);
  assert.deepEqual(expr.renderDeep(definition.templates.stats.request.json.pagination, { page: { offset: 20000 } }), { limit: 10000, offset: 20000 });
});

test('rows: day, dimensions and metrics by position; a missing dimension value reads as (none)', async () => {
  const streams = await source().streams(config);
  const countries = streams.find((s) => s.name === 'countries');
  assert.deepEqual(countries.toRow({ dimensions: ['2025-01-02', 'MK', 'North Macedonia'], metrics: [10, 12, 40, 95] }, {}), { date: '2025-01-02', country: 'MK', country_name: 'North Macedonia', visitors: 10, visits: 12, bounce_rate: 40, visit_duration: 95 });
  const utm = streams.find((s) => s.name === 'utm_campaigns');
  assert.equal(utm.toRow({ dimensions: ['2025-01-02', 'google', null, 'brand'], metrics: [1, 1, 0, 0] }, {}).utm_medium, '(none)');
});

test('Test source: signed in; a wrong key, a site the key cannot see; the plan message', async () => {
  const api = createPlausibleApi();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server });
  try {
    const src = source();
    const [ok, text] = await src.checkConnection(config);
    assert.equal(ok, true);
    assert.match(text, /^Signed in to Plausible \(https:\/\/plausible\.io\); shop\.example\.com had \d+ visitors in the last 30 days\.$/);
    const [ok1, wrong] = await src.checkConnection({ ...config, api_key: 'nope' });
    assert.equal(ok1, false);
    assert.match(wrong, /refused the API key \(Invalid API key or site ID/);
    const [ok2, site] = await src.checkConnection({ ...config, site_id: 'other.example.com' });
    assert.equal(ok2, false);
    assert.match(site, /could not read the site other\.example\.com \(Site does not exist or user does not have access to it\.\)/);
    await assert.rejects(src.checkConnection({ ...config, site_id: ' ' }), /site's domain/);
  } finally {
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
  const rule = definition.check.errors.find((e) => e.status === 402);
  assert.match(expr.render(rule.message, { error: 'Your plan does not include API access' }), /does not include the Stats API \(Your plan does not include API access\)/);
});

test('the core lists the connector after it is switched on', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-plausible'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-plausible', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), [...SITES, ...STATS]);
  api.dispose();
  coreApi.dispose();
});
