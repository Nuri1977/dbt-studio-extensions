'use strict';
// End to end against recorded LaunchDarkly responses
// (tests/recorded/launchdarklyApi.js, sample data written by hand in the
// shape of LaunchDarkly's API reference, not captured from a real account):
// check, discover, a first sync of every stream into a DuckDB warehouse (with
// one rate limit answer on the way), then new and changed data and an
// incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createLaunchDarklyApi } = require('./recorded/launchdarklyApi');
const connector = require('../main');

const api = createLaunchDarklyApi();
// The token pasted with spaces around it; every project; the audit log of the
// last 90 days (no start date).
const config = { instance: 'app.launchdarkly.com', access_token: ` ${api.token} `, project_keys: '', start_date: '' };

runRecordedApiSuite({
  name: 'LaunchDarkly',
  type: 'source-launchdarkly',
  connector,
  api: { origins: { [api.origin]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, access_token: 'api-wrong' },
  badMessage: /LaunchDarkly \(app\.launchdarkly\.com\) refused the access token \(Invalid access token \(unauthorized\)\)/,
  streams: ['projects', 'environments', 'flags', 'flag_environments', 'segments', 'metrics', 'members', 'teams', 'custom_roles', 'webhooks', 'audit_log'],
  // Every project, environment, flag (45 a project, 3 pages), flag state in
  // each environment, segment, metric, member, team, role and webhook; audit
  // log entries of the last 90 days (one every two hours).
  first: { projects: 3, environments: 9, flags: 135, flag_environments: 405, segments: 108, metrics: 24, members: 47, teams: 6, custom_roles: 5, webhooks: 3, audit_log: 1080 },
  // Full refresh streams again (a new flag and member); segments: the one at
  // each environment's saved cursor read again, plus the changed and the new
  // one; audit log: the entry at the cursor (5 minutes of look-back) and the
  // five new ones.
  second: { projects: 3, environments: 9, flags: 136, flag_environments: 408, segments: 11, metrics: 24, members: 48, teams: 6, custom_roles: 5, webhooks: 3, audit_log: 6 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.every((r) => r.headers['ld-api-version'] === '20240415'), 'the API version on every request');
    assert.ok(requests.every((r) => r.method === 'GET'), 'only reads');
    const [f] = await warehouse("SELECT is_on, version::INTEGER AS version FROM raw.flag_environments WHERE project_key = 'web' AND environment_key = 'staging' AND flag_key = 'web-flag-1'");
    assert.deepEqual(f, { is_on: true, version: 4 });
    assert.equal(await n("SELECT count(*) AS n FROM raw.environments WHERE to_json(raw.environments)::VARCHAR LIKE '%never-read%'"), 0, 'no SDK keys kept');
    assert.equal(await n('SELECT count(*) AS n FROM raw.audit_log'), 1085);
    assert.equal(await n('SELECT count(*) AS n FROM raw.webhooks WHERE is_on'), 2);
    assert.equal(await n("SELECT count(*) AS n FROM raw.segments WHERE project_key = 'mobile' AND environment_key = 'production' AND version = 3"), 1, 'the changed segment');
    const audit = requests.filter((r) => r.path === '/api/v2/auditlog');
    assert.ok(audit.length > 50 && audit.every((r) => /^\d+$/.test(r.query.get('after')) && /^\d+$/.test(r.query.get('before'))), 'the audit log paged back by before, in milliseconds');
  },
});
