'use strict';
// Recorded Businessmap (Kanbanize) API v2 for the tests, written by hand in
// the shape of Businessmap's API documentation (<subdomain>.kanbanize.com/openapi);
// NOT captured from a real account. Every name in it is made up.
//
// apikey header. Answers are { data }; /cards answers
// { data: { pagination: { all_pages, current_page, results_per_page }, data } }
// and takes page, per_page and last_modified_from. Errors are
// { error: { code, message } }; one 429.

const ORIGIN = 'https://acme.kanbanize.com';
const KEY = 'bm_recorded_key';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z');

const createBusinessmapApi = () => {
  let calls = 0;
  let now = Date.now();
  const T0 = now - 30 * 24 * HOUR;
  const cards = [];
  const add = (k, at) => cards.push({ card_id: 300 + k, custom_id: k % 2 ? `C-${k}` : null, board_id: k % 3 ? 1 : 2, workflow_id: 1, title: `Card ${k}`, owner_user_id: k % 5 ? 7 : null, type_id: null, size: k % 4 ? 3 : null, priority: 250, color: '34a97b', deadline: k % 6 ? null : iso(T0 + 40 * 24 * HOUR), reference: null, created_at: iso(T0 + k * HOUR), revision: 1, last_modified: iso(at ?? T0 + k * HOUR), in_current_position_since: iso(T0 + k * HOUR), is_blocked: k % 9 === 0 ? 1 : 0, archived_at: null, discarded_at: null, section: 2, column_id: 4, lane_id: 5, position: k, description: `<p>Card ${k}</p>` });
  for (let k = 0; k < 420; k += 1) add(k);
  const boards = [{ board_id: 1, workspace_id: 1, is_archived: 0, name: 'Delivery', description: '' }, { board_id: 2, workspace_id: 1, is_archived: 0, name: 'Discovery', description: 'Ideas' }];
  const workspaces = [{ workspace_id: 1, type: 1, is_archived: 0, name: 'Product' }];
  const users = [{ user_id: 7, email: 'dana@acme.example', username: 'dana', realname: 'Dana Moss', avatar: null, is_tfa_enabled: 0, is_enabled: 1, is_confirmed: 1, registration_date: iso(T0), timezone: 'Europe/Skopje' }];
  const list = (q) => {
    const from = q.get('last_modified_from') ? Date.parse(q.get('last_modified_from')) : null;
    const rows = from == null ? cards : cards.filter((c) => Date.parse(c.last_modified) >= from);
    const size = Math.min(Number(q.get('per_page') || 200), 200);
    const p = Number(q.get('page') || 1);
    return { json: { data: { pagination: { all_pages: Math.max(1, Math.ceil(rows.length / size)), current_page: p, results_per_page: size }, data: rows.slice((p - 1) * size, p * size) } } };
  };
  const handler = (req) => {
    if (req.headers.apikey !== KEY) return { status: 401, json: { error: { code: 'NO_ACCESS', message: 'Invalid API key.' } } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { error: { code: 'TOO_MANY_REQUESTS', message: 'Rate limit reached.' } } };
    if (req.path === '/api/v2/me') return { json: { data: users[0] } };
    if (req.path === '/api/v2/cards') return list(req.query);
    if (req.path === '/api/v2/boards') return { json: { data: boards } };
    if (req.path === '/api/v2/workspaces') return { json: { data: workspaces } };
    if (req.path === '/api/v2/users') return { json: { data: users } };
    return { status: 404, json: { error: { code: 'NOT_FOUND', message: 'Not found.' } } };
  };
  const advance = () => { now += HOUR; cards[2].title = 'Card 2 moved'; cards[2].last_modified = iso(now); add(420, now); };
  return { handler, advance };
};

module.exports = { createBusinessmapApi, ORIGIN };
