'use strict';
// End to end against recorded Sentry responses (tests/recorded/sentryApi.js,
// sample data in the shape of Sentry's API reference, not captured from a
// real organization): check, discover, a first sync of every stream into a
// DuckDB warehouse (with one rate limit answer on the way), then new and
// changed data and an incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createSentryApi } = require('./recorded/sentryApi');
const connector = require('../main');

const api = createSentryApi();
const config = { organization: `https://${api.org}.sentry.io/issues/`, auth_token: api.token, start_date: '2025-06-01', issue_query: '', lookback_minutes: 60 };

runRecordedApiSuite({
  name: 'Sentry',
  type: 'source-sentry',
  connector,
  api: { origins: { [api.origin]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, auth_token: 'wrong' },
  badMessage: /Sentry refused the auth token: Invalid token/,
  streams: ['projects', 'teams', 'members', 'repositories', 'releases', 'issues', 'events'],
  // Issues and events since the start date (30 issues last seen, and 40
  // events received, before it are not asked for); the rest in full.
  first: { projects: 6, teams: 4, members: 130, repositories: 5, releases: 230, issues: 450, events: 1260 },
  // Full refresh streams again in full (one new project, member, repository
  // and two releases); issues: six new, four seen again and the one at the
  // saved cursor (the look-back); events: twenty new, three in the new
  // project and the one at the saved cursor.
  second: { projects: 7, teams: 4, members: 131, repositories: 6, releases: 232, issues: 11, events: 24 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.projects'), 7);
    assert.equal(await n('SELECT count(*) AS n FROM raw.releases'), 232);
    assert.equal(await n('SELECT count(*) AS n FROM raw.issues'), 456);
    const [i] = await warehouse("SELECT status, count, typeof(count) AS ty, typeof(last_seen) AS ls, project_slug, short_id, assigned_to_type FROM raw.issues WHERE id = '6100020'");
    assert.deepEqual(i, { status: 'resolved', count: 75n, ty: 'BIGINT', ls: 'TIMESTAMP WITH TIME ZONE', project_slug: 'app-0', short_id: 'APP-0-K', assigned_to_type: null });
    assert.ok((await warehouse("SELECT last_seen > TIMESTAMPTZ '2026-06-01 00:00:00+00' AS recent FROM raw.issues WHERE id = '6100010'"))[0].recent, 'a re-seen issue has its new last_seen');
    assert.equal(await n("SELECT count(*) AS n FROM raw.issues WHERE status = 'unresolved'"), 456 - 46 - 46);
    assert.equal(await n('SELECT count(*) AS n FROM raw.events'), 1283);
    assert.equal(await n("SELECT count(*) AS n FROM raw.events WHERE project_slug = 'app-6' AND project_id = '4506'"), 3);
    const [e] = await warehouse("SELECT event_type, group_id, json_extract_string(tags, '$[0].key') AS tag, typeof(date_created) AS ty FROM raw.events WHERE id = (SELECT min(id) FROM raw.events)");
    assert.deepEqual([e.event_type, e.tag, e.ty], ['error', 'environment', 'TIMESTAMP WITH TIME ZONE']);
    assert.equal(await n('SELECT count(*) AS n FROM raw.members WHERE user_id IS NULL AND pending'), 5, 'pending invites have no user');
    assert.equal((await warehouse("SELECT team_slug FROM raw.projects WHERE slug = 'app-5'"))[0].team_slug, null);

    const path = (p) => requests.filter((r) => r.path === `/api/0/organizations/rosetta-labs/${p}/`);
    const issues = path('issues');
    assert.ok(issues.every((r) => r.query.get('query') === '' && r.query.get('sort') === 'date' && r.query.get('limit') === '100' && r.query.get('collapse') === 'stats'), 'all issues, last seen first, 100 a page');
    assert.equal(issues[0].query.get('start'), '2025-06-01T00:00:00Z', 'the first sync starts at the start date');
    assert.match(issues[0].query.get('end'), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    assert.ok(Date.parse(issues[issues.length - 1].query.get('start')) > Date.parse('2026-01-01T00:00:00Z'), 'the incremental sync starts near the saved cursor');
    // Link header paging: the next part of the last page says results="false",
    // so no empty page is asked for (130 members = two pages a sync).
    assert.equal(path('members').length, 4);
    assert.equal(path('releases').length, 3 + 3);
    assert.ok(path('releases').some((r) => r.query.get('cursor') === '0:200:0'));
    const events = requests.filter((r) => /^\/api\/0\/projects\/rosetta-labs\/app-\d\/events\/$/.test(r.path));
    assert.ok(events.every((r) => r.query.has('start') && r.query.has('end')), 'events asked for in a time window');
    assert.ok(events.some((r) => r.path.includes('/app-6/')), 'the new project is read too');
    assert.equal(requests.filter((r) => r.headers.authorization !== 'Bearer sntryu_recorded-sentry-token').length, 1, 'only the refused-token check went without the token');
  },
});
