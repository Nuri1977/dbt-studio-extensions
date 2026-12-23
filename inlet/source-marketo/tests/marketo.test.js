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
const { createMarketoApi, ORIGIN } = require('./recorded/marketoApi');

hooks.setWaits({ retry: [0.01, 0.01, 0.01, 0.01], poll: 0.01, queueRetries: 3, maxPolls: 5 });

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { endpoint: 'https://123-ABC-456.mktorest.com/rest', client_id: 'c', client_secret: 's', start_date: '2025-01-01', lookback_minutes: 10 };
const STREAMS = ['leads', 'activity_types', 'activities', 'programs', 'smart_campaigns', 'static_lists', 'static_list_members', 'emails', 'email_templates'];
const vars = { munchkin: '123-abc-456', host: '123-abc-456.mktorest.com' };

const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {}, now: new Date().toISOString() };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};

const withApi = async (fn) => {
  const api = createMarketoApi();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server });
  hooks.forgetAccessTokens();
  try {
    await fn(api, server);
  } finally {
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
    hooks.forgetAccessTokens();
  }
};

const collect = async (gen) => {
  const out = [];
  for await (const r of gen) out.push(r);
  return out;
};

// A send that answers each request with the next body of a function.
const sender = (answer) => {
  const sent = [];
  const send = async (req) => {
    sent.push(req);
    return { status: 200, body: await answer(req, sent.length) };
  };
  return { send, sent };
};

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
});

test('the endpoint: the REST address, the instance address or the Munchkin account ID', () => {
  for (const [endpoint, want] of [
    ['https://123-ABC-456.mktorest.com/rest', '123-abc-456.mktorest.com'],
    [' https://123-abc-456.mktorest.com/identity ', '123-abc-456.mktorest.com'],
    ['123-ABC-456.mktorest.com', '123-abc-456.mktorest.com'],
    ['123-ABC-456', '123-abc-456.mktorest.com'],
  ]) assert.equal(varsOf({ endpoint }).host, want, endpoint);
  assert.equal(varsOf({ endpoint: '123-ABC-456' }).munchkin, '123-abc-456');
  assert.equal(varsOf({ endpoint: 'marketo' }).host, null);
  assert.equal(varsOf({}).host, null);
  assert.equal(definition.requester.base, 'https://{{ vars.host }}');
});

test('settings: what is required, the secret, the choices', () => {
  assert.deepEqual(definition.spec.required, ['endpoint', 'client_id', 'client_secret', 'start_date']);
  assert.equal(definition.spec.properties.client_secret.secret, true);
  assert.deepEqual(definition.spec.properties.lead_filter.enum, ['updatedAt', 'createdAt']);
  assert.equal(definition.requester.auth.type, 'hook');
  assert.equal(definition.requester.auth.name, 'marketoAuth');
});

test('error text: the code and message of Marketo\'s first error, else the OAuth description', () => {
  const [errors, description] = definition.requester.error;
  assert.equal(expr.render(errors, { response: { requestId: 'x', success: false, errors: [{ code: '603', message: 'Access denied' }] } }), '603 Access denied');
  assert.equal(expr.render(errors, { response: { success: true } }), null);
  assert.equal(expr.render(description, { response: { error: 'unauthorized', error_description: 'Bad client credentials' } }), 'Bad client credentials');
});

test('times: the Asset API\'s doubled zone, and filters to the second without milliseconds', () => {
  assert.equal(hooks.marketoTime('2015-11-18T15:25:35Z+0000'), '2015-11-18T15:25:35Z');
  assert.equal(hooks.marketoTime('2015-04-06T17:13:50Z'), '2015-04-06T17:13:50Z');
  assert.equal(hooks.marketoTime(''), null);
  assert.equal(hooks.filterTime('2025-01-01'), '2025-01-01T00:00:00Z');
  assert.equal(hooks.filterTime('2025-03-04T05:06:07.890Z'), '2025-03-04T05:06:07Z');
  assert.equal(hooks.filterTime('2025-03-04T07:06:07+02:00'), '2025-03-04T05:06:07Z');
  assert.equal(hooks.filterTime('2015-11-18T15:25:35Z+0000'), '2015-11-18T15:25:35Z');
  assert.equal(hooks.filterTime('soon'), null);
});

