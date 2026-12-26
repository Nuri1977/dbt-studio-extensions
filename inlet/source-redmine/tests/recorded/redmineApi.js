'use strict';
// Recorded Redmine REST API for the tests, written by hand in the shape of
// Redmine's REST API documentation (redmine.org/projects/redmine/wiki/Rest_api);
// NOT captured from a real server. Every name in it is made up.
//
// X-Redmine-API-Key header on the server's own address. Lists answer
// { <list>: [...], total_count, offset, limit } and take limit and offset;
// issues also take status_id, sort and updated_on (">=<time>"), time entries
// from (a day). Errors are { errors: [...] } (a bare 401 for a wrong key);
// one 429 on the way.

const ORIGIN = 'https://redmine.example.com';
const KEY = 'rm-key-123';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString().replace('.000Z', 'Z');
const day = (t) => new Date(t).toISOString().slice(0, 10);

const createRedmineApi = () => {
  let calls = 0;
  const T0 = Date.now() - 20 * 24 * HOUR;
  const projects = [{ id: 1, name: 'Website', identifier: 'web', description: '', homepage: '', status: 1, is_public: true, created_on: iso(T0), updated_on: iso(T0) }, { id: 2, name: 'Mobile', identifier: 'mob', description: '', homepage: '', status: 1, is_public: false, parent: { id: 1, name: 'Website' }, created_on: iso(T0), updated_on: iso(T0) }];
  const issues = [];
  const addIssue = (t) => issues.push({ id: issues.length + 1, project: { id: 1, name: 'Website' }, tracker: { id: 1, name: 'Bug' }, status: { id: 1, name: 'New' }, priority: { id: 2, name: 'Normal' }, author: { id: 5, name: 'Pat Doe' }, ...(issues.length % 2 ? { assigned_to: { id: 6, name: 'Sam Roe' } } : {}), subject: `Issue ${issues.length + 1}`, description: '', start_date: day(T0), due_date: null, done_ratio: 0, is_private: false, estimated_hours: null, custom_fields: [{ id: 1, name: 'Area', value: 'UI' }], created_on: iso(T0), updated_on: iso(t), closed_on: null });
  for (let k = 0; k < 130; k += 1) addIssue(T0 + k * HOUR);
  const entries = [1, 2, 3].map((k) => ({ id: k, project: { id: 1, name: 'Website' }, issue: { id: k }, user: { id: 5, name: 'Pat Doe' }, activity: { id: 9, name: 'Development' }, hours: 1.5, comments: '', spent_on: day(T0 + k * 24 * HOUR), custom_fields: [], created_on: iso(T0), updated_on: iso(T0) }));
  const versions = { 1: [{ id: 1, project: { id: 1, name: 'Website' }, name: '1.0', description: '', status: 'open', due_date: day(T0), sharing: 'none', wiki_page_title: '', created_on: iso(T0), updated_on: iso(T0) }], 2: [] };
  const trackers = [{ id: 1, name: 'Bug', description: null, default_status: { id: 1, name: 'New' } }];
  const statuses = [{ id: 1, name: 'New', is_closed: false }, { id: 5, name: 'Closed', is_closed: true }];
  const users = [{ id: 5, login: 'pat', firstname: 'Pat', lastname: 'Doe', mail: 'pat@example.com', admin: true, status: 1, created_on: iso(T0), updated_on: iso(T0), last_login_on: iso(T0) }];
  const handler = (req) => {
    if (req.headers['x-redmine-api-key'] !== KEY) return { status: 401, json: { errors: ['Invalid API key'] } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { errors: ['Too many requests'] } };
    const q = req.query;
    const limit = Math.min(Number(q.get('limit') || 25), 100);
    const offset = Number(q.get('offset') || 0);
    const out = (name, list) => ({ json: { [name]: list.slice(offset, offset + limit), total_count: list.length, offset, limit } });
    switch (req.path) {
      case '/users/current.json': return { json: { user: { id: 5, login: 'pat' } } };
      case '/projects.json': return out('projects', projects);
      case '/issues.json': {
        if (q.get('status_id') !== '*') return out('issues', []);
        const from = Date.parse((q.get('updated_on') || '>=1970-01-01T00:00:00Z').slice(2));
        return out('issues', issues.filter((i) => Date.parse(i.updated_on) >= from).sort((a, b) => Date.parse(a.updated_on) - Date.parse(b.updated_on)));
      }
      case '/time_entries.json': return out('time_entries', entries.filter((e) => e.spent_on >= (q.get('from') || '')));
      case '/trackers.json': return { json: { trackers } };
      case '/issue_statuses.json': return { json: { issue_statuses: statuses } };
      case '/users.json': return out('users', users);
      default: {
        const m = /^\/projects\/(\d+)\/versions\.json$/.exec(req.path);
        if (m && versions[m[1]]) return { json: { versions: versions[m[1]], total_count: versions[m[1]].length } };
        return { status: 404, json: { errors: ['Not found'] } };
      }
    }
  };
  return { key: KEY, handler, advance: () => addIssue(Date.now() - 1000) };
};

module.exports = { createRedmineApi, ORIGIN };
