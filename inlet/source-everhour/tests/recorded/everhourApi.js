'use strict';
// Recorded Everhour API (api.everhour.com) for the tests, written by hand from
// Everhour's API reference (everhour.docs.apiary.io), in the shape it
// documents. NOT captured from a real account: every record here is sample
// data made up for the tests.
//
// The API key goes in the X-Api-Key header; a wrong one is a 401 { code,
// message }. Lists are JSON arrays. Team time takes from and to (days), limit
// and page; a project's tasks take limit and page. Time is in seconds; ids of
// projects and tasks carry their integration (ev:…). One 429.

const ORIGIN = 'https://api.everhour.com';
const KEY = '1a2b-3c4d-5e6f78-9a0b1c-2d3e4f5a';
const T0 = Date.parse('2025-01-01T00:00:00Z');
const DAY = 86400000;
const day = (t) => new Date(t).toISOString().slice(0, 10);

const createEverhourApi = () => {
  let calls = 0;
  const projects = Array.from({ length: 4 }, (_, k) => ({ id: `ev:${9100 + k}`, name: `Project ${k}`, workspaceId: 'ev:1', workspaceName: 'Agency', client: k < 3 ? 300 + (k % 2) : null, type: 'board', status: k === 3 ? 'archived' : 'open', favorite: k === 0, users: [11, 12], billing: { type: 'hourly', rate: 9000 }, budget: k ? null : { type: 'money', budget: 1000000, progress: 250000 }, createdAt: '2024-12-01 09:00:00' }));
  const tasks = {};
  projects.forEach((p, i) => { tasks[p.id] = Array.from({ length: i === 0 ? 260 : 20 }, (_, k) => ({ id: `ev:${p.id.slice(3)}${String(k).padStart(4, '0')}`, name: `Task ${k}`, projects: [p.id], status: k % 4 ? 'open' : 'closed', labels: k % 3 ? [] : ['bug'], estimate: { total: 3600 * (k % 5), type: 'overall' }, time: { total: 1800 * k }, dueAt: k % 2 ? '2025-03-01' : null, url: `https://app.everhour.com/#/tasks/${k}`, createdAt: '2025-01-01 10:00:00', completedAt: k % 4 ? null : '2025-02-01 10:00:00' })); });
  const record = (k, date) => ({ id: 500000 + k, time: 900 * (1 + (k % 8)), user: 11 + (k % 2), date, task: tasks['ev:9100'][k % 260], history: [], isLocked: date < '2025-03-01', comment: k % 5 ? '' : `Note ${k}`, createdAt: `${date} 18:00:00` });
  const time = Array.from({ length: 600 }, (_, k) => record(k, day(T0 + Math.floor(k / 3) * DAY)));
  const handler = (req) => {
    if (req.headers['x-api-key'] !== KEY) return { status: 401, json: { code: 401, message: 'Invalid API key' } };
    calls += 1;
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { code: 429, message: 'Rate limit exceeded' } };
    const page = (rows) => {
      const limit = Number(req.query.get('limit') ?? 1000);
      const n = Number(req.query.get('page') ?? 1);
      return { json: rows.slice((n - 1) * limit, n * limit) };
    };
    if (req.path === '/users/me') return { json: { id: 11, name: 'Ana Admin', email: 'ana@example.com', role: 'admin' } };
    if (req.path === '/team/users') return { json: [11, 12, 13].map((id, k) => ({ id, name: ['Ana Admin', 'Bo Builder', 'Cy Client'][k], email: `u${id}@example.com`, headline: '', role: ['admin', 'member', 'member'][k], status: k === 2 ? 'invited' : 'active', type: k === 2 ? 'guest' : 'member', createdAt: '2024-11-01 08:00:00' })) };
    if (req.path === '/projects') return { json: projects };
    if (req.path === '/clients') return { json: [{ id: 300, name: 'Acme', projects: ['ev:9100', 'ev:9102'], businessDetails: 'Acme Ltd', createdAt: '2024-11-01 08:00:00' }, { id: 301, name: 'Globex', projects: ['ev:9101'], businessDetails: '', createdAt: '2024-11-02 08:00:00' }] };
    if (req.path === '/team/time') {
      const from = req.query.get('from');
      const to = req.query.get('to');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from || '') || !/^\d{4}-\d{2}-\d{2}$/.test(to || '')) return { status: 400, json: { code: 400, message: 'from and to are required' } };
      return page(time.filter((r) => r.date >= from && r.date <= to));
    }
    const m = /^\/projects\/([^/]+)\/tasks$/.exec(req.path);
    if (m && tasks[decodeURIComponent(m[1])]) return page(tasks[decodeURIComponent(m[1])]);
    return { status: 404, json: { code: 404, message: 'Not found' } };
  };
  return {
    key: KEY,
    handler,
    // Three time records today.
    advance: () => { for (let k = 0; k < 3; k += 1) time.push(record(600 + k, day(Date.now()))); },
  };
};

module.exports = { createEverhourApi, ORIGIN };
