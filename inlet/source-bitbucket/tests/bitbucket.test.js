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
const { createBitbucketApi, ORIGIN } = require('./recorded/bitbucketApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { workspace: 'acme', email: 'me@example.com', token: 't', start_date: '2025-01-01', lookback_hours: 24 };
const STREAMS = ['repositories', 'projects', 'workspace_members', 'pull_requests', 'issues', 'commits', 'pipelines', 'branches'];

// The connector's vars for a config, worked out in order as the engine does.
const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {} };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};

const withApi = async (fn) => {
  const api = createBitbucketApi();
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

test('the workspace is the first part of the address, typed either way', () => {
  for (const workspace of ['acme', 'ACME ', 'https://bitbucket.org/acme', 'https://bitbucket.org/acme/api/src/main/', 'bitbucket.org/acme/']) assert.equal(varsOf({ workspace }).workspace, 'acme', workspace);
  assert.equal(varsOf({ workspace: 'not a workspace' }).workspace, null);
  assert.equal(varsOf({}).workspace, null);
});

test('repositories: slugs separated by commas, any case and spacing; empty for all', () => {
  assert.deepEqual(varsOf({ workspace: 'a', repositories: ' API, web ,, infra' }).repos, ['api', 'web', 'infra']);
  assert.deepEqual(varsOf({ workspace: 'a' }).repos, []);
  assert.deepEqual(varsOf({ workspace: 'a', repositories: '' }).repos, []);
});

test('sign-in: Basic with the email and API token, else a Bearer token; the token is a secret', () => {
  assert.equal(varsOf({ email: ' me@example.com ', token: ' t ' }).auth, 'basic');
  assert.equal(varsOf({ email: ' me@example.com ', token: ' t ' }).token, 't');
  assert.equal(varsOf({ email: '', token: 't' }).auth, 'bearer');
  assert.equal(varsOf({ token: 't' }).auth, 'bearer');
  assert.deepEqual(definition.requester.auth.cases.basic, { type: 'basic', username: '{{ vars.email }}', password: '{{ vars.token }}' });
  assert.deepEqual(definition.requester.auth.cases.bearer, { type: 'bearer', token: '{{ vars.token }}' });
  assert.equal(definition.spec.properties.token.secret, true);
  assert.equal(definition.requester.base, 'https://api.bitbucket.org/2.0');
});

test('error text: the message with its detail, or the message alone', () => {
  const [withDetail, message] = definition.requester.error;
  assert.equal(expr.render(withDetail, { response: { type: 'error', error: { message: 'Invalid query', detail: 'Could not parse' } } }), 'Invalid query: Could not parse');
  assert.equal(expr.render(withDetail, { response: { type: 'error', error: { message: 'Resource not found' } } }), null);
  assert.equal(expr.render(message, { response: { type: 'error', error: { message: 'Resource not found' } } }), 'Resource not found');
});

test('pull requests and issues ask for changes since the cursor with q, oldest first, all states', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  const prs = streams.find((s) => s.name === 'pull_requests');
  const q = prs.def.request.query;
  assert.equal(expr.render(q.q, { start: '2025-01-01' }), 'updated_on >= 2025-01-01T00:00:00.000+00:00');
  assert.equal(expr.render(q.q, { start: '2025-03-04T05:06:07.890Z' }), 'updated_on >= 2025-03-04T05:06:07.890+00:00');
  assert.equal(expr.render(q.q, { start: null }), null);
  assert.equal(q.sort, 'updated_on');
  assert.equal(q.pagelen, 50, 'pull requests page at most 50');
  assert.deepEqual(q.state, ['OPEN', 'MERGED', 'DECLINED', 'SUPERSEDED']);
  assert.deepEqual(prs.def.primaryKey, ['repository', 'id']);
  assert.equal(prs.def.incremental.cursor, 'updated_on');
  assert.equal(prs.def.incremental.sorted, true);
  assert.equal(expr.render(prs.def.incremental.lookback, { config }), '24h');
  const issues = streams.find((s) => s.name === 'issues');
  assert.equal(issues.def.slices.where, '{{ record.has_issues == true }}');
  assert.equal(issues.def.request.query.pagelen, 100);
});

