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
const { createGoogleFormsApi, SCOPES } = require('./recorded/googleFormsApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const STREAMS = ['form_files', 'forms', 'items', 'questions', 'responses', 'answers'];
const api = createGoogleFormsApi();
const oauth = { auth_type: 'oauth', client_id: api.client.id, client_secret: api.client.secret, refresh_token: api.client.refresh };
const fns = hooks;

const withApi = async (fn) => {
  const local = createGoogleFormsApi();
  const forms = await startApi(local.formsHandler);
  const drive = await startApi(local.driveHandler);
  const tokens = await startApi(local.tokenHandler);
  redirect({ 'https://forms.googleapis.com': forms, 'https://www.googleapis.com': drive, 'https://oauth2.googleapis.com': tokens });
  try {
    await fn(local, { forms, drive, tokens });
  } finally {
    await forms.close();
    await drive.close();
    await tokens.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
};

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
});

test('form IDs: plain IDs and edit links, without repeats; responder links are named back', () => {
  const id = '1aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789_-abcd';
  assert.deepEqual(hooks.formIds(`${id}, https://docs.google.com/forms/d/${id}/edit\n 1otherFormId0123456789`), [id, '1otherFormId0123456789']);
  assert.deepEqual(hooks.formIds(''), []);
  assert.deepEqual(hooks.formIds(null), []);
  assert.equal(hooks.badFormIds(`${id} https://docs.google.com/forms/d/e/1FAIpQLSabcdef/viewform short`), 'https://docs.google.com/forms/d/e/1FAIpQLSabcdef/viewform, short');
  assert.equal(hooks.badFormIds('1FAIpQLSdeadbeef0123'), '1FAIpQLSdeadbeef0123', 'a responder ID pasted alone');
  assert.equal(hooks.badFormIds(id), null);
});

test('items, questions (one per grid row) and answers (one per question answered) from the API\'s nesting', () => {
  const items = [
    { itemId: 'i1', title: 'Pick', questionItem: { question: { questionId: 'q1', required: true, choiceQuestion: { type: 'CHECKBOX', options: [{ value: 'A' }, { isOther: true }] } } } },
    { itemId: 'i2', title: 'Section', pageBreakItem: {} },
    { itemId: 'i3', title: 'Grid', questionGroupItem: { grid: { columns: { type: 'CHECKBOX', options: [{ value: '1' }, { value: '2' }] } }, questions: [{ questionId: 'q2', rowQuestion: { title: 'Row A' } }, { questionId: 'q3', rowQuestion: { title: 'Row B' } }] } },
    { itemId: 'i4', title: 'Long', questionItem: { question: { questionId: 'q4', textQuestion: { paragraph: true } } } },
  ];
  assert.deepEqual(hooks.itemsOf(items).map((i) => [i.itemId, i.position, i.kind]), [['i1', 0, 'questionItem'], ['i2', 1, 'pageBreakItem'], ['i3', 2, 'questionGroupItem'], ['i4', 3, 'questionItem']]);
  assert.deepEqual(hooks.itemsOf(undefined), []);
  const qs = hooks.questionsOf(items);
  assert.deepEqual(qs.map((q) => [q.question_id, q.item_id, q.position, q.row, q.title, q.question_type]), [
    ['q1', 'i1', 0, null, 'Pick', 'CHECKBOX'],
    ['q2', 'i3', 2, 0, 'Grid [Row A]', 'GRID_CHECKBOX'],
    ['q3', 'i3', 2, 1, 'Grid [Row B]', 'GRID_CHECKBOX'],
    ['q4', 'i4', 3, null, 'Long', 'PARAGRAPH_TEXT'],
  ]);
  assert.deepEqual(qs[0].options, ['A', '__other_option__']);
  assert.deepEqual(qs[1].options, ['1', '2']);
  const answers = hooks.answersOf([{ responseId: 'r1', createTime: '2026-12-01T10:00:00Z', lastSubmittedTime: '2026-12-02T10:00:00Z', answers: {
    q1: { questionId: 'q1', textAnswers: { answers: [{ value: 'A' }, { value: 'Something else' }] }, grade: { score: 1, correct: true } },
    q5: { questionId: 'q5', fileUploadAnswers: { answers: [{ fileId: 'f1', fileName: 'a.pdf', mimeType: 'application/pdf' }] } },
  } }]);
  assert.deepEqual(answers.map((a) => [a.response_id, a.question_id, a.value, a.value_count, a.last_submitted_time]), [['r1', 'q1', 'A', 2, '2026-12-02T10:00:00Z'], ['r1', 'q5', 'a.pdf', 1, '2026-12-02T10:00:00Z']]);
  assert.deepEqual(answers[0].values, ['A', 'Something else']);
  assert.equal(answers[1].values, null);
  assert.deepEqual(hooks.answersOf(null), []);
});

