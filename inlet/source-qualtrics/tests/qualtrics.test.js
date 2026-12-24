'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const zlib = require('node:zlib');
const { fakeApi } = require('../../core/tests/support/studio');
const { startApi, redirect } = require('../../core/tests/support/apiServer');
const core = require('../../core/main');
const { validateDefinition, loadConfigSource } = require('../../core/lib/declarative');
const expr = require('../../core/lib/expr');
const connector = require('../main');
const definition = require('../connector.json');
const hooks = require('../hooks');
const { createQualtricsApi, ORIGIN } = require('./recorded/qualtricsApi');

hooks.setWaits({ poll: [0], every: 0 });
const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'), { hooks });
const config = { datacenter: 'fra1', credentials: { auth_type: 'api_token', api_token: 't' }, start_date: '2025-01-01', survey_ids: '', lookback_minutes: 5 };
const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {} };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};
const withApi = async (fn) => {
  const api = createQualtricsApi();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server });
  try { await fn(api, server); } finally { await server.close(); delete process.env.INLET_HTTP_REDIRECT; hooks.forgetAccessTokens(); }
};

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
});

test('the datacenter: an ID or a qualtrics.com host, nothing else', () => {
  assert.equal(varsOf({ datacenter: 'iad1' }).host, 'iad1.qualtrics.com');
  assert.equal(varsOf({ datacenter: ' FRA1 ' }).host, 'fra1.qualtrics.com');
  assert.equal(varsOf({ datacenter: 'https://acme.iad1.qualtrics.com/jfe/form' }).host, 'acme.iad1.qualtrics.com');
  assert.equal(varsOf({ datacenter: 'evil.example.com' }).host, null);
  assert.equal(definition.requester.base, 'https://{{ vars.host }}/API/v3');
});

test('exports: times in whole seconds with Z; zip files and plain JSON both read', () => {
  assert.equal(hooks.exportTime('2025-01-01'), '2025-01-01T00:00:00Z');
  assert.equal(hooks.exportTime('2025-01-01T10:20:30.999Z'), '2025-01-01T10:20:30Z');
  assert.equal(hooks.exportTime(null), null);
  assert.equal(hooks.fileText(Buffer.from('{"responses":[]}')), '{"responses":[]}');
  const api = createQualtricsApi();
  const job = api.handler({ method: 'POST', path: `/API/v3/surveys/${api.surveyId(0)}/export-responses`, query: new URLSearchParams(), headers: { 'x-api-token': api.token }, body: { format: 'json' } });
  const { progressId } = job.json.result;
  api.handler({ method: 'GET', path: `/API/v3/surveys/${api.surveyId(0)}/export-responses/${progressId}`, query: new URLSearchParams(), headers: { 'x-api-token': api.token } });
  const done = api.handler({ method: 'GET', path: `/API/v3/surveys/${api.surveyId(0)}/export-responses/${progressId}`, query: new URLSearchParams(), headers: { 'x-api-token': api.token } });
  assert.equal(done.json.result.status, 'complete');
  const file = api.handler({ method: 'GET', path: `/API/v3/surveys/${api.surveyId(0)}/export-responses/${done.json.result.fileId}/file`, query: new URLSearchParams(), headers: { 'x-api-token': api.token } });
  assert.equal(JSON.parse(hooks.fileText(file.text)).responses.length, 600);
  assert.equal(hooks.unzip(file.text)[0].name, `${api.surveyId(0)}.json`);
  assert.throws(() => hooks.unzip(zlib.deflateRawSync(Buffer.from('x'))), /not a zip archive/);
});

test('streams: responses read by the export hook, incremental on last modified; optional streams', async () => {
  const names = (await source().streams(config)).map((s) => s.name);
  assert.deepEqual(names, ['surveys', 'survey_questions', 'responses', 'distributions']);
  const all = await source().streams({ ...config, include_users_and_groups: true, include_directory: true });
  assert.deepEqual(all.map((s) => s.name), ['surveys', 'survey_questions', 'responses', 'distributions', 'users', 'groups', 'directories', 'mailing_lists', 'contacts']);
  const responses = all.find((s) => s.name === 'responses').def;
  assert.equal(responses.read, 'readResponses');
  assert.equal(responses.incremental.cursor, 'last_modified_date');
  assert.equal(expr.render(responses.incremental.lookback, { config }), '5m');
  assert.deepEqual(definition.defaults.paginate, { type: 'next_url', url: '{{ response.result.nextPage }}' });
});

test('Test source: API token, OAuth client, refused, bad settings', async () => {
  await withApi(async (api, server) => {
    const ok = await source().check({ ...config, credentials: { auth_type: 'api_token', api_token: api.token } });
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, 'Signed in to Qualtrics (fra1.qualtrics.com) as reader#acme.');
    assert.equal(server.requests[0].path, '/API/v3/whoami');
    assert.equal(server.requests[0].headers['x-api-token'], api.token);
    const oauth = await source().check({ ...config, credentials: { auth_type: 'oauth_client', client_id: api.client.id, client_secret: api.client.secret, scope: 'read:surveys' } });
    assert.equal(oauth.connectionStatus.status, 'SUCCEEDED', oauth.connectionStatus.message);
    const token = server.requests.find((r) => r.path === '/oauth2/token');
    assert.deepEqual(token.body, { grant_type: 'client_credentials', scope: 'read:surveys' });
    const badClient = await source().check({ ...config, credentials: { auth_type: 'oauth_client', client_id: 'x', client_secret: 'y' } });
    assert.match(badClient.connectionStatus.message, /refused the OAuth client \(Client authentication failed\)/);
    const refused = await source().check({ ...config, credentials: { auth_type: 'api_token', api_token: 'nope' } });
    assert.match(refused.connectionStatus.message, /refused the sign-in \(Authentication failed\.\)/);
    assert.match((await source().check({ ...config, datacenter: 'evil.example.com' })).connectionStatus.message, /Type your Qualtrics datacenter ID/);
    assert.match((await source().check({ ...config, credentials: { auth_type: 'api_token', api_token: ' ' } })).connectionStatus.message, /Paste a Qualtrics API token/);
    assert.match((await source().check({ ...config, credentials: { auth_type: 'api_token', api_token: api.token }, survey_ids: 'SV_1,abc' })).connectionStatus.message, /Survey IDs start with SV_/);
  });
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-qualtrics'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-qualtrics', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), ['surveys', 'survey_questions', 'responses', 'distributions']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
