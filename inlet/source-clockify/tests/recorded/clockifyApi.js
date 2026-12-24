'use strict';
// Recorded Clockify API (v1) for the tests, written by hand in the shape of
// Clockify's own API documentation (docs.clockify.me); NOT captured from a
// real account. Every name, address and entry in it is made up.
//
// https://euc1.clockify.me/api/v1 (a workspace in the EU region), signed in
// with the X-Api-Key header. Lists are plain arrays and take page (from 1)
// and page-size (50 by default, at most 5000). Time entries of a user
// (GET /workspaces/{id}/user/{userId}/time-entries) take start (only
// entries that started at or after it, yyyy-MM-ddThh:mm:ssZ) and come
// newest first. Money is { amount (cents), currency }. Durations are ISO
// 8601 (PT1H30M). Errors are { message, code }; one 429 on the way.

const ORIGIN = 'https://euc1.clockify.me';
const KEY = 'recorded-clockify-api-key-00000';
const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const WS = ['64a0000000000000000000a1', '64a0000000000000000000a2', '64a0000000000000000000a3'];
const COUNTS = { users: 8, projects: 230, tags: 15, clients: 12, groups: 3 };

const iso = (t) => `${new Date(t).toISOString().slice(0, 19)}Z`;
const hex = (prefix, k) => `${prefix}${String(k).padStart(24 - prefix.length, '0')}`;
const fail = (status, message, code = status * 100) => ({ status, json: { message, code } });

