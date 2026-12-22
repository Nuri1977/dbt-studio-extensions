'use strict';
// Recorded Jira Cloud REST API for the tests: issues, comments, worklogs,
// projects, users, boards and sprints in the shape the Jira Cloud platform
// and Jira Software REST references document, served the way the endpoints
// answer: the JQL search (/rest/api/3/search/jql with nextPageToken and
// isLast; the JQL time is read in the user's time zone, to the minute),
// comments cut at 20 in a search with the rest from the issue's comment
// endpoint, /worklog/updated (exclusive `since`, nothing from the last
// minute) with /worklog/list, offset paging for projects, users, boards and
// sprints, basic auth with an API token, and one 429 with Retry-After. The
// JQL is not parsed in general: only the clauses this connector writes are
// understood. Not captured from a real site.

const SITE = 'rosetta.atlassian.net';
const EMAIL = 'arion@example.com';
const API_TOKEN = 'ATATT3xFfGF0recorded0000000000000000';
const TZ = 'Europe/Skopje';
const T0 = Date.parse('2025-01-06T08:00:00Z');
const MIN = 60000;
const HOUR = 60 * MIN;

// Jira's time format: 2025-01-06T09:00:00.000+0100 (in the user's zone).
const offsetMinutes = (t) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  return (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(t / 1000) * 1000) / MIN;
};
const jiraTime = (t) => {
  const off = offsetMinutes(t);
  const local = new Date(t + off * MIN).toISOString().replace('Z', '');
  const sign = off >= 0 ? '+' : '-';
  const a = Math.abs(off);
  return `${local}${sign}${String(Math.floor(a / 60)).padStart(2, '0')}${String(a % 60).padStart(2, '0')}`;
};
// "2025-01-06 09:15" in the user's zone → epoch ms.
const fromJql = (text) => {
  const guess = Date.parse(`${text.replace(' ', 'T')}:00Z`);
  return guess - offsetMinutes(guess - offsetMinutes(guess) * MIN) * MIN;
};

const USERS = Array.from({ length: 25 }, (_, k) => ({ self: `https://${SITE}/rest/api/3/user?accountId=5b10ac8d82e05b22cc7d4e${String(k).padStart(2, '0')}`, accountId: `5b10ac8d82e05b22cc7d4e${String(k).padStart(2, '0')}`, accountType: k >= 22 ? 'app' : 'atlassian', emailAddress: k < 3 ? `person${k}@example.com` : undefined, displayName: k >= 22 ? `Automation ${k}` : ['Ana', 'Marko', 'Elena', 'Petar', 'Sara'][k % 5] + ` ${k}`, active: k !== 7, timeZone: TZ, locale: 'en_US', avatarUrls: {} }));
const PROJECTS = [
  { self: `https://${SITE}/rest/api/3/project/10000`, id: '10000', key: 'ROS', name: 'Rosetta Studio', projectTypeKey: 'software', simplified: false, style: 'classic', isPrivate: false, lead: USERS[0], description: 'The desktop app', projectCategory: { id: '1', name: 'Product' }, url: null },
  { self: `https://${SITE}/rest/api/3/project/10001`, id: '10001', key: 'INL', name: 'Inlet', projectTypeKey: 'software', simplified: true, style: 'next-gen', isPrivate: false, lead: USERS[1], description: '', url: null },
  { self: `https://${SITE}/rest/api/3/project/10002`, id: '10002', key: 'OPS', name: 'Operations', projectTypeKey: 'business', simplified: false, style: 'classic', isPrivate: true, lead: USERS[2], description: 'Office tasks', url: null },
];
const STATUS = [['To Do', 'new'], ['In Progress', 'indeterminate'], ['In Review', 'indeterminate'], ['Done', 'done']];
const adf = (text) => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });

