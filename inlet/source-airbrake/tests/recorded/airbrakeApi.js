'use strict';
// Recorded Airbrake API (v4) for the tests, written by hand in the shape of
// Airbrake's API reference (docs.airbrake.io/docs/devops-tools/api); NOT
// captured from a real account. Every name in it is made up.
//
// The user key goes in the key query parameter, on https://api.airbrake.io/api/v4.
// Lists answer { <list>: [...], count, page } and take page and limit. Errors
// are { message }; one 429 on the way.

const ORIGIN = 'https://api.airbrake.io';
const KEY = 'ab-key-123';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString();

const createAirbrakeApi = () => {
  let calls = 0;
  const T0 = Date.now() - 10 * 24 * HOUR;
  const projects = [1, 2].map((id) => ({ id, name: `Project ${id}`, deployCount: 1, groupResolvedCount: 0, groupUnresolvedCount: 2, noticeTotalCount: 160, rejectionCount: 0, fileCount: 0, createdAt: iso(T0), updatedAt: iso(T0) }));
  const groups = { 1: ['111', '112'].map((id) => ({ id, projectId: 1, resolved: false, muted: false, noticeCount: 150, errors: [{ type: 'RuntimeError', message: 'boom', backtrace: [] }], context: { environment: 'production' }, lastDeployId: '0', createdAt: iso(T0), lastNoticeAt: iso(T0 + HOUR) })), 2: [{ id: '211', projectId: 2, resolved: true, muted: false, noticeCount: 3, errors: [{ type: 'KeyError', message: 'missing' }], context: {}, lastDeployId: '9', createdAt: iso(T0), lastNoticeAt: iso(T0) }] };
  const notices = {};
  const addNotices = (g, n) => { notices[g] = notices[g] || []; for (let k = 0; k < n; k += 1) notices[g].unshift({ id: `${g}-${notices[g].length}`, groupId: g, projectId: Number(g[0]), createdAt: iso(T0 + notices[g].length * 60000), errors: [{ type: 'RuntimeError', message: 'boom' }], context: { url: '/' }, environment: {}, session: {}, params: {} }); };
  addNotices('111', 150); addNotices('112', 5); addNotices('211', 3);
  const deploys = { 1: [{ id: '9', environment: 'production', username: 'pat', repository: 'https://example.com/repo', revision: 'abc123', version: '1.0', createdAt: iso(T0) }], 2: [] };
  const handler = (req) => {
    if (req.query.get('key') !== KEY) return { status: 401, json: { message: 'unauthorized: invalid user key' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'rate limited' } };
    const page = Number(req.query.get('page') || 1);
    const limit = Math.min(Number(req.query.get('limit') || 20), 100);
    const out = (name, list) => ({ json: { [name]: list.slice((page - 1) * limit, page * limit), count: list.length, page } });
    if (req.path === '/api/v4/projects') return out('projects', projects);
    let m = /^\/api\/v4\/projects\/(\d+)\/(groups|deploys)$/.exec(req.path);
    if (m) return out(m[2], (m[2] === 'groups' ? groups : deploys)[m[1]] || []);
    m = /^\/api\/v4\/projects\/(\d+)\/groups\/(\d+)\/notices$/.exec(req.path);
    if (m && notices[m[2]]) return out('notices', notices[m[2]]);
    return { status: 404, json: { message: 'not found' } };
  };
  return { key: KEY, handler, advance: () => addNotices('112', 1) };
};

module.exports = { createAirbrakeApi, ORIGIN };
