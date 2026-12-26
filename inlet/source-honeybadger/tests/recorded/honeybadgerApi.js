'use strict';
// Recorded Honeybadger Data API (v2) for the tests, written by hand in the
// shape of Honeybadger's API documentation (docs.honeybadger.io/api); NOT
// captured from a real account. Every name in it is made up.
//
// Basic auth with the personal auth token as user name on
// https://app.honeybadger.io/v2. Lists answer { results: [...], links: { self,
// next } }; a project's faults take order, limit (25 at most) and
// occurred_after (Unix seconds). Errors are { errors }; one 429 on the way.

const ORIGIN = 'https://app.honeybadger.io';
const TOKEN = 'hb-token-123';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString();

const createHoneybadgerApi = () => {
  let calls = 0;
  const T0 = Date.now() - 30 * 24 * HOUR;
  const projects = [1, 2].map((id) => ({ id, name: `App ${id}`, active: true, fault_count: 0, unresolved_fault_count: 0, owner: { id: 9, name: 'Acme' }, environments: [{ name: 'production' }], teams: [], created_at: iso(T0), last_notice_at: iso(T0) }));
  const faults = [];
  const addFault = (k, project, t) => faults.push({ id: 7000 + k, project_id: project, klass: 'RuntimeError', message: `Boom ${k}`, component: 'orders', action: 'create', environment: 'production', resolved: k % 4 === 0, ignored: false, notices_count: 1 + (k % 5), comments_count: 0, assignee: k % 3 ? null : { id: 5, name: 'Sam' }, tags: [], url: `https://app.honeybadger.io/projects/${project}/faults/${7000 + k}`, created_at: iso(t), last_notice_at: iso(t) });
  // Project 1 has faults 0-29, project 2 faults 30-34, an hour apart.
  for (let k = 0; k < 35; k += 1) addFault(k, k < 30 ? 1 : 2, T0 + k * HOUR);
  const deploys = [1, 2, 3].map((k) => ({ id: 300 + k, project_id: 1 + (k % 2), environment: 'production', revision: `abc${k}`, repository: 'acme/app', local_username: 'sam', url: '', created_at: iso(T0) }));
  const sites = [{ id: 'a1b2-site', project: 1, name: 'Home page', url: 'https://acme.example', state: 'up', active: true, frequency: 5, match_type: 'success', last_checked_at: iso(T0) }];
  const teams = [{ id: 40, name: 'Core', owner: { id: 9 }, created_at: iso(T0) }];
  const page = (req, rows, size) => {
    const at = Number(req.query.get('page') || 1);
    let next = null;
    if (at * size < rows.length) { const q = new URLSearchParams(req.query); q.set('page', String(at + 1)); next = `${ORIGIN}${req.path}?${q}`; }
    return { json: { results: rows.slice((at - 1) * size, at * size), links: { self: `${ORIGIN}${req.path}`, ...(next ? { next } : {}) } } };
  };
  const handler = (req) => {
    if (req.headers.authorization !== `Basic ${Buffer.from(`${TOKEN}:`).toString('base64')}`) return { status: 401, json: { errors: 'Invalid authentication token' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { errors: 'Rate limit exceeded' } };
    if (req.path === '/v2/projects') return page(req, projects, 25);
    if (req.path === '/v2/teams') return page(req, teams, 25);
    const m = /^\/v2\/projects\/(\d+)\/(faults|deploys|sites)$/.exec(req.path);
    if (!m) return { status: 404, json: { errors: 'Not found' } };
    const p = Number(m[1]);
    if (m[2] === 'deploys') return page(req, deploys.filter((d) => d.project_id === p), 25);
    if (m[2] === 'sites') return page(req, sites.filter((s) => s.project === p), 25);
    const after = Number(req.query.get('occurred_after') || 0) * 1000;
    const rows = faults.filter((f) => f.project_id === p && Date.parse(f.last_notice_at) > after).sort((a, b) => Date.parse(b.last_notice_at) - Date.parse(a.last_notice_at));
    return page(req, rows, Math.min(Number(req.query.get('limit') || 25), 25));
  };
  return { token: TOKEN, handler, advance: () => addFault(35, 2, Date.now() - 1000) };
};

module.exports = { createHoneybadgerApi, ORIGIN };
