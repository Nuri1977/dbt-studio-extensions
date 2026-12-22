'use strict';
// Recorded Asana API for the tests: two workspaces (one an organization with
// teams), users, projects, sections, tasks and tags in the shape of Asana's
// API reference, served the way the endpoints answer: compact records unless
// opt_fields asks for more, limit (at most 100) and offset with next_page,
// modified_since on tasks, a bearer token, and one 429 with Retry-After. Not
// captured from a real account.

const TOKEN = '2/1200000000000001/1200000000000002:recordedasanatoken00000';
const T0 = Date.parse('2025-01-01T00:00:00Z');
const HOUR = 3600000;
const iso = (ms) => new Date(ms).toISOString();
const WS = [{ gid: '1100000000000001', name: 'Rosetta', is_organization: true, email_domains: ['example.com'] }, { gid: '1100000000000002', name: 'Personal projects', is_organization: false, email_domains: [] }];
const PROJECTS = [[0, 120], [0, 80], [0, 40], [0, 15], [1, 60], [1, 0]];

// Only the fields that opt_fields asks for, as Asana does (gid always).
const pick = (req, obj, compact) => {
  const asked = (req.query.get('opt_fields') || '').split(',').filter(Boolean);
  const keys = asked.length ? asked : compact;
  const out = { gid: obj.gid, resource_type: obj.resource_type };
  for (const k of keys) {
    const [head, ...rest] = k.split('.');
    if (!(head in obj)) continue; // eslint-disable-line no-continue
    if (!rest.length || obj[head] === null || typeof obj[head] !== 'object') out[head] = obj[head];
    else if (Array.isArray(obj[head])) out[head] = obj[head].map((x, i) => ({ ...(out[head] && out[head][i]), ...x }));
    else out[head] = { ...(out[head] || {}), ...obj[head] };
  }
  return out;
};

const task = (p, k, modified) => {
  const created = T0 + (p * 1000 + k) * 3 * HOUR;
  const gid = String(1300000000000000 + p * 1000 + k);
  const done = k % 3 === 0;
  return { gid, resource_type: 'task', name: `Task ${k} of project ${p}`, resource_subtype: k % 25 === 0 ? 'milestone' : 'default_task', completed: done, completed_at: done ? iso(created + 24 * HOUR) : null, assignee: k % 4 ? { gid: String(1200000000000010 + (k % 15)), resource_type: 'user', name: `User ${k % 15}` } : null, notes: k % 5 ? '' : 'See the brief.', parent: null, num_subtasks: k % 7 === 0 ? 2 : 0, due_on: iso(created + 7 * 24 * HOUR).slice(0, 10), due_at: null, start_on: null, tags: k % 6 ? [] : [{ gid: '1400000000000001', name: 'Urgent' }], memberships: [{ project: { gid: String(1250000000000000 + p), name: `Project ${p}` }, section: { gid: String(1260000000000000 + p * 10 + (k % 3)), name: ['To do', 'Doing', 'Done'][k % 3] } }], custom_fields: [{ gid: '1500000000000001', name: 'Priority', display_value: ['Low', 'Medium', 'High'][k % 3] }], permalink_url: `https://app.asana.com/1/0/project/${1250000000000000 + p}/task/${gid}`, created_at: iso(created), modified_at: iso(modified || created + (k % 5) * HOUR) };
};

