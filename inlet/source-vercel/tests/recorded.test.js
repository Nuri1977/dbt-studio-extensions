'use strict';
// End to end against recorded Vercel responses (tests/recorded/vercelApi.js,
// sample data written by hand in the shape of Vercel's REST API reference,
// not captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then new and changed data and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createVercelApi } = require('./recorded/vercelApi');
const connector = require('../main');

const api = createVercelApi();
// The token pasted with "Bearer " in front; a team; deployments from 60 days
// back (a day's start, so the count does not change with the time of day).
const start = new Date(Math.floor(Date.now() / 86400000) * 86400000 - 60 * 86400000).toISOString().slice(0, 10);
const config = { access_token: ` Bearer ${api.token} `, team_id: api.team, start_date: start };

runRecordedApiSuite({
  name: 'Vercel',
  type: 'source-vercel',
  connector,
  api: { origins: { [api.origin]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, access_token: 'wrong' },
  badMessage: /Vercel refused the access token \(Not authorized\)/,
  streams: ['user', 'teams', 'projects', 'deployments', 'project_env_vars', 'domains', 'aliases', 'team_members', 'webhooks'],
  // Everything once; deployments of the last 60 days (one every 3 hours),
  // paged back by until=pagination.next.
  first: { user: 1, teams: 2, projects: 25, deployments: 480, project_env_vars: 75, domains: 30, aliases: 140, team_members: 14, webhooks: 1 },
  // Full refresh streams again (a new project with its variables, a new
  // member); deployments: the one at the saved cursor (an hour of look-back)
  // and the three new ones.
  second: { user: 1, teams: 2, projects: 26, deployments: 4, project_env_vars: 78, domains: 30, aliases: 140, team_members: 15, webhooks: 1 },
  after: async ({ n, requests }) => {
    assert.ok(requests.every((r) => r.method === 'GET'), 'only reads');
    assert.ok(requests.filter((r) => /^\/v(10\/projects|7\/deployments|5\/domains|4\/aliases)$/.test(r.path)).every((r) => r.query.get('teamId') === api.team), 'the team on team resources');
    assert.equal(await n("SELECT count(*) AS n FROM raw.project_env_vars WHERE to_json(raw.project_env_vars)::VARCHAR LIKE '%api.example.com%'"), 0, 'no values kept');
    assert.equal(await n("SELECT count(*) AS n FROM raw.projects WHERE name = 'site-3-renamed'"), 1);
  },
});
