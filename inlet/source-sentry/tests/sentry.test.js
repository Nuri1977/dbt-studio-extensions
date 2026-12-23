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
const { createSentryApi } = require('./recorded/sentryApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { organization: 'rosetta-labs', auth_token: 'sntryu_recorded-sentry-token', issue_query: '', lookback_minutes: 60 };
const STREAMS = ['projects', 'teams', 'members', 'repositories', 'releases', 'issues', 'events'];
const NOW = '2026-12-23T10:00:00.000Z';

// The connector's vars for a config, worked out in order as the engine does.
const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {}, now: NOW };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};

const withApi = async (fn) => {
  const api = createSentryApi();
  const server = await startApi(api.handler);
  redirect({ [api.origin]: server, 'https://de.sentry.io': server });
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

test('the organization is its slug, typed as a slug or an address', () => {
  for (const org of ['acme', ' ACME ', 'https://acme.sentry.io/', 'acme.sentry.io/issues/?project=1', 'https://sentry.io/organizations/acme/issues/', 'https://sentry.example.com/organizations/acme/']) assert.equal(varsOf({ organization: org }).slug, 'acme', org);
  assert.equal(varsOf({ organization: 'my_org-2' }).slug, 'my_org-2');
  assert.equal(varsOf({ organization: 'two words' }).slug, null);
  assert.equal(varsOf({ organization: '' }).slug, null);
});

test('the Sentry address: sentry.io by default, a region, or a self-hosted one, without /api/0', () => {
  const base = (b) => varsOf({ organization: 'a', base_url: b }).base;
  assert.equal(base(undefined), 'https://sentry.io');
  assert.equal(base(' '), 'https://sentry.io');
  assert.equal(base('https://sentry.io/'), 'https://sentry.io');
  assert.equal(base('de.sentry.io'), 'https://de.sentry.io');
  assert.equal(base('https://sentry.example.com/api/0/'), 'https://sentry.example.com');
  assert.equal(base('http://10.0.0.5:9000'), 'http://10.0.0.5:9000');
  assert.equal(base('https://example.com/sentry/'), 'https://example.com/sentry');
  assert.equal(base('ftp://example.com'), null);
  assert.equal(definition.requester.base, '{{ vars.base }}/api/0');
});

test('where issues and events start: the start date, else Days to read back from now', () => {
  assert.equal(varsOf({ organization: 'a' }).from, '2026-09-24');
  assert.equal(varsOf({ organization: 'a', days_back: 30 }).from, '2026-11-23');
  assert.equal(varsOf({ organization: 'a', start_date: '2025-01-01' }).from, '2025-01-01');
});

test('sign-in: a bearer token, which is a secret', () => {
  assert.deepEqual(definition.requester.auth, { type: 'bearer', token: '{{ config.auth_token | trim }}' });
  assert.equal(definition.spec.properties.auth_token.secret, true);
});

test('paging stops on the Link header part rel="next" with results="false"', () => {
  const stop = (link) => expr.truthy(expr.render(definition.defaults.paginate.stop, { headers: link === undefined ? {} : { link } }));
  const part = (rel, more, c) => `<https://sentry.io/api/0/organizations/acme/issues/?cursor=${c}>; rel="${rel}"; results="${more}"; cursor="${c}"`;
  assert.equal(stop(`${part('previous', 'false', '0:0:1')}, ${part('next', 'true', '0:100:0')}`), false);
  assert.equal(stop(`${part('previous', 'true', '0:0:1')}, ${part('next', 'false', '0:200:0')}`), true);
  assert.equal(stop(undefined), false);
  assert.equal(definition.defaults.paginate.type, 'link_header');
});

test('issues and events ask for a window from the saved cursor to now, to the second', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  const issues = streams.find((s) => s.name === 'issues');
  const q = issues.def.request.query;
  assert.equal(expr.render(q.start, { start: '2025-03-04T05:06:07.890Z' }), '2025-03-04T05:06:07Z');
  assert.equal(expr.render(q.end, { now: NOW }), '2026-12-23T10:00:00Z');
  assert.equal(expr.render(q.query, { config: {} }), '');
  assert.equal(expr.render(q.query, { config: { issue_query: 'is:unresolved' } }), 'is:unresolved');
  assert.deepEqual([q.sort, q.limit, q.collapse], ['date', 100, 'stats']);
  assert.equal(issues.def.incremental.cursor, 'last_seen');
  assert.equal(expr.render(issues.def.incremental.lookback, { config: {} }), '60m');
  const events = streams.find((s) => s.name === 'events');
  assert.deepEqual(events.def.slices, { type: 'parent', stream: 'projects' });
  assert.equal(expr.render(events.def.request.path, { vars: { slug: 'acme' }, slice: { parent: { slug: 'web' } } }), '/projects/acme/web/events/');
  assert.deepEqual(events.def.primaryKey, ['project_id', 'id']);
  for (const name of ['projects', 'teams', 'members', 'repositories', 'releases']) assert.equal(streams.find((s) => s.name === name).def.incremental, undefined, name);
});