const createAsanaApi = () => {
  let data;
  let calls = 0;
  const build = () => {
    data = {
      projects: PROJECTS.map(([w], p) => ({ gid: String(1250000000000000 + p), resource_type: 'project', name: `Project ${p}`, workspace: WS[w], archived: p === 3, color: 'light-green', notes: '', owner: { gid: '1200000000000010', resource_type: 'user' }, team: w === 0 ? { gid: `1600000000000${p % 3}00`, resource_type: 'team' } : null, public: true, privacy_setting: 'public_to_workspace', default_view: p % 2 ? 'board' : 'list', permalink_url: `https://app.asana.com/1/0/project/${1250000000000000 + p}`, start_on: null, due_on: p === 0 ? '2026-12-31' : null, current_status_update: p === 1 ? { gid: '1', resource_type: 'status_update', title: 'On track', status_type: 'on_track' } : null, created_at: iso(T0 + p * 24 * HOUR), modified_at: iso(T0 + p * 48 * HOUR) })),
      tasks: PROJECTS.map(([, n], p) => Array.from({ length: n }, (_, k) => task(p, k + 1))),
    };
  };
  build();
  const users = (w) => Array.from({ length: w === 0 ? 15 : 3 }, (_, k) => ({ gid: String(1200000000000010 + k), resource_type: 'user', name: `User ${k}`, email: `user${k}@example.com` }));
  const teams = [0, 1, 2].map((k) => ({ gid: `1600000000000${k}00`, resource_type: 'team', name: ['Product', 'Data', 'Design'][k], description: '', visibility: 'secret', permalink_url: `https://app.asana.com/0/team/${k}` }));
  const tags = (w) => Array.from({ length: w === 0 ? 8 : 2 }, (_, k) => ({ gid: String(1400000000000001 + w * 100 + k), resource_type: 'tag', name: ['Urgent', 'Bug', 'Idea', 'Customer', 'Q1', 'Q2', 'Blocked', 'Later'][k], color: 'dark-red', notes: '', permalink_url: '', created_at: iso(T0) }));
  const sections = (p) => ['To do', 'Doing', 'Done'].map((name, k) => ({ gid: String(1260000000000000 + p * 10 + k), resource_type: 'section', name, created_at: iso(T0 + p * HOUR) }));

  const page = (req, rows, compact) => {
    const limit = Number(req.query.get('limit') || 50);
    if (limit > 100) return { status: 400, json: { errors: [{ message: 'limit: Must be between 1 and 100' }] } };
    const from = req.query.get('offset') ? Number(Buffer.from(req.query.get('offset'), 'base64').toString().split(':')[1]) : 0;
    const more = from + limit < rows.length;
    const offset = Buffer.from(`o:${from + limit}`).toString('base64');
    return { json: { data: rows.slice(from, from + limit).map((r) => pick(req, r, compact)), next_page: more ? { offset, path: `${req.path}?limit=${limit}&offset=${offset}`, uri: `https://app.asana.com/api/1.0${req.path}?limit=${limit}&offset=${offset}` } : null } };
  };
  const wsOf = (gid) => WS.findIndex((w) => w.gid === gid);

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { errors: [{ message: 'Not Authorized', help: 'For more information on API status codes and how to handle them, read the docs on errors: https://developers.asana.com/docs/errors' }] } };
    calls += 1;
    if (calls === 5) return { status: 429, headers: { 'retry-after': '1' }, json: { errors: [{ message: 'You have made too many requests recently. Please, be patient' }] } };
    if (req.path === '/api/1.0/users/me') return { json: { data: { gid: '1200000000000010', resource_type: 'user', name: 'User 0', email: 'user0@example.com', workspaces: WS.map((w) => ({ gid: w.gid, resource_type: 'workspace', name: w.name })) } } };
    if (req.path === '/api/1.0/workspaces') return page(req, WS.map((w) => ({ ...w, resource_type: 'workspace' })), ['name']);
    if (req.path === '/api/1.0/users') return wsOf(req.query.get('workspace')) < 0 ? { status: 400, json: { errors: [{ message: 'workspace: Missing input' }] } } : page(req, users(wsOf(req.query.get('workspace'))), ['name']);
    if (req.path === '/api/1.0/projects') {
      const w = wsOf(req.query.get('workspace'));
      return page(req, data.projects.filter((p) => p.workspace.gid === WS[w].gid), ['name']);
    }
    if (req.path === '/api/1.0/tasks') {
      const p = data.projects.findIndex((x) => x.gid === req.query.get('project'));
      if (p < 0) return { status: 400, json: { errors: [{ message: 'Must specify exactly one of project, tag, section, user task list, or assignee + workspace' }] } };
      const since = req.query.get('modified_since') ? Date.parse(req.query.get('modified_since')) : -Infinity;
      return page(req, data.tasks[p].filter((t) => Date.parse(t.modified_at) >= since), ['name', 'resource_subtype']);
    }
    let m = /^\/api\/1\.0\/organizations\/(\d+)\/teams$/.exec(req.path);
    if (m) return WS[wsOf(m[1])] && WS[wsOf(m[1])].is_organization ? page(req, teams, ['name']) : { status: 400, json: { errors: [{ message: 'organization: Not an organization' }] } };
    m = /^\/api\/1\.0\/projects\/(\d+)\/sections$/.exec(req.path);
    if (m) return page(req, sections(data.projects.findIndex((x) => x.gid === m[1])), ['name']);
    m = /^\/api\/1\.0\/workspaces\/(\d+)\/tags$/.exec(req.path);
    if (m) return page(req, tags(wsOf(m[1])), ['name']);
    return { status: 404, json: { errors: [{ message: 'Unknown object' }] } };
  };

  return {
    token: TOKEN,
    handler,
    reset: build,
    // 4 new tasks in project 0, 3 tasks of project 1 completed.
    advance: () => {
      const now = Date.now() - 5 * 60000;
      for (let k = 1; k <= 4; k += 1) data.tasks[0].push(task(0, 120 + k, now + k * 1000));
      for (const k of [1, 2, 4]) Object.assign(data.tasks[1][k - 1], { completed: true, completed_at: iso(now), modified_at: iso(now + 10000 + k * 1000) });
    },
  };
};

module.exports = { createAsanaApi, TOKEN };
