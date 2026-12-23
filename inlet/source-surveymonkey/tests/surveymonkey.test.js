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
const { createSurveyMonkeyApi } = require('./recorded/surveymonkeyApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { access_token: 't', api_host: 'api.surveymonkey.com', start_date: '2025-01-01', lookback_minutes: 10 };
const streamOf = async (cfg, name) => (await source().streams(cfg)).find((s) => s.name === name);
const varsOf = (cfg) => ({ survey_ids: expr.render(definition.vars.survey_ids, { config: cfg, vars: {} }) });

// Runs fn with handler answering for api.surveymonkey.com.
const withServer = async (handler, fn) => {
  const server = await startApi(handler);
  redirect({ 'https://api.surveymonkey.com': server });
  try {
    await fn(server);
  } finally {
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
};

const readAll = async (stream, syncMode = 'full_refresh', streamState = null) => {
  const rows = [];
  for await (const slice of stream.streamSlices({ syncMode, streamState })) {
    for await (const row of stream.readRecords({ syncMode, streamSlice: slice, streamState })) rows.push(row);
  }
  return rows;
};

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition), []);
});

test('sign-in: the access token as a Bearer token, kept as a secret, at the picked data center', () => {
  assert.deepEqual(definition.requester.auth, { type: 'bearer', token: '{{ config.access_token | trim }}' });
  assert.equal(definition.spec.properties.access_token.secret, true);
  assert.deepEqual(definition.spec.properties.api_host.enum, ['api.surveymonkey.com', 'api.eu.surveymonkey.com', 'api.surveymonkey.ca']);
  assert.equal(expr.render(definition.requester.base, { config: {} }), 'https://api.surveymonkey.com/v3');
  assert.equal(expr.render(definition.requester.base, { config: { api_host: 'api.eu.surveymonkey.com' } }), 'https://api.eu.surveymonkey.com/v3');
});

test('the survey list is typed with spaces and commas either way', () => {
  assert.deepEqual(varsOf({ survey_ids: ' 401, 402,,403 ' }).survey_ids, ['401', '402', '403']);
  assert.equal(varsOf({}).survey_ids, null);
  assert.deepEqual(varsOf({ survey_ids: '' }).survey_ids, []);
  for (const ids of [null, []]) assert.equal(expr.render('{{ not vars.survey_ids or record.id in vars.survey_ids }}', { vars: { survey_ids: ids }, record: { id: '9' } }), true, 'empty means every survey');
  assert.equal(expr.render('{{ not vars.survey_ids or record.id in vars.survey_ids }}', { vars: { survey_ids: ['1'] }, record: { id: '9' } }), false);
});

test('streams, and only survey responses are incremental, on date_modified with a look-back', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), ['current_user', 'survey_folders', 'surveys', 'survey_questions', 'collectors', 'survey_responses', 'contact_lists', 'contacts']);
  assert.deepEqual(streams.filter((s) => s.def.incremental).map((s) => s.name), ['survey_responses']);
  const responses = streams.find((s) => s.name === 'survey_responses');
  assert.equal(responses.def.incremental.cursor, 'date_modified');
  assert.equal(expr.toSeconds(expr.render(responses.def.incremental.lookback, { config: { lookback_minutes: 30 } })), 1800);
  assert.equal(expr.toSeconds(expr.render(responses.def.incremental.lookback, { config: {} })), 600);
});

test('responses ask for changes after the start, as SurveyMonkey writes times (no offset), 100 to a page', async () => {
  const responses = await streamOf(config, 'survey_responses');
  const q = responses.def.request.query;
  assert.equal(expr.render(q.start_modified_at, { start: '2025-01-01' }), '2025-01-01T00:00:00');
  assert.equal(expr.render(q.start_modified_at, { start: '2025-03-02T12:05:00.000Z' }), '2025-03-02T12:05:00');
  assert.equal(expr.render(q.start_modified_at, { start: null }), null);
  assert.deepEqual([q.per_page, q.sort_by, q.sort_order], [100, 'date_modified', 'ASC']);
  assert.deepEqual(responses.def.paginate, { type: 'next_url', url: '{{ response.links.next }}' });
  assert.equal(responses.def.slices.where, '{{ record.response_count != 0 }}');
});