test('commits and pipelines come newest first: they stop at the start and keep nothing older', async () => {
  const streams = await source().streams(config);
  for (const [name, field] of [['commits', 'date'], ['pipelines', 'created_on']]) {
    const s = streams.find((x) => x.name === name);
    assert.equal(s.def.incremental.cursor, field);
    assert.equal(s.def.incremental.filter, true);
    const stop = (values, start) => expr.render(s.def.paginate.stop, { start, response: { values } });
    assert.equal(stop([{ [field]: '2025-02-01T00:00:00.000000+00:00' }, { [field]: '2024-12-31T23:00:00.000000+00:00' }], '2025-01-01'), true);
    assert.equal(stop([{ [field]: '2025-02-01T00:00:00.000000+00:00' }], '2025-01-01'), false);
    assert.equal(stop([], '2025-01-01'), false);
    assert.ok(!stop([{ [field]: '2020-01-01T00:00:00+00:00' }], null));
    const keep = (record, start) => selectRecords({ values: [record] }, s.def.records, { start, vars: {} }, {}, {}).length;
    assert.equal(keep({ [field]: '2024-12-31T23:59:59.000000+00:00' }, '2025-01-01'), 0);
    assert.equal(keep({ [field]: '2025-01-01T00:00:00.000000+00:00' }, '2025-01-01'), 1);
    assert.equal(keep({ [field]: '2001-01-01T00:00:00+00:00' }, null), 1);
  }
  assert.equal(streams.find((x) => x.name === 'pipelines').def.request.query.sort, '-created_on');
});

test('rows: nested users, branches and links become columns; the repository comes from the parent', async () => {
  const streams = await source().streams(config);
  const prs = streams.find((s) => s.name === 'pull_requests');
  const body = { pagelen: 50, size: 1, page: 1, values: [{ type: 'pullrequest', id: 7, title: 'Fix', state: 'MERGED', author: { uuid: '{u1}', display_name: 'Ana' }, source: { branch: { name: 'fix' }, commit: { hash: 'aaa' }, repository: { full_name: 'acme/api' } }, destination: { branch: { name: 'main' }, commit: { hash: 'bbb' } }, merge_commit: { hash: 'ccc' }, comment_count: 2, created_on: '2025-01-01T10:00:00.123456+00:00', updated_on: '2025-01-02T10:00:00.000000+00:00', links: { html: { href: 'https://bitbucket.org/acme/api/pull-requests/7' } }, extra: 1 }] };
  const found = selectRecords(body, prs.def.records, {}, {}, {});
  const row = prs.toRow(found[0].record, { slice: { parent: { full_name: 'acme/api', slug: 'api' } } });
  assert.deepEqual([row.repository, row.id, row.state, row.author_display_name, row.source_branch, row.destination_commit, row.merge_commit, row.comment_count], ['acme/api', 7, 'MERGED', 'Ana', 'fix', 'bbb', 'ccc', 2]);
  assert.equal(row.created_on, '2025-01-01T10:00:00.123Z');
  assert.equal(row.html_url, 'https://bitbucket.org/acme/api/pull-requests/7');
  assert.equal('extra' in row, false);
  const commits = streams.find((s) => s.name === 'commits');
  const c = commits.toRow({ hash: 'h1', date: '2025-01-01T00:00:00+00:00', author: { raw: 'A <a@example.com>' }, parents: [{ hash: 'p1' }, { hash: 'p2' }] }, { slice: { parent: { full_name: 'acme/api' } } });
  assert.deepEqual([c.repository, c.hash, c.author_raw, c.author_uuid, c.parents], ['acme/api', 'h1', 'A <a@example.com>', null, ['p1', 'p2']]);
  const members = streams.find((s) => s.name === 'workspace_members');
  assert.equal(members.primaryKey[0], 'user_uuid');
});

