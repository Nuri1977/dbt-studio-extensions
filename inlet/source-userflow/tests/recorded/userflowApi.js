'use strict';
// Recorded Userflow REST API for the tests, written by hand in the shape of
// Userflow's API reference (userflow.com/docs/api); NOT captured from a real
// environment. Every name in it is made up.
//
// Bearer key and a Userflow-Version header. Lists answer { object: 'list',
// data, has_more, url, next_page_url } and take limit and starting_after.
// Errors are { error: { code, message } }; one 429.

const ORIGIN = 'https://api.userflow.com';
const KEY = 'ak_recorded_key';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString();

const createUserflowApi = () => {
  let calls = 0;
  const T0 = Date.now() - 30 * 24 * HOUR;
  const users = [];
  const addUser = (k) => users.push({ id: `user-${k}`, object: 'user', attributes: { name: `Sam ${k}`, email: `sam${k}@app.example`, signed_up_at: iso(T0 + k * HOUR), plan: k % 4 ? 'free' : 'team' }, created_at: iso(T0 + k * HOUR) });
  for (let k = 0; k < 140; k += 1) addUser(k);
  const groups = [1, 2, 3].map((k) => ({ id: `grp-${k}`, object: 'group', attributes: { name: `Company ${k}` }, created_at: iso(T0) }));
  const content = ['flow', 'checklist', 'launcher'].map((type, k) => ({ id: `cnt-${k}`, object: 'content', name: `Onboarding ${type}`, type, draft_version_id: `v-${k}d`, published_version_id: k === 2 ? null : `v-${k}p`, created_at: iso(T0) }));
  const sessions = [];
  const addSession = (k) => sessions.push({ id: `cs-${k}`, object: 'content_session', content_id: `cnt-${k % 3}`, version_id: `v-${k % 3}p`, user_id: `user-${k % 140}`, group_id: k % 2 ? 'grp-1' : null, completed: k % 3 === 0, is_preview: false, progress: k % 3 === 0 ? 1 : 0.5, created_at: iso(T0 + k * HOUR), last_activity_at: iso(T0 + k * HOUR + 60000) });
  for (let k = 0; k < 90; k += 1) addSession(k);
  const list = (path, rows, q) => {
    const limit = Math.min(Number(q.get('limit') || 10), 100);
    const from = q.get('starting_after');
    const at = from ? rows.findIndex((r) => r.id === from) + 1 : 0;
    const data = rows.slice(at, at + limit);
    const hasMore = at + limit < rows.length;
    return { json: { object: 'list', data, has_more: hasMore, url: path, next_page_url: hasMore ? `${path}?limit=${limit}&starting_after=${data[data.length - 1].id}` : null } };
  };
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${KEY}`) return { status: 401, json: { error: { code: 'unauthorized', message: 'Invalid API key' } } };
    if (req.headers['userflow-version'] !== '2020-01-03') return { status: 400, json: { error: { code: 'invalid_version', message: 'Missing Userflow-Version' } } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { error: { code: 'rate_limited', message: 'Too many requests' } } };
    const rows = { '/users': users, '/groups': groups, '/content': content, '/content_sessions': sessions }[req.path];
    if (!rows) return { status: 404, json: { error: { code: 'not_found', message: 'Not found' } } };
    return list(req.path, rows, req.query);
  };
  return { key: KEY, handler, advance: () => { addUser(140); addSession(90); } };
};

module.exports = { createUserflowApi, ORIGIN };
