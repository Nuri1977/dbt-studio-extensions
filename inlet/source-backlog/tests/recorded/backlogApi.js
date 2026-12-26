'use strict';
// Recorded Backlog API v2 for the tests, written by hand in the shape of
// Backlog's API documentation (developer.nulab.com/docs/backlog); NOT captured
// from a real space. Every name in it is made up.
//
// apiKey query parameter. /issues answers a bare list and takes count (100 at
// most), offset, sort, order and updatedSince (yyyy-MM-dd). /projects and
// /users answer a bare list, unpaged. Errors are { errors: [{ message, code }] };
// one 429.

const ORIGIN = 'https://acme.backlog.com';
const KEY = 'backlog_recorded_key';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z');

const createBacklogApi = () => {
  let calls = 0;
  let now = Date.now();
  const T0 = now - 30 * 24 * HOUR;
  const issues = [];
  const add = (k, at) => issues.push({ id: 5000 + k, projectId: 11, issueKey: `WEB-${k + 1}`, keyId: k + 1, issueType: { id: 1, projectId: 11, name: k % 4 ? 'Task' : 'Bug', color: '#7ea800' }, summary: `Issue ${k}`, description: `About issue ${k}`, resolution: null, priority: { id: 3, name: 'Normal' }, status: { id: 1, projectId: 11, name: k % 5 ? 'Open' : 'Closed' }, assignee: k % 6 ? { id: 7, userId: 'dana', name: 'Dana Moss' } : null, category: [{ id: 2, name: 'Front end' }], versions: [], milestone: [{ id: 3, name: 'v1' }], startDate: null, dueDate: k % 3 ? '2026-12-20T00:00:00Z' : null, estimatedHours: k % 2 ? 4 : null, actualHours: null, parentIssueId: null, createdUser: { id: 8, name: 'Lee Park' }, created: iso(T0 + k * HOUR), updatedUser: { id: 8, name: 'Lee Park' }, updated: iso(at ?? T0 + k * HOUR) });
  for (let k = 0; k < 230; k += 1) add(k);
  const projects = [{ id: 11, projectKey: 'WEB', name: 'Website', chartEnabled: true, subtaskingEnabled: false, projectLeaderCanEditProjectLeader: false, textFormattingRule: 'markdown', archived: false }, { id: 12, projectKey: 'OLD', name: 'Old site', chartEnabled: false, subtaskingEnabled: false, textFormattingRule: 'backlog', archived: true }];
  const users = [{ id: 7, userId: 'dana', name: 'Dana Moss', roleType: 2, lang: 'en', mailAddress: 'dana@acme.example', lastLoginTime: iso(T0) }, { id: 8, userId: 'lee', name: 'Lee Park', roleType: 1, lang: 'ja', mailAddress: 'lee@acme.example', lastLoginTime: null }];
  const list = (q) => {
    if (q.get('sort') !== 'updated' || q.get('order') !== 'asc') throw new Error('issues must be asked oldest change first');
    const day = q.get('updatedSince');
    let rows = day ? issues.filter((i) => i.updated.slice(0, 10) >= day) : issues;
    rows = [...rows].sort((a, b) => a.updated.localeCompare(b.updated));
    const count = Math.min(Number(q.get('count') || 20), 100);
    const offset = Number(q.get('offset') || 0);
    return { json: rows.slice(offset, offset + count) };
  };
  const handler = (req) => {
    if (req.query.get('apiKey') !== KEY) return { status: 401, json: { errors: [{ message: 'Authentication failure.', code: 11, moreInfo: '' }] } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { errors: [{ message: 'Too many requests.', code: 15, moreInfo: '' }] } };
    if (req.path === '/api/v2/space') return { json: { spaceKey: 'acme', name: 'Acme', ownerId: 8, lang: 'en', timezone: 'UTC' } };
    if (req.path === '/api/v2/issues') return list(req.query);
    if (req.path === '/api/v2/projects') return { json: projects };
    if (req.path === '/api/v2/users') return { json: users };
    return { status: 404, json: { errors: [{ message: 'No such page.', code: 6, moreInfo: '' }] } };
  };
  const advance = () => { now += HOUR; issues[4].summary = 'Issue 4 renamed'; issues[4].updated = iso(now); add(230, now); };
  return { handler, advance };
};

module.exports = { createBacklogApi, ORIGIN };
