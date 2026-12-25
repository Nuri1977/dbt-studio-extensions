'use strict';
// Recorded Buildkite REST API (v2) for the tests, written by hand in the shape
// of Buildkite's API documentation (buildkite.com/docs/apis/rest-api); NOT
// captured from a real organization. Every name in it is made up.
//
// https://api.buildkite.com/v2/organizations/<slug>/... with
// "Authorization: Bearer <token>". Lists take page and per_page (at most 100)
// and send the next page in a Link header. Builds come newest first and take
// created_from (ISO time). Errors are { message }; one 429 on the way.

const ORIGIN = 'https://api.buildkite.com';
const TOKEN = 'bkua_recorded000000000000000000';
const ORG = 'acme-inc';
const DAY = 86400000;
const iso = (t) => (t === null ? null : new Date(t).toISOString());

const createBuildkiteApi = () => {
  let calls = 0;
  const NOW = Math.floor(Date.now() / DAY) * DAY;
  const pipelines = Array.from({ length: 12 }, (_, k) => ({ id: `pl-${k}`, slug: `app-${k}`, name: `App ${k}`, description: '', repository: `git@github.com:acme/app-${k}.git`, default_branch: 'main', visibility: 'private', cluster_id: `cl-${k % 2}`, builds_url: `${ORIGIN}/v2/organizations/${ORG}/pipelines/app-${k}/builds`, web_url: `https://buildkite.com/${ORG}/app-${k}`, created_at: iso(NOW - 300 * DAY), archived_at: k === 11 ? iso(NOW - 5 * DAY) : null }));
  const build = (k, t) => ({ id: `b-${k}`, number: k + 1, state: k % 9 ? 'passed' : 'failed', blocked: false, pipeline: { id: `pl-${k % 12}`, slug: `app-${k % 12}` }, branch: 'main', commit: `c0ffee${k}`, message: `Change ${k}`, source: 'webhook', creator: { id: 'u1', name: 'Dev One' }, jobs: [{ id: `j-${k}-1`, type: 'script' }, { id: `j-${k}-2`, type: 'script' }], web_url: `https://buildkite.com/${ORG}/app-${k % 12}/builds/${k + 1}`, created_at: iso(t), scheduled_at: iso(t), started_at: iso(t + 60000), finished_at: iso(t + 600000) });
  // 250 builds, five a day over the last 50 days (the newest today).
  const builds = Array.from({ length: 250 }, (_, k) => build(k, NOW - (49 - Math.floor(k / 5)) * DAY + (k % 5) * 3600000));
  const data = {
    pipelines,
    builds,
    agents: Array.from({ length: 8 }, (_, k) => ({ id: `ag-${k}`, name: `agent-${k}`, connection_state: k % 4 ? 'connected' : 'disconnected', hostname: `host-${k}`, ip_address: `10.0.0.${k}`, version: '3.80.0', user_agent: 'buildkite-agent/3.80.0', meta_data: ['queue=default'], job: k === 2 ? { id: 'j-249-1' } : null, created_at: iso(NOW - 30 * DAY), last_job_finished_at: iso(NOW - DAY) })),
    clusters: [0, 1].map((k) => ({ id: `cl-${k}`, name: k ? 'Linux' : 'Default', description: null, color: '#14CC80', emoji: ':rocket:', default_queue: { id: `q-${k}` }, created_at: iso(NOW - 200 * DAY) })),
    teams: Array.from({ length: 3 }, (_, k) => ({ id: `t-${k}`, name: `Team ${k}`, slug: `team-${k}`, description: '', privacy: 'visible', default: k === 0, created_at: iso(NOW - 250 * DAY) })),
  };

  const handler = (req) => {
    calls += 1;
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { message: 'Authentication required. Please supply a valid API Access Token' } };
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'Rate limit exceeded' } };
    const prefix = `/v2/organizations/${ORG}`;
    if (!req.path.startsWith(prefix)) return { status: 404, json: { message: 'No organization found' } };
    const what = req.path.slice(prefix.length).replace(/^\//, '');
    if (what === '') return { json: { id: 'org-1', slug: ORG, name: 'Acme Inc', web_url: `https://buildkite.com/${ORG}` } };
    let rows = data[what];
    if (!rows) return { status: 404, json: { message: 'Not Found' } };
    if (what === 'builds') {
      const from = req.query.get('created_from');
      rows = rows.filter((b) => !from || b.created_at >= new Date(from).toISOString()).slice().reverse();
    }
    const per = Number(req.query.get('per_page') || 30);
    if (per > 100) return { status: 422, json: { message: 'per_page must be at most 100' } };
    const page = Number(req.query.get('page') || 1);
    const slice = rows.slice((page - 1) * per, page * per);
    const headers = {};
    if (page * per < rows.length) {
      const next = new URLSearchParams(req.query);
      next.set('page', String(page + 1));
      headers.link = `<${ORIGIN}${req.path}?${next}>; rel="next"`;
    }
    return { headers, json: slice };
  };

  return {
    token: TOKEN,
    org: ORG,
    handler,
    // A new build today.
    advance: () => { builds.push(build(250, NOW + 6 * 3600000)); },
  };
};

module.exports = { createBuildkiteApi, ORIGIN };
