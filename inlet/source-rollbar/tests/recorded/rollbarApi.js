'use strict';
// Recorded Rollbar API (v1) for the tests, written by hand from Rollbar's own
// API reference (docs.rollbar.com/reference), in the shape it documents. NOT
// captured from a real account: every record here is sample data made up for
// the tests.
//
// https://api.rollbar.com/api/1, signed in with the X-Rollbar-Access-Token
// header. Answers are { err: 0, result }; errors { err: 1, message } with
// 401 (a missing or unknown token) or 403 (a token that may not read there).
// A project access token reads its project: items (GET /items, page from 1,
// 100 a page, filters environment ...; { page, total_count, items }),
// occurrences (GET /instances, newest occurrence ID first, 20 a page or
// limit up to 5000, page from 1 or last_id for the ones after an ID;
// { page, instances }), deploys (GET /deploys, newest first, 20 a page;
// { page, deploys }) and environments (GET /environments, 20 a page;
// { page, environments }). An account access token reads the account:
// projects, teams and users (GET /projects, /teams, /users; plain lists) and
// a team's projects and users (GET /team/:id/projects, /team/:id/users,
// 5,000 a page). One 429 on the way, with Rollbar's X-Rate-Limit-* headers.

const ORIGIN = 'https://api.rollbar.com';
const PROJECT_TOKEN = 'recordedprojectreadtoken0000000a';
const ACCOUNT_TOKEN = 'recordedaccountreadtoken000000b1';
const PROJECT_ID = 178029;
const ACCOUNT_ID = 54321;
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const COUNTS = { items: 340, occurrences: 3000, deploys: 45, projects: 3, teams: 4, users: 25 };
const ENVIRONMENTS = ['production', 'staging', 'development', 'qa'];
const LEVELS = ['error', 'warning', 'critical', 'info', 'debug'];

const sec = (t) => Math.floor(t / 1000);
const ok = (result) => ({ json: { err: 0, result } });
const fail = (status, message) => ({ status, json: { err: 1, message } });

