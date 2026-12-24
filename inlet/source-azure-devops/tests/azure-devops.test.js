'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { fakeApi } = require('../../core/tests/support/studio');
const { startApi, redirect } = require('../../core/tests/support/apiServer');
const core = require('../../core/main');
const { validateDefinition, loadConfigSource } = require('../../core/lib/declarative');
const connector = require('../main');
const hooks = require('../hooks');
const definition = require('../connector.json');
const { createAzureDevopsApi, ORIGIN, VSSPS } = require('./recorded/azureDevopsApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'), { hooks });
const STREAMS = ['projects', 'teams', 'team_iterations', 'repositories', 'pull_requests', 'commits', 'pushes', 'build_definitions', 'builds', 'work_items', 'users'];
test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
});

test('organization: the name, or any address of it', () => {
  for (const text of ['acme', ' acme ', 'https://dev.azure.com/acme', 'https://dev.azure.com/acme/', 'dev.azure.com/acme/Payments/_git/api', 'https://acme.visualstudio.com', 'acme.visualstudio.com/DefaultCollection']) {
    assert.equal(hooks.organization(text), 'acme', text);
  }
  assert.equal(hooks.organization(''), null);
  assert.equal(hooks.organization('https://dev.azure.com/'), null);
  assert.equal(definition.requester.base, 'https://dev.azure.com/{{ vars.org }}');
});

test('sign-in: the personal access token as basic auth with an empty user name, trimmed and secret', () => {
  assert.deepEqual(definition.requester.auth, { type: 'basic', username: '', password: '{{ vars.token }}' });
  assert.equal(definition.spec.properties.personal_access_token.secret, true);
});

test('projects: names split on commas and new lines, compared in any case; empty means every project', () => {
  assert.deepEqual(hooks.names('Payments, web\nPAYMENTS,,\n'), ['Payments', 'web']);
  assert.equal(hooks.wanted('Web', ['web']), true);
  assert.equal(hooks.wanted('Archive', ['web']), false);
  assert.equal(hooks.wanted('Archive', []), true);
});

test('WIQL times: UTC to the second; a day is its midnight', () => {
  assert.equal(hooks.wiqlTime('2026-01-02'), '2026-01-02T00:00:00Z');
  assert.equal(hooks.wiqlTime('2026-01-02T03:04:05.678+01:00'), '2026-01-02T02:04:05Z');
  assert.equal(hooks.wiqlTime(null), '1970-01-01T00:00:00Z');
});

test('streams and their incremental cursors', async () => {
  const streams = await source().streams({ organization: 'acme', personal_access_token: 't' });
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  assert.deepEqual(streams.filter((s) => s.def.incremental).map((s) => [s.name, s.def.incremental.cursor]), [['commits', 'committer_date'], ['pushes', 'date'], ['builds', 'finish_time'], ['work_items', 'changed_date']]);
  const builds = streams.find((s) => s.name === 'builds').def;
  assert.equal(builds.request.query.statusFilter, 'completed');
  assert.equal(builds.request.query.queryOrder, 'finishTimeAscending');
  assert.equal(streams.find((s) => s.name === 'work_items').def.dedupe, true);
});

test('work items: windows from the last changed date when a query is full, batches of at most the batch size', async () => {
  const saved = { ...hooks.limits };
  hooks.limits.wiql = 3;
  hooks.limits.batch = 2;
  const items = [1, 2, 3, 4, 5].map((id) => ({ id, fields: { 'System.ChangedDate': `2026-01-0${id}T00:00:00Z` } }));
  const sent = [];
  const send = async (req) => {
    sent.push(req);
    if (req.path.endsWith('/wiql')) {
      const from = /'([^']+)'/.exec(req.json.query)[1];
      const ids = items.filter((w) => w.fields['System.ChangedDate'] >= from).slice(0, hooks.limits.wiql).map((w) => ({ id: w.id }));
      return { body: { workItems: ids } };
    }
    return { body: { value: items.filter((w) => req.json.ids.includes(w.id)) } };
  };
  try {
    const out = [];
    for await (const w of hooks.readWorkItems({ start: '2026-01-01', slice: { parent: { id: 'p1', name: 'P' } }, send })) out.push(w.id);
    assert.deepEqual(out, [1, 2, 3, 3, 4, 5, 5], 'the item at each window edge is read twice (the stream dedupes)');
    const wiql = sent.filter((r) => r.path.endsWith('/wiql'));
    assert.deepEqual(wiql.map((r) => /'([^']+)'/.exec(r.json.query)[1]), ['2026-01-01T00:00:00Z', '2026-01-03T00:00:00Z', '2026-01-05T00:00:00Z']);
    assert.ok(sent.filter((r) => r.path.endsWith('/workitemsbatch')).every((r) => r.json.ids.length <= 2 && r.json.errorPolicy === 'omit'));
    // More than a query's limit on one changed date: stop rather than skip.
    for (const w of items) w.fields['System.ChangedDate'] = '2026-01-01T00:00:00Z';
    await assert.rejects(async () => { for await (const _ of hooks.readWorkItems({ start: '2026-01-01', slice: { parent: { id: 'p1', name: 'P' } }, send })); }, /at most 3 work items at a time/); // eslint-disable-line no-unused-vars, no-empty
  } finally {
    Object.assign(hooks.limits, saved);
  }
});

test('Test source: signed in, refused token and bad settings', async () => {
  const api = createAzureDevopsApi();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server, [VSSPS]: server });
  try {
    const cfg = { organization: 'rosetta-test', personal_access_token: api.pat };
    const ok = await source().check(cfg);
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.match(ok.connectionStatus.message, /^Signed in to the Azure DevOps organization rosetta-test as /);
    const refused = await source().check({ ...cfg, personal_access_token: 'wrong' });
    assert.equal(refused.connectionStatus.status, 'FAILED');
    assert.match(refused.connectionStatus.message, /Azure DevOps refused the personal access token for the organization rosetta-test/);
    assert.match((await source().check({ ...cfg, organization: '' })).connectionStatus.message, /The organization is the name in your Azure DevOps address/);
    assert.match((await source().check({ ...cfg, personal_access_token: ' ' })).connectionStatus.message, /Paste an Azure DevOps personal access token/);
  } finally {
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-azure-devops'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-azure-devops', { organization: 'acme', personal_access_token: 't' });
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
