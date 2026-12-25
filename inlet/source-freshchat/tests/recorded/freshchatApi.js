'use strict';
// Recorded Freshchat API v2 for the tests, written by hand in the shape of
// Freshchat's API reference (developers.freshchat.com/api); NOT captured from
// a real account. Every name in it is made up.
//
// Bearer API key on the account's own address. Lists are paged with page and
// items_per_page and carry { pagination: { total_items, total_pages,
// current_page, items_per_page } }. Users are filtered by created_from and
// created_to. Times are ISO text. One 429 on the way.

const ORIGIN = 'https://acme.freshchat.com';
const KEY = 'freshchat_recorded_key';
const HOUR = 3600000;

const createFreshchatApi = () => {
  let calls = 0;
  const T0 = Date.now() - 30 * 24 * HOUR;
  const iso = (t) => new Date(t).toISOString();
  const agents = [1, 2, 3].map((k) => ({ id: `agent-${k}`, email: `agent${k}@help.example`, first_name: 'Agent', last_name: String(k), availability_status: 'AVAILABLE', is_deactivated: k === 3, role_id: 'ACCOUNT_ADMIN', role_name: 'Account Admin', groups: ['group-1'], created_time: iso(T0 + k * HOUR) }));
  const groups = [{ id: 'group-1', name: 'Support', description: 'Front line', routing_type: 'INTELLIASSIGN' }, { id: 'group-2', name: 'Billing', description: null, routing_type: 'DISABLED' }];
  const channels = [{ id: 'chan-1', name: 'Website', enabled: true, public: true, locale: 'en', updated_time: iso(T0) }, { id: 'chan-2', name: 'App', enabled: true, public: false, locale: 'en', updated_time: iso(T0) }];
  const users = [];
  const conversations = {};
  const messages = {};
  const addUser = (k, t = T0 + k * 60000) => {
    const id = `user-${String(k).padStart(4, '0')}`;
    users.push({ id, email: `u${k}@mail.example`, first_name: 'User', last_name: String(k), phone: null, reference_id: k % 2 ? `ref-${k}` : null, properties: [{ name: 'plan', value: 'pro' }], created_time: iso(t), updated_time: iso(t) });
    const conv = `conv-${k}`;
    conversations[id] = [{ id: conv, status: k % 2 ? 'resolved' : 'new', channel_id: 'chan-1', assigned_agent_id: k % 3 ? 'agent-1' : null, assigned_group_id: 'group-1', created_time: iso(t), updated_time: iso(t + 60000) }];
    messages[conv] = Array.from({ length: k === 0 ? 60 : 2 }, (_, i) => ({ id: `msg-${k}-${i}`, conversation_id: conv, actor_type: i % 2 ? 'agent' : 'user', actor_id: i % 2 ? 'agent-1' : id, message_type: 'normal', channel_id: 'chan-1', message_parts: [{ text: { content: `Message ${i} from ${k}` } }], created_time: iso(t + i * 1000) }));
  };
  for (let k = 0; k < 120; k += 1) addUser(k);

  const list = (key, rows, req) => {
    const n = Number(req.query.get('page') || 1);
    const size = Number(req.query.get('items_per_page') || 10);
    const pages = Math.max(1, Math.ceil(rows.length / size));
    return { json: { [key]: rows.slice((n - 1) * size, n * size), pagination: { total_items: rows.length, total_pages: pages, current_page: n, items_per_page: size }, links: {} } };
  };
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${KEY}`) return { status: 401, json: { success: false, message: 'Unauthorized: invalid token' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'Rate limit exceeded' } };
    const p = req.path.replace('/v2', '');
    if (p === '/agents') return list('agents', agents, req);
    if (p === '/groups') return list('groups', groups, req);
    if (p === '/channels') return list('channels', channels, req);
    if (p === '/users') {
      const from = Date.parse(req.query.get('created_from'));
      const to = Date.parse(req.query.get('created_to'));
      if (!Number.isFinite(from) || !Number.isFinite(to)) return { status: 400, json: { message: 'created_from and created_to are required' } };
      return list('users', users.filter((u) => Date.parse(u.created_time) >= from && Date.parse(u.created_time) <= to), req);
    }
    let m = p.match(/^\/users\/([^/]+)\/conversations$/);
    if (m && conversations[m[1]]) return { json: { conversations: conversations[m[1]] } };
    m = p.match(/^\/conversations\/([^/]+)\/messages$/);
    if (m && messages[m[1]]) return list('messages', messages[m[1]], req);
    return { status: 404, json: { message: 'Not found' } };
  };
  return { key: KEY, handler, advance: () => { addUser(120, Date.now() - 60000); } };
};

module.exports = { createFreshchatApi, ORIGIN };