test('rows: a question takes its survey and page, a response its answers as JSON', async () => {
  const questions = await streamOf(config, 'survey_questions');
  const body = { id: '401', pages: [{ id: 'P1', position: 1, title: 'About you', questions: [{ id: 'Q1', position: 1, family: 'single_choice', subtype: 'vertical', visible: true, headings: [{ heading: 'Do you like it?' }], answers: { choices: [{ id: 'C1', text: 'Yes' }] }, required: null, extra: 1 }] }, { id: 'P2', position: 2, title: 'More', questions: [] }] };
  const found = selectRecords(body, questions.def.records, {}, {}, {});
  assert.equal(found.length, 1);
  const row = questions.toRow(found[0].record, { parent: found[0].parent, slice: { parent: { id: '401' } } });
  assert.deepEqual([row.survey_id, row.id, row.page_id, row.page_position, row.page_title, row.heading, row.family], ['401', 'Q1', 'P1', 1, 'About you', 'Do you like it?', 'single_choice']);
  assert.deepEqual(row.answers, { choices: [{ id: 'C1', text: 'Yes' }] });
  assert.equal('extra' in row, false);
  assert.deepEqual(questions.def.primaryKey, ['survey_id', 'id']);
  const responses = await streamOf(config, 'survey_responses');
  const r = responses.toRow({ id: 'R1', collector_id: 'C9', response_status: 'completed', total_time: 75, date_modified: '2025-02-01T10:00:00+00:00', pages: [{ id: 'P1', questions: [] }] }, { slice: { parent: { id: '401' } } });
  assert.deepEqual([r.survey_id, r.total_time, r.date_modified], ['401', 75, '2025-02-01T10:00:00.000Z']);
  assert.deepEqual(r.pages, [{ id: 'P1', questions: [] }]);
});

test('Test source: signed in, a refused token, the wrong data center and a missing scope', async () => {
  const api = createSurveyMonkeyApi();
  await withServer(api.handler, async (server) => {
    const ok = await source().check({ ...config, access_token: api.token });
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED');
    assert.equal(ok.connectionStatus.message, 'Signed in to SurveyMonkey as rosetta-research (enterprise plan).');
    assert.equal(server.requests[0].path, '/v3/users/me');
    assert.equal(server.requests[0].headers.authorization, `Bearer ${api.token}`);
    const bad = await source().check({ ...config, access_token: 'nope' });
    assert.equal(bad.connectionStatus.status, 'FAILED');
    assert.match(bad.connectionStatus.message, /^SurveyMonkey refused the access token: The authorization token provided was invalid\. A draft app's token stops working after 90 days/);
  });
  const region = { status: 403, json: { error: { id: '1018', name: 'Permission Error', docs: 'https://developer.surveymonkey.com/api/v3/#error-codes', message: 'You do not have access to the host in this region.', http_status_code: 403 } } };
  await withServer(() => region, async () => {
    const status = await source().check(config);
    assert.equal(status.connectionStatus.status, 'FAILED');
    assert.equal(status.connectionStatus.message, 'This SurveyMonkey account is kept in another data center than api.surveymonkey.com; pick its Data center in the settings.');
  });
  const scope = { status: 403, json: { error: { id: '1014', name: 'Permission Error', docs: 'https://developer.surveymonkey.com/api/v3/#error-codes', message: 'Permission has not been granted by the user to make this request.', http_status_code: 403 } } };
  await withServer(() => scope, async () => {
    const status = await source().check(config);
    assert.match(status.connectionStatus.message, /may not read your user: Permission has not been granted by the user to make this request\. Give the app the users_read scope\./);
  });
});

test('only the surveys asked for, and their questions, collectors and responses', async () => {
  const api = createSurveyMonkeyApi();
  await withServer(api.handler, async (server) => {
    const cfg = { ...config, access_token: api.token, survey_ids: `${api.surveyId(1)}, ${api.surveyId(4)}` };
    assert.deepEqual((await readAll(await streamOf(cfg, 'surveys'))).map((s) => s.id), [api.surveyId(1), api.surveyId(4)]);
    assert.equal((await readAll(await streamOf(cfg, 'survey_questions'))).length, 9 + 6);
    assert.equal((await readAll(await streamOf(cfg, 'collectors'))).length, 2);
    const responses = await readAll(await streamOf(cfg, 'survey_responses'));
    assert.equal(responses.length, 30, 'survey 4 has no responses and is not asked');
    const bulk = server.requests.filter((r) => r.path.endsWith('/responses/bulk'));
    assert.deepEqual([...new Set(bulk.map((r) => r.path))], [`/v3/surveys/${api.surveyId(1)}/responses/bulk`]);
  });
});

test('an incremental read starts at the saved cursor less the look-back', async () => {
  const api = createSurveyMonkeyApi();
  await withServer(api.handler, async (server) => {
    const cfg = { ...config, access_token: api.token, survey_ids: api.surveyId(2) };
    const stream = await streamOf(cfg, 'survey_responses');
    const rows = await readAll(stream, 'incremental', { date_modified: '2025-01-15T00:00:00.000Z' });
    const asked = server.requests.find((r) => r.path.endsWith('/responses/bulk'));
    assert.equal(asked.query.get('start_modified_at'), '2025-01-14T23:50:00');
    assert.ok(rows.length > 0 && rows.every((r) => r.date_modified > '2025-01-14T23:50:00'));
  });
});

test('per_page over SurveyMonkey\'s limit is refused with its message', async () => {
  const api = createSurveyMonkeyApi();
  await withServer(api.handler, async (server) => {
    const res = await fetch(`${server.origin}/v3/surveys/${api.surveyId(1)}/responses/bulk?per_page=500`, { headers: { authorization: `Bearer ${api.token}` } });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error.id, '1003');
  });
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-surveymonkey'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-surveymonkey', config);
  assert.equal(catalog.streams.length, 8);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['survey_responses']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