const createRollbarApi = () => {
  let data;
  let calls = 0;
  // Occurrences: one every 20 minutes from 11 days before the start date
  // (2025-01-01), so 792 are older than it.
  const OCC0 = T0 - 11 * DAY;

  const item = (k) => ({
    id: 272000000 + k,
    project_id: PROJECT_ID,
    counter: 1 + k,
    title: `TypeError: Cannot read properties of undefined (reading 'id') in handler ${k}`,
    title_lock: 0,
    level: LEVELS[k % 5],
    level_lock: 0,
    // Every 17th item (20 of 340) is a staging item.
    environment: k % 17 === 0 ? 'staging' : 'production',
    platform: k % 3 ? 'browser' : 'unknown',
    framework: k % 3 ? 'browser-js' : 'node-js',
    hash: `a${String(k).padStart(39, '0')}`,
    status: ['active', 'resolved', 'muted', 'active'][k % 4],
    group_status: 1,
    resolved_in_version: k % 4 === 1 ? `v1.${k}.0` : null,
    last_resolved_timestamp: k % 4 === 1 ? sec(T0 + k * HOUR) : null,
    last_modified_by: 7,
    assigned_user_id: k % 5 === 0 ? 3 : null,
    assigned_team_id: k % 7 === 0 ? 12001 : null,
    total_occurrences: 1 + ((k * 7) % 500),
    unique_occurrences: k % 9 ? 1 + (k % 40) : null,
    first_occurrence_id: 100000000 + k * 3,
    activating_occurrence_id: 100000000 + k * 3,
    last_occurrence_id: 100000000 + k * 3 + 2,
    first_occurrence_timestamp: sec(T0 - 30 * DAY + k * HOUR),
    last_occurrence_timestamp: sec(T0 + k * HOUR),
    last_activated_timestamp: sec(T0 - 30 * DAY + k * HOUR),
    public_item_id: null,
    group_item_id: null,
    controlling_id: 272000000 + k,
    integrations_data: null,
  });

  const occurrence = (k, at) => ({
    id: 200000000 + k,
    project_id: PROJECT_ID,
    item_id: 272000000 + (k % COUNTS.items),
    timestamp: sec(at),
    version: 2,
    billable: 1,
    data: {
      uuid: `d4c7a9f2-0000-4000-8000-${String(k).padStart(12, '0')}`,
      environment: k % 17 === 0 ? 'staging' : 'production',
      level: LEVELS[k % 5],
      platform: k % 3 ? 'browser' : 'linux',
      language: k % 3 ? 'javascript' : 'javascript',
      framework: k % 3 ? 'browser-js' : 'node-js',
      code_version: `v1.${k % 30}.0`,
      context: `handlers#show${k % 9}`,
      timestamp: sec(at),
      server: k % 3 ? undefined : { host: `web-${k % 6}`, root: '/srv/app' },
      request: { method: k % 4 ? 'GET' : 'POST', url: `https://shop.example.com/orders/${k % 50}`, query_string: '' },
      person: k % 5 ? { id: String(1000 + (k % 80)), username: `customer${k % 80}` } : undefined,
      body: k % 6 === 0
        ? { message: { body: `Payment provider timed out ${k}` } }
        : { trace: { frames: [{ filename: 'app/handlers.js', lineno: 10 + (k % 90), method: 'show' }], exception: { class: 'TypeError', message: "Cannot read properties of undefined (reading 'id')" } } },
      notifier: { name: 'rollbar-browser-js', version: '2.26.4' },
    },
  });

  const deploy = (k, at) => ({
    id: 9000000 + k,
    project_id: PROJECT_ID,
    environment: k % 3 ? 'production' : 'staging',
    revision: `${String(k).padStart(4, '0')}f3c2b1a09e8d7c6b5a4f3e2d1c0b9a8f7e6d5c`.slice(0, 40),
    local_username: `deployer${k % 4}`,
    comment: k % 2 ? `Release ${k}` : null,
    status: k % 11 === 0 ? 'failed' : 'succeeded',
    user_id: k % 4 === 0 ? null : 3 + (k % 4),
    start_time: sec(at),
    finish_time: sec(at + 4 * MINUTE),
  });

  const build = () => {
    data = {
      items: Array.from({ length: COUNTS.items }, (_, k) => item(k)),
      occurrences: Array.from({ length: COUNTS.occurrences }, (_, k) => occurrence(k, OCC0 + k * 20 * MINUTE)),
      deploys: Array.from({ length: COUNTS.deploys }, (_, k) => deploy(k, T0 + k * DAY)),
      environments: ENVIRONMENTS.map((environment, k) => ({ id: 4400 + k, project_id: PROJECT_ID, environment, visible: k === 3 ? 0 : 1 })),
      projects: Array.from({ length: COUNTS.projects }, (_, k) => ({
        id: PROJECT_ID + k,
        account_id: ACCOUNT_ID,
        status: k === 2 ? 'disabled' : 'enabled',
        name: ['shop-web', 'shop-api', 'old-site'][k],
        date_created: sec(T0 - (400 - k * 30) * DAY),
        date_modified: sec(T0 - k * DAY),
        settings_data: { time_format: '24h', timezone: k ? 'UTC' : 'Europe/Skopje', integrations: {}, encryption_at_rest: { enabled: k === 0, enabled_at: k === 0 ? sec(T0 - 10 * DAY) : null }, grouping: { auto_upgrade: true, recent_versions: ['5.0'] } },
      })),
      teams: Array.from({ length: COUNTS.teams }, (_, k) => ({ id: 12000 + k, account_id: ACCOUNT_ID, name: ['Owners', 'Web', 'API', 'Support'][k], access_level: ['owner', 'standard', 'standard', 'view'][k] })),
      users: Array.from({ length: COUNTS.users }, (_, k) => ({ id: 1 + k, username: `user${k}`, email: `user${k}@example.com` })),
    };
    // Team k has projects 0..k (capped at 3) and users k*5 .. k*5+5.
    data.teamProjects = Object.fromEntries(data.teams.map((t, k) => [t.id, data.projects.slice(0, Math.min(k + 1, COUNTS.projects)).map((p) => ({ team_id: t.id, project_id: p.id }))]));
    data.teamUsers = Object.fromEntries(data.teams.map((t, k) => [t.id, data.users.slice(k * 5, k * 5 + 6).map((u) => ({ team_id: t.id, user_id: u.id }))]));
  };
  build();

  const intParam = (req, name, def) => {
    if (!req.query.has(name)) return def;
    const v = Number(req.query.get(name));
    return Number.isInteger(v) && v >= 0 ? v : null;
  };

  // A page of 20 (or limit, at most 5000), counted from page 1.
  const paged = (req, rows, key) => {
    const page = intParam(req, 'page', 1);
    const limit = intParam(req, 'limit', 20);
    if (!page || !limit || limit > 5000) return fail(400, 'Invalid page or limit');
    return ok({ page, [key]: rows.slice((page - 1) * limit, page * limit) });
  };

  const handler = (req) => {
    const token = req.headers['x-rollbar-access-token'];
    if (!token || (token !== PROJECT_TOKEN && token !== ACCOUNT_TOKEN)) return fail(401, 'Invalid access token');
    calls += 1;
    if (calls === 5) return { status: 429, headers: { 'x-rate-limit-limit': '5000', 'x-rate-limit-remaining': '0', 'x-rate-limit-reset': String(sec(Date.now()) + 1), 'x-rate-limit-remaining-seconds': '1' }, json: { err: 1, message: 'Rate limit reached' } };
    if (req.method !== 'GET') return fail(403, 'access token is not authorized for this method');
    const p = req.path.replace(/\/+$/, '');
    const account = ['/api/1/projects', '/api/1/teams', '/api/1/users'].includes(p) || /^\/api\/1\/team\/\d+\//.test(p);
    if (account && token !== ACCOUNT_TOKEN) return fail(403, 'This endpoint needs an account access token with read scope');
    if (!account && token === ACCOUNT_TOKEN && !req.query.has('project_id')) return fail(400, 'project_id is required with an account access token');

    if (p === '/api/1/items') {
      const page = intParam(req, 'page', 1);
      if (!page) return fail(400, 'Invalid page');
      let rows = data.items;
      if (req.query.has('environment')) rows = rows.filter((i) => req.query.getAll('environment').includes(i.environment));
      return ok({ page, total_count: rows.length, items: rows.slice((page - 1) * 100, page * 100) });
    }
    if (p === '/api/1/instances') {
      const limit = intParam(req, 'limit', 20);
      if (!limit || limit > 5000) return fail(400, 'Invalid limit');
      const newestFirst = data.occurrences.slice().sort((a, b) => b.id - a.id);
      if (req.query.has('last_id')) {
        const lastId = intParam(req, 'last_id', null);
        if (lastId === null) return fail(400, 'Invalid last_id');
        return ok({ page: 1, instances: newestFirst.filter((o) => o.id < lastId).slice(0, limit) });
      }
      const page = intParam(req, 'page', 1);
      if (!page) return fail(400, 'Invalid page');
      return ok({ page, instances: newestFirst.slice((page - 1) * limit, page * limit) });
    }
    if (p === '/api/1/deploys') return paged(req, data.deploys.slice().sort((a, b) => b.id - a.id), 'deploys');
    if (p === '/api/1/environments') return paged(req, data.environments, 'environments');
    if (p === '/api/1/projects') return ok(data.projects);
    if (p === '/api/1/teams') return ok(data.teams);
    if (p === '/api/1/users') return ok(data.users);
    const team = /^\/api\/1\/team\/(\d+)\/(projects|users)$/.exec(p);
    if (team) {
      const id = Number(team[1]);
      if (!data.teamProjects[id]) return fail(404, 'Team not found');
      if (team[2] === 'projects') return ok(data.teamProjects[id]);
      const page = intParam(req, 'page', 1);
      if (!page) return fail(400, 'Invalid page');
      return ok(data.teamUsers[id].slice((page - 1) * 5000, page * 5000));
    }
    return fail(404, 'Not found');
  };

  return {
    projectToken: PROJECT_TOKEN,
    accountToken: ACCOUNT_TOKEN,
    projectId: PROJECT_ID,
    origin: ORIGIN,
    handler,
    data: () => data,
    // Seven new occurrences, a new item (and one resolved), a new deploy, a
    // new user who joins the Web team.
    advance: () => {
      const now = Date.now();
      for (let k = 0; k < 7; k += 1) data.occurrences.push(occurrence(COUNTS.occurrences + k, now - (7 - k) * 5 * MINUTE));
      data.items.push({ ...item(COUNTS.items), environment: 'production', last_occurrence_timestamp: sec(now - 5 * MINUTE) });
      Object.assign(data.items[2], { status: 'resolved', resolved_in_version: 'v2.0.0', last_resolved_timestamp: sec(now - 10 * MINUTE) });
      data.deploys.push(deploy(COUNTS.deploys, now - HOUR));
      data.users.push({ id: 1 + COUNTS.users, username: `user${COUNTS.users}`, email: `user${COUNTS.users}@example.com` });
      data.teamUsers[12001].push({ team_id: 12001, user_id: 1 + COUNTS.users });
    },
  };
};

module.exports = { createRollbarApi, ORIGIN };