const createClockifyApi = () => {
  let calls = 0;
  const NOW = Date.now();
  const user = (k, ws) => ({ id: hex('65b', k), email: `worker${k}@example.com`, name: `Worker ${k}`, activeWorkspace: ws, defaultWorkspace: ws, status: k === 7 ? 'DELETED' : k === 6 ? 'PENDING_EMAIL_VERIFICATION' : 'ACTIVE', profilePicture: '', settings: { timeZone: 'Europe/Berlin', weekStart: 'MONDAY' }, memberships: [{ userId: hex('65b', k), targetId: ws, membershipType: 'WORKSPACE', membershipStatus: 'ACTIVE', hourlyRate: null }] });
  const money = (cents) => ({ amount: cents, currency: 'EUR' });
  const entry = (u, k, start, minutes, running = false) => ({
    id: hex(`66c${u}`, k), description: `Work item ${k}`, tagIds: k % 3 ? [hex('67d', k % COUNTS.tags)] : null, userId: hex('65b', u), billable: k % 2 === 0, taskId: k % 4 ? null : hex('68e', k % 50), projectId: hex('69f', k % COUNTS.projects), workspaceId: WS[0],
    timeInterval: { start: iso(start), end: running ? null : iso(start + minutes * MINUTE), duration: running ? null : `PT${Math.floor(minutes / 60) ? `${Math.floor(minutes / 60)}H` : ''}${minutes % 60 ? `${minutes % 60}M` : ''}` },
    customFieldValues: [], type: 'REGULAR', kioskId: null, hourlyRate: k % 2 === 0 ? money(5000) : null, costRate: null, isLocked: false,
  });
  // 600 entries for each of 6 users of the first workspace (the pending and
  // the deleted users have none listed), one every 12 hours, the newest two
  // hours before UTC midnight today (so the counts do not change with the
  // time of day).
  const MIDNIGHT = Math.floor(NOW / DAY) * DAY;
  const entries = new Map();
  for (let u = 0; u < 6; u += 1) entries.set(hex('65b', u), Array.from({ length: 600 }, (_, k) => entry(u, k, MIDNIGHT - 2 * HOUR - (599 - k) * 12 * HOUR - u * MINUTE, 30 + (k % 120))));
  const data = {
    user: user(0, WS[0]),
    workspaces: WS.map((id, w) => ({ id, name: `Acme ${w}`, hourlyRate: money(4500), costRate: w ? null : money(2000), memberships: [], workspaceSettings: { timeRoundingInReports: false, onlyAdminsSeeBillableRates: true, subdomain: { name: w ? null : 'acme', enabled: w === 0 } }, imageUrl: '', featureSubscriptionType: 'PRO', currencies: [{ id: 'c1', code: 'EUR', isDefault: true }] })),
    users: Array.from({ length: COUNTS.users }, (_, k) => user(k, WS[0])),
    groups: Array.from({ length: COUNTS.groups }, (_, k) => ({ id: hex('6ag', k), name: `Group ${k}`, workspaceId: WS[0], userIds: [hex('65b', k), hex('65b', k + 1)] })),
    clients: Array.from({ length: COUNTS.clients }, (_, k) => ({ id: hex('6bc', k), name: `Client ${k}`, workspaceId: WS[0], email: `client${k}@example.com`, address: null, note: null, archived: k % 6 === 5 })),
    projects: Array.from({ length: COUNTS.projects }, (_, k) => ({ id: hex('69f', k), name: `Project ${k}`, workspaceId: WS[0], clientId: k % 4 ? hex('6bc', k % COUNTS.clients) : '', clientName: k % 4 ? `Client ${k % COUNTS.clients}` : '', billable: k % 2 === 0, archived: k % 10 === 9, public: true, template: false, color: '#03A9F4', note: '', duration: `PT${k}H`, hourlyRate: k % 3 ? money(6000) : null, costRate: null, timeEstimate: { estimate: 'PT100H', type: 'MANUAL', active: k % 5 === 0, resetOption: null }, budgetEstimate: null, memberships: [] })),
    tags: Array.from({ length: COUNTS.tags }, (_, k) => ({ id: hex('67d', k), name: `tag-${k}`, workspaceId: WS[0], archived: k === 14 })),
    entries,
  };
  // Tasks: two for every fifth project.
  const tasksOf = (pid) => {
    const k = Number(pid.slice(3));
    if (k % 5) return [];
    return [0, 1].map((j) => ({ id: hex('68e', k * 2 + j), name: `Task ${k}.${j}`, projectId: pid, assigneeIds: [hex('65b', j)], assigneeId: hex('65b', j), userGroupIds: [], estimate: 'PT8H', status: j ? 'DONE' : 'ACTIVE', duration: 'PT3H', billable: true, hourlyRate: null, costRate: null }));
  };

  const page = (rows, query) => {
    const size = Number(query.get('page-size') || 50);
    if (size > 5000) return fail(400, 'page-size must be at most 5000');
    const n = Number(query.get('page') || 1);
    return { json: rows.slice((n - 1) * size, n * size) };
  };

  const handler = (req) => {
    calls += 1;
    if (req.headers['x-api-key'] !== KEY) return fail(401, 'Full authentication is required to access this resource', 1000);
    if (calls === 6) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'Too many requests', code: 429 } };
    const p = req.path.replace(/^\/api\/v1/, '');
    if (p === '/user') return { json: data.user };
    if (p === '/workspaces') return { json: data.workspaces };
    let m = /^\/workspaces\/(\w+)\/(users|user-groups|clients|projects|tags)$/.exec(p);
    if (m) {
      if (!WS.includes(m[1])) return fail(403, 'Access denied', 403);
      const mine = m[1] === WS[0];
      const rows = { users: data.users, 'user-groups': data.groups, clients: data.clients, projects: data.projects, tags: data.tags }[m[2]];
      return page(mine ? rows : [], req.query);
    }
    m = /^\/workspaces\/(\w+)\/projects\/(\w+)\/tasks$/.exec(p);
    if (m) return page(tasksOf(m[2]), req.query);
    m = /^\/workspaces\/(\w+)\/user\/(\w+)\/time-entries$/.exec(p);
    if (m) {
      const start = req.query.get('start');
      if (start && !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(start)) return fail(400, 'start: invalid format', 501);
      const rows = (m[1] === WS[0] ? data.entries.get(m[2]) || [] : []).filter((e) => !start || e.timeInterval.start >= start).slice().sort((a, b) => b.timeInterval.start.localeCompare(a.timeInterval.start));
      return page(rows, req.query);
    }
    return fail(404, `Not found: ${p}`);
  };

  return {
    key: KEY,
    handler,
    data: () => data,
    // Two new entries for worker 0 (one still running), one for worker 1,
    // a new project.
    advance: () => {
      const now = Date.now();
      const e0 = data.entries.get(hex('65b', 0));
      e0.push(entry(0, 600, now - HOUR, 30), entry(0, 601, now - 10 * MINUTE, 0, true));
      data.entries.get(hex('65b', 1)).push(entry(1, 600, now - 30 * MINUTE, 20));
      data.projects.push({ ...data.projects[1], id: hex('69f', COUNTS.projects), name: 'New project' });
    },
  };
};

module.exports = { createClockifyApi, ORIGIN, WS };
