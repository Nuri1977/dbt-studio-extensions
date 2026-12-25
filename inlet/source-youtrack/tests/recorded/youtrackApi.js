'use strict';
// Recorded YouTrack REST API for the tests, written by hand in the shape of
// YouTrack's API reference (jetbrains.com/help/youtrack/devportal); NOT
// captured from a real instance. Every name in it is made up.
//
// "Authorization: Bearer perm:…". Lists are bare arrays, take fields, $top
// and $skip, and give only the fields asked for. Issues take a search query
// such as "updated: 2026-09-01 .. Today sort by: updated asc". Times are
// milliseconds. Errors are { error, error_description }; one 429 on the way.

const ORIGIN = 'https://acme.youtrack.cloud';
const TOKEN = 'perm:recorded.token';
const HOUR = 3600000;
const DAY = 24 * HOUR;

const createYoutrackApi = () => {
  let calls = 0;
  const MIDNIGHT = Math.floor(Date.now() / DAY) * DAY;
  const issue = (k, t) => ({ $type: 'Issue', id: `2-${k}`, idReadable: `APP-${k + 1}`, summary: `Bug ${k + 1}`, description: 'Steps', created: t - 3 * DAY, updated: t, resolved: k % 4 === 0 ? t : null, votes: k % 3, commentsCount: k % 5, project: { $type: 'Project', id: '0-1', shortName: 'APP', name: 'App' }, reporter: { $type: 'User', login: 'ana' }, updater: { $type: 'User', login: 'ben' }, tags: k % 2 ? [{ $type: 'Tag', name: 'ui' }] : [], customFields: [{ $type: 'SingleEnumIssueCustomField', name: 'Priority', value: { $type: 'EnumBundleElement', name: k % 2 ? 'Major' : 'Normal' } }] });
  // 210 issues, updated one every 10 hours over the last 87 days.
  const issues = Array.from({ length: 210 }, (_, k) => issue(k, MIDNIGHT - (209 - k) * 10 * HOUR + HOUR));
  const projects = [{ $type: 'Project', id: '0-1', shortName: 'APP', name: 'App', description: 'Mobile app', archived: false, leader: { $type: 'User', login: 'ana' } }, { $type: 'Project', id: '0-2', shortName: 'WEB', name: 'Web', description: null, archived: true, leader: { $type: 'User', login: 'ben' } }];
  const users = ['ana', 'ben', 'cy', 'guest'].map((login, k) => ({ $type: 'User', id: `1-${k}`, login, fullName: login.toUpperCase(), email: `${login}@company.example`, banned: false, guest: login === 'guest', online: k === 0, ringId: `ring-${k}` }));
  const workItems = Array.from({ length: 130 }, (_, k) => ({ $type: 'IssueWorkItem', id: `8-${k}`, created: MIDNIGHT - (130 - k) * 12 * HOUR, updated: MIDNIGHT - (130 - k) * 12 * HOUR, date: MIDNIGHT - (130 - k) * 12 * HOUR, text: 'Fixing', duration: { $type: 'DurationValue', minutes: 30 + k, presentation: `${30 + k}m` }, author: { login: 'ben' }, creator: { login: 'ben' }, issue: { id: `2-${k}`, idReadable: `APP-${k + 1}` }, type: k % 2 ? { name: 'Development' } : null }));
  const tags = [{ $type: 'Tag', id: '6-0', name: 'ui', untagOnResolve: false, owner: { login: 'ana' } }, { $type: 'Tag', id: '6-1', name: 'Star', untagOnResolve: false, owner: { login: 'root' } }];

  // Only the fields asked for, as YouTrack does (top level only here).
  const pick = (row, fields) => {
    const names = (fields || 'id').replace(/\([^()]*(\([^()]*\))?[^()]*\)/g, '').split(',');
    return Object.fromEntries(Object.entries(row).filter(([k]) => k === '$type' || names.includes(k)));
  };
  const list = (req, rows) => {
    const top = Number(req.query.get('$top') || 42);
    const skip = Number(req.query.get('$skip') || 0);
    return { json: rows.slice(skip, skip + top).map((r) => pick(r, req.query.get('fields'))) };
  };

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { error: 'Unauthorized', error_description: 'Invalid token' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { error: 'Too Many Requests' } };
    if (req.path === '/api/users/me') return { json: pick({ $type: 'Me', login: 'ana', fullName: 'Ana' }, req.query.get('fields')) };
    if (req.path === '/api/issues') {
      const q = req.query.get('query') || '';
      const m = q.match(/^updated: (\d{4}-\d{2}-\d{2}) \.\. Today sort by: updated asc$/);
      if (q && !m) return { status: 400, json: { error: 'bad_request', error_description: `Cannot parse query: ${q}` } };
      return list(req, m ? issues.filter((i) => i.updated >= Date.parse(m[1])) : issues);
    }
    const route = { '/api/admin/projects': projects, '/api/users': users, '/api/workItems': workItems, '/api/issueTags': tags }[req.path];
    if (route) return list(req, route);
    return { status: 404, json: { error: 'Not Found' } };
  };

  return {
    token: TOKEN,
    handler,
    // An issue is reported.
    advance: () => { issues.push(issue(210, MIDNIGHT + 2 * HOUR)); },
  };
};

module.exports = { createYoutrackApi, ORIGIN };