test('CSV: quotes, commas, line breaks, doubled quotes, CRLF and a byte order mark', () => {
  assert.deepEqual(hooks.parseCsv('\uFEFFid,company,address\r\n1,"Acme, Inc.","1 Main St\nSuite 2"\r\n2,"VP ""Growth""",null\r\n'), [
    ['id', 'company', 'address'],
    ['1', 'Acme, Inc.', '1 Main St\nSuite 2'],
    ['2', 'VP "Growth"', 'null'],
  ]);
  assert.deepEqual(hooks.parseCsv('a,b\n1,'), [['a', 'b'], ['1', '']]);
  assert.deepEqual(hooks.parseCsv(''), []);
});

test('CSV values as their field\'s type; null and empty are null', () => {
  assert.equal(hooks.typed('null', 'string'), null);
  assert.equal(hooks.typed('', 'integer'), null);
  assert.equal(hooks.typed('42', 'integer'), 42);
  assert.equal(hooks.typed('125000.5', 'currency'), 125000.5);
  assert.equal(hooks.typed('true', 'boolean'), true);
  assert.equal(hooks.typed('false', 'boolean'), false);
  assert.equal(hooks.typed('00123', 'string'), '00123');
  assert.equal(hooks.typed('2025-01-01T00:00:00Z', 'datetime'), '2025-01-01T00:00:00Z');
});

test('activity type IDs: numbers separated by commas or spaces; anything else is a settings problem', () => {
  assert.deepEqual(hooks.typeIdsOf('1, 2,12  13;1'), [1, 2, 12, 13]);
  assert.deepEqual(hooks.typeIdsOf(''), []);
  assert.throws(() => hooks.typeIdsOf('1, visits'), (e) => e.failureType === 'config_error' && /"visits" is not/.test(e.message));
});

test('errors inside HTTP 200: a new token on 602, waits on 606, a settings problem on 603, help on 1035', async () => {
  hooks.forgetAccessTokens();
  const { send, sent } = sender((req, n) => (n === 1 ? { success: false, errors: [{ code: '602', message: 'Access token expired' }] } : n === 2 ? { success: false, errors: [{ code: '606', message: "Max rate limit '100' exceeded with in '20' secs" }] } : { success: true, result: TYPE_ROWS }));
  const types = await collect(hooks.readActivityTypes({ config, vars, send }));
  assert.equal(types.length, 2);
  assert.equal(sent.length, 3);
  const denied = sender(() => ({ success: false, errors: [{ code: '603', message: 'Access denied' }] }));
  await assert.rejects(collect(hooks.readActivityTypes({ config, vars, send: denied.send })), (e) => e.failureType === 'config_error' && /603 Access denied .*read-only permissions/.test(e.message));
  const quota = sender(() => ({ success: false, errors: [{ code: '607', message: 'Daily quota reached' }] }));
  await assert.rejects(collect(hooks.readActivityTypes({ config, vars, send: quota.send })), (e) => e.failureType === 'transient_error' && /midnight US Central/.test(e.message));
  const limited = sender(() => ({ success: false, errors: [{ code: '606', message: 'Max rate limit' }] }));
  await assert.rejects(collect(hooks.readActivityTypes({ config, vars, send: limited.send })), /606 Max rate limit/);
  assert.equal(limited.sent.length, 5, 'tried four more times, then gave up');
  const unsupported = sender(() => ({ success: false, errors: [{ code: '1035', message: 'Unsupported filter type for target subscription: updatedAt' }] }));
  await assert.rejects(collect(hooks.readLeads({ config, vars, send: unsupported.send })), (e) => e.failureType === 'config_error' && /set "Find changed leads by" to createdAt/.test(e.message));
});

const TYPE_ROWS = [
  { id: 1, name: 'Visit Webpage', primaryAttribute: { name: 'Webpage ID', dataType: 'integer' }, attributes: [] },
  { id: 12, name: 'New Lead', primaryAttribute: { name: 'Lead ID', dataType: 'integer' }, attributes: [] },
];

