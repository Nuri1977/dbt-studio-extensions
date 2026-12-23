'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { fakeApi } = require('../../core/tests/support/studio');
const { startApi, redirect } = require('../../core/tests/support/apiServer');
const core = require('../../core/main');
const { validateDefinition, loadConfigSource, selectRecords } = require('../../core/lib/declarative');
const expr = require('../../core/lib/expr');
const connector = require('../main');
const definition = require('../connector.json');
const { createPagerDutyApi, ORIGIN } = require('./recorded/pagerdutyApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { api_key: 'k', region: 'us', start_date: '2025-01-01', window_days: 30, lookback_days: 3 };
const STREAMS = ['incidents', 'log_entries', 'services', 'users', 'teams', 'escalation_policies', 'schedules', 'oncalls', 'priorities'];

// The connector's vars for a config, worked out in order as the engine does.
const varsOf = (cfg, now = '2026-12-23T00:00:00.000Z') => {
  const scope = { config: cfg, now, vars: {} };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition), []);
});

test('the service region picks the API address', () => {
  assert.equal(varsOf({ region: 'us' }).base, 'https://api.pagerduty.com');
  assert.equal(varsOf({}).base, 'https://api.pagerduty.com');
  assert.equal(varsOf({ region: 'eu' }).base, 'https://api.eu.pagerduty.com');
  assert.equal(varsOf({ region: 'eu' }).region, 'eu');
  assert.equal(definition.requester.base, '{{ vars.base }}');
});

test('without a start date, incidents are read from 365 days back', () => {
  assert.equal(varsOf({}).start, '2025-12-23');
  assert.equal(varsOf({ start_date: '2024-06-01' }).start, '2024-06-01');
  assert.equal(varsOf({ api_key: ' abc \n' }).key, 'abc');
});

test('sign-in: "Token token=" with the trimmed key, the v2 Accept header, and a secret', () => {
  assert.deepEqual(definition.requester.auth, { type: 'header', name: 'Authorization', value: 'Token token={{ vars.key }}' });
  assert.equal(expr.render(definition.requester.auth.value, { vars: varsOf({ api_key: ' u+abc ' }) }), 'Token token=u+abc');
  assert.equal(definition.requester.headers.accept, 'application/vnd.pagerduty+json;version=2');
  assert.equal(definition.spec.properties.api_key.secret, true);
});

test('error text: the message with its details, or the message alone', () => {
  const [withDetails, message] = definition.requester.error;
  assert.equal(expr.render(withDetails, { response: { error: { message: 'Invalid Input Provided', code: 2001, errors: ['Offset must be less than 10000.'] } } }), 'Invalid Input Provided: Offset must be less than 10000.');
  assert.equal(expr.render(withDetails, { response: { error: { message: 'Not Found', code: 2100 } } }), null);
  assert.equal(expr.render(message, { response: { error: { message: 'Not Found', code: 2100 } } }), 'Not Found');
});

test('incidents and log entries are read in windows from the start, incremental on created_at with a look-back', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  const incidents = streams.find((s) => s.name === 'incidents');
  assert.deepEqual(incidents.def.slices, { type: 'time_windows', from: '{{ start }}', to: '{{ now }}', step: '{{ config.window_days ?? 30 }}d' });
  assert.equal(incidents.def.request.query.since, '{{ slice.start }}');
  assert.equal(incidents.def.request.query.until, '{{ slice.end }}');
  assert.equal(incidents.def.request.query.sort_by, 'created_at:asc');
  assert.equal(incidents.def.request.query.time_zone, 'UTC');
  assert.equal(incidents.def.incremental.cursor, 'created_at');
  assert.equal(incidents.def.incremental.sorted, true);
  assert.equal(expr.render(incidents.def.incremental.lookback, { config }), '3d');
  assert.equal(expr.render(incidents.def.incremental.lookback, { config: {} }), '3d');
  const logs = streams.find((s) => s.name === 'log_entries');
  assert.equal(logs.def.incremental.cursor, 'created_at');
  assert.notEqual(logs.def.incremental.sorted, true, 'the order of log entries is not documented');
  for (const name of STREAMS.slice(2)) assert.equal(streams.find((s) => s.name === name).def.incremental, undefined, `${name} is full refresh`);
});

test('the window slices stay within the 6 month range PagerDuty allows', async () => {
  const incidents = (await source().streams({ ...config, window_days: 180 })).find((s) => s.name === 'incidents');
  const slices = [];
  for await (const slice of incidents.streamSlices({ syncMode: 'full_refresh', streamState: null })) slices.push(slice);
  assert.equal(slices[0].start, '2025-01-01T00:00:00.000Z');
  assert.ok(slices.every((s) => Date.parse(s.end) - Date.parse(s.start) <= 183 * 86400000));
  assert.equal(definition.spec.properties.window_days.maximum, 180);
});