test('rows: camelCase fields as snake_case columns, the count as a number, the event type and project', async () => {
  const streams = await source().streams(config);
  const issues = streams.find((s) => s.name === 'issues');
  const row = issues.toRow({ id: '1', shortId: 'PUMP-STATION-1', count: '150', userCount: 0, firstSeen: '2018-11-06T21:19:55Z', lastSeen: '2018-12-06T21:19:55Z', project: { id: '2', slug: 'pump-station' }, assignedTo: { type: 'user', id: '1', name: 'John Doe' }, metadata: { title: 'x' }, stats: { '24h': [] } }, issues.scope({}));
  assert.deepEqual([row.id, row.short_id, row.count, row.user_count, row.last_seen, row.project_slug, row.assigned_to_name], ['1', 'PUMP-STATION-1', 150, 0, '2018-12-06T21:19:55.000Z', 'pump-station', 'John Doe']);
  assert.equal('stats' in row, false);
  const events = streams.find((s) => s.name === 'events');
  const ev = events.toRow({ id: 'dfb1a2d0', eventID: 'dfb1a2d0', groupID: '1889724436', 'event.type': 'error', dateCreated: '2020-09-11T17:46:36Z', tags: [{ key: 'level', value: 'error' }] }, events.scope({ slice: { parent: { id: '49271', slug: 'pump-station' } } }));
  assert.deepEqual([ev.id, ev.project_id, ev.project_slug, ev.group_id, ev.event_type, ev.date_created], ['dfb1a2d0', '49271', 'pump-station', '1889724436', 'error', '2020-09-11T17:46:36.000Z']);
  const members = streams.find((s) => s.name === 'members');
  const m = members.toRow({ id: '57377', email: 'invite@example.com', user: null, pending: true, orgRole: 'member' }, members.scope({}));
  assert.deepEqual([m.user_id, m.pending, m.org_role], [null, true, 'member']);
});

test('Test source: signed in, a refused token, an unknown organization, a region address and settings problems', async () => {
  await withApi(async (api, server) => {
    const ok = await source().check(config);
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, 'Sentry organization rosetta-labs at https://sentry.io answered.');
    assert.equal(server.requests[0].path, '/api/0/organizations/rosetta-labs/projects/');
    assert.equal(server.requests[0].query.get('per_page'), '1');
    const refused = await source().check({ ...config, auth_token: 'nope' });
    assert.equal(refused.connectionStatus.status, 'FAILED');
    assert.match(refused.connectionStatus.message, /Sentry refused the auth token: Invalid token/);
    const unknown = await source().check({ ...config, organization: 'someone-else' });
    assert.equal(unknown.connectionStatus.status, 'FAILED');
    assert.match(unknown.connectionStatus.message, /There is no Sentry organization someone-else at https:\/\/sentry\.io .*https:\/\/de\.sentry\.io.*The requested resource does not exist/);
    const region = await source().check({ ...config, base_url: 'https://de.sentry.io/' });
    assert.equal(region.connectionStatus.status, 'SUCCEEDED');
  });
  const badOrg = await source().check({ ...config, organization: 'two words' });
  assert.equal(badOrg.connectionStatus.status, 'FAILED');
  assert.match(badOrg.connectionStatus.message, /organization is its slug/);
  const badBase = await source().check({ ...config, base_url: 'ftp://sentry.example.com' });
  assert.equal(badBase.connectionStatus.status, 'FAILED');
  assert.match(badBase.connectionStatus.message, /Sentry address is/);
});

test('the recorded API pages with a Link header whose last next part says results="false"', () => {
  const api = createSentryApi();
  const req = (cursor) => ({ method: 'GET', path: '/api/0/organizations/rosetta-labs/members/', query: new URLSearchParams(cursor ? { cursor } : {}), headers: { authorization: 'Bearer sntryu_recorded-sentry-token' } });
  const first = api.handler(req());
  assert.equal(first.json.length, 100);
  assert.match(first.headers.link, /rel="previous"; results="false"; cursor="0:0:1", <[^>]+cursor=0%3A100%3A0>; rel="next"; results="true"; cursor="0:100:0"/);
  const last = api.handler(req('0:100:0'));
  assert.equal(last.json.length, 30);
  assert.match(last.headers.link, /rel="next"; results="false"; cursor="0:200:0"/);
});

test('the connector registers with the core; issues and events incremental, the rest full refresh', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-sentry'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-sentry', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['issues', 'events']);
  assert.deepEqual(catalog.streams.find((s) => s.name === 'events').sourceDefinedPrimaryKey, [['project_id'], ['id']]);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