test('sign-in: a service account key or an OAuth refresh token, with the three read-only scopes', () => {
  const auth = definition.requester.auth;
  assert.equal(auth.type, 'switch');
  assert.deepEqual(auth.cases.service_account.scopes, SCOPES);
  assert.deepEqual(SCOPES, ['https://www.googleapis.com/auth/forms.body.readonly', 'https://www.googleapis.com/auth/forms.responses.readonly', 'https://www.googleapis.com/auth/drive.metadata.readonly']);
  assert.deepEqual([auth.cases.oauth.type, auth.cases.oauth.tokenUrl], ['oauth_refresh', 'https://oauth2.googleapis.com/token']);
  const [sa, o] = definition.spec.properties.credentials.oneOf;
  assert.equal(sa.properties.service_account_key.secret, true);
  assert.equal(o.properties.client_secret.secret, true);
  assert.equal(o.properties.refresh_token.secret, true);
  assert.equal(definition.requester.base, 'https://forms.googleapis.com/v1');
});

test('error text: Google\'s error message, else the token endpoint\'s description', () => {
  const [message, description] = definition.requester.error;
  assert.equal(expr.render(message, { response: { error: { code: 404, message: 'Requested entity was not found.', status: 'NOT_FOUND' } } }), 'Requested entity was not found.');
  assert.equal(expr.render(description, { response: { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' } }), 'Token has been expired or revoked.');
  const retry = expr.compile(definition.requester.retry.when);
  assert.equal(expr.truthy(retry({ status: 403, response: { error: { errors: [{ reason: 'userRateLimitExceeded' }] } } })), true);
  assert.equal(expr.truthy(retry({ status: 403, response: { error: { errors: [{ reason: 'forbidden' }] } } })), false);
});

test('responses: "timestamp > start" with paging by token; a form made after the start is read without a filter', async () => {
  const streams = await source().streams({ credentials: oauth });
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  const responses = streams.find((s) => s.name === 'responses');
  const q = responses.def.request.query;
  const old = { parent: { id: 'f', created_time: '2025-01-01T00:00:00.000Z' } };
  assert.equal(expr.render(q.filter, { start: '2026-12-01', slice: old }, fns), 'timestamp > 2026-12-01T00:00:00.000Z');
  assert.equal(expr.render(q.filter, { start: '2026-12-01T08:09:10.123Z', slice: old }, fns), 'timestamp > 2026-12-01T08:09:10.123Z');
  assert.equal(expr.render(q.filter, { start: null, slice: old }, fns), null, 'no start: every response');
  assert.equal(expr.render(q.filter, { start: '2026-12-01', slice: { parent: { id: 'f', created_time: '2026-12-05T00:00:00.000Z' } } }, fns), null, 'a form made after the start: all of it');
  assert.deepEqual([q.pageSize, q.pageToken], [5000, '{{ page.token }}']);
  assert.deepEqual(responses.def.paginate, { type: 'token', token: '{{ response.nextPageToken }}' });
  assert.equal(responses.def.incremental.cursor, 'last_submitted_time');
  assert.equal(expr.render(responses.def.incremental.lookback, { config: {} }), '5m');
  const answers = streams.find((s) => s.name === 'answers');
  assert.deepEqual(answers.def.request, responses.def.request, 'answers come from the same list');
  assert.deepEqual(answers.def.primaryKey, ['form_id', 'response_id', 'question_id']);
  const row = responses.toRow({ responseId: 'r1', createTime: '2026-12-01T10:00:00Z', lastSubmittedTime: '2026-12-01T10:05:00.123456Z', totalScore: 4, answers: { a: {}, b: {} } }, { slice: old });
  assert.deepEqual([row.form_id, row.response_id, row.total_score, row.answer_count], ['f', 'r1', 4, 2]);
  assert.equal(responses.toRow({ responseId: 'r2' }, { slice: old }).answer_count, 0);
});

test('form files: Drive\'s list of forms not in the trash, or each given ID with files.get', async () => {
  const id = '1aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789';
  const streams = await source().streams({ credentials: oauth, form_ids: `https://docs.google.com/forms/d/${id}/edit` });
  const files = streams.find((s) => s.name === 'form_files');
  const scope = (value) => ({ ...files.rt.scope, slice: { value }, page: { token: null } });
  assert.deepEqual(files.rt.scope.vars.form_ids, [id]);
  assert.equal(expr.render(files.def.request.url, scope(id), fns), `https://www.googleapis.com/drive/v3/files/${id}`);
  assert.equal(expr.render(files.def.request.url, scope(null), fns), 'https://www.googleapis.com/drive/v3/files');
  const q = expr.renderDeep(files.def.request.query, scope(null), fns, { dropNull: true });
  assert.deepEqual([q.q, q.pageSize, q.orderBy, q.supportsAllDrives, q.includeItemsFromAllDrives], ["mimeType = 'application/vnd.google-apps.form' and trashed = false", 1000, 'createdTime', true, true]);
  assert.match(q.fields, /^nextPageToken,incompleteSearch,files\(id,name,mimeType,createdTime,modifiedTime,owners\(displayName,emailAddress\)/);
  const one = expr.renderDeep(files.def.request.query, scope(id), fns, { dropNull: true });
  assert.deepEqual(Object.keys(one).sort(), ['fields', 'supportsAllDrives']);
  const row = files.toRow({ id, name: 'F', mimeType: 'application/vnd.google-apps.form', owners: [{ displayName: 'O', emailAddress: 'o@example.com' }], createdTime: '2026-01-01T00:00:00.000Z' }, {});
  assert.deepEqual([row.id, row.owner_email, row.owner_name, row.created_time], [id, 'o@example.com', 'O', '2026-01-01T00:00:00.000Z']);
});

test('given form IDs are read even when Drive would not list them; a form that cannot be opened stops the sync', async () => {
  await withApi(async (local, { drive }) => {
    const [, quiz, , , pulse] = local.formIds();
    const streams = await source().streams({ credentials: oauth, form_ids: `${pulse}, https://docs.google.com/forms/d/${quiz}/edit` });
    const questions = streams.find((s) => s.name === 'questions');
    const rows = [];
    for await (const slice of questions.streamSlices({ syncMode: 'full_refresh', streamState: null })) {
      for await (const row of questions.readRecords({ syncMode: 'full_refresh', streamSlice: slice, streamState: null })) rows.push(row);
    }
    assert.deepEqual([...new Set(rows.map((r) => r.form_id))], [pulse, quiz]);
    assert.equal(rows.length, 8);
    assert.deepEqual(drive.requests.map((r) => r.path), [`/drive/v3/files/${pulse}`, `/drive/v3/files/${quiz}`]);
    const missing = (await source().streams({ credentials: oauth, form_ids: '1noSuchFormAnywhere000' })).find((s) => s.name === 'forms');
    await assert.rejects(async () => {
      for await (const slice of missing.streamSlices({ syncMode: 'full_refresh', streamState: null })) for await (const r of missing.readRecords({ syncMode: 'full_refresh', streamSlice: slice, streamState: null })) assert.ok(r); // eslint-disable-line no-restricted-syntax
    }, /File not found: 1noSuchFormAnywhere000/);
  });
});

test('Test source: Drive\'s forms, a given form, a refused token, a form not found, no forms, bad IDs', async () => {
  await withApi(async (local, { tokens }) => {
    const [ok, message] = await source().checkConnection({ credentials: oauth });
    assert.equal(ok, true, message);
    assert.equal(message, 'Signed in to Google Forms; the account can open forms in Google Drive, such as "Customer satisfaction survey".');
    assert.equal(tokens.requests[0].body.grant_type, 'refresh_token');
    const [one, read] = await source().checkConnection({ credentials: oauth, form_ids: local.formIds()[1] });
    assert.equal(one, true, read);
    assert.equal(read, 'Signed in to Google Forms; read form "Product quiz".');
    const [bad, why] = await source().checkConnection({ credentials: { ...oauth, refresh_token: 'wrong' } });
    assert.equal(bad, false);
    assert.match(why, /Token has been expired or revoked/);
    const [none, notFound] = await source().checkConnection({ credentials: oauth, form_ids: '1noSuchFormAnywhere000' });
    assert.equal(none, false);
    assert.match(notFound, /Google found no form 1noSuchFormAnywhere000 that the account can open \(Requested entity was not found\.\)/);
    const wrongLink = await source().check({ credentials: oauth, form_ids: 'https://docs.google.com/forms/d/e/1FAIpQLSabc/viewform' });
    assert.equal(wrongLink.connectionStatus.status, 'FAILED');
    assert.match(wrongLink.connectionStatus.message, /These are not form IDs or edit links: https:\/\/docs\.google\.com\/forms\/d\/e\/1FAIpQLSabc\/viewform/);
  });
  const realFetch = global.fetch;
  global.fetch = async (url) => new Response(JSON.stringify(String(url).startsWith('https://oauth2') ? { access_token: 'a', expires_in: 3599 } : { kind: 'drive#fileList', files: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
  try {
    const [empty, msg] = await source().checkConnection({ credentials: oauth });
    assert.equal(empty, false);
    assert.match(msg, /the account can open no form in Google Drive/);
  } finally {
    global.fetch = realFetch;
  }
});

test('the recorded API answers like Google: partial responses, the filter checked, page tokens tied to it', () => {
  const local = createGoogleFormsApi();
  local.tokenHandler({ method: 'POST', path: '/token', body: { grant_type: 'refresh_token', client_id: local.client.id, client_secret: local.client.secret, refresh_token: local.client.refresh } });
  const headers = { authorization: 'Bearer recorded-forms-access-1' };
  const plain = local.driveHandler({ path: '/drive/v3/files', query: new URLSearchParams(), headers });
  assert.deepEqual(Object.keys(plain.json.files[0]).sort(), ['id', 'kind', 'mimeType', 'name'], 'without fields only the default ones');
  const survey = local.formIds()[0];
  const bad = local.formsHandler({ path: `/v1/forms/${survey}/responses`, query: new URLSearchParams({ filter: 'createTime > 2026-01-01' }), headers });
  assert.equal(bad.status, 400);
  const page = local.formsHandler({ path: `/v1/forms/${survey}/responses`, query: new URLSearchParams({ filter: 'timestamp >= 2000-01-01T00:00:00Z' }), headers });
  assert.equal(page.json.responses.length, 500);
  assert.equal(page.json.responses[0].formId, undefined, 'the list leaves out formId');
  const mismatch = local.formsHandler({ path: `/v1/forms/${survey}/responses`, query: new URLSearchParams({ pageToken: page.json.nextPageToken }), headers });
  assert.equal(mismatch.status, 400);
  assert.equal(local.formsHandler({ path: `/v1/forms/${survey}`, query: new URLSearchParams(), headers: {} }).status, 401);
});

test('the connector registers with the core and lists its streams; responses and answers are incremental', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const studio = fakeApi();
  studio.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(studio);
  const catalog = await coreApi.invoke('inlet:discover', 'source-google-forms', { credentials: oauth });
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['responses', 'answers']);
  studio.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const studio = fakeApi();
  studio.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(studio), /0\.2\.0 or later/);
});
