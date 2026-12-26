'use strict';
// Recorded Flagsmith Admin API (v1) for the tests, written by hand in the
// shape of Flagsmith's API reference (api.flagsmith.com/api/v1/docs); NOT
// captured from a real organisation. Every name in it is made up.
//
// Authorization: Api-Key <key>. Projects answer a plain array; the other
// lists answer { count, next, previous, results } with next as a full URL
// (page and page_size). Errors are { detail }; one 429.

const ORIGIN = 'https://api.flagsmith.com';
const AUTH = 'Api-Key fs_org_recorded';
const HOUR = 3600 * 1000;

const createFlagsmithApi = () => {
  let calls = 0;
  const T0 = Date.now() - 60 * 24 * HOUR;
  const iso = (t) => new Date(t).toISOString();
  const orgs = [{ id: 1, name: 'Acme', created_date: iso(T0), force_2fa: false, persist_trait_data: true, restrict_project_create_to_admin: false }];
  const projects = [
    { id: 10, uuid: 'u-10', name: 'Web', organisation: 1, hide_disabled_flags: false, prevent_flag_defaults: true, enable_realtime_updates: false, only_allow_lower_case_feature_names: true, feature_name_regex: null, stale_flags_limit_days: 30 },
    { id: 11, uuid: 'u-11', name: 'Mobile', organisation: 1, hide_disabled_flags: true, prevent_flag_defaults: true, enable_realtime_updates: false, only_allow_lower_case_feature_names: true, feature_name_regex: null, stale_flags_limit_days: 30 },
  ];
  const envs = [{ id: 100, api_key: 'client-key-a', name: 'Development', description: null, project: 10, minimum_change_request_approvals: null, allow_client_traits: true, hide_sensitive_data: false, use_identity_composite_key_for_hashing: true }, { id: 101, api_key: 'client-key-b', name: 'Production', description: 'Live', project: 10, minimum_change_request_approvals: 1, allow_client_traits: false, hide_sensitive_data: true, use_identity_composite_key_for_hashing: true }, { id: 102, api_key: 'client-key-c', name: 'Production', description: null, project: 11, minimum_change_request_approvals: null, allow_client_traits: true, hide_sensitive_data: false, use_identity_composite_key_for_hashing: true }];
  const features = { 10: [], 11: [{ id: 900, uuid: 'f-900', name: 'dark_mode', type: 'STANDARD', description: null, default_enabled: true, initial_value: null, is_archived: false, is_server_key_only: false, tags: [], owners: [], created_date: iso(T0) }] };
  const add = (k) => features[10].push({ id: 500 + k, uuid: `f-${500 + k}`, name: `flag_${k}`, type: k % 7 ? 'STANDARD' : 'MULTIVARIATE', description: k % 3 ? null : 'Rollout', default_enabled: k % 2 === 0, initial_value: k % 7 ? null : 'blue', is_archived: k === 5, is_server_key_only: false, tags: k % 10 ? [] : [3], owners: [{ id: 7, email: 'dev@example.com' }], created_date: iso(T0 + k * HOUR) });
  for (let k = 0; k < 205; k += 1) add(k);
  const segments = { 10: [{ id: 70, uuid: 's-70', name: 'beta users', description: null, project: 10, feature: null, rules: [{ type: 'ALL', rules: [], conditions: [] }] }], 11: [] };
  const page = (path, rows, q, extra = '') => {
    const size = Math.min(Number(q.get('page_size') || 50), 100);
    const p = Number(q.get('page') || 1);
    const next = p * size < rows.length ? `${ORIGIN}${path}?${extra}page=${p + 1}&page_size=${size}` : null;
    return { json: { count: rows.length, next, previous: null, results: rows.slice((p - 1) * size, p * size) } };
  };
  const handler = (req) => {
    if (req.headers.authorization !== AUTH) return { status: 401, json: { detail: 'Invalid API Key' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { detail: 'Request was throttled.' } };
    if (req.path === '/api/v1/organisations/') return page(req.path, orgs, req.query);
    if (req.path === '/api/v1/projects/') return { json: projects };
    if (req.path === '/api/v1/environments/') {
      const project = Number(req.query.get('project'));
      return page(req.path, envs.filter((e) => e.project === project), req.query, `project=${project}&`);
    }
    const m = req.path.match(/^\/api\/v1\/projects\/(\d+)\/(features|segments)\/$/);
    if (m && features[m[1]]) return page(req.path, (m[2] === 'features' ? features : segments)[m[1]], req.query);
    return { status: 404, json: { detail: 'Not found.' } };
  };
  return { handler, advance: () => add(205) };
};

module.exports = { createFlagsmithApi, ORIGIN };
