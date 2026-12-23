'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { fakeApi } = require('../../core/tests/support/studio');
const { startApi, redirect } = require('../../core/tests/support/apiServer');
const core = require('../../core/main');
const { validateDefinition, loadConfigSource } = require('../../core/lib/declarative');
const expr = require('../../core/lib/expr');
const hooks = require('../hooks');
const connector = require('../main');
const definition = require('../connector.json');
const { createNewRelicApi, KEY, ACCOUNT } = require('./recorded/newRelicApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'), { hooks });
const config = { region: 'US', api_key: KEY, account_id: ACCOUNT, start_date: '2025-01-01', lookback_hours: 24, include_users: true };
const STREAMS = ['accounts', 'entities', 'dashboards', 'synthetic_monitors', 'alert_policies', 'nrql_conditions', 'issues', 'incidents', 'authentication_domains', 'users'];
const NOW = '2026-12-23T10:00:00.000Z';

// The connector's vars for a config, worked out in order as the engine does.
const varsOf = (cfg, now = NOW) => {
  const scope = { config: cfg, vars: {}, now };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope, hooks);
  return scope.vars;
};
const assertsFor = (cfg) => definition.assert.filter((a) => expr.truthy(expr.render(a.when, { config: cfg, vars: varsOf(cfg) }, hooks))).map((a) => a.message);

