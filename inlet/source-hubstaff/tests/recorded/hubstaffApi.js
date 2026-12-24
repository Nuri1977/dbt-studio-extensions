'use strict';
// Recorded Hubstaff API (v2) for the tests, written by hand in the shape of
// Hubstaff's own API documentation (developer.hubstaff.com); NOT captured
// from a real account. Every name, address and time in it is made up.
//
// Sign-in: POST https://account.hubstaff.com/access_tokens with
// grant_type=refresh_token and the personal access token answers
// { access_token, refresh_token, expires_in, token_type }; here the refresh
// token is replaced on each use and the old one stops working.
// https://api.hubstaff.com/v2 takes "Authorization: Bearer". Lists answer
// { <things>: [...], pagination: { next_page_start_id } } (no pagination
// on the last page) and take page_limit (at most 500) and page_start_id.
// Activities need time_slot[start] and time_slot[stop], at most 7 days
// apart; daily activities date[start] and date[stop], at most 31 days.
// Errors are { error }; one 429 on the way.

const API = 'https://api.hubstaff.com';
const ACCOUNT = 'https://account.hubstaff.com';
const PAT = 'recorded-hubstaff-personal-access-token';
const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const ORGS = [41001, 41002, 41003];
const COUNTS = { members: 26, projects: 45, tasks: 620, clients: 9, teams: 4 };

const iso = (t) => `${new Date(t).toISOString().slice(0, 19)}Z`;
const day = (t) => new Date(t).toISOString().slice(0, 10);
const fail = (status, error) => ({ status, json: { error } });