test('readActivities: a paging token per group of ten types, pages until moreResult is false', async () => {
  const types = Array.from({ length: 12 }, (_, i) => ({ id: i + 1, name: `Type ${i + 1}` }));
  const { send, sent } = sender((req) => {
    if (req.path === '/rest/v1/activities/types.json') return { success: true, result: types };
    if (req.path === '/rest/v1/activities/pagingtoken.json') return { success: true, nextPageToken: 'T0' };
    const n = Number(req.query.nextPageToken.slice(1));
    const first = Number(req.query.activityTypeIds.split(',')[0]);
    return { success: true, nextPageToken: `T${n + 1}`, moreResult: n < 2, result: n === 1 ? undefined : [{ id: n, marketoGUID: `${first}-${n}`, leadId: 5, activityDate: '2025-01-01T00:00:00Z', activityTypeId: first, attributes: [{ name: 'Webpage URL', value: '/a' }, { name: 'Empty' }] }] };
  });
  const rows = await collect(hooks.readActivities({ config, vars, start: '2025-02-03T04:05:06.700Z', send }));
  assert.deepEqual(rows.map((r) => r.marketoGUID), ['1-0', '1-2', '11-0', '11-2'], 'an empty page with moreResult true is not the end');
  assert.deepEqual(rows[0].attributes, { 'Webpage URL': '/a', Empty: null });
  assert.equal(rows[0].activityTypeName, 'Type 1');
  const tokens = sent.filter((r) => r.path === '/rest/v1/activities/pagingtoken.json');
  assert.deepEqual(tokens.map((r) => r.query.sinceDatetime), ['2025-02-03T04:05:06Z', '2025-02-03T04:05:06Z']);
  const pages = sent.filter((r) => r.path === '/rest/v1/activities.json');
  assert.deepEqual([...new Set(pages.map((r) => r.query.activityTypeIds))], ['1,2,3,4,5,6,7,8,9,10', '11,12']);
  assert.ok(pages.every((r) => r.query.batchSize === 300));

  const chosen = sender((req) => (req.path.endsWith('types.json') ? { success: true, result: types } : req.path.endsWith('pagingtoken.json') ? { success: true, nextPageToken: 'A' } : { success: true, nextPageToken: 'A', moreResult: false }));
  await collect(hooks.readActivities({ config: { ...config, activity_type_ids: '6, 7' }, vars, start: null, send: chosen.send }));
  assert.equal(chosen.sent.find((r) => r.path.endsWith('pagingtoken.json')).query.sinceDatetime, '2025-01-01T00:00:00Z', 'the start date on a first read');
  assert.equal(chosen.sent.at(-1).query.activityTypeIds, '6,7');

  const stuck = sender((req) => (req.path.endsWith('types.json') ? { success: true, result: types.slice(0, 1) } : req.path.endsWith('pagingtoken.json') ? { success: true, nextPageToken: 'A' } : { success: true, nextPageToken: 'A', moreResult: true, result: [] }));
  await assert.rejects(collect(hooks.readActivities({ config, vars, start: null, send: stuck.send })), /same activities page token twice/);
});

