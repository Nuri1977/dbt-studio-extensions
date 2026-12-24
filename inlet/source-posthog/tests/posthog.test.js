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
const hooks = require('../hooks');
const definition = require('../connector.json');
const { createPostHogApi, ORIGIN, API_KEY } = require('./recorded/posthogApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { region: 'eu', api_key: API_KEY, project_id: '4242', start_date: '2025-01-01', window_days: 1, lookback_minutes: 60 };
const STREAMS = ['persons', 'cohorts', 'feature_flags', 'insights', 'dashboards', 'annotations', 'experiments', 'surveys', 'actions', 'event_definitions', 'events'];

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

const withApi = async (fn) => {
  const api = createPostHogApi();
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
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
});

test('the PostHog cloud picks the host; a self-hosted address is used as typed', () => {
  assert.equal(varsOf({}).vars.host, 'https://us.posthog.com');
  assert.equal(varsOf({ region: 'us' }).vars.host, 'https://us.posthog.com');
  assert.equal(varsOf({ region: 'eu' }).vars.host, 'https://eu.posthog.com');
  assert.equal(varsOf({ region: 'custom', host: ' https://posthog.example.com/ ' }).vars.host, 'https://posthog.example.com/');
  assert.equal(definition.requester.base, '{{ vars.host }}');
});

test('settings problems: no key, a project ID that is not a number, a self-hosted address missing', () => {
  assert.equal(asserted({ ...config }), null);
  assert.match(asserted({ ...config, api_key: '  ' }), /personal API key/);
  assert.match(asserted({ ...config, project_id: 'my-project' }), /project ID is the number/);
  assert.match(asserted({ ...config, project_id: '' }), /project ID is the number/);
  assert.equal(asserted({ ...config, project_id: ' 12 ' }), null);
  assert.match(asserted({ ...config, region: 'custom' }), /self-hosted PostHog/);
  assert.match(asserted({ ...config, region: 'custom', host: 'posthog.example.com' }), /self-hosted PostHog/);
  assert.equal(asserted({ ...config, region: 'custom', host: 'http://10.0.0.5:8000' }), null);
});

test('sign-in: the personal API key as a Bearer token, trimmed, kept as a secret', () => {
  assert.deepEqual(definition.requester.auth, { type: 'bearer', token: '{{ vars.api_key }}' });
  assert.equal(varsOf({ api_key: ' phx_1 ' }).vars.api_key, 'phx_1');
  assert.equal(definition.spec.properties.api_key.secret, true);
  assert.deepEqual(definition.spec.required, ['region', 'api_key', 'project_id']);
});

test('error text: PostHog\'s detail', () => {
  const [detail] = definition.requester.error;
  assert.equal(expr.render(detail, { response: { type: 'authentication_error', code: 'authentication_failed', detail: 'Incorrect authentication credentials.', attr: null } }), 'Incorrect authentication credentials.');
});

test('streams: events only when chosen; events incremental on timestamp in time windows', async () => {
  assert.deepEqual((await source().streams(config)).map((s) => s.name), STREAMS);
  assert.deepEqual((await source().streams({ ...config, include_events: false })).map((s) => s.name), STREAMS.slice(0, -1));
  const streams = await source().streams(config);
  assert.deepEqual(streams.filter((s) => s.def.incremental).map((s) => s.name), ['events']);
  const events = streams.find((s) => s.name === 'events');
  assert.equal(events.def.incremental.cursor, 'timestamp');
  assert.equal(events.def.incremental.sorted, true);
  assert.equal(expr.render(events.def.incremental.lookback, { config }), '60m');
  assert.equal(expr.render(events.def.incremental.lookback, { config: {} }), '60m');
  assert.equal(expr.render(events.def.slices.step, { config: { window_days: 3 } }), '3d');
  assert.equal(expr.render(events.def.slices.step, { config: {} }), '1d');
  assert.equal(expr.render(events.def.incremental.start, varsOf({})), '2026-11-23', 'the last 30 days by default');
  assert.equal(events.def.dedupe, true);
  for (const s of streams.filter((x) => x.name !== 'events')) {
    assert.equal(s.def.records, 'results');
    assert.deepEqual(s.def.paginate, { type: 'next_url', url: '{{ response.next }}' });
    assert.match(s.def.request.path, /^\/api\/projects\/\{\{ vars\.project_id \}\}\/[a-z_]+\/$/);
  }
});

