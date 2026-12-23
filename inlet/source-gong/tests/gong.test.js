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
const { createGongApi, ORIGIN } = require('./recorded/gongApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const STREAMS = ['users', 'workspaces', 'calls', 'call_details', 'call_transcripts', 'scorecards', 'answered_scorecards', 'keyword_trackers', 'ai_trackers', 'user_activity_daily'];
const config = { base_url: 'https://us-12345.api.gong.io', access_key: 'k', access_key_secret: 's', start_date: '2025-01-01' };

const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {}, now: '2026-12-23T10:00:00.000Z' };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope, hooks);
  return scope.vars;
};

// A fake `send` that answers from a list and keeps the requests it got,
// rendered as the engine renders them.
const fakeSend = (answers) => {
  const sent = [];
  const send = async (req, local) => {
    sent.push({ ...req, json: req.json ? expr.renderDeep(req.json, local) : undefined, query: req.query ? expr.renderDeep(req.query, local, {}, { dropNull: true }) : undefined });
    const next = answers.shift();
    if (next instanceof Error) throw next;
    return { status: 200, body: next };
  };
  return { send, sent };
};
const httpError = (status, body) => Object.assign(new Error(`answered ${status}`), { status, body });
const collect = async (gen) => {
  const out = [];
  for await (const x of gen) out.push(x);
  return out;
};

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
});

test('the base URL: the company address typed any way; only gong.io hosts', () => {
  for (const [url, want] of [
    ['https://us-12345.api.gong.io', 'us-12345.api.gong.io'],
    [' HTTPS://US-12345.api.gong.io/v2/ ', 'us-12345.api.gong.io'],
    ['us-12345.api.gong.io', 'us-12345.api.gong.io'],
    ['https://api.gong.io', 'api.gong.io'],
    ['', 'api.gong.io'],
    [undefined, 'api.gong.io'],
  ]) assert.equal(varsOf({ base_url: url }).host, want, String(url));
  assert.equal(varsOf({ base_url: 'https://gong.example.com' }).host, null);
  assert.equal(varsOf({ base_url: 'https://api.gong.io.example.com' }).host, null);
  assert.equal(definition.requester.base, 'https://{{ vars.host }}/v2');
});

test('sign-in: Basic auth with the access key and its secret (a secret field); workspace and windows from the settings', () => {
  assert.deepEqual(definition.requester.auth, { type: 'basic', username: '{{ config.access_key | trim }}', password: '{{ config.access_key_secret | trim }}' });
  assert.equal(definition.spec.properties.access_key_secret.secret, true);
  assert.deepEqual(definition.spec.required, ['base_url', 'access_key', 'access_key_secret']);
  assert.equal(varsOf({ workspace_id: ' 123 ' }).workspace, '123');
  assert.equal(varsOf({ workspace_id: '' }).workspace, null);
  assert.equal(varsOf({}).history_start, '2015-01-01');
  assert.equal(varsOf({ start_date: '2024-05-01' }).history_start, '2024-05-01');
  assert.deepEqual([varsOf({}).window, varsOf({}).lookback], [30, 2]);
});

test('error text: Gong\'s errors with the request ID', () => {
  const [errors] = definition.requester.error;
  assert.equal(expr.render(errors, { response: { requestId: 'r1', errors: ['Invalid credentials'] } }), 'Invalid credentials (request r1)');
  assert.equal(expr.render(errors, { response: { errors: ['a', 'b'] } }), 'a; b');
  assert.equal(expr.render(errors, { response: { errors: [] } }), null);
});

test('gongTime and gongDay: ISO to the second, and days', () => {
  assert.equal(hooks.gongTime('2025-03-04T05:06:07.890Z'), '2025-03-04T05:06:07Z');
  assert.equal(hooks.gongTime('2025-03-04'), '2025-03-04T00:00:00Z');
  assert.equal(hooks.gongTime(Date.parse('2025-03-04T05:06:07Z')), '2025-03-04T05:06:07Z');
  assert.equal(hooks.gongTime(null), null);
  assert.equal(hooks.gongTime('nonsense'), null);
  assert.equal(hooks.gongDay('2025-03-04T23:00:00Z'), '2025-03-04');
});