test('readLeads: a bulk export per 31 days on updatedAt (or createdAt), the CSV typed by describe', async () => {
  const start = new Date(Date.now() - 40 * 86400000).toISOString();
  let enqueues = 0;
  const { send, sent } = sender((req) => {
    if (req.path === '/rest/v1/leads/describe.json') return { success: true, result: [{ dataType: 'integer', rest: { name: 'id' } }, { dataType: 'email', rest: { name: 'email' } }, { dataType: 'integer', rest: { name: 'leadScore' } }, { dataType: 'string', rest: { name: 'customerTier' } }, { dataType: 'datetime', rest: { name: 'updatedAt' } }] };
    if (req.path.endsWith('/create.json')) return { success: true, result: [{ exportId: `job${sent.filter((r) => r.path.endsWith('/create.json')).length}`, status: 'Created' }] };
    if (req.path.endsWith('/enqueue.json')) {
      enqueues += 1;
      return enqueues === 1 ? { success: false, errors: [{ code: '1029', message: 'Too many jobs in queue' }] } : { success: true, result: [{ status: 'Queued' }] };
    }
    if (req.path.endsWith('/status.json')) return { success: true, result: [{ status: 'Completed', numberOfRecords: req.path.includes('job1') ? 1 : 0 }] };
    if (req.path.endsWith('/file.json')) return 'id,email,leadScore,updatedAt,customerTier\n7,a@example.com,12,2025-01-01T00:00:00Z,gold\n';
    throw new Error(req.path);
  });
  const leads = await collect(hooks.readLeads({ config: { ...config, lead_fields: 'customerTier' }, vars, start, send }));
  assert.deepEqual(leads, [{ id: 7, email: 'a@example.com', leadScore: 12, updatedAt: '2025-01-01T00:00:00Z', customerTier: 'gold', extraFields: { customerTier: 'gold' } }]);
  const creates = sent.filter((r) => r.path.endsWith('/create.json'));
  assert.equal(creates.length, 2, '40 days are two exports');
  assert.deepEqual(creates[0].json.fields, ['id', 'email', 'leadScore', 'updatedAt', 'customerTier'], 'only fields the instance has');
  assert.equal(creates[0].json.format, 'CSV');
  const { startAt, endAt } = creates[0].json.filter.updatedAt;
  assert.equal(startAt, hooks.filterTime(start));
  assert.equal(Date.parse(endAt) - Date.parse(startAt), 31 * 86400000);
  assert.equal(creates[1].json.filter.updatedAt.startAt, endAt);
  assert.equal(sent.filter((r) => r.path.endsWith('/file.json')).length, 1, 'an export with no records has no file to fetch');
  assert.equal(sent.find((r) => r.path.endsWith('/file.json')).headers.accept, 'text/csv');

  const created = sender((req) => (req.path.endsWith('describe.json') ? { success: true, result: [{ dataType: 'integer', rest: { name: 'id' } }] } : req.path.endsWith('/create.json') ? { success: true, result: [{ exportId: 'j' }] } : req.path.endsWith('/status.json') ? { success: true, result: [{ status: 'Completed', numberOfRecords: 0 }] } : { success: true, result: [{}] }));
  await collect(hooks.readLeads({ config: { ...config, lead_filter: 'createdAt' }, vars, start: new Date(Date.now() - 86400000).toISOString(), send: created.send }));
  assert.ok(created.sent.find((r) => r.path.endsWith('/create.json')).json.filter.createdAt);

  const unknown = sender(() => ({ success: true, result: [{ dataType: 'integer', rest: { name: 'id' } }] }));
  await assert.rejects(collect(hooks.readLeads({ config: { ...config, lead_fields: 'shoeSize' }, vars, start: null, send: unknown.send })), (e) => e.failureType === 'config_error' && /"shoeSize"/.test(e.message));

  const failed = sender((req) => (req.path.endsWith('describe.json') ? { success: true, result: [{ dataType: 'integer', rest: { name: 'id' } }] } : req.path.endsWith('/create.json') ? { success: true, result: [{ exportId: 'j' }] } : req.path.endsWith('/status.json') ? { success: true, result: [{ status: 'Failed', errorMsg: 'Out of disk' }] } : { success: true, result: [{}] }));
  await assert.rejects(collect(hooks.readLeads({ config, vars, start: new Date(Date.now() - 86400000).toISOString(), send: failed.send })), /lead export j ended Failed: Out of disk/);
});

