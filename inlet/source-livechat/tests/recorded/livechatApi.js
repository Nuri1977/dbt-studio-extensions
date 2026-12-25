'use strict';
// Recorded LiveChat v3.5 APIs for the tests, written by hand in the shape of
// LiveChat's Configuration and Agent Chat API references (platform.text.com);
// NOT captured from a real account. Every name in it is made up.
//
// Basic sign-in with the account ID and a personal access token. Every
// action is a POST with a JSON body. list_customers and list_archives answer
// next_page_id; a next page is asked for with { page_id } alone (this
// recording refuses a page_id sent with anything else, or a null one).
// Errors are { error: { type, message } }; one 429 on the way.

const ORIGIN = 'https://api.livechatinc.com';
const ACCOUNT = 'c0ffee00-1111-2222-3333-444455556666';
const TOKEN = 'dal:livechat_recorded_token';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString();

const createLiveChatApi = () => {
  let calls = 0;
  const T0 = Date.now() - 20 * 24 * HOUR;
  const agents = [1, 2].map((k) => ({ id: `agent${k}@help.example`, name: `Agent ${k}`, role: k === 1 ? 'owner' : 'normal', job_title: 'Support', avatar: null, max_chats_count: 6, groups: [{ id: 0, priority: 'normal' }], last_logout: iso(T0), suspended: false, awaiting_approval: false }));
  const groups = [0, 1].map((k) => ({ id: k, name: ['General', 'Sales'][k], language_code: 'en', agent_priorities: { 'agent1@help.example': 'normal' }, routing_status: 'accepting_chats' }));
  const customers = Array.from({ length: 130 }, (_, k) => ({ id: `cust-${String(k).padStart(4, '0')}`, type: 'customer', name: `Customer ${k}`, email: `c${k}@mail.example`, avatar: null, session_fields: k % 3 ? [] : [{ plan: 'pro' }], statistics: { chats_count: 1 + (k % 3), threads_count: 2, visits_count: 5, page_views_count: 9 }, chat_ids: [`CHAT${k}`], agent_last_event_created_at: iso(T0 + k * HOUR), customer_last_event_created_at: iso(T0 + k * HOUR), created_at: iso(T0 + k * HOUR) }));
  const threads = [];
  const addThread = (k) => {
    const at = iso(T0 + k * 2 * HOUR);
    threads.push({ id: `CHAT${k % 150}`, thread: { id: `TH${k}`, active: false, user_ids: [`cust-${String(k % 130).padStart(4, '0')}`, 'agent1@help.example'], tags: k % 4 ? [] : ['sales'], created_at: at, properties: { routing: { customer_id: `cust-${String(k % 130).padStart(4, '0')}` } }, events: [{ id: `${k}_1`, type: 'message', text: `Hello ${k}`, author_id: 'agent1@help.example', created_at: at }] }, users: [{ id: 'agent1@help.example', type: 'agent' }], access: { group_ids: [k % 2] } });
  };
  for (let k = 0; k < 220; k += 1) addThread(k);

  const pages = new Map();
  let nextId = 1;
  const paged = (key, rows, body) => {
    let state;
    if (Object.prototype.hasOwnProperty.call(body, 'page_id')) {
      if (Object.keys(body).length !== 1 || typeof body.page_id !== 'string') return { status: 422, json: { error: { type: 'validation', message: 'page_id cannot be used with other parameters' } } };
      state = pages.get(body.page_id);
      if (!state) return { status: 422, json: { error: { type: 'validation', message: 'Invalid page_id' } } };
    } else {
      state = { all: rows(body), offset: 0, limit: body.limit || 10 };
    }
    const out = state.all.slice(state.offset, state.offset + state.limit);
    let next = null;
    if (state.offset + state.limit < state.all.length) {
      next = `page${nextId++}`;
      pages.set(next, { ...state, offset: state.offset + state.limit });
    }
    return { json: { [key]: out, next_page_id: next, found: state.all.length } };
  };
  const handler = (req) => {
    const auth = `Basic ${Buffer.from(`${ACCOUNT}:${TOKEN}`).toString('base64')}`;
    if (req.headers.authorization !== auth) return { status: 401, json: { error: { type: 'authentication', message: 'Invalid access token' } } };
    if (req.method !== 'POST') return { status: 405, json: { error: { type: 'wrong_method', message: 'Use POST' } } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { error: { type: 'too_many_requests', message: 'Requests limit reached' } } };
    const body = req.body || {};
    switch (req.path.replace('/v3.5', '')) {
      case '/configuration/action/list_agents': return { json: agents };
      case '/configuration/action/list_groups': return { json: groups };
      case '/agent/action/list_customers': return paged('customers', () => customers, body);
      case '/agent/action/list_archives': return paged('chats', (b) => {
        const from = b.filters && b.filters.from ? Date.parse(b.filters.from) : 0;
        const rows = threads.filter((t) => Date.parse(t.thread.created_at) >= from);
        return b.sort_order === 'asc' ? rows : rows.slice().reverse();
      }, body);
      default: return { status: 404, json: { error: { type: 'not_found', message: 'Unknown action' } } };
    }
  };
  return { account: ACCOUNT, token: TOKEN, handler, advance: () => { addThread(220); addThread(221); } };
};

module.exports = { createLiveChatApi, ORIGIN };