const issue = (n, updated, createdAt) => {
  const project = n % 5 === 0 ? PROJECTS[2] : n % 2 ? PROJECTS[0] : PROJECTS[1];
  const created = createdAt || T0 + n * 2 * HOUR;
  const upd = updated || created + (n % 4) * 15 * MIN;
  const [status, category] = STATUS[n % 4];
  return {
    expand: 'renderedFields,names,schema,operations,editmeta,changelog,versionedRepresentations', id: String(20000 + n), self: `https://${SITE}/rest/api/3/issue/${20000 + n}`, key: `${project.key}-${n}`,
    fields: {
      summary: `Issue ${n}: make the sync faster`, issuetype: { id: n % 7 === 0 ? '10003' : '10001', name: n % 7 === 0 ? 'Sub-task' : n % 3 ? 'Story' : 'Bug', subtask: n % 7 === 0 }, parent: n % 7 === 0 ? { id: String(20000 + n - 1), key: `${project.key}-${n - 1}` } : undefined,
      project: { id: project.id, key: project.key, name: project.name, projectTypeKey: project.projectTypeKey }, status: { name: status, id: String(n % 4 + 1), statusCategory: { id: n % 4 + 1, key: category, name: status } }, priority: { id: '3', name: ['Low', 'Medium', 'High'][n % 3] }, resolution: category === 'done' ? { id: '10000', name: 'Done' } : null,
      assignee: n % 6 === 0 ? null : { accountId: USERS[n % 10].accountId, displayName: USERS[n % 10].displayName, active: true }, reporter: { accountId: USERS[(n + 3) % 10].accountId, displayName: USERS[(n + 3) % 10].displayName }, creator: { accountId: USERS[(n + 3) % 10].accountId },
      labels: n % 4 === 0 ? ['performance', 'inlet'] : [], components: n % 3 === 0 ? [{ id: '10100', name: 'Sync engine' }] : [], fixVersions: n % 5 === 1 ? [{ id: '10200', name: '2.1.0' }] : [],
      created: jiraTime(created), updated: jiraTime(upd), resolutiondate: category === 'done' ? jiraTime(upd) : null, duedate: n % 8 === 0 ? new Date(created + 14 * 24 * HOUR).toISOString().slice(0, 10) : null,
      timeoriginalestimate: n % 2 ? 28800 : null, timeestimate: n % 2 ? 14400 : null, timespent: n % 2 ? 14400 : null, description: adf(`Steps for issue ${n}.`),
      customfield_10016: n % 3 ? (n % 8) + 1 : null, customfield_10020: n % 2 ? [{ id: 1 + (n % 6), name: `Sprint ${1 + (n % 6)}`, state: 'closed', boardId: 1 }] : null, customfield_10021: null,
    },
  };
};
const commentsOf = (n, extra = 0) => {
  const count = (n % 13 === 0 ? 24 : n % 4) + extra; // a few issues with more than 20
  const created = T0 + n * 2 * HOUR;
  return Array.from({ length: count }, (_, k) => {
    const at = created + (k + 1) * MIN;
    return { self: `https://${SITE}/rest/api/3/issue/${20000 + n}/comment/${n * 100 + k}`, id: String(n * 100 + k), author: { accountId: USERS[(n + k) % 10].accountId, displayName: USERS[(n + k) % 10].displayName }, updateAuthor: { accountId: USERS[(n + k) % 10].accountId }, body: adf(`Comment ${k + 1} on issue ${n}`), created: jiraTime(at), updated: jiraTime(at), jsdPublic: true, ...(k % 9 === 8 ? { visibility: { type: 'role', value: 'Developers', identifier: 'Developers' } } : {}) };
  });
};
const worklog = (k, updated) => {
  const n = 1 + (k % 300);
  const started = T0 + n * 2 * HOUR + HOUR;
  return { self: `https://${SITE}/rest/api/3/issue/${20000 + n}/worklog/${30000 + k}`, author: { accountId: USERS[k % 10].accountId }, updateAuthor: { accountId: USERS[k % 10].accountId }, comment: adf(`Worked on it (${k})`), created: jiraTime(started + HOUR), updated: jiraTime(updated || started + HOUR + (k % 3) * MIN), started: jiraTime(started), timeSpent: '1h', timeSpentSeconds: 1800 * (1 + (k % 4)), id: String(30000 + k), issueId: String(20000 + n) };
};
const BOARDS = [{ id: 1, name: 'ROS board', type: 'scrum', location: { projectKey: 'ROS' } }, { id: 2, name: 'INL board', type: 'scrum', location: { projectKey: 'INL' } }, { id: 3, name: 'OPS kanban', type: 'kanban', location: { projectKey: 'OPS' } }];
const sprintsOf = (board) => {
  const list = Array.from({ length: 6 }, (_, k) => ({ id: board * 10 + k, self: `https://${SITE}/rest/agile/1.0/sprint/${board * 10 + k}`, state: k < 4 ? 'closed' : k === 4 ? 'active' : 'future', name: `${board === 1 ? 'ROS' : 'INL'} Sprint ${k + 1}`, startDate: k < 5 ? new Date(T0 + k * 14 * 24 * HOUR).toISOString() : undefined, endDate: k < 5 ? new Date(T0 + (k + 1) * 14 * 24 * HOUR).toISOString() : undefined, completeDate: k < 4 ? new Date(T0 + (k + 1) * 14 * 24 * HOUR + HOUR).toISOString() : undefined, createdDate: new Date(T0 - 24 * HOUR).toISOString(), originBoardId: board, goal: k === 4 ? 'Ship batch 4' : '' }));
  if (board === 2) list.push({ id: 14, self: `https://${SITE}/rest/agile/1.0/sprint/14`, state: 'active', name: 'ROS Sprint 5', startDate: new Date(T0 + 4 * 14 * 24 * HOUR).toISOString(), endDate: new Date(T0 + 5 * 14 * 24 * HOUR).toISOString(), createdDate: new Date(T0 - 24 * HOUR).toISOString(), originBoardId: 1, goal: 'Ship batch 4' }); // shared with board 1
  return list;
};

