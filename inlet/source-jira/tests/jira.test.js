'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { isoTime, jqlTime, siteOf, issueRow, spec } = require('../lib/jiraSource');
const { fakeApi } = require('../../core/tests/support/studio');
const { startApi, redirect } = require('../../core/tests/support/apiServer');
const { createJiraApi } = require('./recorded/jiraApi');
const core = require('../../core/main');
const connector = require('../main');

test('times: Jira offsets become ISO; JQL gets the minute in the user zone', () => {
  assert.equal(isoTime('2025-03-01T10:00:00.000+0100'), '2025-03-01T09:00:00.000Z');
  assert.equal(jqlTime('2025-03-01T09:00:59.900Z', 'Europe/Skopje'), '2025-03-01 10:00');
  assert.equal(jqlTime('2025-07-01T09:00:00Z', 'Europe/Skopje'), '2025-07-01 11:00');
  assert.equal(jqlTime('2025-07-01T09:00:00Z', 'America/New_York'), '2025-07-01 05:00');
});

test('the site is read from a name, a domain or a link', () => {
  assert.equal(siteOf('rosetta'), 'rosetta.atlassian.net');
  assert.equal(siteOf('https://Rosetta.atlassian.net/jira/your-work'), 'rosetta.atlassian.net');
  assert.equal(siteOf('jira.example.com'), null);
});

test('issue rows: names of nested values, custom fields as JSON, the token is a secret', () => {
  const row = issueRow({ id: 1, key: 'A-1', fields: { project: { id: 5, key: 'A' }, status: { name: 'Done', statusCategory: { key: 'done' } }, customfield_10016: 3, customfield_10099: null, labels: ['x'], components: [{ name: 'UI' }] } });
  assert.deepEqual([row.id, row.project_id, row.status_category, row.components[0]], ['1', '5', 'done', 'UI']);
  assert.deepEqual(row.custom_fields, { customfield_10016: 3 });
  assert.equal(spec().connectionSpecification.properties.api_token.secret, true);
});

test('only the projects asked for: issues by JQL, worklogs by their issue', async () => {
  const api = createJiraApi();
  const server = await startApi(api.handler);
  redirect({ 'https://rosetta.atlassian.net': server });
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const cApi = fakeApi();
  cApi.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(cApi);
  try {
    const { createJiraSource } = require('../lib/jiraSource'); // eslint-disable-line global-require
    const source = createJiraSource(inlet);
    const config = { site: 'rosetta', email: api.email, api_token: api.apiToken, projects: ['inl', 'NOPE'] };
    const [ok, text] = await source.checkConnection(config);
    assert.equal(ok, true);
    assert.match(text, /1 project to read; cannot browse: NOPE/);
    const streams = await source.streams(config);
    const keys = [];
    for await (const r of streams[0].readRecords({ syncMode: 'full_refresh' })) keys.push(r.key);
    assert.ok(keys.length === 120 && keys.every((k) => k.startsWith('INL-')));
    let worklogs = 0;
    for await (const w of streams[2].readRecords({ syncMode: 'full_refresh' })) {
      assert.equal(Number(w.issue_id) % 2, 0);
      worklogs += 1;
    }
    assert.equal(worklogs, 160);
    assert.match(server.requests.find((r) => r.path === '/rest/api/3/search/jql').body.jql, /^project in \(INL\) ORDER BY updated ASC$/);
  } finally {
    cApi.dispose();
    coreApi.dispose();
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
});