const createHubstaffApi = () => {
  let calls = 0;
  let refreshes = 0;
  let validRefresh = PAT;
  const accessTokens = new Set();
  const NOW = Date.now();
  // Activities: one 10-minute slot every 2 hours for each of 4 users, over
  // 40 days ending at UTC midnight today, in the first organization.
  const MIDNIGHT = Math.floor(NOW / DAY) * DAY;
  const users = Array.from({ length: COUNTS.members }, (_, k) => ({ id: 900 + k, name: `Member ${k}`, first_name: 'Member', last_name: String(k), email: `member${k}@example.com`, time_zone: 'Europe/Berlin', status: 'active', created_at: iso(T0 - 300 * DAY), updated_at: iso(T0) }));
  const activity = (u, t, id) => ({ id, date: day(t), user_id: users[u].id, project_id: 5000 + (u % 3), task_id: u % 2 ? 70000 + u : null, starts_at: iso(t), time_slot: iso(t), tracked: 600, keyboard: 300 + u, mouse: 200, overall: 450, input_tracked: 600, billable: true, paid: false, immutable: false, time_type: 'normal', client: 'desktop', created_at: iso(t + 600000), updated_at: iso(t + 600000) });
  const acts = [];
  for (let t = MIDNIGHT - 40 * DAY; t < MIDNIGHT; t += 2 * HOUR) for (let u = 0; u < 4; u += 1) acts.push(activity(u, t, 1000000 + acts.length));
  const dailyOf = (list) => {
    const by = new Map();
    for (const a of list) {
      const key = `${a.date}|${a.user_id}|${a.project_id}`;
      const d = by.get(key) || { id: 0, date: a.date, user_id: a.user_id, project_id: a.project_id, task_id: null, tracked: 0, keyboard: 0, mouse: 0, overall: 0, input_tracked: 0, manual: 0, idle: 0, resumed: 0, billable: 0, created_at: a.created_at, updated_at: a.updated_at };
      d.tracked += a.tracked; d.keyboard += a.keyboard; d.mouse += a.mouse; d.overall += a.overall; d.input_tracked += a.input_tracked; d.billable += a.tracked;
      d.updated_at = a.updated_at;
      by.set(key, d);
    }
    return [...by.values()].map((d, i) => ({ ...d, id: 3000000 + i }));
  };
  const data = {
    organizations: ORGS.map((id, o) => ({ id, name: `Acme ${o}`, status: 'active', invite_url: `https://app.hubstaff.com/invite/${id}`, metadata: [], created_at: iso(T0 - 400 * DAY), updated_at: iso(T0) })),
    members: users.map((u, k) => ({ user_id: u.id, membership_role: k === 0 ? 'owner' : k < 3 ? 'manager' : 'user', membership_status: k % 13 === 12 ? 'removed' : 'active', effective_role: k === 0 ? 'owner' : 'user', has_pending_invite: false, trackable: true, pay_rate: 25 + k, bill_rate: 60, last_client_activity: iso(NOW - k * HOUR), created_at: u.created_at, updated_at: u.updated_at })),
    users,
    projects: Array.from({ length: COUNTS.projects }, (_, k) => ({ id: 5000 + k, name: `Project ${k}`, status: k % 9 === 8 ? 'archived' : 'active', billable: k % 2 === 0, description: null, client_id: k % 3 ? 6000 + (k % COUNTS.clients) : null, budget: k % 5 ? null : { type: 'cost', rate: 'bill_rate', cost: 10000, alerts: { near_limit: 80 } }, metadata: [], created_at: iso(T0 + k * DAY), updated_at: iso(T0 + k * DAY + HOUR) })),
    tasks: Array.from({ length: COUNTS.tasks }, (_, k) => ({ id: 70000 + k, integration_id: null, status: k % 4 ? 'active' : 'completed', project_id: 5000 + (k % COUNTS.projects), project_type: 'Project', summary: `Task ${k}`, details: null, remote_id: null, remote_alternate_id: null, assignee_id: users[k % COUNTS.members].id, due_at: null, completed_at: k % 4 ? null : iso(T0 + k * HOUR), lock_version: 1, created_at: iso(T0 + k * HOUR), updated_at: iso(T0 + k * HOUR) })),
    clients: Array.from({ length: COUNTS.clients }, (_, k) => ({ id: 6000 + k, name: `Client ${k}`, status: 'active', emails: [`billing${k}@example.com`], phone: null, address: null, budget: null, invoice_notes: null, net_terms: 30, project_ids: [], created_at: iso(T0), updated_at: iso(T0) })),
    teams: Array.from({ length: COUNTS.teams }, (_, k) => ({ id: 8000 + k, name: `Team ${k}`, created_at: iso(T0), updated_at: iso(T0) })),
    activities: acts,
  };

  const page = (key, rows, query, extra = {}) => {
    const limit = Number(query.get('page_limit') || 100);
    if (limit > 500) return fail(400, 'page_limit must be at most 500');
    const after = query.get('page_start_id');
    const from = after ? rows.findIndex((r) => String(r.id ?? r.user_id) === after) : 0;
    if (from < 0) return fail(400, 'invalid page_start_id');
    const slice = rows.slice(from, from + limit);
    const next = rows[from + limit];
    return { json: { [key]: slice, ...extra, ...(next ? { pagination: { next_page_start_id: next.id ?? next.user_id } } : {}) } };
  };

  const apiHandler = (req) => {
    calls += 1;
    const auth = String(req.headers.authorization || '');
    if (!auth.startsWith('Bearer ') || !accessTokens.has(auth.slice(7))) return fail(401, 'Unauthorized');
    if (calls === 6) return { status: 429, headers: { 'retry-after': '1' }, json: { error: 'Rate limit exceeded' } };
    const p = req.path.replace(/^\/v2/, '');
    if (p === '/users/me') return { json: { user: { id: users[0].id, name: users[0].name, email: users[0].email, time_zone: 'Europe/Berlin', status: 'active' } } };
    if (p === '/organizations') return page('organizations', data.organizations, req.query);
    const m = /^\/organizations\/(\d+)\/([a-z_/]+)$/.exec(p);
    if (!m) return fail(404, 'Not found');
    const org = Number(m[1]);
    if (!ORGS.includes(org)) return fail(404, 'Not found');
    const mine = org === ORGS[0];
    const q = req.query;
    switch (m[2]) {
      case 'members': {
        const res = page('members', mine ? data.members : [], q);
        if (res.status) return res;
        const ids = new Set(res.json.members.map((x) => x.user_id));
        if (q.get('include') === 'users') res.json.users = data.users.filter((u) => ids.has(u.id));
        return res;
      }
      case 'projects': return page('projects', mine ? data.projects : [], q);
      case 'tasks': return page('tasks', mine ? data.tasks : [], q);
      case 'clients': return page('clients', mine ? data.clients : [], q);
      case 'teams': return page('teams', mine ? data.teams : [], q);
      case 'activities': {
        const a = Date.parse(q.get('time_slot[start]') || '');
        const b = Date.parse(q.get('time_slot[stop]') || '');
        if (!Number.isFinite(a) || !Number.isFinite(b)) return fail(400, 'time_slot[start] and time_slot[stop] are required');
        if (b - a > 7 * DAY) return fail(400, 'time_slot range must be 7 days or less');
        return page('activities', mine ? data.activities.filter((x) => Date.parse(x.starts_at) >= a && Date.parse(x.starts_at) < b) : [], q);
      }
      case 'activities/daily': {
        const a = q.get('date[start]');
        const b = q.get('date[stop]');
        if (!/^\d{4}-\d\d-\d\d$/.test(a || '') || !/^\d{4}-\d\d-\d\d$/.test(b || '')) return fail(400, 'date[start] and date[stop] are required');
        if (Date.parse(b) - Date.parse(a) > 30 * DAY) return fail(400, 'date range must be 31 days or less');
        return page('daily_activities', mine ? dailyOf(data.activities).filter((d) => d.date >= a && d.date <= b) : [], q);
      }
      default: return fail(404, 'Not found');
    }
  };

  const accountHandler = (req) => {
    if (req.path !== '/access_tokens' || req.method !== 'POST') return fail(404, 'Not found');
    const b = req.body || {};
    if (b.grant_type !== 'refresh_token') return { status: 400, json: { error: 'unsupported_grant_type' } };
    if (b.refresh_token !== validRefresh) return { status: 400, json: { error: 'invalid_grant', error_description: 'The provided authorization grant is invalid, expired, or revoked' } };
    refreshes += 1;
    validRefresh = `${PAT}-r${refreshes}`;
    const access = `access-${refreshes}`;
    accessTokens.add(access);
    return { json: { access_token: access, refresh_token: validRefresh, expires_in: 86400, token_type: 'bearer' } };
  };

  return {
    pat: PAT,
    apiHandler,
    accountHandler,
    data: () => data,
    refreshes: () => refreshes,
    // Two activities in a slot after the last one read (an hour before
    // midnight), and a new task.
    advance: () => {
      for (let u = 0; u < 2; u += 1) data.activities.push(activity(u, MIDNIGHT - HOUR, 1000000 + data.activities.length));
      data.tasks.push({ ...data.tasks[0], id: 70000 + COUNTS.tasks, summary: 'New task', status: 'active', completed_at: null });
    },
  };
};

module.exports = { createHubstaffApi, API, ACCOUNT, ORGS };