test('Asset API streams: 200 to a page by offset, the update window only when the read has a start, no result is an empty page', async () => {
  const { send, sent } = sender((req) => {
    const offset = req.query.offset;
    if (offset >= 400) return { success: true, errors: [], warnings: ['No assets found for the given search criteria.'] };
    return { success: true, errors: [], warnings: [], result: Array.from({ length: 200 }, (_, i) => ({ id: offset + i, updatedAt: '2025-01-01T00:00:00Z+0000', createdAt: '2024-12-31T00:00:00Z+0000' })) };
  });
  const programs = await collect(hooks.readPrograms({ config, vars, start: null, send }));
  assert.equal(programs.length, 400);
  assert.equal(programs[0].updatedAt, '2025-01-01T00:00:00Z');
  assert.deepEqual(sent.map((r) => [r.path, r.query.offset, r.query.maxReturn, r.query.earliestUpdatedAt]), [
    ['/rest/asset/v1/programs.json', 0, 200, null], ['/rest/asset/v1/programs.json', 200, 200, null], ['/rest/asset/v1/programs.json', 400, 200, null],
  ]);
  const since = sender(() => ({ success: true, result: [{ id: 1 }] }));
  await collect(hooks.readEmails({ config, vars, start: '2025-06-01T10:00:00.500Z', send: since.send }));
  assert.equal(since.sent[0].path, '/rest/asset/v1/emails.json');
  assert.equal(since.sent[0].query.earliestUpdatedAt, '2025-06-01T10:00:00Z');
  assert.match(since.sent[0].query.latestUpdatedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  const templates = sender(() => ({ success: true, result: [{ id: 1 }] }));
  await collect(hooks.readEmailTemplates({ config, vars, start: '2025-06-01', send: templates.send }));
  assert.equal(templates.sent[0].query.earliestUpdatedAt, null, 'email templates have no update filter');
  const nothing = sender(() => ({ success: false, errors: [{ code: '702', message: 'No data found for given search scenario' }] }));
  assert.deepEqual(await collect(hooks.readStaticLists({ config, vars, start: null, send: nothing.send })), []);
});

test('readListMembers: 300 to a page with nextPageToken, for the list in the slice', async () => {
  const { send, sent } = sender((req) => {
    const n = req.query.nextPageToken ? Number(req.query.nextPageToken) : 0;
    return { success: true, result: Array.from({ length: n < 2 ? 300 : 50 }, (_, i) => ({ id: n * 300 + i })), ...(n < 2 ? { nextPageToken: String(n + 1) } : {}) };
  });
  const rows = await collect(hooks.readListMembers({ config, vars, slice: { parent: { id: 1001 } }, send }));
  assert.equal(rows.length, 650);
  assert.deepEqual(sent.map((r) => r.query.nextPageToken), [null, '1', '2']);
  assert.ok(sent.every((r) => r.path === '/rest/v1/lists/1001/leads.json' && r.query.batchSize === 300));
});

test('streams: keys, cursors, the lookback and columns', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  const by = Object.fromEntries(streams.map((s) => [s.name, s]));
  assert.equal(by.activities.def.primaryKey, 'marketo_guid');
  assert.deepEqual(by.static_list_members.def.primaryKey, ['list_id', 'lead_id']);
  assert.equal(expr.render(by.leads.def.incremental.lookback, { config }), '10m');
  for (const name of ['leads', 'programs', 'smart_campaigns', 'emails']) assert.equal(by[name].def.incremental.cursor, 'updated_at', name);
  assert.equal(by.activities.def.incremental.cursor, 'activity_date');
  for (const name of ['activity_types', 'static_lists', 'static_list_members', 'email_templates']) assert.equal(by[name].def.incremental, undefined, name);
  const e = by.emails.toRow({ id: 1, subject: { type: 'Text', value: 'Hi' }, fromEmail: { type: 'Text', value: 'a@example.com' }, folder: { type: 'Program', value: 12, folderName: 'P' }, updatedAt: '2025-01-01T00:00:00Z' }, {});
  assert.deepEqual([e.subject, e.from_email, e.folder_id, e.folder_type, e.folder_name], ['Hi', 'a@example.com', 12, 'Program', 'P']);
  const c = by.smart_campaigns.toRow({ id: 2, folder: { id: 7, type: 'Folder' }, isActive: true }, {});
  assert.deepEqual([c.folder_id, c.is_active], [7, true]);
  const m = by.static_list_members.toRow({ id: 9, email: 'a@example.com' }, { slice: { parent: { id: 1001 } } });
  assert.deepEqual([m.list_id, m.lead_id, m.email], [1001, 9, 'a@example.com']);
  const l = by.leads.toRow({ id: 3, firstName: 'A', leadScore: 5, extraFields: { tier: 'gold' }, updatedAt: '2025-01-01T00:00:00Z' }, {});
  assert.deepEqual([l.first_name, l.lead_score, l.extra_fields], ['A', 5, { tier: 'gold' }]);
});