test('read hooks: pages with records.cursor (in the body for POST, the query for GET); Gong\'s 404 ends the list', async () => {
  const { send, sent } = fakeSend([
    { records: { totalRecords: 3, currentPageSize: 2, currentPageNumber: 0, cursor: 'c1' }, calls: [{ metaData: { id: '1' } }, { metaData: { id: '2' } }] },
    { records: { totalRecords: 3, currentPageSize: 1, currentPageNumber: 1 }, calls: [{ metaData: { id: '3' } }] },
  ]);
  const slice = { start: '2025-01-01T00:00:00.000Z', end: '2025-01-31T00:00:00.000Z' };
  const rows = await collect(hooks.readCallDetails({ slice, config: { workspace_id: ' 42 ' }, send }));
  assert.deepEqual(rows.map((r) => r.metaData.id), ['1', '2', '3']);
  assert.equal(sent[0].method, 'POST');
  assert.equal(sent[0].path, '/calls/extensive');
  assert.deepEqual(sent[0].json.filter, { fromDateTime: '2025-01-01T00:00:00Z', toDateTime: '2025-01-31T00:00:00Z', workspaceId: '42' });
  assert.equal('cursor' in sent[0].json, false, 'no cursor on the first page');
  assert.equal(sent[1].json.cursor, 'c1');
  assert.deepEqual(sent[1].json.contentSelector, hooks.CONTENT_SELECTOR);
  assert.equal(hooks.CONTENT_SELECTOR.exposedFields.media, undefined, 'media URLs are never asked for');

  const list = fakeSend([{ records: { cursor: 'x' }, calls: [{ id: '1' }] }, { records: {}, calls: [{ id: '2' }] }]);
  assert.equal((await collect(hooks.readCalls({ slice, config: {}, send: list.send }))).length, 2);
  assert.equal(list.sent[0].query.cursor, undefined);
  assert.equal(list.sent[1].query.cursor, 'x');
  assert.equal(list.sent[1].query.fromDateTime, '2025-01-01T00:00:00Z');

  const empty = fakeSend([httpError(404, { requestId: 'r', errors: ['No calls found corresponding to the provided filters'] })]);
  assert.deepEqual(await collect(hooks.readCalls({ slice, config: {}, send: empty.send })), []);
  const wrongHost = fakeSend([httpError(404, '<html>Not Found</html>')]);
  await assert.rejects(collect(hooks.readCalls({ slice, config: {}, send: wrongHost.send })), /answered 404/, 'a 404 that Gong did not send is an error');
  const loop = fakeSend([{ records: { cursor: 'same' }, calls: [{}] }, { records: { cursor: 'same' }, calls: [{}] }]);
  await assert.rejects(collect(hooks.readCalls({ slice, config: {}, send: loop.send })), /same cursor twice/);
  const none = fakeSend([]);
  assert.deepEqual(await collect(hooks.readCalls({ slice: { start: slice.end, end: slice.end }, config: {}, send: none.send })), [], 'an empty window asks nothing');
  assert.equal(none.sent.length, 0);
});

test('answered scorecards: manual only unless asked, from a day before where the read starts', async () => {
  const a = fakeSend([{ records: {}, answeredScorecards: [{ answeredScorecardId: 1 }] }]);
  await collect(hooks.readAnsweredScorecards({ start: '2025-03-01T02:00:00.000Z', config: {}, send: a.send }));
  assert.deepEqual(a.sent[0].json, { filter: { reviewMethod: 'MANUAL', reviewFromDate: '2025-02-28' } });
  const b = fakeSend([{ records: {}, answeredScorecards: [] }]);
  await collect(hooks.readAnsweredScorecards({ start: null, config: { include_ai_scorecards: true }, send: b.send }));
  assert.deepEqual(b.sent[0].json, { filter: { reviewMethod: 'BOTH' } });
  assert.equal(hooks.overallScore([{ isOverall: false, score: 9 }, { isOverall: true, score: 4 }]), 4);
  assert.equal(hooks.overallScore([{ isOverall: true, score: null }]), null);
  assert.equal(hooks.overallScore([{ isOverall: true, score: 3, notApplicable: true }]), null);
  assert.equal(hooks.overallScore(null), null);
  assert.deepEqual([hooks.gongId(123), hooks.gongId('7'), hooks.gongId(null), hooks.gongId(undefined)], ['123', '7', null, null]);
});

test('daily activity: one record per user and day, days as YYYY-MM-DD; an empty window asks nothing', async () => {
  const { send, sent } = fakeSend([{ records: {}, usersDetailedActivities: [{ userId: 'u1', userEmailAddress: 'a@example.com', userDailyActivityStats: [{ callsAsHost: ['c1'], fromDate: '2025-01-01T00:00:00-08:00' }, { callsAsHost: [], fromDate: '2025-01-02T00:00:00-08:00' }] }] }]);
  const rows = await collect(hooks.readDailyActivity({ slice: { start: '2025-01-01T00:00:00.000Z', end: '2025-01-03T00:00:00.000Z' }, send }));
  assert.deepEqual(sent[0].json, { filter: { fromDate: '2025-01-01', toDate: '2025-01-03' } });
  assert.deepEqual(rows.map((r) => [r.userId, r.userEmailAddress, r.fromDate]), [['u1', 'a@example.com', '2025-01-01T00:00:00-08:00'], ['u1', 'a@example.com', '2025-01-02T00:00:00-08:00']]);
  const stream = (await source().streams(config)).find((s) => s.name === 'user_activity_daily');
  const row = stream.toRow(rows[0], {});
  assert.deepEqual([row.user_id, row.day, row.calls_as_host, row.calls_attended, row.call_ids.callsAsHost], ['u1', '2025-01-01', 1, 0, ['c1']], 'the day is the company\'s, not moved to UTC');
  assert.equal(Object.keys(hooks.activityCallIds({})).length, 15);
  const none = fakeSend([]);
  assert.deepEqual(await collect(hooks.readDailyActivity({ slice: { start: '2025-01-03T00:00:00.000Z', end: '2025-01-03T05:00:00.000Z' }, send: none.send })), []);
  assert.equal(none.sent.length, 0);
  assert.equal(expr.render(stream.def.slices.to, { now: '2026-12-23T00:10:00.000Z' }), '2026-12-22', 'activity stops at yesterday, never today');
});