test('only the named repositories are read, and the parent slices follow', async () => {
  const repos = (await source().streams({ ...config, repositories: 'api' })).find((s) => s.name === 'repositories');
  const body = { values: [{ slug: 'api', uuid: '{1}' }, { slug: 'web', uuid: '{2}' }] };
  const scope = { vars: varsOf({ ...config, repositories: 'api' }) };
  assert.deepEqual(selectRecords(body, repos.def.records, scope, {}, {}).map((f) => f.record.slug), ['api']);
  const all = { vars: varsOf(config) };
  assert.deepEqual(selectRecords(body, repos.def.records, all, {}, {}).map((f) => f.record.slug), ['api', 'web']);
});

test('Test source: Basic or Bearer, a refused token, a wrong workspace and bad settings', async () => {
  await withApi(async (api, server) => {
    const ok = await source().check({ ...config, workspace: api.workspace, email: api.email, token: api.apiToken });
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.match(ok.connectionStatus.message, /workspace rosetta-test answered with 4 repositories; every repository will be read/);
    assert.equal(server.requests[0].path, '/2.0/repositories/rosetta-test');
    assert.equal(server.requests[0].query.get('pagelen'), '1');
    const bearer = await source().check({ workspace: api.workspace, token: api.accessToken, repositories: 'api,web' });
    assert.equal(bearer.connectionStatus.status, 'SUCCEEDED', bearer.connectionStatus.message);
    assert.match(bearer.connectionStatus.message, /2 named to read/);
    assert.equal(server.requests[server.requests.length - 1].headers.authorization, `Bearer ${api.accessToken}`);
    const refused = await source().check({ workspace: api.workspace, token: 'nope' });
    assert.equal(refused.connectionStatus.status, 'FAILED');
    assert.match(refused.connectionStatus.message, /Bitbucket refused the token \(Unauthorized/);
    const missing = await source().check({ ...config, workspace: 'elsewhere', email: api.email, token: api.apiToken });
    assert.equal(missing.connectionStatus.status, 'FAILED');
    assert.match(missing.connectionStatus.message, /no Bitbucket workspace elsewhere that this token can see \(No workspace with identifier 'elsewhere'\.\)/);
    const badWorkspace = await source().check({ ...config, workspace: 'a b' });
    assert.match(badWorkspace.connectionStatus.message, /first part after bitbucket\.org\//);
    const badRepos = await source().check({ ...config, repositories: 'acme/api' });
    assert.match(badRepos.connectionStatus.message, /Write each repository as its slug/);
    const noToken = await source().check({ ...config, token: ' ' });
    assert.match(noToken.connectionStatus.message, /Paste a Bitbucket API token/);
  });
});

test('the recorded API answers like Bitbucket: OPEN pull requests by default, 404 without an issue tracker, a bad q refused', () => {
  const api = createBitbucketApi();
  const req = (p, q = {}) => ({ method: 'GET', path: `/2.0${p}`, query: new URLSearchParams(q), headers: { authorization: `Bearer ${api.accessToken}` } });
  assert.equal(api.handler(req('/repositories/rosetta-test')).json.size, 4);
  const open = api.handler(req('/repositories/rosetta-test/api/pullrequests', { pagelen: '50' }));
  assert.ok(open.json.values.every((p) => p.state === 'OPEN'));
  assert.equal(api.handler(req('/repositories/rosetta-test/web/issues')).status, 404);
  assert.equal(api.handler(req('/repositories/rosetta-test/api/issues', { q: 'title ~ "x"' })).status, 400);
  assert.equal(api.handler(req('/repositories/rosetta-test/api/pullrequests')).status, 429, 'the fifth request is rate limited');
  assert.equal(api.handler(req('/repositories/rosetta-test/api/pullrequests', { pagelen: '100' })).json.pagelen, 50);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-bitbucket'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-bitbucket', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['pull_requests', 'issues', 'commits', 'pipelines']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