const createJiraApi = () => {
  let data;
  let calls = 0;
  const build = () => {
    data = { issues: Array.from({ length: 300 }, (_, k) => issue(k + 1)), extraComments: new Map(), worklogs: Array.from({ length: 400 }, (_, k) => worklog(k + 1)) };
  };
  build();
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const dec = (s) => JSON.parse(Buffer.from(s, 'base64url').toString());
  const jiraError = (status, ...messages) => ({ status, json: { errorMessages: messages, errors: {} } });
  const numberOf = (i) => Number(i.id) - 20000;

  const search = (body) => {
    const m = /^(?:project in \(([A-Z0-9_, ]+)\) (?:AND )?)?(?:updated >= "(\d{4}-\d{2}-\d{2} \d{2}:\d{2})" )?ORDER BY updated ASC$/.exec(String(body.jql || '').replace(/\s+/g, ' ').trim());
    if (!m) return jiraError(400, `Error in the JQL Query: not recorded: ${body.jql}`);
    let rows = data.issues.slice();
    if (m[1]) {
      const keys = m[1].split(',').map((x) => x.trim());
      const unknown = keys.find((k) => !PROJECTS.some((p) => p.key === k));
      if (unknown) return jiraError(400, `The value '${unknown}' does not exist for the field 'project'.`);
      rows = rows.filter((r) => keys.includes(r.fields.project.key));
    }
    if (m[2]) {
      const from = fromJql(m[2]);
      rows = rows.filter((r) => Date.parse(r.fields.updated.replace(/([+-]\d{2})(\d{2})$/, '$1:$2')) >= from);
    }
    rows.sort((a, b) => Date.parse(a.fields.updated.replace(/([+-]\d{2})(\d{2})$/, '$1:$2')) - Date.parse(b.fields.updated.replace(/([+-]\d{2})(\d{2})$/, '$1:$2')) || numberOf(a) - numberOf(b));
    const max = Math.min(Number(body.maxResults || 50), 100);
    const start = body.nextPageToken ? dec(body.nextPageToken) : 0;
    const page = rows.slice(start, start + max);
    const fields = body.fields || [];
    const out = page.map((r) => {
      const f = {};
      if (fields.includes('*navigable')) Object.assign(f, r.fields);
      if (fields.includes('updated')) f.updated = r.fields.updated;
      if (fields.includes('comment') && !fields.includes('-comment')) {
        const list = commentsOf(numberOf(r), data.extraComments.get(numberOf(r)) || 0);
        f.comment = { comments: list.slice(0, 20), self: `${r.self}/comment`, maxResults: 20, total: list.length, startAt: 0 };
      }
      return { ...r, fields: f };
    });
    const last = start + page.length >= rows.length;
    return { json: { issues: out, isLast: last, ...(last ? {} : { nextPageToken: enc(start + page.length) }) } };
  };

  const handler = (req) => {
    if (req.headers.authorization !== `Basic ${Buffer.from(`${EMAIL}:${API_TOKEN}`).toString('base64')}`) return { status: 401, text: 'Client must be authenticated to access this resource.' };
    calls += 1;
    if (calls === 5) return { status: 429, headers: { 'retry-after': '1' }, json: { errorMessages: ['Rate limit exceeded.'] } };
    const q = req.query;
    if (req.path === '/rest/api/3/myself') return { json: { self: USERS[0].self, accountId: USERS[0].accountId, accountType: 'atlassian', emailAddress: EMAIL, displayName: 'Arion Example', active: true, timeZone: TZ, locale: 'en_US' } };
    if (req.path === '/rest/api/3/search/jql' && req.method === 'POST') return search(req.body || {});
    if (req.path === '/rest/api/3/search') return jiraError(410, 'The requested API has been removed. Please migrate to the /rest/api/3/search/jql API.');
    let m = /^\/rest\/api\/3\/issue\/(\d+)\/comment$/.exec(req.path);
    if (m) {
      const n = Number(m[1]) - 20000;
      const list = commentsOf(n, data.extraComments.get(n) || 0);
      const startAt = Number(q.get('startAt') || 0);
      const max = Math.min(Number(q.get('maxResults') || 50), 100);
      return { json: { comments: list.slice(startAt, startAt + max), startAt, maxResults: max, total: list.length } };
    }
    m = /^\/rest\/api\/3\/issue\/(\d+)$/.exec(req.path);
    if (m) {
      const found = data.issues.find((i) => i.id === m[1]);
      return found ? { json: { id: found.id, key: found.key, fields: { project: found.fields.project } } } : jiraError(404, 'Issue does not exist or you do not have permission to see it.');
    }
    if (req.path === '/rest/api/3/worklog/updated') {
      const since = Number(q.get('since') || 0);
      const cutoff = Date.now() - MIN; // nothing from the last minute
      const all = data.worklogs
        .map((w) => ({ worklogId: Number(w.id), updatedTime: Date.parse(w.updated.replace(/([+-]\d{2})(\d{2})$/, '$1:$2')), properties: [] }))
        .filter((v) => v.updatedTime > since && v.updatedTime <= cutoff)
        .sort((a, b) => a.updatedTime - b.updatedTime || a.worklogId - b.worklogId);
      const page = all.slice(0, 150); // pages of 150 here (1,000 on a real site)
      const last = all.length <= 150;
      const until = page.length ? page[page.length - 1].updatedTime : since;
      return { json: { values: page, since, until, self: '', lastPage: last, ...(last ? {} : { nextPage: `https://${SITE}/rest/api/3/worklog/updated?since=${until}` }) } };
    }
    if (req.path === '/rest/api/3/worklog/list' && req.method === 'POST') {
      const ids = ((req.body && req.body.ids) || []).map(String);
      if (ids.length > 1000) return jiraError(400, 'You can request up to 1000 worklogs.');
      return { json: data.worklogs.filter((w) => ids.includes(w.id)) };
    }
    if (req.path === '/rest/api/3/project/search') {
      const startAt = Number(q.get('startAt') || 0);
      const max = 2; // pages of 2 here, so paging is used
      const page = PROJECTS.slice(startAt, startAt + max);
      return { json: { self: '', maxResults: max, startAt, total: PROJECTS.length, isLast: startAt + page.length >= PROJECTS.length, values: page } };
    }
    if (req.path === '/rest/api/3/users/search') {
      const startAt = Number(q.get('startAt') || 0);
      return { json: USERS.slice(startAt, startAt + 10) }; // pages of 10 here
    }
    if (req.path === '/rest/agile/1.0/board') {
      const list = BOARDS.filter((b) => !q.get('type') || b.type === q.get('type'));
      return { json: { maxResults: 50, startAt: 0, total: list.length, isLast: true, values: list } };
    }
    m = /^\/rest\/agile\/1\.0\/board\/(\d+)\/sprint$/.exec(req.path);
    if (m) {
      const list = sprintsOf(Number(m[1]));
      const startAt = Number(q.get('startAt') || 0);
      const page = list.slice(startAt, startAt + 4); // pages of 4 here
      return { json: { maxResults: 4, startAt, isLast: startAt + page.length >= list.length, values: page } };
    }
    return jiraError(404, `No route ${req.method} ${req.path}`);
  };

  return {
    site: SITE,
    email: EMAIL,
    apiToken: API_TOKEN,
    handler,
    // A while later: 6 new issues (with their comments), 4 issues changed
    // (one with a new comment), 10 worklogs logged and 2 edited.
    advance: () => {
      const now = Date.now() - 3 * MIN;
      for (let k = 1; k <= 6; k += 1) data.issues.push(issue(300 + k, now - 40 * MIN + k * 2 * MIN, now - 60 * MIN));
      [11, 45, 120, 250].forEach((n, k) => {
        const i = data.issues[n - 1];
        i.fields.updated = jiraTime(now - 20 * MIN + k * 2 * MIN);
        i.fields.status = { name: 'Done', id: '4', statusCategory: { id: 4, key: 'done', name: 'Done' } };
      });
      data.extraComments.set(45, 1);
      for (let k = 1; k <= 10; k += 1) data.worklogs.push(worklog(400 + k, now - 10 * MIN + k * 1000));
      for (const k of [5, 6]) data.worklogs[k - 1] = { ...data.worklogs[k - 1], timeSpentSeconds: 7200, updated: jiraTime(now - 5 * MIN + k * 1000) };
    },
    data: () => data,
    commentsOf,
  };
};

module.exports = { createJiraApi, commentsOf };