test('streams: windows of call start time, incremental cursors, keys and rows', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  const byName = Object.fromEntries(streams.map((s) => [s.name, s]));
  for (const name of ['calls', 'call_details', 'call_transcripts']) {
    assert.equal(byName[name].def.slices.type, 'time_windows', name);
    assert.equal(expr.render(byName[name].def.slices.step, { vars: { window: 30 } }), '30d');
    assert.equal(expr.render(byName[name].def.incremental.lookback, { vars: { lookback: 2 } }), '2d');
  }
  assert.deepEqual(streams.filter((s) => s.def.incremental).map((s) => [s.name, s.def.incremental.cursor]), [['calls', 'started'], ['call_details', 'started'], ['call_transcripts', 'window_end'], ['answered_scorecards', 'review_time'], ['user_activity_daily', 'day']]);
  const t = byName.call_transcripts.toRow({ callId: '9', transcript: [{ speakerId: 's', sentences: [] }] }, { slice: { end: '2025-02-01T00:00:00.000Z' } });
  assert.deepEqual([t.call_id, t.monologue_count, t.window_end], ['9', 1, '2025-02-01T00:00:00.000Z']);
  const d = byName.call_details.toRow({ metaData: { id: '1', started: '2025-01-01T10:00:00-07:00', duration: 60 }, parties: [{}, {}], content: { brief: 'B', keyPoints: [{ text: 'k' }] }, interaction: { speakers: [] } }, {});
  assert.deepEqual([d.id, d.started, d.party_count, d.brief, d.key_points[0].text], ['1', '2025-01-01T17:00:00.000Z', 2, 'B', 'k']);
  const a = byName.answered_scorecards.toRow({ answeredScorecardId: 12, scorecardId: 34, callId: '56', reviewerUserId: null, answers: [{ isOverall: true, score: 5 }], reviewTime: '2025-01-01T00:00:00Z' }, {});
  assert.deepEqual([a.answered_scorecard_id, a.scorecard_id, a.call_id, a.reviewer_user_id, a.overall_score], ['12', '34', '56', null, 5]);
  assert.equal(byName.users.def.paginate.type, 'token');
  assert.equal(expr.render(byName.users.def.paginate.token, { response: { records: { cursor: 'n' } } }), 'n');
  assert.deepEqual(byName.user_activity_daily.def.primaryKey, ['user_id', 'day']);
  assert.equal(expr.render(byName.keyword_trackers.def.request.query.workspaceId, { vars: { workspace: null } }), null);
});

test('Test source: signed in, refused credentials, a base URL that is not Gong\'s, a missing key', async () => {
  const api = createGongApi();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server });
  try {
    const ok = await source().check({ base_url: ORIGIN, access_key: api.accessKey, access_key_secret: api.secret });
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, 'Signed in to Gong at us-55555.api.gong.io: 2 workspace(s) (Sales, Customer Success).');
    assert.equal(server.requests[0].path, '/v2/workspaces');
    const refused = await source().check({ base_url: ORIGIN, access_key: api.accessKey, access_key_secret: 'nope' });
    assert.equal(refused.connectionStatus.status, 'FAILED');
    assert.match(refused.connectionStatus.message, /^Gong refused the access key and secret \(Invalid credentials \(request req\d+\)\)/);
  } finally {
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
  const notGong = await source().check({ ...config, base_url: 'https://example.com' });
  assert.match(notGong.connectionStatus.message, /your company's Gong API address/);
  const noKey = await source().check({ ...config, access_key_secret: ' ' });
  assert.match(noKey.connectionStatus.message, /Paste the access key and its secret/);
});

test('the core lists the connector and its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === definition.type));
  const catalog = await coreApi.invoke('inlet:discover', definition.type, config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['calls', 'call_details', 'call_transcripts', 'answered_scorecards', 'user_activity_daily']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