test('paging: offset and limit 100, stopping when more is false', () => {
  assert.deepEqual(definition.defaults.paginate, { type: 'offset', size: 100, stop: '{{ response.more == false }}' });
  assert.deepEqual(definition.defaults.request.query, { limit: 100, offset: '{{ page.offset }}' });
  assert.equal(expr.render(definition.defaults.paginate.stop, { response: { more: false } }), true);
  assert.equal(expr.render(definition.defaults.paginate.stop, { response: { more: true } }), false);
});

test('rows: reference objects become ids and names, nested lists stay JSON', async () => {
  const streams = await source().streams(config);
  const incidents = streams.find((s) => s.name === 'incidents');
  const body = {
    incidents: [{ id: 'PT4KHLK', type: 'incident', incident_number: 1234, title: 'Server on fire', status: 'resolved', urgency: 'high', created_at: '2025-01-01T10:00:00Z', resolved_at: '2025-01-01T12:00:00Z', service: { id: 'PIJ90N7', type: 'service_reference', summary: 'My Mail Service' }, priority: { id: 'P53ZZH5', type: 'priority_reference', summary: 'P2' }, incident_type: { name: 'incident_default' }, alert_counts: { all: 2, triggered: 0, resolved: 2 }, teams: [{ id: 'PQ9K7I8', type: 'team_reference' }], extra: 1 }],
    limit: 25,
    offset: 0,
    more: false,
  };
  const found = selectRecords(body, incidents.def.records, {}, {}, {});
  const row = incidents.toRow(found[0].record, {});
  assert.deepEqual([row.id, row.incident_number, row.status, row.service_id, row.service_name, row.priority_name, row.incident_type, row.created_at, row.resolved_at], ['PT4KHLK', 1234, 'resolved', 'PIJ90N7', 'My Mail Service', 'P2', 'incident_default', '2025-01-01T10:00:00.000Z', '2025-01-01T12:00:00.000Z']);
  assert.deepEqual(row.alert_counts, { all: 2, triggered: 0, resolved: 2 });
  assert.equal(row.priority_id, 'P53ZZH5');
  assert.equal('extra' in row, false);
  const oncalls = streams.find((s) => s.name === 'oncalls');
  assert.equal(oncalls.primaryKey, null, 'on-calls have no id, so they are a snapshot without a key');
  const o = oncalls.toRow({ user: { id: 'PUSR1', summary: 'Ana' }, schedule: null, escalation_policy: { id: 'PEP1', summary: 'Ops' }, escalation_level: 2, start: null, end: null }, {});
  assert.deepEqual([o.user_id, o.user_name, o.schedule_id, o.escalation_policy_id, o.escalation_level, o.start], ['PUSR1', 'Ana', null, 'PEP1', 2, null]);
});

test('Test source: a refused key names the region and the kind of key; an empty key is a settings problem', async () => {
  const api = createPagerDutyApi();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server, 'https://api.eu.pagerduty.com': server });
  try {
    const ok = await source().check({ ...config, api_key: api.key });
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.match(ok.connectionStatus.message, /us region\) answered; the account has 5 abilities/);
    assert.equal(server.requests[0].path, '/abilities');
    assert.equal(server.requests[0].headers.authorization, `Token token=${api.key}`);
    const eu = await source().check({ ...config, api_key: 'wrong', region: 'eu' });
    assert.equal(eu.connectionStatus.status, 'FAILED');
    assert.match(eu.connectionStatus.message, /PagerDuty \(eu region\) refused the API key \(Authentication failed: Invalid API key/);
    assert.match(eu.connectionStatus.message, /check the service region/);
    const empty = await source().check({ ...config, api_key: '  ' });
    assert.equal(empty.connectionStatus.status, 'FAILED');
    assert.match(empty.connectionStatus.message, /Paste a PagerDuty REST API key/);
  } finally {
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
});

test('the recorded API refuses what PagerDuty refuses: a page past 10,000 and a range over 6 months', () => {
  const api = createPagerDutyApi();
  const req = (p, q) => ({ method: 'GET', path: p, query: new URLSearchParams(q), headers: { authorization: `Token token=${api.key}`, accept: 'application/vnd.pagerduty+json;version=2' } });
  const deep = api.handler(req('/users', { limit: '100', offset: '9950' }));
  assert.equal(deep.status, 400);
  assert.deepEqual(deep.json.error.errors, ['Offset must be less than 10000.']);
  const wide = api.handler(req('/incidents', { since: '2025-01-01T00:00:00Z', until: '2025-12-01T00:00:00Z' }));
  assert.equal(wide.status, 400);
  assert.equal(api.handler(req('/incidents', { since: '2025-01-01T00:00:00Z', until: '2025-01-31T00:00:00Z', sort_by: 'title' })).status, 400);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-pagerduty'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-pagerduty', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['incidents', 'log_entries']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
