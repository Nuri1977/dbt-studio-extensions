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
const { createHelpScoutApi, ORIGIN } = require('./recorded/helpScoutApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { app_id: 'id', app_secret: 's', start_date: '2025-01-01', lookback_hours: 1 };
const STREAMS = ['conversations', 'threads', 'customers', 'mailboxes', 'mailbox_folders', 'users', 'teams', 'tags', 'workflows'];

// The connector's vars for a config, worked out in order as the engine does.
const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {} };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};

const withApi = async (fn) => {
  const api = createHelpScoutApi();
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

test('sign-in: an app ID and secret exchanged for a token (client credentials); the secret is a secret', () => {
  assert.deepEqual(definition.requester.auth, { type: 'client_credentials', tokenUrl: 'https://api.helpscout.net/v2/oauth2/token', clientId: '{{ vars.app_id }}', clientSecret: '{{ vars.app_secret }}' });
  assert.equal(definition.spec.properties.app_secret.secret, true);
  assert.equal(definition.spec.properties.app_id.secret, undefined);
  assert.equal(varsOf({ app_id: ' a ', app_secret: ' b ' }).app_id, 'a');
  assert.equal(varsOf({ app_id: ' a ', app_secret: ' b ' }).app_secret, 'b');
  assert.equal(definition.requester.base, 'https://api.helpscout.net');
});

test('inbox IDs: numbers separated by commas, any spacing; empty for all', () => {
  assert.deepEqual(varsOf({ inbox_ids: ' 101, 102 ,,7' }).inboxes, ['101', '102', '7']);
  assert.deepEqual(varsOf({}).inboxes, []);
  assert.deepEqual(varsOf({ inbox_ids: '' }).inboxes, []);
});

test('error text: the message with its first field error, or the message alone', () => {
  const [withField, message, description] = definition.requester.error;
  const body = { logRef: 'x', message: 'Bad request', _embedded: { errors: [{ path: 'modifiedSince', message: 'must be a date' }] } };
  assert.equal(expr.render(withField, { response: body }), 'Bad request (modifiedSince: must be a date)');
  assert.equal(expr.render(withField, { response: { message: 'Not found' } }), null);
  assert.equal(expr.render(message, { response: { message: 'Not found' } }), 'Not found');
  assert.equal(expr.render(description, { response: { error: 'invalid_client', error_description: 'Invalid client credentials' } }), 'Invalid client credentials');
});

test('conversations and threads: v3 typed filters, every status, modifiedSince to the second, the cursor link', async () => {
  const streams = await source().streams({ ...config, inbox_ids: '101,102' });
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  for (const name of ['conversations', 'threads']) {
    const s = streams.find((x) => x.name === name);
    const q = s.def.request.query;
    assert.equal(s.def.request.path, '/v3/conversations');
    assert.equal(q.status, 'all');
    assert.equal(q.sortField, 'createdAt');
    assert.equal(q.sortOrder, 'asc');
    assert.equal(q.page, undefined, 'v3 refuses page');
    assert.equal(expr.render(q.inboxId, { vars: varsOf({ inbox_ids: '101,102' }) }), '101,102');
    assert.equal(expr.render(q.inboxId, { vars: varsOf({}) }), null);
    assert.equal(expr.render(q.modifiedSince, { start: '2025-01-01' }), '2025-01-01T00:00:00Z');
    assert.equal(expr.render(q.modifiedSince, { start: '2025-03-04T05:06:07.890Z' }), '2025-03-04T05:06:07Z');
    assert.equal(expr.render(q.modifiedSince, { start: null }), null);
    assert.equal(s.def.paginate.type, 'next_url');
    assert.equal(expr.render(s.def.paginate.url, { response: { _links: { next: { href: 'https://api.helpscout.net/v3/conversations?cursor=abc' } } } }), 'https://api.helpscout.net/v3/conversations?cursor=abc');
    assert.equal(expr.render(s.def.paginate.url, { response: { _links: { self: {} } } }), null);
    assert.equal(s.def.incremental.cursor, 'synced_at');
    assert.equal(expr.render(s.def.incremental.lookback, { config }), '1h');
    assert.equal(expr.render(s.def.incremental.lookback, { config: {} }), '1h');
  }
  assert.equal(streams.find((x) => x.name === 'threads').def.request.query.embed, 'threads');
  assert.equal(streams.find((x) => x.name === 'conversations').def.request.query.embed, undefined);
});

test('rows: nested people, tags and the hidden change time; threads carry their conversation', async () => {
  const streams = await source().streams(config);
  const convs = streams.find((s) => s.name === 'conversations');
  const body = { _embedded: { conversations: [{ id: 10, number: 12, threads: 2, type: 'email', folderId: 11, status: 'closed', state: 'published', subject: 'Help', mailboxId: 13, assignee: { id: 99, type: 'user', email: 'a@example.com' }, createdBy: { id: 12, type: 'customer' }, createdAt: '2012-03-15T22:46:22Z', closedBy: 14, closedAt: '2012-03-16T14:07:23Z', userUpdatedAt: '2012-03-16T14:07:23Z', customerWaitingSince: { time: '2012-07-24T20:18:33Z' }, source: { type: 'email', via: 'customer' }, tags: [{ id: 1, tag: 'vip' }], primaryCustomer: { id: 7, email: 'rob@acme.com' }, customFields: [{ id: 8, name: 'Plan', text: 'Free' }], _embedded: { threads: [{ id: 1, type: 'customer', createdAt: '2012-03-15T22:46:22Z', customer: { id: 7 } }, { id: 2, type: 'message', rating: { rating: 'great' }, _embedded: { attachments: [{ id: 3 }] } }] }, extra: 1 }] } };
  const found = selectRecords(body, convs.def.records, {}, {}, {});
  const row = convs.toRow(found[0].record, { now: '2026-01-01T00:00:00.000Z' });
  assert.deepEqual([row.id, row.mailbox_id, row.folder_id, row.assignee_id, row.created_by_type, row.primary_customer_email, row.closed_by, row.tags], [10, 13, 11, 99, 'customer', 'rob@acme.com', 14, ['vip']]);
  assert.equal(row.customer_waiting_since, '2012-07-24T20:18:33.000Z');
  assert.equal(row.synced_at, '2026-01-01T00:00:00.000Z');
  assert.deepEqual(row.custom_fields, [{ id: 8, name: 'Plan', text: 'Free' }]);
  assert.equal('extra' in row, false);
  const threads = streams.find((s) => s.name === 'threads');
  const tfound = selectRecords(body, threads.def.records, {}, {}, {});
  assert.equal(tfound.length, 2);
  const t = threads.toRow(tfound[1].record, { parent: tfound[1].parent, now: '2026-01-01T00:00:00.000Z' });
  assert.deepEqual([t.id, t.conversation_id, t.mailbox_id, t.type, t.rating, t.attachment_count], [2, 10, 13, 'message', 'great', 1]);
  const customers = streams.find((s) => s.name === 'customers');
  assert.equal(customers.def.incremental.cursor, 'updated_at');
  assert.equal(customers.def.request.query.page, undefined);
  const c = customers.toRow({ id: 1, firstName: 'V', updatedAt: '2012-07-24T20:18:33Z', _embedded: { emails: [{ id: 1, value: 'v@example.com', type: 'work' }, { id: 2, value: 'w@example.com' }] } }, {});
  assert.deepEqual([c.first_name, c.email, c.emails, c.phones], ['V', 'v@example.com', ['v@example.com', 'w@example.com'], []]);
});

test('v2 lists page by number and stop at the last page', async () => {
  const streams = await source().streams(config);
  const users = streams.find((s) => s.name === 'users');
  assert.equal(users.def.paginate.type, 'page_number');
  const stop = (page) => expr.render(users.def.paginate.stop, { response: { page } });
  assert.equal(stop({ number: 1, totalPages: 2 }), false);
  assert.equal(stop({ number: 2, totalPages: 2 }), true);
  assert.equal(stop({ number: 1, totalPages: 0 }), true);
  assert.equal(expr.render(users.def.request.query.page, { page: { number: 3 } }), 3);
  const folders = streams.find((s) => s.name === 'mailbox_folders');
  assert.deepEqual(folders.def.slices, { type: 'parent', stream: 'mailboxes' });
  assert.deepEqual(folders.primaryKey, ['mailbox_id', 'id']);
});

test('Test source: signed in, a refused secret, bad settings', async () => {
  await withApi(async (api, server) => {
    const ok = await source().check({ app_id: api.appId, app_secret: api.appSecret });
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.match(ok.connectionStatus.message, /Signed in to Help Scout as First1 Last1 \(person1@example\.com\); conversations of every inbox will be read\./);
    assert.equal(server.requests[0].path, '/v2/oauth2/token');
    assert.deepEqual(server.requests[0].body, { grant_type: 'client_credentials', client_id: api.appId, client_secret: api.appSecret });
    assert.equal(server.requests[1].path, '/v2/users/me');
    assert.equal(server.requests[1].headers.authorization, `Bearer ${api.token}`);
    const named = await source().check({ app_id: api.appId, app_secret: api.appSecret, inbox_ids: '101' });
    assert.match(named.connectionStatus.message, /conversations of 1 inboxes will be read/);
    const refused = await source().check({ app_id: api.appId, app_secret: 'nope' });
    assert.equal(refused.connectionStatus.status, 'FAILED');
    assert.match(refused.connectionStatus.message, /Help Scout refused the App ID and App Secret \(Invalid client credentials\)/);
    const empty = await source().check({ app_id: ' ', app_secret: 'x' });
    assert.match(empty.connectionStatus.message, /Paste the App ID and App Secret/);
    const badInbox = await source().check({ app_id: 'a', app_secret: 'b', inbox_ids: 'Support' });
    assert.match(badInbox.connectionStatus.message, /Write each inbox as its ID/);
  });
});

test('the recorded API answers like Help Scout: v2 names and millisecond times refused, the cursor tied to its sort', () => {
  const api = createHelpScoutApi();
  const req = (p, q = {}) => ({ method: 'GET', path: p, query: new URLSearchParams(q), headers: { authorization: `Bearer ${api.token}` } });
  assert.equal(api.handler(req('/v3/conversations', { mailbox: '101' })).status, 400);
  assert.equal(api.handler(req('/v3/conversations', { page: '2' })).status, 400);
  assert.equal(api.handler(req('/v3/conversations', { modifiedSince: '2025-01-01T00:00:00.000Z' })).status, 400);
  const first = api.handler(req('/v3/conversations', { status: 'all', sortField: 'createdAt', sortOrder: 'asc' })).json;
  assert.equal(first._embedded.conversations.length, 25);
  assert.equal('modifiedAt' in first._embedded.conversations[0], false);
  const cursor = new URL(first._links.next.href).searchParams.get('cursor');
  assert.equal(api.handler(req('/v3/conversations', { cursor })).status, 400, 'a cursor for another sort');
  assert.equal(api.handler({ ...req('/v2/users'), headers: {} }).status, 401);
  assert.equal(api.handler(req('/v2/tags')).status, 429, 'the sixth call is rate limited');
  assert.equal(api.handler(req('/v3/conversations', { status: 'all' })).json._embedded.conversations.every((c) => c._embedded.threads.length === 0), true);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-help-scout'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-help-scout', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['conversations', 'threads', 'customers']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
