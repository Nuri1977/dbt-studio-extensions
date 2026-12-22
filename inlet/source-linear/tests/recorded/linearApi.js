'use strict';
// Recorded Linear GraphQL API for the tests: a workspace with three teams,
// users, workflow states, labels, projects, cycles, issues and comments, in
// the shape of Linear's API reference, served the way the API answers: POST
// /graphql with a query and variables, a personal API key in Authorization
// (no Bearer), Relay paging (first at most 250, after, pageInfo), issues and
// comments filtered on updatedAt gte and ordered by updatedAt (newest first),
// a refused key as HTTP 400 with AUTHENTICATION_ERROR, and one 429 with
// RATELIMITED. The test server reads only the parts of each query it needs.
// Not captured from a real workspace.

const KEY = 'lin_api_recorded-sample-key';
const T0 = Date.parse('2025-01-01T00:00:00Z');
const HOUR = 3600000;
const iso = (ms) => new Date(ms).toISOString();
const uuid = (kind, n) => `${kind.toString(16).padStart(8, '0')}-0000-4000-8000-${String(n).padStart(12, '0')}`;

const createLinearApi = () => {
  let issues;
  let comments;
  let calls = 0;
  const teams = ['ENG', 'DATA', 'OPS'].map((key, k) => ({ id: uuid(1, k), key, name: ['Engineering', 'Data', 'Operations'][k], description: null, private: k === 2, timezone: 'Europe/Skopje', createdAt: iso(T0 - 200 * 24 * HOUR), updatedAt: iso(T0 - k * HOUR), archivedAt: null }));
  const users = Array.from({ length: 20 }, (_, k) => ({ id: uuid(2, k), name: `User ${k}`, displayName: `user${k}`, email: `user${k}@example.com`, active: k !== 19, admin: k === 0, guest: k === 18, createdAt: iso(T0 - 100 * 24 * HOUR), updatedAt: iso(T0), lastSeen: iso(T0 + k * HOUR) }));
  const states = teams.flatMap((t, ti) => ['Backlog', 'Todo', 'In Progress', 'Done', 'Canceled'].map((name, k) => ({ id: uuid(3, ti * 10 + k), name, type: ['backlog', 'unstarted', 'started', 'completed', 'canceled'][k], color: '#bec2c8', position: k, team: { id: t.id }, createdAt: iso(T0 - 200 * 24 * HOUR), updatedAt: iso(T0), archivedAt: null })));
  const labels = ['Bug', 'Feature', 'Improvement', 'Data quality', 'Infra', 'Docs', 'Area', 'Area: API'].map((name, k) => ({ id: uuid(4, k), name, color: '#eb5757', description: null, isGroup: k === 6, team: k < 3 ? null : { id: teams[k % 3].id }, parent: k === 7 ? { id: uuid(4, 6) } : null, createdAt: iso(T0), updatedAt: iso(T0), archivedAt: null }));
  const projects = Array.from({ length: 5 }, (_, k) => ({ id: uuid(5, k), name: `Project ${k}`, description: '', url: `https://linear.app/rosetta/project/p${k}`, status: { name: ['Planned', 'In Progress', 'Completed', 'In Progress', 'Backlog'][k], type: ['planned', 'started', 'completed', 'started', 'backlog'][k] }, priority: k % 4, progress: [0, 0.4, 1, 0.75, 0][k], health: k % 2 ? 'onTrack' : null, startDate: k ? '2025-01-06' : null, targetDate: k === 1 ? '2025-03-31' : null, lead: { id: users[k].id }, teams: { nodes: [{ id: teams[k % 3].id }] }, createdAt: iso(T0), updatedAt: iso(T0 + k * HOUR), startedAt: null, completedAt: k === 2 ? iso(T0 + 50 * 24 * HOUR) : null, canceledAt: null, archivedAt: null }));
  const cycles = Array.from({ length: 6 }, (_, k) => ({ id: uuid(6, k), number: (k % 3) + 1, name: null, team: { id: teams[k % 2].id }, startsAt: iso(T0 + Math.floor(k / 2) * 14 * 24 * HOUR), endsAt: iso(T0 + (Math.floor(k / 2) + 1) * 14 * 24 * HOUR), completedAt: k < 2 ? iso(T0 + 14 * 24 * HOUR) : null, progress: k < 2 ? 1 : 0.3, createdAt: iso(T0), updatedAt: iso(T0), archivedAt: null }));
  const issue = (k, updated) => {
    const t = k % 3;
    const s = states[t * 5 + (k % 5)];
    const created = T0 + k * 2 * HOUR;
    return { id: uuid(7, k), identifier: `${teams[t].key}-${k}`, number: k, title: `Issue ${k}`, description: k % 4 ? null : 'Steps to reproduce', priority: k % 5, priorityLabel: ['No priority', 'Urgent', 'High', 'Medium', 'Low'][k % 5], estimate: k % 3 ? 2 : null, url: `https://linear.app/rosetta/issue/${teams[t].key}-${k}`, state: { id: s.id, name: s.name, type: s.type }, team: { id: teams[t].id }, assignee: k % 6 ? { id: users[k % 20].id } : null, creator: { id: users[(k + 1) % 20].id }, project: k % 4 === 0 ? { id: projects[k % 5].id } : null, cycle: k % 7 === 0 ? { id: cycles[0].id } : null, parent: k % 30 === 0 && k ? { id: uuid(7, k - 1) } : null, labels: { nodes: k % 5 === 1 ? [{ name: 'Bug' }] : [] }, dueDate: k % 10 ? null : '2025-02-01', createdAt: iso(created), updatedAt: iso(updated || created + (k % 11) * HOUR), startedAt: s.type === 'started' ? iso(created + HOUR) : null, completedAt: s.type === 'completed' ? iso(created + 5 * HOUR) : null, canceledAt: s.type === 'canceled' ? iso(created + 5 * HOUR) : null, archivedAt: null };
  };
  const comment = (k, updated) => ({ id: uuid(8, k), body: `Comment ${k}`, url: `https://linear.app/rosetta/issue/x#comment-${k}`, user: { id: users[k % 20].id }, issue: { id: uuid(7, (k * 3) % 450) }, parent: null, createdAt: iso(T0 + k * 3 * HOUR), updatedAt: iso(updated || T0 + k * 3 * HOUR), editedAt: null, archivedAt: null });
  const build = () => {
    issues = Array.from({ length: 450 }, (_, k) => issue(k));
    comments = Array.from({ length: 260 }, (_, k) => comment(k));
  };
  build();

  const connection = (rows, variables, first) => {
    const from = variables.after ? Number(Buffer.from(variables.after, 'base64').toString().slice(2)) : 0;
    const nodes = rows.slice(from, from + first);
    const more = from + first < rows.length;
    return { nodes, pageInfo: { hasNextPage: more, endCursor: nodes.length ? Buffer.from(`c:${from + nodes.length}`).toString('base64') : null } };
  };
  const newestFirst = (rows, since) => rows.filter((r) => !since || Date.parse(r.updatedAt) >= Date.parse(since)).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));

  const handler = (req) => {
    if (req.method !== 'POST' || req.path !== '/graphql') return { status: 404, json: { errors: [{ message: 'Not found' }] } };
    if (req.headers.authorization !== KEY) return { status: 400, json: { errors: [{ message: 'Authentication required, not authenticated', extensions: { type: 'authentication error', code: 'AUTHENTICATION_ERROR', userPresentableMessage: 'You need to authenticate to access this operation.' } }] } };
    calls += 1;
    if (calls === 5) return { status: 429, headers: { 'retry-after': '1' }, json: { errors: [{ message: 'Rate limit exceeded', extensions: { code: 'RATELIMITED' } }] } };
    const { query = '', variables = {} } = req.body || {};
    if (/viewer/.test(query)) return { json: { data: { viewer: { name: 'User 0', email: 'user0@example.com' }, organization: { name: 'Rosetta', urlKey: 'rosetta' } } } };
    const m = /\{ (\w+) \(first: (\d+)/.exec(query);
    if (!m) return { status: 400, json: { errors: [{ message: 'Syntax Error', extensions: { code: 'GRAPHQL_PARSE_FAILED' } }] } };
    const first = Number(m[2]);
    if (first > 250) return { json: { errors: [{ message: 'first must be at most 250', extensions: { code: 'INVALID_INPUT' } }] } };
    const all = { teams, users, workflowStates: states, issueLabels: labels, projects, cycles, issues: newestFirst(issues, variables.since), comments: newestFirst(comments, variables.since) }[m[1]];
    if (!all) return { json: { errors: [{ message: `Cannot query field "${m[1]}" on type "Query".`, extensions: { code: 'GRAPHQL_VALIDATION_FAILED' } }] } };
    if ((m[1] === 'issues' || m[1] === 'comments') && !variables.since) return { json: { errors: [{ message: 'Variable "$since" of required type "DateTimeOrDuration!" was not provided.', extensions: { code: 'BAD_USER_INPUT' } }] } };
    return { json: { data: { [m[1]]: connection(all, variables, first) } } };
  };

  return {
    key: KEY,
    handler,
    reset: build,
    // 4 new issues, 2 issues moved to done, 3 new comments.
    advance: () => {
      const now = Date.now() - 300000;
      for (let k = 0; k < 4; k += 1) issues.push(issue(450 + k, now + k * 1000));
      for (const k of [10, 11]) Object.assign(issues[k], { state: { id: states[(k % 3) * 5 + 3].id, name: 'Done', type: 'completed' }, completedAt: iso(now), updatedAt: iso(now + 10000 + k) });
      for (let k = 0; k < 3; k += 1) comments.push(comment(260 + k, now + 20000 + k));
    },
  };
};

module.exports = { createLinearApi };