const withApi = async (origin, fn) => {
  const api = createNewRelicApi({ start: Date.parse('2026-12-13') });
  const server = await startApi(api.handler);
  redirect({ [origin]: server });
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

test('region: US or EU endpoint; the user key in the API-Key header, trimmed and secret', () => {
  assert.equal(varsOf({ region: 'US' }).base, 'https://api.newrelic.com');
  assert.equal(varsOf({}).base, 'https://api.newrelic.com');
  assert.equal(varsOf({ region: 'EU' }).base, 'https://api.eu.newrelic.com');
  assert.equal(definition.requester.base, '{{ vars.base }}');
  assert.deepEqual(definition.requester.auth, { type: 'header', name: 'API-Key', value: '{{ vars.api_key }}' });
  assert.equal(varsOf({ api_key: ' NRAK-abc ' }).api_key, 'NRAK-abc');
  assert.equal(definition.spec.properties.api_key.secret, true);
  assert.deepEqual(definition.spec.required, ['region', 'api_key', 'account_id']);
  assert.deepEqual(definition.spec.properties.region.enum, ['US', 'EU']);
});

test('settings problems: no key, a key of another kind, no account ID', () => {
  assert.deepEqual(assertsFor(config), []);
  assert.match(assertsFor({ ...config, api_key: ' ' })[0], /Paste a New Relic user key/);
  for (const key of ['NRII-abc', 'NRJS-abc', 'abcdef0123456789abcdef0123456789abcdNRAL']) assert.match(assertsFor({ ...config, api_key: key })[0], /not a user key/, key);
  assert.match(assertsFor({ ...config, account_id: undefined })[0], /account ID/);
  assert.match(assertsFor({ ...config, account_id: 0 })[0], /account ID/);
});

test('entity search: kept to the account, with the optional filter added', () => {
  assert.equal(varsOf(config).account_query, `accountId = ${ACCOUNT}`);
  assert.equal(varsOf(config).entity_query, `accountId = ${ACCOUNT}`);
  assert.equal(varsOf({ ...config, entity_query: "  domain = 'APM' " }).entity_query, `accountId = ${ACCOUNT} AND (domain = 'APM')`);
  const dashboards = definition.streams.find((s) => s.name === 'dashboards');
  const monitors = definition.streams.find((s) => s.name === 'synthetic_monitors');
  assert.equal(expr.render(dashboards.request.json.variables.query, { vars: varsOf(config) }), `accountId = ${ACCOUNT} AND type = 'DASHBOARD'`);
  assert.equal(expr.render(monitors.request.json.variables.query, { vars: varsOf(config) }), `accountId = ${ACCOUNT} AND domain = 'SYNTH' AND type = 'MONITOR'`);
});

test('every list pages with cursor and nextCursor; accounts is one answer', () => {
  for (const s of definition.streams) {
    if (s.name === 'accounts') {
      assert.equal(s.paginate.type, 'none');
      continue; // eslint-disable-line no-continue
    }
    assert.equal(s.paginate.type, 'token', s.name);
    assert.match(s.paginate.token, /nextCursor/, s.name);
    assert.match(s.request.json.query, /\(cursor: \$cursor/, s.name);
    assert.equal(s.request.json.variables.cursor, '{{ page.token }}', s.name);
  }
});

test('issues and incidents: a timeWindow of epoch milliseconds for each week, the opt-in header, incremental on updated_at', () => {
  for (const name of ['issues', 'incidents']) {
    const s = definition.streams.find((x) => x.name === name);
    const q = expr.render(s.request.json.query, { slice: { start: '2026-12-01T00:00:00.000Z', end: '2026-12-08T00:00:00.000Z' } });
    assert.match(q, new RegExp(`${name} \\(cursor: \\$cursor, timeWindow: \\{ startTime: ${Date.parse('2026-12-01T00:00:00Z')}, endTime: ${Date.parse('2026-12-08T00:00:00Z')} \\}\\)`));
    assert.equal(s.request.headers['nerd-graph-unsafe-experimental-opt-in'], 'AiIssues');
    assert.deepEqual(s.slices, { type: 'time_windows', from: '{{ start }}', to: '{{ now }}', step: '7d' });
    assert.equal(s.incremental.cursor, 'updated_at');
    assert.equal(s.dedupe, true);
  }
  assert.equal(varsOf(config).issues_start, '2025-01-01');
  assert.equal(varsOf({ ...config, start_date: '' }).issues_start, '2026-11-23');
});

test('the read-again hours move the start of an incremental read back', async () => {
  const issues = (await source().streams(config)).find((s) => s.name === 'issues');
  assert.equal(issues.startOf('incremental', { updated_at: '2026-12-20T12:00:00.000Z' }), '2026-12-19T12:00:00.000Z');
  assert.equal(issues.startOf('full_refresh', null), '2025-01-01');
});

test('nrData: data, or an error for an errors list (settings errors marked)', () => {
  assert.deepEqual(hooks.nrData({ data: { actor: {} } }), { actor: {} });
  assert.deepEqual(hooks.nrData(null), {});
  assert.throws(() => hooks.nrData({ data: null, errors: [{ message: 'Invalid API key', extensions: { errorClass: 'UNAUTHORIZED' } }] }), (e) => /New Relic answered: Invalid API key \(UNAUTHORIZED\)/.test(e.message) && e.failureType === 'config_error');
  assert.throws(() => hooks.nrData({ errors: [{ message: 'Server error' }] }), (e) => /Server error/.test(e.message) && e.failureType === undefined);
});

test('nrTime, nrText, nrTags, nrDomainUsers', () => {
  assert.equal(hooks.nrTime(1651058532782), 1651058532782);
  assert.equal(hooks.nrTime('1651058532782'), 1651058532782);
  assert.equal(hooks.nrTime('2026-01-01T00:00:00Z'), '2026-01-01T00:00:00Z');
  assert.equal(hooks.nrTime(null), null);
  assert.equal(hooks.nrText(['a', null, 'b']), 'a; b');
  assert.equal(hooks.nrText([]), null);
  assert.equal(hooks.nrText('one'), 'one');
  assert.equal(hooks.nrText(undefined), null);
  assert.deepEqual(hooks.nrTags([{ key: 'env', values: ['prod'] }, { key: 'team', values: ['a', 'b'] }, { values: ['x'] }]), { env: 'prod', team: ['a', 'b'] });
  assert.equal(hooks.nrTags(null), null);
  const users = { users: [{ id: '1' }], nextCursor: 'c' };
  assert.deepEqual(hooks.nrDomainUsers({ data: { actor: { organization: { userManagement: { authenticationDomains: { authenticationDomains: [{ id: 'd', users }] } } } } } }), users);
  assert.deepEqual(hooks.nrDomainUsers({ data: { actor: { organization: { userManagement: { authenticationDomains: { authenticationDomains: [] } } } } } }), { users: [], nextCursor: null });
});

test('rows: an issue\'s title list, epoch milliseconds and lists; an incident\'s plain text', async () => {
  const streams = await source().streams(config);
  const issues = streams.find((s) => s.name === 'issues');
  const row = issues.toRow({ issueId: 'i1', title: ['High CPU'], description: ['Condition 1', 'Condition 2'], priority: 'CRITICAL', state: 'ACTIVATED', entityGuids: ['g1'], accountIds: [ACCOUNT], createdAt: 1767225600000, updatedAt: '1767229200000', closedAt: null }, {});
  assert.deepEqual([row.issue_id, row.title, row.description, row.entity_guids, row.created_at, row.updated_at, row.closed_at], ['i1', 'High CPU', 'Condition 1; Condition 2', ['g1'], '2026-01-01T00:00:00.000Z', '2026-01-01T01:00:00.000Z', null]);
  const incidents = streams.find((s) => s.name === 'incidents');
  const inc = incidents.toRow({ incidentId: 'n1', title: 'Breached', entityGuids: 'g1', entityNames: 'web', policyIds: ['1'], conditionFamilyId: 42, createdAt: 1767225600000, updatedAt: 1767225600000 }, {});
  assert.deepEqual([inc.title, inc.entity_guid, inc.entity_name, inc.condition_family_id, inc.policy_ids], ['Breached', 'g1', 'web', '42', ['1']]);
  const users = streams.find((s) => s.name === 'users');
  const u = users.toRow({ id: '5', type: { id: '1', displayName: 'Core' }, groups: { groups: [{ displayName: 'Admin' }] }, pendingUpgradeRequest: null }, { slice: { parent: { id: 'dom' } } });
  assert.deepEqual([u.authentication_domain_id, u.type, u.groups, u.requested_user_type], ['dom', 'Core', ['Admin'], null]);
});

test('Test source: signed in, an account the user cannot read, settings problems', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  await withApi('https://api.newrelic.com', async (_, server) => {
    const ok = await coreApi.invoke('inlet:check', 'source', 'source-new-relic', config);
    assert.equal(ok.status, 'SUCCEEDED', ok.message);
    assert.equal(ok.message, `Signed in to New Relic (US) as user1@example.com; reading account Rosetta Production (${ACCOUNT}).`);
    const noAccount = await coreApi.invoke('inlet:check', 'source', 'source-new-relic', { ...config, account_id: 99 });
    assert.equal(noAccount.status, 'FAILED');
    assert.match(noAccount.message, /user1@example\.com\) cannot read account 99: Account 99 not found or access denied/);
    const license = await coreApi.invoke('inlet:check', 'source', 'source-new-relic', { ...config, api_key: 'NRII-ingest' });
    assert.equal(license.status, 'FAILED');
    assert.match(license.message, /not a user key/);
    assert.ok(server.requests.every((r) => r.headers['api-key'] === KEY), 'a key of another kind is never sent');
  });
  api.dispose();
  coreApi.dispose();
});

test('the connector registers with the core; users can be left out', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-new-relic'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-new-relic', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['issues', 'incidents']);
  const noUsers = await coreApi.invoke('inlet:discover', 'source-new-relic', { ...config, include_users: false });
  assert.deepEqual(noUsers.streams.map((s) => s.name), STREAMS.slice(0, 8));
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
