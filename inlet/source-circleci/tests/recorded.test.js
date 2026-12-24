'use strict';
// End to end against recorded CircleCI responses (tests/recorded/circleciApi.js,
// sample data written by hand in the shape of CircleCI's API reference, not
// captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then new and changed data and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createCircleciApi } = require('./recorded/circleciApi');
const connector = require('../main');

const api = createCircleciApi();
const startDate = new Date(api.day0).toISOString().slice(0, 10);
// The token pasted with spaces around it; one project as a slug, one as its
// address in the CircleCI web app, on two lines.
const config = { api_token: ` ${api.token} `, project_slugs: 'gh/acme/api,\n https://app.circleci.com/pipelines/github/acme/web ', start_date: startDate, lookback_hours: 24, insights_window: 'last-30-days' };

runRecordedApiSuite({
  name: 'CircleCI',
  type: 'source-circleci',
  connector,
  api: { origins: { [api.origin]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_token: 'wrong' },
  badMessage: /CircleCI refused the token \(You must log in first\.\)/,
  streams: ['projects', 'pipelines', 'workflows', 'jobs', 'schedules', 'project_environment_variables', 'workflow_insights', 'contexts', 'context_environment_variables', 'collaborations'],
  // Pipelines from the start date on (110 of 150 on api, 43 of 50 on web),
  // their workflows (one each, and a deploy workflow on every third) and
  // their jobs (3 a build-test workflow, 2 a deploy workflow); contexts
  // once though both projects share the organization.
  first: { projects: 2, pipelines: 153, workflows: 204, jobs: 561, schedules: 1, project_environment_variables: 3, workflow_insights: 4, contexts: 3, context_environment_variables: 6, collaborations: 2 },
  // The three new pipelines, and the two newest web pipelines again (24
  // hours before the saved cursor), with the workflow that has finished.
  second: { projects: 2, pipelines: 5, workflows: 6, jobs: 17, schedules: 1, project_environment_variables: 3, workflow_insights: 4, contexts: 3, context_environment_variables: 6, collaborations: 2 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(api.rateLimited(), 'one 429 was answered, and the read went on');
    assert.ok(requests.every((r) => r.headers['circle-token'] === api.token || r.headers['circle-token'] === 'wrong'), 'the token on every request, trimmed');

    const [p] = await warehouse("SELECT slug, organization_id, vcs_provider, default_branch FROM raw.projects WHERE name = 'web'");
    assert.deepEqual(p, { slug: 'gh/acme/web', organization_id: 'b1c2d3e4-0000-4000-8000-000000000001', vcs_provider: 'GitHub', default_branch: 'main' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.pipelines WHERE project_slug = 'gh/acme/api'"), 112);
    assert.equal(await n('SELECT count(*) AS n FROM raw.pipelines WHERE created_at < ' + `'${startDate}'::TIMESTAMPTZ`), 0, 'nothing before the start date');
    const [pl] = await warehouse("SELECT number::INTEGER AS number, trigger_type, trigger_actor_login, vcs_branch, vcs_tag, vcs_review_url, vcs_commit_subject, trigger_parameters->'git'->>'checkout_sha' AS sha, typeof(created_at) AS ty FROM raw.pipelines WHERE project_slug = 'gh/acme/api' AND number = 100");
    assert.deepEqual(pl, { number: 100, trigger_type: 'scheduled_pipeline', trigger_actor_login: 'dev2', vcs_branch: null, vcs_tag: 'v1.100', vcs_review_url: 'https://github.com/acme/api/pull/100', vcs_commit_subject: 'Change 100', sha: 'sha000100', ty: 'TIMESTAMP WITH TIME ZONE' });

    const [w] = await warehouse("SELECT status, stopped_at IS NOT NULL AS stopped FROM raw.workflows WHERE project_slug = 'gh/acme/web' AND pipeline_number = 50 AND name = 'build-test'");
    assert.deepEqual(w, { status: 'success', stopped: true }, 'the workflow that was running was read again with its final status');
    assert.equal(await n("SELECT count(*) AS n FROM raw.workflows WHERE status = 'on_hold'"), await n("SELECT count(*) AS n FROM raw.jobs WHERE type = 'approval' AND status = 'on_hold'"));
    const [j] = await warehouse("SELECT j.name, j.status, j.workflow_name, j.pipeline_number::INTEGER AS pn, json_array_length(j.dependencies)::INTEGER AS deps FROM raw.jobs j WHERE j.project_slug = 'gh/acme/api' AND j.pipeline_number = 99 AND j.name = 'test'");
    assert.deepEqual(j, { name: 'test', status: 'failed', workflow_name: 'build-test', pn: 99, deps: 1 });
    assert.equal(await n('SELECT count(*) AS n FROM raw.jobs'), 572, 'every job read, each once');
    assert.equal(await n('SELECT count(*) AS n FROM raw.jobs j LEFT JOIN raw.workflows w ON w.id = j.workflow_id WHERE w.id IS NULL'), 0, 'every job belongs to a workflow read');

    const [s] = await warehouse("SELECT name, project_slug, actor_login, timetable->>'per-hour' AS per_hour FROM raw.schedules");
    assert.deepEqual(s, { name: 'nightly', project_slug: 'gh/acme/api', actor_login: 'dev1', per_hour: '1' });
    assert.deepEqual((await warehouse("SELECT name FROM raw.project_environment_variables WHERE project_slug = 'gh/acme/api' ORDER BY name")).map((r) => r.name), ['DATABASE_URL', 'NPM_TOKEN']);
    const [i] = await warehouse("SELECT total_runs::INTEGER AS runs, failed_runs::INTEGER AS failed, reporting_window, duration_p95_seconds::INTEGER AS p95 FROM raw.workflow_insights WHERE project_slug = 'gh/acme/web' AND name = 'deploy'");
    assert.deepEqual(i, { runs: 47, failed: 7, reporting_window: 'last-30-days', p95: 900 });
    assert.equal(await n("SELECT count(*) AS n FROM raw.context_environment_variables v JOIN raw.contexts c ON c.id = v.context_id WHERE c.name = 'aws-prod'"), 3);
    assert.deepEqual((await warehouse('SELECT vcs_type FROM raw.collaborations ORDER BY vcs_type')).map((r) => r.vcs_type), ['circleci', 'github']);

    const insights = requests.filter((r) => r.path.startsWith('/api/v2/insights/'));
    assert.ok(insights.every((r) => r.query.get('reporting-window') === 'last-30-days' && r.query.get('all-branches') === 'true'));
    const pages = requests.filter((r) => r.path === '/api/v2/project/gh/acme/api/pipeline');
    assert.ok(pages.some((r) => r.query.get('page-token')), 'pipelines were paged');
    // First sync: 110 pipelines since the start date on 20-a-page pages, and
    // paging stopped at the first page that goes past it (pipelines,
    // workflows, jobs each); the incremental sync read one page.
    assert.equal(pages.filter((r) => !r.query.get('page-token')).length, 6, 'one first page per stream per sync');
    assert.ok(requests.filter((r) => r.path === '/api/v2/context').every((r) => r.query.get('owner-id') === 'b1c2d3e4-0000-4000-8000-000000000001' && r.query.get('owner-type') === 'organization'));
  },
});