test('the HogQL events query: window bounds in seconds, keyset paging from the last row, event names quoted', () => {
  const q = hooks.eventsQuery('2025-01-01T00:00:00.000Z', '2025-01-02T00:00:00.000Z', null, '');
  assert.equal(q, "SELECT uuid, event, timestamp, distinct_id, person_id, properties.$session_id AS session_id, properties.$current_url AS current_url, properties.$lib AS lib, elements_chain, properties FROM events WHERE timestamp >= toDateTime(1735689600) AND timestamp < toDateTime(1735776000) ORDER BY timestamp ASC, uuid ASC LIMIT 10000");
  assert.match(hooks.eventsQuery('2025-01-01T00:00:00.000Z', '2025-01-02T00:00:00.000Z', 1735700000, null), /timestamp >= toDateTime\(1735700000\) AND/, 'after the first page, from the last row');
  assert.match(hooks.eventsQuery('2025-01-01T00:00:00.000Z', null, null, ''), /WHERE timestamp >= toDateTime\(1735689600\) ORDER/);
  assert.match(hooks.eventsQuery('2025-01-01T00:00:00.500Z', '2025-01-01T01:00:00.900Z', null, ''), /toDateTime\(1735689600\) AND timestamp < toDateTime\(1735693200\)/, 'cut to the second');
  assert.match(hooks.eventsQuery('2025-01-01', '2025-01-02', null, ' $pageview, signed_up ,,'), / AND event IN \('\$pageview', 'signed_up'\) ORDER/);
  assert.equal(hooks.hogqlString("it's a \\ test"), "'it\\'s a \\\\ test'");
  assert.doesNotMatch(hooks.eventsQuery('2025-01-01', '2025-01-02', null, ''), /OFFSET/);
});

test('HogQL rows become objects by column name; properties is parsed', () => {
  const rows = hooks.hogqlRows({ columns: ['uuid', 'event', 'properties'], results: [['u1', '$pageview', '{"a":1}'], ['u2', 'x', 'not json']] });
  assert.deepEqual(rows, [{ uuid: 'u1', event: '$pageview', properties: { a: 1 } }, { uuid: 'u2', event: 'x', properties: 'not json' }]);
  assert.deepEqual(hooks.hogqlRows({}), []);
  assert.deepEqual(hooks.hogqlRows(null), []);
});

test('Test source: signed in; a wrong key, a project the key may not see, or an unknown project', async () => {
  await withApi(async () => {
    const src = source();
    assert.deepEqual(await src.checkConnection(config), [true, 'Signed in to PostHog (https://eu.posthog.com); project Sample shop (4242), time zone Europe/Berlin.']);
    const [ok1, wrong] = await src.checkConnection({ ...config, api_key: 'nope' });
    assert.equal(ok1, false);
    assert.match(wrong, /refused the personal API key \(Incorrect authentication credentials\.\)/);
    const [ok2, missing] = await src.checkConnection({ ...config, project_id: '1' });
    assert.equal(ok2, false);
    assert.match(missing, /has no project 1 \(Not found\.\)/);
    await assert.rejects(src.checkConnection({ ...config, project_id: 'abc' }), /project ID is the number/);
  });
  const rule = definition.check.errors.find((e) => e.status === 403);
  assert.match(expr.render(rule.message, { vars: { project_id: '7' }, error: 'You do not have access.' }), /may not read project 7 \(You do not have access\.\)/);
});

test('the core lists the connector after it is switched on', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-posthog'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-posthog', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  api.dispose();
  coreApi.dispose();
});
