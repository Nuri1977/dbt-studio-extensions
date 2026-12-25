'use strict';
// Recorded UserVoice Admin API (v2) for the tests, written by hand in the
// shape of UserVoice's API reference (developer.uservoice.com); NOT captured
// from a real site. Every name in it is made up.
//
// Bearer token on https://{subdomain}.uservoice.com/api/v2/admin. Lists answer
// { <kind>: [...], pagination: { cursor, per_page, total_records } } and take
// per_page and cursor (null on the last page); suggestions, comments and users
// take updated_after and sort. Errors are { errors: { message } }; one 429.

const ORIGIN = 'https://acme.uservoice.com';
const TOKEN = 'uservoice_recorded_token';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString();

const createUservoiceApi = () => {
  let calls = 0;
  const T0 = Date.now() - 30 * 24 * HOUR;
  const forums = [{ id: 1, name: 'Product ideas', is_public: true, open_suggestions_count: 100, created_at: iso(T0), updated_at: iso(T0) }];
  const categories = [{ id: 11, name: 'Reports', links: { forum: 1 }, open_suggestions_count: 40, created_at: iso(T0), updated_at: iso(T0) }];
  const labels = [{ id: 21, name: 'Q1', full_name: 'Roadmap / Q1', created_at: iso(T0), updated_at: iso(T0) }];
  const statuses = [{ id: 31, name: 'Planned', is_open: true, hex_color: '#00aa00', position: 1 }, { id: 32, name: 'Completed', is_open: false, hex_color: '#0000aa', position: 2 }];
  const users = Array.from({ length: 30 }, (_, k) => ({ id: 500 + k, name: `Jo ${k}`, email_address: `jo${k}@users.example`, is_admin: k === 0, supported_suggestions_count: k, created_at: iso(T0), updated_at: iso(T0 + k * HOUR) }));
  const suggestions = [];
  const addSuggestion = (k, t) => suggestions.push({ id: 7000 + k, title: `Suggestion ${k}`, body: 'Please add', state: k % 6 ? 'approved' : 'closed', supporters_count: k % 13, comments_count: k % 3, closed_at: k % 6 ? null : iso(t), created_at: iso(t), updated_at: iso(t), links: { forum: 1, category: k % 2 ? 11 : null, status: k % 6 ? 31 : 32, created_by: 500 + (k % 30), labels: k % 5 ? [] : [21] } });
  for (let k = 0; k < 140; k += 1) addSuggestion(k, T0 + k * HOUR);
  const comments = Array.from({ length: 50 }, (_, k) => ({ id: 9000 + k, body: 'Agree', state: 'approved', is_admin_comment: k === 1, created_at: iso(T0 + k * HOUR), updated_at: iso(T0 + k * HOUR), links: { suggestion: 7000 + k, created_by: 500 + (k % 30) } }));
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { errors: { message: 'Invalid access token' } } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { errors: { message: 'Rate limit exceeded' } } };
    const m = /^\/api\/v2\/admin\/([a-z]+)$/.exec(req.path);
    const all = m && { forums, categories, labels, statuses, users, suggestions, comments }[m[1]];
    if (!all) return { status: 404, json: { errors: { message: 'Not found' } } };
    const q = req.query;
    let rows = all;
    if (q.get('updated_after')) rows = rows.filter((r) => Date.parse(r.updated_at) > Date.parse(q.get('updated_after'))).sort((a, b) => Date.parse(a.updated_at) - Date.parse(b.updated_at));
    const per = Math.min(Number(q.get('per_page') || 20), 100);
    const at = Number(q.get('cursor') || 0);
    const next = at + per < rows.length ? String(at + per) : null;
    return { json: { [m[1]]: rows.slice(at, at + per), pagination: { cursor: next, per_page: per, total_records: rows.length } } };
  };
  return { token: TOKEN, handler, advance: () => addSuggestion(140, Date.now() - 1000) };
};

module.exports = { createUservoiceApi, ORIGIN };
