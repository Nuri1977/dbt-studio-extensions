'use strict';
// Recorded Teamwork.com Projects API (v3) for the tests, written by hand in
// the shape of Teamwork's own API documentation (apidocs.teamwork.com); NOT
// captured from a real site. Every name, address and task in it is made up.
//
// https://acme.teamwork.com/projects/api/v3, HTTP Basic with the API key as
// the user and any password. Lists take page (from 1) and pageSize (at most
// 500) and answer { <name>: [...], meta: { page: { hasMore, ... } } }.
// Projects, tasks and time take updatedAfter (ISO time, UTC), orderBy and
// orderMode. Errors are { errors: [{ title, detail }] }; one 429 on the way.

const ORIGIN = 'https://acme.teamwork.com';
const KEY = 'twp_recorded000000000000000000';
const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const iso = (t) => `${new Date(t).toISOString().slice(0, 19)}Z`;
const fail = (status, title, detail) => ({ status, json: { errors: [{ title, detail }] } });

const createTeamworkApi = () => {
  let calls = 0;
  const NOW = Date.now();
  const MIDNIGHT = Math.floor(NOW / DAY) * DAY;
  const at = (n, step, k) => MIDNIGHT - 2 * HOUR - (n - 1 - k) * step;
  const project = (k, t) => ({ id: 100 + k, name: `Project ${k}`, description: '', status: k % 6 === 5 ? 'archived' : 'active', subStatus: 'current', type: 'normal', company: { id: 10 + (k % 8), type: 'companies' }, ownerId: 1 + (k % 40), category: k % 2 ? { id: 7, type: 'projectCategories' } : null, startAt: '2025-01-01', endAt: null, isStarred: k === 0, tags: k % 3 ? [{ id: 55, type: 'tags' }] : [], createdAt: iso(t - 200 * DAY), updatedAt: iso(t) });
  const task = (k, t) => ({ id: 5000 + k, name: `Task ${k}`, description: '', status: k % 5 === 4 ? 'completed' : 'new', priority: ['low', 'medium', 'high', null][k % 4], progress: (k * 10) % 100, projectId: 100 + (k % 25), tasklistId: 900 + (k % 50), parentTaskId: k % 9 ? null : 5000 + k - 1, startDate: null, dueDate: '2026-12-31', estimateMinutes: 60, assignees: [{ id: 1 + (k % 40), type: 'users' }], tagIds: [], completedAt: k % 5 === 4 ? iso(t) : null, createdAt: iso(t - 10 * DAY), updatedAt: iso(t) });
  const timelog = (k, t) => ({ id: 70000 + k, userId: 1 + (k % 40), projectId: 100 + (k % 25), taskId: k % 3 ? 5000 + (k % 1200) : null, minutes: 15 + (k % 8) * 15, description: `Work ${k}`, billable: k % 2 === 0, isBilled: k % 10 === 0, timeLogged: iso(t - HOUR), hasStartTime: true, tagIds: [], createdAt: iso(t), updatedAt: iso(t) });
  // 25 projects updated over the last 25 days and 5 updated a year ago
  // (before the start date); 1,200 tasks updated every 30 minutes; 800 time
  // entries every hour; the newest two hours before UTC midnight.
  const projects = [...Array.from({ length: 5 }, (_, k) => project(25 + k, MIDNIGHT - 365 * DAY + k * DAY)), ...Array.from({ length: 25 }, (_, k) => project(k, at(25, DAY, k)))];
  const tasks = Array.from({ length: 1200 }, (_, k) => task(k, at(1200, 30 * MINUTE, k)));
  const timelogs = Array.from({ length: 800 }, (_, k) => timelog(k, at(800, HOUR, k)));
  const data = {
    me: { person: { id: 1, firstName: 'Ada', lastName: 'Lovelace', email: 'ada@acme.example' } },
    milestones: Array.from({ length: 25 }, (_, k) => ({ id: 300 + k, name: `Milestone ${k}`, description: '', status: k % 4 ? 'incomplete' : 'completed', projectId: 100 + k, deadline: '2026-12-15', completed: k % 4 === 0, completedOn: k % 4 ? null : '2026-12-01T10:00:00Z', responsibleParties: [{ id: 1, type: 'users' }], createdOn: '2026-01-01T10:00:00Z', lastChangedOn: '2026-11-01T10:00:00Z' })),
    people: Array.from({ length: 40 }, (_, k) => ({ id: 1 + k, firstName: k ? `Person${k}` : 'Ada', lastName: k ? 'Acme' : 'Lovelace', email: k ? `p${k}@acme.example` : 'ada@acme.example', title: '', companyId: 10 + (k % 8), isAdmin: k < 2, type: k % 10 === 9 ? 'collaborator' : 'account', deleted: false, createdAt: '2024-01-01T10:00:00Z', updatedAt: '2025-01-01T10:00:00Z' })),
    companies: Array.from({ length: 8 }, (_, k) => ({ id: 10 + k, name: `Company ${k}`, website: `https://c${k}.example`, emailOne: '', phone: '', countryCode: 'US', isOwner: k === 0, createdAt: '2024-01-01T10:00:00Z', updatedAt: '2025-01-01T10:00:00Z' })),
  };

  const list = (req, rows, key) => {
    const size = Number(req.query.get('pageSize') || 50);
    if (size > 500) return fail(400, 'Bad request', 'pageSize must be at most 500');
    const page = Number(req.query.get('page') || 1);
    const after = req.query.get('updatedAfter');
    let out = rows;
    if (after) {
      if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(after)) return fail(400, 'Bad request', 'updatedAfter: invalid date');
      if (req.query.get('orderBy') !== 'updatedat' || req.query.get('orderMode') !== 'asc') return fail(400, 'Bad request', 'expected orderBy=updatedat asc in the recorded API');
      out = rows.filter((r) => r.updatedAt > after).sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
    }
    const slice = out.slice((page - 1) * size, page * size);
    return { json: { [key]: slice, meta: { page: { pageOffset: page - 1, pageSize: size, count: out.length, hasMore: page * size < out.length } } } };
  };

  const handler = (req) => {
    calls += 1;
    const auth = Buffer.from(String(req.headers.authorization || '').replace(/^Basic /, ''), 'base64').toString();
    if (!auth.startsWith(`${KEY}:`)) return fail(401, 'Unauthorized', 'Invalid API key');
    if (calls === 5) return { status: 429, headers: { 'retry-after': '1' }, json: { errors: [{ title: 'Too many requests' }] } };
    const p = req.path.replace(/^\/projects\/api\/v3/, '');
    if (p === '/me.json') return { json: data.me };
    if (p === '/projects.json') return list(req, projects, 'projects');
    if (p === '/tasks.json') return list(req, tasks, 'tasks');
    if (p === '/time.json') return list(req, timelogs, 'timelogs');
    const key = { '/milestones.json': 'milestones', '/people.json': 'people', '/companies.json': 'companies' }[p];
    if (key) return list(req, data[key], key);
    return fail(404, 'Not found', p);
  };

  return {
    key: KEY,
    handler,
    // A project and two tasks updated, a new task and a new time entry.
    advance: () => {
      const now = Date.now();
      projects[7].updatedAt = iso(now - 30 * MINUTE);
      tasks[3].updatedAt = iso(now - 25 * MINUTE);
      tasks[4].updatedAt = iso(now - 20 * MINUTE);
      tasks.push(task(1200, now - 10 * MINUTE));
      timelogs.push(timelog(800, now - 5 * MINUTE));
    },
  };
};

module.exports = { createTeamworkApi, ORIGIN };
