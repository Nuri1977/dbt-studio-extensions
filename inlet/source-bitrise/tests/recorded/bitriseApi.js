'use strict';
// Recorded Bitrise API (v0.1) for the tests, written by hand in the shape of
// Bitrise's API reference (api-docs.bitrise.io); NOT captured from a real
// account. Every name in it is made up.
//
// The token goes bare in the Authorization header, on https://api.bitrise.io/v0.1.
// Lists answer { data, paging: { total_item_count, page_item_limit, next } } and
// take limit and next; builds also take after (Unix seconds). Errors are
// { message }; one 429 on the way.

const ORIGIN = 'https://api.bitrise.io';
const TOKEN = 'br-token-123';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString();

const createBitriseApi = () => {
  let calls = 0;
  const T0 = Date.now() - 10 * 24 * HOUR;
  const owner = { account_type: 'organization', name: 'Acme', slug: 'org1' };
  const apps = ['a1', 'a2'].map((slug) => ({ slug, title: `App ${slug}`, project_type: 'ios', provider: 'github', repo_owner: 'acme', repo_slug: slug, repo_url: `https://example.com/${slug}`, is_disabled: false, is_public: false, status: 1, owner }));
  const builds = [];
  const addBuild = (app, t) => builds.push({ app, slug: `b${builds.length}`, build_number: builds.length + 1, status: 1, status_text: 'success', abort_reason: null, is_on_hold: false, branch: 'main', tag: null, commit_hash: 'abc', commit_message: 'Change', triggered_workflow: 'primary', triggered_by: 'webhook', pull_request_id: 0, pull_request_target_branch: null, stack_identifier: 'osx-xcode-16', machine_type_id: 'g2.mac.medium', triggered_at: iso(t), started_on_worker_at: iso(t + 60000), environment_prepare_finished_at: iso(t + 120000), finished_at: iso(t + 600000), original_build_params: { branch: 'main' } });
  for (let k = 0; k < 60; k += 1) addBuild('a1', T0 + k * HOUR);
  for (let k = 0; k < 3; k += 1) addBuild('a2', T0 + k * HOUR);
  const pipelines = { a1: [{ id: 'p1', name: 'ci', status: 'succeeded', triggered_by: 'webhook', triggered_at: iso(T0), finished_at: iso(T0 + HOUR), trigger_params: {} }], a2: [] };
  const orgs = [{ slug: 'org1', name: 'Acme', concurrency_count: 2, avatar_icon_url: null, owners: [{ slug: 'u1', username: 'pat' }] }];
  const handler = (req) => {
    if (req.headers.authorization !== TOKEN) return { status: 401, json: { message: 'Unauthorized' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'Too many requests' } };
    const q = req.query;
    const limit = Math.min(Number(q.get('limit') || 50), 50);
    const out = (list) => { const start = q.get('next') ? list.findIndex((r) => (r.slug || r.id) === q.get('next')) : 0; const rows = list.slice(start, start + limit); const nx = list[start + limit]; return { json: { data: rows, paging: { total_item_count: list.length, page_item_limit: limit, ...(nx ? { next: nx.slug || nx.id } : {}) } } }; };
    if (req.path === '/v0.1/me') return { json: { data: { username: 'pat', slug: 'u1' } } };
    if (req.path === '/v0.1/apps') return out(apps);
    if (req.path === '/v0.1/organizations') return { json: { data: orgs } };
    const m = /^\/v0\.1\/apps\/(\w+)\/(builds|pipelines)$/.exec(req.path);
    if (m && m[2] === 'pipelines') return out(pipelines[m[1]] || []);
    if (m) {
      const after = Number(q.get('after') || 0) * 1000;
      return out(builds.filter((b) => b.app === m[1] && Date.parse(b.triggered_at) > after).sort((a, b) => Date.parse(b.triggered_at) - Date.parse(a.triggered_at)).map(({ app, ...b }) => b));
    }
    return { status: 404, json: { message: 'Not Found' } };
  };
  return { token: TOKEN, handler, advance: () => addBuild('a2', Date.now() - 1000) };
};

module.exports = { createBitriseApi, ORIGIN };
