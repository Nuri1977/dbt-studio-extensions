'use strict';
// Recorded Plane REST API (v1) for the tests, written by hand in the shape of
// Plane's API reference (developers.plane.so/api-reference); NOT captured
// from a real workspace. Every name in it is made up.
//
// X-API-Key header. Lists answer { results, next_cursor, next_page_results,
// prev_cursor, total_count, ... } and take per_page (100 at most) and cursor
// ("<per_page>:<page>:0"). Errors are { error } or { detail }; one 429.

const ORIGIN = 'https://api.plane.so';
const KEY = 'plane_api_recorded';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString();
const BASE = '/api/v1/workspaces/acme/projects/';

const createPlaneApi = () => {
  let calls = 0;
  const T0 = Date.now() - 30 * 24 * HOUR;
  const projects = [
    { id: 'p-web', identifier: 'WEB', name: 'Website', description: 'The public site', network: 2, archived_at: null, created_at: iso(T0), updated_at: iso(T0) },
    { id: 'p-app', identifier: 'APP', name: 'Mobile app', description: '', network: 0, archived_at: null, created_at: iso(T0), updated_at: iso(T0) },
  ];
  const items = { 'p-web': [], 'p-app': [] };
  const add = (pid, k) => items[pid].push({ id: `${pid}-wi-${k}`, project: pid, workspace: 'w-1', sequence_id: k + 1, name: `Work item ${k}`, priority: ['urgent', 'high', 'medium', 'low', 'none'][k % 5], state: k % 3 ? 's-todo' : 's-done', assignees: k % 4 ? ['u-dana'] : [], labels: k % 2 ? ['l-bug'] : [], parent: null, estimate_point: null, start_date: null, target_date: k % 7 ? null : '2026-12-31', completed_at: k % 3 ? null : iso(T0 + k * HOUR), archived_at: null, is_draft: false, created_at: iso(T0 + k * HOUR), updated_at: iso(T0 + k * HOUR) });
  for (let k = 0; k < 205; k += 1) add('p-web', k);
  for (let k = 0; k < 3; k += 1) add('p-app', k);
  const states = (pid) => [{ id: 's-todo', project: pid, name: 'Todo', color: '#3a3a3a', group: 'unstarted', sequence: 15000, default: true }, { id: 's-done', project: pid, name: 'Done', color: '#16a34a', group: 'completed', sequence: 45000, default: false }].map((s) => ({ ...s, id: `${pid}-${s.id}` }));
  const labels = (pid) => (pid === 'p-web' ? [{ id: 'l-bug', project: pid, name: 'bug', color: '#ff0000', parent: null }] : []);
  const cycles = (pid) => (pid === 'p-web' ? [{ id: 'c-1', project: pid, name: 'Sprint 1', start_date: iso(T0), end_date: iso(T0 + 14 * 24 * HOUR), owned_by: 'u-dana', total_issues: 12, completed_issues: 9, created_at: iso(T0), updated_at: iso(T0) }] : []);
  const page = (rows, q) => {
    const size = Math.min(Number(q.get('per_page') || 100), 100);
    const p = q.get('cursor') ? Number(q.get('cursor').split(':')[1]) : 0;
    const more = (p + 1) * size < rows.length;
    return { json: { grouped_by: null, sub_grouped_by: null, total_count: rows.length, next_cursor: `${size}:${p + 1}:0`, prev_cursor: `${size}:${p - 1}:1`, next_page_results: more, prev_page_results: p > 0, count: Math.min(size, rows.length - p * size), total_pages: Math.ceil(rows.length / size), total_results: rows.length, extra_stats: null, results: rows.slice(p * size, (p + 1) * size) } };
  };
  const handler = (req) => {
    if (req.headers['x-api-key'] !== KEY) return { status: 401, json: { detail: 'Invalid api key' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { detail: 'Request was throttled.' } };
    if (req.path === '/api/v1/users/me/') return { json: { id: 'u-dana', display_name: 'dana', email: 'dana@acme.example' } };
    if (req.path === BASE) return page(projects, req.query);
    const m = req.path.startsWith(BASE) && req.path.slice(BASE.length).match(/^([^/]+)\/([a-z-]+)\/$/);
    if (m && items[m[1]]) {
      const [, pid, what] = m;
      if (what === 'work-items') return page(items[pid], req.query);
      if (what === 'states') return page(states(pid), req.query);
      if (what === 'labels') return page(labels(pid), req.query);
      if (what === 'cycles') return page(cycles(pid), req.query);
    }
    return { status: 404, json: { error: 'Not found' } };
  };
  return { handler, advance: () => { items['p-web'][1].name = 'Work item 1 renamed'; add('p-app', 3); } };
};

module.exports = { createPlaneApi, ORIGIN };