test('Test source: signed in, a refused secret, bad settings, a refused read', async () => {
  await withApi(async (api, server) => {
    const ok = await source().check({ ...config, client_id: api.clientId, client_secret: api.clientSecret });
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, 'Signed in to Marketo at 123-abc-456.mktorest.com (12 activity types).');
    assert.equal(server.requests[0].path, '/identity/oauth/token');
    assert.equal(server.requests[0].query.get('grant_type'), 'client_credentials');
    assert.equal(server.requests[1].path, '/rest/v1/activities/types.json');
    assert.equal(server.requests[1].headers.authorization, `Bearer ${api.token}`);
    const refused = await source().check({ ...config, client_id: api.clientId, client_secret: 'nope' });
    assert.equal(refused.connectionStatus.status, 'FAILED');
    assert.match(refused.connectionStatus.message, /Marketo refused the client ID and secret \(Bad client credentials\)/);
    const noHost = await source().check({ ...config, endpoint: 'marketo' });
    assert.match(noHost.connectionStatus.message, /The REST API endpoint is in Admin → Web Services/);
    const noSecret = await source().check({ ...config, client_secret: ' ' });
    assert.match(noSecret.connectionStatus.message, /Paste the custom service's Client Secret/);
  });
  assert.match(hooks.checkProblem({ success: false, errors: [{ code: '603', message: 'Access denied' }] }, 'x.mktorest.com'), /signed in at x\.mktorest\.com, but refused to read \(603 Access denied\)/);
  assert.match(hooks.checkProblem({ success: false, errors: [{ code: '601', message: 'Access token invalid' }] }, 'x'), /refused the access token \(601/);
});

test('the recorded API answers like Marketo: errors inside HTTP 200, the 31-day limit, empty asset pages', () => {
  const api = createMarketoApi();
  const auth = { authorization: `Bearer ${api.token}` };
  const req = (p, q = {}, extra = {}) => ({ method: 'GET', path: p, query: new URLSearchParams(q), headers: auth, ...extra });
  assert.equal(api.handler({ ...req('/rest/v1/activities/types.json'), headers: {} }).json.errors[0].code, '601');
  const tooLong = api.handler({ ...req('/bulk/v1/leads/export/create.json'), method: 'POST', body: { fields: ['id'], format: 'CSV', filter: { updatedAt: { startAt: '2025-01-01T00:00:00Z', endAt: '2025-03-01T00:00:00Z' } } } });
  assert.equal(tooLong.json.success, false);
  assert.match(tooLong.json.errors[0].message, /31 days/);
  const empty = api.handler(req('/rest/asset/v1/programs.json', { offset: '1000', maxReturn: '200' }));
  assert.deepEqual([empty.json.success, empty.json.result, empty.json.warnings], [true, undefined, ['No assets found for the given search criteria.']]);
  assert.equal(api.handler(req('/rest/asset/v1/programs.json', { maxReturn: '500' })).json.errors[0].code, '1003');
  assert.equal(api.handler(req('/rest/asset/v1/smartCampaigns.json')).json.errors[0].code, '606', 'the first smart campaign page is rate limited');
  const types = api.handler(req('/rest/v1/activities.json', { nextPageToken: 'x', activityTypeIds: '1,2,3,4,5,6,7,8,9,10,11' }));
  assert.equal(types.json.errors[0].code, '602', 'the first activities page says the token expired');
  assert.match(api.handler(req('/rest/v1/activities.json', { nextPageToken: Buffer.from('{"s":0,"o":0}').toString('base64url'), activityTypeIds: '1,2,3,4,5,6,7,8,9,10,11' })).json.errors[0].message, /exceeds 10/);
  assert.equal(api.handler({ method: 'GET', path: '/identity/oauth/token', query: new URLSearchParams({ grant_type: 'client_credentials', client_id: api.clientId, client_secret: 'x' }), headers: {} }).status, 401);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-marketo'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-marketo', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['leads', 'activities', 'programs', 'smart_campaigns', 'emails']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
