'use strict';
// End to end against recorded Netlify responses (tests/recorded/netlifyApi.js,
// sample data written by hand in the shape of Netlify's API documentation,
// not captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then new and changed data and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createNetlifyApi } = require('./recorded/netlifyApi');
const connector = require('../main');

const api = createNetlifyApi();
// The token pasted with "Bearer " and spaces around it; every site; all history.
const config = { access_token: ` Bearer ${api.token} `, site_ids: '', start_date: '', lookback_hours: 24 };

runRecordedApiSuite({
  name: 'Netlify',
  type: 'source-netlify',
  connector,
  api: { origins: { [api.origin]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, access_token: 'nfp_wrong' },
  badMessage: /Netlify refused the personal access token \(Access Denied: your token is not valid\)/,
  streams: ['user', 'accounts', 'members', 'sites', 'deploys', 'builds', 'forms', 'submissions', 'hooks', 'env_vars', 'dns_zones', 'dns_records'],
  // Every team, member, site, form, hook, env var name and DNS zone and
  // record; all deploys, builds and submissions (no start date).
  first: { user: 1, accounts: 2, members: 15, sites: 120, deploys: 7800, builds: 6630, forms: 80, submissions: 3540, hooks: 60, env_vars: 480, dns_zones: 6, dns_records: 55 },
  // Full refresh streams again (a new site with its forms, hooks and env
  // vars, a new DNS record); deploys and builds of the last 24 hours read
  // again (the look-back) and the new site's; the new submissions.
  second: { user: 1, accounts: 2, members: 15, sites: 121, deploys: 398, builds: 341, forms: 82, submissions: 3, hooks: 62, env_vars: 484, dns_zones: 6, dns_records: 56 },
  after: async ({ n, requests }) => {
    assert.ok(requests.every((r) => r.method === 'GET'), 'only reads');
    assert.ok(requests.every((r) => r.headers.authorization === `Bearer ${api.token}` || r.headers.authorization === 'Bearer nfp_wrong'), 'the token, trimmed, on every request');
    assert.equal(await n("SELECT count(*) AS n FROM raw.env_vars WHERE to_json(raw.env_vars)::VARCHAR LIKE '%never-read%'"), 0, 'no secret values kept');
  },
});
